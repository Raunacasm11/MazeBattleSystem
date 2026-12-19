#pragma once

#include <atomic>
#include <cstdint>
#include <functional>
#include <mutex>
#include <string>
#include <thread>

#include "net_store/Message.h"

namespace maze {

/**
 * @brief TCP 长连接客户端（按行分帧 + 异步回调 + 心跳线程）
 *
 * 维护与 GameServer 的 TCP 长连接，独立接收线程按 '\n' 切分完整报文并解析为
 * Message 对象后通过回调通知业务层，支持线程安全发送与定时 PING 心跳保活。
 */
class NetClient {
public:
    using MessageCallback = std::function<void(const Message&)>;
    using DisconnectCallback = std::function<void(const std::string& reason)>;

    NetClient();
    ~NetClient();

    NetClient(const NetClient&) = delete;
    NetClient& operator=(const NetClient&) = delete;

    /**
     * @brief 连接至指定 IP 与端口的 GameServer
     */
    bool connectTo(const std::string& host, uint16_t port, std::string& errMsg);

    /**
     * @brief 主动断开连接并停止接收/心跳线程
     */
    void disconnect();

    /**
     * @brief 线程安全地发送一条协议消息
     */
    bool send(const Message& msg);

    /**
     * @brief 启动定时心跳线程（默认每 3000ms 发送一次 PING,<playerId>）
     */
    void startHeartbeat(int playerId, int intervalMs = 3000);

    /**
     * @brief 停止心跳线程
     */
    void stopHeartbeat();

    void setMessageCallback(MessageCallback cb);
    void setDisconnectCallback(DisconnectCallback cb);

    bool isConnected() const { return connected_.load(); }

private:
    void recvLoop();
    void heartbeatLoop(int playerId, int intervalMs);

    std::atomic<bool> connected_{false};
    std::atomic<bool> heartbeatRunning_{false};
    intptr_t sock_ = -1;

    std::mutex sendMutex_;
    std::mutex callbackMutex_;
    MessageCallback onMessage_;
    DisconnectCallback onDisconnect_;

    std::thread recvThread_;
    std::thread heartbeatThread_;
};

}  // namespace maze
