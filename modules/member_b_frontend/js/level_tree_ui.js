/**
 * 成员 B：多叉关卡树终端风可视化渲染模块（LevelTreeUI）
 */
const LevelTreeUI = (() => {
  function render(treeData, container, onSelectLevel) {
    container.innerHTML = "";
    if (!treeData || !Array.isArray(treeData.nodes) || !treeData.nodes.length) {
      container.innerHTML = "<p style='color:#a2a9b8;'>暂无关卡树数据</p>";
      return;
    }

    const mapById = new Map();
    treeData.nodes.forEach((n) => mapById.set(n.id, n));
    const root = mapById.get(treeData.rootId) || treeData.nodes[0];

    // 按多叉树层次（BFS）分组渲染
    const levels = [];
    const visited = new Set();
    let currentLayer = [root];
    visited.add(root.id);

    while (currentLayer.length > 0) {
      levels.push(currentLayer);
      const nextLayer = [];
      for (const node of currentLayer) {
        for (const cid of node.children || []) {
          const child = mapById.get(cid);
          if (child && !visited.has(child.id)) {
            visited.add(child.id);
            nextLayer.push(child);
          }
        }
      }
      currentLayer = nextLayer;
    }

    const esc = Dialogs.escapeHtml;

    levels.forEach((layer, idx) => {
      if (idx > 0) {
        const arrow = document.createElement("div");
        arrow.className = "tree-arrow";
        arrow.textContent = "│  ▼ 通关对应父节点后自动解锁 ▼  │";
        container.appendChild(arrow);
      }

      const rowEl = document.createElement("div");
      rowEl.className = "tree-level-row";

      layer.forEach((node) => {
        const card = document.createElement("div");
        card.className =
          "tree-node" + (node.cleared ? " cleared" : "") + (!node.unlocked ? " locked" : "");

        const statusBadge = node.cleared ? "[已通关]" : node.unlocked ? "[已解锁]" : "[未解锁]";
        const algoTag = node.genAlgo ? String(node.genAlgo).toUpperCase() : "DFS";
        const tags = [node.difficulty || "", algoTag, node.fogOfWar ? "迷雾" : "", node.withSpecial ? "T/P/I" : ""]
          .filter(Boolean)
          .join(" · ");

        card.innerHTML = `
          <div class="tree-node-head">
            <span>[${esc(node.id)}] ${esc(node.size)}</span>
            <span>${esc(statusBadge)}</span>
          </div>
          <div class="tree-node-title">${esc(node.name)}</div>
          <div class="tree-node-desc">${esc(tags)}<br/>${esc(node.description || "")}</div>
        `;

        card.addEventListener("click", (ev) => {
          if (!node.unlocked) return;
          onSelectLevel(node.id, card, ev);
        });
        rowEl.appendChild(card);
      });

      container.appendChild(rowEl);
    });
  }

  return { render };
})();
