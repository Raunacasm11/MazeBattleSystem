#pragma once

#include <string>
#include <vector>

namespace maze {

/**
 * @brief TCP 行文本逗号协议消息对象
 *
 * 协议格式：<TYPE>,<field1>,<field2>,...\n（UTF-8 编码）
 * 统一封装网络消息的编解码、字段合法性校验与防注入过滤，
 * 确保界面层与业务层无需直接解析原始字符串。
 */
class Message {
public:
    static constexpr size_t MAX_LINE_LENGTH = 65536;  ///< 单条报文最大长度上限（防 OOM）

    std::string type;                  ///< 消息类型（如 LOGIN, MAP_DATA, POS, FINISH 等）
    std::vector<std::string> fields;   ///< 参数字段列表

    Message() = default;
    explicit Message(std::string msgType, std::vector<std::string> msgFields = {})
        : type(std::move(msgType)), fields(std::move(msgFields)) {}

    /**
     * @brief 编码为带 '\n' 结尾的行文本报文
     * @note 自动过滤可能破坏帧结构的 '\r' 和 '\n' 字符
     */
    std::string encode() const;

    /**
     * @brief 从一行原始文本解码为 Message 对象
     * @param rawLine 原始报文行（可带或不带末尾 \r\n）
     * @param outMsg  解码成功时输出的消息对象
     * @return true 报文结构合法；false 坏报文（上层应丢弃并记日志）
     */
    static bool decode(const std::string& rawLine, Message& outMsg);

    /**
     * @brief 安全解析整数（拒绝前后夹杂非法字符或溢出）
     */
    static bool tryParseInt(const std::string& s, int& outVal);

    /**
     * @brief 安全解析浮点数（拒绝 NaN/Inf 及非法尾随字符）
     */
    static bool tryParseDouble(const std::string& s, double& outVal);

    /**
     * @brief 清洗字段中的控制换行与逗号（防止协议字段错位）
     */
    static std::string sanitizeToken(const std::string& s);
};

}  // namespace maze
