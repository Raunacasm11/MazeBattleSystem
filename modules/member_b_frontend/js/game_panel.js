/**
 * 成员 B：迷宫画布与两阶段搜索过程动画回放面板（GamePanel）
 *
 * 严格使用定时器（setInterval，30~150ms/帧可调）逐步渲染搜索过程与最终路径，
 * 绝不阻塞主线程；同时支持径向视野迷雾、陷阱、成对传送门、道具与双人角色绘制。
 */
class GamePanel {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.state = null;

    // 搜索过程可视化状态
    this.visitedSet = new Set();
    this.frontierSet = new Set();
    this.finalPathPoints = [];
    this.replayData = null;
    this.replayPhase = "idle"; // idle | search | path | done
    this.replayIndex = 0;
    this.replayPaused = false;
    this.replayTimer = null;
    this.frameIntervalMs = 60;
    this.onReplayStateChange = null;
  }

  setState(state) {
    this.state = state;
    this.resizeCanvas();
    this.paint();
  }

  setFrameInterval(ms) {
    this.frameIntervalMs = Math.max(30, Math.min(150, ms));
    if (this.replayTimer && !this.replayPaused) {
      this._startTimer();
    }
  }

  clearReplay() {
    this._stopTimer();
    this.visitedSet.clear();
    this.frontierSet.clear();
    this.finalPathPoints = [];
    this.replayData = null;
    this.replayPhase = "idle";
    this.replayIndex = 0;
    this.replayPaused = false;
    if (this.onReplayStateChange) this.onReplayStateChange("idle", false);
    this.paint();
  }

  startReplay(searchData) {
    this.clearReplay();
    this.replayData = searchData;
    this.replayPhase = "search";
    this.replayIndex = 0;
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

  _tickReplay() {
    if (!this.replayData) {
      this._stopTimer();
      return;
    }
    if (this.replayPhase === "search") {
      const steps = this.replayData.steps || [];
      // 当大图探索步数较多时，每帧推进少量步数确保动画在数秒内流畅完成
      const batch = steps.length > 260 ? 3 : steps.length > 140 ? 2 : 1;
      for (let b = 0; b < batch && this.replayIndex < steps.length; b++) {
        const st = steps[this.replayIndex++];
        const ck = `${st.c[0]},${st.c[1]}`;
        this.frontierSet.delete(ck);
        this.visitedSet.add(ck);
        for (const f of st.f) {
          const fk = `${f[0]},${f[1]}`;
          if (!this.visitedSet.has(fk)) {
            this.frontierSet.add(fk);
          }
        }
      }
      if (this.replayIndex >= steps.length) {
        this.replayPhase = this.replayData.found ? "path" : "done";
        this.replayIndex = 0;
        if (this.replayPhase === "done") {
          this._stopTimer();
          if (this.onReplayStateChange) this.onReplayStateChange("done", false);
        }
      }
    } else if (this.replayPhase === "path") {
      const path = this.replayData.path || [];
      if (this.replayIndex < path.length) {
        this.finalPathPoints.push(path[this.replayIndex++]);
      } else {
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
    // 根据地图尺寸选择清晰的固定格子像素，窗口内自适应居中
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

    ctx.fillStyle = "#090e1a";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // 1. 绘制基础地形网格 + 特殊机关
    for (let r = 0; r < rows; r++) {
      const rowStr = grid[r];
      for (let c = 0; c < cols; c++) {
        const x = c * cs;
        const y = r * cs;
        const ch = rowStr[c];

        if (fogOn && this.state.fog[r][c] === 0) {
          ctx.fillStyle = "#030712";
          ctx.fillRect(x, y, cs, cs);
          continue;
        }

        if (ch === "#") {
          ctx.fillStyle = "#1e293b";
          ctx.fillRect(x, y, cs, cs);
          ctx.strokeStyle = "#334155";
          ctx.lineWidth = 0.6;
          ctx.strokeRect(x + 0.5, y + 0.5, cs - 1, cs - 1);
        } else {
          ctx.fillStyle = "#0f172a";
          ctx.fillRect(x, y, cs, cs);
          ctx.strokeStyle = "rgba(51,65,85,0.22)";
          ctx.lineWidth = 0.5;
          ctx.strokeRect(x, y, cs, cs);
        }

        // 搜索过程叠加染色（已访问 / 待扩展前沿）
        const key = `${r},${c}`;
        if (this.visitedSet.has(key)) {
          ctx.fillStyle = "rgba(56, 189, 248, 0.32)";
          ctx.fillRect(x + 1, y + 1, cs - 2, cs - 2);
        } else if (this.frontierSet.has(key)) {
          ctx.fillStyle = "rgba(251, 191, 36, 0.65)";
          ctx.fillRect(x + 2, y + 2, cs - 4, cs - 4);
        }

        // 特殊格渲染
        if (ch === "S") {
          this._drawBadgeCell(x, y, cs, "#16a34a", "S");
        } else if (ch === "E") {
          this._drawBadgeCell(x, y, cs, "#dc2626", "E");
        } else if (ch === "T") {
          this._drawBadgeCell(x, y, cs, "#ea580c", "T");
        } else if (ch === "P") {
          ctx.beginPath();
          ctx.arc(x + cs / 2, y + cs / 2, cs * 0.36, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(168, 85, 247, 0.85)";
          ctx.fill();
          ctx.strokeStyle = "#e9d5ff";
          ctx.lineWidth = 1.6;
          ctx.stroke();
        } else if (ch === "I") {
          ctx.fillStyle = "#eab308";
          ctx.fillRect(x + cs * 0.24, y + cs * 0.24, cs * 0.52, cs * 0.52);
          ctx.fillStyle = "#0f172a";
          ctx.font = `bold ${Math.max(10, Math.floor(cs * 0.5))}px sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("I", x + cs / 2, y + cs / 2 + 1);
        }

        // 已探索但不在当前视野内的格子叠加半暗阴影
        if (fogOn && this.state.fog[r][c] === 1) {
          ctx.fillStyle = "rgba(2, 6, 23, 0.58)";
          ctx.fillRect(x, y, cs, cs);
        }
      }
    }

    // 2. 绘制最终路径连线与节点高亮
    if (this.finalPathPoints.length > 0) {
      ctx.save();
      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = Math.max(3, cs * 0.24);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      this.finalPathPoints.forEach(([pr, pc], idx) => {
        const px = pc * cs + cs / 2;
        const py = pr * cs + cs / 2;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }

    // 3. 绘制联机对手角色（仅在非迷雾或当前视野内可见）
    if (this.state.hasRemotePlayer && this.state.remotePlayer) {
      const rp = this.state.remotePlayer;
      const visible = !fogOn || (this.state.fog[rp.row] && this.state.fog[rp.row][rp.col] === 2);
      if (visible) {
        this._drawPlayer(rp.row, rp.col, cs, "#f43f5e", "#fda4af", "敌");
      }
    }

    // 4. 绘制本方角色
    if (this.state.localPlayer) {
      const lp = this.state.localPlayer;
      this._drawPlayer(lp.row, lp.col, cs, "#38bdf8", "#e0f2fe", "我");
    }
  }

  _drawBadgeCell(x, y, cs, color, label) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.fillRect(x + 2, y + 2, cs - 4, cs - 4);
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${Math.max(10, Math.floor(cs * 0.55))}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + cs / 2, y + cs / 2 + 1);
  }

  _drawPlayer(row, col, cs, fill, border, text) {
    const ctx = this.ctx;
    const cx = col * cs + cs / 2;
    const cy = row * cs + cs / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, cs * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.shadowColor = fill;
    ctx.shadowBlur = 10;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = border;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#0f172a";
    ctx.font = `bold ${Math.max(9, Math.floor(cs * 0.45))}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, cx, cy + 0.5);
    ctx.restore();
  }
}
