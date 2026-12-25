# 开发细则（AGENTS.md 的细节下沉）

> AGENTS.md 只留红线与路由；动手改对应区域前再读本文相关章节。

## 1. 目录与文件职责（全量）

| 路径 | 职责 |
| --- | --- |
| `main.js` | 主进程：窗口生命周期（关闭隐藏到托盘、恢复/退出）、`store:*` / `wb-project:*` / `wb-tree:*` / `wb-settings:*` / `theme:sync` IPC 注册、托盘/悬浮球与知识库管理器接线、`workbench://` 协议注册与回跳参数投递；`theme:sync`（仅主窗口）校验十六进制色后同步窗口底色与右上角 `titleBarOverlay`，并记 `theme-prefs.json` 供下次启动先铺底 |
| `preload.js` | contextBridge 暴露 `wbHost`（load/save/setTheme）、`wbProject`（文件能力 + `pickTreeFolder` / `defaultTreeSeed` / `dirsHaveFiles` + `getDroppedPath`）、`wbSettings`（`exportFile` / `importFile`）、`wbTray`（待办快照上行 / 新增应答，仅主窗口）与 `wbKnowledge`（知识库配置/选仓库/同步/打开笔记/回跳事件） |
| `src/app.js` | 引导：校验 `wbHost` → 读清单 → `kernel.boot()` |
| `src/core/` | `bus.js` 总线、`storage.js` 数据入口、`kernel.js` 模块加载/崩溃隔离（侧栏导航按 `nav-order` 排序渲染，模块加载/挂载/启动首页仍按注册顺序；暴露 `refreshNav` / `setNavOrder` / `defaultOrder`）、`nav-order.js` 导航排序纯逻辑（UMD）、`nav-reorder.js` 导航拖动/右键/失败回滚交互、`overlay.js` 弹窗与下拉（`dropdown` 支持 ↑/↓/Home/End/Esc 键盘操作）、`clock.js` 侧栏左下角日期（跨零点刷新）、`tray-bridge.js` 悬浮球待办快照与快捷新增桥接（独立于首页模块，无 `wbTray` 静默跳过）、`knowledge-bridge.js` 知识库自动同步与 `workbench://project/<id>` 回跳（独立于知识库页面，无 `wbKnowledge` 静默跳过） |
| `src/modules/manifest.js` | 模块与模块内部脚本清单（漏登记 = 脚本静默不加载） |
| `src/modules/home/` | 首页「项目阶段甘特图 + 导航 + 右侧报警/待办」：`lifecycle-dates.js`（纯日期帮助 `dateParts/formatDate/todayStr/addDays/daysBetween` 等，UMD，Node 可 require）、`lifecycle-config.js`（16949 检查项 `enabled/paths` 与条目 `path` 规范化 / 生效树解析 / 按树清理与校验 paths，UMD）、`lifecycle-pins.js`（pin 规范化/查/增改/完成/删除，UMD）、`lifecycle-chain.js`（阶段链式约束：左拖磁吸互换、右拖越过阈值互换位置、左右缘改期、弹窗改期/新增/删除，UMD）、`lifecycle-model.js`（默认 16949 检查表 / 旧键 `deliverableTemplate → template16949` 迁移 / 阶段颜色与自然排序 / 默认阶段与补齐 / 自动当前阶段 / 旧 `req/progress` → 条目独立 `start/end/status/path` 迁移（status 二态，旧 doing 迁 todo）/ pins 规范化 / 拖期纯计算 `dragRange` / 汇总，依赖 dates/config/pins，UMD）、`lifecycle-alerts.js`（自动进度 `progressOf` 与超期报警 `overdueItems/overduePins/collectAlerts`，UMD）、`todos-model.js`（全局待办规范化/增删改勾选，UMD，`lib/store.js` 直接 require）、`customers-model.js`（显式主机厂列表规范化/添加校验/移除，UMD，`lib/store.js` 直接 require）、`lifecycle-ui.js`（三栏外壳、表头左上角项目名/阶段信息、时间轴表头阶段色块 + 月/ISO 周/日自适应刻度 + pin 图钉轨、交付物单条连续条与二态状态点、关联目录文件夹按钮、底部左图例右添加类别/添加阶段、空态渲染）、`lifecycle-dialogs.js`（交付物起止日期 / 类别 / 阶段名称+起止日期+颜色 / 标记固定日期+名称弹窗）、`lifecycle-drag.js`（阶段色块与交付物条的 pointer 拖拽预览，松手回调一次落盘，不读写 storage）、`pin-ui.js`（日期格点击按 x 换算具体某天与图钉点击/右键事件委托，纯换算 `dayAt` 可 Node require）、`side-panels.js`（右侧「超期报警 + 待办」持久宿主视图与局部重绘，不写 storage）、`home-actions.js`（首页全部数据写操作与弹窗入口，走 `storage.update`）、`project-nav-model.js`（左侧导航纯逻辑：自动项目状态（过期且交付物全勾已完成，否则进行中）/主机厂分组/卡片摘要/筛选）、`project-nav.js`（导航栏视图与搜索/筛选/折叠/切换交互、添加主机厂弹窗、卡片悬停换主机厂菜单与拖拽换组、有项目移除拦截）、`item-files.js`（关联目录按钮状态缓存/绿点/DOM 局部更新/openPath 打开与失败提示，不写 storage）、`module.js`（入口 / 事件委托 / 拖后点击抑制 / 渲染 / 接线导航、侧栏、pin、drag、files 与 actions） |
| `src/modules/knowledge/` | 知识库页面（Obsidian 集成）：`knowledge-model.js`（项目 refs 三类参考 / 知识库偏好规范化，UMD，`lib/project-meta.js` 直接 require）、`knowledge-notes.js` + `knowledge-ref-notes.js`（笔记布局与 Markdown 生成纯函数，UMD，主进程 require）、`standard-parts-ui.js` / `standard-parts-dialogs.js`（标准件库卡片、合规提醒、工作台内整理与关联项目弹窗）、`module.js`（知识库页：设置文件夹、同步状态、项目列表、标准件库、打开笔记/知识库；不再显示参考关系） |
| `lib/knowledge-vault.js` / `lib/knowledge-obsidian.js` / `lib/knowledge-manager.js` | 知识库主进程层：`knowledge-vault`（`knowledge-prefs.json` 读写、仓库初始化、笔记同步/冲突保护/改名搬迁/自动笔记清理）、`knowledge-obsidian`（Obsidian 检测、`obsidian.json` 登记与备份、Obsidian/Workbench URI 生成解析）、`knowledge-manager`（`wb-knowledge:*` IPC、同步串行队列、打开笔记路径校验，Electron 依赖注入可测） |
| `src/modules/project/` | 文件层项目管理：`module.js` 骨架与编排、`drop.js` 拖放归档、`board.js` 版块与标签卡片、`projectbar.js` 顶部项目标签（下拉只含项目列表固定勾选列 + 新建/删除）、`dock.js` 悬浮按钮区（按住 1 秒拖拽排序）、`ref-model.js` / `ref-dialogs.js` / `ref-rail.js` 右侧参考窄轨与抽屉（与 dock 同宽 68px、贴 dock 上方 16px，短窗并排到左侧；统一管理工作台项目、外部参考、标准件三类参考的唯一入口）、`dialogs.js` 表单/消息框、`history.js` 索引历史、`cleanup.js` 清理失效索引、`sections.js` 版块拖动排序、`remove-project.js` 删除当前项目、`create-flow.js` 新建项目（确认目录 / 按索引导入，复制 16949 检查表）、`index-import.js` 导入与同名旧版块检测纯逻辑、`project-index-sync.js` 同步 `.work/项目索引.md`、`model.js` 纯逻辑 |
| `src/modules/settings/` | 设置模块（草稿交互，只在保存时写盘）：`model.js` 名称/外观纯逻辑（`{scheme,mode}` 归一、明暗解析、摘要文案）、`appearance-ui.js` 四套方案卡 + 浅色/深色/跟随系统组件、`preset-model.js` 预设校验/清洗/展开、`tree-model.js` 目录树纯逻辑（与 `lib/tree-preset.js` 同口径）、`settings-tree-merge.js` 导入目录树合并/3 选/预设校验、`settings-file.js` 设置文件格式（`version:2`，兼容导入 `version:1` 旧配色文件）/严格解析/序列化/只覆写 4 键、`theme.js` 写 `html[data-scheme][data-theme]` + localStorage `wb-theme` + 跟随系统 `matchMedia` 实时切换 + `wbHost.setTheme` 同步窗口外壳（外观未真变时不为其它写盘重刷预览）、`preset-ui.js` / 目录树资源管理器 `tree-view.js`（左树右详情 HTML 拼装）/ `tree-ui.js`（顶部工具条、选中、草稿操作）/ `tree-ui-dialogs.js` / 16949 资源管理器 `template16949-ui.js`（左树右详情、详情 / 子项列表、激活切换）/ `template16949-dialogs.js`（类别 / 检查项弹窗含启用开关）/ `template16949-path.js`（关联目录区与按树选目录路径弹窗）/ `leave-guard.js`（离开未保存三按钮守卫）/ `settings-file-ui.js` / `default-reset.js` 区块与弹窗、`module.js` 编排/保存校验与 paths 清理/回滚/恢复默认/导入后刷新/guardLeave（旧 `color-row.js` 已删除） |
| `lib/store.js` | 数据层（v4）：原子写、`.bak` 备份、v1/v2/v3→v4（清旧项目只保设置）、结构校验 `validateShape`、旧画布字段清洗 `sanitizeProjectCanvas`、`ensurePreset` / `ensureStandardTrees` / `ensureTemplate16949` / `ensureLifecycle`、损坏恢复 |
| `lib/tray-manager.js` / `lib/tray-model.js` | 托盘与悬浮球：托盘菜单、球窗固定 64×64 不缩放 + 独立待办面板窗 260×300（`panelLayout` 贴靠球侧；hover 显示、球/面板 hover 协调 140ms 收起）、右键菜单「打开工作台/退出工作台」、拖动轮询与 `tray-prefs.json` 位置记忆、待办快照转发、快捷新增超时/应答（纯几何/偏好/规范化在 `tray-model.js`，Node 可测；`tray-check.js` 覆盖） |
| `src/tray/` | 球窗页面：`index.html` / `tray.css` / `ball.js`（悬停延时请求面板、按住拖动与单击区分、右键菜单）与面板窗页面 `panel.html` / `panel.js`（只读未完成待办、add 模式输入框快捷新增、悬停/失焦通知）；共用 `preload.js`（仅暴露 `ready/expand/collapse/dragStart/dragEnd/addTodo/showMenu/ballHover/onState/panelReady/panelHover/onPanelMode/onTodos`）；`wbTray` 主窗口桥接在 `src/core/tray-bridge.js`，托盘图标复用随包 `assets/app-icon.png`（E2 主图标，与侧栏徽标共用）、悬浮球用 `assets/tray-orb.png`（米白圆底 E2 记号，无蓝底白边；旧 `assets/emblem.png` 已移除） |
| `lib/project-fs.js` | 主进程文件能力：建树、索引 md、批量移动、回收站（可注入） |
| `lib/dir-files.js` | 目录文件状态批量探测 `dirsHaveFiles`（files/empty/missing/error、path.relative 越界拒绝、忽略隐藏/Thumbs.db/desktop.ini、不跟随符号链接、异步限额、不抛错） |
| `lib/tree-preset.js` | 标准目录树唯一规则口径：normDirs、树名（`^[A-Za-z][A-Za-z0-9]*$` 1–20、大小写不敏感重名）、结构判重、≤3 棵、默认种子 `Default`（读 `assets/project-template.json`） |
| `lib/tree-scan.js` | 本地目录扫描成标准目录树（跳过隐藏/依赖/符号链接、上限截断；`pickAndScan` 注入 dialog） |
| `lib/settings-io.js` | 设置文件主进程文件层：保存/打开对话框、默认文档目录 `workbench-settings-YYYYMMDD-HHmmss.json`、8MB 上限、拒绝 UTF-16、支持 UTF-8 BOM、临时文件替换；fs/dialog 可注入，纯 Node 可测 |
| `lib/project-preset.js` | `settings.newProjectPreset` 结构兜底（缺省 `{ sections: [] }`） |
| `assets/` | 内置资源：`project-template.json`（默认目录树 `Default` 的种子目录清单，随产物发布）、`app-icon.png`（E2 主图标：暖米白圆角方砖 + 墨蓝记号，窗口托盘与侧栏徽标共用）、`tray-orb.png`（悬浮球：米白圆底 E2 记号，无蓝底白边）、`icons/*.png`（11 个统一线性图标：`chevron-down / dashboard / folder / minus / plus / settings` 重做 + `check / edit / file / trash / upload` 新增；512×512 透明底、约 38px 描边，与本地图标库 `C:/Users/SU/Pictures/icon/workbench-icons-linear` 同步） |
| `docs/` | 专题文档（本文）；不进产物（`pack.js` 排除） |
| `.githooks/` | `pre-commit` 跑 `npm run check`，`pre-push` 跑 `npm run verify`；由 `scripts/install-hooks.js` 经 npm `prepare` 自动装（`core.hooksPath` 是本地配置，不随仓库生效） |
| `.github/workflows/` | CI：`verify.yml` 在 `windows-latest` 跑 `npm run check`（`fetch-depth: 0`，否则基线抬高检查退化） |
| `.workbuddy/` | 本机 AI 工作记忆，不入仓（`.gitignore` 已排除） |
| `scripts/` | 自检、冒烟（首页甘特图 / 项目 / 预设 / 目录树与设置文件 / 16949 检查表 / 首页目录文件 / 首页导航 / 首页增强 / 日历 / 知识库 / 导航排序与外观）、`smoke-dom.js` 冒烟 DOM 辅助、打包、行数棘轮及其用例、钩子安装、快捷方式 |

样式归属：`src/theme-light.css` / `src/theme-dark.css` 四套莫兰迪方案 × 浅/深的全部颜色变量（`html[data-scheme][data-theme]`，默认 A 浅色），深色专属规则（图标反白、阶段块 `oklch(from …)` 压暗浅字）在 `theme-dark.css`；`src/theme-motion.css` 各方案动效变量与通用微交互、侧栏排序拖拽/提示样式、`prefers-reduced-motion` 降级；`src/styles.css` 基础与通用（含侧栏底部日期 `.sidebar-date`，原状态栏样式已删）；`src/appearance.css` 外观覆盖与设置页「外观」组件（`.set-appearance/.set-schemes/.set-mode-btn`）；`src/preset.css` 设置页（预设 / 标准目录树与 16949 资源管理器 `.ex-*` `.st-*` `.t16949-*` / 配置文件）；`src/lifecycle.css` 首页三栏 / 导航栏 / 甘特图（含周数行、底部操作行）/ pin 轨与气泡 / 右侧「超期报警 + 待办」卡片（含共享表单类 `lc-form` / `lc-field` / `lc-input` / `lc-textarea` / `lc-form-err` 等，16949 弹窗复用，不要改类名）；`src/project-title.css` 项目管理悬浮项目名称；`src/core/clock.js` 刷新 `#sidebar-date`（「今天 YYYY-MM-DD」，跨零点）。业务样式表只引用 `var(--*)`，颜色改动一律改主题变量文件。

## 2. 模块机制

- 只注入 `manifest.js` 里 `modules` 列出的脚本（`kernel.boot`）；`src/core/*.js` 不会自动加载，必须写进 `src/index.html` 的 script 标签。
- 条目写法：`'home'` = `modules/home/module.js`；`'home/model.js'` = 模块内部辅助脚本。拆文件时辅助脚本在前、`module.js` 最后。
- 辅助脚本不调 `register`，顶层不读 `storage`（数据在 `kernel.boot` 末尾才 `storage.init`，早于此时拿到的是 null）。
- 模块契约：`{ id, title, order?, mount(ctx), unmount?, guardLeave?(ctx, nav) }`，`ctx` 给 `container / bus / storage / safe / uid`；`guardLeave` 可选，返回 `true`（放行）/ `false`（阻止）或 `Promise<boolean>`（异步确认，等待期间 kernel 忽略其它切换，确认 true 后再真正 unmount + mount）；`kernel.open` 保持同步返回。
- 同时只有一个模块挂载：切换时先 `unmount` 旧的并 `bus.clearOwner(id)`。
- 卸载要收口：`WBOverlay.ui.closeTransient()` 关全部弹窗菜单，并销毁模块自己的草稿/监听（settings 的 `treeUI.destroy()` / `fileUI.destroy()`），移除挂到 `document.body` 的浮层。
- 设置页脚本登记顺序（辅助在前、入口最后）：`model → appearance-ui → default-reset → preset-model → tree-model → settings-tree-merge → settings-file → theme → preset-ui → tree-ui-dialogs → tree-view → tree-ui → settings-file-ui → template16949-dialogs → template16949-path → template16949-ui → leave-guard → module`。新增/改名脚本（`tree-view.js`、`template16949-dialogs.js`、`template16949-path.js`、`template16949-ui.js`、`leave-guard.js`）必须登记，漏登记 = 脚本静默不加载；树规则改动必须同步 `lib/tree-preset.js` 与 `src/modules/settings/tree-model.js`，`scripts/standard-tree-check.js` 逐项对比两套口径。
- 首页脚本顺序：`home/lifecycle-dates.js → home/lifecycle-config.js → home/lifecycle-pins.js → home/lifecycle-chain.js → home/lifecycle-model.js → home/lifecycle-alerts.js → home/todos-model.js → home/customers-model.js → home/project-nav-model.js → home/project-nav.js → home/lifecycle-ui.js → home/lifecycle-dialogs.js → home/lifecycle-drag.js → home/pin-ui.js → home/side-panels.js → home/home-actions.js → home/item-files.js → home/module.js`；`lifecycle-model.js` 依赖 `lifecycle-dates.js` / `lifecycle-config.js` / `lifecycle-pins.js`（Node 下 `require('./…')`），且必须先于 `project/create-flow.js`（新项目复制 16949 检查表与生效树 path 用）；pins 必须在 model 前，alerts / todos-model / customers-model（在 project-nav-model 前）/ pin-ui / side-panels / home-actions 必须在 module 前，保证浏览器加载无 undefined。

## 3. 数据层细节

展示层/扩展字段只由 `migrate()` / `sanitizeProjectCanvas()` 静默修正；`newProjectPreset`、`standardTrees`、`settings.template16949` 与项目 `lifecycle` 由 `ensurePreset()` / `ensureStandardTrees()` / `ensureTemplate16949()` / `ensureLifecycle()` 补结构，**不进入 `validateShape`**。

- 旧画布遗留字段（`fields / stages / links / layout.home.panels`）保留不丢数据，不再展示。`sanitizeProjectCanvas` 清洗规则：`x/y ∈ [-20000, 20000]`、`w ∈ [120, 1600]`、`h ∈ [56, 1200]`；悬空/自环/重复连线丢弃，`links` 上限 500 条，`label` 截断 200 字。
- `settings.newProjectPreset` 与 `settings.standardTrees` 结构损坏由 `migrate` 兜底补齐；全局 16949 检查表 `settings.template16949` 由 `ensureTemplate16949(settings)` 补结构：旧键 `deliverableTemplate` 启动时一次性迁移（仅旧键复制到新键；新旧并存以新键为准；删除旧键；置 `changed`），迁移后再按 `normalizeTemplate16949` 规范化（旧模板项 `req` 数组直接剥离，项结构固定 `{ id, groupId, name, desc, enabled, paths }`，新字段默认 `enabled:true, paths:{}` 且 `paths` 键按字典序稳定）；缺省/非法补默认 5 类 31 项，**合法空检查表 `{ groups: [], items: [] }` 原样保留**（用户可删光类别）；二次调用幂等返回 false。
- 项目 `lifecycle`：`stages[{ id, name, start, end, color }]`，`start/end` 为本地 `YYYY-MM-DD`（含端点、`end >= start`、跨度 ≤3660 天，起止校验 `stageRangeError`），`color` 为 `#rrggbb`（缺失/非法按自然顺序补 `STAGE_PALETTE` 默认莫兰迪色，`nextStageColor` 取下一色，`normalizeColor` / `isHexColor` / `stageInk` 为纯函数；`stageInk` 按对比度选深字/白字：深字对比度 ≥4.5 用 `#1f2937`，否则 `#ffffff`；渲染时阶段块只内联 `--lc-stage-color` / `--lc-stage-ink`，深色由 `theme-dark.css` 同色相压暗并统一切浅字）；缺/非法日期按今天为锚顺序补默认 6 段 × 14 天并落盘（幂等）；阶段按 `sortStages`（start→end）自然排序。当前阶段不持久化（旧 `currentStageId` 规范化时清理），`currentStage` / `summary` 按今天自动判定：今天落在阶段区间内取最近开始者（同开始取靠后），空档取最近已开始阶段，早于全部取最早开始者，晚于全部取最晚结束者；表头左上角显示项目名、当前阶段与阶段 x/N（原顶栏已移除）。新增阶段默认区间 `nextStageRange` 为最后阶段 `end + 1` 起 14 天；删除阶段至少保留 1 个且不再清任何条目键。
  - 阶段链式互换（`lifecycle-chain.js` 的 `dragStages`，只影响拖动预览/落盘，`normalizeLifecycle` 不静默重排历史数据）：中段右拖 `delta>0` 按 `2*(delta-passed) > dur(next)` 依次越过后续阶段（`passed` 为已越过阶段时长和，可连续越过多个）；越过 c 个时 k 之前阶段（含前一阶段结尾）与 k+c 之后阶段位置完全不变，被越过的 k+1..k+c 按原顺序前移占据原 k 区块前面的位置（时长不变），被拖阶段排到其后（时长不变），整链首尾相连、总区块跨度不变；未越过阈值回弹原布局且 `changed=false` 不落盘；最后一阶段右拖无下一阶段可换→不生效（加长拖右边缘）。左拖保持磁吸向前互换与首阶段左移；左右缘与弹窗 `editStage` 规则不变。
- 项目 `lifecycle` 条目：`{ id, groupId, name, desc, start, end, status, path }`，`start/end` 独立于阶段（起止校验 `itemRangeError`：独立文案、年份 1970–2100、`end >= start`、跨度 ≤3660 天），持久化 `status` 仅 `todo|done`（`PROGS`；旧 `doing` 迁 `todo`，`nextProg` 已移除），展示进度由 `lifecycle-alerts.progressOf(item, today)` 自动判定（done→已完成；未完成且 today<start→未开始；today>=start→进行中，today>end 仍进行中并计入超期），`path` 为相对目录（旧数据缺省补 `''`）；旧数据迁移由 `normalizeLifecycle` 完成：缺/非法 `start/end` 的旧 item 按旧 `req` 非 none 阶段的最早 `start` / 最晚 `end` 推导（无 `req`/全 none/推导区间非法则回退 `stages[0]` 区间），`status` 为 done→done、todo/doing→todo，非法才由旧 `progress` 推导（所有所要求阶段 `progress=done` 且至少一个 required→done，其余含 doing 统一为 todo；无旧 `progress`→todo），已有合法 `todo/done` 原样保留；输出剥离 `req` / `progress` 且之后阶段改期不再联动条目（写回后幂等）。`pins`：`[{ date, name, done }]` 由 `lifecycle-pins.normalizePins` 规范化（非法日期/空名丢弃、重复日期保留第一个、按 date 升序、done 仅严格 true），`buildLifecycle` 自带 `pins: []`，旧数据缺省补 `[]`；`buildTimeline` 把 pins 的 date 纳入时间范围。新建项目 `buildLifecycle(template, today, activeTreeId)` 只复制 `enabled !== false` 的检查项、无启用项的类别整类不生成（全停用 0 类 0 项），条目 `path = item.paths[activeTreeId] || ''`，默认 `start/end` = 首阶段区间、`status=todo`（`itemDefaults` 含 `path: ''`）。
- 顶层 `data.todos`：`[{ id, text, done }]` 全工作台共用手动待办（不随项目切换；不进 `validateShape`、不升 `DATA_VERSION`），由 `todos-model.normalizeTodos` 规范化（丢弃空文本/非对象、trim、文本 ≤200、重复/缺失 id 补 `td_序号`、done 仅严格 true），`store.defaultData()` 带 `todos: []`，`store.migrate` 调用 `normalizeTodos` 补默认并判 `changed`（旧数据缺失 → changed 一次，二次幂等）。
- 外观（偏好字段，不进 `validateShape` / 不升 `DATA_VERSION`）：`settings.appearance = { scheme:'a'|'b'|'c'|'d', mode:'light'|'dark'|'system' }`，默认 `{scheme:'a', mode:'light'}`；旧 `{sidebarBg,sidebarFg}` 在读取时忽略并回落 A 浅色（不迁移旧值、不改 `lib/store.js`），下次保存设置时写回新结构。`settings.navOrder = ['home',...]`（模块 id 数组，可缺省）只由 `WB.storage.update` 写入，`nav-order.arrange` 过滤未知/重复并补齐缺失模块；设置文件不导出 `navOrder`。
- 顶层 `data.customers`：`['北汽', ...]` 显式主机厂顺序列表（含 0 项目空组；不进 `validateShape`、不升 `DATA_VERSION`），由 `customers-model.normalizeCustomers` 规范化（trim、≤20 字、排除「未分组」、不区分大小写去重保序），`store.defaultData()` 带 `customers: []`，`store.migrate` 补默认并判 `changed`；导航 `buildState(projects, template, today, customers)` 顺序 = 显式列表 → 项目新名称 → 未分组，`filterGroups` 在无搜索且「全部」时保留显式空组（`count: 0`），搜索/筛选隐藏空组；添加查重覆盖显式列表与项目已用主机厂名，移除有项目主机厂由导航弹窗拦截。
- 拖期纯计算 `dragRange(orig, mode, deltaDays)`：`mode` 为 `move`（整体平移保留跨度）/`start`/`end`，按天吸附、最短 1 天、起止限 `1970-01-01..2100-12-31`、跨度 ≤3660 天，越界收敛到合法边界。
- `ensure*` 幂等：返回值 false 表示未改动，不改 `changed` 就不会多写盘。
- 新建项目：`project/create-flow.js` 从 `settings.template16949` 复制启用项并 `path = paths[standardTrees.activeId]` 形成 `project.lifecycle`（独立副本，阶段从创建当天起顺排）；项目内改动不回溯检查表，检查表改动不覆盖已有项目。
- 设置保存：`settings/module.js` 的 `save` 一次 `storage.update` 写 5 个键（`appName / appearance / standardTrees / newProjectPreset / template16949`；`appearance` 为 `{scheme,mode}` 新结构），不整体替换 `settings`；保存前按当前草稿树清理已删树的 `paths` 并校验启用项路径（失效阻断并指明检查项/树/路径，停用项不阻塞）；设置文件导入（`settings-tree-merge.js` 的 `applySettingsToData`）仍只写前 4 个键，16949 检查表不随文件导入覆盖；删树/导入移除树/重置后草稿与 `hasUnsaved()` 同步清理悬空 paths。设置页离开未保存由 `leave-guard.js` 三按钮守卫处理（仅程序内切页）。
- 设置页草稿涉及树路径：切换/编辑目录树导致预设标签路径缺失时，渲染层保留标签、标红提示、保存阻止，**禁止按目录树重新清洗预设**。
- 加载时原文件无法归档（`copyFileSync` 失败）进入只读保护：不覆盖原文件，保存直接被拒。

## 4. 测试隔离红线

- 必须 `WB_DATA_DIR` 指向临时目录（`lib/store.js` 读该环境变量）；禁止读写真实 `%APPDATA%\Workbench` 数据，参考 `scripts/selfcheck.js`。
- 不弹系统对话框：`pickDirectory` / `pickAndScan` / 设置文件导出导入都会开原生 dialog。用例走 `createProjectFs({ trash: stub, templatePath: ... })` / `createSettingsIo({ dialog, fs })` 注入替身，或只测下层函数；Electron 冒烟用 IPC 桩（`wb-tree:pick-folder`、`wb-tree:default-seed`、`wb-settings:export/import`、`wb-project:dirs-have-files`、`wb-project:open-path`）绝不调用原生框；`dirsHaveFiles` 用例建真实目录在 `os.tmpdir()`。
- 设置文件导出导入测试：`settings-io-check.js` 注入 fs/dialog 覆盖原子写失败清理、8MB、UTF-16/BOM；`standard-tree-smoke.js` 与 `template16949-smoke.js` 用注入 dialog 的 `createSettingsIo` 走真实文本读写，临时文件全部在 `os.tmpdir()`。
- `scripts/smoke-dom.js` 为 Electron 冒烟共用 DOM 辅助（传入 `run(js)`；`press` / `pressTreeTool` / `pressDirAction` 走 mousedown + mouseup 的 `pressClick` 语义，选择器与 `tree-view.js` / `tree-ui.js` / `template16949-ui.js` 的 DOM 保持一致）。
- `scripts/lifecycle-model-check.js` 与 `scripts/lifecycle-smoke.js` 覆盖阶段日期与颜色、阶段自然排序与自动当前阶段、旧 `req/progress` → 条目 `start/end/status/path` 迁移（状态二态、旧 doing 迁 todo）、检查项 `enabled/paths` 与生效树 path 复制、拖期计算与拖动后点击抑制、阶段右拖互换与回弹、交付物单条渲染、自动进度与二态状态点与空态；`home-insights-check.js` 覆盖 pin 规范化/增删改、自动进度与超期边界（交付物 + pin 排序）、阶段右拖互换阈值/连续越过多阶段/守恒/末阶段无效、待办规范化与增删改勾选、日期格 x 偏移→具体某天、store 迁移 todos/pins 幂等与 buildTimeline pin 范围；`home-insights-smoke.js` 覆盖三栏布局与卡片贴底/内部滚动、表头精简（角落项目信息/周数行 WKxx/底部右下角按钮/侧栏日期/底栏删除）、pin 朝向翻转、左列冻结与名称左端对齐、自动进度与二态状态点、超期交付物报警、pin 新增/同日编辑/聚焦气泡/右键菜单/超期联动、待办全局增删改勾选与已完成分组/切项目保留、阶段右拖互换且前阶段结尾不变；`template16949-smoke.js` 覆盖 16949 资源管理器交互、激活切换与计数、按树关联目录路径弹窗/校验/清理、保存写 5 键、导出/导入 4 键边界、离开未保存三按钮与保存失败留页；`home-files-smoke.js` 覆盖首页关联目录按钮、绿点/置灰/title、openPath 成功失败提示、缓存/focus/切项目 token、不写 storage；`home-nav-smoke.js` 覆盖左侧导航栏分组/计数/筛选/搜索/折叠/焦点保持/切换项目、添加主机厂校验/空组暂无项目/有项目禁止移除/移除空组；`new-project-preset-smoke.js` 覆盖新建项目只复制激活项与生效树 path；`nav-order-smoke.js` 覆盖左侧导航拖动换位与落盘、Esc 取消、拖后吞点击、右键菜单（首末置灰/键盘 ↑↓ 与 Esc/下移/恢复默认）、保存失败回滚、重启保持与启动仍进首页、设置页外观（无 RGB 输入、方案卡与明暗按钮、实时预览/放弃回滚/保存落盘、跟随系统）与主进程窗口外壳主题同步；`nav-order-check.js` 覆盖排序纯逻辑（缺省、未知/重复过滤、补尾、上移下移、恢复默认、幂等）。
- 不进系统回收站：`trash` 可注入（`lib/project-fs.js`），测试传 stub 记录调用，可模拟失败。
- 不调真实外部服务；DOM 层用 `executeJavaScript` 驱动（`scripts/lifecycle-smoke.js` 等）。
- `size-check.js` 只读文件行数；判定逻辑是纯函数 `evaluate()`，失败分支用合成数据覆盖（`scripts/size-check-cases.js`，10 项，不碰 git）。
- 产物清理用 `os.tmpdir()` 造 fixture（`scripts/pack-prune-check.js`），**不得**对仓库里的 `release/` 跑测试删除。
- 钩子安装脚本（`scripts/install-hooks.js`）刻意「失败不阻塞」：非 git 目录、无写权限、打包产物内都直接跳过。

## 5. 打包细节

- 产物 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/Workbench.exe`；`overwrite:false`；版本读 `package.json`；`assets/` 必须随包；排除规则见 `pack.js`（`docs/`、`scripts/`、`icon-options/` 设计存档、`AGENTS.md` 等不进产物）。
- 两道互不干扰的防线：`release/.packing` 是运行锁（`acquireLock`，wx 排他创建、死 pid 先 rename 搬走再校验搬走的仍是那张死锁、然后重建），`release/.last-pack` 是完成标记（`markDone`）；`skipReason` 在开打前判「60 秒内且源码 mtime 未变」就直接中止（`npm run pack -- --force` 绕过）——挡「同一条命令被执行两次」的串行接力，锁只挡并发。**完成标记不能塞进锁**：会让下一次打包走非原子覆盖，并发下打出两份。
- 旧产物不自动删除，结束只用 `listReleases()` 打印现存清单，需手动清理。

## 6. 风险目录与高风险操作

| 等级 | 文件 / 操作 |
| --- | --- |
| 高 | `lib/store.js`、`lib/project-fs.js`、`lib/settings-io.js`（覆盖写用户选择的导出目标、读外部文件）、`lib/tree-preset.js`（标准目录树口径）、`main.js` 与 `preload.js` 的 IPC 通道、`scripts/pack.js` 打包配置、`assets/project-template.json`、任何删除/移动文件（`moveFiles` / `trashIndex`） |
| 中 | `src/core/*`（影响所有模块）、`src/modules/manifest.js`（漏登记 = 模块静默消失）、`scripts/size-baseline.json`（改高基线等于放闸）、`.githooks/*`（影响每一次提交/推送）、`.github/workflows/*`（影响远端门禁） |

改高风险项先补测试；改完至少跑 `npm run check`，动 IPC 或交互再加 `npm run verify`。

## 7. 代码规范细则

- 单文件超过 500 行且还要加独立逻辑 → 先拆，拆法先例见 `project/drop.js`、`home/lifecycle-dates.js`、`home/lifecycle-drag.js`、`settings/tree-ui-dialogs.js`、`settings/tree-view.js`、`settings/settings-tree-merge.js`、`settings/template16949-ui.js`。存量超限文件登记在 `scripts/size-baseline.json`，**只许降不许升**，由 `npm run check:size` 拦截；新建文件硬上限 500（`scripts/` 800）。
- 设置页资源管理器（标准目录树 / 16949 检查表）：统一「左树右详情」双栏 + 顶部图标工具条（`.ex-head` / `.ex-toolbar` / `.ex-body` / `.ex-list` / `.ex-detail` / `.ex-child-*`，样式在 `preset.css`）；目录树视图拼装在 `tree-view.js`、操作与草稿在 `tree-ui.js`；16949 的树 / 详情与弹窗在 `template16949-ui.js` / `template16949-dialogs.js`，关联目录区与路径弹窗在 `template16949-path.js`，离开未保存守卫在 `leave-guard.js`，弹窗表单复用 `lifecycle.css` 的 `lc-form` / `lc-field` / `lc-input` / `lc-textarea` / `lc-form-err` 等共享类（不要改类名）。
- 用户输入必须校验：索引名 `/^[A-Za-z0-9_-]+$/`（渲染层 `src/modules/project/model.js` 与 `lib/project-fs.js` 同口径，两处同改）；项目名去 `[\\/:*?"<>|]`、首尾点空格，限 40 字；版块名限 10 字（`model.js` 的 `SECTION_NAME_MAX`，索引里更长的旧名导入时截断并计数）。
- 标准目录树：`lib/tree-preset.js` 与 `src/modules/settings/tree-model.js` 同口径（normDirs、树名正则、结构判重、≤3 棵、默认种子），改动必须两边同步并由 `scripts/standard-tree-check.js` 对比；渲染层拿不到 `assets/`，默认树种子只通过主进程 `wb-tree:default-seed` 取。
- 设置文件：严格校验不用 `normalize` 兜底；当前导出 `version: 2`（`appearance:{scheme,mode}`），导入同时接受 `version: 1`（旧 `{sidebarBg,sidebarFg}` 十六进制合法即按 A 浅色）与 `version: 2`，其它版本拒绝；坏 `scheme/mode` 整份拒绝并提示原因；导入只覆写 `appName / appearance / standardTrees / newProjectPreset` 四个键，保留 `mindmap / project.dockOrder / layout / projects` 与 `template16949`；`MAX_FILE_BYTES` 主进程与渲染层统一 8MB。
- 图标规范：新图标必须与现有线性图标同描边、统一显示尺寸——512×512 透明底、描边约 38px（20px 显示约 1.5px）、界面统一 20px（`.lc-ico` / `.ex-ico` / `.proj-dock-ico` 等）；源库 `C:/Users/SU/Pictures/icon/workbench-icons-linear` 与随包副本 `assets/icons/` 保持同步，不碰源库其他图标。已统一重做的图标集合：`chevron-down / dashboard / folder / minus / plus / settings`（重做）+ `check / edit / file / trash / upload`（新增）。
- 弹窗/下拉统一用 `src/core/overlay.js`（`openDialog` / `dropdown` / `closeTransient`），不要各写一份。
- 模块切换守卫：`kernel.open(id)` 同步返回，当前模块可选 `guardLeave(ctx, nav)` 决定是否放行；返回 Promise 时等待确认且期间忽略其它切换（`navPending`），确认 true 后才真正 `unmount` 旧模块并 `mount` 目标；设置页守卫见 `settings/leave-guard.js`。
- 点击统一用 `WBOverlay.pressClick`（mouseup 且按下 <500ms），拖放落点用 `suppressNextClick`；悬浮按钮按住满 1 秒进拖拽排序（`project/dock.js`），拖完 300ms 内忽略一次点击。首页阶段色块 / 交付物条拖拽改期（`home/lifecycle-drag.js` + `home/module.js`）：`pointerdown` 委托在首页根节点、`pointermove` / `pointerup` / `pointercancel` 只在拖动期间挂到 `document`；拖动中只改 `left/width` 预览，松手才一次 `storage.update`；有位移时调 `WBOverlay.suppressNextClick(el/root, 500)` 并以时间戳忽略 450ms 内 `click`（避免拖完误触阶段编辑弹窗或切换状态点）；其余首页点击走原生 `click` 委托。设置页资源管理器（目录树 / 16949）统一走 `pressClick`。
- 路径比较在 Windows 下大小写不敏感：先 `path.resolve` 再 `toLowerCase()`，与 `lib/project-fs.js` 判定同口径。
- 模块内沿用 IIFE + `var` + `'use strict'`；`lib/` 与 `scripts/` 用 `const`。注释写「为什么」，关键分支都已有先例，跟着写。

## 8. 测试与门禁细节

- `npm run check` = `lifecycle-model-check` + `home-insights-check` + `selfcheck` + `project-fs-check` + `standard-tree-check` + `tree-scan-check` + `project-index-check` + `project-index-import-check` + `project-model-check` + `new-project-preset-check` + `settings-io-check` + `appearance-check` + `nav-order-check` + `store-empty-check` + `size-check` + `size-check-cases` + `pack-prune-check` + `native-dialog-check` + `knowledge-check` + `tray-check`（20 个纯 Node 脚本，约 4 秒）。
- `npm run verify` = `check` + 十一组 Electron 冒烟：`run-smoke`（首页阶段甘特图，67 项）+ `project-flow-smoke`（48 项）+ `new-project-preset-smoke`（40 项）+ `standard-tree-smoke`（78 项）+ `template16949-smoke`（64 项）+ `home-files-smoke`（23 项）+ `home-nav-smoke`（20 项）+ `home-insights-smoke`（首页增强，56 项）+ `calendar-smoke`（日历与子版块，40 项）+ `knowledge-smoke`（知识库页与 Obsidian 跳转，23 项）+ `nav-order-smoke`（导航拖动/右键/回滚/重启保持 + 设置页外观与深色切换 + 窗口外壳主题同步，21 项）（`show:false`，约 45 秒）。
- `size-check` 基线抬高：按 `WB_BASELINE_REF` → `origin/<GITHUB_BASE_REF>` → `origin/main` → `HEAD` 取历史基线；本地 `origin/main` 是上次 fetch 的快照，久不 fetch 时判定只会更严不会更松。
- 十一组 Electron 冒烟只在本地 `pre-push` 跑，CI 只跑 `check`：`windows-latest` 无交互桌面，Electron 能否起窗口未验证；改跑 `ubuntu-latest` 需 `xvfb`，且冒烟脚本里的 Windows 路径假设未测过。
- `scripts/selfcheck.js`（785 行）、`scripts/lifecycle-smoke.js`（799 行）、`scripts/project-flow-smoke.js`（797 行）、`scripts/standard-tree-smoke.js`（757 行）、`scripts/new-project-preset-smoke.js`（800 行）接近 800/上限，继续加用例前先拆；公共 DOM 辅助放 `scripts/smoke-dom.js`。

## 9. 已知技术债

- `src/styles.css` 仍登记在行数基线；`project/module.js`、`lib/store.js` 同；旧画布脚本与样式已删除。
- 清理弹窗与目录树/配置文件弹窗的勾选交互仍靠 DOM + `executeJavaScript` 冒烟覆盖；纯逻辑部分都有 Node 用例。
- `release/` 每个产物较大且不再自动清理，目录会持续累积，需定期手动清。
- 基线抬高检查比的是本地 `origin/main`（上次 fetch 的快照）；推送后自动具备「已提交也能抓」的能力。
