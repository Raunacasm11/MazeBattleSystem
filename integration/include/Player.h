#pragma once

#include <chrono>
#include <string>
#include <vector>

#include "algo/MazeMap.h"

namespace maze {

/**
 * @brief 玩家角色实体类
 *
 * 保存单机/联机角色的实时坐标、朝向、步数、用时惩罚、传送卷轴道具数量、
 * 计时起点与视野迷雾探索状态矩阵。
 */
class Player {
public:
    int id = 1;                       ///< 编号（单机为 1，联机为 1 或 2）
    std::string name = "用户1";       ///< 用户名
    Point pos{0, 0};                  ///< 当前网格坐标
    int facingDr = 0;                 ///< 当前面朝方向行偏移（默认向右）
    int facingDc = 1;                 ///< 当前面朝方向列偏移
    int steps = 0;                    ///< 已走步数（含陷阱惩罚步数）
    int teleportCharges = 0;          ///< 背包内传送卷轴数量（拾取 'I' 获得）
    double penaltySec = 0.0;          ///< 踩中陷阱累计的时间惩罚（秒）
    bool timerStarted = false;        ///< 是否已迈出第一步并开始计时
    bool finished = false;            ///< 是否已到达终点
    double finalElapsedSec = 0.0;     ///< 通关瞬间定格的最终用时（秒）
    std::chrono::steady_clock::time_point startTime;

    /// 探索矩阵：0=未探索，1=曾探索（半暗），2=当前视野内（全亮）
    std::vector<std::vector<int>> fogMatrix;

    /**
     * @brief 重置玩家状态到指定地图起点并初始化迷雾矩阵
     */
    void reset(const Point& startPos, int rows, int cols, int fogRadius = 3) {
        pos = startPos;
        facingDr = 0;
        facingDc = 1;
        steps = 0;
        teleportCharges = 0;
        penaltySec = 0.0;
        timerStarted = false;
        finished = false;
        finalElapsedSec = 0.0;
        fogMatrix.assign(static_cast<size_t>(rows),
                         std::vector<int>(static_cast<size_t>(cols), 0));
        updateFog(rows, cols, fogRadius);
    }

    /**
     * @brief 计算当前累计用时（秒，含陷阱惩罚）
     */
    double currentElapsedSec() const {
        if (finished) {
            return finalElapsedSec;
        }
        if (!timerStarted) {
            return penaltySec;
        }
        const auto now = std::chrono::steady_clock::now();
        const double sec = std::chrono::duration<double>(now - startTime).count();
        return sec + penaltySec;
    }

    /**
     * @brief 刷新以当前位置为中心的径向视野迷雾矩阵
     */
    void updateFog(int rows, int cols, int radius = 3) {
        if (static_cast<int>(fogMatrix.size()) != rows ||
            (rows > 0 && static_cast<int>(fogMatrix[0].size()) != cols)) {
            fogMatrix.assign(static_cast<size_t>(rows),
                             std::vector<int>(static_cast<size_t>(cols), 0));
        }
        const int r2 = radius * radius;
        for (int r = 0; r < rows; ++r) {
            for (int c = 0; c < cols; ++c) {
                const int dr = r - pos.row;
                const int dc = c - pos.col;
                if (dr * dr + dc * dc <= r2) {
                    fogMatrix[static_cast<size_t>(r)][static_cast<size_t>(c)] = 2;
                } else if (fogMatrix[static_cast<size_t>(r)][static_cast<size_t>(c)] == 2) {
                    fogMatrix[static_cast<size_t>(r)][static_cast<size_t>(c)] = 1;
                }
            }
        }
    }
};

}  // namespace maze
