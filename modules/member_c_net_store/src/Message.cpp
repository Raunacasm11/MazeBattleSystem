#include "net_store/Message.h"

#include <cctype>
#include <cmath>
#include <limits>
#include <sstream>

namespace maze {

std::string Message::sanitizeToken(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (char ch : s) {
        // 剥离会破坏行文本逗号协议的控制字符与逗号
        if (ch == '\r' || ch == '\n' || ch == ',') {
            continue;
        }
        out.push_back(ch);
    }
    return out;
}

std::string Message::encode() const {
    std::ostringstream oss;
    oss << sanitizeToken(type);
    for (size_t i = 0; i < fields.size(); ++i) {
        oss << ',';
        // MAP_DATA 最后一个字段为扁平地图串（不含逗号，但仍需防换行注入）
        if (type == "MAP_DATA" && i == 2) {
            for (char ch : fields[i]) {
                if (ch != '\r' && ch != '\n') {
                    oss << ch;
                }
            }
        } else {
            oss << sanitizeToken(fields[i]);
        }
    }
    oss << '\n';
    return oss.str();
}

bool Message::decode(const std::string& rawLine, Message& outMsg) {
    if (rawLine.empty() || rawLine.size() > MAX_LINE_LENGTH) {
        return false;
    }

    std::string line = rawLine;
    while (!line.empty() && (line.back() == '\n' || line.back() == '\r')) {
        line.pop_back();
    }
    if (line.empty()) {
        return false;
    }

    // 拆分逗号字段（保留空字段位置以便业务层精确校验字段数量）
    std::vector<std::string> tokens;
    size_t start = 0;
    while (true) {
        const size_t comma = line.find(',', start);
        if (comma == std::string::npos) {
            tokens.push_back(line.substr(start));
            break;
        }
        tokens.push_back(line.substr(start, comma - start));
        start = comma + 1;
    }

    if (tokens.empty() || tokens[0].empty()) {
        return false;
    }

    // 校验消息类型仅含大写字母与下划线（如 LOGIN, MAP_DATA, SYNC_STATE）
    for (char ch : tokens[0]) {
        const unsigned char uch = static_cast<unsigned char>(ch);
        if (!(std::isupper(uch) || ch == '_')) {
            return false;
        }
    }

    outMsg.type = std::move(tokens[0]);
    outMsg.fields.clear();
    if (tokens.size() > 1) {
        outMsg.fields.assign(std::make_move_iterator(tokens.begin() + 1),
                             std::make_move_iterator(tokens.end()));
    }
    return true;
}

bool Message::tryParseInt(const std::string& s, int& outVal) {
    if (s.empty()) return false;
    try {
        size_t pos = 0;
        long long val = std::stoll(s, &pos, 10);
        if (pos != s.size()) return false;
        if (val < std::numeric_limits<int>::min() || val > std::numeric_limits<int>::max()) {
            return false;
        }
        outVal = static_cast<int>(val);
        return true;
    } catch (...) {
        return false;
    }
}

bool Message::tryParseDouble(const std::string& s, double& outVal) {
    if (s.empty()) return false;
    try {
        size_t pos = 0;
        double val = std::stod(s, &pos);
        if (pos != s.size() || !std::isfinite(val)) return false;
        outVal = val;
        return true;
    } catch (...) {
        return false;
    }
}

}  // namespace maze
