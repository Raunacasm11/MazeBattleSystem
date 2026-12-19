# MazeBattleSystem 隐患排查报告（阶段一：`member_a_algo`）

> 排查时间：2026-12-18  
> 排查范围：`modules/member_a_algo`、`maps/`、`data/levels.json`、`build/bin/demo_algo_cli.exe`  
> 当前状态：`demo_algo_cli.exe` 在项目根目录下运行全部通过（exit code 0），但静态审计发现以下隐患，建议在进入网络/集成阶段前处理。

---

## 一、高优先级隐患（可能直接导致功能异常）

### 1. `MazeMap::setCell` 未同步维护 `portals_`、`start_`、`end_`
- **位置**：`modules/member_a_algo/src/MazeMap.cpp` L245–L252
- **现象**：`setCell(row, col, ch)` 仅修改 `grid_` 并重建 `adjList_`，未更新 `portals_`、`start_`、`end_`。
- **风险**：
  - 若游戏运行中动态移除或修改传送门 `'P'`，`portals_` 仍保留旧坐标，`findPortalPartner()` 会返回错误坐标或继续触发已失效的传送门。
  - 若通过 `setCell` 覆盖 `'S'` 或 `'E'`，成员 `start_` / `end_` 不会同步失效或更新。
- **建议**：在 `setCell` 中检测旧字符与新字符是否涉及 `'P'` / `'S'` / `'E'`，同步更新 `portals_` 等元数据；同时仅当“墙体 `#` 与非墙体”属性发生变化时才调用 `buildAdjacencyList()`，避免拾取道具 `'I'` 或触发陷阱 `'T'` 时做无意义的 $O(R \times C)$ 全图邻接表重建。

### 2. `LevelTree` 手写 JSON 解析器存在转义与匹配漏洞
- **位置**：`modules/member_a_algo/src/LevelTree.cpp` L14–L78、L152–L166
- **具体问题**：
  1. **尾随反斜杠导致引号判定错误**（L154）：`if (ch == '"' && (i == 0 || content[i - 1] != '\\'))` 未统计连续反斜杠数量，若字符串以 `\\` 结尾（如 `"path\\"`），闭合引号会被误判为转义引号，导致整个 JSON 解析报“括号不匹配”失败。
  2. **`\r` 转义序列化与反序列化不对称**（L27–L31 vs L90）：`escapeJson()` 会将 `\r` 转为 `\\r`，但 `extractJsonString()` 只处理了 `\n` 和 `\t`，遇到 `\r` 会走 `else out.push_back(next)` 还原为字母 `'r'`。
  3. **键值匹配未限定键上下文**（L16）：`obj.find("\"" + key + "\"")` 若遇到 `description` 等文本中包含 `"id":` 字样，可能误提取字段值。
  4. **数组解析未处理转义引号**（L70–L74）：`extractJsonStringArray()` 直接查找下一个 `"`，遇到 `\"` 会提前截断。
- **建议**：修复引号奇偶反斜杠统计与 `\r` 还原；提取字段时确认匹配位置在 JSON key 上下文（或引入成熟的轻量单头文件 JSON 库如 `nlohmann/json`）。

### 3. `LevelTree` 缺少环路检测
- **位置**：`modules/member_a_algo/src/LevelTree.cpp` L197–L206、L258–L290
- **现象**：`loadFromFile` 建立 `children` 指针时未检查是否存在环；`traverseLevelOrder()` 和 `traversePreOrder()` 也未记录已访问节点。
- **风险**：若配置文件 `children` 意外形成环（如 `L2A` 的 `children` 误填了 `L1`），关卡加载不会报错，但后续遍历会陷入死循环并导致内存持续增长或栈溢出。
- **建议**：在建树阶段用 DFS/拓扑检查是否有环（或至少在遍历时维护 `visited` 集合保护）。

---

## 二、中优先级隐患（边界容错与可维护性）

### 4. `MazeMap::loadFromFile` 静默跳过空行
- **位置**：`modules/member_a_algo/src/MazeMap.cpp` L42–L45
- **现象**：`if (!line.empty()) { lines.push_back(line); }` 会跳过所有空行。
- **风险**：文件末尾空行可以忽略，但若地图中间出现意外空行，会被静默删除并拼合上下两行，掩盖地图文件损坏问题。
- **建议**：仅裁剪末尾连续空行，文件中间出现空行应返回格式错误。

### 5. `PathFinder::reconstructPathWithStack` 缺少越界与成环保护
- **位置**：`modules/member_a_algo/include/algo/PathFinder.h` L71–L101
- **现象**：`currId = parent[static_cast<size_t>(currId)]` 未校验 `currId` 是否在 `[0, parent.size())` 范围内，也未限制最大回溯步数。
- **风险**：当前 `BFSFinder` / `DFSFinder` 已在外层保证了 `start/end` 合法且无环，但作为基类 `protected` 工具函数，若后续新增寻路器传入异常 `parent` 数组，可能引发越界访问或死循环。
- **建议**：增加 `currId >= 0 && currId < static_cast<int>(parent.size())` 校验以及 `steps <= parent.size()` 上限保护。

### 6. `MazeGenerator::generate` 未检查 `loadFromLines` 返回值
- **位置**：`modules/member_a_algo/src/MazeGenerator.cpp` L176–L179
- **现象**：`map.loadFromLines(grid, err);` 忽略了返回值。当前因内部已强制 `rows/cols >= 11` 且为奇数，`(1,1)` 与 `(rows-2, cols-2)` 不会重合，实际可正常加载，但显式断言或检查返回值更稳妥。

---

## 三、测试与构建相关注意事项

### 7. `demo_algo_cli.cpp` 强依赖工作目录与 `assert`
- **位置**：`modules/member_a_algo/tests/demo_algo_cli.cpp` L50、L85 等
- **现象**：
  - 未传入命令行参数时默认 `baseDir = "."`，在非 `MazeBattleSystem/` 目录下直接运行 `build/bin/demo_algo_cli.exe` 会触发 `assert(ok && "预设地图必须加载成功")` 崩溃退出（已实测复现）。
  - 测试逻辑大量使用 `assert(...)`，若后续以 `Release` 模式（定义 `NDEBUG`）编译，`assert` 会全部失效，文件加载失败后程序会继续对空对象执行测试。
- **建议**：测试校验改用不依赖 `NDEBUG` 的显式检查宏（失败时打印错误并返回非零退出码）。

### 8. 关卡文件名与实际尺寸的小差异
- **位置**：`data/levels.json` L7–L9、`maps/level_1_20x20.txt`
- **现象**：`level_1_20x20.txt` 实际内容为 **21×21**（`levels.json` 中 `"size"` 字段也是 `"21x21"`），仅文件名仍叫 `20x20`。功能无影响，注意文档与界面展示统一以 `levels.json` 的 `21x21` 为准即可。
