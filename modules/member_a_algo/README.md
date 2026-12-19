# 成员 A 模块：数据结构与算法核心（`maze_algo`）

- **职责**：迷宫网格图与邻接表（`MazeMap`）、队列实现最短路径（`BFSFinder`）、显式栈实现对比寻路与路径回溯（`DFSFinder`）、随机迷宫生成（`MazeGenerator`）、多叉树关卡组织（`LevelTree`）。
- **编译产物**：静态库 `maze_algo` 与独立控制台演示程序 `demo_algo_cli`。
- **解耦约束**：纯 C++17 标准库实现，零 UI、零网络依赖，支持独立编译与单元测试。
