/**
 * 成员 B：纯 2D 终端动效引擎（FXEngine）
 *
 * 1. renderDiscreteAsciiLogo : 起始页块字符主标题，逐字符赋单一纯色排列出离散渐变（零 CSS 平滑渐变）
 * 2. PRESET_PATHS            : 全部粒子（按钮、BFS 前沿浪花、DFS 绿变褐碎屑）均采用预设静态帧路径查表，零实时物理计算
 * 3. TransitionFX            : 双向雷达扫描覆写转场（菜单→迷宫从右往左、迷宫→菜单从左往右），旧画面不变黑，随新画面完全遮盖后再隐藏
 * 4. AmbientBgFX             : 起始页低对比度暗纹迷宫，自动循环柔和演示 BFS / DFS
 */
const FXEngine = (() => {
  const HEAVY_BOX = {
    0: "■",
    1: "╹",
    2: "╻",
    3: "┃",
    4: "╸",
    5: "┛",
    6: "┓",
    7: "┫",
    8: "╺",
    9: "┗",
    10: "┏",
    11: "┣",
    12: "━",
    13: "┻",
    14: "┳",
    15: "╋",
  };

  function dirBit(fromR, fromC, toR, toC) {
    if (toR < fromR) return 1; // UP
    if (toR > fromR) return 2; // DOWN
    if (toC < fromC) return 4; // LEFT
    if (toC > fromC) return 8; // RIGHT
    return 0;
  }

  // ===========================================================================
  // 1. 起始页块字符主标题：每个块状字符均为纯色，按列排列形成离散渐变
  // ===========================================================================
  const LOGO_LINES = [
    "███╗   ███╗ █████╗ ███████╗███████╗    ██╗ ██╗    ██████╗  █████╗ ████████╗████████╗██╗     ███████╗",
    "████╗ ████║██╔══██╗╚══███╔╝██╔════╝   ██╔╝██╔╝    ██╔══██╗██╔══██╗╚══██╔══╝╚══██╔══╝██║     ██╔════╝",
    "██╔████╔██║███████║  ███╔╝ █████╗    ██╔╝██╔╝     ██████╔╝███████║   ██║      ██║   ██║     █████╗  ",
    "██║╚██╔╝██║██╔══██║ ███╔╝  ██╔══╝   ██╔╝██╔╝      ██╔══██╗██╔══██║   ██║      ██║   ██║     ██╔══╝  ",
    "██║ ╚═╝ ██║██║  ██║███████╗███████╗██╔╝██╔╝       ██████╔╝██║  ██║   ██║      ██║   ███████╗███████╗",
    "╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚══════╝╚═╝ ╚═╝        ╚═════╝ ╚═╝  ╚═╝   ╚═╝      ╚═╝   ╚══════╝╚══════╝",
  ];

  // 终端离散纯色阶（从左至右每一块区使用单一纯色，理论 100% 原版 TrueColor 终端可显示）
  const LOGO_PALETTE = [
    "#38bdf8",
    "#22d3ee",
    "#2dd4bf",
    "#34d399",
    "#86efac",
    "#a78bfa",
    "#818cf8",
    "#38bdf8",
  ];

  function renderDiscreteAsciiLogo(el) {
    if (!el) return;
    const maxLen = Math.max(...LOGO_LINES.map((l) => l.length));
    const frag = document.createDocumentFragment();
    LOGO_LINES.forEach((line, rowIdx) => {
      for (let col = 0; col < line.length; col++) {
        const ch = line[col];
        if (ch === " ") {
          frag.appendChild(document.createTextNode(" "));
        } else {
          const span = document.createElement("span");
          const band = Math.min(
            LOGO_PALETTE.length - 1,
            Math.floor((col / maxLen) * LOGO_PALETTE.length)
          );
          span.style.color = LOGO_PALETTE[band];
          span.textContent = ch;
          frag.appendChild(span);
        }
      }
      if (rowIdx < LOGO_LINES.length - 1) {
        frag.appendChild(document.createTextNode("\n"));
      }
    });
    el.innerHTML = "";
    el.appendChild(frag);
  }

  // ===========================================================================
  // 2. 预设粒子静态路径表（零实时物理计算，纯查表帧动画）
  //    每条轨迹为若干帧 [dx, dy, pixelSize, alpha]
  // ===========================================================================
  const PRESET_PATHS = {
    // 低频按钮爆开预设（8 条对称离散像素路径，每条 8 帧）
    buttonBurst: [
      [[0,-4,3,1],[0,-10,3,0.9],[0,-17,3,0.75],[0,-23,2,0.55],[0,-28,2,0.35],[0,-31,2,0.15]],
      [[4,-3,3,1],[11,-8,3,0.9],[18,-13,3,0.75],[24,-16,2,0.55],[29,-18,2,0.35],[32,-19,2,0.15]],
      [[5,0,3,1],[13,0,3,0.9],[21,1,3,0.75],[28,2,2,0.55],[33,3,2,0.35],[36,4,2,0.15]],
      [[4,3,3,1],[11,8,3,0.9],[18,13,3,0.75],[23,17,2,0.55],[27,20,2,0.35],[30,22,2,0.15]],
      [[0,4,3,1],[0,10,3,0.9],[0,16,3,0.75],[0,21,2,0.55],[0,25,2,0.35],[0,28,2,0.15]],
      [[-4,3,3,1],[-11,8,3,0.9],[-18,13,3,0.75],[-23,17,2,0.55],[-27,20,2,0.35],[-30,22,2,0.15]],
      [[-5,0,3,1],[-13,0,3,0.9],[-21,1,3,0.75],[-28,2,2,0.55],[-33,3,2,0.35],[-36,4,2,0.15]],
      [[-4,-3,3,1],[-11,-8,3,0.9],[-18,-13,3,0.75],[-24,-16,2,0.55],[-29,-18,2,0.35],[-32,-19,2,0.15]],
    ],
    // BFS 前沿浪花爆开预设（4 条轻快上扬/侧溅像素路径，每条 6 帧）
    bfsSpray: [
      [[-2,-3,3,1],[-5,-7,3,0.85],[-8,-9,2,0.65],[-10,-9,2,0.45],[-11,-7,2,0.25],[-12,-5,2,0.1]],
      [[2,-3,3,1],[5,-7,3,0.85],[8,-9,2,0.65],[10,-9,2,0.45],[11,-7,2,0.25],[12,-5,2,0.1]],
      [[-4,1,3,1],[-8,-1,2,0.8],[-11,-1,2,0.55],[-13,1,2,0.35],[-14,3,2,0.15],[-15,4,2,0.05]],
      [[4,1,3,1],[8,-1,2,0.8],[11,-1,2,0.55],[13,1,2,0.35],[14,3,2,0.15],[15,4,2,0.05]],
    ],
    // DFS 绿变褐碎屑预设（4 条缓慢飘落像素路径，每条 6 帧）
    dfsShed: [
      [[-3,-1,3,0.95],[-5,2,3,0.8],[-6,5,2,0.6],[-7,9,2,0.4],[-7,12,2,0.2],[-8,14,2,0.08]],
      [[3,-1,3,0.95],[5,2,3,0.8],[6,5,2,0.6],[7,9,2,0.4],[7,12,2,0.2],[8,14,2,0.08]],
      [[-1,2,2,0.9],[-2,6,2,0.7],[-2,10,2,0.45],[-3,13,2,0.25],[-3,15,2,0.1],[-3,16,2,0.05]],
      [[2,1,2,0.9],[3,5,2,0.7],[4,9,2,0.45],[4,12,2,0.25],[5,14,2,0.1],[5,16,2,0.05]],
    ],
  };

  // ===========================================================================
  // 3. ParticleFX：全局低频关键按钮预设像素粒子（查表帧动画）
  // ===========================================================================
  const ParticleFX = (() => {
    const canvas = document.getElementById("fxParticleCanvas");
    const ctx = canvas ? canvas.getContext("2d") : null;
    let bursts = []; // { x, y, color, frame, tick }
    let rafId = null;

    function resize() {
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    window.addEventListener("resize", resize);
    resize();

    function burstAt(x, y, color = "#38bdf8") {
      if (!ctx) return;
      bursts.push({ x, y, color, frame: 0, subTick: 0 });
      if (!rafId) loop();
    }

    function burstElement(el, color = "#38bdf8") {
      if (!el || !el.getBoundingClientRect) return;
      const r = el.getBoundingClientRect();
      burstAt(r.left + r.width / 2, r.top + r.height / 2, color);
    }

    function loop() {
      if (!ctx || !canvas) return;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i];
        const tracks = PRESET_PATHS.buttonBurst;
        const maxFrames = tracks[0].length;
        if (b.frame >= maxFrames) {
          bursts.splice(i, 1);
          continue;
        }
        ctx.fillStyle = b.color;
        for (let k = 0; k < tracks.length; k++) {
          const [dx, dy, sz, alpha] = tracks[k][b.frame];
          ctx.globalAlpha = alpha;
          ctx.fillRect(Math.round(b.x + dx), Math.round(b.y + dy), sz, sz);
        }
        b.subTick++;
        if (b.subTick >= 3) {
          b.subTick = 0;
          b.frame++;
        }
      }
      ctx.globalAlpha = 1;

      if (bursts.length > 0) {
        rafId = requestAnimationFrame(loop);
      } else {
        rafId = null;
      }
    }

    return { burstAt, burstElement };
  })();

  // ===========================================================================
  // 4. TransitionFX：双向雷达扫描覆写转场（旧画面绝不发黑，新画面实时覆盖）
  //    - direction === "rtl" : 菜单 -> 迷宫，从右往左扫
  //    - direction === "ltr" : 迷宫 -> 菜单，从左往右扫
  // ===========================================================================
  const TransitionFX = (() => {
    const canvas = document.getElementById("fxTransitionCanvas");
    const ctx = canvas ? canvas.getContext("2d") : null;
    const GLYPHS = "01░▒▓#%<>━┃╋";
    let rafId = null;
    let activeCleanup = null;

    function playRadarSweep(fromEl, toEl, direction, onDone, durationMs = 340) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (activeCleanup) {
        activeCleanup();
        activeCleanup = null;
      }

      if (!fromEl || !toEl || !canvas || !ctx) {
        if (fromEl) fromEl.classList.add("hidden");
        if (toEl) toEl.classList.remove("hidden");
        if (onDone) onDone();
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = window.innerWidth;
      const H = window.innerHeight;
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      canvas.classList.remove("hidden");

      // 旧画面保持完整可见在底层；新画面置于顶层，由 clip-path 随扫描线实时揭开覆写
      fromEl.classList.remove("hidden", "view-overlay");
      fromEl.classList.add("view-underlay");
      fromEl.style.clipPath = "";

      toEl.classList.remove("hidden", "view-underlay");
      toEl.classList.add("view-overlay");
      toEl.style.clipPath =
        direction === "rtl" ? "inset(0 0 0 100%)" : "inset(0 100% 0 0)";

      activeCleanup = () => {
        fromEl.classList.add("hidden");
        fromEl.classList.remove("view-underlay", "view-overlay");
        fromEl.style.clipPath = "";
        toEl.classList.remove("view-underlay", "view-overlay");
        toEl.style.clipPath = "";
        ctx.clearRect(0, 0, W, H);
        canvas.classList.add("hidden");
      };

      const startTime = performance.now();
      const rowH = 22;
      const rows = Math.ceil(H / rowH);
      let frameNo = 0;

      function frame(now) {
        frameNo++;
        const rawT = Math.min(1, (now - startTime) / durationMs);
        // 平滑加速收尾曲线
        const p = 1 - Math.pow(1 - rawT, 2.2);

        let beamX = 0;
        if (direction === "rtl") {
          // 从右往左扫：新画面从右侧 100% 向左侧 0% 逐步覆盖旧画面
          const leftPct = ((1 - p) * 100).toFixed(3);
          toEl.style.clipPath = `inset(0 0 0 ${leftPct}%)`;
          beamX = W * (1 - p);
        } else {
          // 从左往右扫：新画面从左侧 0% 向右侧 100% 逐步覆盖旧画面
          const rightPct = ((1 - p) * 100).toFixed(3);
          toEl.style.clipPath = `inset(0 ${rightPct}% 0 0)`;
          beamX = W * p;
        }

        // 在扫描交界处绘制锐利纯 2D 雷达扫描线 + 窄带 ASCII 数据刷新字符（不涂黑任何视图）
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = "#39ff14";
        ctx.fillRect(Math.round(beamX) - 1, 0, 2, H);

        ctx.fillStyle = "rgba(56, 189, 248, 0.28)";
        const bandX = direction === "rtl" ? beamX + 1 : beamX - 25;
        ctx.fillRect(Math.round(bandX), 0, 24, H);

        ctx.font = "700 12px Consolas, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const charX = direction === "rtl" ? beamX + 13 : beamX - 13;
        for (let r = 0; r < rows; r++) {
          if (((r + frameNo) & 1) === 0) {
            const ch = GLYPHS[(r * 7 + frameNo * 3) % GLYPHS.length];
            ctx.fillStyle = (r % 3 === 0) ? "#39ff14" : "#38bdf8";
            ctx.fillText(ch, Math.round(charX), r * rowH + rowH / 2);
          }
        }

        if (rawT < 1) {
          rafId = requestAnimationFrame(frame);
        } else {
          rafId = null;
          const finish = activeCleanup;
          activeCleanup = null;
          if (finish) finish();
          if (onDone) onDone();
        }
      }

      rafId = requestAnimationFrame(frame);
    }

    return { playRadarSweep };
  })();

  // ===========================================================================
  // 5. AmbientBgFX：起始页低对比度迷宫暗纹 + 自动循环 BFS / DFS
  // ===========================================================================
  const AmbientBgFX = (() => {
    const canvas = document.getElementById("bgAmbientCanvas");
    const ctx = canvas ? canvas.getContext("2d") : null;
    const ROWS = 19;
    const COLS = 33;

    let grid = [];
    let algo = "BFS";
    let steps = [];
    let path = [];
    let stepIdx = 0;
    let pathIdx = 0;
    let phase = "search";
    let holdFrames = 0;
    let timerId = null;
    let running = false;

    let visitedSet = new Set();
    let frontier = new Set();
    let parentMap = new Map();
    let vineMask = new Map();
    let agedSet = new Set();

    function buildDemoMaze() {
      grid = Array.from({ length: ROWS }, () => Array(COLS).fill("#"));
      const stack = [[1, 1]];
      grid[1][1] = " ";
      const dirs = [[-2, 0], [2, 0], [0, -2], [0, 2]];
      while (stack.length > 0) {
        const [r, c] = stack[stack.length - 1];
        const shuffled = dirs.slice().sort(() => Math.random() - 0.5);
        let carved = false;
        for (const [dr, dc] of shuffled) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 1 && nr < ROWS - 1 && nc >= 1 && nc < COLS - 1 && grid[nr][nc] === "#") {
            grid[r + dr / 2][c + dc / 2] = " ";
            grid[nr][nc] = " ";
            stack.push([nr, nc]);
            carved = true;
            break;
          }
        }
        if (!carved) stack.pop();
      }
      for (let r = 2; r < ROWS - 2; r++) {
        for (let c = 2; c < COLS - 2; c++) {
          if (grid[r][c] === "#" && Math.random() < 0.1) {
            const h = grid[r][c - 1] === " " && grid[r][c + 1] === " ";
            const v = grid[r - 1][c] === " " && grid[r + 1][c] === " ";
            if (h || v) grid[r][c] = " ";
          }
        }
      }
    }

    function computeDemoRun(mode) {
      const start = [1, 1];
      const end = [ROWS - 2, COLS - 2];
      const vis = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
      const par = new Map();
      const outSteps = [];
      const container = [start];
      vis[1][1] = true;
      const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      let found = false;

      while (container.length > 0) {
        const curr = mode === "BFS" ? container.shift() : container.pop();
        const added = [];
        if (curr[0] === end[0] && curr[1] === end[1]) {
          outSteps.push({ c: curr, f: [] });
          found = true;
          break;
        }
        for (const [dr, dc] of dirs) {
          const nr = curr[0] + dr;
          const nc = curr[1] + dc;
          if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && grid[nr][nc] !== "#" && !vis[nr][nc]) {
            vis[nr][nc] = true;
            par.set(`${nr},${nc}`, `${curr[0]},${curr[1]}`);
            container.push([nr, nc]);
            added.push([nr, nc]);
          }
        }
        outSteps.push({ c: curr, f: added });
      }

      const outPath = [];
      if (found) {
        let k = `${end[0]},${end[1]}`;
        while (k) {
          const [rr, cc] = k.split(",").map(Number);
          outPath.push([rr, cc]);
          if (k === "1,1") break;
          k = par.get(k);
        }
        outPath.reverse();
      }
      return { outSteps, outPath };
    }

    function resetRun(nextAlgo) {
      algo = nextAlgo;
      if (algo === "BFS" || grid.length === 0) buildDemoMaze();
      const { outSteps, outPath } = computeDemoRun(algo);
      steps = outSteps;
      path = outPath;
      stepIdx = 0;
      pathIdx = 0;
      phase = "search";
      holdFrames = 0;
      visitedSet.clear();
      frontier.clear();
      parentMap.clear();
      vineMask.clear();
      agedSet.clear();

      const lbl = document.getElementById("lblAmbientAlgo");
      if (lbl) lbl.textContent = algo;
    }

    function stepFrame() {
      if (phase === "search") {
        for (let b = 0; b < 2 && stepIdx < steps.length; b++) {
          const st = steps[stepIdx++];
          const ck = `${st.c[0]},${st.c[1]}`;
          frontier.delete(ck);
          visitedSet.add(ck);

          if (algo === "DFS") {
            const pk = parentMap.get(ck);
            if (pk) {
              const [pr, pc] = pk.split(",").map(Number);
              vineMask.set(pk, (vineMask.get(pk) || 0) | dirBit(pr, pc, st.c[0], st.c[1]));
              vineMask.set(ck, (vineMask.get(ck) || 0) | dirBit(st.c[0], st.c[1], pr, pc));
            }
            if (st.f.length === 0) agedSet.add(ck);
          }

          for (const f of st.f) {
            const fk = `${f[0]},${f[1]}`;
            if (!visitedSet.has(fk)) {
              frontier.add(fk);
              parentMap.set(fk, ck);
            }
          }
        }
        if (stepIdx >= steps.length) {
          phase = "path";
          pathIdx = 0;
        }
      } else if (phase === "path") {
        pathIdx = Math.min(path.length, pathIdx + 2);
        if (pathIdx >= path.length) {
          phase = "hold";
          holdFrames = 22;
        }
      } else {
        holdFrames--;
        if (holdFrames <= 0) resetRun(algo === "BFS" ? "DFS" : "BFS");
      }
      draw();
    }

    function draw() {
      if (!canvas || !ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = window.innerWidth;
      const H = window.innerHeight;
      if (canvas.width !== Math.floor(W * dpr) || canvas.height !== Math.floor(H * dpr)) {
        canvas.width = Math.floor(W * dpr);
        canvas.height = Math.floor(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const cs = Math.max(22, Math.floor(Math.min(W / COLS, H / ROWS)));
      const offX = Math.floor((W - cs * COLS) / 2);
      const offY = Math.floor((H - cs * ROWS) / 2);

      ctx.font = `700 ${Math.floor(cs * 0.8)}px Consolas, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const x = offX + c * cs;
          const y = offY + r * cs;
          const cx = x + cs / 2;
          const cy = y + cs / 2;

          if (grid[r][c] === "#") {
            ctx.fillStyle = "#262a34";
            ctx.fillRect(x, y, cs, cs);
            continue;
          }

          const k = `${r},${c}`;
          if (algo === "BFS") {
            if (frontier.has(k) && phase === "search") {
              ctx.fillStyle = "#22d3ee";
              ctx.fillRect(x, y, cs, cs);
            } else if (visitedSet.has(k)) {
              ctx.fillStyle = "#1b3347";
              ctx.fillRect(x, y, cs, cs);
            }
          } else if (visitedSet.has(k)) {
            const mask = vineMask.get(k) || 0;
            const glyph = HEAVY_BOX[mask] || "╋";
            ctx.fillStyle = agedSet.has(k) ? "#a86532" : "#86efac";
            ctx.fillText(glyph, cx, cy);
          }
        }
      }

      if (pathIdx > 0) {
        ctx.fillStyle = "#39ff14";
        for (let i = 0; i < pathIdx; i++) {
          const [pr, pc] = path[i];
          let mask = 0;
          if (i > 0) mask |= dirBit(pr, pc, path[i - 1][0], path[i - 1][1]);
          if (i + 1 < pathIdx) mask |= dirBit(pr, pc, path[i + 1][0], path[i + 1][1]);
          const glyph = HEAVY_BOX[mask] || "━";
          ctx.fillText(glyph, offX + pc * cs + cs / 2, offY + pr * cs + cs / 2);
        }
      }
    }

    function start() {
      if (running || !canvas) return;
      running = true;
      if (grid.length === 0) resetRun("BFS");
      draw();
      timerId = setInterval(stepFrame, 75);
    }

    function stop() {
      running = false;
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
    }

    return { start, stop };
  })();

  return {
    HEAVY_BOX,
    dirBit,
    PRESET_PATHS,
    renderDiscreteAsciiLogo,
    ParticleFX,
    TransitionFX,
    AmbientBgFX,
  };
})();
