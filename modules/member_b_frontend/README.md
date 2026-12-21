# 成员 B 模块：纯 2D 类命令行终端（TUI）前端（HTML5 Canvas）

- **定位与配色**：纯 2D 零圆角、零阴影、零伪 3D 终端质感；~85% Material Design 深色中性表面层级 + 克制语义焦点色；除预设爆开粒子外，迷宫界面与起始页主体要素均满足原版 TrueColor 命令行终端理论可显示规范。
- **核心文件**：
  - `index.html` / `css/style.css`：直角制表符边框（`┌─┐│└┘`）；起始页为纯键盘导航（`↑/↓`、`W/S`、`1-5`、`Enter`）+ 逐字符纯色离散渐变块标题；迷宫页保留完整鼠标 + 键盘操作。
  - `js/fx_engine.js`：离散纯色标题生成器、全预设静态帧路径粒子系统（按钮反馈、BFS 前沿浪花、DFS 绿变褐碎屑，零实时物理计算）、双向无黑屏雷达扫描覆写转场（菜单→迷宫从右往左、迷宫→菜单从左往右）、起始页背景暗纹自动 BFS/DFS 彩蛋。
  - `js/game_panel.js`：纯 2D 单元格渲染（BFS 占满整格方块 + 整格淡蓝底；DFS 淡绿色重线制表符 + 褐色已过分支；荧光绿最终路径；高速低粒子性能兜底）。
  - `js/api_bridge.js`、`js/level_tree_ui.js`、`js/dialogs.js`、`js/main_frame.js`：完整对接 C++17 核心引擎全部能力并保留离线 Mock 演示模式。

## Mock 独立演示模式增强（无需 C++ 后端，`file://` 直接打开即生效）

| 能力 | 本版本实现 | 说明 |
| --- | --- | --- |
| 计时器 | **真实墙上时钟** | 进入关卡 / 重置时开始计时，`main_frame.js` 每 100ms 刷新 TIME 单元格，到达终点冻结；不再用「步数 × 0.4」模拟 |
| BFS 寻路 | **真实队列 BFS** | 输出完整最短路径（本示例迷宫 28 步 / 访问 46 格），耗时以 `performance.now()` 实测 |
| DFS 寻路 | **真实显式栈 DFS** | 输出完整路径（28 步 / 访问 29 格），逐帧前沿供 `game_panel.js` 回放淡绿活枝与褐色回溯 |
| 回放数据 | **逐帧搜索快照** | `steps: [{c:[r,c], f:[[r,c]...]}]`，`c` 为当前扩展格、`f` 为该步新入队/入栈邻居，与 LIVE 后端协议一致 |
| 排行榜 | **Top10 真实成绩** | 通关成绩写入 `localStorage`（键 `maze_mock_records_v1`），按步数升序、同歩数按耗时升序取前 10 并编号 |
| 昵称 / 重置 / 关卡加载 | 已实现 | 昵称写入成绩；重置同时归零计时与步数 |
| 后端专属能力 | 明确失败提示 | 随机生成 / 文本导入 / 地图保存 / 联机在 Mock 下返回「需 C++17 核心引擎」提示，不再伪成功 |

### 验收命令

```powershell
# 纯逻辑自检（50 项断言：路径合法性、最短路最优性、计时、排行榜排序）
node modules\member_b_frontend\tests\mock_selfcheck.mjs

# 渲染与交互自检（Headless Chrome 驱动真实页面，24 项断言 + 8 张截图）
node modules\member_b_frontend\tests\render_check.mjs
```

截图产物位于 `tests/screens/`：`01-start`（起始页）、`02-maze`（迷宫绘制）、`03-bfs-replay`（BFS 淡蓝搜索 + 荧光绿路径）、`04-dfs-replay`（DFS 活枝回放）、`05-finish-dialog`（通关结算）、`06-rank-top10`（排行榜）、`07-help`（帮助）、`08-back-to-start`（返回菜单）。

