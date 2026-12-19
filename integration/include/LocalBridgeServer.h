#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "GameController.h"

namespace maze {

/**
 * @brief 轻量级本地 HTTP 桥接与静态资源服务器（仅监听 127.0.0.1）
 *
 * 将 C++17 核心引擎（GameController）封装为本地 JSON REST 接口，同时托管
 * 成员 B 的 HTML5 Canvas 前端静态资源，实现界面层与 C++ 底层核心的跨语言解耦。
 */
class LocalBridgeServer {
public:
    LocalBridgeServer(GameController& controller, std::string frontendDir);
    ~LocalBridgeServer();

    LocalBridgeServer(const LocalBridgeServer&) = delete;
    LocalBridgeServer& operator=(const LocalBridgeServer&) = delete;

    /**
     * @brief 启动本地桥接服务（port=0 时自动分配空闲端口）
     */
    bool start(uint16_t port, std::string& errMsg);

    /**
     * @brief 优雅停止服务并回收所有线程
     */
    void stop();

    bool isRunning() const { return running_.load(); }
    uint16_t boundPort() const { return boundPort_.load(); }

private:
    struct WorkerEntry {
        std::thread thread;
        std::shared_ptr<std::atomic<bool>> done;
    };

    void acceptLoop();
    void reapFinishedWorkers();
    void handleHttpClient(intptr_t clientSock, std::shared_ptr<std::atomic<bool>> doneFlag);

    std::string dispatchApi(const std::string& method,
                            const std::string& path,
                            const std::string& query,
                            const std::string& body,
                            int& statusCode);
    bool serveStaticFile(const std::string& urlPath,
                         std::string& outBody,
                         std::string& outContentType) const;

    static std::string urlDecode(const std::string& s);
    static std::string getParam(const std::string& queryOrForm, const std::string& key);

    GameController& controller_;
    std::string frontendDir_;

    std::atomic<bool> running_{false};
    std::atomic<uint16_t> boundPort_{0};
    std::atomic<intptr_t> listenSock_{-1};

    std::thread acceptThread_;
    std::mutex workersMutex_;
    std::vector<WorkerEntry> workers_;
};

}  // namespace maze
