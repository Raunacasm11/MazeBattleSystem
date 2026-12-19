# MazeBattleSystem 排查报告：导入/导出文本地图报“未知 API 接口”

> **排查时间**：2026-12-19  
> **问题现象**：点击“导入地图”或“导出地图”时，前端稳定报错 `未知 API 接口`（HTTP 404）。

---

## 一、根因定位（100% 复现并验证）

**代码本身路由完全匹配，问题是 `dist/` 目录下的可执行文件过期且缺少配套资源目录，导致“新版前端 + 旧版后端”混跑。**

### 实测证据
1. **时间戳对比**：
   - `integration/src/LocalBridgeServer.cpp`（含 `/api/import_map`、`/api/export_map`）：`2026/12/19 11:36:08`
   - `modules/member_b_frontend/js/api_bridge.js` & `main_frame.js`：`2026/12/19 11:36:27`
   - `build/bin/maze_client.exe` & `maze_server.exe`：`2026/12/19 11:36:57–58`（**已重新编译**）
   - `dist/maze_client.exe`：`2026/12/18 22:25:07`（**旧版二进制，未更新**）
   - `dist/maze_server.exe`：`2026/12/18 22:13:25`（**旧版二进制，未更新**）
   - `dist/` 下当前**缺失** `frontend/`、`maps/`、`data/` 三个子目录（仅剩两个旧 `.exe`）。

2. **混跑触发链路**：
   - 运行旧版 `dist/maze_client.exe` 时，因 `dist/data/levels.json` 与 `dist/maps/` 不存在，`client_main.cpp` 中的 `findProjectRoot(argv[0])` 会向上退一层定位到 `MazeBattleSystem/`；
   - 接着 `findFrontendDir()` 会加载**新版** `modules/member_b_frontend/index.html`（已包含导入/导出按钮，请求 `/api/import_map` 与 `/api/export_map`）；
   - 但提供 HTTP 服务的仍是 **2026/12/18 的旧版 `dist/maze_client.exe`**，其 `dispatchApi()` 中没有这两个路由，因此稳定返回 `404 {"ok":false,"message":"未知 API 接口"}`。

3. **接口实测对比**：
   - `dist/maze_client.exe --headless --port 18081` → `GET /api/export_map` 返回 **404**；
   - `build/bin/maze_client.exe --headless --port 18082` → `GET /api/export_map` 返回 **200**（len=543），`POST /api/import_map`（`5x3` 文本地图）返回 **200**（`{"ok":true,"message":"地图导入成功",...}`）。

---

## 二、修复建议

1. **先关闭仍在运行的旧 `dist/maze_client.exe` / `dist/maze_server.exe` 进程**（避免文件占用导致 `scripts/build.ps1` 复制失败）。
2. **重新运行 `scripts/build.ps1`**，确保 `dist/maze_client.exe`、`dist/maze_server.exe`、`dist/frontend/`、`dist/maps/`、`dist/data/` 全部同步更新为最新版本。
3. **验证方式**：启动更新后的 `dist/maze_client.exe`（或直接使用 `build/bin/maze_client.exe`），确认导入、导出 `.txt` 地图均返回 200。

---

## 三、顺带发现的次要细节（可按需优化）

1. **`api_bridge.js` Mock 模式未适配新接口**：在 `file://` 或 `?mock=1` 下调用 `/api/export_map` 会走默认分支返回 `{ ok: true, message: "Mock 响应", state: ... }`（缺少 `filename` 与 `content`），点击导出会下载内容为 `"undefined"` 的文件。
2. **大尺寸地图 URL 编码膨胀**：`URLSearchParams` 会将 `#` 编码为 `%23`、`\n` 编码为 `%0A`（各占 3 字节）。常规关卡（≤33×33）远低于 `MAX_HTTP_REQ_BYTES`（128KB），无影响；若后续支持超大自定义图（如 200×200+），需注意可能触发 `413 Payload Too Large`。
3. **上轮里程碑 3 隐患复核**：`GameController::useTeleportItem()` 已复用 `handleLandingCellLocked()`；`LocalBridgeServer::handleHttpClient` 已增加 `badContentLength`（400）与 `payloadTooLarge`（413）拦截；`main_frame.js` 已对导入/导出/保存/生成弹窗补齐 `Dialogs.escapeHtml`。
