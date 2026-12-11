# 中文个人工作台 v0.0.4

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
  - 顶部固定项目标签，点击下拉切换项目或「＋ 新建项目…」；新建时选父目录，按 `assets/project-template.json` 建标准资料树（`1_INCOMING_DATA` / `2_WIP` 七个分类 / `3_DELIVERY` / `4_DOCS` 33 个编号目录 / `5_MISCELLANEOUS`）
  - 内置三个版块（零件管理 / 环境件管理 / 交付物管理），可新增自定义版块、改名、移除（至少保留一个）；版块顺序与显隐按项目各自独立；每个版块下建「标签」＝名称 + 索引名 + 目标目录，建标签时同步生成同名 `.md` 索引
  - 文件拖进标签卡片即移动归档：md 首行是标签名（`# 标签名`，标签改名时跟着改），之后每条归档追加 `## 文件名 2026-12-09 18:30`；旧格式文件（首行就是带时间戳的条目）照旧可读、不改写
  - 同名冲突逐个选覆盖或跳过；勾了「按日期分类存放文件」的版块会先落到 `标签路径\YYYYMMDD\`（内置里只有环境件默认勾选）
  - 右键标签：改名、改绑路径、打开目录、查看历史、删除；历史按日期聚合 md 里带时间戳的条目（`#` / `##` 都认，兼容旧文件）
  - 目录失效的标签标红并可重选根目录；失效索引进 `orphanIndexes` 台账，清理弹窗里勾选后移入系统回收站，并给出失败明细
  - 右下角 4 个纯图标按钮：添加版块、移除版块、打开根目录、设置，名称悬停显示；按住 1 秒进入拖拽排序（新建项目入口在顶部项目标签下拉里）
- 模块化框架 + 统一通信总线；单个模块崩溃不影响其他模块

## 目录

- `main.js`：主进程，窗口生命周期与 `store:*` / `wb-project:*` IPC
- `preload.js`：contextBridge 暴露 `wbHost`（数据读写）与 `wbProject`（文件层能力 + `getDroppedPath`）
- `lib/store.js`：本地数据读写、v1→v3 迁移、校验、画布几何补齐与清洗
- `lib/project-fs.js`：主进程文件能力（建树、索引 md、批量移动、回收站，均可注入替身）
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
  - `board.js`：三个版块与标签卡片（只管画与转发交互）
  - `projectbar.js`：顶部固定项目标签与下拉
  - `dock.js`：右下角悬浮按钮区（按住 1 秒拖拽排序）
  - `dialogs.js`：新建项目 / 标签表单 / 消息框
  - `history.js`：查看索引历史（按日期聚合）
  - `cleanup.js`：清理失效索引弹窗（勾选、执行、结果区）
  - `project-index-sync.js`：把「版块 → 标签」同步进 `.work/项目索引.md`（串行队列、失败只提示一次）
  - `model.js`：纯逻辑（版块配置、标签校验、md 解析、清理结算、路径判重，可被 Node 直接测）
- `assets/project-template.json`：新建项目的标准目录树模板（随产物发布，改动即改变所有新项目结构）
- `docs/canvas-v3.md`：画布与数据 v3 的规格说明；`docs/archive/` 存已落地方案的历史留档，不再维护
- `scripts/selfcheck.js`：数据迁移与纯逻辑自检（62 项）
- `scripts/project-fs-check.js`：文件层建树 / 移动 / 回收站 / 路径判定检查（81 项）
- `scripts/size-check.js`：文件行数棘轮（配置 `scripts/size-baseline.json`；历史基线按 ref 回退链取，防止提交后抬高基线绕过）
- `scripts/size-check-cases.js`：棘轮判定用例（10 项，纯函数，不碰磁盘与 git）
- `scripts/canvas-smoke.js`：真实 Electron 画布交互冒烟（拖动吸附/连线/删除/滚轮缩放，40 项）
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
npm run check       # 纯 Node 快测，约 5 秒：selfcheck(62) + project-fs-check(81) + size-check(3) + 棘轮用例(10) + pack-prune(7)
npm run verify      # 快测 + 两个真实 Electron 冒烟(40+30)，实测 11~19 秒，推送前跑一次
npm run smoke       # 只跑画布交互冒烟；真实 Electron、临时目录
npm run smoke:project  # 只跑项目流程冒烟；真实 Electron、临时目录
npm run check:fs    # 只跑文件层检查；npm run check:size 只跑行数棘轮
```

全部测试都用临时目录，不会碰真实的 `%APPDATA%\Workbench` 数据。

门禁三层，不依赖「记得跑」：

| 层 | 触发 | 内容 |
| --- | --- | --- |
| 本地提交前 | `git commit` → `.githooks/pre-commit` | `npm run check`（163 项 / 约 5 秒） |
| 本地推送前 | `git push` → `.githooks/pre-push` | `npm run verify`（233 项 / 约 15 秒） |
| 远端 | `.github/workflows/verify.yml` | `windows-latest` 跑 `npm run check`，推送/PR 触发 |

钩子的 `core.hooksPath` 是本地配置、不随仓库传播，所以由 `scripts/install-hooks.js` 挂在 npm 的 `prepare` 上，`npm install` / `npm ci` 后自动生效。急用可 `git commit --no-verify` / `git push --no-verify` 跳过。

远端 CI 只跑纯 Node 的 `check`：两组冒烟要起真实窗口，GitHub 的 Windows runner 没有交互桌面，Electron 能否启动未验证，那 70 项留在本地 `pre-push`。

国内镜像安装 Electron：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
```

打包：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm run pack
```

产物落在 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/`。打包成功后脚本自动清理旧产物，只保留最近 **2** 个时间戳目录（`pack.js` 的 `KEEP_RELEASES`），刚打包出来的那个一定保留；删除失败（例如 exe 正在运行）只告警，不影响本次打包结果。

## 数据格式（v3）

`%APPDATA%\Workbench\data\workbench-data.json`，原子写入并保留 `.bak` 备份。旧版本的文件在
`%APPDATA%\Workbench\`（与 Electron 缓存同目录），首次启动自动搬到 `data\` 子目录。

- 项目：`{ id, name, createdAt, fields[], stages[], links[], rootPath, tags[], sections[], sectionOrder[], hiddenSections[], orphanIndexes[] }`
- 字段：`{ id, name, type, options? }`（全项目共用）
- 阶段：`{ id, name, status: 'pending'|'done', deadline: 'YYYY-MM-DD'|'', isCurrent, values{}, x, y, w, h }`
- 连线：`{ id, from, to, label }`（纯视觉，不参与超期判断；`from/to` 指向阶段 id）
- 资料树：`rootPath` 为项目根目录（空串＝未绑定）；`tags[]` 为 `{ id, section, name, index, path, createdAt }`，`section` 是版块 id（内置 `parts`/`env`/`delivery`，也可以是自定义版块 id），`index` 只允许 `[A-Za-z0-9_-]` 且对应目录下的 `<index>.md`
- 版块：`sections[]` 为 `{ id, name, dateFolder }`，缺省即内置三版块；`sectionOrder[]` 与 `hiddenSections[]` 每项目独立，缺字段时回退旧的全局 `settings.project.*` 值
- 失效索引台账：`orphanIndexes[]` 记 `{ path, index, removedAt }`，清理成功即移除
- 全局：`settings.mindmap.{currentColor,normalColor}`、`settings.project.{dockOrder}`（悬浮按钮顺序仍是全局）、`layout.home.panels.{id}.{span,height}`

旧数据启动时自动迁移，结果立即落盘，原文件先备份为 `.bak`：

- **v1 → v2**：三态 `active` 转 `pending` 并标记为当前阶段，补 `deadline / values / fields / layout / settings`
- **v2 → v3**：每个阶段补 `x/y/w/h`，项目补 `links[]`；缺几何的阶段按数组顺序**横排一行**（x 递增、y 相同），已有坐标原样保留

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

表现层字段分两步处理：`ensureGeometry()` 只补缺失的 `x/y/w/h`（不动已有坐标），`sanitizeProjectCanvas()` 再静默修正非法值：坐标回默认、尺寸收敛到 `120–1600 × 56–1200`、悬空/自环/重复连线丢弃、连线最多 500 条、标签截断 200 字。

加载时若原文件无法归档（`copyFileSync` 失败），应用进入**只读保护**：不覆盖原文件，任何保存直接被拒并提示，宁可本次不可写也不丢唯一副本。
