/**
 * 成员 B：纯 2D 命令行终端风格迷宫画布引擎（GamePanel）
 *
 * 严格遵循纯 2D 终端单元格渲染规范（零圆角、零阴影、零伪 3D）：
 *   - BFS：前沿使用占满整格的正方形块，已搜索区域整格涂成淡蓝色，前沿触发预设浪花像素粒子
 *   - DFS：活跃路径使用淡绿色重线制表符（━┃┏┓┗┛┣┫┳┻╋），搜索过/回溯部分转为褐色并触发预设碎屑粒子
 *   - 最终路径：统一高亮荧光绿（#39ff14）重线制表符
 *   - 所有粒子均查表播放 FXEngine.PRESET_PATHS 静态帧路径，零实时物理计算；帧间隔 <= 40ms 自动关闭粒子
 */
class GamePanel {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.state = null;
    this.cellSize = 24;

    // 寻路回放状态
    this.replayData = null;
    this.replayAlgo = "BFS";
    this.replayPhase = "idle"; // idle | search | path | done
    this.replayIndex = 0;
    this.replayTick = 0;
    this.replayPaused = false;
    this.replayTimer = null;
    this.frameIntervalMs = 60;
    this.onReplayStateChange = null;

    // 搜索过程结构
    this.visitedTick = new Map(); // "r,c" -> tick
    this.frontierSet = new Set(); // "r,c"
    this.parentMap = new Map();   // "r,c" -> "pr,pc"
    this.vineMask = new Map();    // "r,c" -> 4-bit 重线制表符掩码
    this.brownSet = new Set();    // DFS 已搜索/回溯转褐的节点
    this.activeHead = null;       // DFS 当前前沿节点 [r, c]
    this.finalPathPoints = [];    // 最终高亮路径（荧光绿）

    // 画布内预设粒子动画实例（仅存 {x, y, presetKey, color, frame, subTick}，零实时计算）
    this.presetBursts = [];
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
      this.presetBursts = [];
      this._stopFxLoop();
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
    this.brownSet.clear();
    this.activeHead = null;
    this.finalPathPoints = [];
    this.presetBursts = [];
    this.replayData = null;
    this.replayPhase = "idle";
    this.replayIndex = 0;
    this.replayTick = 0;
    this.replayPaused = false;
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

  _spawnPresetBurst(row, col, presetKey, color) {
    if (this.isLowParticleMode() || this.presetBursts.length >= 24) return;
    const cs = this.cellSize;
    this.presetBursts.push({
      x: col * cs + cs / 2,
      y: row * cs + cs / 2,
      presetKey,
      color,
      frame: 0,
      subTick: 0,
    });
    this._ensureFxLoop();
  }

  _ensureFxLoop() {
    if (this.fxRafId) return;
    const step = () => {
      for (let i = this.presetBursts.length - 1; i >= 0; i--) {
        const b = this.presetBursts[i];
        const tracks = FXEngine.PRESET_PATHS[b.presetKey];
        const maxFrames = tracks ? tracks[0].length : 0;
        b.subTick++;
        if (b.subTick >= 3) {
          b.subTick = 0;
          b.frame++;
        }
        if (b.frame >= maxFrames) {
          this.presetBursts.splice(i, 1);
        }
      }
      this.paint();
      if (this.presetBursts.length > 0) {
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

  // DFS 回溯时将死胡同分支由淡绿转为褐色，并在转色瞬间触发预设碎屑粒子
  _turnBranchBrown(deadKey, nextKey) {
    const liveAncestors = new Set();
    let cur = nextKey;
    let guard = 0;
    while (cur && guard++ < 2000) {
      liveAncestors.add(cur);
      cur = this.parentMap.get(cur);
    }

    let k = deadKey;
    let count = 0;
    while (k && !liveAncestors.has(k) && count++ < 48) {
      if (!this.brownSet.has(k)) {
        this.brownSet.add(k);
        // 每条转褐枝干仅在前 2 个节点触发预设粒子，克制不杂乱
        if (count <= 2) {
          const [rr, cc] = k.split(",").map(Number);
          this._spawnPresetBurst(rr, cc, "dfsShed", "#a86532");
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
          this.activeHead = [cr, cc];
          const pk = this.parentMap.get(ck);
          if (pk) {
            const [pr, pc] = pk.split(",").map(Number);
            this.vineMask.set(pk, (this.vineMask.get(pk) || 0) | FXEngine.dirBit(pr, pc, cr, cc));
            this.vineMask.set(ck, (this.vineMask.get(ck) || 0) | FXEngine.dirBit(cr, cc, pr, pc));
          }
          const nextKey = nextSt ? `${nextSt.c[0]},${nextSt.c[1]}` : null;
          if (st.f.length === 0 && nextKey) {
            this._turnBranchBrown(ck, nextKey);
          }
        } else {
          // BFS 前沿少量预设浪花粒子
          if (st.f.length > 0 && this.replayIndex % 5 === 0) {
            const [fr, fc] = st.f[0];
            this._spawnPresetBurst(fr, fc, "bfsSpray", "#7dd3fc");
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
        this.activeHead = null;
        // DFS 搜索完成后，仅将未在最终路径上的残余歧途节点标为褐色；
        // 正确路径全程保持淡绿色，等待随后直接点亮荧光绿，绝不先变褐色
        if (this.replayAlgo === "DFS") {
          const pathKeySet = new Set(
            (this.replayData.path || []).map(([pr, pc]) => `${pr},${pc}`)
          );
          for (const k of this.visitedTick.keys()) {
            if (!pathKeySet.has(k) && !this.brownSet.has(k)) {
              this.brownSet.add(k);
            }
          }
        }
        this.replayPhase = this.replayData.found ? "path" : "done";
        this.replayIndex = 0;
        if (this.replayPhase === "done") {
          this._stopTimer();
          if (this.onReplayStateChange) this.onReplayStateChange("done", false);
        }
      }
    } else if (this.replayPhase === "path") {
      const path = this.replayData.path || [];
      const pathBatch = path.length > 80 ? 2 : 1;
      for (let b = 0; b < pathBatch && this.replayIndex < path.length; b++) {
        this.finalPathPoints.push(path[this.replayIndex++]);
      }
      if (this.replayIndex >= path.length) {
        this.replayPhase = "done";
        this._stopTimer();
        if (this.onReplayStateChange) this.onReplayStateChange("done", false);
      }
    }

    this.paint();
  }

  /**
   * 按地图尺寸与画布可用空间计算格子边长并设置画布像素尺寸。
   * 规则：格子边长取整数（保证像素对齐、字符清晰），并让整张迷宫完整落在绘制区内；
   *       窗口尺寸变化时由 MainFrame 的 ResizeObserver 再次调用，实现"窗口随地图尺寸调整"。
   */
  resizeCanvas() {
    if (!this.state || !this.state.rows || !this.state.cols) return;
    const rows = this.state.rows;
    const cols = this.state.cols;

    const host = this.canvas.parentElement; // .canvas-inner
    const availW = host ? host.clientWidth - 16 : 0;
    const availH = host ? host.clientHeight - 24 : 0;

    let cellSize = Math.min(
      availW > 0 ? Math.floor(availW / cols) : 0,
      availH > 0 ? Math.floor(availH / rows) : 0
    );
    if (!cellSize || cellSize < 8) {
      // 绘制区尚未完成布局（例如视图处于隐藏状态）时按地图档位兜底
      cellSize = cols >= 31 ? 20 : cols >= 25 ? 24 : 28;
    }
    // 上限固定为设计基准 28px（"按固定格子尺寸绘制"），空间不足时按整数等比缩小
    cellSize = Math.max(8, Math.min(28, cellSize));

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

    // 1. 纯 2D 中性深灰底板
    ctx.fillStyle = "#14161b";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // 2. 逐格绘制终端网格（每格严格单一背景色 + 单一等宽字符）
    for (let r = 0; r < rows; r++) {
      const rowStr = grid[r];
      for (let c = 0; c < cols; c++) {
        const x = c * cs;
        const y = r * cs;
        const cx = x + cs / 2;
        const cy = y + cs / 2;
        const ch = rowStr[c];

        // 视野迷雾：0 = 未探索纯黑暗格
        if (fogOn && this.state.fog[r][c] === 0) {
          ctx.fillStyle = "#0b0c0f";
          ctx.fillRect(x, y, cs, cs);
          continue;
        }

        if (ch === "#") {
          // 纯 2D 终端墙体：无高光边、无阴影、纯色方块
          ctx.fillStyle = "#2b303b";
          ctx.fillRect(x, y, cs, cs);
          continue;
        }

        // 通路纯色底格
        ctx.fillStyle = "#14161b";
        ctx.fillRect(x, y, cs, cs);

        // 搜索过程绘制（仅迷雾关闭时显示）
        const key = `${r},${c}`;
        if (!fogOn && this.replayPhase !== "idle") {
          if (this.replayAlgo === "BFS") {
            this._drawBfsCell(x, y, cx, cy, cs, key);
          } else {
            this._drawDfsCell(x, y, cx, cy, cs, key);
          }
        }

        // 特殊机制格与起终点（纯 2D 终端反色/单色字符格）
        if (ch === "S") {
          this._drawTermCell(x, y, cx, cy, cs, "#153322", "#4ade80", "S");
        } else if (ch === "E") {
          this._drawTermCell(x, y, cx, cy, cs, "#381a1e", "#f87171", "E");
        } else if (ch === "T") {
          this._drawTermCell(x, y, cx, cy, cs, "#342012", "#fb923c", "▲");
        } else if (ch === "P") {
          this._drawTermCell(x, y, cx, cy, cs, "#291a38", "#c084fc", "◎");
        } else if (ch === "I") {
          this._drawTermCell(x, y, cx, cy, cs, "#302914", "#facc15", "✦");
        }

        // 已探索但不在当前视野半径内：半暗纯色遮罩
        if (fogOn && this.state.fog[r][c] === 1) {
          ctx.fillStyle = "rgba(11, 12, 15, 0.64)";
          ctx.fillRect(x, y, cs, cs);
        }
      }
    }

    // 3. 最终路径高亮：荧光绿（#39ff14）重线制表符
    if (!fogOn && this.finalPathPoints.length > 0) {
      this._drawFinalPath(cs);
    }

    // 4. 对手角色（纯 2D 终端单元，无圆形与阴影）
    if (this.state.hasRemotePlayer && this.state.remotePlayer) {
      const rp = this.state.remotePlayer;
      const visible = !fogOn || (this.state.fog[rp.row] && this.state.fog[rp.row][rp.col] === 2);
      if (visible) {
        this._drawActor(rp.row, rp.col, cs, "#3d1823", "#fb7185", "◈", 0, 0);
      }
    }

    // 5. 本方角色（纯 2D 终端单元 + 边沿 2px 朝向指示条）
    if (this.state.localPlayer) {
      const lp = this.state.localPlayer;
      this._drawActor(
        lp.row,
        lp.col,
        cs,
        "#12354a",
        "#38bdf8",
        "@",
        lp.facingDr || 0,
        lp.facingDc || 0
      );
    }

    // 6. 预设像素粒子（纯查表绘制，零实时物理计算）
    if (this.presetBursts.length > 0) {
      for (const b of this.presetBursts) {
        const tracks = FXEngine.PRESET_PATHS[b.presetKey];
        if (!tracks || b.frame >= tracks[0].length) continue;
        ctx.fillStyle = b.color;
        for (let k = 0; k < tracks.length; k++) {
          const [dx, dy, sz, alpha] = tracks[k][b.frame];
          ctx.globalAlpha = alpha;
          ctx.fillRect(Math.round(b.x + dx), Math.round(b.y + dy), sz, sz);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  // BFS：占满整格的正方形前沿块 + 整格涂淡蓝色（#1c384e）
  _drawBfsCell(x, y, cx, cy, cs, key) {
    const ctx = this.ctx;
    // 前沿浪尖：占满整格的正方形纯色块
    if (this.frontierSet.has(key) && this.replayPhase === "search") {
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(x, y, cs, cs);
      return;
    }

    const vTick = this.visitedTick.get(key);
    if (vTick === undefined) return;

    // 搜索过的地方整格涂成淡蓝色（而非仅中心点）
    ctx.fillStyle = "#1c384e";
    ctx.fillRect(x, y, cs, cs);

    // 刚被探索的前 6 帧叠加占满整格的离散密度退潮块字符（█ -> ▓ -> ▒）
    if (this.replayPhase === "search") {
      const age = this.replayTick - vTick;
      if (age <= 1) {
        ctx.fillStyle = "#22d3ee";
        ctx.fillRect(x, y, cs, cs);
      } else if (age <= 4) {
        ctx.fillStyle = "#2a6f91";
        ctx.font = `700 ${Math.floor(cs * 0.95)}px Consolas, monospace`;
        ctx.fillText("▓", cx, cy);
      } else if (age <= 7) {
        ctx.fillStyle = "#235470";
        ctx.font = `700 ${Math.floor(cs * 0.95)}px Consolas, monospace`;
        ctx.fillText("▒", cx, cy);
      }
    }
  }

  // DFS：淡绿色重线制表符 + 搜索过/回溯部分改为褐色（#a86532）
  _drawDfsCell(x, y, cx, cy, cs, key) {
    const ctx = this.ctx;
    if (!this.visitedTick.has(key)) return;

    const mask = this.vineMask.get(key) || 0;
    const glyph = FXEngine.HEAVY_BOX[mask] || "╋";
    const isBrown = this.brownSet.has(key);
    const isHead =
      this.activeHead &&
      `${this.activeHead[0]},${this.activeHead[1]}` === key &&
      this.replayPhase === "search";

    if (isHead) {
      // 当前探路前沿：终端淡绿反色高亮格
      ctx.fillStyle = "#224a33";
      ctx.fillRect(x, y, cs, cs);
      ctx.fillStyle = "#bbf7d0";
    } else if (isBrown) {
      ctx.fillStyle = "#a86532";
    } else {
      ctx.fillStyle = "#86efac";
    }

    ctx.font = `700 ${Math.floor(cs * 0.94)}px Consolas, monospace`;
    ctx.fillText(glyph, cx, cy);
  }

  // 最终路径：荧光绿（#39ff14）纯 2D 重线制表符 + 暗绿单元格底
  // 起点 S 与终点 E 格不覆盖绘制，保证起终点标记在路径高亮后依然可见
  _drawFinalPath(cs) {
    const ctx = this.ctx;
    const pts = this.finalPathPoints;
    const grid = (this.state && this.state.grid) || [];
    ctx.font = `700 ${Math.floor(cs * 0.94)}px Consolas, monospace`;
    for (let i = 0; i < pts.length; i++) {
      const [pr, pc] = pts[i];
      const ch = (grid[pr] || "")[pc];
      if (ch === "S" || ch === "E") continue;

      const x = pc * cs;
      const y = pr * cs;
      ctx.fillStyle = "#143018";
      ctx.fillRect(x, y, cs, cs);

      let mask = 0;
      if (i > 0) mask |= FXEngine.dirBit(pr, pc, pts[i - 1][0], pts[i - 1][1]);
      if (i + 1 < pts.length) mask |= FXEngine.dirBit(pr, pc, pts[i + 1][0], pts[i + 1][1]);
      const glyph = FXEngine.HEAVY_BOX[mask] || "■";

      ctx.fillStyle = "#39ff14";
      ctx.fillText(glyph, x + cs / 2, y + cs / 2);
    }
  }

  _drawTermCell(x, y, cx, cy, cs, bg, fg, label) {
    const ctx = this.ctx;
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, cs, cs);
    ctx.fillStyle = fg;
    ctx.font = `700 ${Math.max(11, Math.floor(cs * 0.64))}px Consolas, monospace`;
    ctx.fillText(label, cx, cy + 0.5);
  }

  _drawActor(row, col, cs, bg, fg, glyph, facingDr, facingDc) {
    const ctx = this.ctx;
    const x = col * cs;
    const y = row * cs;
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, cs, cs);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, cs - 1, cs - 1);

    ctx.fillStyle = fg;
    ctx.font = `700 ${Math.max(12, Math.floor(cs * 0.66))}px Consolas, monospace`;
    ctx.fillText(glyph, x + cs / 2, y + cs / 2 + 0.5);

    // 纯 2D 单元格边沿 2px 朝向指示条（无圆形）
    if (facingDr !== 0 || facingDc !== 0) {
      ctx.fillStyle = "#e6e9ef";
      if (facingDr === -1) ctx.fillRect(x + 4, y + 1, cs - 8, 2);
      else if (facingDr === 1) ctx.fillRect(x + 4, y + cs - 3, cs - 8, 2);
      else if (facingDc === -1) ctx.fillRect(x + 1, y + 4, 2, cs - 8);
      else if (facingDc === 1) ctx.fillRect(x + cs - 3, y + 4, 2, cs - 8);
    }
  }
}
