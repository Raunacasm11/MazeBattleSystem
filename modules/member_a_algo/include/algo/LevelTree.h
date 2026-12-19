#pragma once

#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace maze {

/**
 * @brief 多叉关卡树节点
 */
struct LevelNode {
    std::string id;                   ///< 关卡唯一标识（如 "L1", "L2A"）
    std::string name;                 ///< 关卡展示名称
    std::string size;                 ///< 地图尺寸描述（如 "21x21"）
    std::string difficulty;           ///< 难度标签（简单/中等/困难/极难）
    std::string mapFile;              ///< 对应地图相对路径
    bool fogOfWar = false;            ///< 是否默认开启视野迷雾
    bool withSpecial = false;         ///< 是否包含陷阱/传送门/瞬移道具等扩展机制格
    std::string genAlgo = "dfs";      ///< 随机生成算法（"dfs" 或 "prim"）
    std::string description;          ///< 关卡技术特征说明
    bool unlocked = false;            ///< 是否已解锁
    bool cleared = false;             ///< 是否已通关
    std::vector<std::string> childIds;///< 子关卡 ID 列表
    std::vector<LevelNode*> children; ///< 树形结构子节点指针列表
};

/**
 * @brief 关卡多叉树（核心数据结构：树 —— 多叉树组织与层级解锁）
 *
 * 父关卡完成后自动遍历解锁其全部子关卡，支持层次遍历（BFS）与前序遍历（DFS），
 * 并支持持久化加载/保存到 data/levels.json。遍历与查找复杂度 O(n)。
 */
class LevelTree {
public:
    LevelTree() = default;

    /**
     * @brief 从 UTF-8 JSON 文件加载多叉关卡树（含严格语法解析与环路检测）
     */
    bool loadFromFile(const std::string& utf8Path, std::string& errMsg);

    /**
     * @brief 从 UTF-8 JSON 字符串加载多叉关卡树（便于单元测试与网络同步）
     */
    bool loadFromJsonString(const std::string& jsonText, std::string& errMsg);

    /**
     * @brief 将当前关卡树及解锁状态持久化保存到 JSON 文件
     */
    bool saveToFile(const std::string& utf8Path, std::string& errMsg) const;

    /**
     * @brief 按关卡 ID 查找节点（O(1) 索引表 / O(n) 树遍历）
     */
    LevelNode* findNode(const std::string& id);
    const LevelNode* findNode(const std::string& id) const;

    /**
     * @brief 标记指定关卡已通关，并自动解锁其所有子关卡
     * @param id 已通关的关卡 ID
     * @return 本次新解锁的子关卡 ID 列表
     */
    std::vector<std::string> markClearedAndUnlockChildren(const std::string& id);

    /**
     * @brief 层次遍历整棵多叉树（使用队列，复杂度 O(n)）
     */
    std::vector<const LevelNode*> traverseLevelOrder() const;

    /**
     * @brief 前序遍历整棵多叉树（复杂度 O(n)）
     */
    std::vector<const LevelNode*> traversePreOrder() const;

    /**
     * @brief 序列化为 JSON 字符串（供前端渲染树形关卡图与持久化保存）
     */
    std::string toJson() const;

    const LevelNode* root() const { return root_; }
    size_t nodeCount() const { return nodes_.size(); }

private:
    void preOrderHelper(const LevelNode* node, std::vector<const LevelNode*>& out) const;
    static std::string escapeJson(const std::string& s);

    std::string rootId_;
    LevelNode* root_ = nullptr;
    std::vector<std::unique_ptr<LevelNode>> nodes_;
    std::unordered_map<std::string, LevelNode*> nodeMap_;
};

}  // namespace maze
