# 迷宫闯关对战系统（MazeBattleSystem）

> 数据结构课程设计综合项目 · 题目一：迷宫闯关对战系统  
> 架构模式：**C++17 底层核心引擎（零第三方依赖）+ 轻量本地 HTTP 桥接 + 纯 2D 类命令行（TUI）HTML5 Canvas 前端**  
> 协作模式：**三人平行协作**（成员 A 算法与数据结构、成员 B 图形界面与交互前端、成员 C 网络通信与成绩存储，联合集成 `integration/`）

---

## 一、运行环境与依赖说明

### 1. 源码编译环境（二选一，均已通过 UTF-8 双兼容配置）
- **方式 A（MinGW64 + CMake，推荐命令行构建）**：
  - OS：Windows 10 / 11 (x64)
  - 编译器：MinGW64 `g++`（支持 C++17，实测版本 GCC 16.1.0）
  - 构建工具：CMake ≥ 3.16、Ninja（或 `mingw32-make`）
- **方式 B（Visual Studio / MSVC）**：
  - Visual Studio 2019 / 2022（安装“使用 C++ 的桌面开发”与 CMake 工具）
  - 顶层 `CMakeLists.txt` 已自动配置 `/utf-8 /W4` 与 `NOMINMAX`/`WIN32_LEAN_AND_MEAN`，无中文编码乱码与 C4819 警告。
- **第三方依赖**：**无任何外部第三方库**。C++ 后端仅依赖标准 C++17 库与 Windows 原生 `ws2_32` / `shell32`；前端仅依赖 Windows 自带 Microsoft Edge（或任意现代浏览器）。

### 2. 运行演示环境（`dist/` 绿色演示包）
- 通过 `scripts/build.ps1` 构建出的 `dist/` 静态链接 MinGW 运行库（`-static`），**拷至任意 Windows 验收机无需安装编译器、Python 或 Node.js，双击即可运行**。

---

## 二、编译与打包步骤

### 1. 一键编译并生成跨机演示包（PowerShell）
```powershell
& ".\scripts\build.ps1"
```
构建完成后：
- 编译测试程序位于 `build\bin\`（`demo_algo_cli.exe`、`demo_net_cli.exe`、`maze_server.exe`、`maze_client.exe`）；
- 绿色演示包位于 `dist\`（含 `maze_server.exe`、`maze_client.exe`、`frontend\`、`maps\`、`data\`）。

> 若重新运行 `scripts/build.ps1` 提示 `maze_client.exe` 或 `maze_server.exe` 被占用，请先关闭正在运行的窗口再重试。

### 2. Visual Studio 直接打开编译
1. 打开 Visual Studio → 选择 **“打开本地文件夹”** → 选中本工程根目录 `MazeBattleSystem`。
2. 等待 CMake 自动配置完成后，在启动项下拉框选择 `maze_client.exe`、`maze_server.exe`、`demo_algo_cli.exe` 或 `demo_net_cli.exe` 直接编译运行。

> 若 Visual Studio 未勾选 CMake 组件、或机器上根本没有 CMake / Ninja，可用下面的免 CMake 构建脚本。

### 2.1 免 CMake 构建（仅需 Visual Studio 的 MSVC）
```powershell
& ".\scripts\build-msvc.ps1"          # 首次或改了源码后
& ".\scripts\build-msvc.ps1" -Clean   # 需要全量重编时
```
- 直接用 `cl.exe`（`/MT` 静态链接）编译 `maze_client`、`maze_server`、`demo_algo_cli`、`demo_net_cli`，产物在 `build-msvc\bin\`，并同步生成 `dist\`；
- 不依赖 CMake / Ninja，也不修改任何系统配置；
- **适用场景**：Windows 11 默认开启「智能应用控制（Smart App Control）」的机器会拦截未签名的 MinGW 产物（提示“此应用无法运行/已被应用控制策略阻止”），而本机 MSVC 编译的程序可正常启动。

### 3. 生成干净课程提交压缩包（自动排除编译产物）
```powershell
& ".\scripts\pack_submission.ps1"
```
脚本会将源码、地图、初始数据、文档与脚本打包至 `submission\MazeBattleSystem_Submission.zip`，严格剔除 `build/`、`dist/`、`.git/`、`*.exe` 等编译与临时文件。

---

## 三、启动顺序与端口配置

### 1. 单机模式启动
直接运行 `dist\maze_client.exe`（或 `build\bin\maze_client.exe`）：
- 程序自动初始化多叉关卡树与历史成绩表，默认以当前时间作随机数种子生成基础四符号迷宫（`L1`）；
- 自动启动仅监听 `127.0.0.1` 的本地桥接服务并拉起无地址栏 Edge 桌面窗口（起始页支持纯键盘 `↑/↓`、`W/S`、`1-5`、`Enter` 导航；进入迷宫页后支持鼠标与键盘双操作）；
- 在控制台窗口输入 `q` 回车即可优雅退出。

### 2. 局域网双人联机竞速启动顺序
**必须先启动服务端，再启动两个客户端**：
1. **步骤 1（启动 TCP 服务端）**：
   ```powershell
   .\dist\maze_server.exe
   ```
   默认监听端口 **`9090`**，默认加载对战地图 `maps/level_1_20x20.txt`。
2. **步骤 2（启动两个客户端）**：
   分别运行两个 `maze_client.exe` 实例，进入 **“联机对战”** → 输入服务端 IP（本机测试填 `127.0.0.1`，局域网填主机 IPv4）、端口 `9090` 与不同昵称 → 点击 **加入房间**。
3. **步骤 3（同步竞速与断线重连）**：
   双方均加入并加载地图后，服务端广播 `START` 发令开跑；先到终点 `E` 者由服务端加锁权威判胜并广播唯一 `RESULT`；比赛中途意外关闭客户端可在 **30 秒内** 使用同昵称点击 **断线重连 (30s)** 恢复原坐标与步数。

### 3. 默认端口与端口被占用时的修改方法
- **TCP 联机服务端默认端口：`9090`**
  - 若 `9090` 被占用，通过命令行第 1 个参数直接指定新端口（可选第 2 个参数指定对战地图）：
    ```powershell
    .\dist\maze_server.exe 9091 maps\level_2a_25x25.txt
    ```
  - 随后在客户端联机弹窗中将端口改为 `9091` 即可。
- **客户端本地桥接端口**：默认传 `0` 由操作系统自动分配空闲回环端口（`127.0.0.1:<自动端口>`），不会发生端口冲突；如需固定端口或无界面自动化测试，可传参：
  ```powershell
  .\dist\maze_client.exe --port 18080 --headless
  ```

---

## 四、数据文件与工程目录结构

### 1. 数据文件位置
| 文件路径 | 格式与编码 | 用途说明 |
| :--- | :--- | :--- |
| `maps/level_*.txt` | UTF-8 纯文本 | 5 张预设不同尺寸迷宫（`#` 墙、空格 通路、`S` 起点、`E` 终点、扩展 `T/P/I`） |
| `maps/test_no_path.txt` | UTF-8 纯文本 | 边界测试图：起点与终点不连通 |
| `data/levels.json` | UTF-8 JSON | 5 关 3 层多叉关卡树配置与通关解锁持久化状态 |
| `data/records.csv` | UTF-8 CSV | 历史成绩顺序表持久化（7 列：`playerName,levelId,levelName,seed,steps,elapsedSec,timestamp`） |

### 2. 三人平行协作工程目录与独立演示程序
```text
MazeBattleSystem/
├── CMakeLists.txt                   # 顶层双编译器（MSVC/MinGW）构建配置
├── README.md                        # 本文件
├── modules/
│   ├── member_a_algo/               # [成员 A] 图/队列/栈/随机生成/多叉树（独立演示：demo_algo_cli.exe）
│   ├── member_b_frontend/           # [成员 B] 纯 2D TUI HTML5 Canvas 前端（双击 index.html 即进入离线 Mock 模式）
│   └── member_c_net_store/          # [成员 C] TCP 协议/服务端/客户端/线性表存储（独立演示：demo_net_cli.exe）
├── integration/                     # [三人联合集成] Player、GameController、LocalBridgeServer、maze_client.exe
├── maps/                            # 迷宫地图文本文件
├── data/                            # 关卡树与历史成绩持久化文件
├── scripts/                         # build.ps1（构建演示包）与 pack_submission.ps1（源码提交打包）
└── docs/                            # 细化方案、需求分析、系统设计、测试报告、分工表、答辩 PPT 与视频脚本
```

**运行三人独立模块演示命令**：
```powershell
# 成员 A：控制台验证 5 张图 BFS vs DFS 实测对比、无通路/重合边界、随机生成与多叉树解锁
.\build\bin\demo_algo_cli.exe

# 成员 C：全自动验证协议防注入、7 列 RecordStore 重启持久化、并发登录、心跳重连与权威判胜
.\build\bin\demo_net_cli.exe

# 成员 B：脱离 C++ 后端，直接用浏览器打开离线 Mock 演示模式
Start-Process ".\modules\member_b_frontend\index.html"
```
