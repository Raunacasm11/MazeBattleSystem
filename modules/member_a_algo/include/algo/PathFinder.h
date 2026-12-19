#pragma once

#include <stack>
#include <string>
#include <vector>

#include "algo/MazeMap.h"

namespace maze {

/**
 * @brief 单步搜索过程记录（用于前端“搜索过程可视化”加分项）
 */
struct SearchStep {
    Point current;                      ///< 本步出队/出栈并展开的已访问节点
    std::vector<Point> addedFrontier;   ///< 本步新加入待探索队列/栈的前沿节点
};

/**
 * @brief 寻路算法统一输出结果
 */
struct SearchResult {
    bool found = false;                 ///< 是否找到可行路径
    std::string algorithmName;          ///< 算法名称（"BFS" 或 "DFS"）
    std::vector<Point> path;            ///< 从起点到终点的正向路径序列
    std::vector<Point> visitedOrder;    ///< 节点访问顺序列表
    std::vector<SearchStep> steps;      ///< 逐帧搜索过程记录
    int visitedCount = 0;               ///< 实际访问的节点总数
    double elapsedMs = 0.0;             ///< 算法纯计算耗时（毫秒）
};

/**
 * @brief 寻路算法抽象基类（策略模式契约）
 *
 * 所有具体寻路算法（BFSFinder、DFSFinder 等）继承本类并实现 findPath。
 * 算法层完全独立于图形界面与网络模块，便于多态替换与控制台独立自测。
 */
class PathFinder {
public:
    virtual ~PathFinder() = default;

    /**
     * @brief 计算从起点到终点的路径
     * @param map   迷宫图对象
     * @param start 起点坐标
     * @param end   终点坐标
     * @return SearchResult 包含路径、访问顺序与性能统计
     */
    virtual SearchResult findPath(const MazeMap& map,
                                  const Point& start,
                                  const Point& end) const = 0;

    /**
     * @brief 返回算法名称标识
     */
    virtual std::string name() const = 0;

protected:
    /**
     * @brief 使用显式栈（std::stack）根据前驱数组回溯还原正向路径
     *
     * 时间复杂度 O(L)，空间复杂度 O(L)，其中 L 为路径长度。
     * 从终点沿 parent 反向压栈直至起点，再依次出栈即可得到正向路径序列。
     *
     * @param start  起点坐标
     * @param end    终点坐标
     * @param parent 前驱顶点编号数组（-1 表示无前驱）
     * @param cols   地图列数（用于顶点编号与坐标转换）
     * @return 从起点到终点的正向路径
     */
    static std::vector<Point> reconstructPathWithStack(const Point& start,
                                                       const Point& end,
                                                       const std::vector<int>& parent,
                                                       int cols) {
        std::stack<Point> reverseStack;
        if (cols <= 0 || parent.empty()) {
            return {};
        }

        const int totalSize = static_cast<int>(parent.size());
        const int startId = start.row * cols + start.col;
        int currId = end.row * cols + end.col;
        if (startId < 0 || startId >= totalSize || currId < 0 || currId >= totalSize) {
            return {};
        }

        // 从终点反向压入显式栈，并加入越界与最大步数保护防止异常 parent 数组成环
        size_t steps = 0;
        while (currId != -1) {
            if (currId < 0 || currId >= totalSize || steps > parent.size()) {
                return {};
            }
            reverseStack.push(Point{currId / cols, currId % cols});
            if (currId == startId) {
                break;
            }
            currId = parent[static_cast<size_t>(currId)];
            ++steps;
        }

        // 若栈顶不是起点，说明路径断裂
        if (reverseStack.empty() || !(reverseStack.top() == start)) {
            return {};
        }

        // 依次出栈输出从起点到终点的正向路径
        std::vector<Point> forwardPath;
        forwardPath.reserve(reverseStack.size());
        while (!reverseStack.empty()) {
            forwardPath.push_back(reverseStack.top());
            reverseStack.pop();
        }
        return forwardPath;
    }
};

}  // namespace maze
