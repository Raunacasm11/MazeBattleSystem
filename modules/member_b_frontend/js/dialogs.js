/**
 * 成员 B：弹窗、排行榜渲染与 XSS 转义模块（Dialogs）
 */
const Dialogs = (() => {
  const MODAL_IDS = ["modalResult", "modalLevelTree", "modalGenerator", "modalOnline", "modalRank"];

  function open(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove("hidden");
  }

  function close(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  }

  function hasOpenModal() {
    return MODAL_IDS.some((id) => {
      const el = document.getElementById(id);
      return el && !el.classList.contains("hidden");
    });
  }

  function closeTopModal() {
    for (const id of MODAL_IDS) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains("hidden")) {
        el.classList.add("hidden");
        return true;
      }
    }
    return false;
  }

  function showInfo(title, htmlContent) {
    document.getElementById("resTitle").textContent = `┌─ ${title} ─┐`;
    document.getElementById("resBody").innerHTML = htmlContent;
    open("modalResult");
  }

  function renderRanking(records) {
    const tbody = document.getElementById("rankTbody");
    tbody.innerHTML = "";
    if (!records || records.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="7" style="padding:18px;color:#6f7787;">暂无历史记录</td></tr>';
      return;
    }
    records.forEach((r) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="num-mono"><strong>#${Number(r.rank || 0)}</strong></td>
        <td>${escapeHtml(r.playerName)}</td>
        <td>${escapeHtml(r.levelName)}</td>
        <td class="num-mono" style="color:#a2a9b8;">${escapeHtml(r.seed || "-")}</td>
        <td class="num-mono">${Number(r.steps || 0)}</td>
        <td class="num-mono"><strong>${Number(r.elapsedSec || 0).toFixed(2)}</strong></td>
        <td class="num-mono" style="color:#6f7787;">${escapeHtml(r.timestamp)}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function bindCloseButtons() {
    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => close(btn.getAttribute("data-close")));
    });
    // 点击模态背景关闭
    MODAL_IDS.forEach((id) => {
      const modal = document.getElementById(id);
      if (modal) {
        modal.addEventListener("click", (e) => {
          if (e.target === modal) close(id);
        });
      }
    });
  }

  return {
    open,
    close,
    hasOpenModal,
    closeTopModal,
    showInfo,
    renderRanking,
    bindCloseButtons,
    escapeHtml,
  };
})();
