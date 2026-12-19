/**
 * 成员 B：主控交互调度器（MainFrame）
 *
 * 职责：
 *   1. 管理独立起始页（#viewStart）与关卡工作区（#viewGame）的高速数据流转场切换
 *   2. 绑定顶栏下拉菜单、底边折叠图例、字符风速度滑块、BFS/DFS 对比条形图、折叠方向键
 *   3. 实现分级按钮粒子反馈（仅低频关键操作触发）与 150ms 防重入状态轮询
 *   4. 完整保留并对接 C++17 核心引擎的全部必做与扩展能力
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

  // 最近一次 BFS / DFS 实测对比缓存（用于动态绘制迷你字符条形图）
  const compareMetrics = {
    BFS: null, // { found, steps, visited, ms }
    DFS: null,
  };

  // ---------------------------------------------------------------------------
  // 视图切换（带高速数据流扫过转场）
  // ---------------------------------------------------------------------------
  function switchView(targetView, afterSwitch = null) {
    if (activeView === targetView) {
      if (afterSwitch) afterSwitch();
      return;
    }
    FXEngine.TransitionFX.play(() => {
      activeView = targetView;
      if (targetView === "game") {
        viewStart.classList.add("hidden");
        viewGame.classList.remove("hidden");
        FXEngine.AmbientBgFX.stop();
        if (currentState) panel.setState(currentState);
      } else {
        panel.clearReplay();
        viewGame.classList.add("hidden");
        viewStart.classList.remove("hidden");
        FXEngine.AmbientBgFX.start();
      }
      if (afterSwitch) afterSwitch();
    }, 360);
  }

  // ---------------------------------------------------------------------------
  // 字符条形图与 ASCII 速度条渲染工具
  // ---------------------------------------------------------------------------
  function renderAsciiSpeedBar(ms) {
    // 30ms（最快）-> 满格，150ms（最慢）-> 1格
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
    if (val === null || val === undefined || maxVal <= 0) return "·";
    const blocks = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
    const slots = 6;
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

    const maxSteps = Math.max(
      b && b.found ? b.steps : 0,
      d && d.found ? d.steps : 0
    );
    document.getElementById("cmpBfsBar").textContent =
      b && b.found ? makeMiniBar(b.steps, maxSteps) : "·";
    document.getElementById("cmpDfsBar").textContent =
      d && d.found ? makeMiniBar(d.steps, maxSteps) : "·";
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
    document.getElementById("stTime").textContent = `${Number(lp.elapsedSec || 0).toFixed(2)}s`;
    document.getElementById("stSeed").textContent = state.seed || "-";
    document.getElementById("lblTeleport").textContent = lp.teleportCharges ?? 0;
    document.getElementById("stOnline").textContent = state.onlineStatus || "单机模式";

    // 顶栏迷雾开关样式
    const btnFog = document.getElementById("btnToggleFog");
    btnFog.textContent = `[ 迷雾: ${state.fogOfWar ? "开" : "关"} ]`;
    btnFog.classList.toggle("fog-on", !!state.fogOfWar);

    // Vim 底栏模式色块 & 网络状态圆点
    const modePill = document.getElementById("stModePill");
    const netDot = document.getElementById("stNetDot");
    modePill.classList.remove("online", "fog");
    netDot.className = "net-dot";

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
      netDot.className = "net-dot error";
    }

    // 视野迷雾开启时严格禁用自动寻路演示并清除回放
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

    // 对手进度
    const oppWrap = document.getElementById("stOpponentWrap");
    if (state.hasRemotePlayer && state.remotePlayer) {
      oppWrap.classList.remove("hidden");
      document.getElementById("stOpponent").textContent =
        `${state.remotePlayer.name} (${state.remotePlayer.steps}步)`;
    } else {
      oppWrap.classList.add("hidden");
    }

    // 单机到达终点结算弹窗（所有动态文本转义防 XSS）
    const esc = Dialogs.escapeHtml;
    if (triggerDialogs && activeView === "game" && state.mode === "single" && lp.finished && !lastShownFinished) {
      lastShownFinished = true;
      const unlockedHtml =
        state.unlockedLevels && state.unlockedLevels.length
          ? `<p style="color:#34d399;">已解锁子关卡：<strong>${esc(state.unlockedLevels.join(", "))}</strong></p>`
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
    }
    if (!lp.finished) lastShownFinished = false;

    // 联机权威判胜结算弹窗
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
      FXEngine.ParticleFX.burstElement(sourceEl || document.getElementById("btnTeleport"), "#facc15", 10);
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

    // 低频关键操作：克制粒子反馈
    FXEngine.ParticleFX.burstElement(btnEl, algo === "BFS" ? "#22d3ee" : "#f59e0b", 10);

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
      `[${algo}] 正在播放${algo === "BFS" ? "海浪" : "藤蔓"}寻路：访问 ${data.visitedCount} 格，路径 ${data.pathSteps} 步（C++ 耗时 ${Number(data.elapsedMs).toFixed(2)}ms）`;
  }

  async function openLevelTreeModal() {
    const tree = await ApiBridge.getLevelTree();
    LevelTreeUI.render(tree, document.getElementById("levelTreeContainer"), async (levelId, cardEl) => {
      FXEngine.ParticleFX.burstElement(cardEl, "#34d399", 10);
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
  // 起始页菜单交互
  // ---------------------------------------------------------------------------
  const startItems = Array.from(document.querySelectorAll(".start-item"));

  function setStartFocus(idx) {
    startFocusIdx = (idx + startItems.length) % startItems.length;
    startItems.forEach((btn, i) => btn.classList.toggle("active", i === startFocusIdx));
  }

  function triggerStartAction(action, btnEl) {
    if (btnEl) FXEngine.ParticleFX.burstElement(btnEl, "#22d3ee", 10);
    if (action === "levels") {
      openLevelTreeModal();
    } else if (action === "online") {
      openOnlineModal();
    } else if (action === "rank") {
      openRankModal();
    } else if (action === "custom") {
      Dialogs.open("modalGenerator");
    }
  }

  startItems.forEach((btn, idx) => {
    btn.addEventListener("mouseenter", () => setStartFocus(idx));
    btn.addEventListener("click", () => triggerStartAction(btn.getAttribute("data-action"), btn));
  });

  document.getElementById("btnQuickEnter").addEventListener("click", (e) => {
    FXEngine.ParticleFX.burstElement(e.currentTarget, "#34d399", 10);
    switchView("game", () => {
      if (currentState) applyState(currentState, false);
    });
  });

  // ---------------------------------------------------------------------------
  // 关卡页顶栏、下拉菜单、图例浮层、折叠方向键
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
    btnExpandLegend.textContent = show ? "收起图例 ▾" : "全部 12 项 ▴";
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

  // ---------------------------------------------------------------------------
  // 回放状态、寻路与各类业务按钮绑定
  // ---------------------------------------------------------------------------
  panel.onReplayStateChange = (status, paused) => {
    const btnToggle = document.getElementById("btnReplayToggle");
    const btnStop = document.getElementById("btnReplayStop");
    if (status === "idle") {
      btnToggle.disabled = true;
      btnStop.disabled = true;
      btnToggle.textContent = "暂停";
    } else if (status === "running") {
      btnToggle.disabled = false;
      btnStop.disabled = false;
      btnToggle.textContent = paused ? "继续" : "暂停";
    } else if (status === "done") {
      btnToggle.disabled = true;
      btnStop.disabled = false;
      btnToggle.textContent = "完成";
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

  document.getElementById("btnRestart").addEventListener("click", async () => {
    panel.clearReplay();
    const res = await ApiBridge.restart();
    if (res && res.state) applyState(res.state);
  });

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
  document.getElementById("btnOpenGenerator").addEventListener("click", () => Dialogs.open("modalGenerator"));

  // 随机迷宫生成（支持手动填写种子，留空默认使用当前时间）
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
    FXEngine.ParticleFX.burstElement(btnEl, "#22d3ee", 10);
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

  // 导入文本迷宫文件（.txt）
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

  // 导出当前迷宫为 .txt 下载
  document.getElementById("btnExportMap").addEventListener("click", async () => {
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
  });

  // 保存至服务端 maps/ 目录
  document.getElementById("btnSaveMap").addEventListener("click", async () => {
    mapDropdownMenu.classList.add("hidden");
    const name = prompt("请输入文件名（仅英文字母/数字/下划线，自动附加 .txt）：", "custom_maze");
    if (!name) return;
    const res = await ApiBridge.saveMap(name);
    if (res && res.state) applyState(res.state, false);
    if (res && res.message) {
      Dialogs.showInfo("保存地图", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
    }
  });

  // 联机连接 / 断线重连 / 退出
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
    FXEngine.ParticleFX.burstElement(btnEl, "#a78bfa", 10);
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
    FXEngine.ParticleFX.burstElement(btnEl, "#22d3ee", 10);
    Dialogs.close("modalOnline");
    if (res && res.state) {
      if (activeView === "start") {
        switchView("game", () => applyState(res.state, false));
      } else {
        applyState(res.state, false);
      }
    }
  });

  document.getElementById("btnDoDisconnect").addEventListener("click", async () => {
    const res = await ApiBridge.onlineDisconnect();
    if (res && res.state) applyState(res.state, false);
    Dialogs.close("modalOnline");
  });

  // 帮助弹窗
  document.getElementById("btnOpenHelp").addEventListener("click", () => {
    Dialogs.showInfo(
      "操作与数据结构说明",
      `<p><strong>移动与道具</strong>：<code>WASD</code> / 方向键与折叠面板方向键等价；拾取 <code>✦</code>（<code>I</code>）后按 <code>SPACE</code> 沿朝向跨 2 格瞬移。</p>
       <p><strong>文本导入/导出</strong>：通过顶栏 <code>[ 地图 ▾ ]</code> 导入或导出 <code>.txt</code>（<code>#</code> 墙、空格 通路、<code>S</code> 起点、<code>E</code> 终点，及可选 <code>T/P/I</code>）。</p>
       <p><strong>随机数种子</strong>：进入关卡默认以开启时间为种子生成，可在“随机生成”中手动填写种子精确复现；通关后种子同步写入 Top10 排行榜。</p>
       <p><strong>BFS 海浪 vs DFS 藤蔓</strong>：BFS（队列）必得最短路径；DFS（显式栈）对比展示路径长度与访问量。对比表耗时为 C++17 核心纯计算耗时；视野迷雾开启时自动寻路禁用。</p>
       <p><strong>联机对战</strong>：先启动 <code>maze_server.exe</code>，两端连接同端口同步竞速，支持 30 秒断线重连与服务端权威判胜。</p>`
    );
  });

  // ---------------------------------------------------------------------------
  // 全局键盘快捷键（区分弹窗、起始页与关卡页）
  // ---------------------------------------------------------------------------
  window.addEventListener("keydown", (e) => {
    if (e.code === "Escape") {
      if (Dialogs.closeTopModal()) {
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

    if (activeView === "start") {
      if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        setStartFocus(startFocusIdx + 1);
      } else if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        setStartFocus(startFocusIdx - 1);
      } else if (e.code === "Enter") {
        e.preventDefault();
        const btn = startItems[startFocusIdx];
        if (btn) triggerStartAction(btn.getAttribute("data-action"), btn);
      } else if (["Digit1", "Digit2", "Digit3", "Digit4"].includes(e.code)) {
        const idx = Number(e.code.slice(-1)) - 1;
        setStartFocus(idx);
        const btn = startItems[idx];
        if (btn) triggerStartAction(btn.getAttribute("data-action"), btn);
      }
      return;
    }

    // 关卡页移动与 SPACE 瞬移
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
  // 初始化启动：默认停留在独立起始页，并后台预取初始状态
  // ---------------------------------------------------------------------------
  async function init() {
    document.getElementById("lblBridgeMode").textContent = ApiBridge.isMock ? "MOCK (OFFLINE)" : "LIVE (127.0.0.1)";
    FXEngine.AmbientBgFX.start();

    try {
      const st = await ApiBridge.getState();
      applyState(st, false);
    } catch (_) {
      // 忽略首次拉取异常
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
