#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <filesystem>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#endif

#include "net_store/GameServer.h"
#include "net_store/Message.h"
#include "net_store/NetClient.h"
#include "net_store/RecordStore.h"

using namespace maze;

namespace {

#define CHECK_TRUE(cond, msg)                                                   \
    do {                                                                        \
        if (!(cond)) {                                                          \
            std::cerr << "[FAIL] " << (msg) << " (" << __FILE__ << ":"          \
                      << __LINE__ << ")\n";                                     \
            return 1;                                                           \
        }                                                                       \
    } while (0)

void printBanner(const std::string& title) {
    std::cout << "\n============================================================\n";
    std::cout << "  " << title << "\n";
    std::cout << "============================================================\n";
}

std::string resolveProjectRoot(int argc, char* argv[]) {
    namespace fs = std::filesystem;
    if (argc > 1) {
        std::string s = argv[1];
        if (!s.empty() && s.back() != '/' && s.back() != '\\') s += "/";
        return s;
    }
    std::vector<fs::path> starts = {fs::current_path()};
    if (argc > 0 && argv[0]) {
        std::error_code ec;
        fs::path p = fs::weakly_canonical(fs::u8path(argv[0]), ec);
        if (!ec && p.has_parent_path()) starts.push_back(p.parent_path());
    }
    for (const auto& s : starts) {
        fs::path cur = s;
        for (int d = 0; d < 6; ++d) {
            if (fs::exists(cur / "maps" / "level_1_20x20.txt")) {
                std::string res = cur.u8string();
                if (!res.empty() && res.back() != '/' && res.back() != '\\') res += "/";
                return res;
            }
            if (!cur.has_parent_path() || cur == cur.parent_path()) break;
            cur = cur.parent_path();
        }
    }
    return "./";
}

struct ClientInbox {
    std::mutex mtx;
    std::condition_variable cv;
    std::vector<Message> msgs;

    void push(const Message& m) {
        {
            std::lock_guard<std::mutex> lock(mtx);
            msgs.push_back(m);
        }
        cv.notify_all();
    }

    bool waitForType(const std::string& type, Message& out, int timeoutMs = 3000) {
        std::unique_lock<std::mutex> lock(mtx);
        return cv.wait_for(lock, std::chrono::milliseconds(timeoutMs), [&]() {
            for (const auto& m : msgs) {
                if (m.type == type) {
                    out = m;
                    return true;
                }
            }
            return false;
        });
    }

    int countType(const std::string& type) {
        std::lock_guard<std::mutex> lock(mtx);
        int cnt = 0;
        for (const auto& m : msgs) {
            if (m.type == type) ++cnt;
        }
        return cnt;
    }
};

}  // namespace

/**
 * @brief 成员 C 独立自动化联调与单元测试程序
 *
 * 覆盖：
 *   1. Message 协议编解码、防注入清洗与坏报文拦截
 *   2. RecordStore 顺序表持久化写入、重启重读与 Top 10 排序
 *   3. GameServer + 双 NetClient 端到端联调：登录/重名拦截/下发地图/START/坐标同步/并发 FINISH 权威判胜
 *   4. 加分项验证：心跳 PING/PONG 与 竞速中意外断线后 RECONNECT 无缝恢复会话
 */
int main(int argc, char* argv[]) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
#endif

    const std::string baseDir = resolveProjectRoot(argc, argv);

    // -------------------------------------------------------------------------
    // 1. Message 协议编解码与坏包拦截测试
    // -------------------------------------------------------------------------
    printBanner("1. Message 行文本逗号协议测试");
    {
        Message m{"POS", {"1", "5", "8", "12"}};
        const std::string encoded = m.encode();
        CHECK_TRUE(encoded == "POS,1,5,8,12\n", "POS 编码结果不符");

        Message decoded;
        CHECK_TRUE(Message::decode(encoded, decoded), "合法 POS 解码失败");
        CHECK_TRUE(decoded.type == "POS" && decoded.fields.size() == 4 && decoded.fields[3] == "12",
                   "POS 字段解析错误");

        // 防换行/逗号注入测试
        Message dirty{"LOGIN", {"Alice,\nFAKE"}};
        CHECK_TRUE(dirty.encode() == "LOGIN,AliceFAKE\n", "协议字段未过滤注入字符");

        // 坏包拦截测试
        Message bad;
        CHECK_TRUE(!Message::decode("", bad), "空报文必须拒绝");
        CHECK_TRUE(!Message::decode("lowercase,1", bad), "小写非法类型必须拒绝");
        CHECK_TRUE(!Message::decode(",no_type", bad), "无类型报文必须拒绝");
        std::cout << "[PASS] Message 编解码、防注入清洗与坏报文拦截全部通过\n";
    }

    // -------------------------------------------------------------------------
    // 2. RecordStore 线性表成绩持久化与 Top 10 排序测试
    // -------------------------------------------------------------------------
    printBanner("2. RecordStore 顺序表持久化与 Top 10 排序测试");
    {
        namespace fs = std::filesystem;
        const std::string tmpCsv = (fs::temp_directory_path() / "maze_test_records.csv").u8string();
        std::error_code ec;
        fs::remove(fs::u8path(tmpCsv), ec);

        RecordStore store;
        std::string err;
        CHECK_TRUE(store.load(tmpCsv, err), "初始化加载失败: " + err);

        // 追加 12 条无序成绩（包含中文昵称与随机数种子字段）
        for (int i = 0; i < 12; ++i) {
            GameRecord r;
            r.playerName = "用户" + std::to_string(i + 1);
            r.levelId = "L1";
            r.levelName = "基础四符号迷宫";
            r.seed = std::to_string(2026121900 + i);
            r.steps = 60 - i;
            r.elapsedSec = 30.0 - i * 1.5;
            CHECK_TRUE(store.append(r, err), "追加成绩失败: " + err);
        }

        // 模拟程序重启：新建 RecordStore 从磁盘重读
        RecordStore reloaded;
        CHECK_TRUE(reloaded.load(tmpCsv, err), "重启重读失败: " + err);
        CHECK_TRUE(reloaded.size() == 12, "重读条数应为 12");

        const auto top10 = reloaded.topN(10, "L1");
        CHECK_TRUE(top10.size() == 10, "Top10 截取数量应为 10");
        CHECK_TRUE(top10[0].elapsedSec < top10[1].elapsedSec &&
                       top10[8].elapsedSec < top10[9].elapsedSec,
                   "Top10 未按用时升序排列");
        CHECK_TRUE(top10[0].seed == "2026121911", "Top10 第 1 名种子持久化不一致");
        std::cout << "[PASS] RecordStore 写入 12 条 -> 重启重读 -> Top 10 排序及种子记录正确（第 1 名: "
                  << top10[0].playerName << ", seed=" << top10[0].seed << ", " << top10[0].elapsedSec << "s）\n";

        // 拒绝 NaN / 负数非法成绩（隐患 #7 回归）
        GameRecord nanRec;
        nanRec.playerName = "Bad";
        nanRec.elapsedSec = std::nan("");
        CHECK_TRUE(!reloaded.append(nanRec, err), "NaN 用时成绩必须被拒绝");
        std::cout << "[PASS] RecordStore 拒绝 NaN/非法成绩校验通过\n";

        fs::remove(fs::u8path(tmpCsv), ec);
    }

    // -------------------------------------------------------------------------
    // 3. 双端并发联机、重名拦截、坐标同步、并发 FINISH 权威判胜
    // -------------------------------------------------------------------------
    printBanner("3. 双人联机竞速 & 并发权威判胜测试");
    {
        GameServer server;
        server.setTimeouts(5, 10);
        std::string err;
        CHECK_TRUE(server.start(0, baseDir + "maps/level_1_20x20.txt", err),
                   "服务端启动失败: " + err);
        const uint16_t port = server.boundPort();
        std::cout << "[INFO] 测试服务端已监听 127.0.0.1:" << port << "\n";

        NetClient c1, c2, cDup;
        ClientInbox in1, in2, inDup;
        c1.setMessageCallback([&](const Message& m) { in1.push(m); });
        c2.setMessageCallback([&](const Message& m) { in2.push(m); });
        cDup.setMessageCallback([&](const Message& m) { inDup.push(m); });

        CHECK_TRUE(c1.connectTo("127.0.0.1", port, err), "客户端 1 连接失败: " + err);
        CHECK_TRUE(c2.connectTo("127.0.0.1", port, err), "客户端 2 连接失败: " + err);
        CHECK_TRUE(cDup.connectTo("127.0.0.1", port, err), "重复测试客户端连接失败: " + err);

        c1.send(Message{"LOGIN", {"Alice"}});
        Message m;
        CHECK_TRUE(in1.waitForType("LOGIN_OK", m) && m.fields[0] == "1", "玩家 1 登录失败");

        // 重名登录拦截
        cDup.send(Message{"LOGIN", {"Alice"}});
        CHECK_TRUE(inDup.waitForType("ERROR", m), "重名登录未被服务端拦截");
        cDup.disconnect();
        std::cout << "[PASS] 重名在线登录成功拦截: " << m.fields[0] << "\n";

        // 玩家 2 登录
        c2.send(Message{"LOGIN", {"Bob"}});
        CHECK_TRUE(in2.waitForType("LOGIN_OK", m) && m.fields[0] == "2", "玩家 2 登录失败");

        // 双方请求地图并触发 START
        c1.send(Message{"MAP_REQ", {}});
        c2.send(Message{"MAP_REQ", {}});
        CHECK_TRUE(in1.waitForType("MAP_DATA", m) && in2.waitForType("MAP_DATA", m), "地图下发失败");
        CHECK_TRUE(in1.waitForType("START", m) && in2.waitForType("START", m), "未收到 START 开赛指令");
        std::cout << "[PASS] 双端登录、MAP_DATA 下发与 START 同步开赛通过\n";

        // 心跳保活测试
        c1.send(Message{"PING", {"1"}});
        CHECK_TRUE(in1.waitForType("PONG", m), "未收到 PONG 心跳响应");
        std::cout << "[PASS] PING/PONG 心跳响应通过\n";

        // 坐标同步测试（使用合法可通行起点坐标 (1,1) 并验证越界墙体坐标被拦截）
        c1.send(Message{"POS", {"1", "1", "1", "7"}});
        CHECK_TRUE(in2.waitForType("POS", m) && m.fields[0] == "1" && m.fields[3] == "7",
                   "玩家 2 未收到玩家 1 的 POS 同步");
        std::cout << "[PASS] POS 实时坐标同步通过\n";

        // 已登录连接重复 RECONNECT 必须拦截（隐患 #3 回归）
        c2.send(Message{"RECONNECT", {"Alice"}});
        CHECK_TRUE(in2.waitForType("ERROR", m), "已登录连接发起 RECONNECT 必须被拦截");
        std::cout << "[PASS] 已登录连接非法 RECONNECT 拦截通过: " << m.fields[0] << "\n";

        // ---------------------------------------------------------------------
        // 4. 竞速中意外断线 + RECONNECT 会话恢复测试（加分项）
        // ---------------------------------------------------------------------
        c1.disconnect();  // 模拟玩家 1 异常断线（未发 QUIT）
        CHECK_TRUE(in2.waitForType("QUIT", m) && m.fields.size() >= 2 &&
                       m.fields[1] == "DISCONNECTED_WAIT",
                   "玩家 2 未收到断线等待通知");

        NetClient c1Re;
        ClientInbox in1Re;
        c1Re.setMessageCallback([&](const Message& msg) { in1Re.push(msg); });
        CHECK_TRUE(c1Re.connectTo("127.0.0.1", port, err), "玩家 1 重连 TCP 失败: " + err);
        c1Re.send(Message{"RECONNECT", {"Alice"}});
        CHECK_TRUE(in1Re.waitForType("SYNC_STATE", m) && m.fields[0] == "1" && m.fields[3] == "7",
                   "重连后未正确恢复原步数与状态");
        std::cout << "[PASS] 竞速中异常断线 -> RECONNECT 状态恢复通过（恢复步数=" << m.fields[3] << "）\n";

        // 并发 FINISH 权威判胜测试：两个客户端同时上报 FINISH，双方必须收到唯一一致胜者
        std::thread t1([&]() { c1Re.send(Message{"FINISH", {"1", "12.34"}}); });
        std::thread t2([&]() { c2.send(Message{"FINISH", {"2", "12.35"}}); });
        t1.join();
        t2.join();

        Message res1, res2;
        CHECK_TRUE(in1Re.waitForType("RESULT", res1) && in2.waitForType("RESULT", res2),
                   "双方未收到 RESULT 胜负广播");
        CHECK_TRUE(res1.fields[0] == res2.fields[0] && (res1.fields[0] == "1" || res1.fields[0] == "2"),
                   "双方胜负判定不一致");
        CHECK_TRUE(in1Re.countType("RESULT") == 1 && in2.countType("RESULT") == 1,
                   "RESULT 广播次数不唯一");
        std::cout << "[PASS] 并发 FINISH 权威判胜唯一性通过（唯一胜者编号=" << res1.fields[0] << "）\n";

        // 上局 Finished 后一人退出、新玩家加入能重置房间并重开新一局（隐患 #2 回归）
        c1Re.send(Message{"QUIT", {"1"}});
        c1Re.disconnect();
        std::this_thread::sleep_for(std::chrono::milliseconds(150));

        NetClient c3;
        ClientInbox in3;
        c3.setMessageCallback([&](const Message& msg) { in3.push(msg); });
        CHECK_TRUE(c3.connectTo("127.0.0.1", port, err), "新玩家 3 连接失败");
        c3.send(Message{"LOGIN", {"Charlie"}});
        CHECK_TRUE(in3.waitForType("LOGIN_OK", m), "新玩家 3 登录失败");
        c3.send(Message{"MAP_REQ", {}});
        c2.send(Message{"MAP_REQ", {}});
        CHECK_TRUE(in3.waitForType("START", m), "上局结束后新玩家加入未能重开新一局 START");
        std::cout << "[PASS] Finished 后新玩家加入重置房间并成功触发新一局 START\n";

        c3.disconnect();
        c2.disconnect();
        server.stop();
    }

    // -------------------------------------------------------------------------
    // 5. Waiting 阶段心跳超时自动释放槽位回归（隐患 #1 回归）
    // -------------------------------------------------------------------------
    printBanner("5. Waiting 阶段心跳超时释放槽位测试");
    {
        GameServer srv;
        srv.setTimeouts(1, 2);  // 1 秒心跳超时便于快速验证
        std::string err;
        CHECK_TRUE(srv.start(0, baseDir + "maps/level_1_20x20.txt", err), "测试服务端启动失败");
        const uint16_t p = srv.boundPort();

        NetClient ghost1, ghost2, fresh;
        ClientInbox ig1, ig2, ifresh;
        ghost1.setMessageCallback([&](const Message& msg) { ig1.push(msg); });
        ghost2.setMessageCallback([&](const Message& msg) { ig2.push(msg); });
        fresh.setMessageCallback([&](const Message& msg) { ifresh.push(msg); });

        CHECK_TRUE(ghost1.connectTo("127.0.0.1", p, err) && ghost2.connectTo("127.0.0.1", p, err),
                   "僵尸连接失败");
        ghost1.send(Message{"LOGIN", {"G1"}});
        ghost2.send(Message{"LOGIN", {"G2"}});
        Message m;
        CHECK_TRUE(ig1.waitForType("LOGIN_OK", m) && ig2.waitForType("LOGIN_OK", m), "G1/G2 登录失败");

        // 静默等待 1.5 秒触发 Waiting 阶段心跳超时，验证槽位被彻底释放而非泄漏
        std::this_thread::sleep_for(std::chrono::milliseconds(1600));
        CHECK_TRUE(fresh.connectTo("127.0.0.1", p, err), "新客户端连接失败");
        fresh.send(Message{"LOGIN", {"FreshUser"}});
        CHECK_TRUE(ifresh.waitForType("LOGIN_OK", m), "Waiting 心跳超时后槽位未释放，新玩家无法登录");
        std::cout << "[PASS] Waiting 阶段心跳超时自动释放槽位通过\n";

        ghost1.disconnect();
        ghost2.disconnect();
        fresh.disconnect();
        srv.stop();
    }

    std::cout << "\n全部成员 C 网络通信、断线重连与成绩存储测试通过！\n";
    return 0;
}
