/**
 * 成员 B：终端动效引擎（FX Engine）
 *
 * 包含三个独立、低开销且按需启停的动效子系统：
 *   1. ParticleFX   ：仅用于低频关键操作的克制符号/像素粒子爆开
 *   2. TransitionFX ：高速数据流扫过 + 短暂乱码解密收敛转场（~360ms）
 *   3. AmbientBgFX  ：起始页低对比度迷宫暗纹上自动循环演示 BFS 海浪 / DFS 藤蔓
 */
const FXEngine = (() => {
  // ---------------------------------------------------------------------------
  // 工具：将 4-bit 方向掩码（UP=1, DOWN=2, LEFT=4, RIGHT=8）映射为重线制表符
  // ---------------------------------------------------------------------------
  const HEAVY_BOX = {
    0: "●",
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
  // 1. ParticleFX：低频关键按钮的克制粒子反馈
  // ===========================================================================
  const ParticleFX = (() => {
    const canvas = document.getElementById("fxParticleCanvas");
    const ctx = canvas ? canvas.getContext("2d") : null;
    const GLYPHS = ["·", "▪", "+", "*", "▫"];
    let particles = [];
    let rafId = null;
    let enabled = true;

    function resize() {
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    window.addEventListener("resize", resize);
    resize();

    function burstAt(x, y, color = "#22d3ee", count = 10) {
      if (!enabled || !ctx) return;
      const n = Math.min(14, Math.max(4, count));
      for (let i = 0; i < n; i++) {
        const angle = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.45;
        const speed = 1.4 + Math.random() * 2.6;
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.4,
          life: 1.0,
          decay: 0.032 + Math.random() * 0.02,
          color,
          glyph: GLYPHS[i % GLYPHS.length],
          size: 10 + Math.floor(Math.random() * 4),
        });
      }
      if (!rafId) loop();
    }

    function burstElement(el, color = "#22d3ee", count = 10) {
      if (!el || !el.getBoundingClientRect) return;
      const r = el.getBoundingClientRect();
      burstAt(r.left + r.width / 2, r.top + r.height / 2, color, count);
    }

    function loop() {
      if (!ctx || !canvas) return;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.94;
        p.vy = p.vy * 0.94 + 0.04;
        p.life -= p.decay;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.font = `700 ${p.size}px Consolas, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(p.glyph, p.x, p.y);
        ctx.restore();
      }

      if (particles.length > 0) {
        rafId = requestAnimationFrame(loop);
      } else {
        rafId = null;
      }
    }

    return {
      burstAt,
      burstElement,
      setEnabled(v) {
        enabled = !!v;
      },
    };
  })();

  // ===========================================================================
  // 2. TransitionFX：高速「数据流扫过」转场动画（~360ms）
  // ===========================================================================
  const TransitionFX = (() => {
    const canvas = document.getElementById("fxTransitionCanvas");
    const ctx = canvas ? canvas.getContext("2d") : null;
    const SCRAMBLE = "░▒▓█01#$%<>━┃╋◈·";
    let rafId = null;

    function play(onMidpoint, durationMs = 360) {
      if (!canvas || !ctx) {
        if (onMidpoint) onMidpoint();
        return;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = window.innerWidth;
      const H = window.innerHeight;
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      canvas.classList.remove("hidden");

      const colW = 16;
      const rowH = 22;
      const cols = Math.ceil(W / colW);
      const rows = Math.ceil(H / rowH);
      const startTime = performance.now();
      let midFired = false;

      function frame(now) {
        const t = Math.min(1, (now - startTime) / durationMs);
        ctx.clearRect(0, 0, W, H);

        if (t < 0.48) {
          // 阶段 1：亮线从左向右高速扫过，将旧视图遮盖并闪烁乱码尾迹
          const p = t / 0.48;
          const beamX = p * (W + 120) - 40;
          const solidW = Math.max(0, beamX - 42);
          ctx.fillStyle = "#121316";
          ctx.fillRect(0, 0, solidW, H);

          // 扫描前沿乱码带
          const bandStartCol = Math.max(0, Math.floor((beamX - 88) / colW));
          const bandEndCol = Math.min(cols, Math.ceil((beamX + 24) / colW));
          ctx.font = "700 13px Consolas, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          for (let c = bandStartCol; c < bandEndCol; c++) {
            const cx = c * colW + colW / 2;
            const dist = Math.abs(cx - beamX);
            const alpha = Math.max(0.15, 1 - dist / 90);
            ctx.fillStyle = dist < 18 ? `rgba(224, 247, 255, ${alpha})` : `rgba(34, 211, 238, ${alpha * 0.85})`;
            for (let r = 0; r < rows; r++) {
              if (((c * 17 + r * 31 + Math.floor(now / 28)) & 3) !== 0) {
                const ch = SCRAMBLE[(c * 13 + r * 7 + Math.floor(now / 24)) % SCRAMBLE.length];
                ctx.fillText(ch, cx, r * rowH + rowH / 2);
              }
            }
          }

          // 亮青扫光竖线
          const grad = ctx.createLinearGradient(beamX - 24, 0, beamX + 8, 0);
          grad.addColorStop(0, "rgba(34, 211, 238, 0)");
          grad.addColorStop(0.75, "rgba(34, 211, 238, 0.55)");
          grad.addColorStop(1, "rgba(230, 248, 255, 0.95)");
          ctx.fillStyle = grad;
          ctx.fillRect(beamX - 24, 0, 32, H);
        } else {
          // 中点切换视图 DOM
          if (!midFired) {
            midFired = true;
            if (onMidpoint) onMidpoint();
          }
          // 阶段 2：从左向右高速解密揭开新视图
          const p = (t - 0.48) / 0.52;
          const revealX = p * (W + 120) - 20;
          if (revealX < W) {
            ctx.fillStyle = "#121316";
            ctx.fillRect(Math.max(0, revealX + 46), 0, W, H);
          }

          const bandStartCol = Math.max(0, Math.floor((revealX - 30) / colW));
          const bandEndCol = Math.min(cols, Math.ceil((revealX + 76) / colW));
          ctx.font = "700 13px Consolas, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          for (let c = bandStartCol; c < bandEndCol; c++) {
            const cx = c * colW + colW / 2;
            const dist = Math.abs(cx - revealX);
            const alpha = Math.max(0, (1 - dist / 76) * (1 - p * 0.25));
            ctx.fillStyle = dist < 16 ? `rgba(52, 211, 153, ${alpha})` : `rgba(56, 189, 248, ${alpha * 0.7})`;
            for (let r = 0; r < rows; r++) {
              if (((c * 11 + r * 23 + Math.floor(now / 26)) & 2) === 0) {
                const ch = SCRAMBLE[(c * 5 + r * 19 + Math.floor(now / 22)) % SCRAMBLE.length];
                ctx.fillText(ch, cx, r * rowH + rowH / 2);
              }
            }
          }
        }

        if (t < 1) {
          rafId = requestAnimationFrame(frame);
        } else {
          if (!midFired && onMidpoint) onMidpoint();
          ctx.clearRect(0, 0, W, H);
          canvas.classList.add("hidden");
          rafId = null;
        }
      }

      rafId = requestAnimationFrame(frame);
    }

    return { play };
  })();

  // ===========================================================================
  // 3. AmbientBgFX：起始页低对比度迷宫暗纹 + 自动循环柔和 BFS/DFS 彩蛋
  // ===========================================================================
  const AmbientBgFX = (() => {
    const canvas = document.getElementById("bgAmbientCanvas");
    const ctx = canvas ? canvas.getContext("2d") : null;
    const ROWS = 19;
    const COLS = 33;

    let grid = [];
    let algo = "BFS"; // BFS | DFS
    let steps = [];
    let path = [];
    let stepIdx = 0;
    let pathIdx = 0;
    let phase = "search"; // search | path | hold
    let holdFrames = 0;
    let tick = 0;
    let timerId = null;
    let running = false;

    let visitedTick = new Map();
    let frontier = new Set();
    let parentMap = new Map();
    let vineMask = new Map();
    let withered = new Set();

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
      // 少量环路让 BFS/DFS 形态区别更生动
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
      if (algo === "BFS" || grid.length === 0) {
        buildDemoMaze();
      }
      const { outSteps, outPath } = computeDemoRun(algo);
      steps = outSteps;
      path = outPath;
      stepIdx = 0;
      pathIdx = 0;
      phase = "search";
      holdFrames = 0;
      tick = 0;
      visitedTick.clear();
      frontier.clear();
      parentMap.clear();
      vineMask.clear();
      withered.clear();

      const lbl = document.getElementById("lblAmbientAlgo");
      if (lbl) lbl.textContent = algo === "BFS" ? "BFS WAVE" : "DFS VINE";
    }

    function stepFrame() {
      tick++;
      if (phase === "search") {
        const batch = 2;
        for (let b = 0; b < batch && stepIdx < steps.length; b++) {
          const st = steps[stepIdx++];
          const ck = `${st.c[0]},${st.c[1]}`;
          frontier.delete(ck);
          visitedTick.set(ck, tick);

          if (algo === "DFS") {
            const pk = parentMap.get(ck);
            if (pk) {
              const [pr, pc] = pk.split(",").map(Number);
              vineMask.set(pk, (vineMask.get(pk) || 0) | dirBit(pr, pc, st.c[0], st.c[1]));
              vineMask.set(ck, (vineMask.get(ck) || 0) | dirBit(st.c[0], st.c[1], pr, pc));
            }
            if (st.f.length === 0) withered.add(ck);
          }

          for (const f of st.f) {
            const fk = `${f[0]},${f[1]}`;
            if (!visitedTick.has(fk)) {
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
        if (holdFrames <= 0) {
          resetRun(algo === "BFS" ? "DFS" : "BFS");
        }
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

      ctx.font = `700 ${Math.floor(cs * 0.62)}px Consolas, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const x = offX + c * cs;
          const y = offY + r * cs;
          const cx = x + cs / 2;
          const cy = y + cs / 2;

          if (grid[r][c] === "#") {
            ctx.fillStyle = "rgba(52, 57, 69, 0.34)";
            ctx.fillRect(x + 1, y + 1, cs - 2, cs - 2);
            continue;
          }

          const k = `${r},${c}`;
          if (algo === "BFS") {
            if (frontier.has(k)) {
              ctx.fillStyle = "rgba(34, 211, 238, 0.55)";
              ctx.fillText("█", cx, cy);
            } else if (visitedTick.has(k)) {
              const age = tick - visitedTick.get(k);
              const ch = age <= 3 ? "▓" : age <= 8 ? "▒" : age <= 15 ? "░" : "·";
              const alpha = phase === "search" ? Math.max(0.14, 0.44 - age * 0.015) : 0.14;
              ctx.fillStyle = `rgba(56, 189, 248, ${alpha})`;
              ctx.fillText(ch, cx, cy);
            }
          } else {
            if (visitedTick.has(k)) {
              const mask = vineMask.get(k) || 0;
              const glyph = HEAVY_BOX[mask] || "╋";
              ctx.fillStyle = withered.has(k)
                ? "rgba(110, 118, 135, 0.25)"
                : "rgba(245, 158, 11, 0.42)";
              ctx.fillText(glyph, cx, cy);
            }
          }
        }
      }

      // 柔和路径点亮
      if (pathIdx > 0) {
        ctx.fillStyle = "rgba(52, 211, 153, 0.65)";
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
    ParticleFX,
    TransitionFX,
    AmbientBgFX,
  };
})();
