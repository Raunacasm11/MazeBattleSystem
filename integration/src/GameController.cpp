#include "GameController.h"

#include <algorithm>
#include <cctype>
#include <filesystem>
#include <iomanip>
#include <limits>
#include <sstream>

namespace maze {

namespace {

std::string formatDouble2(double v) {
    std::ostringstream oss;
    oss << std::fixed << std::setprecision(2) << v;
    return oss.str();
}

std::string trimCopy(const std::string& s) {
    size_t start = 0;
    while (start < s.size() && std::isspace(static_cast<unsigned char>(s[start]))) {
        ++start;
    }
    size_t end = s.size();
    while (end > start && std::isspace(static_cast<unsigned char>(s[end - 1]))) {
        --end;
    }
    return s.substr(start, end - start);
}

bool parseSizeStr(const std::string& sizeStr, int& rows, int& cols) {
    rows = 21;
    cols = 21;
    const size_t xPos = sizeStr.find_first_of("xX*");
    if (xPos == std::string::npos) {
        return false;
    }
    try {
        const int r = std::stoi(sizeStr.substr(0, xPos));
        const int c = std::stoi(sizeStr.substr(xPos + 1));
        if (r >= 11 && c >= 11 && r <= 99 && c <= 99) {
            rows = r;
            cols = c;
            return true;
        }
    } catch (...) {
    }
    return false;
}

bool parseSeedStr(const std::string& seedStr, uint64_t& outSeed) {
    if (seedStr.empty()) {
        return false;
    }
    for (char ch : seedStr) {
        if (!std::isdigit(static_cast<unsigned char>(ch))) {
            return false;
        }
    }
    try {
        size_t pos = 0;
        unsigned long long val = std::stoull(seedStr, &pos, 10);
        if (pos != seedStr.size()) {
            return false;
        }
        outSeed = static_cast<uint64_t>(val);
        return true;
    } catch (...) {
        return false;
    }
}

}  // namespace

GameController::GameController() {
    netClient_.setMessageCallback([this](const Message& msg) { onNetMessage(msg); });
    netClient_.setDisconnectCallback([this](const std::string& reason) { onNetDisconnect(reason); });
}

GameController::~GameController() {
    netClient_.disconnect();
}

std::string GameController::escapeJson(const std::string& s) {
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

void GameController::setEventNoticeLocked(const std::string& text) {
    lastEventNotice_ = text;
    ++eventSeq_;
}

bool GameController::initialize(const std::string& projectRoot, std::string& errMsg) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    projectRoot_ = projectRoot;
    if (!projectRoot_.empty() && projectRoot_.back() != '/' && projectRoot_.back() != '\\') {
        projectRoot_ += "/";
    }

    levelsJsonPath_ = projectRoot_ + "data/levels.json";
    recordsCsvPath_ = projectRoot_ + "data/records.csv";

    if (!levelTree_.loadFromFile(levelsJsonPath_, errMsg)) {
        return false;
    }
    if (!recordStore_.load(recordsCsvPath_, errMsg)) {
        return false;
    }

    const LevelNode* root = levelTree_.root();
    if (!root) {
        errMsg = "关卡树根节点不存在";
        return false;
    }

    int rows = 21;
    int cols = 21;
    parseSizeStr(root->size, rows, cols);
    const MazeGenAlgorithm genAlgo =
        (root->genAlgo == "prim") ? MazeGenAlgorithm::RandomizedPrim : MazeGenAlgorithm::RandomizedDFS;
    const uint64_t seed = MazeGenerator::makeTimeSeed();
    const MazeMap generated = MazeGenerator::generate(rows, cols, genAlgo, root->withSpecial, 0.12, seed);
    if (!generated.isValid()) {
        errMsg = "初始化随机迷宫生成失败";
        return false;
    }

    originalMap_ = generated;
    currentMap_ = generated;
    currentLevelId_ = root->id;
    currentLevelName_ = root->name;
    currentSeed_ = std::to_string(seed);
    fogOfWar_ = root->fogOfWar;
    mode_ = Mode::Single;
    localPlayer_.reset(currentMap_.start(), currentMap_.rows(), currentMap_.cols());
    hasRemotePlayer_ = false;
    onlineStatusText_ = "单机模式";
    setEventNoticeLocked("已进入关卡：" + currentLevelName_ + "，时间种子：" + currentSeed_);
    return true;
}

bool GameController::loadLevel(const std::string& levelId, std::string& errMsg) {
    // 若当前在联机，先退出联机（必须在未持锁时 disconnect 防止死锁）
    disconnectOnline();

    std::lock_guard<std::mutex> lock(ctrlMutex_);
    const LevelNode* node = levelTree_.findNode(levelId);
    if (!node) {
        errMsg = "未找到关卡 ID: " + levelId;
        return false;
    }
    if (!node->unlocked) {
        errMsg = "该关卡尚未解锁，请先通关前置父关卡！";
        return false;
    }

    int rows = 21;
    int cols = 21;
    parseSizeStr(node->size, rows, cols);
    const MazeGenAlgorithm genAlgo =
        (node->genAlgo == "prim") ? MazeGenAlgorithm::RandomizedPrim : MazeGenAlgorithm::RandomizedDFS;
    const double loopRatio = (rows >= 31) ? 0.10 : 0.12;
    const uint64_t seed = MazeGenerator::makeTimeSeed();
    const MazeMap generated = MazeGenerator::generate(rows, cols, genAlgo, node->withSpecial, loopRatio, seed);
    if (!generated.isValid()) {
        errMsg = "按时间种子生成关卡迷宫失败";
        return false;
    }

    originalMap_ = generated;
    currentMap_ = generated;
    currentLevelId_ = node->id;
    currentLevelName_ = node->name;
    currentSeed_ = std::to_string(seed);
    fogOfWar_ = node->fogOfWar;
    mode_ = Mode::Single;
    onlineWinnerId_ = 0;
    onlineResultSummary_.clear();
    lastUnlockedLevels_.clear();
    localPlayer_.reset(currentMap_.start(), currentMap_.rows(), currentMap_.cols());
    hasRemotePlayer_ = false;
    setEventNoticeLocked("已开启关卡：" + node->name + " (" + node->size + ")，时间种子：" + currentSeed_);
    return true;
}

bool GameController::restartCurrentMap(std::string& errMsg) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    if (!originalMap_.isValid()) {
        errMsg = "当前没有可重置的地图";
        return false;
    }
    if (mode_ == Mode::OnlineRacing || mode_ == Mode::OnlineWaiting) {
        errMsg = "联机竞速中不可单方面重置地图";
        return false;
    }

    currentMap_ = originalMap_;
    onlineWinnerId_ = 0;
    onlineResultSummary_.clear();
    lastUnlockedLevels_.clear();
    localPlayer_.reset(currentMap_.start(), currentMap_.rows(), currentMap_.cols());
    setEventNoticeLocked("已重新开始当前迷宫");
    return true;
}

bool GameController::move(const std::string& direction, std::string& feedbackMsg) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);

    if (!currentMap_.isValid()) {
        feedbackMsg = "地图未加载";
        return false;
    }
    if (mode_ == Mode::OnlineWaiting) {
        feedbackMsg = "正在等待对手加入与服务端发令...";
        return false;
    }
    if (mode_ == Mode::OnlineFinished || localPlayer_.finished) {
        feedbackMsg = "本局已结束，请重新开始或切换关卡";
        return false;
    }

    int dr = 0;
    int dc = 0;
    if (direction == "up") dr = -1;
    else if (direction == "down") dr = 1;
    else if (direction == "left") dc = -1;
    else if (direction == "right") dc = 1;
    else {
        feedbackMsg = "未知移动方向";
        return false;
    }

    localPlayer_.facingDr = dr;
    localPlayer_.facingDc = dc;

    const int nr = localPlayer_.pos.row + dr;
    const int nc = localPlayer_.pos.col + dc;
    if (!currentMap_.isWalkable(nr, nc)) {
        feedbackMsg = "撞墙了，无法通过！";
        return false;
    }

    // 首次移动启动计时器
    if (!localPlayer_.timerStarted) {
        localPlayer_.timerStarted = true;
        localPlayer_.startTime = std::chrono::steady_clock::now();
    }

    localPlayer_.pos = Point{nr, nc};
    localPlayer_.steps += 1;

    handleLandingCellLocked(feedbackMsg, false);
    return true;
}

void GameController::handleLandingCellLocked(std::string& feedbackMsg, bool forcePosSync) {
    const int nr = localPlayer_.pos.row;
    const int nc = localPlayer_.pos.col;

    // 检查特殊机制格：陷阱格 'T'、瞬移道具 'I'、传送门 'P'
    const char cell = currentMap_.cellAt(nr, nc);
    if (cell == MazeMap::CELL_TRAP) {
        localPlayer_.steps += 3;
        localPlayer_.penaltySec += 2.0;
        currentMap_.setCell(nr, nc, MazeMap::CELL_PATH);
        feedbackMsg = "触发陷阱格(T)：步数 +3，用时 +2.0 秒";
        setEventNoticeLocked(feedbackMsg);
    } else if (cell == MazeMap::CELL_ITEM) {
        localPlayer_.teleportCharges += 1;
        currentMap_.setCell(nr, nc, MazeMap::CELL_PATH);
        feedbackMsg = "拾取瞬移道具(I) x1（按 Space 沿朝向跨 2 格移动）";
        setEventNoticeLocked(feedbackMsg);
    } else if (cell == MazeMap::CELL_PORTAL) {
        Point target;
        if (currentMap_.findPortalPartner(localPlayer_.pos, target)) {
            localPlayer_.pos = target;
            feedbackMsg = "触发传送门(P)：已跳转至配对坐标";
            setEventNoticeLocked(feedbackMsg);
        }
    }

    // 刷新视野迷雾
    localPlayer_.updateFog(currentMap_.rows(), currentMap_.cols());

    // 联机实时同步坐标
    if (mode_ == Mode::OnlineRacing) {
        sendPosThrottledLocked(forcePosSync);
    }

    // 检查是否抵达终点 'E'
    if (localPlayer_.pos == currentMap_.end()) {
        localPlayer_.finalElapsedSec = localPlayer_.currentElapsedSec();
        localPlayer_.finished = true;

        if (mode_ == Mode::OnlineRacing) {
            sendPosThrottledLocked(true);
            netClient_.send(Message{"FINISH",
                                    {std::to_string(localPlayer_.id),
                                     formatDouble2(localPlayer_.finalElapsedSec)}});
            feedbackMsg = "已抵达终点！已上报服务端等待权威判胜...";
            setEventNoticeLocked(feedbackMsg);
        } else {
            // 单机到达终点结算：写入 RecordStore 顺序表（含随机数种子）并解锁多叉关卡树子节点
            GameRecord rec;
            rec.playerName = localPlayer_.name;
            rec.levelId = currentLevelId_;
            rec.levelName = currentLevelName_;
            rec.seed = currentSeed_;
            rec.steps = localPlayer_.steps;
            rec.elapsedSec = localPlayer_.finalElapsedSec;
            std::string storeErr;
            recordStore_.append(rec, storeErr);

            lastUnlockedLevels_ = levelTree_.markClearedAndUnlockChildren(currentLevelId_);
            if (!lastUnlockedLevels_.empty() || levelTree_.findNode(currentLevelId_) != nullptr) {
                std::string treeErr;
                levelTree_.saveToFile(levelsJsonPath_, treeErr);
            }

            feedbackMsg = "已到达终点：总步数 " + std::to_string(localPlayer_.steps) +
                          "，用时 " + formatDouble2(localPlayer_.finalElapsedSec) +
                          " 秒，种子 " + currentSeed_;
            setEventNoticeLocked(feedbackMsg);
        }
    }
}

bool GameController::useTeleportItem(std::string& feedbackMsg) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);

    if (mode_ == Mode::OnlineWaiting || mode_ == Mode::OnlineFinished || localPlayer_.finished) {
        feedbackMsg = "当前状态无法使用传送道具";
        return false;
    }
    if (localPlayer_.teleportCharges <= 0) {
        feedbackMsg = "当前无可用瞬移道具，请先拾取地图中的 'I'";
        return false;
    }

    const int tr = localPlayer_.pos.row + localPlayer_.facingDr * 2;
    const int tc = localPlayer_.pos.col + localPlayer_.facingDc * 2;
    if (!currentMap_.isWalkable(tr, tc)) {
        feedbackMsg = "前方 2 格目标位置为墙体或越界，无法瞬移！";
        return false;
    }

    if (!localPlayer_.timerStarted) {
        localPlayer_.timerStarted = true;
        localPlayer_.startTime = std::chrono::steady_clock::now();
    }

    localPlayer_.teleportCharges -= 1;
    localPlayer_.pos = Point{tr, tc};
    localPlayer_.steps += 1;

    feedbackMsg = "已使用瞬移道具(I)跨 2 格移动";
    setEventNoticeLocked(feedbackMsg);

    // 复用统一落点处理：触发落点处的陷阱/道具/传送门、刷新迷雾、同步联机坐标与终点结算
    handleLandingCellLocked(feedbackMsg, true);
    return true;
}

std::string GameController::runAutoPathJson(const std::string& algoType) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);

    // 视野迷雾开启时禁止调用自动寻路，避免寻路结果无视迷雾直接暴露地图
    if (fogOfWar_) {
        return "{\"ok\":false,\"disabledByFog\":true,"
               "\"message\":\"视野迷雾开启时已禁用自动寻路算法演示，请先关闭视野迷雾。\"}";
    }

    const PathFinder& finder = (algoType == "DFS")
                                   ? static_cast<const PathFinder&>(dfsFinder_)
                                   : static_cast<const PathFinder&>(bfsFinder_);

    const SearchResult res = finder.findPath(currentMap_, currentMap_.start(), currentMap_.end());

    std::ostringstream oss;
    oss << "{"
        << "\"ok\":true,"
        << "\"found\":" << (res.found ? "true" : "false") << ","
        << "\"algorithm\":\"" << escapeJson(res.algorithmName) << "\","
        << "\"visitedCount\":" << res.visitedCount << ","
        << "\"pathSteps\":" << (res.path.empty() ? 0 : static_cast<int>(res.path.size()) - 1) << ","
        << "\"elapsedMs\":" << std::fixed << std::setprecision(3) << res.elapsedMs << ","
        << "\"path\":[";
    for (size_t i = 0; i < res.path.size(); ++i) {
        if (i > 0) oss << ",";
        oss << "[" << res.path[i].row << "," << res.path[i].col << "]";
    }
    oss << "],\"steps\":[";
    for (size_t i = 0; i < res.steps.size(); ++i) {
        if (i > 0) oss << ",";
        const auto& st = res.steps[i];
        oss << "{\"c\":[" << st.current.row << "," << st.current.col << "],\"f\":[";
        for (size_t j = 0; j < st.addedFrontier.size(); ++j) {
            if (j > 0) oss << ",";
            oss << "[" << st.addedFrontier[j].row << "," << st.addedFrontier[j].col << "]";
        }
        oss << "]}";
    }
    oss << "]}";
    return oss.str();
}

bool GameController::generateRandomMaze(const std::string& difficulty,
                                        const std::string& algo,
                                        bool withSpecial,
                                        const std::string& seedStr,
                                        std::string& feedbackMsg) {
    const std::string trimmedSeed = trimCopy(seedStr);
    uint64_t usedSeed = 0;
    if (trimmedSeed.empty()) {
        usedSeed = MazeGenerator::makeTimeSeed();
    } else if (!parseSeedStr(trimmedSeed, usedSeed)) {
        feedbackMsg = "随机数种子非法：请输入非负整数（或留空使用当前时间）";
        return false;
    }

    disconnectOnline();

    std::lock_guard<std::mutex> lock(ctrlMutex_);
    MazeDifficulty diff = MazeDifficulty::Easy;
    std::string diffLabel = "21x21";
    if (difficulty == "medium") {
        diff = MazeDifficulty::Medium;
        diffLabel = "27x27";
    } else if (difficulty == "hard") {
        diff = MazeDifficulty::Hard;
        diffLabel = "33x33";
    }

    const MazeGenAlgorithm genAlgo =
        (algo == "prim") ? MazeGenAlgorithm::RandomizedPrim : MazeGenAlgorithm::RandomizedDFS;
    const std::string algoLabel = (algo == "prim") ? "Prim" : "DFS";

    MazeMap gen = MazeGenerator::generateByDifficulty(diff, genAlgo, withSpecial, usedSeed);
    if (!gen.isValid()) {
        feedbackMsg = "随机迷宫生成失败";
        return false;
    }

    originalMap_ = gen;
    currentMap_ = gen;
    currentLevelId_ = "RANDOM";
    currentLevelName_ = "随机生成迷宫 (" + algoLabel + ", " + diffLabel + ")";
    currentSeed_ = std::to_string(usedSeed);
    mode_ = Mode::Single;
    onlineWinnerId_ = 0;
    onlineResultSummary_.clear();
    lastUnlockedLevels_.clear();
    localPlayer_.reset(currentMap_.start(), currentMap_.rows(), currentMap_.cols());
    hasRemotePlayer_ = false;
    feedbackMsg = "已生成 " + currentLevelName_ + "，种子：" + currentSeed_;
    setEventNoticeLocked(feedbackMsg);
    return true;
}

bool GameController::importMapFromText(const std::string& content,
                                       const std::string& sourceName,
                                       std::string& errMsg) {
    MazeMap loaded;
    if (!loaded.loadFromText(content, errMsg)) {
        return false;
    }

    disconnectOnline();

    std::lock_guard<std::mutex> lock(ctrlMutex_);
    const std::string displaySource = sourceName.empty() ? "文本文件" : sourceName;
    originalMap_ = loaded;
    currentMap_ = loaded;
    currentLevelId_ = "FILE";
    currentLevelName_ = "文本导入迷宫 (" + displaySource + ")";
    currentSeed_ = "FILE";
    fogOfWar_ = false;
    mode_ = Mode::Single;
    onlineWinnerId_ = 0;
    onlineResultSummary_.clear();
    lastUnlockedLevels_.clear();
    localPlayer_.reset(currentMap_.start(), currentMap_.rows(), currentMap_.cols());
    hasRemotePlayer_ = false;
    setEventNoticeLocked("已导入文本迷宫：" + displaySource + " (" +
                         std::to_string(loaded.rows()) + "x" + std::to_string(loaded.cols()) + ")");
    return true;
}

bool GameController::importMapFromFile(const std::string& utf8Path, std::string& errMsg) {
    MazeMap loaded;
    if (!loaded.loadFromFile(utf8Path, errMsg)) {
        return false;
    }

    disconnectOnline();

    std::lock_guard<std::mutex> lock(ctrlMutex_);
    const std::filesystem::path fsPath = std::filesystem::u8path(utf8Path);
    const std::string displaySource = fsPath.filename().u8string();
    originalMap_ = loaded;
    currentMap_ = loaded;
    currentLevelId_ = "FILE";
    currentLevelName_ = "文本导入迷宫 (" + (displaySource.empty() ? utf8Path : displaySource) + ")";
    currentSeed_ = "FILE";
    fogOfWar_ = false;
    mode_ = Mode::Single;
    onlineWinnerId_ = 0;
    onlineResultSummary_.clear();
    lastUnlockedLevels_.clear();
    localPlayer_.reset(currentMap_.start(), currentMap_.rows(), currentMap_.cols());
    hasRemotePlayer_ = false;
    setEventNoticeLocked("已从文件导入迷宫：" + (displaySource.empty() ? utf8Path : displaySource));
    return true;
}

bool GameController::exportCurrentMapText(std::string& outText,
                                          std::string& outSuggestedName,
                                          std::string& errMsg) const {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    if (!currentMap_.isValid()) {
        errMsg = "当前没有有效迷宫可导出";
        return false;
    }
    outText = currentMap_.toText();
    if (!currentSeed_.empty() && currentSeed_ != "-" && currentSeed_ != "FILE") {
        outSuggestedName = "maze_" + currentSeed_ + ".txt";
    } else {
        outSuggestedName = "maze_" + std::to_string(currentMap_.rows()) + "x" +
                           std::to_string(currentMap_.cols()) + ".txt";
    }
    return true;
}

bool GameController::saveCurrentMapToMapsDir(const std::string& fileName, std::string& feedbackMsg) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    if (!currentMap_.isValid()) {
        feedbackMsg = "当前无有效地图可保存";
        return false;
    }

    // 严格清洗文件名，防止路径穿越
    std::string clean;
    for (char ch : fileName) {
        const unsigned char uch = static_cast<unsigned char>(ch);
        if (std::isalnum(uch) || ch == '_' || ch == '-') {
            clean.push_back(ch);
        }
    }
    if (clean.empty()) {
        clean = "custom_maze";
    }
    const std::string relPath = "maps/" + clean + ".txt";
    std::string err;
    if (!currentMap_.saveToFile(projectRoot_ + relPath, err)) {
        feedbackMsg = err;
        return false;
    }
    feedbackMsg = "已保存当前迷宫至 " + relPath;
    setEventNoticeLocked(feedbackMsg);
    return true;
}

void GameController::setFogOfWar(bool enabled) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    fogOfWar_ = enabled;
    setEventNoticeLocked(enabled ? "已开启视野迷雾模式" : "已关闭视野迷雾模式");
}

void GameController::setPlayerName(const std::string& name) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    if (!name.empty()) {
        localPlayer_.name = name;
    }
}

bool GameController::connectOnline(const std::string& host,
                                   uint16_t port,
                                   const std::string& playerName,
                                   std::string& errMsg) {
    disconnectOnline();

    if (playerName.empty()) {
        errMsg = "联机昵称不能为空";
        return false;
    }

    if (!netClient_.connectTo(host, port, errMsg)) {
        return false;
    }

    {
        std::lock_guard<std::mutex> lock(ctrlMutex_);
        localPlayer_.name = playerName;
        mode_ = Mode::OnlineWaiting;
        onlineWinnerId_ = 0;
        onlineResultSummary_.clear();
        hasRemotePlayer_ = false;
        onlineStatusText_ = "已连接服务端，正在登录...";
        setEventNoticeLocked("已连接 " + host + ":" + std::to_string(port) + "，正在加入对战房间...");
    }

    netClient_.send(Message{"LOGIN", {playerName}});
    return true;
}

bool GameController::reconnectOnline(const std::string& host,
                                     uint16_t port,
                                     const std::string& playerName,
                                     std::string& errMsg) {
    disconnectOnline();

    if (playerName.empty()) {
        errMsg = "重连昵称不能为空";
        return false;
    }
    if (!netClient_.connectTo(host, port, errMsg)) {
        return false;
    }

    {
        std::lock_guard<std::mutex> lock(ctrlMutex_);
        localPlayer_.name = playerName;
        mode_ = Mode::OnlineWaiting;
        onlineStatusText_ = "正在尝试恢复断线对局...";
        setEventNoticeLocked("正在向服务端请求恢复会话...");
    }

    netClient_.send(Message{"RECONNECT", {playerName}});
    return true;
}

void GameController::disconnectOnline() {
    if (netClient_.isConnected()) {
        int pid = 0;
        {
            std::lock_guard<std::mutex> lock(ctrlMutex_);
            pid = localPlayer_.id;
        }
        netClient_.send(Message{"QUIT", {std::to_string(pid)}});
    }
    // 必须在未持 ctrlMutex_ 时调用 disconnect()，防止与 onNetMessage 发生锁顺序死锁
    netClient_.disconnect();

    std::lock_guard<std::mutex> lock(ctrlMutex_);
    if (mode_ != Mode::Single) {
        mode_ = Mode::Single;
        hasRemotePlayer_ = false;
        onlineStatusText_ = "单机模式";
        setEventNoticeLocked("已退出联机对战，返回单机模式");
    }
}

void GameController::sendPosThrottledLocked(bool force) {
    const auto now = std::chrono::steady_clock::now();
    const auto diffMs =
        std::chrono::duration_cast<std::chrono::milliseconds>(now - lastPosSendTime_).count();
    if (!force && diffMs < 80) {
        return;  // 约每秒最多 10~12 次同步
    }
    lastPosSendTime_ = now;
    netClient_.send(Message{"POS",
                            {std::to_string(localPlayer_.id),
                             std::to_string(localPlayer_.pos.row),
                             std::to_string(localPlayer_.pos.col),
                             std::to_string(localPlayer_.steps)}});
}

void GameController::onNetMessage(const Message& msg) {
    bool startHb = false;
    int hbPlayerId = 0;
    bool sendMapReqAfterUnlock = false;

    {
        std::lock_guard<std::mutex> lock(ctrlMutex_);

        if (msg.type == "LOGIN_OK" && msg.fields.size() >= 3) {
            int pid = 1;
            Message::tryParseInt(msg.fields[0], pid);
            localPlayer_.id = pid;
            onlineStatusText_ = "已入房（玩家 #" + std::to_string(pid) + "），等待对手...";
            setEventNoticeLocked("登录成功！分配编号 #" + std::to_string(pid) + "，正在请求对战地图...");
            sendMapReqAfterUnlock = true;
            startHb = true;
            hbPlayerId = pid;
        } else if (msg.type == "MAP_DATA" && msg.fields.size() >= 3) {
            int rows = 0, cols = 0;
            if (Message::tryParseInt(msg.fields[0], rows) &&
                Message::tryParseInt(msg.fields[1], cols)) {
                MazeMap srvMap;
                std::string err;
                if (srvMap.loadFromFlatString(rows, cols, msg.fields[2], err)) {
                    originalMap_ = srvMap;
                    currentMap_ = srvMap;
                    currentLevelId_ = "ONLINE";
                    currentLevelName_ = "联机竞速地图 (" + std::to_string(rows) + "x" +
                                        std::to_string(cols) + ")";
                    currentSeed_ = "ONLINE";
                    fogOfWar_ = false;
                    localPlayer_.reset(currentMap_.start(), currentMap_.rows(), currentMap_.cols());
                    remotePlayer_.reset(currentMap_.start(), currentMap_.rows(), currentMap_.cols());
                    remotePlayer_.id = (localPlayer_.id == 1) ? 2 : 1;
                    remotePlayer_.name = "对手 #" + std::to_string(remotePlayer_.id);
                    hasRemotePlayer_ = true;
                    onlineStatusText_ = "地图已就绪，等待双方开赛...";
                }
            }
        } else if (msg.type == "START") {
            mode_ = Mode::OnlineRacing;
            onlineWinnerId_ = 0;
            onlineResultSummary_.clear();
            localPlayer_.timerStarted = true;
            localPlayer_.startTime = std::chrono::steady_clock::now();
            onlineStatusText_ = "联机竞速进行中！";
            setEventNoticeLocked("双人竞速正式开始！先到终点 E 者获胜！");
        } else if (msg.type == "SYNC_STATE" && msg.fields.size() >= 7) {
            int pid = 0, mr = 0, mc = 0, ms = 0, er = 0, ec = 0, es = 0;
            if (Message::tryParseInt(msg.fields[0], pid) &&
                Message::tryParseInt(msg.fields[1], mr) &&
                Message::tryParseInt(msg.fields[2], mc) &&
                Message::tryParseInt(msg.fields[3], ms) &&
                Message::tryParseInt(msg.fields[4], er) &&
                Message::tryParseInt(msg.fields[5], ec) &&
                Message::tryParseInt(msg.fields[6], es)) {
                localPlayer_.id = pid;
                localPlayer_.pos = Point{mr, mc};
                localPlayer_.steps = ms;
                if (!localPlayer_.timerStarted) {
                    localPlayer_.timerStarted = true;
                    localPlayer_.startTime = std::chrono::steady_clock::now();
                }
                localPlayer_.updateFog(currentMap_.rows(), currentMap_.cols());
                remotePlayer_.pos = Point{er, ec};
                remotePlayer_.steps = es;
                hasRemotePlayer_ = true;
                mode_ = Mode::OnlineRacing;
                onlineStatusText_ = "断线重连成功，竞速继续！";
                setEventNoticeLocked("断线重连成功！已恢复原坐标与步数");
                startHb = true;
                hbPlayerId = pid;
            }
        } else if (msg.type == "POS" && msg.fields.size() >= 4) {
            int pid = 0, r = 0, c = 0, st = 0;
            if (Message::tryParseInt(msg.fields[0], pid) &&
                Message::tryParseInt(msg.fields[1], r) &&
                Message::tryParseInt(msg.fields[2], c) &&
                Message::tryParseInt(msg.fields[3], st) &&
                pid != localPlayer_.id) {
                remotePlayer_.id = pid;
                remotePlayer_.pos = Point{r, c};
                remotePlayer_.steps = st;
                hasRemotePlayer_ = true;
            }
        } else if (msg.type == "RESULT" && msg.fields.size() >= 3) {
            int winner = 0;
            Message::tryParseInt(msg.fields[0], winner);
            onlineWinnerId_ = winner;
            mode_ = Mode::OnlineFinished;
            localPlayer_.finished = true;
            localPlayer_.finalElapsedSec = localPlayer_.currentElapsedSec();
            const bool iWon = (winner == localPlayer_.id);
            onlineStatusText_ = iWon ? "联机获胜！" : "联机惜败";
            onlineResultSummary_ =
                (iWon ? "恭喜你赢得本局竞速！" : "对手率先冲线，再接再厉！") +
                std::string("（玩家1用时: ") + msg.fields[1] + "s，玩家2用时: " + msg.fields[2] + "s）";
            setEventNoticeLocked(onlineResultSummary_);
        } else if (msg.type == "QUIT") {
            const std::string detail = (msg.fields.size() >= 2) ? msg.fields[1] : "LEFT";
            if (detail == "DISCONNECTED_WAIT" || detail == "HEARTBEAT_TIMEOUT") {
                onlineStatusText_ = "对手断线，等待其 30 秒内重连...";
                setEventNoticeLocked("对手连接中断，服务端正在等待其 30 秒内重连...");
            } else {
                onlineStatusText_ = "对手已退出房间";
                setEventNoticeLocked("对手已主动退出房间");
            }
        } else if (msg.type == "RECONNECT_OK") {
            onlineStatusText_ = "对手已重连，竞速继续！";
            setEventNoticeLocked("对手已成功断线重连！");
        } else if (msg.type == "ERROR" && !msg.fields.empty()) {
            onlineStatusText_ = "联机错误：" + msg.fields[0];
            setEventNoticeLocked("服务端提示：" + msg.fields[0]);
        }
    }

    if (sendMapReqAfterUnlock) {
        netClient_.send(Message{"MAP_REQ", {}});
    }
    if (startHb && hbPlayerId > 0) {
        netClient_.startHeartbeat(hbPlayerId, 3000);
    }
}

void GameController::onNetDisconnect(const std::string& reason) {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    if (mode_ != Mode::Single) {
        onlineStatusText_ = "连接中断（可点击“断线重连”在 30 秒内恢复）";
        setEventNoticeLocked("与服务端断开：" + reason + "，30 秒内可使用同昵称重连");
    }
}

std::string GameController::getStateJson() const {
    std::lock_guard<std::mutex> lock(ctrlMutex_);

    std::string modeStr = "single";
    if (mode_ == Mode::OnlineWaiting) modeStr = "online_waiting";
    else if (mode_ == Mode::OnlineRacing) modeStr = "online_racing";
    else if (mode_ == Mode::OnlineFinished) modeStr = "online_finished";

    std::ostringstream oss;
    oss << "{"
        << "\"mode\":\"" << modeStr << "\","
        << "\"levelId\":\"" << escapeJson(currentLevelId_) << "\","
        << "\"levelName\":\"" << escapeJson(currentLevelName_) << "\","
        << "\"seed\":\"" << escapeJson(currentSeed_) << "\","
        << "\"rows\":" << currentMap_.rows() << ","
        << "\"cols\":" << currentMap_.cols() << ","
        << "\"vertexCount\":" << currentMap_.vertexCount() << ","
        << "\"edgeCount\":" << currentMap_.edgeCount() << ","
        << "\"fogOfWar\":" << (fogOfWar_ ? "true" : "false") << ","
        << "\"grid\":[";
    const auto& g = currentMap_.grid();
    for (size_t r = 0; r < g.size(); ++r) {
        if (r > 0) oss << ",";
        oss << "\"" << escapeJson(g[r]) << "\"";
    }
    oss << "],\"fog\":[";
    if (fogOfWar_) {
        for (size_t r = 0; r < localPlayer_.fogMatrix.size(); ++r) {
            if (r > 0) oss << ",";
            oss << "[";
            for (size_t c = 0; c < localPlayer_.fogMatrix[r].size(); ++c) {
                if (c > 0) oss << ",";
                oss << localPlayer_.fogMatrix[r][c];
            }
            oss << "]";
        }
    }
    oss << "],"
        << "\"localPlayer\":{"
        << "\"id\":" << localPlayer_.id << ","
        << "\"name\":\"" << escapeJson(localPlayer_.name) << "\","
        << "\"row\":" << localPlayer_.pos.row << ","
        << "\"col\":" << localPlayer_.pos.col << ","
        << "\"facingDr\":" << localPlayer_.facingDr << ","
        << "\"facingDc\":" << localPlayer_.facingDc << ","
        << "\"steps\":" << localPlayer_.steps << ","
        << "\"timerStarted\":" << (localPlayer_.timerStarted ? "true" : "false") << ","
        << "\"elapsedSec\":" << formatDouble2(localPlayer_.currentElapsedSec()) << ","
        << "\"teleportCharges\":" << localPlayer_.teleportCharges << ","
        << "\"finished\":" << (localPlayer_.finished ? "true" : "false")
        << "},"
        << "\"hasRemotePlayer\":" << (hasRemotePlayer_ ? "true" : "false") << ","
        << "\"remotePlayer\":{"
        << "\"id\":" << remotePlayer_.id << ","
        << "\"name\":\"" << escapeJson(remotePlayer_.name) << "\","
        << "\"row\":" << remotePlayer_.pos.row << ","
        << "\"col\":" << remotePlayer_.pos.col << ","
        << "\"steps\":" << remotePlayer_.steps
        << "},"
        << "\"onlineStatus\":\"" << escapeJson(onlineStatusText_) << "\","
        << "\"onlineWinnerId\":" << onlineWinnerId_ << ","
        << "\"onlineResultSummary\":\"" << escapeJson(onlineResultSummary_) << "\","
        << "\"lastEvent\":\"" << escapeJson(lastEventNotice_) << "\","
        << "\"eventSeq\":" << eventSeq_ << ","
        << "\"unlockedLevels\":[";
    for (size_t i = 0; i < lastUnlockedLevels_.size(); ++i) {
        if (i > 0) oss << ",";
        oss << "\"" << escapeJson(lastUnlockedLevels_[i]) << "\"";
    }
    oss << "]}";
    return oss.str();
}

std::string GameController::getLevelTreeJson() const {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    return levelTree_.toJson();
}

std::string GameController::getRecordsJson(const std::string& levelFilter) const {
    std::lock_guard<std::mutex> lock(ctrlMutex_);
    return recordStore_.topNToJson(10, levelFilter);
}

}  // namespace maze
