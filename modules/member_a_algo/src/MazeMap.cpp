#include "algo/MazeMap.h"

#include <filesystem>
#include <fstream>
#include <sstream>

namespace maze {

bool MazeMap::isSupportedChar(char ch) {
    return ch == CELL_WALL || ch == CELL_PATH || ch == CELL_START ||
           ch == CELL_END || ch == CELL_TRAP || ch == CELL_PORTAL ||
           ch == CELL_ITEM;
}

bool MazeMap::loadFromFile(const std::string& utf8Path, std::string& errMsg) {
    // 使用 std::filesystem::u8path 兼容 Windows 下的 UTF-8 中文路径（MSVC 与 MinGW 均支持）
    std::filesystem::path fsPath = std::filesystem::u8path(utf8Path);
    std::ifstream fin(fsPath, std::ios::binary);
    if (!fin.is_open()) {
        errMsg = "无法打开地图文件: " + utf8Path;
        return false;
    }

    std::ostringstream oss;
    oss << fin.rdbuf();
    const std::string content = oss.str();
    if (content.empty()) {
        errMsg = "地图文件内容为空: " + utf8Path;
        return false;
    }
    return loadFromText(content, errMsg);
}

bool MazeMap::loadFromText(const std::string& text, std::string& errMsg) {
    if (text.empty()) {
        errMsg = "地图文本内容为空";
        return false;
    }

    std::istringstream iss(text);
    std::vector<std::string> lines;
    std::string line;
    bool firstLine = true;
    while (std::getline(iss, line)) {
        // 兼容 Windows CRLF 行尾，去除末尾 '\r'
        if (!line.empty() && line.back() == '\r') {
            line.pop_back();
        }
        // 兼容可能存在的 UTF-8 BOM 头（EF BB BF）
        if (firstLine) {
            firstLine = false;
            if (line.size() >= 3 &&
                static_cast<unsigned char>(line[0]) == 0xEF &&
                static_cast<unsigned char>(line[1]) == 0xBB &&
                static_cast<unsigned char>(line[2]) == 0xBF) {
                line.erase(0, 3);
            }
        }
        lines.push_back(line);
    }

    // 仅裁剪文件末尾的连续空行；文件中间出现空行将保留并在后续校验中明确报错
    while (!lines.empty() && lines.back().empty()) {
        lines.pop_back();
    }

    if (lines.empty()) {
        errMsg = "地图文本内容为空";
        return false;
    }

    for (size_t r = 0; r < lines.size(); ++r) {
        if (lines[r].empty()) {
            errMsg = "地图第 " + std::to_string(r + 1) + " 行为非法空行";
            return false;
        }
    }

    return loadFromLines(lines, errMsg);
}

std::string MazeMap::toText() const {
    std::ostringstream oss;
    for (const auto& rowStr : grid_) {
        oss << rowStr << '\n';
    }
    return oss.str();
}

bool MazeMap::loadFromLines(const std::vector<std::string>& lines, std::string& errMsg) {
    if (lines.empty()) {
        errMsg = "地图数据为空";
        return false;
    }

    const int newRows = static_cast<int>(lines.size());
    const int newCols = static_cast<int>(lines[0].size());
    if (newRows < 3 || newCols < 3) {
        errMsg = "地图尺寸过小（至少需要 3x3）";
        return false;
    }

    int startCount = 0;
    int endCount = 0;
    Point foundStart{0, 0};
    Point foundEnd{0, 0};
    std::vector<Point> foundPortals;

    // 逐行校验长度一致性、合法字符、唯一起点与终点
    for (int r = 0; r < newRows; ++r) {
        if (static_cast<int>(lines[static_cast<size_t>(r)].size()) != newCols) {
            std::ostringstream oss;
            oss << "地图第 " << (r + 1) << " 行列数不一致（期望 " << newCols
                << "，实际 " << lines[static_cast<size_t>(r)].size() << "）";
            errMsg = oss.str();
            return false;
        }
        for (int c = 0; c < newCols; ++c) {
            char ch = lines[static_cast<size_t>(r)][static_cast<size_t>(c)];
            if (!isSupportedChar(ch)) {
                std::ostringstream oss;
                oss << "地图包含非法字符 '" << ch << "'（位置: " << r << "," << c << "）";
                errMsg = oss.str();
                return false;
            }
            if (ch == CELL_START) {
                ++startCount;
                foundStart = Point{r, c};
            } else if (ch == CELL_END) {
                ++endCount;
                foundEnd = Point{r, c};
            } else if (ch == CELL_PORTAL) {
                foundPortals.push_back(Point{r, c});
            }
        }
    }

    if (startCount != 1) {
        errMsg = "地图必须且只能包含 1 个起点 'S'（当前数量: " + std::to_string(startCount) + "）";
        return false;
    }
    if (endCount != 1) {
        errMsg = "地图必须且只能包含 1 个终点 'E'（当前数量: " + std::to_string(endCount) + "）";
        return false;
    }
    if (!foundPortals.empty() && foundPortals.size() != 2) {
        errMsg = "传送门 'P' 必须成对出现（0 个或 2 个，当前数量: " +
                 std::to_string(foundPortals.size()) + "）";
        return false;
    }

    // 校验通过，写入成员变量并构建图邻接表
    rows_ = newRows;
    cols_ = newCols;
    start_ = foundStart;
    end_ = foundEnd;
    grid_ = lines;
    portals_ = std::move(foundPortals);
    buildAdjacencyList();
    return true;
}

bool MazeMap::loadFromFlatString(int rows, int cols, const std::string& flat, std::string& errMsg) {
    if (rows < 3 || cols < 3) {
        errMsg = "扁平地图尺寸非法";
        return false;
    }
    const size_t expectedSize = static_cast<size_t>(rows) * static_cast<size_t>(cols);
    if (flat.size() != expectedSize) {
        errMsg = "扁平地图数据长度不匹配（期望 " + std::to_string(expectedSize) +
                 "，实际 " + std::to_string(flat.size()) + "）";
        return false;
    }

    std::vector<std::string> lines;
    lines.reserve(static_cast<size_t>(rows));
    for (int r = 0; r < rows; ++r) {
        lines.push_back(flat.substr(static_cast<size_t>(r * cols), static_cast<size_t>(cols)));
    }
    return loadFromLines(lines, errMsg);
}

bool MazeMap::saveToFile(const std::string& utf8Path, std::string& errMsg) const {
    if (!isValid()) {
        errMsg = "当前地图为空，无法保存";
        return false;
    }

    std::filesystem::path fsPath = std::filesystem::u8path(utf8Path);
    if (fsPath.has_parent_path()) {
        std::error_code ec;
        std::filesystem::create_directories(fsPath.parent_path(), ec);
    }

    std::ofstream fout(fsPath, std::ios::binary);
    if (!fout.is_open()) {
        errMsg = "无法写入地图文件: " + utf8Path;
        return false;
    }
    for (const auto& rowStr : grid_) {
        fout << rowStr << '\n';
    }
    return true;
}

std::string MazeMap::toFlatString() const {
    std::string flat;
    flat.reserve(static_cast<size_t>(rows_) * static_cast<size_t>(cols_));
    for (const auto& rowStr : grid_) {
        flat += rowStr;
    }
    return flat;
}

void MazeMap::buildAdjacencyList() {
    const int totalCells = rows_ * cols_;
    adjList_.assign(static_cast<size_t>(totalCells), {});
    vertexCount_ = 0;
    int directedEdges = 0;

    // 四方向偏移：上、下、左、右
    static constexpr int DR[4] = {-1, 1, 0, 0};
    static constexpr int DC[4] = {0, 0, -1, 1};

    for (int r = 0; r < rows_; ++r) {
        for (int c = 0; c < cols_; ++c) {
            if (!isWalkable(r, c)) {
                continue;  // 墙体不作为图顶点
            }
            ++vertexCount_;
            const int u = toVertexId(r, c);
            for (int d = 0; d < 4; ++d) {
                const int nr = r + DR[d];
                const int nc = c + DC[d];
                if (isWalkable(nr, nc)) {
                    adjList_[static_cast<size_t>(u)].push_back(toVertexId(nr, nc));
                    ++directedEdges;
                }
            }
        }
    }

    // 无向图中每条边在两个端点的邻接表中各存一次
    edgeCount_ = directedEdges / 2;
}

std::vector<Point> MazeMap::neighbors(const Point& pos) const {
    std::vector<Point> result;
    if (!isWalkable(pos.row, pos.col)) {
        return result;
    }
    const int u = toVertexId(pos);
    const auto& adj = adjList_[static_cast<size_t>(u)];
    result.reserve(adj.size());
    for (int v : adj) {
        result.push_back(fromVertexId(v));
    }
    return result;
}

bool MazeMap::isInBounds(int row, int col) const {
    return row >= 0 && row < rows_ && col >= 0 && col < cols_;
}

bool MazeMap::isWalkable(int row, int col) const {
    if (!isInBounds(row, col)) {
        return false;
    }
    return grid_[static_cast<size_t>(row)][static_cast<size_t>(col)] != CELL_WALL;
}

char MazeMap::cellAt(int row, int col) const {
    if (!isInBounds(row, col)) {
        return CELL_WALL;
    }
    return grid_[static_cast<size_t>(row)][static_cast<size_t>(col)];
}

void MazeMap::setCell(int row, int col, char ch) {
    if (!isInBounds(row, col) || !isSupportedChar(ch)) {
        return;
    }
    char& target = grid_[static_cast<size_t>(row)][static_cast<size_t>(col)];
    const char oldCh = target;
    if (oldCh == ch) {
        return;
    }

    const bool oldWalkable = (oldCh != CELL_WALL);
    const bool newWalkable = (ch != CELL_WALL);
    target = ch;

    // 同步维护起点、终点元数据
    if (ch == CELL_START) {
        start_ = Point{row, col};
    } else if (ch == CELL_END) {
        end_ = Point{row, col};
    }

    // 同步维护传送门列表，避免动态移除/修改传送门后残留失效坐标
    if (oldCh == CELL_PORTAL || ch == CELL_PORTAL) {
        portals_.clear();
        for (int r = 0; r < rows_; ++r) {
            for (int c = 0; c < cols_; ++c) {
                if (grid_[static_cast<size_t>(r)][static_cast<size_t>(c)] == CELL_PORTAL) {
                    portals_.push_back(Point{r, c});
                }
            }
        }
    }

    // 仅当“墙体与可通行”属性发生变化时才重建邻接表，避免拾取道具/触发陷阱产生 O(R*C) 无谓开销
    if (oldWalkable != newWalkable) {
        buildAdjacencyList();
    }
}

bool MazeMap::findPortalPartner(const Point& pos, Point& target) const {
    if (portals_.size() != 2) {
        return false;
    }
    if (pos == portals_[0]) {
        target = portals_[1];
        return true;
    }
    if (pos == portals_[1]) {
        target = portals_[0];
        return true;
    }
    return false;
}

}  // namespace maze
