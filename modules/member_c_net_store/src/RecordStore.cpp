#include "net_store/RecordStore.h"

#include <algorithm>
#include <cmath>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <sstream>

#include "net_store/Message.h"

namespace maze {

std::string RecordStore::currentTimestamp() {
    const std::time_t now = std::time(nullptr);
    std::tm tmBuf{};
#ifdef _WIN32
    localtime_s(&tmBuf, &now);
#else
    localtime_r(&now, &tmBuf);
#endif
    std::ostringstream oss;
    oss << std::put_time(&tmBuf, "%Y-%m-%d %H:%M:%S");
    return oss.str();
}

std::string RecordStore::escapeCsv(const std::string& field) {
    std::string cleaned;
    cleaned.reserve(field.size());
    bool needQuote = false;
    for (char ch : field) {
        if (ch == '\r' || ch == '\n') {
            cleaned.push_back(' ');
            continue;
        }
        if (ch == ',' || ch == '"') {
            needQuote = true;
        }
        cleaned.push_back(ch);
    }
    if (!needQuote) {
        return cleaned;
    }
    std::string quoted = "\"";
    for (char ch : cleaned) {
        if (ch == '"') quoted += "\"\"";
        else quoted.push_back(ch);
    }
    quoted.push_back('"');
    return quoted;
}

std::vector<std::string> RecordStore::parseCsvLine(const std::string& line) {
    std::vector<std::string> cols;
    std::string cur;
    bool inQuotes = false;

    for (size_t i = 0; i < line.size(); ++i) {
        const char ch = line[i];
        if (inQuotes) {
            if (ch == '"') {
                if (i + 1 < line.size() && line[i + 1] == '"') {
                    cur.push_back('"');
                    ++i;
                } else {
                    inQuotes = false;
                }
            } else {
                cur.push_back(ch);
            }
        } else {
            if (ch == '"') {
                inQuotes = true;
            } else if (ch == ',') {
                cols.push_back(cur);
                cur.clear();
            } else {
                cur.push_back(ch);
            }
        }
    }
    cols.push_back(cur);
    return cols;
}

std::string RecordStore::escapeJson(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char ch : s) {
        switch (ch) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n";  break;
            case '\r': out += "\\r";  break;
            case '\t': out += "\\t";  break;
            default:   out.push_back(ch); break;
        }
    }
    return out;
}

bool RecordStore::load(const std::string& utf8Path, std::string& errMsg) {
    std::lock_guard<std::mutex> lock(mutex_);
    filePath_ = utf8Path;
    records_.clear();

    const std::filesystem::path fsPath = std::filesystem::u8path(utf8Path);
    if (!std::filesystem::exists(fsPath)) {
        // 首次启动时成绩文件可能不存在，视为空顺序表
        return true;
    }

    std::ifstream fin(fsPath, std::ios::binary);
    if (!fin.is_open()) {
        errMsg = "无法打开成绩文件: " + utf8Path;
        return false;
    }

    std::string line;
    bool firstLine = true;
    while (std::getline(fin, line)) {
        if (!line.empty() && line.back() == '\r') {
            line.pop_back();
        }
        if (firstLine) {
            firstLine = false;
            if (line.size() >= 3 &&
                static_cast<unsigned char>(line[0]) == 0xEF &&
                static_cast<unsigned char>(line[1]) == 0xBB &&
                static_cast<unsigned char>(line[2]) == 0xBF) {
                line.erase(0, 3);
            }
            // 跳过 CSV 表头行
            if (line.rfind("playerName,", 0) == 0) {
                continue;
            }
        }
        if (line.empty()) {
            continue;
        }

        const auto cols = parseCsvLine(line);
        GameRecord rec;
        int steps = 0;
        double elapsed = 0.0;

        if (cols.size() >= 7) {
            // 新版 7 列格式：playerName,levelId,levelName,seed,steps,elapsedSec,timestamp
            if (!Message::tryParseInt(cols[4], steps) ||
                !Message::tryParseDouble(cols[5], elapsed) ||
                steps < 0 || elapsed < 0.0) {
                continue;
            }
            rec.playerName = cols[0];
            rec.levelId = cols[1];
            rec.levelName = cols[2];
            rec.seed = cols[3].empty() ? "-" : cols[3];
            rec.steps = steps;
            rec.elapsedSec = elapsed;
            rec.timestamp = cols[6];
        } else if (cols.size() == 6) {
            // 兼容旧版 6 列格式（无 seed 字段）
            if (!Message::tryParseInt(cols[3], steps) ||
                !Message::tryParseDouble(cols[4], elapsed) ||
                steps < 0 || elapsed < 0.0) {
                continue;
            }
            rec.playerName = cols[0];
            rec.levelId = cols[1];
            rec.levelName = cols[2];
            rec.seed = "-";
            rec.steps = steps;
            rec.elapsedSec = elapsed;
            rec.timestamp = cols[5];
        } else {
            continue;  // 忽略损坏行，保证历史数据可恢复
        }
        records_.push_back(std::move(rec));
    }

    return true;
}

bool RecordStore::append(const GameRecord& record, std::string& errMsg) {
    if (!std::isfinite(record.elapsedSec) || record.elapsedSec < 0.0 || record.steps < 0) {
        errMsg = "成绩数据非法（步数或用时不能为负或 NaN/Inf）";
        return false;
    }

    std::lock_guard<std::mutex> lock(mutex_);

    GameRecord rec = record;
    if (rec.playerName.empty()) {
        rec.playerName = "匿名用户";
    }
    if (rec.seed.empty()) {
        rec.seed = "-";
    }
    if (rec.timestamp.empty()) {
        rec.timestamp = currentTimestamp();
    }

    // 先完成磁盘持久化（如已配置文件路径），成功后再写入内存顺序表，保证内存与磁盘一致
    if (!filePath_.empty()) {
        const std::filesystem::path fsPath = std::filesystem::u8path(filePath_);
        std::error_code ec;
        if (fsPath.has_parent_path()) {
            std::filesystem::create_directories(fsPath.parent_path(), ec);
        }

        const bool fileExists = std::filesystem::exists(fsPath, ec) && !ec;
        const auto fsize = fileExists ? std::filesystem::file_size(fsPath, ec) : 0;
        const bool needHeader = (!fileExists || ec || fsize == 0);

        std::ofstream fout(fsPath, std::ios::binary | std::ios::app);
        if (!fout.is_open()) {
            errMsg = "无法追加写入成绩文件: " + filePath_;
            return false;
        }

        if (needHeader) {
            fout << "playerName,levelId,levelName,seed,steps,elapsedSec,timestamp\n";
        }

        std::ostringstream secOss;
        secOss << std::fixed << std::setprecision(2) << rec.elapsedSec;

        fout << escapeCsv(rec.playerName) << ','
             << escapeCsv(rec.levelId) << ','
             << escapeCsv(rec.levelName) << ','
             << escapeCsv(rec.seed) << ','
             << rec.steps << ','
             << secOss.str() << ','
             << escapeCsv(rec.timestamp) << '\n';
        fout.flush();
        if (!fout.good()) {
            errMsg = "写入成绩文件失败: " + filePath_;
            return false;
        }
    }

    // 写盘成功后再 O(1) 追加至内存顺序表
    records_.push_back(std::move(rec));
    return true;
}

std::vector<GameRecord> RecordStore::topN(size_t n, const std::string& levelFilter) const {
    std::lock_guard<std::mutex> lock(mutex_);

    std::vector<GameRecord> filtered;
    filtered.reserve(records_.size());
    for (const auto& rec : records_) {
        if (levelFilter.empty() || rec.levelId == levelFilter) {
            filtered.push_back(rec);
        }
    }

    // 按用时升序排序，同用时按步数升序，时间复杂度 O(n log n)
    std::sort(filtered.begin(), filtered.end(),
              [](const GameRecord& a, const GameRecord& b) {
                  if (a.elapsedSec != b.elapsedSec) {
                      return a.elapsedSec < b.elapsedSec;
                  }
                  if (a.steps != b.steps) {
                      return a.steps < b.steps;
                  }
                  return a.timestamp < b.timestamp;
              });

    if (filtered.size() > n) {
        filtered.resize(n);
    }
    return filtered;
}

std::string RecordStore::topNToJson(size_t n, const std::string& levelFilter) const {
    const auto list = topN(n, levelFilter);
    std::ostringstream oss;
    oss << "[";
    for (size_t i = 0; i < list.size(); ++i) {
        const auto& r = list[i];
        if (i > 0) oss << ",";
        oss << "{\"rank\":" << (i + 1)
            << ",\"playerName\":\"" << escapeJson(r.playerName) << "\""
            << ",\"levelId\":\"" << escapeJson(r.levelId) << "\""
            << ",\"levelName\":\"" << escapeJson(r.levelName) << "\""
            << ",\"seed\":\"" << escapeJson(r.seed) << "\""
            << ",\"steps\":" << r.steps
            << ",\"elapsedSec\":" << std::fixed << std::setprecision(2) << r.elapsedSec
            << ",\"timestamp\":\"" << escapeJson(r.timestamp) << "\"}";
    }
    oss << "]";
    return oss.str();
}

size_t RecordStore::size() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return records_.size();
}

}  // namespace maze
