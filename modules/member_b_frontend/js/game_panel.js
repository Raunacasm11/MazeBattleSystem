/**
 * 成员 B：现代类命令行迷宫画布与寻路可视化引擎（GamePanel）
 *
 * - BFS「海浪」效果：密度渐变块字符（█ → ▓ → ▒ → ░ → ·）表现浪尖与退潮 + 轻盈粒子，
 *   结束后淡出并高亮最终最短路径。
 * - DFS「藤蔓」效果：重线制表符（━ ┃ ┏ ┓ ┗ ┛ ┣ ┫ ┳ ┻ ╋）表现粗壮连枝，前沿带闪烁芽点，
 *   回溯死胡同时整条死枝变暗并飘散少量碎屑粒子，最后重新点亮最终路径。
 * - 性能兜底：当帧间隔 <= 40ms 时自动关闭/缩减画布粒子，确保高速回放丝滑流畅。
 */
class GamePanel {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.state = null;
    this.cellSize = 24;

    // 寻路回放核心状态
    this.replayData = null;
    this.replayAlgo = "BFS";
    this.replayPhase = "idle"; // idle | search | path | done
    this.replayIndex = 0;
    this.replayTick = 0;
    this.replayPaused = false;
    this.replayTimer = null;
    this.frameIntervalMs = 60;
    this.onReplayStateChange = null;

    // 搜索可视化数据结构（完全由真实 steps 重建）
    this.visitedTick = new Map(); // "r,c" -> 访问帧号
    this.frontierSet = new Set(); // "r,c"
    this.parentMap = new Map();   // "r,c" -> "pr,pc"
    this.vineMask = new Map();    // "r,c" -> 4-bit 重线制表符方向掩码
    this.witheredSet = new Set(); // DFS 死胡同枯萎枝干
    this.activeBud = null;        // DFS 当前闪烁芽点 [r, c]
    this.finalPathPoints = [];    // 最终高亮路径序列
    this.fadeFactor = 1.0;        // 搜索结束后背景浪痕/枯藤淡出系数

    // 画布内微粒子（浪尖水沫 / 死胡同碎屑）
    this.localParticles = [];
    this.fxRafId = null;
  }

  setState(state) {
    this.state = state;
    this.resizeCanvas();
    this.paint();
  }

  isLowParticleMode() {
    return this.frameIntervalMs <= 40;
  }

  setFrameInterval(ms) {
    this.frameIntervalMs = Math.max(30, Math.min(150, ms));
    if (this.isLowParticleMode()) {
      this.localParticles = [];
    }
    if (this.replayTimer && !this.replayPaused) {
      this._startTimer();
    }
  }

  clearReplay() {
    this._stopTimer();
    this._stopFxLoop();
    this.visitedTick.clear();
    this.frontierSet.clear();
    this.parentMap.clear();
    this.vineMask.clear();
    this.witheredSet.clear();
    this.activeBud = null;
    this.finalPathPoints = [];
    this.localParticles = [];
    this.replayData = null;
    this.replayPhase = "idle";
    this.replayIndex = 0;
    this.replayTick = 0;
    this.replayPaused = false;
    this.fadeFactor = 1.0;
    if (this.onReplayStateChange) this.onReplayStateChange("idle", false);
    this.paint();
  }

  startReplay(searchData) {
    this.clearReplay();
    this.replayData = searchData;
    this.replayAlgo = (searchData && searchData.algorithm === "DFS") ? "DFS" : "BFS";
    this.replayPhase = "search";
    this.replayIndex = 0;
    this.replayTick = 0;
    this.replayPaused = false;
    this.fadeFactor = 1.0;
    if (this.onReplayStateChange) this.onReplayStateChange("running", false);
    this._startTimer();
  }

  togglePause() {
    if (!this.replayData || this.replayPhase === "done" || this.replayPhase === "idle") return;
    this.replayPaused = !this.replayPaused;
    if (this.replayPaused) {
      this._stopTimer();
    } else {
      this._startTimer();
    }
    if (this.onReplayStateChange) {
      this.onReplayStateChange("running", this.replayPaused);
    }
  }

  _stopTimer() {
    if (this.replayTimer) {
      clearInterval(this.replayTimer);
      this.replayTimer = null;
    }
  }

  _startTimer() {
    this._stopTimer();
    this.replayTimer = setInterval(() => this._tickReplay(), this.frameIntervalMs);
  }

  _spawnCellParticles(row, col, color, glyphs, count, vyBias = -0.3) {
    if (this.isLowParticleMode() || this.localParticles.length > 48) return;
    const cs = this.cellSize;
    const cx = col * cs + cs / 2;
    const cy = row * cs + cs / 2;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.5 + Math.random() * 1.3;
      this.localParticles.push({
        x: cx + (Math.random() - 0.5) * cs * 0.4,
        y: cy + (Math.random() - 0.5) * cs * 0.4,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + vyBias,
        life: 1.0,
        decay: 0.055 + Math.random() * 0.03,
        color,
        glyph: glyphs[i % glyphs.length],
      });
    }
    this._ensureFxLoop();
  }

  _ensureFxLoop() {
    if (this.fxRafId) return;
    const step = () => {
      for (let i = this.localParticles.length - 1; i >= 0; i--) {
        const p = this.localParticles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.94;
        p.vy = p.vy * 0.94 + 0.03;
        p.life -= p.decay;
        if (p.life <= 0) this.localParticles.splice(i, 1);
      }
      this.paint();
      const keepAlive =
        this.localParticles.length > 0 ||
        (this.replayAlgo === "DFS" && this.replayPhase === "search" && !this.replayPaused && this.activeBud);
      if (keepAlive) {
        this.fxRafId = requestAnimationFrame(step);
      } else {
        this.fxRafId = null;
      }
    };
    this.fxRafId = requestAnimationFrame(step);
  }

  _stopFxLoop() {
    if (this.fxRafId) {
      cancelAnimationFrame(this.fxRafId);
      this.fxRafId = null;
    }
  }

  // DFS 标记死胡同节点回溯枯萎（向上回溯直到遇到仍有未访问分支的岔路口）
  _markDeadEndBranch(deadKey, nextKey) {
    // 计算 nextKey 的所有祖先，避免误伤主干
    const liveAncestors = new Set();
    let cur = nextKey;
    let guard = 0;
    while (cur && guard++ < 2000) {
      liveAncestors.add(cur);
      cur = this.parentMap.get(cur);
    }

    let k = deadKey;
    let steps = 0;
    while (k && !liveAncestors.has(k) && steps++ < 40) {
      if (!this.witheredSet.has(k)) {
        this.witheredSet.add(k);
        if (steps <= 2) {
          const [rr, cc] = k.split(",").map(Number);
          this._spawnCellParticles(rr, cc, "#94a3b8", ["·", "'", ","], 2, 0.35);
        }
      }
      k = this.parentMap.get(k);
    }
  }

  _tickReplay() {
    if (!this.replayData) {
      this._stopTimer();
      return;
    }
    this.replayTick++;

    if (this.replayPhase === "search") {
      const steps = this.replayData.steps || [];
      const batch = steps.length > 320 ? 3 : steps.length > 160 ? 2 : 1;

      for (let b = 0; b < batch && this.replayIndex < steps.length; b++) {
        const st = steps[this.replayIndex];
        const nextSt = this.replayIndex + 1 < steps.length ? steps[this.replayIndex + 1] : null;
        this.replayIndex++;

        const [cr, cc] = st.c;
        const ck = `${cr},${cc}`;
        this.frontierSet.delete(ck);
        this.visitedTick.set(ck, this.replayTick);

        if (this.replayAlgo === "DFS") {
          this.activeBud = [cr, cc];
          const pk = this.parentMap.get(ck);
          if (pk) {
            const [pr, pc] = pk.split(",").map(Number);
            this.vineMask.set(pk, (this.vineMask.get(pk) || 0) | FXEngine.dirBit(pr, pc, cr, cc));
            this.vineMask.set(ck, (this.vineMask.get(ck) || 0) | FXEngine.dirBit(cr, cc, pr, pc));
          }
          // 若当前点为死胡同（无新探索邻接）或发生回溯跳转，则标记枯萎并飘碎屑
          const nextKey = nextSt ? `${nextSt.c[0]},${nextSt.c[1]}` : null;
          if (st.f.length === 0 && nextKey) {
            this._markDeadEndBranch(ck, nextKey);
          }
          this._ensureFxLoop();
        } else {
          // BFS 浪尖偶发轻盈像素水沫
          if (st.f.length > 0 && (this.replayIndex % 4 === 0)) {
            const [fr, fc] = st.f[0];
            this._spawnCellParticles(fr, fc, "#67e8f9", ["·", "▫"], 2, -0.35);
          }
        }

        for (const f of st.f) {
          const fk = `${f[0]},${f[1]}`;
          if (!this.visitedTick.has(fk)) {
            this.frontierSet.add(fk);
            if (!this.parentMap.has(fk)) {
              this.parentMap.set(fk, ck);
            }
          }
        }
      }

      if (this.replayIndex >= steps.length) {
        this.activeBud = null;
        this.replayPhase = this.replayData.found ? "path" : "done";
        this.replayIndex = 0;
        if (this.replayPhase === "done") {
          this._stopTimer();
          if (this.onReplayStateChange) this.onReplayStateChange("done", false);
        }
      }
    } else if (this.replayPhase === "path") {
      // 柔和淡出浪痕/搜索底纹，逐格点亮最终路径
      this.fadeFactor = Math.max(0.28, this.fadeFactor - 0.08);
      const path = this.replayData.path || [];
      const pathBatch = path.length > 80 ? 2 : 1;
      for (let b = 0; b < pathBatch && this.replayIndex < path.length; b++) {
        this.finalPathPoints.push(path[this.replayIndex++]);
      }
      if (this.replayIndex >= path.length) {
        this.fadeFactor = 0.25;
        this.replayPhase = "done";
        this._stopTimer();
        if (this.onReplayStateChange) this.onReplayStateChange("done", false);
      }
    }

    this.paint();
  }

  resizeCanvas() {
    if (!this.state || !this.state.rows || !this.state.cols) return;
    const rows = this.state.rows;
    const cols = this.state.cols;
    const cellSize = cols >= 31 ? 20 : cols >= 25 ? 24 : 28;
    const w = cols * cellSize;
    const h = rows * cellSize;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.cellSize = cellSize;
  }

  paint() {
    const ctx = this.ctx;
    if (!this.state || !this.state.grid || !this.state.grid.length) {
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }

    const rows = this.state.rows;
    const cols = this.state.cols;
    const cs = this.cellSize || 24;
    const grid = this.state.grid;
    const fogOn = !!this.state.fogOfWar && Array.isArray(this.state.fog) && this.state.fog.length === rows;

    // 1. 中性深灰底板
    ctx.fillStyle = "#15171c";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // 2. 绘制迷宫基础地形 + BFS 海浪 / DFS 藤蔓 + 特殊机制格
    for (let r = 0; r < rows; r++) {
      const rowStr = grid[r];
      for (let c = 0; c < cols; c++) {
        const x = c * cs;
        const y = r * cs;
        const cx = x + cs / 2;
        const cy = y + cs / 2;
        const ch = rowStr[c];

        // 视野迷雾：0=未探索全暗
        if (fogOn && this.state.fog[r][c] === 0) {
          ctx.fillStyle = "#0b0c0f";
          ctx.fillRect(x, y, cs, cs);
          continue;
        }

        if (ch === "#") {
          // 中性深灰砖块墙体（现代 CLI 砖块质感）
          ctx.fillStyle = "#262a34";
          ctx.fillRect(x + 0.5, y + 0.5, cs - 1, cs - 1);
          ctx.fillStyle = "#313643";
          ctx.fillRect(x + 1, y + 1, cs - 2, 2);
          ctx.strokeStyle = "#1a1d24";
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, cs - 1, cs - 1);
          continue;
        }

        // 通路底格 + 极淡等宽点阵
        ctx.fillStyle = "#15171c";
        ctx.fillRect(x, y, cs, cs);
        ctx.fillStyle = "rgba(111, 119, 135, 0.16)";
        ctx.fillRect(cx - 0.75, cy - 0.75, 1.5, 1.5);

        // 搜索过程叠加层（迷雾关闭时才会出现）
        const key = `${r},${c}`;
        if (!fogOn && this.replayPhase !== "idle") {
          if (this.replayAlgo === "BFS") {
            this._drawBfsWaveCell(x, y, cx, cy, cs, key);
          } else {
            this._drawDfsVineCell(x, y, cx, cy, cs, key);
          }
        }

        // 特殊格符号渲染
        if (ch === "S") {
          this._drawGlyphBadge(x, y, cx, cy, cs, "rgba(74, 222, 128, 0.18)", "#4ade80", "S");
        } else if (ch === "E") {
          this._drawGlyphBadge(x, y, cx, cy, cs, "rgba(248, 113, 113, 0.2)", "#f87171", "E");
        } else if (ch === "T") {
          this._drawGlyphBadge(x, y, cx, cy, cs, "rgba(251, 146, 60, 0.16)", "#fb923c", "▲");
        } else if (ch === "P") {
          ctx.save();
          ctx.fillStyle = "rgba(192, 132, 252, 0.16)";
          ctx.fillRect(x + 2, y + 2, cs - 4, cs - 4);
          ctx.fillStyle = "#c084fc";
          ctx.font = `700 ${Math.floor(cs * 0.66)}px Consolas, monospace`;
          ctx.fillText("◎", cx, cy + 0.5);
          ctx.restore();
        } else if (ch === "I") {
          this._drawGlyphBadge(x, y, cx, cy, cs, "rgba(250, 204, 21, 0.16)", "#facc15", "✦");
        }

        // 已探索但超出当前视野半径的半暗遮罩
        if (fogOn && this.state.fog[r][c] === 1) {
          ctx.fillStyle = "rgba(11, 12, 15, 0.62)";
          ctx.fillRect(x, y, cs, cs);
        }
      }
    }

    // 3. 最终路径高亮（重线能量轨 + 清晰连接符）
    if (!fogOn && this.finalPathPoints.length > 0) {
      this._drawFinalPath(cs);
    }

    // 4. 绘制对手角色（非迷雾或在当前视野内）
    if (this.state.hasRemotePlayer && this.state.remotePlayer) {
      const rp = this.state.remotePlayer;
      const visible = !fogOn || (this.state.fog[rp.row] && this.state.fog[rp.row][rp.col] === 2);
      if (visible) {
        this._drawActor(rp.row, rp.col, cs, "#fb7185", "rgba(251, 113, 133, 0.24)", "◈", 0, 0);
      }
    }

    // 5. 绘制本方角色（带微弱朝向指示）
    if (this.state.localPlayer) {
      const lp = this.state.localPlayer;
      this._drawActor(
        lp.row,
        lp.col,
        cs,
        "#38bdf8",
        "rgba(56, 189, 248, 0.24)",
        "@",
        lp.facingDr || 0,
        lp.facingDc || 0
      );
    }

    // 6. 画布内微粒子渲染（浪尖水沫 / 枯枝碎屑）
    if (this.localParticles.length > 0) {
      ctx.save();
      ctx.font = `700 ${Math.max(9, Math.floor(cs * 0.44))}px Consolas, monospace`;
      for (const p of this.localParticles) {
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.fillText(p.glyph, p.x, p.y);
      }
      ctx.restore();
    }
  }

  // BFS「海浪」单元格渲染：█ → ▓ → ▒ → ░ → ·
  _drawBfsWaveCell(x, y, cx, cy, cs, key) {
    const ctx = this.ctx;
    const f = this.fadeFactor;
    if (this.frontierSet.has(key) && this.replayPhase === "search") {
      ctx.fillStyle = `rgba(34, 211, 238, ${0.22 * f})`;
      ctx.fillRect(x + 1, y + 1, cs - 2, cs - 2);
      ctx.fillStyle = `rgba(165, 243, 252, ${0.95 * f})`;
      ctx.font = `700 ${Math.floor(cs * 0.7)}px Consolas, monospace`;
      ctx.fillText("█", cx, cy);
      return;
    }

    const vTick = this.visitedTick.get(key);
    if (vTick === undefined) return;

    const age = this.replayTick - vTick;
    let glyph = "·";
    let color = `rgba(56, 189, 248, ${0.32 * f})`;
    if (age <= 1) {
      glyph = "█";
      color = `rgba(34, 211, 238, ${0.88 * f})`;
    } else if (age <= 4) {
      glyph = "▓";
      color = `rgba(14, 165, 233, ${0.72 * f})`;
    } else if (age <= 8) {
      glyph = "▒";
      color = `rgba(56, 189, 248, ${0.52 * f})`;
    } else if (age <= 13) {
      glyph = "░";
      color = `rgba(56, 189, 248, ${0.36 * f})`;
    }

    ctx.fillStyle = color;
    ctx.font = `700 ${Math.floor(cs * 0.7)}px Consolas, monospace`;
    ctx.fillText(glyph, cx, cy);
  }

  // DFS「藤蔓」单元格渲染：重线制表符 ━┃┏┓┗┛┣┫┳┻╋ + 闪烁芽点 + 枯萎死枝
  _drawDfsVineCell(x, y, cx, cy, cs, key) {
    const ctx = this.ctx;
    const f = this.fadeFactor;
    const isVisited = this.visitedTick.has(key);

    if (!isVisited) {
      if (this.frontierSet.has(key) && this.replayPhase === "search") {
        ctx.fillStyle = "rgba(245, 158, 11, 0.34)";
        ctx.font = `700 ${Math.floor(cs * 0.5)}px Consolas, monospace`;
        ctx.fillText("▫", cx, cy);
      }
      return;
    }

    const mask = this.vineMask.get(key) || 0;
    const glyph = FXEngine.HEAVY_BOX[mask] || "╋";
    const isWithered = this.witheredSet.has(key);
    const isBud =
      this.activeBud && `${this.activeBud[0]},${this.activeBud[1]}` === key && this.replayPhase === "search";

    if (isWithered) {
      ctx.fillStyle = `rgba(104, 114, 132, ${0.42 * f})`;
    } else {
      ctx.fillStyle = `rgba(245, 158, 11, ${0.84 * f})`;
    }
    ctx.font = `700 ${Math.floor(cs * 0.88)}px Consolas, monospace`;
    ctx.fillText(glyph, cx, cy);

    // 探路前沿闪烁芽点
    if (isBud) {
      const pulse = 0.65 + 0.35 * Math.sin(performance.now() * 0.018);
      ctx.save();
      ctx.fillStyle = `rgba(190, 242, 100, ${pulse})`;
      ctx.shadowColor = "#bef264";
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(3.2, cs * 0.19), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawFinalPath(cs) {
    const ctx = this.ctx;
    const pts = this.finalPathPoints;
    ctx.save();

    // 底层柔光轨道
    ctx.strokeStyle = "rgba(52, 211, 153, 0.32)";
    ctx.lineWidth = Math.max(4, cs * 0.3);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    pts.forEach(([pr, pc], idx) => {
      const px = pc * cs + cs / 2;
      const py = pr * cs + cs / 2;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    // 顶层高亮重线制表符
    ctx.fillStyle = "#34d399";
    ctx.shadowColor = "rgba(52, 211, 153, 0.55)";
    ctx.shadowBlur = 6;
    ctx.font = `700 ${Math.floor(cs * 0.86)}px Consolas, monospace`;
    for (let i = 0; i < pts.length; i++) {
      const [pr, pc] = pts[i];
      let mask = 0;
      if (i > 0) mask |= FXEngine.dirBit(pr, pc, pts[i - 1][0], pts[i - 1][1]);
      if (i + 1 < pts.length) mask |= FXEngine.dirBit(pr, pc, pts[i + 1][0], pts[i + 1][1]);
      const glyph = FXEngine.HEAVY_BOX[mask] || "●";
      ctx.fillText(glyph, pc * cs + cs / 2, pr * cs + cs / 2);
    }
    ctx.restore();
  }

  _drawGlyphBadge(x, y, cx, cy, cs, bg, fg, label) {
    const ctx = this.ctx;
    ctx.fillStyle = bg;
    ctx.fillRect(x + 2, y + 2, cs - 4, cs - 4);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 2.5, y + 2.5, cs - 5, cs - 5);
    ctx.fillStyle = fg;
    ctx.font = `700 ${Math.max(10, Math.floor(cs * 0.54))}px Consolas, monospace`;
    ctx.fillText(label, cx, cy + 0.5);
  }

  _drawActor(row, col, cs, fg, bg, glyph, facingDr, facingDc) {
    const ctx = this.ctx;
    const cx = col * cs + cs / 2;
    const cy = row * cs + cs / 2;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, cs * 0.39, 0, Math.PI * 2);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = fg;
    ctx.shadowColor = fg;
    ctx.shadowBlur = 8;
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.fillStyle = fg;
    ctx.font = `700 ${Math.max(11, Math.floor(cs * 0.56))}px Consolas, monospace`;
    ctx.fillText(glyph, cx, cy + 0.5);

    // 轻微朝向点，提示 SPACE 瞬移道具将跳往的方向
    if (facingDr !== 0 || facingDc !== 0) {
      ctx.fillStyle = "#e6e9ef";
      ctx.beginPath();
      ctx.arc(cx + facingDc * cs * 0.37, cy + facingDr * cs * 0.37, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
