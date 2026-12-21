/**
 * 成员 B：界面渲染自检（Headless Chrome + CDP，无需人工点击）
 *
 * 用途：在无 C++ 后端的情况下，真实打开 index.html（file:// → Mock 模式），
 *      模拟按键与按钮点击，逐帧截图并收集控制台异常，用于验收 GUI 渲染与交互。
 *
 * 运行：node modules/member_b_frontend/tests/render_check.mjs
 * 产物：modules/member_b_frontend/tests/screens/*.png
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
const PAGE_URL =
  "file:///" +
  path
    .resolve(import.meta.dirname, "..", "index.html")
    .replace(/\\/g, "/");
const SCREENS = path.join(import.meta.dirname, "screens");
const PORT = 9333;

if (!CHROME) {
  console.error("未找到 Chrome / Edge，跳过渲染自检");
  process.exit(0);
}
fs.mkdirSync(SCREENS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJsonList() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page");
      if (page && page.webSocketDebuggerUrl) return page;
    } catch (_) {
      /* 浏览器尚未就绪 */
    }
    await sleep(250);
  }
  throw new Error("无法连接 DevTools 端口");
}

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "maze-chrome-"));
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    "--window-size=1600,1000",
    "--hide-scrollbars",
    "--allow-file-access-from-files",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "about:blank",
  ],
  { stdio: "ignore" }
);

const page = await waitJsonList();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});

let seq = 0;
const pending = new Map();
const pageErrors = [];
const consoleErrors = [];

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    return;
  }
  if (msg.method === "Runtime.exceptionThrown") {
    const d = msg.params.exceptionDetails;
    pageErrors.push(d.exception?.description || d.text);
  }
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
    consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
  }
};

function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression, awaitPromise = true) {
  const r = await send("Runtime.evaluate", {
    expression,
    awaitPromise,
    returnByValue: true,
    allowUnsafeEvalBlockedByCSP: true,
  });
  if (r.exceptionDetails) {
    throw new Error(
      "页面脚本异常: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    );
  }
  return r.result?.value;
}

async function shot(name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  const file = path.join(SCREENS, name);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`  截图 -> ${path.basename(file)}`);
}

const results = [];
function check(name, cond, detail = "") {
  results.push({ name, ok: !!cond, detail });
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}${detail ? " -> " + detail : ""}`);
}

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: PAGE_URL });
  await sleep(1500);

  console.log("\n== 起始页 ==");
  const startInfo = await evaluate(`(() => ({
    bridge: document.getElementById('lblBridgeMode').textContent,
    items: document.querySelectorAll('.start-item').length,
    active: document.querySelector('.start-item.active')?.getAttribute('data-action'),
    logoChars: document.getElementById('asciiLogo').textContent.length,
  }))()`);
  check("桥接模式显示 MOCK", startInfo.bridge === "MOCK", startInfo.bridge);
  check("起始页 5 个菜单项", startInfo.items === 5, String(startInfo.items));
  check("默认高亮第 1 项（关卡选择）", startInfo.active === "levels", startInfo.active);
  check("ASCII 标题已生成", startInfo.logoChars > 100, `${startInfo.logoChars} 字符`);
  await shot("01-start.png");

  console.log("\n== 进入迷宫（按 5 快捷开始） ==");
  await evaluate(
    `window.dispatchEvent(new KeyboardEvent('keydown', {code:'Digit5', key:'5', bubbles:true})); 'ok'`
  );
  await sleep(1800);
  const mazeInfo = await evaluate(`(() => {
    const c = document.getElementById('mazeCanvas');
    return {
      view: document.getElementById('viewGame').className,
      w: c.width, h: c.height,
      dataLen: c.toDataURL().length,
      level: document.getElementById('lblLevelTitle').textContent,
      time: document.getElementById('stTime').textContent,
      steps: document.getElementById('stSteps').textContent,
    };
  })()`);
  check("已切换到迷宫视图", !mazeInfo.view.split(/\s+/).includes("hidden"), mazeInfo.view);
  check("画布尺寸 308x308 (11 格)", mazeInfo.w === 308 && mazeInfo.h === 308, `${mazeInfo.w}x${mazeInfo.h}`);
  check("画布已真实绘制（非空白）", mazeInfo.dataLen > 4000, `dataURL=${mazeInfo.dataLen}`);
  check("关卡名加载", /演示迷宫|Mock/.test(mazeInfo.level), mazeInfo.level);
  await shot("02-maze.png");

  const tA = await evaluate(`document.getElementById('stTime').textContent`);
  await sleep(700);
  const tB = await evaluate(`document.getElementById('stTime').textContent`);
  check("计时器在无移动时自动走字", parseFloat(tB) > parseFloat(tA), `${tA} -> ${tB}`);

  console.log("\n== BFS 自动寻路回放 ==");
  await evaluate(`document.getElementById('btnBFS').click(); 'ok'`);
  await sleep(2600);
  const bfsInfo = await evaluate(`(() => ({
    banner: document.getElementById('eventBanner').textContent,
    cmpSteps: document.getElementById('cmpBfsSteps').textContent,
    cmpVisited: document.getElementById('cmpBfsVisited').textContent,
    cmpMs: document.getElementById('cmpBfsMs').textContent,
    toggle: document.getElementById('btnReplayToggle').textContent,
    time: document.getElementById('stTime').textContent,
  }))()`);
  check("BFS 结果横幅包含访问数与步数", /BFS/.test(bfsInfo.banner) && /路径/.test(bfsInfo.banner), bfsInfo.banner);
  // 独立在页面内再跑一遍 BFS，作为「最短路径」的第三方参照（不复用被检代码）
  const optimal = await evaluate(`(async () => {
    const st = await ApiBridge.getState();
    const g = st.grid;
    const q = [[1, 1, 0]];
    const seen = new Set(['1,1']);
    while (q.length) {
      const [r, c, d] = q.shift();
      if (g[r][c] === 'E') return d;
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = r + dr, nc = c + dc;
        if (g[nr] && g[nr][nc] !== '#' && !seen.has(nr + ',' + nc)) {
          seen.add(nr + ',' + nc);
          q.push([nr, nc, d + 1]);
        }
      }
    }
    return -1;
  })()`);
  check("对比表 BFS 步数等于独立最短路", bfsInfo.cmpSteps === String(optimal), `${bfsInfo.cmpSteps} vs ${optimal}`);
  check("对比表 BFS 访问数为真实值", Number(bfsInfo.cmpVisited) > 10, bfsInfo.cmpVisited);
  check("对比表 BFS 耗时已实测", Number(bfsInfo.cmpMs) >= 0 && bfsInfo.cmpMs !== "-", bfsInfo.cmpMs);
  await shot("03-bfs-replay.png");

  console.log("\n== DFS 自动寻路回放 ==");
  await evaluate(`document.getElementById('btnReplayStop').click(); document.getElementById('btnDFS').click(); 'ok'`);
  await sleep(3200);
  const dfsInfo = await evaluate(`(() => ({
    cmpSteps: document.getElementById('cmpDfsSteps').textContent,
    cmpVisited: document.getElementById('cmpDfsVisited').textContent,
    banner: document.getElementById('eventBanner').textContent,
  }))()`);
  check("DFS 对比表步数已填充", dfsInfo.cmpSteps !== "-" && dfsInfo.cmpSteps !== "无解", dfsInfo.cmpSteps);
  check("DFS 访问数与 BFS 不同（搜索顺序不同）", dfsInfo.cmpVisited !== bfsInfo.cmpVisited, `${dfsInfo.cmpVisited} vs ${bfsInfo.cmpVisited}`);
  await shot("04-dfs-replay.png");

  console.log("\n== 走完全程：计时冻结 + 通关弹窗 ==");
  const walk = await evaluate(`(async () => {
    document.getElementById('btnReplayStop').click();
    document.getElementById('btnRestart').click();
    await new Promise(r => setTimeout(r, 250));
    const pf = await ApiBridge.pathfind('BFS');
    const path = pf.path;
    for (let i = 1; i < path.length; i++) {
      const dr = path[i][0] - path[i-1][0];
      const dc = path[i][1] - path[i-1][1];
      const code = dr === -1 ? 'ArrowUp' : dr === 1 ? 'ArrowDown' : dc === -1 ? 'ArrowLeft' : 'ArrowRight';
      window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
      await new Promise(r => setTimeout(r, 70));
    }
    await new Promise(r => setTimeout(r, 300));
    return {
      steps: document.getElementById('stSteps').textContent,
      time: document.getElementById('stTime').textContent,
      dialogOpen: !document.getElementById('modalResult').classList.contains('hidden'),
      dialogTitle: document.getElementById('resTitle').textContent,
      body: document.getElementById('resBody').innerText.replace(/\\s+/g, ' ').slice(0, 220),
    };
  })()`);
  check("键盘走位累计步数等于最短路", walk.steps === String(optimal), `${walk.steps} vs ${optimal}`);
  check("到达终点弹出通关窗口", walk.dialogOpen === true, walk.dialogTitle);
  check("结果窗口含步数与用时", /总步数/.test(walk.body) && /总用时/.test(walk.body), walk.body);
  await shot("05-finish-dialog.png");

  const frozenA = await evaluate(`document.getElementById('stTime').textContent`);
  await sleep(600);
  const frozenB = await evaluate(`document.getElementById('stTime').textContent`);
  check("通关后计时冻结", frozenA === frozenB, `${frozenA} -> ${frozenB}`);

  console.log("\n== 排行榜（Top10） ==");
  await evaluate(`document.getElementById('modalResult').classList.add('hidden'); document.getElementById('btnGameRank').click(); 'ok'`);
  await sleep(700);
  const rankInfo = await evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll('#rankTbody tr'));
    return {
      rowCount: rows.length,
      first: rows[0] ? rows[0].innerText.replace(/\\s+/g, ' ') : '',
      modalOpen: !document.getElementById('modalRank').classList.contains('hidden'),
    };
  })()`);
  check("排行榜有真实成绩", rankInfo.rowCount >= 1, `${rankInfo.rowCount} 行`);
  check("首行含 #1 / 步数 / 用时", /#1/.test(rankInfo.first) && rankInfo.first.includes(String(optimal)), rankInfo.first);
  await shot("06-rank-top10.png");

  console.log("\n== 图例 / 帮助 / 返回菜单 ==");
  await evaluate(`document.getElementById('modalRank').classList.add('hidden'); document.getElementById('btnOpenHelp').click(); 'ok'`);
  await sleep(500);
  await shot("07-help.png");
  await evaluate(`document.getElementById('modalResult').classList.add('hidden'); window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape'})); 'ok'`);
  await sleep(1200);
  const backInfo = await evaluate(`(() => ({
    startVisible: !document.getElementById('viewStart').classList.contains('hidden'),
    banner: document.getElementById('eventBanner').textContent,
  }))()`);
  check("Esc 返回起始页", backInfo.startVisible === true);
  await shot("08-back-to-start.png");

  check("无未捕获 JS 异常", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
  check("无 console.error", consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | "));
} catch (e) {
  console.error("\n渲染自检中断：", e.message);
  results.push({ name: "渲染流程完成", ok: false, detail: e.message });
} finally {
  try {
    ws.close();
  } catch (_) {}
  chrome.kill();
  await sleep(300);
  try {
    fs.rmSync(profileDir, { recursive: true, force: true });
  } catch (_) {}
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== 渲染自检：${results.length - failed.length} 通过，${failed.length} 失败 ===`);
  failed.forEach((f) => console.log(`  - ${f.name}${f.detail ? " -> " + f.detail : ""}`));
  if (failed.length) process.exitCode = 1;
}
