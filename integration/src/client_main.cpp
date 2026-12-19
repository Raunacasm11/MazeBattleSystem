#include <filesystem>
#include <iostream>
#include <string>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <shellapi.h>
#endif

#include "GameController.h"
#include "LocalBridgeServer.h"
#include "net_store/Message.h"

using namespace maze;

namespace {

std::string findProjectRoot(const char* argv0) {
    namespace fs = std::filesystem;
    std::vector<fs::path> starts = {fs::current_path()};
    if (argv0) {
        std::error_code ec;
        fs::path p = fs::weakly_canonical(fs::u8path(argv0), ec);
        if (!ec && p.has_parent_path()) starts.push_back(p.parent_path());
    }
    for (const auto& s : starts) {
        fs::path cur = s;
        for (int d = 0; d < 6; ++d) {
            if (fs::exists(cur / "data" / "levels.json") &&
                fs::exists(cur / "maps" / "level_1_20x20.txt")) {
                return cur.u8string();
            }
            if (!cur.has_parent_path() || cur == cur.parent_path()) break;
            cur = cur.parent_path();
        }
    }
    return ".";
}

std::string findFrontendDir(const std::string& projectRoot) {
    namespace fs = std::filesystem;
    const fs::path root = fs::u8path(projectRoot);
    // 优先兼容 dist/ 绿色发布包结构 frontend/，其次开发目录 modules/member_b_frontend/
    if (fs::exists(root / "frontend" / "index.html")) {
        return (root / "frontend").u8string();
    }
    if (fs::exists(root / "modules" / "member_b_frontend" / "index.html")) {
        return (root / "modules" / "member_b_frontend").u8string();
    }
    return (root / "frontend").u8string();
}

void launchAppWindow(const std::string& url) {
#ifdef _WIN32
    // 优先使用 Windows 原生 Edge --app 模式打开独立无地址栏桌面级应用窗口
    const std::vector<std::wstring> edgePaths = {
        L"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        L"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
    };
    const std::wstring wUrl(url.begin(), url.end());
    for (const auto& ep : edgePaths) {
        if (std::filesystem::exists(ep)) {
            const std::wstring args = L"--app=" + wUrl + L" --window-size=1320,840";
            HINSTANCE h = ::ShellExecuteW(nullptr, L"open", ep.c_str(), args.c_str(), nullptr, SW_SHOWNORMAL);
            if (reinterpret_cast<intptr_t>(h) > 32) {
                return;
            }
        }
    }
    // 回退至系统默认浏览器
    ::ShellExecuteW(nullptr, L"open", wUrl.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
#else
    std::cout << "请在浏览器中打开: " << url << "\n";
#endif
}

}  // namespace

/**
 * @brief 迷宫闯关对战系统 —— 桌面客户端启动入口（C++17 核心 + 本地桥接前端）
 *
 * 用法：maze_client.exe [--port 端口号] [--headless]
 */
int main(int argc, char* argv[]) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
#endif

    uint16_t port = 0;
    bool headless = false;
    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        if (arg == "--headless") {
            headless = true;
        } else if (arg == "--port" && i + 1 < argc) {
            int p = 0;
            if (Message::tryParseInt(argv[++i], p) && p >= 0 && p <= 65535) {
                port = static_cast<uint16_t>(p);
            }
        }
    }

    const std::string rootDir = findProjectRoot(argv[0]);
    const std::string frontendDir = findFrontendDir(rootDir);

    GameController controller;
    std::string err;
    if (!controller.initialize(rootDir, err)) {
        std::cerr << "[初始化失败] " << err << "\n";
        return 1;
    }

    LocalBridgeServer bridge(controller, frontendDir);
    if (!bridge.start(port, err)) {
        std::cerr << "[启动桥接服务失败] " << err << "\n";
        return 1;
    }

    const std::string url = "http://127.0.0.1:" + std::to_string(bridge.boundPort()) + "/";
    std::cout << "============================================================\n";
    std::cout << "  迷宫闯关对战系统客户端已启动（C++17 核心引擎）\n";
    std::cout << "  本地界面地址: " << url << "\n";
    std::cout << "  前端资源目录: " << frontendDir << "\n";
    std::cout << "  输入 q 并回车可安全退出客户端\n";
    std::cout << "============================================================\n";
    std::cout.flush();

    if (!headless) {
        launchAppWindow(url);
    }

    std::string line;
    while (std::getline(std::cin, line)) {
        if (line == "q" || line == "quit" || line == "exit") {
            break;
        }
    }

    bridge.stop();
    controller.disconnectOnline();
    return 0;
}
