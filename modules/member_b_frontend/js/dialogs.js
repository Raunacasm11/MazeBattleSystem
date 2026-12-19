/**
 * 成员 B：弹窗与排行榜辅助模块（Dialogs）
 */
const Dialogs = (() => {
  function open(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove("hidden");
  }

  function close(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  }

  function showInfo(title, htmlContent) {
    document.getElementById("resTitle").textContent = title;
    document.getElementById("resBody").innerHTML = htmlContent;
    open("modalResult");
  }

  function renderRanking(records) {
    const tbody = document.getElementById("rankTbody");
    tbody.innerHTML = "";
    if (!records || records.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="padding:18px;color:#94a3b8;">暂无记录</td></tr>';
      return;
    }
    records.forEach((r) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>#${r.rank}</strong></td>
        <td>${escapeHtml(r.playerName)}</td>
        <td>${escapeHtml(r.levelName)}</td>
        <td style="color:#94a3b8;">${escapeHtml(r.seed || "-")}</td>
        <td>${r.steps}</td>
        <td><strong>${Number(r.elapsedSec).toFixed(2)}</strong></td>
        <td style="color:#94a3b8;">${escapeHtml(r.timestamp)}</td>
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
  }

  return { open, close, showInfo, renderRanking, bindCloseButtons, escapeHtml };
})();
