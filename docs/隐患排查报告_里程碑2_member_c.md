# MazeBattleSystem 隐患排查报告（里程碑 2：成员 A 修复复核 & 成员 C 网络/存储审计）

> **排查时间**：2026-12-18  
> **排查范围**：`modules/member_a_algo`（修复复核）、`modules/member_c_net_store`（全量代码审计）  
> **实测状态**：`demo_algo_cli.exe` 与 `demo_net_cli.exe` 均退出码 0 通过；但静态审计在 `member_c_net_store` 中发现若干并发状态机、线程生命周期与文件 I/O 隐患。

---

## 一、成员 A 修复复核结论

- `MazeMap.cpp`（`setCell` 同步维护 `start_`/`end_`/`portals_`、按需重建邻接表、中间空行拦截）、`LevelTree.cpp`（`MiniJsonParser` 递归下降解析 + 三色 DFS 环路检测）、`PathFinder.h`（越界与成环保护）、`MazeGenerator.cpp`、`demo_algo_cli.cpp` 的修复均已核验，逻辑严谨，无新增回归问题。

---

## 二、成员 C（`modules/member_c_net_store`）排查发现的隐患

### 高优先级隐患

#### 1. `Waiting` 阶段心跳超时导致房间槽位永久泄漏
- **位置**：`modules/member_c_net_store/src/GameServer.cpp` L258–L277、L278–L297、L582–L585
- **触发链路**：
  1. 在 `RoomState::Waiting` 阶段，若玩家 1 登录后静默掉线（未发 `QUIT`），`monitorLoop()` 检测到心跳超时后，将 `slot.sock = -1`、`slot.connected = false`，并关闭 `oldSock`，但**未修改 `slot.occupied`**（`slot.occupied` 仍为 `true`）。
  2. `oldSock` 关闭唤醒 `handleClient()` 退出并调用 `handleDisconnect()`（L358）。
  3. `handleDisconnect()` 第 583 行判断 `if (me.sock != clientSock) return;`——由于 `monitorLoop()` 已把 `me.sock` 置为 `-1`，条件成立直接返回，跳过释放 `me.occupied = false` 的逻辑。
  4. `monitorLoop()` 后续仅在 `else if (roomState_ == RoomState::Racing)` 分支清理 `slot.occupied`。
- **后果**：`Waiting`（或 `Finished`）阶段心跳超时的玩家槽位**永远无法释放**，房间一直显示被占用，直至重启服务端。
- **建议**：在 `monitorLoop()` 心跳超时分支中，若 `roomState_ != RoomState::Racing`，直接将 `slot.occupied = false`（并在双方都空时调用 `resetRoomLocked()`），且同样向在线对手发送 `QUIT` 通知。

#### 2. 上局结束后若仍有一人在线，新玩家加入无法重置房间（房间卡死在 `Finished`）
- **位置**：`modules/member_c_net_store/src/GameServer.cpp` L385–L389、L493–L501、L599–L601
- **现象**：
  - `LOGIN` 仅在 `!slots_[0].connected && !slots_[1].connected` 时才调用 `resetRoomLocked()`。
  - 若上一局结束（`roomState_ == RoomState::Finished`），败者/胜者其中一方退出，另一方仍保持连接，此时第 3 名玩家登录可占用空槽位；但因房间未重置，`roomState_` 仍为 `Finished`。
  - 后续新玩家发送 `MAP_REQ` 时，L493 判断 `roomState_ == RoomState::Waiting` 为假，**永远不会广播 `START`**，对局无法再次开始。
- **建议**：`LOGIN` 成功分配槽位前，若 `roomState_ == RoomState::Finished`，只要存在空槽位准备开新局，或当一名新玩家加入且需要重新匹配时，应将 `roomState_` 重置为 `Waiting`、`winnerId_ = 0` 并重置在线玩家的 `mapReady`/`finishTime`/`steps`/`row`/`col`（或明确在 `Finished` 后要求双方重新 `MAP_REQ`）。

#### 3. `RECONNECT` 未校验 `boundPlayerId == 0`
- **位置**：`modules/member_c_net_store/src/GameServer.cpp` L434–L479
- **现象**：`LOGIN` 在 L380 检查了 `if (boundPlayerId != 0)` 防止同一连接重复登录，但 `RECONNECT` 未做此检查。
- **风险**：已登录为玩家 1 的连接若发送 `RECONNECT,<玩家2>`，会将 `boundPlayerId` 改绑为玩家 2，导致原玩家 1 槽位处于 `connected = true` 且与同一 `clientSock` 绑定的错乱状态。
- **建议**：在 `RECONNECT` 分支开头增加 `if (boundPlayerId != 0)` 拦截并返回 `ERROR`。

---

### 中优先级隐患

#### 4. `GameServer::workerThreads_` 在长时运行中只增不减（资源泄漏风险）
- **位置**：`modules/member_c_net_store/src/GameServer.cpp` L238–L239、L186–L195
- **现象**：每次 `accept` 都向 `workerThreads_` 追加 `std::thread`，但仅在 `stop()` 时统一 `join` 清理。
- **风险**：`maze_server.exe` 作为独立长时运行服务端，若客户端频繁重连或遭遇端口扫描，已结束的工作线程对象和 OS 线程句柄会持续累积。
- **建议**：改用可回收机制（例如线程退出前向完成队列/原子标志登记，由 `acceptLoop` 或 `monitorLoop` 定期清理已结束线程并 `join()`）。

#### 5. `acceptLoop()` 与 `stop()` 存在 `listenSock_` 并发置 `-1` 竞态
- **位置**：`modules/member_c_net_store/src/GameServer.cpp` L163–L166、L203
- **现象**：`stop()` 在无锁情况下关闭 `listenSock_` 并设为 `-1`；若 `acceptLoop()` 刚通过 `while (running_.load())` 检查尚未执行到 L203，会把 `-1`（`INVALID_SOCKET`）传入 `FD_SET` 与 `select()`。
- **建议**：在 `acceptLoop()` 中先拷贝局部 `sock` 并判断 `if (sock < 0) break;`（或对 `listenSock_` 使用原子/互斥保护，且先 `shutdown/close` 再在 `acceptThread_.join()` 之后置 `-1`）。

#### 6. `POS` / `FINISH` 缺少 `RoomState::Racing` 与地图越界校验
- **位置**：`modules/member_c_net_store/src/GameServer.cpp` L503–L525、L526–L556
- **现象**：
  - `POS` 未校验 `roomState_ == RoomState::Racing`，也未校验 `map_.isWalkable(r, c)` 与 `st >= 0`，在 `Waiting` 或 `Finished` 阶段发包仍会修改槽位坐标并转发给对手。
  - `FINISH` 在非 `Racing` 阶段仍会写入 `me.finishTime`。
- **建议**：仅在 `roomState_ == RoomState::Racing` 时处理 `POS` 与 `FINISH`，并对 `POS` 增加 `map_.isWalkable(r, c)` 与 `st >= 0` 校验。

#### 7. `RecordStore::append` 存在未捕获异常与内存/磁盘不一致风险
- **位置**：`modules/member_c_net_store/src/RecordStore.cpp` L180、L192–L199
- **现象**：
  1. L193 调用 `std::filesystem::file_size(fsPath)` 未使用 `error_code` 重载，若路径异常（如权限不足或目标为目录）会直接抛出未捕获的 `std::filesystem::filesystem_error`。
  2. L180 先 `records_.push_back(rec)` 再打开文件写入，若写盘失败会导致内存排行榜与 CSV 文件内容不一致。
  3. `append()` 未校验 `std::isfinite(record.elapsedSec)`，若 C++ 调用方直接传入 `NaN` 会在 `topN()` 的 `std::sort` 中破坏严格弱序。
- **建议**：使用 `std::filesystem::file_size(fsPath, ec)`；先完成文件打开与写入校验再追加 `records_`；校验 `std::isfinite(rec.elapsedSec) && rec.elapsedSec >= 0.0`。

---

### 低优先级隐患

#### 8. `NetClient::recvLoop` 异常断开后未立即关闭底层 `sock_`
- **位置**：`modules/member_c_net_store/src/NetClient.cpp` L193–L203
- **现象**：当 `recvLoop()` 因断网或超长报文退出时，仅置 `connected_ = false` 并触发 `onDisconnect_`，底层 `sock_` 句柄直到外部调用 `disconnect()` 或析构时才关闭。
- **建议**：在 `recvLoop()` 退出前加锁安全关闭并重置 `sock_ = -1`（注意与 `disconnect()` 互斥避免重复关闭）。

#### 9. MSVC `/W4 /utf-8` 兼容性预检说明
- **审计结果**：`GameServer.h` 与 `NetClient.h` 均使用 `intptr_t` 隔离了底层句柄，未在公开头文件中暴露 `<winsock2.h>`；`SocketInit.h` 正确定义了 `WIN32_LEAN_AND_MEAN` 并先于其他系统头引入 `<winsock2.h>`，当前未发现 `<winsock2.h>` 与 `<windows.h>` 冲突或明显 `/W4` 截断警告。
