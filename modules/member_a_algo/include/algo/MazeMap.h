#pragma once

#include <string>
#include <utility>
#include <vector>

namespace maze {

/**
 * @brief 二维网格坐标点结构体
 */
struct Point {
    int row = 0;  ///< 行号（从 0 开始）
    int col = 0;  ///< 列号（从 0 开始）

    bool operator==(const Point& other) const {
        return row == other.row && col == other.col;
    }

    bool operator!=(const Point& other) const {
        return !(*this == other);
    }

    bool operator<(const Point& other) const {
        if (row != other.row) {
            return row < other.row;
        }
        return col < other.col;
    }
};

/**
 * @brief 迷宫地图类（核心数据结构：图 —— 显式邻接表 + 二维网格）
 *
 * 将每个可通行格（非墙 '#'）抽象为图中的顶点 V，上下左右相邻的可通行格之间
 * 建立无向边 E。墙体不参与建图。支持标准四符号（#、空格、S、E）及进阶扩展
 * 符号（T 陷阱格、P 成对传送门、I 传送卷轴道具）。
 */
class MazeMap {
public:
    static constexpr char CELL_WALL   = '#';  ///< 墙（不可通行）
    static constexpr char CELL_PATH   = ' ';  ///< 普通通路
    static constexpr char CELL_START  = 'S';  ///< 起点
    static constexpr char CELL_END    = 'E';  ///< 终点
    static constexpr char CELL_TRAP   = 'T';  ///< 陷阱格（步数与时间惩罚）
    static constexpr char CELL_PORTAL = 'P';  ///< 成对传送门
    static constexpr char CELL_ITEM   = 'I';  ///< 传送卷轴道具

    MazeMap() = default;

    /**
     * @brief 从 UTF-8 路径加载迷宫文本文件（兼容 Windows 中文路径与 CRLF）
     * @param utf8Path 文件路径（UTF-8 编码）
     * @param errMsg   失败时返回的错误原因
     * @return true 加载并建图成功；false 加载失败
     */
    bool loadFromFile(const std::string& utf8Path, std::string& errMsg);

    /**
     * @brief 从 UTF-8 文本内容加载迷宫（兼容 BOM、CRLF/LF，拒绝中间空行与非法字符）
     * @param text   迷宫文本内容
     * @param errMsg 失败时返回的错误原因
     * @return true 加载并建图成功；false 加载失败
     */
    bool loadFromText(const std::string& text, std::string& errMsg);

    /**
     * @brief 导出为标准 UTF-8 多行迷宫文本（使用 '\\n' 换行）
     */
    std::string toText() const;

    /**
     * @brief 从多行字符串加载迷宫并构建邻接表
     */
    bool loadFromLines(const std::vector<std::string>& lines, std::string& errMsg);

    /**
     * @brief 从网络协议扁平字符串加载迷宫（配合 MAP_DATA 协议）
     * @param rows 地图行数
     * @param cols 地图列数
     * @param flat 长度为 rows * cols 的扁平字符串
     * @param errMsg 失败原因
     */
    bool loadFromFlatString(int rows, int cols, const std::string& flat, std::string& errMsg);

    /**
     * @brief 将当前迷宫保存为 UTF-8 文本文件
     */
    bool saveToFile(const std::string& utf8Path, std::string& errMsg) const;

    /**
     * @brief 序列化为扁平字符串（供网络下发 MAP_DATA 使用）
     */
    std::string toFlatString() const;

    /**
     * @brief 返回指定坐标在图中的四邻接可通行顶点（直接查询邻接表）
     * @param pos 目标坐标
     * @return 相邻可通行顶点列表
     */
    std::vector<Point> neighbors(const Point& pos) const;

    /**
     * @brief 判断坐标是否在地图合法范围内
     */
    bool isInBounds(int row, int col) const;

    /**
     * @brief 判断坐标是否为可通行格（非墙且未越界）
     */
    bool isWalkable(int row, int col) const;

    /**
     * @brief 获取指定格子的字符类型
     */
    char cellAt(int row, int col) const;

    /**
     * @brief 修改指定格子的字符类型（如拾取道具或触发陷阱后更新为普通通路）
     */
    void setCell(int row, int col, char ch);

    /**
     * @brief 查找成对传送门的另一端坐标
     * @param pos    当前传送门位置
     * @param target 输出另一端传送门位置
     * @return true 存在配对传送门；false 非传送门或未成对
     */
    bool findPortalPartner(const Point& pos, Point& target) const;

    /**
     * @brief 坐标与顶点编号的双向转换
     */
    int toVertexId(const Point& pos) const { return pos.row * cols_ + pos.col; }
    int toVertexId(int row, int col) const { return row * cols_ + col; }
    Point fromVertexId(int id) const { return Point{id / cols_, id % cols_}; }

    int rows() const { return rows_; }
    int cols() const { return cols_; }
    Point start() const { return start_; }
    Point end() const { return end_; }
    int vertexCount() const { return vertexCount_; }
    int edgeCount() const { return edgeCount_; }
    bool isValid() const { return rows_ > 0 && cols_ > 0; }
    const std::vector<std::string>& grid() const { return grid_; }
    const std::vector<Point>& portals() const { return portals_; }

    /**
     * @brief 校验单个字符是否为本系统支持的合法迷宫符号
     */
    static bool isSupportedChar(char ch);

private:
    /**
     * @brief 根据二维网格构建显式邻接表（时间复杂度 O(V + E)）
     */
    void buildAdjacencyList();

    int rows_ = 0;
    int cols_ = 0;
    Point start_{0, 0};
    Point end_{0, 0};
    int vertexCount_ = 0;  ///< 可通行顶点数 V
    int edgeCount_ = 0;    ///< 无向边数 E

    std::vector<std::string> grid_;           ///< 二维网格数据
    std::vector<std::vector<int>> adjList_;   ///< 显式邻接表（按 row * cols + col 索引）
    std::vector<Point> portals_;              ///< 传送门坐标列表
};

}  // namespace maze
