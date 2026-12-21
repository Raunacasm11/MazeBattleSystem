/**
 * 成员 B：前端 API 桥接层
 *
 * 正常运行时通过本地 HTTP REST 与 C++17 核心引擎（LocalBridgeServer）通信；
 * 当以 file:// 协议离线打开或 URL 带 ?mock=1 时自动切换为 Mock 演示模式，
 * 支持界面模块脱离后端独立联调与演示。
 *
 * Mock 模式说明（成员 B 独立演示增强）：
 *   - 计时器：真实墙上时钟（进入关卡/重置开始计时，到达终点冻结），不再用步数换算；
 *   - BFS/DFS：在 Mock 迷宫上真实执行 BFS（队列）与 DFS（显式栈），
 *     输出完整最终路径 + 逐帧搜索前沿，耗时用 performance.now() 实测；
 *   - 排行榜：通关成绩真实写入浏览器 localStorage，按步数、耗时排序取 Top 10；
 *   - 后端专属能力（随机生成/导入/联机）在 Mock 下返回明确失败提示，不再伪成功。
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
  const MOCK_LEVEL_NAME = "Mock 离线演示迷宫 (11x11)";
  const MOCK_LEVEL_ID = "MOCK";
  const RECORD_KEY = "maze_mock_records_v1";
  const MAX_RECORDS = 10;
  const DIRS = [
    [-1, 0], // up
    [1, 0], // down
    [0, -1], // left
    [0, 1], // right
  ];

  let mockPos = { row: 1, col: 1 };
  let mockSteps = 0;
  let mockFog = false;
  let mockFacing = { dr: 0, dc: 1 };
  let mockTeleport = 1;
  let mockPlayerName = "前端演示";
  let mockStartMs = Date.now();
  let mockFrozenSec = null;
  let mockRecorded = false;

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

  // ---------------------------------------------------------------------------
  // Mock 迷宫基础工具
  // ---------------------------------------------------------------------------
  function cellAt(r, c) {
    const row = mockGrid[r];
    return row ? row[c] : undefined;
  }

  function isPassable(r, c) {
    const ch = cellAt(r, c);
    return !!ch && ch !== "#";
  }

  function findChar(target) {
    for (let r = 0; r < mockGrid.length; r++) {
      const c = mockGrid[r].indexOf(target);
      if (c >= 0) return [r, c];
    }
    return null;
  }

  function keyOf(p) {
    return `${p[0]},${p[1]}`;
  }

  function nowMs() {
    return typeof performance !== "undefined" && performance.now
      ? performance.now()
      : Date.now();
  }

  // ---------------------------------------------------------------------------
  // 真实计时器：进入关卡 / 重置 开始计时，到达终点冻结
  // ---------------------------------------------------------------------------
  function elapsedSec() {
    if (mockFrozenSec !== null) return mockFrozenSec;
    return Number(((Date.now() - mockStartMs) / 1000).toFixed(2));
  }

  function resetRun() {
    const s = findChar("S") || [1, 1];
    mockPos = { row: s[0], col: s[1] };
    mockSteps = 0;
    mockFacing = { dr: 0, dc: 1 };
    mockTeleport = 1;
    mockStartMs = Date.now();
    mockFrozenSec = null;
    mockRecorded = false;
  }

  function isAtExit() {
    const e = findChar("E");
    return !!e && mockPos.row === e[0] && mockPos.col === e[1];
  }

  // ---------------------------------------------------------------------------
  // 真实 BFS / DFS（与 C++17 核心算法同语义：BFS 最短路径，DFS 显式栈）
  // 输出 frames: [{ c: [r,c], f: [[r,c], ...] }]，f 为该步新入队/入栈的邻居
  // ---------------------------------------------------------------------------
  function searchGrid(algo, start, goal) {
    const parent = new Map();
    const seen = new Set([keyOf(start)]);
    const startKey = keyOf(start);
    const goalKey = keyOf(goal);
    const frames = [];
    const isBfs = algo === "BFS";
    const open = [start]; // BFS: 队列（shift）；DFS: 显式栈（pop）
    let found = false;
    let visitedCount = 0;
    let guard = 0;

    while (open.length > 0 && guard++ < 20000) {
      const cur = isBfs ? open.shift() : open.pop();
      const curKey = keyOf(cur);
      visitedCount++;
      if (curKey === goalKey) {
        frames.push({ c: [cur[0], cur[1]], f: [] });
        found = true;
        break;
      }

      const fringe = [];
      // DFS 逆序压栈，保证按 上/下/左/右 的自然顺序优先深入
      const order = isBfs ? DIRS : DIRS.slice().reverse();
      for (const [dr, dc] of order) {
        const nr = cur[0] + dr;
        const nc = cur[1] + dc;
        const nk = `${nr},${nc}`;
        if (!isPassable(nr, nc) || seen.has(nk)) continue;
        if (nk === startKey) continue;
        seen.add(nk);
        parent.set(nk, curKey);
        open.push([nr, nc]);
        fringe.push([nr, nc]);
      }
      frames.push({ c: [cur[0], cur[1]], f: fringe });
    }

    return { found, frames, parent, visitedCount };
  }

  function rebuildPath(parent, start, goal) {
    const startKey = keyOf(start);
    const path = [[goal[0], goal[1]]];
    let cur = keyOf(goal);
    let guard = 0;
    while (cur !== startKey && guard++ < 20000) {
      const p = parent.get(cur);
      if (!p) return [];
      path.push(p.split(",").map(Number));
      cur = p;
    }
    return path.reverse();
  }

  // ---------------------------------------------------------------------------
  // 排行榜：真实成绩写入 localStorage，按步数 + 耗时排序取 Top 10
  // ---------------------------------------------------------------------------
  function storageGet(key) {
    try {
      return globalThis.localStorage ? globalThis.localStorage.getItem(key) : null;
    } catch (_) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      if (globalThis.localStorage) globalThis.localStorage.setItem(key, value);
    } catch (_) {
      // 隐私模式 / 配额溢出时静默降级
    }
  }

  function readRecords() {
    try {
      const raw = storageGet(RECORD_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  function buildRanking(levelId = "") {
    const list = readRecords()
      .filter((r) => r && Number.isFinite(Number(r.steps)) && Number.isFinite(Number(r.elapsedSec)))
      .filter((r) => !levelId || !r.levelId || r.levelId === levelId)
      .sort((a, b) => Number(a.steps) - Number(b.steps) || Number(a.elapsedSec) - Number(b.elapsedSec))
      .slice(0, MAX_RECORDS)
      .map((r, i) => ({ ...r, rank: i + 1 }));
    return list;
  }

  function recordRun() {
    if (mockRecorded) return buildRanking(MOCK_LEVEL_ID);
    mockRecorded = true;
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const entry = {
      playerName: mockPlayerName || "前端演示",
      levelId: MOCK_LEVEL_ID,
      levelName: MOCK_LEVEL_NAME,
      seed: "MOCK",
      steps: mockSteps,
      elapsedSec: elapsedSec(),
      timestamp: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
        d.getHours()
      )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
    };
    const all = readRecords();
    all.push(entry);
    // 只保留全局最优 30 条，避免 localStorage 无限增长
    const kept = all
      .sort((a, b) => Number(a.steps) - Number(b.steps) || Number(a.elapsedSec) - Number(b.elapsedSec))
      .slice(0, 30);
    storageSet(RECORD_KEY, JSON.stringify(kept));
    return buildRanking(MOCK_LEVEL_ID);
  }

  // ---------------------------------------------------------------------------
  // Mock 状态快照
  // ---------------------------------------------------------------------------
  function makeMockState(lastEvent = "Mock 独立前端演示模式") {
    const finished = isAtExit();
    if (finished) {
      if (mockFrozenSec === null) mockFrozenSec = elapsedSec();
      recordRun();
    }
    return {
      mode: "single",
      levelId: MOCK_LEVEL_ID,
      levelName: MOCK_LEVEL_NAME,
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
        name: mockPlayerName,
        row: mockPos.row,
        col: mockPos.col,
        facingDr: mockFacing.dr,
        facingDc: mockFacing.dc,
        steps: mockSteps,
        elapsedSec: elapsedSec(),
        teleportCharges: mockTeleport,
        finished,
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

  const mockUnsupported = (what) => ({
    ok: false,
    mockUnsupported: true,
    message: `${what}需要 C++17 核心引擎，Mock 离线演示模式不支持；请启动 maze_client.exe 后使用完整功能。`,
    state: makeMockState("Mock 模式不支持该操作"),
  });

  function handleMock(path, params) {
    if (path === "/api/state") return makeMockState();

    if (path === "/api/move") {
      const d = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }[params.dir] || [0, 0];
      const nr = mockPos.row + d[0];
      const nc = mockPos.col + d[1];
      if (!isPassable(nr, nc)) {
        return { ok: false, message: "撞墙了", state: makeMockState("撞墙了：该方向是墙体") };
      }
      mockPos = { row: nr, col: nc };
      if (d[0] !== 0 || d[1] !== 0) {
        mockFacing = { dr: d[0], dc: d[1] };
        mockSteps++;
      }
      const ch = cellAt(nr, nc);
      let msg = "移动成功";
      if (ch === "I") {
        mockTeleport += 1;
        msg = "拾取瞬移符 ✦，按 SPACE 沿朝向跨 2 格";
      } else if (ch === "E") {
        msg = "到达终点，成绩已写入 Top10 排行榜";
      } else if (ch === "T") {
        msg = "踩到陷阱 ▲，原地停顿（演示模式仅提示）";
      }
      return { ok: true, message: msg, state: makeMockState(msg) };
    }

    if (path === "/api/teleport") {
      if (isAtExit()) return { ok: false, message: "已到达终点，无法瞬移", state: makeMockState() };
      if (mockTeleport <= 0) {
        return { ok: false, message: "没有可用瞬移符", state: makeMockState("没有可用瞬移符 ✦") };
      }
      const r1 = mockPos.row + mockFacing.dr;
      const c1 = mockPos.col + mockFacing.dc;
      const r2 = r1 + mockFacing.dr;
      const c2 = c1 + mockFacing.dc;
      if (!isPassable(r1, c1) || !isPassable(r2, c2)) {
        return { ok: false, message: "前方 2 格被墙体阻挡，瞬移失败", state: makeMockState("瞬移失败：前方受阻") };
      }
      mockPos = { row: r2, col: c2 };
      mockTeleport -= 1;
      const msg = `瞬移成功，剩余符 ✦ ${mockTeleport}`;
      return { ok: true, message: msg, state: makeMockState(msg) };
    }

    if (path === "/api/restart") {
      resetRun();
      return { ok: true, message: "已重置", state: makeMockState("已重置：计时与步数归零") };
    }

    if (path === "/api/level/load") {
      resetRun();
      return { ok: true, message: "关卡已加载", state: makeMockState("关卡已加载（Mock 示例关卡）") };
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

    if (path === "/api/records") return { ok: true, records: buildRanking(params.levelId || "") };

    if (path === "/api/player/name") {
      const name = (params.name || "").trim();
      if (!name) return { ok: false, message: "昵称不能为空", state: makeMockState() };
      mockPlayerName = name.slice(0, 16);
      return { ok: true, message: "昵称已保存", state: makeMockState(`昵称已更新：${mockPlayerName}`) };
    }

    if (path === "/api/fog") {
      mockFog = params.enabled === "1" || params.enabled === "true";
      return {
        ok: true,
        message: mockFog ? "迷雾已开启" : "迷雾已关闭",
        state: makeMockState(mockFog ? "已开启视野迷雾模式" : "已关闭视野迷雾模式"),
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
      const algo = String(params.algo || "BFS").toUpperCase() === "DFS" ? "DFS" : "BFS";
      const start = findChar("S");
      const goal = findChar("E");
      if (!start || !goal) {
        return { ok: false, message: "Mock 迷宫缺少起点或终点", state: makeMockState() };
      }
      const t0 = nowMs();
      const { found, frames, parent, visitedCount } = searchGrid(algo, start, goal);
      const elapsedMs = Number((nowMs() - t0).toFixed(3));
      const path = found ? rebuildPath(parent, start, goal) : [];
      return {
        ok: true,
        found,
        algorithm: algo,
        visitedCount,
        pathSteps: path.length > 0 ? path.length - 1 : 0,
        elapsedMs,
        path,
        steps: frames,
        start,
        goal,
      };
    }

    if (path === "/api/export_map") {
      return {
        ok: true,
        filename: "maze_mock.txt",
        content: mockGrid.join("\n") + "\n",
      };
    }

    if (path === "/api/import_map") return mockUnsupported("文本地图导入");
    if (path === "/api/generate") return mockUnsupported("随机迷宫生成");
    if (path === "/api/save_map") return mockUnsupported("地图保存");
    if (path === "/api/online/connect") return mockUnsupported("联机对战");
    if (path === "/api/online/reconnect") return mockUnsupported("联机重连");
    if (path === "/api/online/disconnect") return mockUnsupported("联机退出");

    return { ok: false, message: "Mock 模式未实现该接口", state: makeMockState() };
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
    // 供主控框架在 Mock 模式下做 100ms 真实计时刷新
    peekElapsedSec: () => elapsedSec(),
    resetMockRun: () => resetRun(),
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ApiBridge;
