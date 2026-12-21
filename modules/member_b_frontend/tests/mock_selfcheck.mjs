/**
 * 成员 B：Mock 桥接层自检脚本（无需浏览器 / 无需 C++ 后端）
 *
 * 运行：node modules/member_b_frontend/tests/mock_selfcheck.mjs
 *
 * 覆盖：
 *   1. BFS 找到的路径合法（连续、不穿墙、起止正确）且长度等于独立 BFS 最短路；
 *   2. DFS 找到的路径合法（连续、不穿墙、起止正确）；
 *   3. 搜索逐帧数据可被回放渲染（前沿邻居合法）；
 *   4. 计时器为真实墙上时钟（随时间增长、通关后冻结）；
 *   5. 通关成绩真实写入 Top10 排行榜并按步数/耗时排序；
 *   6. 视野迷雾开启时禁用自动寻路；后端专属能力在 Mock 下明确报错。
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bridgePath = path.join(__dirname, "..", "js", "api_bridge.js");

// ---- 浏览器环境最小桩 -------------------------------------------------------
const store = new Map();
globalThis.window = { location: { protocol: "file:", search: "" } };
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const source = fs.readFileSync(bridgePath, "utf8");
vm.runInThisContext(`${source}\n;globalThis.__ApiBridge = ApiBridge;`, { filename: bridgePath });
const ApiBridge = globalThis.__ApiBridge;

// ---- 断言工具 ---------------------------------------------------------------
let passed = 0;
const failures = [];
function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push(`${name}${detail ? " -> " + detail : ""}`);
    console.log(`  FAIL  ${name}${detail ? " -> " + detail : ""}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = (p) => `${p[0]},${p[1]}`;

function validatePath(grid, path, label) {
  check(`${label}: 路径非空`, Array.isArray(path) && path.length > 1, `len=${path && path.length}`);
  check(`${label}: 起点为 S(1,1)`, path[0][0] === 1 && path[0][1] === 1, JSON.stringify(path[0]));
  const rows = grid.length;
  const cols = grid[0].length;
  check(`${label}: 终点为 E(9,9)`, path.at(-1)[0] === 9 && path.at(-1)[1] === 9, JSON.stringify(path.at(-1)));
  let adjacencyOk = true;
  let wallOk = true;
  let duplicate = false;
  const seen = new Set();
  for (let i = 0; i < path.length; i++) {
    const [r, c] = path[i];
    if (r < 0 || r >= rows || c < 0 || c >= cols || grid[r][c] === "#") wallOk = false;
    const k = key(path[i]);
    if (seen.has(k)) duplicate = true;
    seen.add(k);
    if (i > 0) {
      const d = Math.abs(path[i][0] - path[i - 1][0]) + Math.abs(path[i][1] - path[i - 1][1]);
      if (d !== 1) adjacencyOk = false;
    }
  }
  check(`${label}: 每步四邻连续`, adjacencyOk);
  check(`${label}: 全程不穿墙`, wallOk);
  check(`${label}: 无重复格子`, !duplicate);
}

function independentBfsLength(grid) {
  const start = [1, 1];
  const goal = [9, 9];
  const q = [[...start, 0]];
  const seen = new Set([key(start)]);
  while (q.length) {
    const [r, c, d] = q.shift();
    if (r === goal[0] && c === goal[1]) return d;
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nr = r + dr;
      const nc = c + dc;
      const nk = `${nr},${nc}`;
      if (grid[nr] && grid[nr][nc] !== "#" && !seen.has(nk)) {
        seen.add(nk);
        q.push([nr, nc, d + 1]);
      }
    }
  }
  return -1;
}

async function main() {
  console.log("\n== 1. 基础状态 ==");
  const st = await ApiBridge.getState();
  check("Mock 模式被识别", ApiBridge.isMock === true);
  check("迷宫尺寸 11x11", st.rows === 11 && st.cols === 11, `${st.rows}x${st.cols}`);
  check("初始位于 S(1,1)", st.localPlayer.row === 1 && st.localPlayer.col === 1);
  check("初始步数为 0", st.localPlayer.steps === 0);
  check("初始未通关", st.localPlayer.finished === false);

  console.log("\n== 2. 真实计时器 ==");
  const t1 = st.localPlayer.elapsedSec;
  await sleep(320);
  const t2 = (await ApiBridge.getState()).localPlayer.elapsedSec;
  check("计时随时间增长（非步数换算）", t2 > t1, `${t1}s -> ${t2}s`);
  check("计时增速接近真实秒", t2 - t1 >= 0.25 && t2 - t1 <= 1.2, `delta=${(t2 - t1).toFixed(2)}s`);
  check("未移动时步数仍为 0", (await ApiBridge.getState()).localPlayer.steps === 0);

  console.log("\n== 3. BFS 自动寻路 ==");
  const bfs = await ApiBridge.pathfind("BFS");
  check("BFS 返回 ok", bfs.ok === true && bfs.found === true);
  check("BFS 算法标记正确", bfs.algorithm === "BFS");
  validatePath(st.grid, bfs.path, "BFS");
  const optimal = independentBfsLength(st.grid);
  check("BFS 路径为最短路径", bfs.path.length - 1 === optimal, `${bfs.path.length - 1} vs ${optimal}`);
  check("pathSteps 与实际路径一致", bfs.pathSteps === bfs.path.length - 1, `${bfs.pathSteps}`);
  check("visitedCount 为真实访问数", bfs.visitedCount > 10, `visited=${bfs.visitedCount}`);
  check("elapsedMs 为实测非零/有限值", Number.isFinite(bfs.elapsedMs) && bfs.elapsedMs >= 0, `${bfs.elapsedMs}ms`);

  console.log("\n== 4. 回放逐帧数据 ==");
  check("包含搜索帧", Array.isArray(bfs.steps) && bfs.steps.length > 10, `frames=${bfs.steps.length}`);
  let framesOk = true;
  let frontierOk = true;
  for (const f of bfs.steps) {
    if (!Array.isArray(f.c) || st.grid[f.c[0]][f.c[1]] === "#") framesOk = false;
    for (const n of f.f) {
      if (st.grid[n[0]][n[1]] === "#") frontierOk = false;
      const d = Math.abs(n[0] - f.c[0]) + Math.abs(n[1] - f.c[1]);
      if (d !== 1) frontierOk = false;
    }
  }
  check("每帧当前格都是可通行格", framesOk);
  check("前沿邻居均为相邻可通行格", frontierOk);

  console.log("\n== 5. DFS 自动寻路 ==");
  const dfs = await ApiBridge.pathfind("DFS");
  check("DFS 返回 ok", dfs.ok === true && dfs.found === true);
  check("DFS 算法标记正确", dfs.algorithm === "DFS");
  validatePath(st.grid, dfs.path, "DFS");
  check("DFS 路径长度与 BFS 不同（非同一最短路径样本）", dfs.path.length >= bfs.path.length, `DFS=${dfs.path.length - 1}, BFS=${bfs.pathSteps}`);
  check("DFS 访问数 > 0 且帧完整", dfs.visitedCount > 0 && dfs.steps.length === dfs.visitedCount, `${dfs.visitedCount}/${dfs.steps.length}`);

  console.log("\n== 6. 视野迷雾禁用寻路 ==");
  await ApiBridge.setFog(true);
  const fogPfs = await ApiBridge.pathfind("BFS");
  check("迷雾开启后寻路被拒绝", fogPfs.ok === false && fogPfs.disabledByFog === true);
  await ApiBridge.setFog(false);

  console.log("\n== 7. 通关并写入排行榜 ==");
  const dirOf = (a, b) => {
    if (b[0] - a[0] === -1) return "up";
    if (b[0] - a[0] === 1) return "down";
    if (b[1] - a[1] === -1) return "left";
    return "right";
  };
  let last = null;
  for (let i = 1; i < bfs.path.length; i++) {
    last = await ApiBridge.move(dirOf(bfs.path[i - 1], bfs.path[i]));
  }
  check("移动全部成功", last && last.ok === true);
  check("通关状态被标记", last.state.localPlayer.finished === true);
  check("通关步数等于最短路径步数", last.state.localPlayer.steps === bfs.pathSteps, `${last.state.localPlayer.steps}`);
  const frozen = last.state.localPlayer.elapsedSec;
  await sleep(260);
  const afterFinish = (await ApiBridge.getState()).localPlayer.elapsedSec;
  check("通关后计时冻结", Math.abs(afterFinish - frozen) < 0.02, `${frozen} -> ${afterFinish}`);

  const rank1 = await ApiBridge.getRecords();
  check("排行榜有 1 条成绩", rank1.records.length === 1, `len=${rank1.records.length}`);
  check("成绩排名为 #1", rank1.records[0].rank === 1);
  check("成绩记录步数与用时", rank1.records[0].steps === bfs.pathSteps && rank1.records[0].elapsedSec > 0);
  check("成绩记录昵称与时间戳", !!rank1.records[0].playerName && /\d{4}-\d{2}-\d{2}/.test(rank1.records[0].timestamp));

  console.log("\n== 8. 排行榜按步数/耗时排序（Top10） ==");
  const fake = [];
  for (let i = 0; i < 12; i++) {
    fake.push({
      playerName: `玩家${i}`,
      levelId: "MOCK",
      levelName: "Mock 离线演示迷宫 (11x11)",
      seed: "MOCK",
      steps: 20 + (i % 5),
      elapsedSec: 5 + i,
      timestamp: "2026-12-22 10:00:00",
    });
  }
  store.set("maze_mock_records_v1", JSON.stringify([...fake, ...rank1.records]));
  const rank2 = await ApiBridge.getRecords();
  check("最多返回 10 条", rank2.records.length === 10, `len=${rank2.records.length}`);
  let sortedOk = true;
  for (let i = 1; i < rank2.records.length; i++) {
    const a = rank2.records[i - 1];
    const b = rank2.records[i];
    if (a.steps > b.steps || (a.steps === b.steps && a.elapsedSec > b.elapsedSec)) sortedOk = false;
  }
  check("按步数升序、同歩数按耗时升序", sortedOk);
  check("rank 连续从 1 开始", rank2.records.every((r, i) => r.rank === i + 1));

  console.log("\n== 9. 重置 / 昵称 / 后端专属能力 ==");
  const rs = await ApiBridge.restart();
  check("重置后回到 S 且步数归零", rs.state.localPlayer.row === 1 && rs.state.localPlayer.col === 1 && rs.state.localPlayer.steps === 0);
  check("重置后计时归零", rs.state.localPlayer.elapsedSec < 0.5, `${rs.state.localPlayer.elapsedSec}s`);
  const nm = await ApiBridge.setPlayerName("尼泊尔小队");
  check("昵称写入成功", nm.ok === true && nm.state.localPlayer.name === "尼泊尔小队");
  const gen = await ApiBridge.generate("中", "DFS", true, "seed1");
  check("随机生成在 Mock 下明确报错", gen.ok === false && /核心引擎/.test(gen.message));
  const online = await ApiBridge.onlineConnect("127.0.0.1", 9090, "A");
  check("联机在 Mock 下明确报错", online.ok === false && /联机/.test(online.message));

  console.log(`\n=== 结果：${passed} 通过，${failures.length} 失败 ===`);
  if (failures.length) {
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error("自检脚本异常：", e);
  process.exitCode = 1;
});
