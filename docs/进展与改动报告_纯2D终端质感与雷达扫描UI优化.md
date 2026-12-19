# MazeBattleSystem 进展与改动报告（纯 2D 终端质感与双向雷达扫描 UI 优化）

> **报告时间**：2026-12-19  
> **版本标签**：`v0.8-pure-tui`  
> **改动范围**：`modules/member_b_frontend/`（零改动 C++17 核心与协议），并同步更新 `dist/frontend/`  
> **验证结果**：6 个 JS 文件通过 `node --check`；83 个 DOM ID 100% 匹配；零圆角/零阴影/零渐变/去术语静态合规扫描通过；8 项静态资源 HTTP 200 通过  

---

## 一、本轮 UI 精细化改动清单

| 优化项 | 改动文件 | 实现细节 |
| :--- | :--- | :--- |
| 1. 彻底清除圆角与伪 3D 阴影 | `css/style.css`、`index.html`、`js/dialogs.js`、`js/game_panel.js` | 全局 `border-radius: 0 !important; box-shadow: none !important; text-shadow: none !important;`；移除所有 `linear-gradient`、`backdrop-filter`、`shadowBlur`、`arc()`；全部框线改为直角制表符 `┌─┐│└┘`，底栏网络状态点改为纯方块字符 `■`。 |
| 2. 起始页逐字符离散纯色主标题 | `js/fx_engine.js`、`index.html` | `renderDiscreteAsciiLogo()` 按列将每个块状字符包裹单一纯色 `<span>`（8 档终端离散纯色阶），呈现纯色排列渐变，满足原版 TrueColor 终端理论可显示要求。 |
| 3. 起始页纯键盘导航 | `index.html`、`css/style.css`、`js/main_frame.js` | 起始页菜单盒禁用鼠标事件（`pointer-events: none` 且不绑 `click`/`mouseenter`），整合 5 项入口纯键盘 `↑/↓`、`W/S`、`1-5`、`Enter` 操作；迷宫工作区保留完整鼠标 + 键盘操作。 |
| 4. BFS / DFS 颜色、整格涂色与去术语 | `js/game_panel.js`、`index.html`、`js/main_frame.js` | 全面移除按钮、图例、提示中的“海浪 / 藤蔓”描述；BFS 前沿改为占满整格的正方形纯色块，已搜索区域整格涂成淡蓝色 `#1c384e`；DFS 活枝改为淡绿色 `#86efac` 重线制表符，回溯/已过分支改为褐色 `#a86532`；最终路径统一高亮**荧光绿 `#39ff14`**。 |
| 5. 全量预设粒子路径（零实时物理计算） | `js/fx_engine.js`、`js/game_panel.js` | 预定义静态帧偏移表 `PRESET_PATHS`（`buttonBurst`、`bfsSpray`、`dfsShed`），BFS 前沿浪花、DFS 绿变褐碎屑及低频按钮反馈全部按帧索引查表绘制，零三角函数/随机数/实时速度计算；`<= 40ms` 高速回放自动关闭粒子。 |
| 6. 双向无黑屏雷达扫描覆写转场 | `js/fx_engine.js`、`css/style.css`、`js/main_frame.js` | 双视图重叠（旧视图 `view-underlay` 保持完整可见不发黑，新视图 `view-overlay` 用 `clip-path` 实时揭开覆写）：菜单 → 迷宫**从右往左**扫（`rtl`），迷宫 → 菜单**从左往右**扫（`ltr`），扫描线边缘叠加锐利荧光绿竖线与窄带 ASCII 刷新字符，待新画面完全遮盖后再隐藏旧视图。 |
| 7. 实测对比表精简 | `index.html`、`css/style.css`、`js/main_frame.js` | 去除“对比条”列标题，表格收敛为 4 列（`算法`、`步数`、`访问`、`耗时(ms)`），迷你字符条直接跟在真实耗时数字后方展示。 |

---

## 二、建议下一轮重点排查方向

1. **双向雷达扫描转场边界（`fx_engine.js` / `main_frame.js`）**：
   - 在 340ms 扫描进行中途快速反复按 `Esc` / `Enter` 连续触发反向切换时，`activeCleanup` 与 `view-underlay`/`view-overlay` 类名、`clipPath` 清理以及 `AmbientBgFX` 启停是否保持绝对一致（无双视图残留或永久隐藏）。
2. **起始页纯键盘 + 弹窗交互衔接（`main_frame.js` / `dialogs.js`）**：
   - 起始页按 `1-4` 打开弹窗（如关卡树/联机/随机生成）后，弹窗内是否可正常操作、按 `Esc` 关闭后是否能无缝继续用键盘操作起始页。
3. **预设粒子表与 DFS 转褐逻辑（`game_panel.js`）**：
   - 当地图中存在较多环路且 DFS 连续快速回溯时，`_turnBranchBrown()` 触发的 `presetBursts` 数量上限（24 个）与帧步进是否流畅无闪烁；搜索结束时是否会覆盖最终荧光绿路径（确认绘制顺序为：先底格/褐色分支，后 `_drawFinalPath` 覆盖绘制荧光绿）。
4. **纯 2D TUI 规范一致性**：
   - 检查 `index.html`、`style.css`、`game_panel.js`、`dialogs.js` 是否残留任何圆角、阴影、渐变或“海浪/藤蔓/对比条”描述。
