#include "algo/DFSFinder.h"

#include <chrono>
#include <stack>

namespace maze {

SearchResult DFSFinder::findPath(const MazeMap& map,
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

    // 核心数据结构：显式栈（后进先出，非递归实现，避免大图爆栈）
    std::stack<Point> stk;
    const int startId = map.toVertexId(start);
    visited[static_cast<size_t>(startId)] = true;
    stk.push(start);

    bool reached = false;
    while (!stk.empty()) {
        const Point curr = stk.top();
        stk.pop();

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
        const std::vector<Point> adj = map.neighbors(curr);
        for (const Point& next : adj) {
            const int nextId = map.toVertexId(next);
            if (!visited[static_cast<size_t>(nextId)]) {
                visited[static_cast<size_t>(nextId)] = true;
                parent[static_cast<size_t>(nextId)] = currId;
                stk.push(next);
                step.addedFrontier.push_back(next);
            }
        }
        result.steps.push_back(std::move(step));
    }

    if (reached) {
        result.found = true;
        // 同样使用显式栈回溯还原正向路径
        result.path = reconstructPathWithStack(start, end, parent, map.cols());
    }

    const auto t1 = std::chrono::steady_clock::now();
    result.elapsedMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
    return result;
}

}  // namespace maze
