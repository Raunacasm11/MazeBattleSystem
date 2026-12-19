#pragma once

#include "algo/PathFinder.h"

namespace maze {

/**
 * @brief 深度优先搜索寻路器（核心数据结构：显式栈 std::stack）
 *
 * 使用显式栈实现非递归深度优先搜索，避免大尺寸迷宫下的函数递归栈溢出。
 * 作为 BFS 的对比寻路算法，其结果保证连通但不保证最短路径。
 * 时间复杂度 O(V + E)，空间复杂度 O(V)。
 */
class DFSFinder : public PathFinder {
public:
    SearchResult findPath(const MazeMap& map,
                          const Point& start,
                          const Point& end) const override;

    std::string name() const override { return "DFS"; }
};

}  // namespace maze
