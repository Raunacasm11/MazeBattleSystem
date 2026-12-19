#include "algo/LevelTree.h"

#include <cctype>
#include <filesystem>
#include <fstream>
#include <functional>
#include <queue>
#include <sstream>
#include <unordered_set>

namespace maze {

namespace {

/**
 * @brief 轻量级标准递归下降 JSON 解析器（零第三方依赖）
 *
 * 严格按照 JSON 词法/语法规则解析对象、数组、字符串（完整处理 \\ \" \/ \b \f \n \r \t）、
 * 布尔值、数字与 null，彻底避免基于子串查找导致的转义误判与字段值干扰问题。
 */
struct JsonValue {
    enum class Type { Null, Bool, Number, String, Array, Object };
    Type type = Type::Null;
    bool boolVal = false;
    double numVal = 0.0;
    std::string strVal;
    std::vector<JsonValue> arrVal;
    std::unordered_map<std::string, JsonValue> objVal;
};

class MiniJsonParser {
public:
    explicit MiniJsonParser(const std::string& src) : src_(src) {}

    bool parse(JsonValue& out, std::string& errMsg) {
        // 兼容可能存在的 UTF-8 BOM
        if (src_.size() >= 3 &&
            static_cast<unsigned char>(src_[0]) == 0xEF &&
            static_cast<unsigned char>(src_[1]) == 0xBB &&
            static_cast<unsigned char>(src_[2]) == 0xBF) {
            pos_ = 3;
        }
        skipWs();
        if (!parseValue(out, errMsg)) {
            return false;
        }
        skipWs();
        if (pos_ != src_.size()) {
            errMsg = "JSON 末尾存在多余非法字符（偏移 " + std::to_string(pos_) + "）";
            return false;
        }
        return true;
    }

private:
    void skipWs() {
        while (pos_ < src_.size() &&
               std::isspace(static_cast<unsigned char>(src_[pos_]))) {
            ++pos_;
        }
    }

    bool parseValue(JsonValue& out, std::string& errMsg) {
        skipWs();
        if (pos_ >= src_.size()) {
            errMsg = "JSON 意外结束";
            return false;
        }
        const char ch = src_[pos_];
        if (ch == '{') return parseObject(out, errMsg);
        if (ch == '[') return parseArray(out, errMsg);
        if (ch == '"') {
            out.type = JsonValue::Type::String;
            return parseString(out.strVal, errMsg);
        }
        if (ch == 't' && src_.compare(pos_, 4, "true") == 0) {
            pos_ += 4;
            out.type = JsonValue::Type::Bool;
            out.boolVal = true;
            return true;
        }
        if (ch == 'f' && src_.compare(pos_, 5, "false") == 0) {
            pos_ += 5;
            out.type = JsonValue::Type::Bool;
            out.boolVal = false;
            return true;
        }
        if (ch == 'n' && src_.compare(pos_, 4, "null") == 0) {
            pos_ += 4;
            out.type = JsonValue::Type::Null;
            return true;
        }
        if (ch == '-' || std::isdigit(static_cast<unsigned char>(ch))) {
            return parseNumber(out, errMsg);
        }
        errMsg = "JSON 遇到非法字符（偏移 " + std::to_string(pos_) + "）";
        return false;
    }

    bool parseString(std::string& out, std::string& errMsg) {
        if (pos_ >= src_.size() || src_[pos_] != '"') {
            errMsg = "期望字符串起始引号";
            return false;
        }
        ++pos_;
        out.clear();
        while (pos_ < src_.size()) {
            const char ch = src_[pos_++];
            if (ch == '"') {
                return true;
            }
            if (ch == '\\') {
                if (pos_ >= src_.size()) {
                    errMsg = "字符串转义符位于输入末尾";
                    return false;
                }
                const char esc = src_[pos_++];
                switch (esc) {
                    case '"':  out.push_back('"');  break;
                    case '\\': out.push_back('\\'); break;
                    case '/':  out.push_back('/');  break;
                    case 'b':  out.push_back('\b'); break;
                    case 'f':  out.push_back('\f'); break;
                    case 'n':  out.push_back('\n'); break;
                    case 'r':  out.push_back('\r'); break;
                    case 't':  out.push_back('\t'); break;
                    default:
                        errMsg = std::string("不支持的 JSON 转义序列: \\") + esc;
                        return false;
                }
            } else {
                out.push_back(ch);
            }
        }
        errMsg = "JSON 字符串缺少闭合引号";
        return false;
    }

    bool parseNumber(JsonValue& out, std::string& errMsg) {
        const size_t start = pos_;
        if (src_[pos_] == '-') ++pos_;
        while (pos_ < src_.size() &&
               std::isdigit(static_cast<unsigned char>(src_[pos_]))) {
            ++pos_;
        }
        if (pos_ < src_.size() && src_[pos_] == '.') {
            ++pos_;
            while (pos_ < src_.size() &&
                   std::isdigit(static_cast<unsigned char>(src_[pos_]))) {
                ++pos_;
            }
        }
        try {
            out.type = JsonValue::Type::Number;
            out.numVal = std::stod(src_.substr(start, pos_ - start));
            return true;
        } catch (...) {
            errMsg = "JSON 数字解析失败";
            return false;
        }
    }

    bool parseArray(JsonValue& out, std::string& errMsg) {
        ++pos_;  // skip '['
        out.type = JsonValue::Type::Array;
        out.arrVal.clear();
        skipWs();
        if (pos_ < src_.size() && src_[pos_] == ']') {
            ++pos_;
            return true;
        }
        while (pos_ < src_.size()) {
            JsonValue elem;
            if (!parseValue(elem, errMsg)) return false;
            out.arrVal.push_back(std::move(elem));
            skipWs();
            if (pos_ < src_.size() && src_[pos_] == ',') {
                ++pos_;
                continue;
            }
            if (pos_ < src_.size() && src_[pos_] == ']') {
                ++pos_;
                return true;
            }
            errMsg = "JSON 数组缺少逗号或右括号 ']'";
            return false;
        }
        errMsg = "JSON 数组未闭合";
        return false;
    }

    bool parseObject(JsonValue& out, std::string& errMsg) {
        ++pos_;  // skip '{'
        out.type = JsonValue::Type::Object;
        out.objVal.clear();
        skipWs();
        if (pos_ < src_.size() && src_[pos_] == '}') {
            ++pos_;
            return true;
        }
        while (pos_ < src_.size()) {
            skipWs();
            std::string key;
            if (!parseString(key, errMsg)) return false;
            skipWs();
            if (pos_ >= src_.size() || src_[pos_] != ':') {
                errMsg = "JSON 对象键后缺少冒号 ':'";
                return false;
            }
            ++pos_;
            JsonValue val;
            if (!parseValue(val, errMsg)) return false;
            out.objVal[std::move(key)] = std::move(val);
            skipWs();
            if (pos_ < src_.size() && src_[pos_] == ',') {
                ++pos_;
                continue;
            }
            if (pos_ < src_.size() && src_[pos_] == '}') {
                ++pos_;
                return true;
            }
            errMsg = "JSON 对象缺少逗号或右花括号 '}'";
            return false;
        }
        errMsg = "JSON 对象未闭合";
        return false;
    }

    const std::string& src_;
    size_t pos_ = 0;
};

std::string getStrField(const JsonValue& obj, const std::string& key, const std::string& def = "") {
    auto it = obj.objVal.find(key);
    if (it != obj.objVal.end() && it->second.type == JsonValue::Type::String) {
        return it->second.strVal;
    }
    return def;
}

bool getBoolField(const JsonValue& obj, const std::string& key, bool def = false) {
    auto it = obj.objVal.find(key);
    if (it != obj.objVal.end() && it->second.type == JsonValue::Type::Bool) {
        return it->second.boolVal;
    }
    return def;
}

}  // namespace

std::string LevelTree::escapeJson(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char ch : s) {
        switch (ch) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b";  break;
            case '\f': out += "\\f";  break;
            case '\n': out += "\\n";  break;
            case '\r': out += "\\r";  break;
            case '\t': out += "\\t";  break;
            default:   out.push_back(ch); break;
        }
    }
    return out;
}

bool LevelTree::loadFromFile(const std::string& utf8Path, std::string& errMsg) {
    std::filesystem::path fsPath = std::filesystem::u8path(utf8Path);
    std::ifstream fin(fsPath, std::ios::binary);
    if (!fin.is_open()) {
        errMsg = "无法打开关卡树配置文件: " + utf8Path;
        return false;
    }
    std::ostringstream buffer;
    buffer << fin.rdbuf();
    return loadFromJsonString(buffer.str(), errMsg);
}

bool LevelTree::loadFromJsonString(const std::string& jsonText, std::string& errMsg) {
    if (jsonText.empty()) {
        errMsg = "关卡树 JSON 内容为空";
        return false;
    }

    JsonValue doc;
    MiniJsonParser parser(jsonText);
    if (!parser.parse(doc, errMsg)) {
        return false;
    }
    if (doc.type != JsonValue::Type::Object) {
        errMsg = "关卡树 JSON 顶层必须为对象";
        return false;
    }

    auto nodesIt = doc.objVal.find("nodes");
    if (nodesIt == doc.objVal.end() || nodesIt->second.type != JsonValue::Type::Array) {
        errMsg = "关卡树 JSON 缺少合法的 nodes 数组";
        return false;
    }

    std::string parsedRootId = getStrField(doc, "rootId");
    std::vector<std::unique_ptr<LevelNode>> parsedNodes;
    std::unordered_map<std::string, LevelNode*> parsedMap;

    for (const auto& item : nodesIt->second.arrVal) {
        if (item.type != JsonValue::Type::Object) {
            errMsg = "关卡树 nodes 数组元素必须为对象";
            return false;
        }
        auto node = std::make_unique<LevelNode>();
        node->id = getStrField(item, "id");
        if (node->id.empty()) {
            errMsg = "关卡节点缺少非空 id 字段";
            return false;
        }
        if (parsedMap.find(node->id) != parsedMap.end()) {
            errMsg = "关卡树存在重复节点 ID: " + node->id;
            return false;
        }
        node->name = getStrField(item, "name");
        node->size = getStrField(item, "size");
        node->difficulty = getStrField(item, "difficulty");
        node->mapFile = getStrField(item, "mapFile");
        node->fogOfWar = getBoolField(item, "fogOfWar", false);
        node->withSpecial = getBoolField(item, "withSpecial", false);
        node->genAlgo = getStrField(item, "genAlgo", "dfs");
        node->description = getStrField(item, "description");
        node->unlocked = getBoolField(item, "unlocked", false);
        node->cleared = getBoolField(item, "cleared", false);

        auto chIt = item.objVal.find("children");
        if (chIt != item.objVal.end() && chIt->second.type == JsonValue::Type::Array) {
            for (const auto& cVal : chIt->second.arrVal) {
                if (cVal.type == JsonValue::Type::String) {
                    node->childIds.push_back(cVal.strVal);
                }
            }
        }

        parsedMap[node->id] = node.get();
        parsedNodes.push_back(std::move(node));
    }

    if (parsedNodes.empty()) {
        errMsg = "关卡树未包含任何关卡节点";
        return false;
    }

    // 建立父子指针关系
    for (auto& node : parsedNodes) {
        node->children.clear();
        for (const auto& cid : node->childIds) {
            auto it = parsedMap.find(cid);
            if (it == parsedMap.end()) {
                errMsg = "关卡 [" + node->id + "] 引用了不存在的子关卡: " + cid;
                return false;
            }
            node->children.push_back(it->second);
        }
    }

    // 三色 DFS 环路检测（0=未访问，1=递归栈中，2=已完成）
    std::unordered_map<const LevelNode*, int> color;
    std::function<bool(const LevelNode*)> hasCycle = [&](const LevelNode* u) -> bool {
        color[u] = 1;
        for (const LevelNode* v : u->children) {
            const int c = color[v];
            if (c == 1) {
                errMsg = "关卡树配置存在环路: " + u->id + " -> " + v->id;
                return true;
            }
            if (c == 0 && hasCycle(v)) {
                return true;
            }
        }
        color[u] = 2;
        return false;
    };

    for (const auto& node : parsedNodes) {
        if (color[node.get()] == 0 && hasCycle(node.get())) {
            return false;
        }
    }

    // 全部校验通过后提交到成员变量（强异常安全，失败不破坏旧状态）
    rootId_ = parsedRootId.empty() ? parsedNodes[0]->id : parsedRootId;
    nodes_ = std::move(parsedNodes);
    nodeMap_ = std::move(parsedMap);

    auto rootIt = nodeMap_.find(rootId_);
    root_ = (rootIt != nodeMap_.end()) ? rootIt->second : nodes_[0].get();
    if (root_) {
        root_->unlocked = true;  // 根关卡默认始终解锁
    }
    return true;
}

bool LevelTree::saveToFile(const std::string& utf8Path, std::string& errMsg) const {
    std::filesystem::path fsPath = std::filesystem::u8path(utf8Path);
    if (fsPath.has_parent_path()) {
        std::error_code ec;
        std::filesystem::create_directories(fsPath.parent_path(), ec);
    }
    std::ofstream fout(fsPath, std::ios::binary);
    if (!fout.is_open()) {
        errMsg = "无法保存关卡树配置文件: " + utf8Path;
        return false;
    }
    fout << toJson() << '\n';
    return true;
}

LevelNode* LevelTree::findNode(const std::string& id) {
    auto it = nodeMap_.find(id);
    return (it != nodeMap_.end()) ? it->second : nullptr;
}

const LevelNode* LevelTree::findNode(const std::string& id) const {
    auto it = nodeMap_.find(id);
    return (it != nodeMap_.end()) ? it->second : nullptr;
}

std::vector<std::string> LevelTree::markClearedAndUnlockChildren(const std::string& id) {
    std::vector<std::string> newlyUnlocked;
    LevelNode* node = findNode(id);
    if (!node) {
        return newlyUnlocked;
    }
    node->cleared = true;
    node->unlocked = true;
    for (LevelNode* child : node->children) {
        if (child && !child->unlocked) {
            child->unlocked = true;
            newlyUnlocked.push_back(child->id);
        }
    }
    return newlyUnlocked;
}

std::vector<const LevelNode*> LevelTree::traverseLevelOrder() const {
    std::vector<const LevelNode*> order;
    if (!root_) return order;

    // 额外维护 visited 集合作为遍历层双重防环保护
    std::unordered_set<const LevelNode*> visited;
    std::queue<const LevelNode*> q;
    q.push(root_);
    visited.insert(root_);

    while (!q.empty()) {
        const LevelNode* curr = q.front();
        q.pop();
        order.push_back(curr);
        for (const LevelNode* child : curr->children) {
            if (child && visited.insert(child).second) {
                q.push(child);
            }
        }
    }
    return order;
}

std::vector<const LevelNode*> LevelTree::traversePreOrder() const {
    std::vector<const LevelNode*> order;
    std::unordered_set<const LevelNode*> visited;
    std::function<void(const LevelNode*)> dfs = [&](const LevelNode* node) {
        if (!node || !visited.insert(node).second) return;
        order.push_back(node);
        for (const LevelNode* child : node->children) {
            dfs(child);
        }
    };
    dfs(root_);
    return order;
}

void LevelTree::preOrderHelper(const LevelNode* node,
                               std::vector<const LevelNode*>& out) const {
    if (!node) return;
    out.push_back(node);
    for (const LevelNode* child : node->children) {
        preOrderHelper(child, out);
    }
}

std::string LevelTree::toJson() const {
    std::ostringstream oss;
    oss << "{\n";
    oss << "  \"rootId\": \"" << escapeJson(rootId_) << "\",\n";
    oss << "  \"nodes\": [\n";
    for (size_t i = 0; i < nodes_.size(); ++i) {
        const auto& n = nodes_[i];
        oss << "    {\n";
        oss << "      \"id\": \"" << escapeJson(n->id) << "\",\n";
        oss << "      \"name\": \"" << escapeJson(n->name) << "\",\n";
        oss << "      \"size\": \"" << escapeJson(n->size) << "\",\n";
        oss << "      \"difficulty\": \"" << escapeJson(n->difficulty) << "\",\n";
        oss << "      \"mapFile\": \"" << escapeJson(n->mapFile) << "\",\n";
        oss << "      \"fogOfWar\": " << (n->fogOfWar ? "true" : "false") << ",\n";
        oss << "      \"withSpecial\": " << (n->withSpecial ? "true" : "false") << ",\n";
        oss << "      \"genAlgo\": \"" << escapeJson(n->genAlgo) << "\",\n";
        oss << "      \"description\": \"" << escapeJson(n->description) << "\",\n";
        oss << "      \"unlocked\": " << (n->unlocked ? "true" : "false") << ",\n";
        oss << "      \"cleared\": " << (n->cleared ? "true" : "false") << ",\n";
        oss << "      \"children\": [";
        for (size_t j = 0; j < n->childIds.size(); ++j) {
            if (j > 0) oss << ", ";
            oss << "\"" << escapeJson(n->childIds[j]) << "\"";
        }
        oss << "]\n";
        oss << "    }" << (i + 1 < nodes_.size() ? "," : "") << "\n";
    }
    oss << "  ]\n";
    oss << "}";
    return oss.str();
}

}  // namespace maze
