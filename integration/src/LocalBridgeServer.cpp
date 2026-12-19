#include "LocalBridgeServer.h"

#include <algorithm>
#include <cctype>
#include <filesystem>
#include <fstream>
#include <sstream>

#include "../../modules/member_c_net_store/src/SocketInit.h"
#include "net_store/Message.h"

namespace maze {

namespace {

constexpr size_t MAX_HTTP_REQ_BYTES = 1048576;  // 1MB，兼容大尺寸文本地图 URL 编码上传

std::string getMimeType(const std::string& ext) {
    if (ext == ".html") return "text/html; charset=utf-8";
    if (ext == ".css")  return "text/css; charset=utf-8";
    if (ext == ".js")   return "application/javascript; charset=utf-8";
    if (ext == ".json") return "application/json; charset=utf-8";
    if (ext == ".svg")  return "image/svg+xml";
    if (ext == ".png")  return "image/png";
    return "application/octet-stream";
}

std::string buildHttpResponse(int statusCode,
                              const std::string& contentType,
                              const std::string& body) {
    std::string reason = "OK";
    if (statusCode == 400) reason = "Bad Request";
    else if (statusCode == 403) reason = "Forbidden";
    else if (statusCode == 404) reason = "Not Found";
    else if (statusCode == 413) reason = "Payload Too Large";
    else if (statusCode == 500) reason = "Internal Server Error";

    std::ostringstream oss;
    oss << "HTTP/1.1 " << statusCode << " " << reason << "\r\n"
        << "Content-Type: " << contentType << "\r\n"
        << "Content-Length: " << body.size() << "\r\n"
        << "Cache-Control: no-store\r\n"
        << "Connection: close\r\n\r\n"
        << body;
    return oss.str();
}

}  // namespace

LocalBridgeServer::LocalBridgeServer(GameController& controller, std::string frontendDir)
    : controller_(controller), frontendDir_(std::move(frontendDir)) {}

LocalBridgeServer::~LocalBridgeServer() {
    stop();
}

bool LocalBridgeServer::start(uint16_t port, std::string& errMsg) {
    if (running_.load()) {
        errMsg = "本地桥接服务已在运行";
        return false;
    }
    if (!net_detail::ensureSocketRuntime()) {
        errMsg = "初始化 WinSock2 失败";
        return false;
    }

#ifdef _WIN32
    SOCKET s = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) {
        errMsg = "创建本地桥接 socket 失败";
        return false;
    }
#else
    int s = ::socket(AF_INET, SOCK_STREAM, 0);
    if (s < 0) {
        errMsg = "创建本地桥接 socket 失败";
        return false;
    }
#endif

    int reuse = 1;
    ::setsockopt(s, SOL_SOCKET, SO_REUSEADDR,
                 reinterpret_cast<const char*>(&reuse), sizeof(reuse));

    // 仅绑定 127.0.0.1 回环地址，防止局域网外部访问本地客户端桥接接口
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(port);

    if (::bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 ||
        ::listen(s, 16) != 0) {
        net_detail::closeRawSocket(static_cast<intptr_t>(s));
        errMsg = "本地桥接端口绑定失败";
        return false;
    }

    sockaddr_in bound{};
#ifdef _WIN32
    int len = sizeof(bound);
#else
    socklen_t len = sizeof(bound);
#endif
    if (::getsockname(s, reinterpret_cast<sockaddr*>(&bound), &len) == 0) {
        boundPort_.store(ntohs(bound.sin_port));
    } else {
        boundPort_.store(port);
    }

    listenSock_.store(static_cast<intptr_t>(s));
    running_.store(true);
    acceptThread_ = std::thread(&LocalBridgeServer::acceptLoop, this);
    return true;
}

void LocalBridgeServer::stop() {
    if (!running_.exchange(false)) {
        return;
    }
    const intptr_t ls = listenSock_.load();
    if (ls >= 0) {
        net_detail::closeRawSocket(ls);
    }
    if (acceptThread_.joinable()) {
        acceptThread_.join();
    }
    listenSock_.store(-1);

    std::vector<WorkerEntry> toJoin;
    {
        std::lock_guard<std::mutex> lock(workersMutex_);
        toJoin.swap(workers_);
    }
    for (auto& w : toJoin) {
        if (w.thread.joinable()) {
            w.thread.join();
        }
    }
}

void LocalBridgeServer::reapFinishedWorkers() {
    std::vector<std::thread> done;
    {
        std::lock_guard<std::mutex> lock(workersMutex_);
        auto it = workers_.begin();
        while (it != workers_.end()) {
            if (it->done && it->done->load()) {
                done.push_back(std::move(it->thread));
                it = workers_.erase(it);
            } else {
                ++it;
            }
        }
    }
    for (auto& t : done) {
        if (t.joinable()) t.join();
    }
}

void LocalBridgeServer::acceptLoop() {
    while (running_.load()) {
        const intptr_t ls = listenSock_.load();
        if (ls < 0) break;

        fd_set readSet;
        FD_ZERO(&readSet);
#ifdef _WIN32
        FD_SET(static_cast<SOCKET>(ls), &readSet);
#else
        FD_SET(static_cast<int>(ls), &readSet);
#endif
        timeval tv{};
        tv.tv_sec = 0;
        tv.tv_usec = 200000;

#ifdef _WIN32
        const int ready = ::select(0, &readSet, nullptr, nullptr, &tv);
#else
        const int ready = ::select(static_cast<int>(ls) + 1, &readSet, nullptr, nullptr, &tv);
#endif
        if (ready <= 0) {
            reapFinishedWorkers();
            continue;
        }

        sockaddr_in cli{};
#ifdef _WIN32
        int cliLen = sizeof(cli);
        SOCKET cs = ::accept(static_cast<SOCKET>(ls), reinterpret_cast<sockaddr*>(&cli), &cliLen);
        if (cs == INVALID_SOCKET) continue;
#else
        socklen_t cliLen = sizeof(cli);
        int cs = ::accept(static_cast<int>(ls), reinterpret_cast<sockaddr*>(&cli), &cliLen);
        if (cs < 0) continue;
#endif
        reapFinishedWorkers();
        auto flag = std::make_shared<std::atomic<bool>>(false);
        std::lock_guard<std::mutex> lock(workersMutex_);
        workers_.push_back(WorkerEntry{
            std::thread(&LocalBridgeServer::handleHttpClient, this, static_cast<intptr_t>(cs), flag),
            flag
        });
    }
}

std::string LocalBridgeServer::urlDecode(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '+') {
            out.push_back(' ');
        } else if (s[i] == '%' && i + 2 < s.size() &&
                   std::isxdigit(static_cast<unsigned char>(s[i + 1])) &&
                   std::isxdigit(static_cast<unsigned char>(s[i + 2]))) {
            const int hi = std::stoi(s.substr(i + 1, 2), nullptr, 16);
            out.push_back(static_cast<char>(hi));
            i += 2;
        } else {
            out.push_back(s[i]);
        }
    }
    return out;
}

std::string LocalBridgeServer::getParam(const std::string& queryOrForm, const std::string& key) {
    size_t start = 0;
    while (start < queryOrForm.size()) {
        size_t amp = queryOrForm.find('&', start);
        if (amp == std::string::npos) amp = queryOrForm.size();
        const std::string pair = queryOrForm.substr(start, amp - start);
        const size_t eq = pair.find('=');
        if (eq != std::string::npos && pair.substr(0, eq) == key) {
            return urlDecode(pair.substr(eq + 1));
        }
        start = amp + 1;
    }
    return "";
}

void LocalBridgeServer::handleHttpClient(intptr_t clientSock,
                                         std::shared_ptr<std::atomic<bool>> doneFlag) {
    struct DoneGuard {
        std::shared_ptr<std::atomic<bool>> flag;
        ~DoneGuard() { if (flag) flag->store(true); }
    } guard{std::move(doneFlag)};

    // 设置接收超时避免空闲连接长时间占用线程
#ifdef _WIN32
    DWORD timeoutMs = 3000;
    ::setsockopt(static_cast<SOCKET>(clientSock), SOL_SOCKET, SO_RCVTIMEO,
                 reinterpret_cast<const char*>(&timeoutMs), sizeof(timeoutMs));
#endif

    std::string raw;
    char buf[4096];
    size_t headerEnd = std::string::npos;
    size_t contentLength = 0;
    bool badContentLength = false;
    bool payloadTooLarge = false;

    while (raw.size() < MAX_HTTP_REQ_BYTES) {
#ifdef _WIN32
        const int n = ::recv(static_cast<SOCKET>(clientSock), buf, sizeof(buf), 0);
#else
        const ssize_t n = ::recv(static_cast<int>(clientSock), buf, sizeof(buf), 0);
#endif
        if (n <= 0) break;
        raw.append(buf, static_cast<size_t>(n));
        if (headerEnd == std::string::npos) {
            headerEnd = raw.find("\r\n\r\n");
            if (headerEnd != std::string::npos) {
                const std::string headers = raw.substr(0, headerEnd);
                std::istringstream hss(headers);
                std::string hline;
                while (std::getline(hss, hline)) {
                    std::string lower = hline;
                    std::transform(lower.begin(), lower.end(), lower.begin(),
                                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
                    if (lower.rfind("content-length:", 0) == 0) {
                        int cl = 0;
                        std::string numStr = hline.substr(15);
                        numStr.erase(std::remove_if(numStr.begin(), numStr.end(),
                                                    [](unsigned char c) { return std::isspace(c); }),
                                     numStr.end());
                        if (!Message::tryParseInt(numStr, cl) || cl < 0) {
                            badContentLength = true;
                        } else {
                            contentLength = static_cast<size_t>(cl);
                            if (headerEnd + 4 + contentLength > MAX_HTTP_REQ_BYTES) {
                                payloadTooLarge = true;
                            }
                        }
                    }
                }
                if (badContentLength || payloadTooLarge) {
                    break;
                }
            }
        }
        if (headerEnd != std::string::npos && raw.size() >= headerEnd + 4 + contentLength) {
            break;
        }
    }

    if (badContentLength) {
        net_detail::sendAllRaw(
            clientSock,
            buildHttpResponse(400, "application/json; charset=utf-8",
                              "{\"ok\":false,\"message\":\"非法 Content-Length\"}"));
        net_detail::closeRawSocket(clientSock);
        return;
    }
    if (payloadTooLarge) {
        net_detail::sendAllRaw(
            clientSock,
            buildHttpResponse(413, "application/json; charset=utf-8",
                              "{\"ok\":false,\"message\":\"请求体超过大小上限\"}"));
        net_detail::closeRawSocket(clientSock);
        return;
    }
    if (headerEnd == std::string::npos || raw.size() < headerEnd + 4 + contentLength) {
        net_detail::sendAllRaw(
            clientSock,
            buildHttpResponse(400, "application/json; charset=utf-8",
                              "{\"ok\":false,\"message\":\"HTTP 请求不完整\"}"));
        net_detail::closeRawSocket(clientSock);
        return;
    }

    const size_t lineEnd = raw.find("\r\n");
    const std::string reqLine = raw.substr(0, lineEnd);
    std::istringstream rlss(reqLine);
    std::string method, target;
    rlss >> method >> target;

    std::string path = target;
    std::string query;
    const size_t qPos = target.find('?');
    if (qPos != std::string::npos) {
        path = target.substr(0, qPos);
        query = target.substr(qPos + 1);
    }
    const std::string body = raw.substr(headerEnd + 4, contentLength);

    std::string resp;
    if (path.rfind("/api/", 0) == 0) {
        int statusCode = 200;
        const std::string json = dispatchApi(method, path, query, body, statusCode);
        resp = buildHttpResponse(statusCode, "application/json; charset=utf-8", json);
    } else {
        std::string fileBody, mime;
        if (serveStaticFile(path, fileBody, mime)) {
            resp = buildHttpResponse(200, mime, fileBody);
        } else {
            resp = buildHttpResponse(404, "text/plain; charset=utf-8", "404 Not Found");
        }
    }

    net_detail::sendAllRaw(clientSock, resp);
    net_detail::closeRawSocket(clientSock);
}

std::string LocalBridgeServer::dispatchApi(const std::string& method,
                                           const std::string& path,
                                           const std::string& query,
                                           const std::string& body,
                                           int& statusCode) {
    (void)method;
    const std::string params = body.empty() ? query : body;
    statusCode = 200;

    auto okJson = [&](bool ok, const std::string& msg) {
        return std::string("{\"ok\":") + (ok ? "true" : "false") +
               ",\"message\":\"" + GameController::escapeJson(msg) +
               "\",\"state\":" + controller_.getStateJson() + "}";
    };

    if (path == "/api/state") {
        return controller_.getStateJson();
    }
    if (path == "/api/level/tree") {
        return controller_.getLevelTreeJson();
    }
    if (path == "/api/records") {
        const std::string filter = getParam(params, "levelId");
        return "{\"ok\":true,\"records\":" + controller_.getRecordsJson(filter) + "}";
    }
    if (path == "/api/level/load") {
        const std::string id = getParam(params, "id");
        std::string err;
        const bool ok = controller_.loadLevel(id, err);
        return okJson(ok, ok ? "加载成功" : err);
    }
    if (path == "/api/restart") {
        std::string err;
        const bool ok = controller_.restartCurrentMap(err);
        return okJson(ok, ok ? "已重置" : err);
    }
    if (path == "/api/move") {
        const std::string dir = getParam(params, "dir");
        std::string fb;
        const bool ok = controller_.move(dir, fb);
        return okJson(ok, fb);
    }
    if (path == "/api/teleport") {
        std::string fb;
        const bool ok = controller_.useTeleportItem(fb);
        return okJson(ok, fb);
    }
    if (path == "/api/pathfind") {
        const std::string algo = getParam(params, "algo");
        return controller_.runAutoPathJson(algo == "DFS" ? "DFS" : "BFS");
    }
    if (path == "/api/generate") {
        const std::string diff = getParam(params, "difficulty");
        const std::string algo = getParam(params, "algo");
        const bool spec = (getParam(params, "special") == "1" || getParam(params, "special") == "true");
        const std::string seedStr = getParam(params, "seed");
        std::string fb;
        const bool ok = controller_.generateRandomMaze(diff, algo, spec, seedStr, fb);
        return okJson(ok, fb);
    }
    if (path == "/api/import_map") {
        const std::string filePath = getParam(params, "path");
        const std::string content = getParam(params, "content");
        const std::string fileName = getParam(params, "filename");
        std::string err;
        bool ok = false;
        if (!content.empty()) {
            ok = controller_.importMapFromText(content, fileName, err);
        } else if (!filePath.empty()) {
            ok = controller_.importMapFromFile(filePath, err);
        } else {
            err = "未提供地图文件内容或路径";
        }
        return okJson(ok, ok ? "地图导入成功" : err);
    }
    if (path == "/api/export_map") {
        std::string text, name, err;
        const bool ok = controller_.exportCurrentMapText(text, name, err);
        if (!ok) {
            return "{\"ok\":false,\"message\":\"" + GameController::escapeJson(err) + "\"}";
        }
        return "{\"ok\":true,\"filename\":\"" + GameController::escapeJson(name) +
               "\",\"content\":\"" + GameController::escapeJson(text) + "\"}";
    }
    if (path == "/api/save_map") {
        const std::string name = getParam(params, "name");
        std::string fb;
        const bool ok = controller_.saveCurrentMapToMapsDir(name, fb);
        return okJson(ok, fb);
    }
    if (path == "/api/fog") {
        const bool enabled = (getParam(params, "enabled") == "1" || getParam(params, "enabled") == "true");
        controller_.setFogOfWar(enabled);
        return okJson(true, enabled ? "迷雾已开启" : "迷雾已关闭");
    }
    if (path == "/api/player/name") {
        const std::string name = getParam(params, "name");
        controller_.setPlayerName(name);
        return okJson(true, "昵称已更新");
    }
    if (path == "/api/online/connect") {
        const std::string host = getParam(params, "host");
        const std::string portStr = getParam(params, "port");
        const std::string name = getParam(params, "name");
        int port = 9090;
        Message::tryParseInt(portStr, port);
        if (port <= 0 || port > 65535) port = 9090;
        std::string err;
        const bool ok = controller_.connectOnline(host.empty() ? "127.0.0.1" : host,
                                                  static_cast<uint16_t>(port), name, err);
        return okJson(ok, ok ? "已发起联机连接" : err);
    }
    if (path == "/api/online/reconnect") {
        const std::string host = getParam(params, "host");
        const std::string portStr = getParam(params, "port");
        const std::string name = getParam(params, "name");
        int port = 9090;
        Message::tryParseInt(portStr, port);
        if (port <= 0 || port > 65535) port = 9090;
        std::string err;
        const bool ok = controller_.reconnectOnline(host.empty() ? "127.0.0.1" : host,
                                                    static_cast<uint16_t>(port), name, err);
        return okJson(ok, ok ? "已发起断线重连" : err);
    }
    if (path == "/api/online/disconnect") {
        controller_.disconnectOnline();
        return okJson(true, "已断开联机");
    }

    statusCode = 404;
    return "{\"ok\":false,\"message\":\"未知 API 接口\"}";
}

bool LocalBridgeServer::serveStaticFile(const std::string& urlPath,
                                        std::string& outBody,
                                        std::string& outContentType) const {
    namespace fs = std::filesystem;
    std::string rel = (urlPath == "/" || urlPath.empty()) ? "index.html" : urlPath;
    if (!rel.empty() && rel[0] == '/') {
        rel.erase(0, 1);
    }
    // 禁止路径穿越
    if (rel.find("..") != std::string::npos || rel.find('\\') != std::string::npos) {
        return false;
    }

    std::error_code ec;
    const fs::path baseDir = fs::weakly_canonical(fs::u8path(frontendDir_), ec);
    if (ec) return false;
    const fs::path target = fs::weakly_canonical(baseDir / fs::u8path(rel), ec);
    if (ec || !fs::exists(target, ec) || !fs::is_regular_file(target, ec)) {
        return false;
    }

    // 使用目录分隔符严格校验规范化路径位于 frontendDir_ 内部（防同前缀兄弟目录误匹配）
    const fs::path relPath = target.lexically_relative(baseDir);
    if (relPath.empty()) {
        return false;
    }
    const std::string relStr = relPath.u8string();
    if (relStr == ".." || relStr.rfind("../", 0) == 0 || relStr.rfind("..\\", 0) == 0) {
        return false;
    }

    std::ifstream fin(target, std::ios::binary);
    if (!fin.is_open()) return false;
    std::ostringstream oss;
    oss << fin.rdbuf();
    outBody = oss.str();
    outContentType = getMimeType(target.extension().u8string());
    return true;
}

}  // namespace maze
