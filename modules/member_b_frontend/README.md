# 成员 B 模块：现代类命令行 / ASCII 艺术前端（HTML5 Canvas）

- **定位与配色**：Material Design 3 深色中性表面层级（~85% 中性深灰）+ 克制的语义焦点色 + 圆角制表符与等宽数字对齐。
- **核心文件**：
  - `index.html` / `css/style.css`：独立起始页（几何块字符大标题 + 4 大精简入口 + 极简命令行状态行）与关卡页（极简顶栏 + 67% 迷宫画布与底边折叠图例 + 33% 三组终端检验栏 + Vim/Tmux 底栏状态条）。
  - `js/fx_engine.js`：低频按钮粒子 `ParticleFX`、360ms 高速数据流扫过转场 `TransitionFX`、起始页低对比度迷宫暗纹自动循环 BFS/DFS 背景彩蛋 `AmbientBgFX`。
  - `js/game_panel.js`：BFS 密度渐变块字符「海浪」效果（`█▓▒░·`）、DFS 重线制表符「藤蔓」效果（`━┃┏┓┗┛┣┫┳┻╋` + 闪烁芽点 + 死胡同枯萎碎屑）、三态视野迷雾与高速回放低粒子兜底。
  - `js/api_bridge.js`、`js/level_tree_ui.js`、`js/dialogs.js`、`js/main_frame.js`：完整对接 C++17 后端全部能力并保留离线 Mock 演示模式。
- **解耦约束**：仅通过 `api_bridge.js` 与集成层通信，不直接访问算法内部集合，也不解析原始 TCP 文本报文。
