/**
 * 成员 B：纯 2D 命令行风格主控交互调度器（MainFrame）
 *
 * - 起始页（#viewStart）：纯键盘操作（↑/↓、W/S、1-5、Enter），禁用鼠标交互
 * - 迷宫页（#viewGame） ：保留完整鼠标 + 键盘等价操作
 * - 视图切换：菜单 → 迷宫从右往左雷达覆写扫描（rtl）；迷宫 → 菜单从左往右扫（ltr），旧画面不发黑
 * - 粒子反馈：全量采用预设静态帧路径（零实时物理计算），且仅对低频关键操作触发
 */
(() => {
  const viewStart = document.getElementById("viewStart");
  const viewGame = document.getElementById("viewGame");
  const canvas = document.getElementById("mazeCanvas");
  const panel = new GamePanel(canvas);

  let activeView = "start"; // "start" | "game"
  let startFocusIdx = 0;
  let currentState = null;
  let lastShownFinished = false;
  let lastShownOnlineFinished = false;
  let pollTimer = null;
  let polling = false;

  // 最近一次 BFS / DFS 实测对比缓存
  const compareMetrics = {
    BFS: null, // { found, steps, visited, ms }
    DFS: null,
  };

  // ---------------------------------------------------------------------------
  // 平滑计时器（与 150ms 后端轮询解耦）
  //   严格以 C++ 后端 localPlayer.timerStarted 与 elapsedSec 为权威基准：
  //   - 未移动 / 等待开局 / 已结束时停止走时，避免未起步时数字跳动；
  //   - 开始走时后本地每 100ms 平滑刷新，偏差 >0.4s 时对齐后端基准。
  // ---------------------------------------------------------------------------
  const uiClock = { base: 0, anchor: 0, running: false };

  function currentElapsedSec() {
    if (!uiClock.running) return uiClock.base;
    return uiClock.base + (performance.now() - uiClock.anchor) / 1000;
  }

  function syncClock(elapsedSec, running) {
    const v = Number(elapsedSec) || 0;
    const isRunning = Boolean(running);
    if (!isRunning) {
      uiClock.base = v;
      uiClock.anchor = performance.now();
      uiClock.running = false;
      return;
    }
    const drift = Math.abs(currentElapsedSec() - v);
    if (!uiClock.running || v === 0 || drift > 0.4) {
      uiClock.base = v;
      uiClock.anchor = performance.now();
    }
    uiClock.running = true;
  }

  function renderClock() {
    const text = `${currentElapsedSec().toFixed(2)}s`;
    document.getElementById("stTime").textContent = text;
    document.getElementById("scoreTime").textContent = text;
  }

  setInterval(renderClock, 100);

  // ---------------------------------------------------------------------------
  // 成绩面板（同步 C++17 后端 RecordStore Top10）
  // ---------------------------------------------------------------------------
  async function refreshScorePanel() {
    let records = [];
    try {
      const res = await ApiBridge.getRecords();
      records = (res && res.records) || [];
    } catch (_) {
      records = [];
    }
    const best = records.reduce((acc, r) => {
      const sec = Number(r.elapsedSec);
      return Number.isFinite(sec) && (acc === null || sec < acc) ? sec : acc;
    }, null);
    document.getElementById("scoreBest").textContent = best === null ? "-" : `${best.toFixed(2)}s`;
    document.getElementById("scoreCount").textContent = `${records.length} 条`;
  }

  // ---------------------------------------------------------------------------
  // 双向雷达扫描覆写转场（绝不将旧画面涂黑，新画面实时覆写遮盖旧画面）
  // ---------------------------------------------------------------------------
  function switchView(targetView, prepareNewView = null) {
    if (activeView === targetView) {
      if (prepareNewView) prepareNewView();
      return;
    }

    if (targetView === "game") {
      // 从菜单进迷宫：从右往左扫（rtl）
      activeView = "game";
      if (prepareNewView) prepareNewView();
      if (currentState) panel.setState(currentState);
      FXEngine.TransitionFX.playRadarSweep(viewStart, viewGame, "rtl", () => {
        FXEngine.AmbientBgFX.stop();
      });
    } else {
      // 从迷宫返回菜单：从左往右扫（ltr）
      activeView = "start";
      if (prepareNewView) prepareNewView();
      FXEngine.AmbientBgFX.start();
      FXEngine.TransitionFX.playRadarSweep(viewGame, viewStart, "ltr", () => {
        panel.clearReplay();
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 字符风速度条 & 耗时后置迷你字符条
  // ---------------------------------------------------------------------------
  function renderAsciiSpeedBar(ms) {
    const ratio = (150 - ms) / (150 - 30);
    const filled = Math.max(1, Math.min(10, Math.round(ratio * 9) + 1));
    const bar = "█".repeat(filled) + "░".repeat(10 - filled);
    document.getElementById("lblSpeedAscii").textContent = `[${bar}]`;
    document.getElementById("lblSpeed").textContent = `${ms}ms`;
    const perfBadge = document.getElementById("lblPerfBadge");
    if (ms <= 40) perfBadge.classList.remove("hidden");
    else perfBadge.classList.add("hidden");
  }

  function makeMiniBar(val, maxVal) {
    if (val === null || val === undefined || maxVal <= 0) return "";
    const blocks = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
    const slots = 5;
    const scaled = Math.max(0.4, (val / maxVal) * slots);
    const full = Math.floor(scaled);
    const frac = scaled - full;
    let out = "▇".repeat(Math.min(slots, full));
    if (full < slots && frac > 0.15) {
      out += blocks[Math.min(blocks.length - 1, Math.floor(frac * blocks.length))];
    }
    return out || "▁";
  }

  function updateCompareTable() {
    const b = compareMetrics.BFS;
    const d = compareMetrics.DFS;

    document.getElementById("cmpBfsSteps").textContent = b ? (b.found ? b.steps : "无解") : "-";
    document.getElementById("cmpBfsVisited").textContent = b ? b.visited : "-";
    document.getElementById("cmpBfsMs").textContent = b ? Number(b.ms).toFixed(2) : "-";

    document.getElementById("cmpDfsSteps").textContent = d ? (d.found ? d.steps : "无解") : "-";
    document.getElementById("cmpDfsVisited").textContent = d ? d.visited : "-";
    document.getElementById("cmpDfsMs").textContent = d ? Number(d.ms).toFixed(2) : "-";

    const maxMs = Math.max(
      b ? Number(b.ms || 0) : 0,
      d ? Number(d.ms || 0) : 0
    );
    document.getElementById("cmpBfsBar").textContent =
      b ? makeMiniBar(Number(b.ms || 0), maxMs) : "";
    document.getElementById("cmpDfsBar").textContent =
      d ? makeMiniBar(Number(d.ms || 0), maxMs) : "";
  }

  function resetCompareTable() {
    compareMetrics.BFS = null;
    compareMetrics.DFS = null;
    updateCompareTable();
  }

  // ---------------------------------------------------------------------------
  // 状态同步到关卡页 UI
  // ---------------------------------------------------------------------------
  function applyState(state, triggerDialogs = true) {
    if (!state) return;
    currentState = state;
    if (activeView === "game") {
      panel.setState(state);
    }

    document.getElementById("lblLevelTitle").textContent = state.levelName || "迷宫";
    document.getElementById("lblGraphMeta").textContent =
      `V=${state.vertexCount} E=${state.edgeCount} · ${state.rows}×${state.cols}`;
    document.getElementById("eventBanner").textContent = state.lastEvent || "就绪";

    const lp = state.localPlayer || {};
    document.getElementById("stSteps").textContent = lp.steps ?? 0;
    document.getElementById("scoreSteps").textContent = lp.steps ?? 0;
    const clockRunning =
      Boolean(lp.timerStarted) &&
      !lp.finished &&
      state.mode !== "online_waiting" &&
      state.mode !== "online_finished";
    syncClock(lp.elapsedSec, clockRunning);
    renderClock();
    document.getElementById("stSeed").textContent = state.seed || "-";
    document.getElementById("lblTeleport").textContent = lp.teleportCharges ?? 0;
    document.getElementById("stOnline").textContent = state.onlineStatus || "单机模式";
    document.getElementById("lblMenuNetState").textContent = `联机：${state.onlineStatus || "未连接"}`;

    const btnFog = document.getElementById("btnToggleFog");
    btnFog.textContent = `[ 迷雾: ${state.fogOfWar ? "开" : "关"} ]`;
    btnFog.classList.toggle("fog-on", !!state.fogOfWar);

    // Vim 底栏模式块 & 状态方块字符
    const modePill = document.getElementById("stModePill");
    const netDot = document.getElementById("stNetDot");
    modePill.classList.remove("online", "fog");
    netDot.className = "net-glyph";

    if (state.mode === "online_racing") {
      modePill.textContent = "ONLINE";
      modePill.classList.add("online");
      netDot.classList.add("racing");
    } else if (state.mode === "online_waiting") {
      modePill.textContent = "WAIT";
      modePill.classList.add("online");
      netDot.classList.add("waiting");
    } else if (state.mode === "online_finished") {
      modePill.textContent = "DONE";
      modePill.classList.add("online");
      netDot.classList.add("racing");
    } else if (state.fogOfWar) {
      modePill.textContent = "FOG";
      modePill.classList.add("fog");
      netDot.classList.add("idle");
    } else {
      modePill.textContent = "SINGLE";
      netDot.classList.add("idle");
    }
    if ((state.onlineStatus || "").includes("中断") || (state.onlineStatus || "").includes("错误")) {
      netDot.className = "net-glyph error";
    }

    // 视野迷雾开启时严格禁用自动寻路
    const btnBfs = document.getElementById("btnBFS");
    const btnDfs = document.getElementById("btnDFS");
    const fogHint = document.getElementById("fogDisableHint");
    if (state.fogOfWar) {
      btnBfs.disabled = true;
      btnDfs.disabled = true;
      btnBfs.title = "视野迷雾开启时已禁用自动寻路";
      btnDfs.title = "视野迷雾开启时已禁用自动寻路";
      fogHint.classList.remove("hidden");
      if (panel.replayData) panel.clearReplay();
    } else {
      btnBfs.disabled = false;
      btnDfs.disabled = false;
      btnBfs.title = "";
      btnDfs.title = "";
      fogHint.classList.add("hidden");
    }

    const oppWrap = document.getElementById("stOpponentWrap");
    if (state.hasRemotePlayer && state.remotePlayer) {
      oppWrap.classList.remove("hidden");
      const rp = state.remotePlayer;
      const cell = Number.isFinite(rp.row) && Number.isFinite(rp.col) ? ` @(${rp.row},${rp.col})` : "";
      document.getElementById("stOpponent").textContent =
        `${rp.name || "对手"} ${Number(rp.steps || 0)}步${cell}`;
    } else {
      oppWrap.classList.add("hidden");
    }

    // 单机到达终点弹窗（XSS 转义）
    const esc = Dialogs.escapeHtml;
    if (triggerDialogs && activeView === "game" && state.mode === "single" && lp.finished && !lastShownFinished) {
      lastShownFinished = true;
      const unlockedHtml =
        state.unlockedLevels && state.unlockedLevels.length
          ? `<p style="color:#4ade80;">已解锁子关卡：<strong>${esc(state.unlockedLevels.join(", "))}</strong></p>`
          : "";
      Dialogs.showInfo(
        "已到达终点",
        `<p>关卡：<strong>${esc(state.levelName)}</strong></p>
         <p>随机种子：<strong class="num-mono">${esc(state.seed || "-")}</strong></p>
         <p>总步数：<strong class="num-mono">${Number(lp.steps || 0)}</strong> 步</p>
         <p>总用时：<strong class="num-mono">${Number(lp.elapsedSec || 0).toFixed(2)}</strong> 秒</p>
         <p>成绩与种子已写入顺序表排行榜文件。</p>
         ${unlockedHtml}`
      );
      refreshScorePanel();
    }
    if (!lp.finished) lastShownFinished = false;

    // 联机权威判胜弹窗
    if (triggerDialogs && activeView === "game" && state.mode === "online_finished" && !lastShownOnlineFinished) {
      lastShownOnlineFinished = true;
      const iWon = state.onlineWinnerId === lp.id;
      Dialogs.showInfo(
        iWon ? "联机竞速获胜" : "联机竞速结束",
        `<p>${esc(state.onlineResultSummary)}</p>
         <p>你的步数：<strong class="num-mono">${Number(lp.steps || 0)}</strong> 步</p>`
      );
    }
    if (state.mode !== "online_finished") lastShownOnlineFinished = false;
  }

  // ---------------------------------------------------------------------------
  // 核心游戏操作
  // ---------------------------------------------------------------------------
  async function doMove(dir) {
    const res = await ApiBridge.move(dir);
    if (res && res.state) applyState(res.state);
    if (res && !res.ok && res.message) {
      document.getElementById("eventBanner").textContent = res.message;
    }
  }

  async function doTeleport(sourceEl = null) {
    const res = await ApiBridge.teleport();
    if (res && res.state) applyState(res.state);
    if (res && res.ok) {
      FXEngine.ParticleFX.burstElement(sourceEl || document.getElementById("btnTeleport"), "#facc15");
    }
    if (res && res.message) {
      document.getElementById("eventBanner").textContent = res.message;
    }
  }

  async function runAutoPath(algo, btnEl) {
    if (currentState && currentState.fogOfWar) {
      document.getElementById("eventBanner").textContent = "视野迷雾开启时已禁用自动寻路算法演示";
      return;
    }
    const data = await ApiBridge.pathfind(algo);
    if (!data || !data.ok) {
      if (data && data.message) {
        document.getElementById("eventBanner").textContent = data.message;
        Dialogs.showInfo("无法执行自动寻路", `<p>${Dialogs.escapeHtml(data.message)}</p>`);
      }
      return;
    }

    FXEngine.ParticleFX.burstElement(btnEl, algo === "BFS" ? "#38bdf8" : "#86efac");

    compareMetrics[algo] = {
      found: !!data.found,
      steps: data.pathSteps,
      visited: data.visitedCount,
      ms: data.elapsedMs,
    };
    updateCompareTable();

    if (!data.found) {
      Dialogs.showInfo("无可行路径", "<p>当前迷宫起点与终点不连通，无法到达终点。</p>");
    }
    panel.startReplay(data);
    document.getElementById("eventBanner").textContent =
      `[${algo}] 正在回放寻路：访问 ${data.visitedCount} 格，路径 ${data.pathSteps} 步（核心耗时 ${Number(data.elapsedMs).toFixed(2)}ms）`;
  }

  async function openLevelTreeModal() {
    const tree = await ApiBridge.getLevelTree();
    LevelTreeUI.render(tree, document.getElementById("levelTreeContainer"), async (levelId, cardEl) => {
      FXEngine.ParticleFX.burstElement(cardEl, "#39ff14");
      panel.clearReplay();
      resetCompareTable();
      const res = await ApiBridge.loadLevel(levelId);
      Dialogs.close("modalLevelTree");
      if (res && res.state) {
        if (activeView === "start") {
          switchView("game", () => applyState(res.state, false));
        } else {
          applyState(res.state, false);
        }
      } else if (res && !res.ok) {
        Dialogs.showInfo("加载关卡失败", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
      }
    });
    Dialogs.open("modalLevelTree");
  }

  async function openRankModal() {
    const res = await ApiBridge.getRecords();
    Dialogs.renderRanking(res ? res.records : []);
    Dialogs.open("modalRank");
  }

  function openOnlineModal() {
    document.getElementById("inpSrvName").value =
      document.getElementById("inpPlayerName").value.trim() || "用户A";
    Dialogs.open("modalOnline");
  }

  // ---------------------------------------------------------------------------
  // 起始页纯键盘菜单（不绑定鼠标事件）
  // ---------------------------------------------------------------------------
  const startItems = Array.from(document.querySelectorAll(".start-item"));

  function setStartFocus(idx) {
    startFocusIdx = (idx + startItems.length) % startItems.length;
    startItems.forEach((el, i) => el.classList.toggle("active", i === startFocusIdx));
  }

  function triggerStartAction(action, itemEl) {
    if (itemEl) FXEngine.ParticleFX.burstElement(itemEl, "#38bdf8");
    if (action === "levels") {
      openLevelTreeModal();
    } else if (action === "online") {
      openOnlineModal();
    } else if (action === "rank") {
      openRankModal();
    } else if (action === "custom") {
      Dialogs.open("modalGenerator");
    } else if (action === "quick") {
      switchView("game", () => {
        if (currentState) applyState(currentState, false);
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 关卡页鼠标 + 键盘操作绑定
  // ---------------------------------------------------------------------------
  document.getElementById("btnBackToStart").addEventListener("click", () => {
    switchView("start");
  });

  // 地图下拉菜单
  const mapMenuWrap = document.getElementById("mapMenuWrap");
  const mapDropdownMenu = document.getElementById("mapDropdownMenu");
  document.getElementById("btnMapDropdown").addEventListener("click", (e) => {
    e.stopPropagation();
    mapDropdownMenu.classList.toggle("hidden");
  });
  document.addEventListener("click", (e) => {
    if (!mapMenuWrap.contains(e.target)) {
      mapDropdownMenu.classList.add("hidden");
    }
  });

  // 底边图例条（悬停展开 + 点击锁定切换）
  const legendBarWrap = document.getElementById("legendBarWrap");
  const legendPopover = document.getElementById("legendPopover");
  const btnExpandLegend = document.getElementById("btnExpandLegend");
  let legendPinned = false;

  function setLegendVisible(show) {
    legendPopover.classList.toggle("hidden", !show);
    btnExpandLegend.textContent = show ? "[收起图例 ▾]" : "[全部 12 项 ▴]";
  }

  legendBarWrap.addEventListener("mouseenter", () => {
    if (!legendPinned) setLegendVisible(true);
  });
  legendBarWrap.addEventListener("mouseleave", () => {
    if (!legendPinned) setLegendVisible(false);
  });
  btnExpandLegend.addEventListener("click", (e) => {
    e.stopPropagation();
    legendPinned = !legendPinned;
    setLegendVisible(legendPinned);
  });

  // 可折叠等价鼠标方向键
  const btnToggleDpad = document.getElementById("btnToggleDpad");
  const dpadBody = document.getElementById("dpadBody");
  btnToggleDpad.addEventListener("click", () => {
    const collapsed = dpadBody.classList.toggle("hidden");
    btnToggleDpad.textContent = collapsed
      ? "▸ 展开鼠标方向键（等价 WASD）"
      : "▾ 收起鼠标方向键（等价 WASD）";
  });

  // 回放控制联动
  panel.onReplayStateChange = (status, paused) => {
    const btnToggle = document.getElementById("btnReplayToggle");
    const btnStop = document.getElementById("btnReplayStop");
    if (status === "idle") {
      btnToggle.disabled = true;
      btnStop.disabled = true;
      btnToggle.textContent = "[ 暂停 ]";
    } else if (status === "running") {
      btnToggle.disabled = false;
      btnStop.disabled = false;
      btnToggle.textContent = paused ? "[ 继续 ]" : "[ 暂停 ]";
    } else if (status === "done") {
      btnToggle.disabled = true;
      btnStop.disabled = false;
      btnToggle.textContent = "[ 完成 ]";
    }
  };

  Dialogs.bindCloseButtons();

  document.querySelectorAll(".dpad-btn").forEach((btn) => {
    btn.addEventListener("click", () => doMove(btn.getAttribute("data-dir")));
  });

  document.getElementById("btnTeleport").addEventListener("click", (e) => doTeleport(e.currentTarget));
  document.getElementById("btnBFS").addEventListener("click", (e) => runAutoPath("BFS", e.currentTarget));
  document.getElementById("btnDFS").addEventListener("click", (e) => runAutoPath("DFS", e.currentTarget));
  document.getElementById("btnReplayToggle").addEventListener("click", () => panel.togglePause());
  document.getElementById("btnReplayStop").addEventListener("click", () => panel.clearReplay());

  const rngSpeed = document.getElementById("rngSpeed");
  renderAsciiSpeedBar(Number(rngSpeed.value));
  rngSpeed.addEventListener("input", (e) => {
    const val = Number(e.target.value);
    renderAsciiSpeedBar(val);
    panel.setFrameInterval(val);
  });

  // 重新开始（按钮与「关卡」菜单共用同一实现）
  async function doRestart() {
    panel.clearReplay();
    resetCompareTable();
    const res = await ApiBridge.restart();
    if (res && res.state) applyState(res.state);
    if (res && !res.ok && res.message) {
      document.getElementById("eventBanner").textContent = res.message;
    }
    refreshScorePanel();
  }
  document.getElementById("btnRestart").addEventListener("click", doRestart);

  document.getElementById("btnSaveName").addEventListener("click", async () => {
    const name = document.getElementById("inpPlayerName").value.trim();
    if (!name) return;
    const res = await ApiBridge.setPlayerName(name);
    if (res && res.state) applyState(res.state, false);
  });

  document.getElementById("btnToggleFog").addEventListener("click", async () => {
    const next = !(currentState && currentState.fogOfWar);
    const res = await ApiBridge.setFog(next);
    if (res && res.state) applyState(res.state, false);
  });

  document.getElementById("btnGameLevelTree").addEventListener("click", openLevelTreeModal);
  document.getElementById("btnGameRank").addEventListener("click", openRankModal);
  document.getElementById("btnOnlineQuick").addEventListener("click", openOnlineModal);
  // 随机生成弹窗（顶栏按钮与「关卡」菜单共用）
  function openGeneratorModal() {
    Dialogs.open("modalGenerator");
  }
  document.getElementById("btnOpenGenerator").addEventListener("click", openGeneratorModal);

  // 随机迷宫生成
  document.getElementById("btnDoGenerate").addEventListener("click", async (e) => {
    const btnEl = e.currentTarget;
    const algo = document.getElementById("selGenAlgo").value;
    const diff = document.getElementById("selGenDiff").value;
    const spec = document.getElementById("chkGenSpecial").checked;
    const seed = document.getElementById("inpGenSeed").value.trim();

    const res = await ApiBridge.generate(diff, algo, spec, seed);
    if (res && !res.ok) {
      Dialogs.showInfo("生成失败", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
      return;
    }
    FXEngine.ParticleFX.burstElement(btnEl, "#38bdf8");
    panel.clearReplay();
    resetCompareTable();
    Dialogs.close("modalGenerator");
    if (res && res.state) {
      if (activeView === "start") {
        switchView("game", () => applyState(res.state, false));
      } else {
        applyState(res.state, false);
      }
    }
  });

  // 导入文本地图 (.txt)
  const fileInput = document.getElementById("fileImportMap");
  function triggerImportPicker() {
    mapDropdownMenu.classList.add("hidden");
    fileInput.value = "";
    fileInput.click();
  }
  document.getElementById("btnImportMap").addEventListener("click", triggerImportPicker);
  document.getElementById("btnModalImportTxt").addEventListener("click", triggerImportPicker);

  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await ApiBridge.importMap(text, file.name);
      if (res && res.ok) {
        panel.clearReplay();
        resetCompareTable();
        Dialogs.close("modalGenerator");
        if (res.state) {
          if (activeView === "start") {
            switchView("game", () => applyState(res.state, false));
          } else {
            applyState(res.state, false);
          }
        }
      } else {
        Dialogs.showInfo(
          "导入地图失败",
          `<p>${Dialogs.escapeHtml((res && res.message) || "文本格式不符合迷宫规范")}</p>`
        );
      }
    } catch (err) {
      Dialogs.showInfo("读取文件失败", `<p>${Dialogs.escapeHtml(String(err))}</p>`);
    }
  });

  // 导出文本地图 (.txt)
  async function doExportMap() {
    mapDropdownMenu.classList.add("hidden");
    const res = await ApiBridge.exportMap();
    if (!res || !res.ok) {
      Dialogs.showInfo("导出失败", `<p>${Dialogs.escapeHtml((res && res.message) || "导出失败")}</p>`);
      return;
    }
    const blob = new Blob([res.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename || "maze_export.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    document.getElementById("eventBanner").textContent = `已导出文本地图：${a.download}`;
  }
  document.getElementById("btnExportMap").addEventListener("click", doExportMap);

  // 保存至 maps/
  async function doSaveMap() {
    mapDropdownMenu.classList.add("hidden");
    const name = prompt("请输入文件名（仅英文字母/数字/下划线，自动附加 .txt）：", "custom_maze");
    if (!name) return;
    const res = await ApiBridge.saveMap(name);
    if (res && res.state) applyState(res.state, false);
    if (res && res.message) {
      Dialogs.showInfo("保存地图", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
    }
  }
  document.getElementById("btnSaveMap").addEventListener("click", doSaveMap);

  // 联机连接 / 重连 / 退出
  document.getElementById("btnDoConnect").addEventListener("click", async (e) => {
    const btnEl = e.currentTarget;
    const host = document.getElementById("inpSrvHost").value.trim() || "127.0.0.1";
    const port = Number(document.getElementById("inpSrvPort").value) || 9090;
    const name = document.getElementById("inpSrvName").value.trim() || "用户A";
    const res = await ApiBridge.onlineConnect(host, port, name);
    if (res && !res.ok) {
      Dialogs.showInfo("联机失败", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
      return;
    }
    FXEngine.ParticleFX.burstElement(btnEl, "#a78bfa");
    panel.clearReplay();
    Dialogs.close("modalOnline");
    if (res && res.state) {
      if (activeView === "start") {
        switchView("game", () => applyState(res.state, false));
      } else {
        applyState(res.state, false);
      }
    }
  });

  document.getElementById("btnDoReconnect").addEventListener("click", async (e) => {
    const btnEl = e.currentTarget;
    const host = document.getElementById("inpSrvHost").value.trim() || "127.0.0.1";
    const port = Number(document.getElementById("inpSrvPort").value) || 9090;
    const name = document.getElementById("inpSrvName").value.trim() || "用户A";
    const res = await ApiBridge.onlineReconnect(host, port, name);
    if (res && !res.ok) {
      Dialogs.showInfo("重连失败", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
      return;
    }
    FXEngine.ParticleFX.burstElement(btnEl, "#38bdf8");
    Dialogs.close("modalOnline");
    if (res && res.state) {
      if (activeView === "start") {
        switchView("game", () => applyState(res.state, false));
      } else {
        applyState(res.state, false);
      }
    }
  });

  async function doOnlineDisconnect() {
    const res = await ApiBridge.onlineDisconnect();
    if (res && res.state) applyState(res.state, false);
    Dialogs.close("modalOnline");
  }
  document.getElementById("btnDoDisconnect").addEventListener("click", doOnlineDisconnect);

  // 帮助弹窗（按钮与「帮助」菜单共用）
  function openHelp() {
    Dialogs.showInfo(
      "操作与数据结构说明",
      `<p><strong>移动与道具</strong>：<code>WASD</code> / 方向键与折叠面板方向键等价；拾取 <code>✦</code>（<code>I</code>）后按 <code>SPACE</code> 沿朝向跨 2 格瞬移。</p>
       <p><strong>文本导入/导出</strong>：通过顶栏 <code>[ 地图 ▾ ]</code> 或「关卡」菜单导入或导出 <code>.txt</code>（<code>#</code> 墙、空格 通路、<code>S</code> 起点、<code>E</code> 终点，及可选 <code>T/P/I</code>）。</p>
       <p><strong>随机数种子</strong>：进入关卡默认以开启时间为种子生成，可在“随机生成”中手动填写种子复现；种子会同步记录至 Top10 排行榜。</p>
       <p><strong>BFS vs DFS 寻路</strong>：BFS（队列）求最短路径，已探索格呈淡蓝色；DFS（显式栈）活枝呈淡绿色、回溯已过分支呈褐色；最终路径统一高亮荧光绿。对比表耗时为 C++17 核心纯计算耗时；视野迷雾开启时自动寻路禁用。</p>
       <p><strong>联机对战</strong>：先启动 <code>maze_server.exe</code>，两端连接同端口同步竞速，支持 30 秒断线重连与服务端权威判胜。</p>
       <p><strong>菜单栏快捷键</strong>：<code>Alt+1</code> 关卡、<code>Alt+2</code> 联机、<code>Alt+3</code> 帮助，<code>↑/↓</code> 选择，<code>Enter</code> 执行，<code>Esc</code> 收起。</p>`
    );
  }
  document.getElementById("btnOpenHelp").addEventListener("click", openHelp);

  function openAbout() {
    Dialogs.showInfo(
      "关于本系统",
      `<p><strong>迷宫闯关对战系统</strong> v1.1.0 · 数据结构课程设计</p>
       <p>核心特征：本系统强依赖 C++17 底层引擎（<code>MazeMap</code>、<code>BFSFinder</code>、<code>DFSFinder</code>、<code>LevelTree</code>、<code>RecordStore</code>、<code>GameServer</code>/<code>NetClient</code>），通过本地 HTTP 桥接向 HTML5 Canvas 前端提供状态与算法结果。</p>
       <p>界面层仅负责绘制、交互与回放，不实现寻路算法、不持有核心数据结构、不参与胜负判定。</p>`
    );
  }

  function openLegend() {
    legendPinned = true;
    setLegendVisible(true);
  }

  // ---------------------------------------------------------------------------
  // 菜单栏：关卡 / 联机 / 帮助
  //   菜单项与按钮共用同一批命名处理函数；
  //   支持鼠标、Alt+1/2/3、↑/↓ 切换焦点、Enter/Space 执行、Esc 收起。
  // ---------------------------------------------------------------------------
  const menuRoots = Array.from(document.querySelectorAll(".menu-root"));
  const MENU_SHORTCUT = { Digit1: 0, Digit2: 1, Digit3: 2 };

  const menuHandlers = {
    levelTree: () => openLevelTreeModal(),
    restart: () => doRestart(),
    generator: () => openGeneratorModal(),
    importMap: () => triggerImportPicker(),
    exportMap: () => doExportMap(),
    saveMap: () => doSaveMap(),
    onlineJoin: () => openOnlineModal(),
    onlineReconnect: () => {
      openOnlineModal();
      const btn = document.getElementById("btnDoReconnect");
      if (btn) btn.focus();
    },
    onlineLeave: () => doOnlineDisconnect(),
    help: () => openHelp(),
    legend: () => openLegend(),
    about: () => openAbout(),
  };

  function closeMenus() {
    menuRoots.forEach((root) => {
      root.classList.remove("open");
      const panelEl = root.querySelector(".menu-panel");
      if (panelEl) panelEl.classList.add("hidden");
    });
    const active = document.activeElement;
    if (active && active.classList && active.classList.contains("menu-item")) active.blur();
  }

  function openMenu(index) {
    closeMenus();
    const root = menuRoots[index];
    if (!root) return;
    root.classList.add("open");
    const panelEl = root.querySelector(".menu-panel");
    if (panelEl) panelEl.classList.remove("hidden");
  }

  function anyMenuOpen() {
    return menuRoots.some((root) => root.classList.contains("open"));
  }

  menuRoots.forEach((root, index) => {
    const title = root.querySelector(".menu-title");
    const panelEl = root.querySelector(".menu-panel");

    title.addEventListener("click", (e) => {
      e.stopPropagation();
      if (root.classList.contains("open")) closeMenus();
      else openMenu(index);
    });

    title.addEventListener("mouseenter", () => {
      if (anyMenuOpen() && !root.classList.contains("open")) openMenu(index);
    });

    panelEl.addEventListener("click", (e) => {
      const item = e.target.closest(".menu-item");
      if (!item) return;
      e.stopPropagation();
      const handler = menuHandlers[item.getAttribute("data-action")];
      closeMenus();
      if (handler) handler();
    });
  });

  document.addEventListener("click", () => closeMenus());

  document.getElementById("btnScoreRank").addEventListener("click", openRankModal);

  // ---------------------------------------------------------------------------
  // 全局键盘快捷键（起始页纯键盘导航 + 关卡页移动与控制 + 菜单栏助记键）
  // ---------------------------------------------------------------------------
  window.addEventListener("keydown", (e) => {
    if (e.code === "Escape") {
      if (Dialogs.closeTopModal()) {
        e.preventDefault();
        return;
      }
      if (anyMenuOpen()) {
        closeMenus();
        e.preventDefault();
        return;
      }
      if (!mapDropdownMenu.classList.contains("hidden")) {
        mapDropdownMenu.classList.add("hidden");
        return;
      }
      if (activeView === "game") {
        e.preventDefault();
        switchView("start");
      }
      return;
    }

    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
    if (Dialogs.hasOpenModal()) return;

    // 菜单栏助记键：Alt+1 / Alt+2 / Alt+3 直接展开「关卡 / 联机 / 帮助」
    if (e.altKey && MENU_SHORTCUT[e.code] !== undefined && activeView === "game") {
      e.preventDefault();
      openMenu(MENU_SHORTCUT[e.code]);
      const firstItem = menuRoots[MENU_SHORTCUT[e.code]].querySelector(".menu-item");
      if (firstItem) firstItem.focus();
      return;
    }

    // 菜单展开时：↑/↓ 切换焦点，Enter/Space 直接执行当前菜单项（避免先关闭菜单吞掉点击事件）
    if (anyMenuOpen()) {
      const openRoot = menuRoots.find((r) => r.classList.contains("open"));
      const items = Array.from(openRoot.querySelectorAll(".menu-item"));
      if (e.code === "ArrowDown" || e.code === "ArrowUp") {
        e.preventDefault();
        const cur = items.indexOf(document.activeElement);
        const step = e.code === "ArrowDown" ? 1 : -1;
        items[(cur + step + items.length) % items.length].focus();
        return;
      }
      if (e.code === "Enter" || e.code === "Space") {
        const focused = document.activeElement;
        if (focused && items.includes(focused)) {
          e.preventDefault();
          const handler = menuHandlers[focused.getAttribute("data-action")];
          closeMenus();
          if (handler) handler();
          return;
        }
      }
      closeMenus();
    }

    if (activeView === "start") {
      if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        setStartFocus(startFocusIdx + 1);
      } else if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        setStartFocus(startFocusIdx - 1);
      } else if (e.code === "Enter") {
        e.preventDefault();
        const el = startItems[startFocusIdx];
        if (el) triggerStartAction(el.getAttribute("data-action"), el);
      } else if (["Digit1", "Digit2", "Digit3", "Digit4", "Digit5"].includes(e.code)) {
        const idx = Number(e.code.slice(-1)) - 1;
        setStartFocus(idx);
        const el = startItems[idx];
        if (el) triggerStartAction(el.getAttribute("data-action"), el);
      }
      return;
    }

    const keyMap = {
      ArrowUp: "up",
      KeyW: "up",
      ArrowDown: "down",
      KeyS: "down",
      ArrowLeft: "left",
      KeyA: "left",
      ArrowRight: "right",
      KeyD: "right",
    };
    if (keyMap[e.code]) {
      e.preventDefault();
      doMove(keyMap[e.code]);
    } else if (e.code === "Space") {
      e.preventDefault();
      doTeleport();
    }
  });

  // ---------------------------------------------------------------------------
  // 初始化启动
  // ---------------------------------------------------------------------------
  async function init() {
    FXEngine.renderDiscreteAsciiLogo(document.getElementById("asciiLogo"));
    document.getElementById("lblBridgeMode").textContent = ApiBridge.isMock
      ? "MOCK"
      : "LIVE 127.0.0.1";
    FXEngine.AmbientBgFX.start();

    try {
      const st = await ApiBridge.getState();
      applyState(st, false);
    } catch (_) {
      // 忽略首次拉取异常
    }

    refreshScorePanel();

    // 绘制区尺寸变化（窗口缩放）时重算整数格子边长，保证迷宫始终完整可见
    const stageHost = document.querySelector(".canvas-inner");
    if (stageHost && typeof ResizeObserver !== "undefined") {
      let pending = 0;
      const ro = new ResizeObserver(() => {
        if (pending) return;
        pending = requestAnimationFrame(() => {
          pending = 0;
          if (!currentState) return;
          panel.resizeCanvas();
          panel.paint();
        });
      });
      ro.observe(stageHost);
    }

    if (!ApiBridge.isMock) {
      pollTimer = setInterval(async () => {
        if (polling || !currentState || activeView !== "game") return;
        const needPoll =
          currentState.mode !== "single" ||
          (currentState.localPlayer && !currentState.localPlayer.finished);
        if (!needPoll) return;
        polling = true;
        try {
          const fresh = await ApiBridge.getState();
          applyState(fresh, true);
        } catch (_) {
          // 忽略偶发轮询异常
        } finally {
          polling = false;
        }
      }, 150);
    }
  }

  init();
})();
