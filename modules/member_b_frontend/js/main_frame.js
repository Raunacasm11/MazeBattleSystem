/**
 * 成员 B：主窗口交互控制器（MainFrame）
 *
 * 负责绑定菜单栏、按钮区、方向键、键盘快捷键（等价业务逻辑）、状态栏刷新、
 * BFS/DFS 对比数据展示以及联机状态轮询同步。
 */
(() => {
  const canvas = document.getElementById("mazeCanvas");
  const panel = new GamePanel(canvas);

  let currentState = null;
  let lastShownFinished = false;
  let lastShownOnlineFinished = false;
  let pollTimer = null;
  let polling = false;

  function applyState(state, triggerDialogs = true) {
    if (!state) return;
    currentState = state;
    panel.setState(state);

    document.getElementById("lblLevelTitle").textContent = state.levelName || "迷宫";
    document.getElementById("lblGraphMeta").textContent =
      `图规模: V=${state.vertexCount}, E=${state.edgeCount} (${state.rows}×${state.cols})`;
    document.getElementById("eventBanner").textContent = state.lastEvent || "准备就绪";

    const lp = state.localPlayer || {};
    document.getElementById("stSteps").textContent = lp.steps ?? 0;
    document.getElementById("stTime").textContent = `${Number(lp.elapsedSec || 0).toFixed(2)}s`;
    document.getElementById("stSeed").textContent = state.seed || "-";
    document.getElementById("lblTeleport").textContent = lp.teleportCharges ?? 0;
    document.getElementById("stOnline").textContent = state.onlineStatus || "单机模式";
    document.getElementById("btnToggleFog").textContent = `视野迷雾: ${state.fogOfWar ? "开" : "关"}`;

    // 视野迷雾开启时禁用自动寻路按钮并清除已有寻路回放，避免暴露迷宫结构
    const btnBfs = document.getElementById("btnBFS");
    const btnDfs = document.getElementById("btnDFS");
    if (state.fogOfWar) {
      btnBfs.disabled = true;
      btnDfs.disabled = true;
      btnBfs.title = "视野迷雾开启时已禁用自动寻路";
      btnDfs.title = "视野迷雾开启时已禁用自动寻路";
      if (panel.replayData) {
        panel.clearReplay();
      }
    } else {
      btnBfs.disabled = false;
      btnDfs.disabled = false;
      btnBfs.title = "";
      btnDfs.title = "";
    }

    const oppWrap = document.getElementById("stOpponentWrap");
    if (state.hasRemotePlayer && state.remotePlayer) {
      oppWrap.classList.remove("hidden");
      document.getElementById("stOpponent").textContent =
        `${state.remotePlayer.name} (${state.remotePlayer.steps} 步)`;
    } else {
      oppWrap.classList.add("hidden");
    }

    // 单机通关结算弹窗（统一转义动态文本防 XSS）
    const esc = Dialogs.escapeHtml;
    if (triggerDialogs && state.mode === "single" && lp.finished && !lastShownFinished) {
      lastShownFinished = true;
      const unlockedHtml =
        state.unlockedLevels && state.unlockedLevels.length
          ? `<p style="color:#34d399;">已解锁子关卡：<strong>${esc(state.unlockedLevels.join(", "))}</strong></p>`
          : "";
      Dialogs.showInfo(
        "已到达终点",
        `<p>关卡：<strong>${esc(state.levelName)}</strong></p>
         <p>随机种子：<strong>${esc(state.seed || "-")}</strong></p>
         <p>总步数：<strong>${Number(lp.steps || 0)}</strong> 步</p>
         <p>总用时：<strong>${Number(lp.elapsedSec || 0).toFixed(2)}</strong> 秒</p>
         <p>成绩及种子已写入 Top 10 排行榜文件。</p>
         ${unlockedHtml}`
      );
    }
    if (!lp.finished) {
      lastShownFinished = false;
    }

    // 联机权威判胜结算弹窗
    if (triggerDialogs && state.mode === "online_finished" && !lastShownOnlineFinished) {
      lastShownOnlineFinished = true;
      const iWon = state.onlineWinnerId === lp.id;
      Dialogs.showInfo(
        iWon ? "🏆 联机竞速获胜！" : "联机竞速结束",
        `<p>${esc(state.onlineResultSummary)}</p>
         <p>你的步数：<strong>${Number(lp.steps || 0)}</strong> 步</p>`
      );
    }
    if (state.mode !== "online_finished") {
      lastShownOnlineFinished = false;
    }
  }

  function resetCompareTable() {
    ["cmpBfsSteps", "cmpBfsVisited", "cmpBfsMs", "cmpDfsSteps", "cmpDfsVisited", "cmpDfsMs"].forEach(
      (id) => (document.getElementById(id).textContent = "-")
    );
  }

  async function doMove(dir) {
    const res = await ApiBridge.move(dir);
    if (res && res.state) applyState(res.state);
    if (res && !res.ok && res.message) {
      document.getElementById("eventBanner").textContent = res.message;
    }
  }

  async function doTeleport() {
    const res = await ApiBridge.teleport();
    if (res && res.state) applyState(res.state);
    if (res && res.message) {
      document.getElementById("eventBanner").textContent = res.message;
    }
  }

  async function runAutoPath(algo) {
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

    if (algo === "BFS") {
      document.getElementById("cmpBfsSteps").textContent = data.found ? data.pathSteps : "无解";
      document.getElementById("cmpBfsVisited").textContent = data.visitedCount;
      document.getElementById("cmpBfsMs").textContent = Number(data.elapsedMs).toFixed(2);
    } else {
      document.getElementById("cmpDfsSteps").textContent = data.found ? data.pathSteps : "无解";
      document.getElementById("cmpDfsVisited").textContent = data.visitedCount;
      document.getElementById("cmpDfsMs").textContent = Number(data.elapsedMs).toFixed(2);
    }

    if (!data.found) {
      Dialogs.showInfo("无可行路径", "<p>当前迷宫起点与终点不连通，无法到达终点。</p>");
    }
    panel.startReplay(data);
    document.getElementById("eventBanner").textContent =
      `正在回放 ${algo} 搜索过程：已访问 ${data.visitedCount} 格，路径 ${data.pathSteps} 步`;
  }

  // 回放按钮状态联动
  panel.onReplayStateChange = (status, paused) => {
    const btnToggle = document.getElementById("btnReplayToggle");
    const btnStop = document.getElementById("btnReplayStop");
    if (status === "idle") {
      btnToggle.disabled = true;
      btnStop.disabled = true;
      btnToggle.textContent = "暂停回放";
    } else if (status === "running") {
      btnToggle.disabled = false;
      btnStop.disabled = false;
      btnToggle.textContent = paused ? "继续回放" : "暂停回放";
    } else if (status === "done") {
      btnToggle.disabled = true;
      btnStop.disabled = false;
      btnToggle.textContent = "回放完成";
    }
  };

  // 键盘事件（与方向按钮、传送按钮等价）
  window.addEventListener("keydown", (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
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

  // 按钮绑定
  Dialogs.bindCloseButtons();

  document.querySelectorAll(".dpad-btn").forEach((btn) => {
    btn.addEventListener("click", () => doMove(btn.getAttribute("data-dir")));
  });
  document.getElementById("btnTeleport").addEventListener("click", doTeleport);

  document.getElementById("btnRestart").addEventListener("click", async () => {
    panel.clearReplay();
    const res = await ApiBridge.restart();
    if (res && res.state) applyState(res.state);
  });

  document.getElementById("btnBFS").addEventListener("click", () => runAutoPath("BFS"));
  document.getElementById("btnDFS").addEventListener("click", () => runAutoPath("DFS"));
  document.getElementById("btnReplayToggle").addEventListener("click", () => panel.togglePause());
  document.getElementById("btnReplayStop").addEventListener("click", () => panel.clearReplay());

  document.getElementById("rngSpeed").addEventListener("input", (e) => {
    const val = Number(e.target.value);
    document.getElementById("lblSpeed").textContent = val;
    panel.setFrameInterval(val);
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

  // 关卡树弹窗
  document.getElementById("btnOpenLevelTree").addEventListener("click", async () => {
    const tree = await ApiBridge.getLevelTree();
    LevelTreeUI.render(tree, document.getElementById("levelTreeContainer"), async (levelId) => {
      panel.clearReplay();
      resetCompareTable();
      const res = await ApiBridge.loadLevel(levelId);
      if (res && res.state) applyState(res.state, false);
      Dialogs.close("modalLevelTree");
    });
    Dialogs.open("modalLevelTree");
  });

  // 随机迷宫生成（支持手动填写种子，留空使用当前时间）
  document.getElementById("btnOpenGenerator").addEventListener("click", () => Dialogs.open("modalGenerator"));
  document.getElementById("btnDoGenerate").addEventListener("click", async () => {
    const algo = document.getElementById("selGenAlgo").value;
    const diff = document.getElementById("selGenDiff").value;
    const spec = document.getElementById("chkGenSpecial").checked;
    const seed = document.getElementById("inpGenSeed").value.trim();
    const res = await ApiBridge.generate(diff, algo, spec, seed);
    if (res && !res.ok) {
      Dialogs.showInfo("生成失败", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
      return;
    }
    panel.clearReplay();
    resetCompareTable();
    if (res && res.state) applyState(res.state, false);
    Dialogs.close("modalGenerator");
  });

  // 导入文本迷宫文件（.txt）
  const fileInput = document.getElementById("fileImportMap");
  document.getElementById("btnImportMap").addEventListener("click", () => {
    fileInput.value = "";
    fileInput.click();
  });
  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await ApiBridge.importMap(text, file.name);
      if (res && res.state) applyState(res.state, false);
      if (res && res.ok) {
        panel.clearReplay();
        resetCompareTable();
      } else {
        Dialogs.showInfo("导入地图失败", `<p>${Dialogs.escapeHtml((res && res.message) || "未知错误")}</p>`);
      }
    } catch (err) {
      Dialogs.showInfo("读取文件失败", `<p>${Dialogs.escapeHtml(String(err))}</p>`);
    }
  });

  // 导出当前迷宫为文本文件下载（.txt）
  document.getElementById("btnExportMap").addEventListener("click", async () => {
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
    document.getElementById("eventBanner").textContent = `已导出文本文件：${a.download}`;
  });

  // 保存当前地图
  document.getElementById("btnSaveMap").addEventListener("click", async () => {
    const name = prompt("请输入保存的地图文件名（仅英文字母/数字/下划线，自动加 .txt）：", "custom_maze");
    if (!name) return;
    const res = await ApiBridge.saveMap(name);
    if (res && res.state) applyState(res.state, false);
    if (res && res.message) Dialogs.showInfo("保存地图", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
  });

  // 联机弹窗
  const openOnline = () => {
    document.getElementById("inpSrvName").value = document.getElementById("inpPlayerName").value.trim() || "玩家";
    Dialogs.open("modalOnline");
  };
  document.getElementById("btnOpenOnline").addEventListener("click", openOnline);
  document.getElementById("btnOnlineQuick").addEventListener("click", openOnline);

  document.getElementById("btnDoConnect").addEventListener("click", async () => {
    const host = document.getElementById("inpSrvHost").value.trim() || "127.0.0.1";
    const port = Number(document.getElementById("inpSrvPort").value) || 9090;
    const name = document.getElementById("inpSrvName").value.trim() || "玩家";
    panel.clearReplay();
    const res = await ApiBridge.onlineConnect(host, port, name);
    if (res && res.state) applyState(res.state, false);
    if (res && !res.ok) {
      Dialogs.showInfo("联机失败", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
    } else {
      Dialogs.close("modalOnline");
    }
  });

  document.getElementById("btnDoReconnect").addEventListener("click", async () => {
    const host = document.getElementById("inpSrvHost").value.trim() || "127.0.0.1";
    const port = Number(document.getElementById("inpSrvPort").value) || 9090;
    const name = document.getElementById("inpSrvName").value.trim() || "玩家";
    const res = await ApiBridge.onlineReconnect(host, port, name);
    if (res && res.state) applyState(res.state, false);
    if (res && !res.ok) {
      Dialogs.showInfo("重连失败", `<p>${Dialogs.escapeHtml(res.message)}</p>`);
    } else {
      Dialogs.close("modalOnline");
    }
  });

  document.getElementById("btnDoDisconnect").addEventListener("click", async () => {
    const res = await ApiBridge.onlineDisconnect();
    if (res && res.state) applyState(res.state, false);
    Dialogs.close("modalOnline");
  });

  // 排行榜
  document.getElementById("btnOpenRank").addEventListener("click", async () => {
    const res = await ApiBridge.getRecords();
    Dialogs.renderRanking(res ? res.records : []);
    Dialogs.open("modalRank");
  });

  // 帮助
  document.getElementById("btnOpenHelp").addEventListener("click", () => {
    Dialogs.showInfo(
      "功能与操作说明",
      `<p><strong>移动控制</strong>：方向键、W/A/S/D 或右侧虚拟方向键完全等价。</p>
       <p><strong>文本导入/导出</strong>：支持导入/导出标准迷宫文本（<code>#</code> 墙、空格通路、<code>S</code> 起点、<code>E</code> 终点，及可选 <code>T/P/I</code>）。</p>
       <p><strong>随机种子</strong>：进入关卡默认以开启时间作为种子生成迷宫，也可在“随机迷宫生成”中手动指定种子复现地图；种子会同步记录至排行榜。</p>
       <p><strong>扩展机制</strong>：踩中陷阱格 <code>T</code> 步数 +3 / 用时 +2s；踩入传送门 <code>P</code> 跳转至配对端；拾取瞬移道具 <code>I</code> 后按 <code>Space</code> 沿朝向跨 2 格移动。</p>
       <p><strong>自动寻路对比</strong>：BFS（队列）求最短路径，DFS（显式栈）作对比。开启视野迷雾时自动寻路将被禁用。</p>
       <p><strong>联机对战</strong>：先启动 <code>maze_server.exe</code>，两个客户端连接同一端口即可开始同步竞速，支持 30 秒内断线重连。</p>`
    );
  });

  // 初始化与定时同步状态（刷新计时器 & 联机对手坐标）
  async function init() {
    const st = await ApiBridge.getState();
    applyState(st, false);
    if (!ApiBridge.isMock) {
      pollTimer = setInterval(async () => {
        if (polling || !currentState) return;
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
