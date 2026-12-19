#include <filesystem>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#endif

#include "algo/BFSFinder.h"
#include "algo/DFSFinder.h"
#include "algo/LevelTree.h"
#include "algo/MazeGenerator.h"
#include "algo/MazeMap.h"

using namespace maze;

namespace {

// 不依赖 NDEBUG 的显式断言宏，保证 Release 模式下依然严格生效
#define CHECK_TRUE(cond, msg)                                                   \
    do {                                                                        \
        if (!(cond)) {                                                          \
            std::cerr << "[FAIL] " << (msg) << " (" << __FILE__ << ":"          \
                      << __LINE__ << ")\n";                                     \
            return 1;                                                           \
        }                                                                       \
    } while (0)

void printBanner(const std::string& title) {
    std::cout << "\n============================================================\n";
    std::cout << "  " << title << "\n";
    std::cout << "============================================================\n";
}

/**
 * @brief 自动探测项目根目录（兼容在项目根目录或 build/bin 目录下直接无参运行）
 */
std::string resolveProjectRoot(int argc, char* argv[]) {
    if (argc > 1) {
        std::string argDir = argv[1];
        if (!argDir.empty() && argDir.back() != '/' && argDir.back() != '\\') {
            argDir += "/";
        }
        return argDir;
    }

    namespace fs = std::filesystem;
    std::vector<fs::path> candidates;
    candidates.push_back(fs::current_path());
    if (argc > 0 && argv[0] != nullptr) {
        std::error_code ec;
        fs::path exePath = fs::weakly_canonical(fs::u8path(argv[0]), ec);
        if (!ec && exePath.has_parent_path()) {
            candidates.push_back(exePath.parent_path());
        }
    }

    for (const auto& startDir : candidates) {
        fs::path cur = startDir;
        for (int depth = 0; depth < 6; ++depth) {
            if (fs::exists(cur / "maps" / "level_1_20x20.txt") &&
                fs::exists(cur / "data" / "levels.json")) {
                std::string s = cur.u8string();
                if (!s.empty() && s.back() != '/' && s.back() != '\\') {
                    s += "/";
                }
                return s;
            }
            if (!cur.has_parent_path() || cur == cur.parent_path()) {
                break;
            }
            cur = cur.parent_path();
        }
    }
    return "./";
}

}  // namespace

/**
 * @brief 成员 A 独立控制台演示与回归测试程序
 */
int main(int argc, char* argv[]) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
#endif

    const std::string baseDir = resolveProjectRoot(argc, argv);
    BFSFinder bfs;
    DFSFinder dfs;

    // -------------------------------------------------------------------------
    // 1. 预设 5 张关卡地图：建图规模与 BFS vs DFS 实测对比
    // -------------------------------------------------------------------------
    printBanner("1. 预设迷宫地图建图统计 & BFS vs DFS 实测对比");

    const std::vector<std::string> mapFiles = {
        "maps/level_1_20x20.txt",
        "maps/level_2a_25x25.txt",
        "maps/level_2b_25x25_trap.txt",
        "maps/level_3a_31x31_fog.txt",
        "maps/level_3b_31x31_master.txt"
    };

    std::cout << std::left
              << std::setw(30) << "地图文件"
              << std::setw(9)  << "尺寸"
              << std::setw(11) << "顶点V/边E"
              << std::setw(10) << "BFS步数"
              << std::setw(10) << "BFS访问"
              << std::setw(10) << "DFS步数"
              << std::setw(10) << "DFS访问" << "\n";
    std::cout << std::string(90, '-') << "\n";

    for (const auto& rel : mapFiles) {
        MazeMap map;
        std::string err;
        CHECK_TRUE(map.loadFromFile(baseDir + rel, err), "预设地图加载失败: " + err);

        const SearchResult rBfs = bfs.findPath(map, map.start(), map.end());
        const SearchResult rDfs = dfs.findPath(map, map.start(), map.end());
        CHECK_TRUE(rBfs.found && rDfs.found, "预设关卡必须连通: " + rel);
        CHECK_TRUE(rBfs.path.size() <= rDfs.path.size(), "BFS 路径长度必须 <= DFS");

        std::string sizeStr = std::to_string(map.rows()) + "x" + std::to_string(map.cols());
        std::string veStr = std::to_string(map.vertexCount()) + "/" + std::to_string(map.edgeCount());

        std::cout << std::left
                  << std::setw(30) << rel
                  << std::setw(9)  << sizeStr
                  << std::setw(11) << veStr
                  << std::setw(10) << (rBfs.path.size() - 1)
                  << std::setw(10) << rBfs.visitedCount
                  << std::setw(10) << (rDfs.path.size() - 1)
                  << std::setw(10) << rDfs.visitedCount << "\n";
    }

    // -------------------------------------------------------------------------
    // 2. 边界与安全回归测试（覆盖审计报告 #1~#7）
    // -------------------------------------------------------------------------
    printBanner("2. 边界用例与隐患修复回归测试");
    {
        // 2.1 无通路与起终点重合
        MazeMap blockedMap;
        std::string err;
        CHECK_TRUE(blockedMap.loadFromFile(baseDir + "maps/test_no_path.txt", err),
                   "加载无通路测试图失败: " + err);
        SearchResult r1 = bfs.findPath(blockedMap, blockedMap.start(), blockedMap.end());
        SearchResult r2 = dfs.findPath(blockedMap, blockedMap.start(), blockedMap.end());
        CHECK_TRUE(!r1.found && !r2.found, "无通路图必须返回 found=false");
        std::cout << "[PASS] 无通路边界图: BFS/DFS 均正确返回 found=false\n";

        SearchResult samePt = bfs.findPath(blockedMap, blockedMap.start(), blockedMap.start());
        CHECK_TRUE(samePt.found && samePt.path.size() == 1, "起终点重合应返回单点路径");
        std::cout << "[PASS] 起终点重合边界: 返回单点路径（步数 0）\n";

        // 2.2 扁平序列化与还原
        MazeMap restored;
        CHECK_TRUE(restored.loadFromFlatString(blockedMap.rows(), blockedMap.cols(),
                                               blockedMap.toFlatString(), err),
                   "扁平还原失败: " + err);
        CHECK_TRUE(restored.vertexCount() == blockedMap.vertexCount(), "还原顶点数一致");
        std::cout << "[PASS] 扁平字符串序列化与还原\n";

        // 2.3 setCell 同步维护 portals_、start_、end_（隐患 #1 回归）
        MazeMap trapMap;
        CHECK_TRUE(trapMap.loadFromFile(baseDir + "maps/level_2b_25x25_trap.txt", err),
                   "加载机关图失败: " + err);
        CHECK_TRUE(trapMap.portals().size() == 2, "机关图应含 2 个传送门");
        const Point p0 = trapMap.portals()[0];
        trapMap.setCell(p0.row, p0.col, MazeMap::CELL_PATH);
        Point partner;
        CHECK_TRUE(trapMap.portals().size() == 1 && !trapMap.findPortalPartner(p0, partner),
                   "移除传送门后 portals_ 必须同步更新");
        std::cout << "[PASS] setCell 同步维护 portals_ 元数据\n";

        // 2.4 文件中间空行必须报错拦截（隐患 #4 回归）
        MazeMap badEmptyLine;
        const std::vector<std::string> linesWithGap = {"#####", "#S E#", "", "#####"};
        CHECK_TRUE(!badEmptyLine.loadFromLines(linesWithGap, err), "空行地图必须报错");
        std::cout << "[PASS] 地图中间空行拦截: " << err << "\n";

        // 2.5 不存在文件容错
        MazeMap badMap;
        CHECK_TRUE(!badMap.loadFromFile(baseDir + "maps/not_exist.txt", err), "不存在文件应失败");
        std::cout << "[PASS] 不存在文件容错提示: " << err << "\n";
    }

    // -------------------------------------------------------------------------
    // 3. 随机迷宫生成测试（Randomized DFS & Randomized Prim）
    // -------------------------------------------------------------------------
    printBanner("3. 随机迷宫生成测试（DFS / Prim）");
    {
        MazeMap mDfs = MazeGenerator::generateByDifficulty(
            MazeDifficulty::Easy, MazeGenAlgorithm::RandomizedDFS, true, 42);
        SearchResult r1 = bfs.findPath(mDfs, mDfs.start(), mDfs.end());
        CHECK_TRUE(mDfs.isValid() && r1.found, "随机 DFS 迷宫必须连通");
        std::cout << "[PASS] 随机 DFS 生成 21x21 含机关迷宫: 最短步数=" << (r1.path.size() - 1)
                  << ", 传送门数=" << mDfs.portals().size() << "\n";

        MazeMap mPrim = MazeGenerator::generateByDifficulty(
            MazeDifficulty::Medium, MazeGenAlgorithm::RandomizedPrim, true, 88);
        SearchResult r2 = bfs.findPath(mPrim, mPrim.start(), mPrim.end());
        CHECK_TRUE(mPrim.isValid() && r2.found, "随机 Prim 迷宫必须连通");
        std::cout << "[PASS] 随机 Prim 生成 27x27 含机关迷宫: 最短步数=" << (r2.path.size() - 1)
                  << ", 顶点数V=" << mPrim.vertexCount() << "\n";

        // 相同种子可精确复现，且文本导出/导入往返一致
        MazeMap mSame = MazeGenerator::generateByDifficulty(
            MazeDifficulty::Easy, MazeGenAlgorithm::RandomizedDFS, true, 42);
        CHECK_TRUE(mSame.toFlatString() == mDfs.toFlatString(), "相同种子生成的迷宫必须完全一致");
        MazeMap mFromText;
        std::string textErr;
        CHECK_TRUE(mFromText.loadFromText(mDfs.toText(), textErr), "文本导出/导入往返失败: " + textErr);
        CHECK_TRUE(mFromText.toFlatString() == mDfs.toFlatString(), "文本往返内容不一致");
        const uint64_t timeSeed = MazeGenerator::makeTimeSeed();
        CHECK_TRUE(timeSeed > 0, "时间种子必须大于 0");
        std::cout << "[PASS] 种子复现、文本导入导出往返与时间种子校验通过（示例时间种子=" << timeSeed << "）\n";
    }

    // -------------------------------------------------------------------------
    // 4. 多叉关卡树测试（含 JSON 转义与环路检测回归，隐患 #2、#3）
    // -------------------------------------------------------------------------
    printBanner("4. 多叉关卡树测试（LevelTree）");
    {
        LevelTree tree;
        std::string err;
        CHECK_TRUE(tree.loadFromFile(baseDir + "data/levels.json", err),
                   "加载 levels.json 失败: " + err);
        auto order = tree.traverseLevelOrder();
        CHECK_TRUE(order.size() == 5, "levels.json 应含 5 个关卡");
        std::cout << "[PASS] 成功加载关卡树，共 " << order.size() << " 个关卡\n";

        auto unlocked = tree.markClearedAndUnlockChildren("L1");
        CHECK_TRUE(unlocked.size() == 2, "通关 L1 应解锁 2 个子关卡");
        std::cout << "[PASS] 模拟通关 L1 后自动解锁: " << unlocked[0] << ", " << unlocked[1] << "\n";

        // 4.1 尾随反斜杠、\r\n、description 含 "id": 干扰文本的 JSON 往返解析回归
        LevelTree escTree;
        const std::string trickyJson = R"({
            "rootId": "N1",
            "nodes": [
                {
                    "id": "N1",
                    "name": "C:\\path\\",
                    "description": "fake \"id\":\"HACK\" line1\r\nline2",
                    "mapFile": "maps/a.txt",
                    "unlocked": true,
                    "cleared": false,
                    "children": []
                }
            ]
        })";
        CHECK_TRUE(escTree.loadFromJsonString(trickyJson, err), "复杂转义 JSON 解析失败: " + err);
        const LevelNode* n1 = escTree.findNode("N1");
        CHECK_TRUE(n1 != nullptr && n1->name == "C:\\path\\", "尾随反斜杠还原错误");
        CHECK_TRUE(n1->description == "fake \"id\":\"HACK\" line1\r\nline2", "\\r\\n 与转义引号还原错误");
        std::cout << "[PASS] JSON 尾随反斜杠、\\r\\n 与字段名干扰文本解析正确\n";

        // 4.2 环路配置拦截回归
        LevelTree cyclicTree;
        const std::string cyclicJson = R"({
            "rootId": "A",
            "nodes": [
                { "id": "A", "name": "A", "children": ["B"] },
                { "id": "B", "name": "B", "children": ["A"] }
            ]
        })";
        CHECK_TRUE(!cyclicTree.loadFromJsonString(cyclicJson, err), "成环关卡配置必须被拦截");
        std::cout << "[PASS] 关卡树环路检测拦截: " << err << "\n";
    }

    std::cout << "\n全部成员 A 核心数据结构、算法与审计回归测试通过！\n";
    return 0;
}
