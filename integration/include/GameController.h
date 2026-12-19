#pragma once

#include <chrono>
#include <mutex>
#include <string>
#include <vector>

#include "Player.h"
#include "algo/BFSFinder.h"
#include "algo/DFSFinder.h"
#include "algo/LevelTree.h"
#include "algo/MazeGenerator.h"
#include "algo/MazeMap.h"
#include "net_store/NetClient.h"
#include "net_store/RecordStore.h"

namespace maze {

/**
 * @brief 游戏业务核心控制器（状态机 + 单机/联机规则协调）
 *
 * 位于业务控制层：向下组合调用成员 A 的数据结构与算法库（maze_algo）以及
 * 成员 C 的网络通信与成绩存储库（maze_net_store），向上向本地桥接服务输出
 * 线程安全的 JSON 状态快照，实现界面层与底层逻辑的彻底解耦。
 */
class GameController {
public:
    enum class Mode {
        Single,        ///< 单人闯关模式
        OnlineWaiting, ///< 联机等待对手/发令
        OnlineRacing,  ///< 联机双人竞速中
        OnlineFinished ///< 联机对局已由服务端判定胜负
    };

    GameController();
    ~GameController();

    /**
     * @brief 初始化项目根目录，加载多叉关卡树、历史成绩与默认根关卡
     */
    bool initialize(const std::string& projectRoot, std::string& errMsg);

    /**
     * @brief 加载指定 ID 的预设关卡（校验多叉树解锁状态）
     */
    bool loadLevel(const std::string& levelId, std::string& errMsg);

    /**
     * @brief 重新开始当前地图（重置角色位置、陷阱/道具、步数与计时）
     */
    bool restartCurrentMap(std::string& errMsg);

    /**
     * @brief 控制角色向指定方向移动一格（"up"/"down"/"left"/"right"）
     */
    bool move(const std::string& direction, std::string& feedbackMsg);

    /**
     * @brief 使用背包中的瞬移道具（沿面朝方向跨 2 格瞬移）
     */
    bool useTeleportItem(std::string& feedbackMsg);

    /**
     * @brief 运行自动寻路算法（"BFS" 或 "DFS"）并返回完整可视化 JSON
     */
    std::string runAutoPathJson(const std::string& algoType);

    /**
     * @brief 生成随机连通迷宫并加载为当前地图
     * @param seedStr 可选手动输入的非负整数种子字符串；留空时默认以当前时间作为种子
     */
    bool generateRandomMaze(const std::string& difficulty,
                            const std::string& algo,
                            bool withSpecial,
                            const std::string& seedStr,
                            std::string& feedbackMsg);

    /**
     * @brief 从上传的 UTF-8 文本内容导入迷宫（# 墙、空格 通路、S 起点、E 终点及可选 T/P/I）
     */
    bool importMapFromText(const std::string& content,
                           const std::string& sourceName,
                           std::string& errMsg);

    /**
     * @brief 从本地 UTF-8 文件路径导入迷宫
     */
    bool importMapFromFile(const std::string& utf8Path, std::string& errMsg);

    /**
     * @brief 导出当前迷宫为标准 UTF-8 文本内容与建议文件名
     */
    bool exportCurrentMapText(std::string& outText,
                              std::string& outSuggestedName,
                              std::string& errMsg) const;

    /**
     * @brief 将当前迷宫导出保存至 maps/ 目录下的指定文件名
     */
    bool saveCurrentMapToMapsDir(const std::string& fileName, std::string& feedbackMsg);

    /**
     * @brief 切换视野迷雾开关
     */
    void setFogOfWar(bool enabled);

    /**
     * @brief 更新单机玩家昵称
     */
    void setPlayerName(const std::string& name);

    /**
     * @brief 加入联机对战房间（LOGIN + MAP_REQ）
     */
    bool connectOnline(const std::string& host,
                       uint16_t port,
                       const std::string& playerName,
                       std::string& errMsg);

    /**
     * @brief 断线 30 秒宽限期内请求重连恢复会话（RECONNECT）
     */
    bool reconnectOnline(const std::string& host,
                         uint16_t port,
                         const std::string& playerName,
                         std::string& errMsg);

    /**
     * @brief 主动退出联机并返回单机模式
     */
    void disconnectOnline();

    /**
     * @brief 导出完整界面状态快照 JSON（供前端轮询/操作后刷新）
     */
    std::string getStateJson() const;

    /**
     * @brief 导出多叉关卡树 JSON
     */
    std::string getLevelTreeJson() const;

    /**
     * @brief 导出 Top 10 排行榜 JSON
     */
    std::string getRecordsJson(const std::string& levelFilter = "") const;

    static std::string escapeJson(const std::string& s);

private:
    void handleLandingCellLocked(std::string& feedbackMsg, bool forcePosSync);
    void onNetMessage(const Message& msg);
    void onNetDisconnect(const std::string& reason);
    void sendPosThrottledLocked(bool force);
    void setEventNoticeLocked(const std::string& text);

    mutable std::mutex ctrlMutex_;

    std::string projectRoot_;
    std::string levelsJsonPath_;
    std::string recordsCsvPath_;

    Mode mode_ = Mode::Single;
    std::string currentLevelId_ = "L1";
    std::string currentLevelName_ = "基础四符号迷宫";
    std::string currentSeed_ = "-";
    bool fogOfWar_ = false;

    MazeMap originalMap_;  ///< 当前地图原始副本（供重新开始时还原陷阱与道具）
    MazeMap currentMap_;   ///< 当前运行期地图
    LevelTree levelTree_;
    RecordStore recordStore_;
    BFSFinder bfsFinder_;
    DFSFinder dfsFinder_;

    Player localPlayer_;
    Player remotePlayer_;
    bool hasRemotePlayer_ = false;

    std::string onlineStatusText_ = "单机模式";
    int onlineWinnerId_ = 0;
    std::string onlineResultSummary_;
    std::vector<std::string> lastUnlockedLevels_;
    std::string lastEventNotice_;
    int eventSeq_ = 0;

    std::chrono::steady_clock::time_point lastPosSendTime_;
    NetClient netClient_;
};

}  // namespace maze
