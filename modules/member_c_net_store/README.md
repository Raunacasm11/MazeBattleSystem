# 成员 C 模块：网络通信与成绩持久化（`maze_net_store`）

- **职责**：行文本逗号协议对象（`Message`）、多线程 TCP 联机服务端与权威判胜（`GameServer`）、TCP 客户端与心跳重连（`NetClient`）、顺序表成绩持久化与 Top 10 排序（`RecordStore`）。
- **编译产物**：静态库 `maze_net_store`、独立服务端 `maze_server` 与命令行联调工具 `demo_net_cli`。
