#pragma once

#include <cstdint>
#include <string>

#include "algo/MazeMap.h"

namespace maze {

/**
 * @brief 随机迷宫生成算法类型
 */
enum class MazeGenAlgorithm {
    RandomizedDFS,   ///< 随机深度优先回溯（长走廊特征）
    RandomizedPrim   ///< 随机 Prim 最小生成树（多岔路特征）
};

/**
 * @brief 随机迷宫难度档位
 */
enum class MazeDifficulty {
    Easy,    ///< 21x21
    Medium,  ///< 27x27
    Hard     ///< 33x33
};

/**
 * @brief 随机迷宫生成器（支持显式随机数种子与时间种子）
 *
 * 保证生成的迷宫起点 (1, 1) 与终点 (rows-2, cols-2) 100% 连通，
 * 支持设置尺寸、选择 DFS/Prim 算法、按比例打通环路及可选生成特殊机制格。
 */
class MazeGenerator {
public:
    /**
     * @brief 生成基于当前系统时间的随机数种子（毫秒级 Unix 时间戳）
     */
    static uint64_t makeTimeSeed();

    /**
     * @brief 按难度档位快速生成随机迷宫
     * @param seed 随机数种子（默认调用 makeTimeSeed()；传入任意整数可精确复现）
     */
    static MazeMap generateByDifficulty(MazeDifficulty difficulty,
                                        MazeGenAlgorithm algo,
                                        bool withSpecialCells = false,
                                        uint64_t seed = makeTimeSeed());

    /**
     * @brief 按指定尺寸与参数生成随机连通迷宫
     * @param rows             行数（内部会自动规范为 >= 11 的奇数）
     * @param cols             列数（内部会自动规范为 >= 11 的奇数）
     * @param algo             生成算法（RandomizedDFS / RandomizedPrim）
     * @param withSpecialCells 是否随机放置陷阱格(T)、成对传送门(P)与瞬移道具(I)
     * @param extraLoopRatio   额外打通内墙比例（制造多分支以对比 BFS/DFS）
     * @param seed             随机数种子（默认调用 makeTimeSeed()；传入任意整数可精确复现）
     */
    static MazeMap generate(int rows,
                            int cols,
                            MazeGenAlgorithm algo,
                            bool withSpecialCells = false,
                            double extraLoopRatio = 0.10,
                            uint64_t seed = makeTimeSeed());
};

}  // namespace maze
