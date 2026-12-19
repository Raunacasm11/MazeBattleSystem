/**
 * 成员 B：前端 API 桥接层
 *
 * 正常运行时通过本地 HTTP REST 与 C++17 核心引擎（LocalBridgeServer）通信；
 * 当以 file:// 协议离线打开或 URL 带 ?mock=1 时自动切换为 Mock 演示模式，
 * 支持界面模块脱离后端独立联调与演示。
 */
const ApiBridge = (() => {
  const isMock =
    window.location.protocol === "file:" ||
    new URLSearchParams(window.location.search).get("mock") === "1";

  const mockGrid = [
    "###########",
    "#S  #   I #",
    "### # ### #",
    "#   #   # #",
    "# ##### # #",
    "# T   P # #",
    "##### ### #",
    "# P     # #",
    "# ####### #",
    "#        E#",
    "###########",
  ];
  let mockPos = { row: 1, col: 1 };
  let mockSteps = 0;
  let mockFog = false;

  function toForm(params) {
    const usp = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => usp.append(k, String(v)));
    return usp.toString();
  }

  async function request(path, method = "GET", params = null) {
    if (isMock) {
      return handleMock(path, params || {});
    }
    const opts = { method };
    let url = path;
    if (method === "POST" && params) {
      opts.headers = { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" };
      opts.body = toForm(params);
    } else if (method === "GET" && params) {
      url += "?" + toForm(params);
    }
    const resp = await fetch(url, opts);
    return resp.json();
  }

  function makeMockState(lastEvent = "Mock 独立前端演示模式") {
    return {
      mode: "single",
      levelId: "MOCK",
      levelName: "Mock 离线演示迷宫 (11x11)",
      seed: "MOCK",
      rows: mockGrid.length,
      cols: mockGrid[0].length,
      vertexCount: 46,
      edgeCount: 47,
      fogOfWar: mockFog,
      grid: mockGrid,
      fog: mockFog
        ? mockGrid.map((row, r) =>
            row.split("").map((_, c) => {
              const d2 = (r - mockPos.row) ** 2 + (c - mockPos.col) ** 2;
              return d2 <= 9 ? 2 : 1;
            })
          )
        : [],
      localPlayer: {
        id: 1,
        name: "前端演示",
        row: mockPos.row,
        col: mockPos.col,
        facingDr: 0,
        facingDc: 1,
        steps: mockSteps,
        elapsedSec: Number((mockSteps * 0.4).toFixed(2)),
        teleportCharges: 1,
        finished: mockPos.row === 9 && mockPos.col === 9,
      },
      hasRemotePlayer: false,
      remotePlayer: { id: 2, name: "对手", row: 1, col: 1, steps: 0 },
      onlineStatus: "Mock 离线模式",
      onlineWinnerId: 0,
      onlineResultSummary: "",
      lastEvent,
      eventSeq: mockSteps,
      unlockedLevels: [],
    };
  }

  function handleMock(path, params) {
    if (path === "/api/state") return makeMockState();
    if (path === "/api/move") {
      const d = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }[params.dir] || [0, 0];
      const nr = mockPos.row + d[0];
      const nc = mockPos.col + d[1];
      if (mockGrid[nr] && mockGrid[nr][nc] !== "#") {
        mockPos = { row: nr, col: nc };
        mockSteps++;
        return { ok: true, message: "移动成功", state: makeMockState("Mock 移动") };
      }
      return { ok: false, message: "撞墙了", state: makeMockState("撞墙了") };
    }
    if (path === "/api/restart") {
      mockPos = { row: 1, col: 1 };
      mockSteps = 0;
      return { ok: true, message: "已重置", state: makeMockState("已重置") };
    }
    if (path === "/api/level/tree") {
      return {
        rootId: "L1",
        nodes: [
          {
            id: "L1",
            name: "Mock 示例关卡",
            size: "11x11",
            difficulty: "简单",
            description: "前端脱离后端独立演示模式",
            unlocked: true,
            cleared: false,
            children: [],
          },
        ],
      };
    }
    if (path === "/api/records") return { ok: true, records: [] };
    if (path === "/api/fog") {
      mockFog = params.enabled === "1" || params.enabled === "true";
      return {
        ok: true,
        message: mockFog ? "迷雾已开启" : "迷雾已关闭",
        state: makeMockState(mockFog ? "已开启视野迷雾模式" : "已关闭视野迷雾模式"),
      };
    }
    if (path === "/api/export_map") {
      return {
        ok: true,
        filename: "maze_mock.txt",
        content: mockGrid.join("\n") + "\n",
      };
    }
    if (path === "/api/import_map") {
      return {
        ok: false,
        message: "Mock 离线模式仅支持界面演示，请启动 maze_client.exe 使用完整文本导入校验。",
        state: makeMockState("Mock 模式不支持后端导入"),
      };
    }
    if (path === "/api/pathfind") {
      if (mockFog) {
        return {
          ok: false,
          disabledByFog: true,
          message: "视野迷雾开启时已禁用自动寻路算法演示，请先关闭视野迷雾。",
        };
      }
      return {
        ok: true,
        found: true,
        algorithm: params.algo || "BFS",
        visitedCount: 15,
        pathSteps: 16,
        elapsedMs: 0.12,
        path: [[1, 1], [1, 2], [1, 3], [2, 3], [3, 3], [3, 2], [3, 1], [4, 1], [5, 1]],
        steps: [{ c: [1, 1], f: [[1, 2]] }, { c: [1, 2], f: [[1, 3]] }],
      };
    }
    return { ok: true, message: "Mock 响应", state: makeMockState() };
  }

  return {
    isMock,
    getState: () => request("/api/state"),
    getLevelTree: () => request("/api/level/tree"),
    getRecords: (levelId = "") => request("/api/records", "GET", levelId ? { levelId } : null),
    loadLevel: (id) => request("/api/level/load", "POST", { id }),
    restart: () => request("/api/restart", "POST", {}),
    move: (dir) => request("/api/move", "POST", { dir }),
    teleport: () => request("/api/teleport", "POST", {}),
    pathfind: (algo) => request("/api/pathfind", "POST", { algo }),
    generate: (difficulty, algo, special, seed = "") =>
      request("/api/generate", "POST", { difficulty, algo, special: special ? "1" : "0", seed }),
    importMap: (content, filename = "") =>
      request("/api/import_map", "POST", { content, filename }),
    exportMap: () => request("/api/export_map", "GET"),
    saveMap: (name) => request("/api/save_map", "POST", { name }),
    setFog: (enabled) => request("/api/fog", "POST", { enabled: enabled ? "1" : "0" }),
    setPlayerName: (name) => request("/api/player/name", "POST", { name }),
    onlineConnect: (host, port, name) =>
      request("/api/online/connect", "POST", { host, port, name }),
    onlineReconnect: (host, port, name) =>
      request("/api/online/reconnect", "POST", { host, port, name }),
    onlineDisconnect: () => request("/api/online/disconnect", "POST", {}),
  };
})();
