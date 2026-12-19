#include "algo/BFSFinder.h"

#include <chrono>
#include <queue>

namespace maze {

SearchResult BFSFinder::findPath(const MazeMap& map,
                                 const Point& start,
                                 const Point& end) const {
    SearchResult result;
    result.algorithmName = name();

    const auto t0 = std::chrono::steady_clock::now();

    // 边界校验：无效地图或起终点不可通行
    if (!map.isValid() || !map.isWalkable(start.row, start.col) ||
        !map.isWalkable(end.row, end.col)) {
        return result;
    }

    // 边界情况：起点与终点重合
    if (start == end) {
        result.found = true;
        result.path = {start};
        result.visitedOrder = {start};
        result.visitedCount = 1;
        result.steps.push_back(SearchStep{start, {}});
        const auto t1 = std::chrono::steady_clock::now();
        result.elapsedMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
        return result;
    }

    const int totalCells = map.rows() * map.cols();
    std::vector<bool> visited(static_cast<size_t>(totalCells), false);
    std::vector<int> parent(static_cast<size_t>(totalCells), -1);

    // 核心数据结构：FIFO 队列
    std::queue<Point> q;
    const int startId = map.toVertexId(start);
    visited[static_cast<size_t>(startId)] = true;  // 关键：入队瞬间立刻标记已访问，避免重复入队
    q.push(start);

    bool reached = false;
    while (!q.empty()) {
        const Point curr = q.front();
        q.pop();

        result.visitedOrder.push_back(curr);
        ++result.visitedCount;

        SearchStep step;
        step.current = curr;

        if (curr == end) {
            result.steps.push_back(std::move(step));
            reached = true;
            break;
        }

        const int currId = map.toVertexId(curr);
        // 通过图的邻接表获取四邻接可通行节点
        for (const Point& next : map.neighbors(curr)) {
            const int nextId = map.toVertexId(next);
            if (!visited[static_cast<size_t>(nextId)]) {
                visited[static_cast<size_t>(nextId)] = true;
                parent[static_cast<size_t>(nextId)] = currId;
                q.push(next);
                step.addedFrontier.push_back(next);
            }
        }
        result.steps.push_back(std::move(step));
    }

    if (reached) {
        result.found = true;
        // 使用显式栈回溯前驱数组，输出正向最短路径（O(L)）
        result.path = reconstructPathWithStack(start, end, parent, map.cols());
    }

    const auto t1 = std::chrono::steady_clock::now();
    result.elapsedMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
    return result;
}

}  // namespace maze
