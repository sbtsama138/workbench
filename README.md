# 中文个人工作台 v0.0.5

Electron 桌面应用。双击桌面快捷方式「工作台」启动，无需命令行。

## 功能

- **工作流画布**：自由排版。拖动节点摆位（按 22px 网格吸附）、框选多个、拖右下角改大小；从节点四边圆点拖到另一个节点即建连线，选中连线可拖端点改接、按 Delete 删除
- **视图**：滚轮缩放（含触控板捏合）、Shift+滚轮横向平移、空格/中键拖动平移、右上角「适应窗口」；背景点阵随缩放/平移与吸附网格同步
- **右键节点**编辑：改名、勾选完成、改截止日期、设为当前阶段、增删字段、删除阶段；**右键空白**在落点新建阶段
- **自定义字段**：项目级字段表（所有阶段共用），支持文本、数字、货币、百分比、日期、单选、多选、复选框、进度、评分、链接、人员
- **超期报警**：每次渲染检查「未完成且已过截止日期」的节点，汇总成列表；画布节点同步标红
- **标签配色**：工作流面板右上角 ⚙ → 更改标签颜色，用 RGB 三个值分别设置「当前阶段」「非当前阶段」底色
- **可调布局**：点「编辑布局」进入色块预览，拖动色块右下角调整宽高，退出即保存；新面板登记后自动纳入
- **项目管理**（第 2 个模块，左侧栏切换；与本页共用同一份项目列表，切换项目两边同步）：
  - 顶部固定项目标签，点击下拉切换项目或「＋ 新建项目…」；新建时选父目录，按设置页「标准目录树」当前生效树的目录建标准资料树（默认 `Default` 树来自 `assets/project-template.json`：`1_INCOMING_DATA` / `2_WIP` 七个分类 / `3_DELIVERY` / `4_DOCS` 33 个编号目录 / `5_MISCELLANEOUS`）
  - 新建项目默认 **0 版块**（未配置「新建项目预设」时不创建版块、不写项目索引）；在项目里可新增自定义版块、改名、移除（允许删到 0 个）；版块顺序与显隐按项目各自独立；每个版块下建「标签」＝名称 + 索引名 + 目标目录，建标签时同步生成同名 `.md` 索引
  - 文件拖进标签卡片即移动归档：md 首行是标签名（`# 标签名`，标签改名时跟着改），之后每条归档追加 `## 文件名 2026-12-09 18:30`；旧格式文件（首行就是带时间戳的条目）照旧可读、不改写
  - 同名冲突逐个选覆盖或跳过；勾了「按日期分类存放文件」的版块会先落到 `标签路径\YYYYMMDD\`
  - 右键标签：改名、改绑路径、打开目录、查看历史、删除；历史按日期聚合 md 里带时间戳的条目（`#` / `##` 都认，兼容旧文件）
  - 目录失效的标签标红并可重选根目录；失效索引进 `orphanIndexes` 台账，清理弹窗里勾选后移入系统回收站，并给出失败明细
  - 右下角 4 个纯图标按钮：添加版块、移除版块、打开根目录、设置，名称悬停显示；按住 1 秒进入拖拽排序（新建项目入口在顶部项目标签下拉里）
- **设置**（第 3 个模块）：
  - 工作台名称（最多 20 字）与左侧导航栏配色（背景 / 文字两色，输入即预览，保存才落盘；对比度 <4.5 只提示）
  - **标准目录树**：默认单棵 `Default`（45 个目录）；最多 3 棵、至少 1 棵，名称 `^[A-Za-z][A-Za-z0-9]*$`（1–20 字符，大小写不敏感重名），结构（清洗排序后的目录集合、大小写不敏感）不能重复；可逐行添加子目录、重命名（子孙前缀自动联动）、连带删除子树；可上传本地文件夹扫描成新树；切换当前生效树决定新建项目建哪些目录
  - **新建项目预设**：版块 / 标签 / 按日期归档；标签路径从草稿当前生效的目录树里点选。切换/编辑目录树导致预设标签路径缺失时**不静默丢标签**：相关标签标红、列出受影响标签、保存被阻止，改标签或切回后在保存
  - **配置文件导出 / 导入**：导出为 JSON（只含工作台名称、导航栏配色、标准目录树、新建项目预设 4 项，不含项目/画布配色/布局）；导入严格校验（坏 JSON / 版本 / 颜色 / 名称 / 树名 / 目录 / 预设路径等整份拒绝，8MB 上限，支持 UTF-8 BOM、拒绝 UTF-16）。目录树按结构合并：同结构同名复用、同结构不同名给现有树改名（保留 id 不新增）、新结构按导入名新增；合并超过 3 棵时弹「保留 3 棵目录树」恰好选 3 棵并单选 1 棵生效，再按所选生效树校验预设；确认后只覆写上面 4 个设置键，保留 mindmap / dockOrder / layout / 项目；取消任何一步都不改数据
- 模块化框架 + 统一通信总线；单个模块崩溃不影响其他模块

## 目录

- `main.js`：主进程，窗口生命周期与 `store:*` / `wb-project:*` / `wb-tree:*` / `wb-settings:*` IPC
- `preload.js`：contextBridge 暴露 `wbHost`（数据读写）、`wbProject`（文件层能力 + `pickTreeFolder` / `defaultTreeSeed` + `getDroppedPath`）与 `wbSettings`（`exportFile` / `importFile`）
- `lib/store.js`：本地数据读写（v4）、校验、旧版（v1/v2/v3 → v4）清旧项目仅留设置、画布坐标清洗
- `lib/project-fs.js`：主进程文件能力（建树、索引 md、批量移动、回收站，均可注入替身）
- `lib/tree-preset.js`：标准目录树规则（normDirs / 树名 / 结构判重 / ≤3 / 种子 Default 树）唯一口径
- `lib/tree-scan.js`：本地目录扫描成标准目录树（跳过隐藏/依赖/符号链接，上限截断）
- `lib/settings-io.js`：设置文件导出 / 导入的主进程文件层（保存/打开对话框、8MB 限制、拒绝 UTF-16、支持 UTF-8 BOM、临时文件原子替换；fs/dialog 可注入）
- `src/core/bus.js`：通信总线
- `src/core/kernel.js`：模块加载、导航、崩溃隔离
- `src/core/storage.js`：渲染进程唯一数据写入口
- `src/core/overlay.js`：弹窗与下拉菜单（`openDialog` / `dropdown` / `closeTransient` / `pressClick`）
- `src/modules/manifest.js`：模块与模块内部脚本清单
- `src/modules/home/`：首页模块
  - `module.js`：骨架、布局编辑、对话框、事件编排
  - `panels.js`：首页面板注册表（新增元素从这里加）
  - `canvas.js`：自由画布（视口滚轮缩放/平移、节点拖动吸附与改大小、框选、连线增删改）
  - `canvas-model.js`：画布纯逻辑（网格吸附、连接点、贝塞尔路径、命中检测）
  - `fields.js`：字段类型注册表（展示 + 编辑控件）
  - `ui.js`：对话框、下拉菜单
  - `model.js`：日期、超期、配色、堆叠坐标（纯函数，可被 Node 直接测）
- `src/modules/project/`：项目管理模块
  - `module.js`：骨架、项目切换、标签增删改、设置与清理入口（拖放已拆到 `drop.js`）
  - `drop.js`：拖文件归档（拖放闸门、冲突处理、批量移动、统计文案）
  - `board.js`：项目版块（默认 0 版块，空态引导添加）与标签卡片（只管画与转发交互）
  - `projectbar.js`：顶部固定项目标签与下拉
  - `dock.js`：右下角悬浮按钮区（按住 1 秒拖拽排序）
  - `dialogs.js`：新建项目 / 标签表单 / 消息框
  - `history.js`：查看索引历史（按日期聚合）
  - `cleanup.js`：清理失效索引弹窗（勾选、执行、结果区）
  - `project-index-sync.js`：把「版块 → 标签」同步进 `.work/项目索引.md`（串行队列、失败只提示一次）
  - `model.js`：纯逻辑（版块配置、标签校验、md 解析、清理结算、路径判重，可被 Node 直接测）
- `src/modules/settings/`：设置模块
  - `model.js`：名称 / 配色纯逻辑（对比度、侧栏变量推导）
  - `preset-model.js`：新建项目预设校验 / 清洗 / 展开（标签路径在 dirs 内、跨版块重复、上限）
  - `tree-model.js`：目录树渲染层纯逻辑（与 `lib/tree-preset.js` 同口径：normDirs / 树名 / 结构判重 / CRUD / 目录编辑 / 上传合并）
  - `settings-tree-merge.js`：导入目录树合并 / 3 选校验 / 按所选生效树校验导入预设
  - `settings-file.js`：设置文件格式、严格解析、序列化、只覆写 4 个设置键
  - `theme.js`：订阅 store 事件写侧栏 CSS 变量，开机即生效
  - `preset-ui.js` / `tree-ui.js` / `tree-ui-dialogs.js` / `settings-file-ui.js` / `color-row.js` / `default-reset.js`：设置页各区块与弹窗（草稿交互，不直接写 storage）
  - `module.js`：设置页骨架、草稿保存（一次 `storage.update` 写 4 项）、回滚、恢复默认、导入套用后刷新
- `assets/project-template.json`：默认目录树 `Default` 的种子目录清单（随产物发布，恢复默认时由主进程读取）
- `docs/canvas-v3.md`：画布交互与历史 v3 数据说明（当前数据版本为 v4，见 `lib/store.js` 与本文数据格式）；`docs/archive/` 存已落地方案的历史留档，不再维护
- `scripts/selfcheck.js`：数据迁移 v4 与纯逻辑自检
- `scripts/project-fs-check.js`：文件层建树 / 移动 / 回收站 / 路径判定检查
- `scripts/standard-tree-check.js`：目录树 pure 逻辑 + 渲染层 tree-model 与主进程口径一致性检查（116 项）
- `scripts/tree-scan-check.js`：本地目录扫描纯逻辑检查（34 项）
- `scripts/settings-io-check.js`：设置文件导出/导入与合并纯逻辑检查（128 项；注入 fs/dialog）
- `scripts/size-check.js`：文件行数棘轮（配置 `scripts/size-baseline.json`；历史基线按 ref 回退链取，防止提交后抬高基线绕过）
- `scripts/size-check-cases.js`：棘轮判定用例（10 项，纯函数，不碰磁盘与 git）
- `scripts/canvas-smoke.js`：真实 Electron 画布交互冒烟（拖动吸附/连线/删除/滚轮缩放，40 项）
- `scripts/new-project-preset-smoke.js`：新建项目预设冒烟（预设配置/应用/已有索引优先/0 版块/卸载，37 项）
- `scripts/standard-tree-smoke.js`：标准目录树与设置文件冒烟（目录树编辑/上传/3 棵上限/切树缺路径阻止保存/导入改名前增、3 选、导出、恢复默认/保留非设置数据，68 项；全 IPC 桩不弹原生框）
- `scripts/project-flow-smoke.js`：窗口级项目流程冒烟（建项目/标签/移动/历史/清理/重启/索引同步与恢复，47 项）
- `scripts/pack.js`：打包为 Windows 独立应用（优先用本机 Electron 缓存，离线可打；成功后只保留最近 2 个产物目录）
- `scripts/pack-prune-check.js`：产物清理逻辑自检（7 项，用临时目录，不碰真实 `release/`）
- `scripts/make-shortcut.js`：创建桌面快捷方式
- `scripts/install-hooks.js`：启用 `.githooks/`（挂 npm `prepare`，`core.hooksPath` 是本地配置不能随仓库传播）
- `.githooks/pre-commit`：提交前跑 `npm run check`；`.githooks/pre-push`：推送前跑 `npm run verify`
- `.github/workflows/verify.yml`：远端门禁，`windows-latest` 跑 `npm run check`；需 `fetch-depth: 0` 才能读到 `origin/main` 的基线

## 开发

```bash
npm install         # 顺带装好 Git 钩子（.githooks：提交跑 check、推送跑 verify）
npm start
npm run check       # 纯 Node 快测：自检 + 文件/预设/目录树/设置文件/行数棘轮等全部 check 脚本
npm run verify      # 快测 + 四组真实 Electron 冒烟（画布 / 项目 / 预设 / 目录树与设置文件），推送前跑一次
npm run smoke       # 只跑画布交互冒烟；真实 Electron、临时目录
npm run smoke:project  # 只跑项目流程冒烟；真实 Electron、临时目录
npm run smoke:preset   # 只跑新建项目预设冒烟；真实 Electron、临时目录
npm run smoke:tree     # 只跑标准目录树与设置文件冒烟；真实 Electron、临时目录、全 IPC 桩
npm run check:fs       # 只跑文件层检查；npm run check:size 只跑行数棘轮
```

全部测试都用临时目录，不会碰真实的 `%APPDATA%\Workbench` 数据。

门禁三层，不依赖「记得跑」：

| 层 | 触发 | 内容 |
| --- | --- | --- |
| 本地提交前 | `git commit` → `.githooks/pre-commit` | `npm run check`（纯 Node 快测） |
| 本地推送前 | `git push` → `.githooks/pre-push` | `npm run verify`（快测 + 四组 Electron 冒烟） |
| 远端 | `.github/workflows/verify.yml` | `windows-latest` 跑 `npm run check`，推送/PR 触发 |

钩子的 `core.hooksPath` 是本地配置、不随仓库传播，所以由 `scripts/install-hooks.js` 挂在 npm 的 `prepare` 上，`npm install` / `npm ci` 后自动生效。急用可 `git commit --no-verify` / `git push --no-verify` 跳过。

远端 CI 只跑纯 Node 的 `check`：冒烟要起真实窗口，GitHub 的 Windows runner 没有交互桌面，Electron 能否启动未验证，冒烟留在本地 `pre-push`。

国内镜像安装 Electron：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
```

打包：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm run pack
```

产物落在 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/`。打包成功后脚本自动清理旧产物，只保留最近 **2** 个时间戳目录（`pack.js` 的 `KEEP_RELEASES`），刚打包出来的那个一定保留；删除失败（例如 exe 正在运行）只告警，不影响本次打包结果。

## 数据格式（v4）

`%APPDATA%\Workbench\data\workbench-data.json`，原子写入并保留 `.bak` 备份。旧版本的文件在
`%APPDATA%\Workbench\`（与 Electron 缓存同目录），首次启动自动搬到 `data\` 子目录。

- 项目：`{ id, name, createdAt, fields[], stages[], links[], rootPath, tags[], sections[], sectionOrder[], hiddenSections[], orphanIndexes[] }`（`sections` 缺省为 `[]`，即 **0 版块**，没有内置三版块）
- 字段：`{ id, name, type, options? }`（全项目共用）
- 阶段：`{ id, name, status: 'pending'|'done', deadline: 'YYYY-MM-DD'|'', isCurrent, values{}, x, y, w, h }`
- 连线：`{ id, from, to, label }`（纯视觉，不参与超期判断；`from/to` 指向阶段 id）
- 资料树：`rootPath` 为项目根目录（空串＝未绑定）；`tags[]` 为 `{ id, section, name, index, path, createdAt }`，`section` 是版块 id，`index` 只允许 `[A-Za-z0-9_-]` 且对应目录下的 `<index>.md`
- 版块：`sections[]` 为 `{ id, name, dateFolder }`；`sectionOrder[]` 与 `hiddenSections[]` 每项目独立
- 失效索引台账：`orphanIndexes[]` 记 `{ path, index, removedAt }`，清理成功即移除
- 全局：`settings.appName`、`settings.appearance.{sidebarBg,sidebarFg}`、`settings.standardTrees.{trees:[{id,name,dirs}],activeId}`（1–3 棵、默认 `Default`/`default` + 45 个模板目录）、`settings.newProjectPreset.{sections:[{name,dateFolder,tags:[{name,index,path}]}]}`、`settings.mindmap.{currentColor,normalColor}`、`settings.project.{dockOrder}`、`layout.home.panels.{id}.{span,height}`
- 设置文件导出（`workbench-settings-*.json`）：`{ kind:'workbench-settings', version:1, exportedAt, settings:{ appName, appearance, standardTrees, newProjectPreset } }`，不含项目 / 画布配色 / dockOrder / layout；未知字段忽略、已知字段严格校验；导入合并目录树与 3 选规则见上文「设置」一节

旧数据启动时自动迁移，结果立即落盘，原文件先备份为 `.bak`：

- **v1/v2/v3 → v4**：旧版内置三版块与旧项目结构整体退场。只保留用户设置（`appName / appearance / newProjectPreset / mindmap / settings.project.dockOrder / layout` 等）并补 v4 默认值（空预设、`standardTrees` 默认种子），`projects` 清空为 `[]`、`activeProjectId` 置 `''`；旧全局版块排序/显隐字段清除
- **v4 数据**：只做防御性清洗（设置默认值、画布坐标/尺寸/连线静默修正），不丢项目；`standardTrees` / 预设结构损坏时由 `migrate` 兜底补齐

### 项目索引（`.work/项目索引.md`）

每个项目根目录下另有一份 `项目索引.md`，放在 `.work/` 子目录（主进程写入时自动创建），按版块记录标签：

```md
# 零件管理
- 日期分类：否

## 前保险杠 2D 图
- 索引：front_bumper_2d
- 路径：D:\项目\A1234\2_WIP\01_2D

# 环境件管理
- 日期分类：是
```

- 同步时机：新建项目、标签增删改（含改名）、版块增删改（渲染层调 `wbProject.writeProjectIndex`，主进程读旧文件合并后原子写：先写 `项目索引.md.tmp` 再 rename）；只在台账写盘成功后触发，且多次同步串成一队依次写，避免两次动作各读一份旧索引互相覆盖
- 移除版块时索引里**保留**该版块节点（留档），以后重建同名版块可直接接回；版块改名时用 `dropNames` 清掉旧名节点
- 留档是**按版块名**保存的，没有额外的身份标识：把另一个版块改名成「被删版块的旧名」，就会覆盖它留下的档案（同名即视为同一个版块）
- 恢复：添加版块时若索引里已有同名节点，会弹「按项目索引恢复版块」——确认后按索引重建版块与标签（只重建台账记录，不建 md 文件，路径失效的标签在卡片上标红）；取消则什么都不做，不会回退成新建空版块
- 缺 `索引` 或 `路径` 的标签会被丢弃；超长会被裁剪：版块/标签名 ≤ 80 字、每项目 ≤ 50 个版块、每版块 ≤ 2000 个标签、路径 ≤ 1024 字

## 扩展首页元素

在 `src/modules/home/panels.js` 的 `LIST` 里追加一项：

```js
{ id: 'xxx', title: '面板名', minSpan: 3, defaultHeight: 240, render: renderXxx }
```

`id` 是持久化主键（写进 `layout.home.panels`），一旦发布就不要改；`scripts/selfcheck.js` 会校验 `LIST` 的 id 与 `lib/store.js` 的 `DEFAULT_PANELS` 键一致。

布局编辑模式会自动把它变成可拖拽缩放的色块，无需改其他地方。

### 面板生命周期（重要）

`render(host, project, api)` 返回实例对象，外层容器只建一次，数据变化只调 `update`：

```js
function renderXxx(host, project, api) {
  /* 建标题栏 + 内容容器 */
  function paint(p) { /* 只重绘内容容器内部 */ }
  paint(project);
  // 面板尺寸变化后重新适配：观察器由面板自己持有，destroy 里断开
  var ro = new ResizeObserver(function () { /* 防抖后重新布局/适配 */ });
  ro.observe(host);
  return { update: paint, destroy: function () { ro.disconnect(); } };
}
```

- 保存数据会触发 `store:changed` → 所有面板 `update`，**不要**在 `update` 里重建整个 `host`，否则交互状态（选中、缩放、滚动位置）会被自己的保存动作清空。
- 写入方若画面已是最新，可在 `storage.update(fn, { skipPanels: ['面板id'] })` 中声明跳过，避免「保存 → 重绘 → 打断交互」回环。
- 拖拽类交互：过程中只改 DOM，`mouseup` 时一次性写数据。

## 数据容错约定

`validateShape` 只校验「缺了就运行不起来」的字段。**画布坐标、节点尺寸、连线、面板尺寸、配色一律不得写进校验**——校验失败会触发恢复流程（归档 → 回退 `.bak` → 重建），代价是用户数据被换掉。

表现层字段只由 `migrate()` / `sanitizeProjectCanvas()` 静默修正：坐标/尺寸收敛到合法范围、悬空/自环/重复连线丢弃、连线最多 500 条、标签截断 200 字；预设结构、标准目录树由 `ensurePreset()` / `ensureStandardTrees()` 补默认与规范化（同样不进 `validateShape`）。

加载时若原文件无法归档（`copyFileSync` 失败），应用进入**只读保护**：不覆盖原文件，任何保存直接被拒并提示，宁可本次不可写也不丢唯一副本。
