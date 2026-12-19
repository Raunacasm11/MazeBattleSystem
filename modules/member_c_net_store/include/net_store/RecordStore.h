#pragma once

#include <mutex>
#include <string>
#include <vector>

namespace maze {

/**
 * @brief 单条通关成绩记录实体
 */
struct GameRecord {
    std::string playerName;   ///< 用户名
    std::string levelId;      ///< 关卡 ID（如 L1 / RANDOM / FILE）
    std::string levelName;    ///< 关卡名称
    std::string seed = "-";   ///< 生成迷宫所用的随机数种子（文件导入为 "FILE"）
    int steps = 0;            ///< 总步数
    double elapsedSec = 0.0;  ///< 总用时（秒）
    std::string timestamp;    ///< 记录时间（YYYY-MM-DD HH:MM:SS）
};

/**
 * @brief 成绩持久化与排行榜管理器（核心数据结构：线性表 —— 顺序表 std::vector）
 *
 * 使用顺序表保存全部历史成绩记录，支持追加写入 CSV 文件（O(1) 内存追加），
 * 按用时升序（同用时按步数升序）执行 O(n log n) 排序并截取前 N 名。
 * 内部加互斥锁保证线程安全，文件路径兼容 Windows UTF-8 中文路径。
 */
class RecordStore {
public:
    RecordStore() = default;

    /**
     * @brief 从 UTF-8 CSV 文件加载历史成绩（文件不存在时视为空表）
     */
    bool load(const std::string& utf8Path, std::string& errMsg);

    /**
     * @brief 追加一条新成绩并持久化写入关联 CSV 文件
     */
    bool append(const GameRecord& record, std::string& errMsg);

    /**
     * @brief 查询按用时排序的前 N 名成绩（默认前 10 名）
     * @param n           截取条数（如 10）
     * @param levelFilter 可选关卡 ID 过滤（为空表示全关卡汇总）
     */
    std::vector<GameRecord> topN(size_t n = 10, const std::string& levelFilter = "") const;

    /**
     * @brief 将前 N 名成绩序列化为 JSON 数组字符串（供前端排行榜弹窗直接展示）
     */
    std::string topNToJson(size_t n = 10, const std::string& levelFilter = "") const;

    /**
     * @brief 返回当前已加载记录总数
     */
    size_t size() const;

    /**
     * @brief 生成当前本地时间字符串（YYYY-MM-DD HH:MM:SS）
     */
    static std::string currentTimestamp();

private:
    static std::string escapeCsv(const std::string& field);
    static std::vector<std::string> parseCsvLine(const std::string& line);
    static std::string escapeJson(const std::string& s);

    mutable std::mutex mutex_;
    std::string filePath_;
    std::vector<GameRecord> records_;  ///< 核心顺序表
};

}  // namespace maze
