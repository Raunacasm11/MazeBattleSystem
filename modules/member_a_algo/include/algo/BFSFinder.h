#pragma once

#include "algo/PathFinder.h"

namespace maze {

/**
 * @brief 广度优先搜索寻路器（核心数据结构：队列 std::queue）
 *
 * 按层由近及远扩展迷宫图顶点，首次到达终点时必然得到边数最少的最短路径。
 * 时间复杂度 O(V + E)，空间复杂度 O(V)。
 */
class BFSFinder : public PathFinder {
public:
    SearchResult findPath(const MazeMap& map,
                          const Point& start,
                          const Point& end) const override;

    std::string name() const override { return "BFS"; }
};

}  // namespace maze
