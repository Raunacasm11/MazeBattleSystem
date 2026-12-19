#include "net_store/NetClient.h"

#include <chrono>
#include <cstring>
#include <iostream>

#include "SocketInit.h"

namespace maze {

NetClient::NetClient() = default;

NetClient::~NetClient() {
    disconnect();
}

void NetClient::setMessageCallback(MessageCallback cb) {
    std::lock_guard<std::mutex> lock(callbackMutex_);
    onMessage_ = std::move(cb);
}

void NetClient::setDisconnectCallback(DisconnectCallback cb) {
    std::lock_guard<std::mutex> lock(callbackMutex_);
    onDisconnect_ = std::move(cb);
}

bool NetClient::connectTo(const std::string& host, uint16_t port, std::string& errMsg) {
    disconnect();

    if (!net_detail::ensureSocketRuntime()) {
        errMsg = "初始化 WinSock2 失败";
        return false;
    }

    addrinfo hints{};
    hints.ai_family = AF_INET;
    hints.ai_socktype = SOCK_STREAM;
    hints.ai_protocol = IPPROTO_TCP;

    addrinfo* result = nullptr;
    const std::string portStr = std::to_string(port);
    if (::getaddrinfo(host.c_str(), portStr.c_str(), &hints, &result) != 0 || !result) {
        errMsg = "无法解析服务端地址: " + host;
        return false;
    }

    intptr_t connectedSock = -1;
    for (addrinfo* ptr = result; ptr != nullptr; ptr = ptr->ai_next) {
#ifdef _WIN32
        SOCKET s = ::socket(ptr->ai_family, ptr->ai_socktype, ptr->ai_protocol);
        if (s == INVALID_SOCKET) continue;
        if (::connect(s, ptr->ai_addr, static_cast<int>(ptr->ai_addrlen)) == 0) {
            connectedSock = static_cast<intptr_t>(s);
            break;
        }
        net_detail::closeRawSocket(static_cast<intptr_t>(s));
#else
        int s = ::socket(ptr->ai_family, ptr->ai_socktype, ptr->ai_protocol);
        if (s < 0) continue;
        if (::connect(s, ptr->ai_addr, ptr->ai_addrlen) == 0) {
            connectedSock = static_cast<intptr_t>(s);
            break;
        }
        net_detail::closeRawSocket(static_cast<intptr_t>(s));
#endif
    }
    ::freeaddrinfo(result);

    if (connectedSock < 0) {
        errMsg = "连接服务端失败: " + host + ":" + portStr;
        return false;
    }

    sock_ = connectedSock;
    connected_.store(true);
    recvThread_ = std::thread(&NetClient::recvLoop, this);
    return true;
}

void NetClient::disconnect() {
    stopHeartbeat();

    const bool wasConnected = connected_.exchange(false);
    intptr_t s = -1;
    {
        std::lock_guard<std::mutex> lock(sendMutex_);
        s = sock_;
        sock_ = -1;
    }
    if (s >= 0) {
        net_detail::closeRawSocket(s);
    }

    // 防止在 onDisconnect 回调内部调用 disconnect 引发自 join 死锁
    if (recvThread_.joinable() && recvThread_.get_id() != std::this_thread::get_id()) {
        recvThread_.join();
    }
    (void)wasConnected;
}

bool NetClient::send(const Message& msg) {
    if (!connected_.load()) {
        return false;
    }
    std::lock_guard<std::mutex> lock(sendMutex_);
    if (sock_ < 0) {
        return false;
    }
    return net_detail::sendAllRaw(sock_, msg.encode());
}

void NetClient::startHeartbeat(int playerId, int intervalMs) {
    stopHeartbeat();
    if (!connected_.load()) return;
    if (intervalMs < 200) intervalMs = 200;
    heartbeatRunning_.store(true);
    heartbeatThread_ = std::thread(&NetClient::heartbeatLoop, this, playerId, intervalMs);
}

void NetClient::stopHeartbeat() {
    heartbeatRunning_.store(false);
    if (heartbeatThread_.joinable() &&
        heartbeatThread_.get_id() != std::this_thread::get_id()) {
        heartbeatThread_.join();
    }
}

void NetClient::heartbeatLoop(int playerId, int intervalMs) {
    int elapsed = 0;
    while (heartbeatRunning_.load() && connected_.load()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
        elapsed += 100;
        if (elapsed >= intervalMs) {
            elapsed = 0;
            if (!send(Message{"PING", {std::to_string(playerId)}})) {
                break;
            }
        }
    }
}

void NetClient::recvLoop() {
    std::string recvBuffer;
    char chunk[2048];
    std::string disconnectReason = "连接已关闭";

    while (connected_.load()) {
        intptr_t s = -1;
        {
            std::lock_guard<std::mutex> lock(sendMutex_);
            s = sock_;
        }
        if (s < 0) break;

#ifdef _WIN32
        const int n = ::recv(static_cast<SOCKET>(s), chunk, sizeof(chunk), 0);
#else
        const ssize_t n = ::recv(static_cast<int>(s), chunk, sizeof(chunk), 0);
#endif
        if (n <= 0) {
            disconnectReason = "服务端断开或网络中断";
            break;
        }

        recvBuffer.append(chunk, static_cast<size_t>(n));
        size_t nlPos = std::string::npos;
        while ((nlPos = recvBuffer.find('\n')) != std::string::npos) {
            std::string line = recvBuffer.substr(0, nlPos);
            recvBuffer.erase(0, nlPos + 1);

            Message msg;
            if (!Message::decode(line, msg)) {
                std::cerr << "[NetClient] 丢弃格式错误报文\n";
                continue;
            }

            MessageCallback cb;
            {
                std::lock_guard<std::mutex> lock(callbackMutex_);
                cb = onMessage_;
            }
            if (cb) {
                cb(msg);
            }
        }

        if (recvBuffer.size() > Message::MAX_LINE_LENGTH) {
            disconnectReason = "收到异常超长报文，主动断开";
            break;
        }
    }

    // 异常退出前主动关闭并重置底层 socket，避免句柄滞留到析构才释放
    {
        std::lock_guard<std::mutex> lock(sendMutex_);
        if (sock_ >= 0) {
            net_detail::closeRawSocket(sock_);
            sock_ = -1;
        }
    }

    const bool unexpected = connected_.exchange(false);
    if (unexpected) {
        DisconnectCallback dcb;
        {
            std::lock_guard<std::mutex> lock(callbackMutex_);
            dcb = onDisconnect_;
        }
        if (dcb) {
            dcb(disconnectReason);
        }
    }
}

}  // namespace maze
