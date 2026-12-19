#include <filesystem>
#include <iostream>
#include <string>

#ifdef _WIN32
#include <windows.h>
#endif

#include "net_store/GameServer.h"

using namespace maze;

namespace {

std::string findDefaultMap(const char* argv0) {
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
            fs::path candidate = cur / "maps" / "level_1_20x20.txt";
            if (fs::exists(candidate)) {
                return candidate.u8string();
            }
            if (!cur.has_parent_path() || cur == cur.parent_path()) break;
            cur = cur.parent_path();
        }
    }
    return "maps/level_1_20x20.txt";
}

}  // namespace

/**
 * @brief 迷宫闯关对战系统 —— 独立 TCP 联机服务端入口
 *
 * 用法：maze_server.exe [端口(默认9090)] [地图文件路径]
 */
int main(int argc, char* argv[]) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
#endif

    uint16_t port = GameServer::DEFAULT_PORT;
    if (argc > 1) {
        int parsed = 0;
        if (Message::tryParseInt(argv[1], parsed) && parsed > 0 && parsed <= 65535) {
            port = static_cast<uint16_t>(parsed);
        } else {
            std::cerr << "端口参数非法，将使用默认端口 " << GameServer::DEFAULT_PORT << "\n";
        }
    }

    const std::string mapPath = (argc > 2) ? std::string(argv[2]) : findDefaultMap(argv[0]);

    GameServer server;
    std::string err;
    if (!server.start(port, mapPath, err)) {
        std::cerr << "[启动失败] " << err << "\n";
        return 1;
    }

    std::cout << "============================================================\n";
    std::cout << "  迷宫闯关对战系统 TCP 服务端已启动\n";
    std::cout << "  监听端口: " << server.boundPort() << "\n";
    std::cout << "  对战地图: " << mapPath << "\n";
    std::cout << "  输入 q 并回车可优雅停止服务端\n";
    std::cout << "============================================================\n";

    std::string cmd;
    while (std::getline(std::cin, cmd)) {
        if (cmd == "q" || cmd == "quit" || cmd == "exit") {
            break;
        }
    }

    std::cout << "正在停止服务端...\n";
    server.stop();
    std::cout << "服务端已安全退出。\n";
    return 0;
}
