#include "algo/MazeGenerator.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <random>
#include <stack>
#include <utility>
#include <vector>

namespace maze {

uint64_t MazeGenerator::makeTimeSeed() {
    const auto now = std::chrono::system_clock::now().time_since_epoch();
    return static_cast<uint64_t>(
        std::chrono::duration_cast<std::chrono::milliseconds>(now).count());
}

MazeMap MazeGenerator::generateByDifficulty(MazeDifficulty difficulty,
                                            MazeGenAlgorithm algo,
                                            bool withSpecialCells,
                                            uint64_t seed) {
    switch (difficulty) {
        case MazeDifficulty::Easy:
            return generate(21, 21, algo, withSpecialCells, 0.12, seed);
        case MazeDifficulty::Medium:
            return generate(27, 27, algo, withSpecialCells, 0.12, seed);
        case MazeDifficulty::Hard:
            return generate(33, 33, algo, withSpecialCells, 0.10, seed);
    }
    return generate(21, 21, algo, withSpecialCells, 0.12, seed);
}

MazeMap MazeGenerator::generate(int rows,
                                int cols,
                                MazeGenAlgorithm algo,
                                bool withSpecialCells,
                                double extraLoopRatio,
                                uint64_t seed) {
    // 规范为 >= 11 的奇数尺寸，保证标准墙-路交替结构
    if (rows < 11) rows = 11;
    if (cols < 11) cols = 11;
    if (rows % 2 == 0) ++rows;
    if (cols % 2 == 0) ++cols;

    std::mt19937_64 rng(seed);

    std::vector<std::string> grid(static_cast<size_t>(rows),
                                  std::string(static_cast<size_t>(cols), MazeMap::CELL_WALL));

    static constexpr std::array<std::pair<int, int>, 4> DIRS = {
        std::pair<int, int>{-2, 0},
        std::pair<int, int>{2, 0},
        std::pair<int, int>{0, -2},
        std::pair<int, int>{0, 2}
    };

    if (algo == MazeGenAlgorithm::RandomizedDFS) {
        // 使用显式栈执行随机深度优先回溯挖路
        std::stack<Point> stk;
        grid[1][1] = MazeMap::CELL_PATH;
        stk.push(Point{1, 1});

        while (!stk.empty()) {
            const Point curr = stk.top();
            std::array<std::pair<int, int>, 4> shuffled = DIRS;
            std::shuffle(shuffled.begin(), shuffled.end(), rng);

            bool carved = false;
            for (const auto& d : shuffled) {
                const int nr = curr.row + d.first;
                const int nc = curr.col + d.second;
                if (nr >= 1 && nr < rows - 1 && nc >= 1 && nc < cols - 1 &&
                    grid[static_cast<size_t>(nr)][static_cast<size_t>(nc)] == MazeMap::CELL_WALL) {
                    grid[static_cast<size_t>(curr.row + d.first / 2)]
                        [static_cast<size_t>(curr.col + d.second / 2)] = MazeMap::CELL_PATH;
                    grid[static_cast<size_t>(nr)][static_cast<size_t>(nc)] = MazeMap::CELL_PATH;
                    stk.push(Point{nr, nc});
                    carved = true;
                    break;
                }
            }
            if (!carved) {
                stk.pop();
            }
        }
    } else {
        // 随机 Prim 算法：维护候选边（墙两侧格子），随机打通拓展生成树
        struct WallEdge {
            Point from;
            Point to;
        };
        std::vector<WallEdge> frontier;
        grid[1][1] = MazeMap::CELL_PATH;

        auto pushFrontier = [&](int r, int c) {
            for (const auto& d : DIRS) {
                const int nr = r + d.first;
                const int nc = c + d.second;
                if (nr >= 1 && nr < rows - 1 && nc >= 1 && nc < cols - 1 &&
                    grid[static_cast<size_t>(nr)][static_cast<size_t>(nc)] == MazeMap::CELL_WALL) {
                    frontier.push_back(WallEdge{Point{r, c}, Point{nr, nc}});
                }
            }
        };

        pushFrontier(1, 1);
        while (!frontier.empty()) {
            std::uniform_int_distribution<size_t> dist(0, frontier.size() - 1);
            const size_t idx = dist(rng);
            const WallEdge edge = frontier[idx];
            frontier[idx] = frontier.back();
            frontier.pop_back();

            if (grid[static_cast<size_t>(edge.to.row)][static_cast<size_t>(edge.to.col)] ==
                MazeMap::CELL_WALL) {
                const int midR = (edge.from.row + edge.to.row) / 2;
                const int midC = (edge.from.col + edge.to.col) / 2;
                grid[static_cast<size_t>(midR)][static_cast<size_t>(midC)] = MazeMap::CELL_PATH;
                grid[static_cast<size_t>(edge.to.row)][static_cast<size_t>(edge.to.col)] =
                    MazeMap::CELL_PATH;
                pushFrontier(edge.to.row, edge.to.col);
            }
        }
    }

    // 按比例额外打通少量内墙，制造多条通路以便对比 BFS 最短路径与 DFS 路径
    if (extraLoopRatio > 0.0) {
        std::uniform_real_distribution<double> prob(0.0, 1.0);
        for (int r = 2; r < rows - 2; ++r) {
            for (int c = 2; c < cols - 2; ++c) {
                if (grid[static_cast<size_t>(r)][static_cast<size_t>(c)] == MazeMap::CELL_WALL) {
                    const bool horizOpen =
                        grid[static_cast<size_t>(r)][static_cast<size_t>(c - 1)] == MazeMap::CELL_PATH &&
                        grid[static_cast<size_t>(r)][static_cast<size_t>(c + 1)] == MazeMap::CELL_PATH;
                    const bool vertOpen =
                        grid[static_cast<size_t>(r - 1)][static_cast<size_t>(c)] == MazeMap::CELL_PATH &&
                        grid[static_cast<size_t>(r + 1)][static_cast<size_t>(c)] == MazeMap::CELL_PATH;
                    if ((horizOpen || vertOpen) && prob(rng) < extraLoopRatio) {
                        grid[static_cast<size_t>(r)][static_cast<size_t>(c)] = MazeMap::CELL_PATH;
                    }
                }
            }
        }
    }

    // 设置起点与终点
    grid[1][1] = MazeMap::CELL_START;
    grid[static_cast<size_t>(rows - 2)][static_cast<size_t>(cols - 2)] = MazeMap::CELL_END;

    // 可选放置特殊机关格：成对传送门(P)、传送卷轴道具(I)、陷阱格(T)
    if (withSpecialCells) {
        std::vector<Point> walkables;
        for (int r = 1; r < rows - 1; ++r) {
            for (int c = 1; c < cols - 1; ++c) {
                if (grid[static_cast<size_t>(r)][static_cast<size_t>(c)] == MazeMap::CELL_PATH) {
                    walkables.push_back(Point{r, c});
                }
            }
        }
        std::shuffle(walkables.begin(), walkables.end(), rng);
        size_t cursor = 0;
        if (walkables.size() >= 2) {
            grid[static_cast<size_t>(walkables[cursor].row)]
                [static_cast<size_t>(walkables[cursor].col)] = MazeMap::CELL_PORTAL;
            ++cursor;
            grid[static_cast<size_t>(walkables[cursor].row)]
                [static_cast<size_t>(walkables[cursor].col)] = MazeMap::CELL_PORTAL;
            ++cursor;
        }
        const size_t itemCount = std::min<size_t>(3, walkables.size() - cursor);
        for (size_t i = 0; i < itemCount; ++i, ++cursor) {
            grid[static_cast<size_t>(walkables[cursor].row)]
                [static_cast<size_t>(walkables[cursor].col)] = MazeMap::CELL_ITEM;
        }
        const size_t trapCount = std::min<size_t>(5, walkables.size() - cursor);
        for (size_t i = 0; i < trapCount; ++i, ++cursor) {
            grid[static_cast<size_t>(walkables[cursor].row)]
                [static_cast<size_t>(walkables[cursor].col)] = MazeMap::CELL_TRAP;
        }
    }

    MazeMap map;
    std::string err;
    if (!map.loadFromLines(grid, err)) {
        // 理论上构造参数保证合法；若异常则返回空地图以便调用方通过 isValid() 捕获
        return MazeMap{};
    }
    return map;
}

}  // namespace maze
