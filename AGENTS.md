# AGENTS.md · 工作台开发约定

> 原生 JS 的 Electron 桌面工作台，无前端框架、无构建。数据存 `workbench-data.json`（v4；旧 v1/v2/v3 启动升级时清空旧项目、只保留设置）。
> 本文件只保留红线与路由；目录全量职责、模块机制、测试隔离、打包、规范细则见 `docs/dev-guide.md`。

## 1. 这是什么

- Electron 主进程 + 渲染层模块化外壳：`kernel` 按 `manifest.js` 加载模块，模块间只走 `bus`；渲染层直接 `<script>` 引入，改完刷新窗口生效。
- 数据落盘在主进程 `lib/store.js`，渲染层唯一写入口是 `WB.storage.update()`。
- 首页三栏：左侧按主机厂分组的项目导航栏（标题「主机厂 N 家」+「+」添加弹窗；有名分组悬停移除，有项目禁止移除、未分组不可删；项目卡片悬停「换主机厂」或拖到另一主机厂标题换组；搜索 / 全部·进行中·已完成筛选 / 折叠 / 点击切换项目，无新建项目入口、无主机厂图标，208px）+ 中间项目阶段甘特图（原顶栏已移除，项目名与「当前阶段 · 阶段进度」在表头左上角固定列；进入首页或切换项目时横向自动把「今天」竖线居中（不含冻结名称列，到头允许贴边），之后同项目重绘保持手工滚动；表头从上到下为阶段色块 + 月份 + 周数行 `WKxx`（ISO 周：含当年第一个周四的那周为第 1 周）+ 日期刻度（有 pin 时下方 pin 轨）；pin 图钉旋转 135° 尖端朝上指向日期、名称气泡在下方；底部一行左图例、右下角「添加类别」「添加阶段」；横向滚动左列冻结、交付物名称统一左端对齐；交付物进度条未开始浅蓝虚线 / 进行中琥珀 / 超期红 / 已完成绿）+ 右侧栏（232px，上下等高等宽卡片「超期报警」与全局「待办」，与导航卡片同圆角/边框/阴影、各自内部滚动）；**四框彼此间距与四边距界面留白统一 16px**（首页外层不滚动）；与「项目管理」共用 `projects[]` 与 `activeProjectId`，切项目两边同步。项目管理悬浮标题条水平中心对齐项目内容区真实中心（含滚动条/「未设置目录」标签偏移修正）。
- 项目展示字段：`customer`（主机厂，空串归「未分组」）、`refs`（项目参考关系，含三类：工作台项目 / 外部参考 / 标准件 `[{id,kind,...,createdAt}]`）；项目状态自动判定（`lifecycle-alerts.projectStatus`：今天超过最后阶段结束日且交付物全部已勾完成 → `done`，否则 `doing`；旧手动 `status` 字段已停用、忽略且不提供界面；「已归档」已取消）；`store.migrate` 用 `lib/project-meta.js` 静默补齐旧项目（不进 `validateShape`）。项目管理顶部下拉只留项目列表（固定勾选列对齐）+ 新建项目 + 删除当前项目；主机厂只在首页左栏改；参考关系只在项目管理页右侧悬浮窄轨（与右下工具栏同宽 68px、正上方 16px、右缘对齐）与向左滑出的抽屉里统一查看/增删改/跳转：工作台项目、外部参考（选文件夹+主机厂+项目名，可一键打开所在文件夹）、标准件三类共用这一入口，编辑弹窗与写盘在 `project/ref-dialogs.js`（知识库页不再放参考列表/编辑入口）。
- 知识库（Obsidian）：左侧「知识库」页 + `src/core/knowledge-bridge.js` 自动同步（store 变化防抖 800ms、打开前先同步）；一个统一 Obsidian 仓库，自动生成 `主页.md`（含主机厂/外部参考/标准件分类清单） / `主机厂/*.md` / `外部参考/*.md`（同名+同主机厂+同路径合并一篇） / `标准件/*.md`（只为已被项目关联的标准件生成） / 每项目 `总览 / 检查表 / 参考资料`（带 `<!-- wb:generated -->`，只覆盖/清理带标记文件；旧版 `参考关系总览.md` 若带标记在同步时清理，手写文件不动）+ `经验总结.md`（只建一次、永不覆盖）；标准件库文件夹存 `knowledge-prefs.json` 的 `standardPartsPath`（不在 store）：根目录一级=大类、二级=标准件文件夹（同名不同格式算一个标准件），知识库页可扫描/提示不合规并在工作台内新建大类、整理散落文件、移平子文件夹，快速给项目关联标准件生成双链；设置存数据目录 `knowledge-prefs.json`（不进 workbench-data）；工作台经 `obsidian://open?path=` 打开具体笔记，笔记内 `workbench://project/<id>` 回跳工作台并切项目；首次登记仓库只写 `%APPDATA%\Obsidian\obsidian.json`（Obsidian 运行时拒绝并引导手动打开文件夹）。
- 生命周期口径唯一来源 `src/modules/home/lifecycle-model.js`、扩展配置 `lifecycle-config.js`、日期工具 `home/lifecycle-dates.js`、pin 纯逻辑 `lifecycle-pins.js` 与自动进度/超期 `lifecycle-alerts.js`（UMD）：全局 16949 检查表 `settings.template16949`（项 `{id,groupId,name,desc,enabled,paths}`，默认 `enabled:true, paths:{}`；旧键 `deliverableTemplate` 启动迁移并删旧键、剥离旧 `req` 数组）→ 新项目复制为独立 `project.lifecycle`（`stages[{id,name,start,end,color}]` 按起止日期自然排序、当前阶段按今天自动判定；`items[{id,groupId,name,desc,start,end,status,path}]`，持久化 `status` 仅 `todo`（未完成）/`done`（已完成），旧 `doing` 迁为 `todo`，展示进度（未开始/进行中/已完成）由 `lifecycle-alerts.progressOf` 按今天自动判定；`pins[{date,name,done}]` 每个日期最多一个、旧数据缺省补 `[]`；`path` 为相对目录默认 `''`；只复制 `enabled !== false` 的检查项，无激活项的类别整类不生成）。
- 顶层 `data.todos = [{id,text,done}]` 为全工作台共用的待办清单（不随项目切换、不进 `validateShape`、不升 `DATA_VERSION`；`todos-model.js` 规范化，`store.migrate` 缺失补 `[]` 并置 `changed`）。
- 顶层 `data.customers = ['北汽', ...]` 为显式主机厂顺序列表（含 0 项目空组；`customers-model.js` 规范化：trim、≤20 字、排除「未分组」、不区分大小写去重保序；`store.migrate` 缺失补 `[]` 并置 `changed`；导航分组顺序 = `customers` → 项目中未列入的新名称 → 未分组；无搜索且「全部」时保留空组显示「暂无项目」，搜索/状态筛选隐藏空组）；添加查重覆盖显式列表与项目里已使用的主机厂名。
- 外观与主题：`settings.appearance = { scheme:'a'|'b'|'c'|'d', mode:'light'|'dark'|'system' }`（默认 A 浅色；旧 `{sidebarBg,sidebarFg}` 不迁移、读到时回落 A 浅色）。四套莫兰迪方案 A 晨雾蓝灰 / B 暖砂陶土 / C 鼠尾草 / D 藕荷，各配一套深色（夜雾 / 夜砂 / 夜鼠尾草 / 夜藕荷）；颜色全部在 `src/theme-light.css` / `theme-dark.css` / `theme-motion.css` 里按 `html[data-scheme][data-theme]` 定义，业务样式表不再写死颜色；`theme.js` 写 `html` 属性 + localStorage `wb-theme`（index.html 头部内联脚本首帧预铺防闪白）+ `theme:sync` 同步主进程窗口底色/按钮区（数据目录 `theme-prefs.json`）；设置页「外观」为四张方案卡 + 浅色/深色/跟随系统（`settings/appearance-ui.js`），原 RGB 配色组件已删除。
- 左侧功能导航栏（首页 / 项目管理 / 日历 / 知识库 / 设置）支持按住拖动排序与右键「上移 / 下移 / 恢复默认顺序」（`src/core/nav-order.js` 纯逻辑 + `src/core/nav-reorder.js` 交互）；顺序存 `settings.navOrder`（模块 id 数组，不进 `validateShape`、不升 `DATA_VERSION`、不进 store 迁移/设置导出），过滤未知与重复、新增模块自动按注册顺序补尾；只改侧栏显示顺序，模块加载/挂载与启动首个进入的模块（首页）不变；4px 起拖阈值、Esc/原位取消、拖后吞掉一次 click、落盘失败回滚并提示。
- 底栏（原 `.statusbar` 保存提示与总线消息）已删除；工作台日期由 `src/core/clock.js` 显示在左侧深色侧栏最底部 `#sidebar-date`（「今天 YYYY-MM-DD」，跨零点自动刷新）；`kernel.js` 不再有 busEl/save-state 定时器。
- 后台驻留：关闭主窗口隐藏到托盘不退出（主窗口字符串保留，恢复瞬时），托盘菜单「打开工作台 / 退出」；恢复/二次启动/activate 恢复主窗口并销毁悬浮球；悬浮球为两个独立置顶透明小窗：球窗固定 64×64 不缩放（默认右侧中部、可拖动并记忆到数据目录 `tray-prefs.json`）+ 独立待办面板窗 260×300 按 `panelLayout` 贴靠球侧；主窗口失焦/最小化即出现、真正可见时重新聚焦或打开工作台/关闭时收起（隐藏/最小化态补发的 focus/show 不误销毁球），系统文件夹等原生弹框期间不触发；右键菜单「打开工作台 / 退出工作台」；悬停光标为普通箭头、仅拖动时抓取；悬停停留在球上约 350ms 才请求主进程显示只读待办面板窗（球/面板 hover 由主进程协调延时约 140ms 收起；按下/拖动立即收起，拖完需移开再回来才展开），左键在面板 add 模式弹输入框快捷新增（回车保存 / Esc / 失焦收起），数据仍由主窗口渲染层 `tray-bridge.js` 走 `storage.update()` + `todos-model`，独立于首页模块；系统关机/注销与托盘退出置 `isQuitting` 正常退出。仅关闭按钮走托盘，最小化按钮保持原行为。
- 新建项目默认 **0 版块**；版块/标签来自项目内自建或设置页「新建项目预设」，预设标签路径与建树目录来自 `settings.standardTrees` 当前生效树（默认单棵 `Default`）；项目 `item.path` 取模板 `paths[activeId]`；设置页保存校验启用项检查项在各树中的 `paths`，删树/导入/重置同步清理悬空配置。
- 数据格式见 `README.md`「数据格式（v4）」。

## 2. 核心目录与任务路由

| 任务 / 改动区域 | 入口 | 细节 / 坑 |
| --- | --- | --- |
| 首页生命周期模型、默认 16949 检查表、阶段日期与颜色、条目迁移、拖期计算、pin 与自动进度/超期、待办、主机厂列表 | `src/modules/home/{lifecycle-model,lifecycle-config,lifecycle-dates,lifecycle-pins,lifecycle-alerts,todos-model,customers-model}.js` | 唯一口径，Node 可 require（model 依赖 dates/config/pins，并透传 `isoWeek`）；`store.migrate` 与首页共用（store 直接 require `todos-model.js` / `customers-model.js`）；旧键迁移在 `ensureTemplate16949()`；改后跑 `selfcheck` + `scripts/lifecycle-model-check.js` + `scripts/home-insights-check.js` + `scripts/lifecycle-smoke.js` + `scripts/home-insights-smoke.js` |
| 首页甘特渲染 / 左侧项目导航（含主机厂管理） / 右侧报警与待办 / 拖拽 / 交互 / 弹窗 / pin / 关联目录按钮 / 侧栏日期 / 样式 | `home/{lifecycle-ui,module,home-actions,pin-ui,side-panels,project-nav-model,project-nav,lifecycle-drag,lifecycle-dialogs,item-files}.js`、`src/core/clock.js`、`src/lifecycle.css`、`src/index.html`、`src/styles.css` | 模板字符串必须过 `esc()`；事件委托；阶段色块与交付物条 pointer 拖动改期（预览在 `lifecycle-drag.js`，松手才一次 `storage.update`），阶段中段右拖为「互换位置」（`lifecycle-chain.js`），拖后调 `suppressNextClick` + 时间戳抑制误点击；所有写盘走 `storage.update`（数据写操作与弹窗入口在 `home-actions.js`）；交付物状态点二态（未完成空心圆 ⇄ 已完成绿勾）；日期表头点击/图钉交互在 `pin-ui.js`（按点击 x 换算具体某天，右击图钉走 `WBOverlay.ui.dropdown` 坐标菜单）；右侧「超期报警 + 待办」在 `side-panels.js`（持久宿主、局部重绘、不写 storage）；`item.path` 非空时左侧文件夹按钮与 `dirsHaveFiles` 状态/绿点逻辑在 `item-files.js`（不写 storage）；主机厂添加/移除写 `data.customers`（`module.js` 接线，有项目的主机厂禁止移除并弹提示）；`lifecycle-ui.js` 表头含周数行（`buildTimeline.weeks`）、底部 `.lc-foot` 左图例右添加按钮；原 `.lc-top`/`.lc-add-line`/状态栏已删除 |
| 设置页「16949 检查表」 | `src/modules/settings/template16949-ui.js`、`template16949-dialogs.js`、`template16949-path.js`、`settings/module.js` | 左树右详情资源管理器（左树独立纵向滚动，详情不再重复渲染同类别检查项列表）；检查项行：激活正常显示、未激活整行置灰且无「未激活」标签、绿点仅在配置了关联目录时显示；草稿交互，保存时一次写 5 键并清理/校验启用项关联目录路径；目录重命名时检查项路径自动跟随、删除目录时自动清空对应路径（预设标签路径在生效树重命名时同样跟随）；设置页离开未保存三按钮守卫在 `leave-guard.js` |
| 设置页「标准目录树」资源管理器 | `src/modules/settings/{tree-ui,tree-view,tree-ui-dialogs}.js`、`src/preset.css` | 左树右详情 + 顶部图标工具条；视图拼装在 `tree-view.js`、草稿与操作在 `tree-ui.js` |
| 新建项目（复制 16949 检查表） | `src/modules/project/create-flow.js` | 依赖 `lifecycle-model.js`（及 `lifecycle-config.js` / `lifecycle-dates.js`）先加载；复制 `settings.template16949` 中启用项为项目独立 `lifecycle`（条目默认首阶段区间、status=todo、path 取当前生效树 paths[activeId]） |
| 数据迁移 / 校验 / 清洗 | `lib/store.js` | 新增字段在 `migrate()` 补默认并置 `changed`；不进 `validateShape` |
| 项目管理 / 拖放 / 索引 | `src/modules/project/*`、`lib/project-fs.js`、`lib/dir-files.js` | 纯逻辑在 `model.js`（Node 可测）；文件操作可注入替身；参考窄轨/抽屉在 `ref-rail.js` + `ref-model.js` + `ref-dialogs.js`（与 `dock.js` 同宽 68px、之上 16px，短窗并排到左侧）；`dirsHaveFiles` 批量探测相对目录是否有文件（只返回状态枚举，安全边界/限额/不跟随链接） |
| 设置 / 外观主题 / 目录树 / 设置文件 | `src/modules/settings/{model,theme,appearance-ui,settings-file,settings-file-ui,settings-tree-merge}.js`、`src/theme-*.css`、`lib/tree-preset.js`、`lib/settings-io.js` | 外观只认 `{scheme,mode}`，设置文件导出 `version: 2` 并兼容导入 `version: 1` 旧文件（按 A 浅色）；四套配色 × 浅/深变量在 `theme-light.css` / `theme-dark.css`，微交互在 `theme-motion.css`；树规则 `lib/tree-preset.js` 与 `settings/tree-model.js` 两边同步；导入合并见 `settings-tree-merge.js`；改后跑 `node scripts/appearance-check.js` + `node scripts/settings-io-check.js` |
| 左侧功能导航栏排序 | `src/core/nav-order.js`、`src/core/nav-reorder.js`、`src/core/kernel.js`、`src/core/overlay.js`、`src/index.html` | 只读 `settings.navOrder` 渲染侧栏，不改模块加载与启动首页；右键菜单走 `WBOverlay.ui.dropdown`（支持 ↑/↓/Home/End/Esc）；改后跑 `node scripts/nav-order-check.js` + `node scripts/nav-order-smoke.js` |
| 知识库 / Obsidian 集成 | `src/modules/knowledge/{knowledge-model,knowledge-notes,knowledge-ref-notes,standard-parts-ui,standard-parts-dialogs,module}.js`、`src/core/knowledge-bridge.js`、`lib/knowledge-{vault,obsidian,manager}.js`、`lib/standard-parts.js`、`main.js`、`preload.js`、`src/modules/project/projectbar.js`、`src/modules/home/module.js` | `knowledge-model` 与 `knowledge-notes`/`knowledge-ref-notes` 为 UMD（Node 可测），笔记布局/内容纯函数；`standard-parts` 负责标准件库扫描/合规检查与工作台内移动（只在自己目录内、不删文件不覆盖同名）；`knowledge-manager` 新增标准件库配置白名单与扫描/新建大类/整理 IPC；`knowledge-vault` 负责配置、仓库与原子写（只覆盖带 `<!-- wb:generated -->` 的文件，同名手写文件跳过记冲突；经验总结只建一次不覆盖；项目改名搬文件夹与经验文件；删除项目只清自动笔记）；`knowledge-obsidian` 负责检测/登记/URI/回跳解析；`knowledge-manager` 提供 `wb-knowledge:*` IPC（只校验主窗口 sender，打开只允许仓库内存在的 `.md`）；`workbench://` 协议在 `main.js` 注册并在 `knowledge-bridge` 消费；知识库配置在 `knowledge-prefs.json`（不进 store）；改后跑 `node scripts/knowledge-check.js` + `node scripts/knowledge-smoke.js` + `npm run verify` |
| 模块登记 / 脚本顺序 | `src/modules/manifest.js`、`src/index.html` | 辅助脚本在前、`module.js` 最后；首页顺序 `lifecycle-dates → lifecycle-config → lifecycle-pins → lifecycle-chain → lifecycle-model → lifecycle-alerts → todos-model → customers-model → project-nav-model → project-nav → lifecycle-ui → lifecycle-dialogs → lifecycle-drag → pin-ui → side-panels → home-actions → item-files → module`（pins 在 model 前、alerts/todos-model/customers-model/pin-ui/side-panels/home-actions 在 module 前；`customers-model` 在 `project-nav-model` 前，保证浏览器加载无 undefined）；知识库顺序 `knowledge-model`（须在项目管理 `ref-*` 之前）`→ standard-parts-ui → standard-parts-dialogs → module`；项目管理顺序 `ref-model → ref-dialogs → ref-rail → module`；设置页 `template16949-path` 在 `template16949-ui` 前、`leave-guard` 在 `module` 前；新增/改名脚本必须登记；`src/core/*.js` 只在 `index.html` 加载（含 `knowledge-bridge.js` 在 kernel 前） |
| 样式 | `theme-light.css` / `theme-dark.css` / `theme-motion.css` 主题 / `styles.css` 通用 / `appearance.css` 外观与设置页外观组件 / `preset.css` 设置页 / `lifecycle.css` 首页甘特图 / `project-title.css` 项目名 | 颜色只能写在 `theme-light.css` / `theme-dark.css` 的 `html[data-scheme][data-theme]` 变量里，业务样式只引用 `var(--*)`；`appearance.css` 接近 500 行，新增样式写 `preset.css`；`preset.css` 含资源管理器 `.ex-*` / `.st-*` / `.t16949-*`；`lifecycle.css` 的 `lc-form` 等共享表单类被 16949 弹窗复用，不要改类名 |
| 图标 | `assets/icons/*.png`（同步本地库 `C:/Users/SU/Pictures/icon/workbench-icons-linear`） | 512×512 透明底、统一描边约 38px/512、界面统一 20px 显示；新图标必须同描边同尺寸并同步图标库；已统一重做集合见 `docs/dev-guide.md` §7 |
| 后台驻留 / 托盘 / 悬浮球 | `main.js`、`preload.js`、`lib/tray-manager.js`、`lib/tray-model.js`、`src/tray/{index.html,panel.html,tray.css,ball.js,panel.js,preload.js}`、`src/core/tray-bridge.js`、`src/index.html` | `tray-manager` 纯几何/偏好/快照规范化在 `lib/tray-model.js`；球窗固定 64×64 不缩放，独立面板窗 260×300 hover 显示（避免透明窗缩放闪白），`panelLayout` 贴靠球侧；主进程校验 sender，渲染层仅通过 `wbTray` 推快照/应答新增；球/面板 preload 仅暴露 `ready/expand/collapse/dragStart/dragEnd/addTodo/showMenu/ballHover/onState/panelReady/panelHover/onPanelMode/onTodos`；`tray-prefs.json` 存在数据目录，不进 `workbench-data.json` / `validateShape`；图标：窗口/任务栏/exe 图标 `build/icon.ico` 由 `build/make-icon.py` 从 `icon-options/final/workbench-icon-e2.png`（E2 主图标）生成；随包主图标 `assets/app-icon.png`（窗口托盘与侧栏徽标共用）、悬浮球 `assets/tray-orb.png`（米白圆底 E2 记号，无蓝底白边）；`icon-options/` 仅作设计存档、被 `pack.js` IGNORE 排除（勿引用被 pack 排除的 `build/`）；改后跑 `node scripts/tray-check.js` + `npm run verify` |
| 测试与门禁 | `scripts/*`、`.githooks/`、`.github/workflows/` | 分组见 `docs/dev-guide.md` §8（含 `scripts/tray-check.js`、`scripts/home-files-smoke.js`、`scripts/home-nav-smoke.js`）；`scripts/smoke-dom.js` 为 Electron 冒烟共用 DOM 辅助 |

完整文件职责表、模块机制、脚本登记顺序见 `docs/dev-guide.md` §1–2。

## 3. 全局红线

| 红线 | 后果 |
| --- | --- |
| 改 `DATA_VERSION` 或加严 `validateShape` | 旧文件校验失败 → 归档 `.corrupt-*`、回退 `.bak`、再不行覆盖默认数据 |
| 新字段不在 `migrate()` 补默认值 / 补了忘置 `changed` | 旧数据缺字段，或改动不落盘 |
| 绕过 `storage.update()` 直接调 `wbHost.save` | 破坏串行队列，覆盖竞态 |
| 把展示层字段（画布几何、`links`、`lifecycle`、`template16949` 等）写进 `validateShape` | 一个 NaN 就让整份数据被判损坏 |
| 空 `projects` 不配 `activeProjectId: ''` | 空工作台只认「空数组 + 空 id」 |
| 设置页保存整体替换 `settings` 或漏键 | 丢 `mindmap / project.dockOrder` 等；保存写 5 键（`appName / appearance / standardTrees / newProjectPreset / template16949`），设置文件导入仍只写前 4 键 |
| 16949 检查表规范化把合法空检查表 `{groups:[],items:[]}` 补回默认 | 用户删光类别后被静默还原；仅缺省/非法才补默认 |
| 顶层 `customers` 缺失/未规范化，或删除仍有项目的主机厂 | `data.customers` 由 `customers-model.normalizeCustomers` 规范化、缺失补 `[]`；移除主机厂仅允许空组（组内有项目时提示先在首页左侧导航把项目移到其他主机厂，不删项目）；未分组不可移除 |
| `lifecycle` 阶段漏 `start/end`/颜色，或条目漏独立 `start/end/status`/`path` | 阶段 `YYYY-MM-DD` 含端点、`end >= start`、跨度 ≤3660 天、`color` 为 `#rrggbb`（缺失/非法补色板默认色）；阶段按起止日期自然排序、当前阶段不持久化按今天自动判定；删阶段至少保留 1 个且不联动条目；条目 `start/end` 独立于阶段、跨度 ≤3660 天、持久化 `status` 仅 todo|done（旧 doing 迁 todo；展示进度未开始/进行中/已完成按今天自动判定，过了结束日仍未完成仍为进行中并触发超期）、`path` 为相对目录默认 `''`；`pins` 每个日期最多一个 `{date,name,done}`（非法日期/空名丢弃、重复保留第一个、按 date 排序）；顶层 `todos` 为 `{id,text,done}` 数组（缺失补 `[]`）；旧 `req/progress` 迁移后剥离；16949 检查项 `enabled` 默认 true、`paths` 键排序稳定且保存前按当前草稿树清理/校验 |
| 设置页离开未保存：有草稿切走不确认直接卸载，或校验失败仍跳转 | 走 `leave-guard.js` 三按钮守卫；「保存并离开」必须保存成功才跳转，失败留在设置页显示错误；遮罩/×/Esc 等价继续编辑并释放锁 |
| 阶段色块 / 交付物条拖拽结束后不抑制点击 | 拖完误触发阶段编辑弹窗 / 误切交付物状态；必须 `suppressNextClick` + 时间戳忽略 450ms 内误点击（拖动中只预览，松手才一次写盘） |
| 新图标描边/尺寸不一致或未同步图标库 | 界面图标粗细不一；必须 512×512 透明底、约 38px 描边、统一 20px 显示并同步 `workbench-icons-linear` |
| 渲染层按目录树重新清洗预设 | 切树/改树后树外标签被悄悄删除；正确做法是保留标签、标红提示、保存阻止 |
| 测试读写真实数据或弹原生框 | 必须 `WB_DATA_DIR` 指临时目录、dialog/fs/trash 注入替身或 IPC 桩（详见 `docs/dev-guide.md` §4） |
| 渲染层调用原生 `window.confirm/alert/prompt` | Windows 上 Electron 原生框关闭后窗口失焦、之后输入框无法键入；统一改用 `WBOverlay.ui.confirm` / `WBOverlay.ui.message`（`scripts/native-dialog-check.js` 进 `npm run check` 拦截） |
| 把配色写死进业务样式表 / 在 `store.js` 或 `validateShape` 里管外观、navOrder | 业务样式只引用主题变量（四套方案 × 浅/深自动切换）；`settings.appearance` 与 `settings.navOrder` 均为展示/偏好字段，不进 `validateShape`、不升 `DATA_VERSION`、不改 `lib/store.js`；设置文件导入严格校验 `scheme∈a-d`、`mode∈light/dark/system` |
| 单文件超过上限不拆 | 500 行（`scripts/` 800）；存量见 `scripts/size-baseline.json`，只降不升 |
| 知识库越界或覆盖用户手写文件 | 只允许写 `knowledge-prefs.json` 与配置仓库内带 `<!-- wb:generated -->` 的 Markdown；同名非自动文件跳过并记冲突；经验总结只建一次永不覆盖；打开笔记只接受仓库内已存在的 `.md`；同步写盘只在主进程串行队列，渲染层只传数据快照 |

## 4. 命令速查

| 命令 | 说明 | 耗时 / 窗口 |
| --- | --- | --- |
| `npm run check` | 纯 Node 快测（20 个脚本：生命周期模型与旧键迁移、首页增强纯逻辑、自检、文件层、目录树、扫描、索引、预设、设置文件、外观、导航排序、空库、行数棘轮、原生对话框禁用、知识库、托盘悬浮球等） | ~4 秒 / 否 |
| `npm run verify` | `check` + 十一组 Electron 冒烟（首页甘特图 / 项目流程 / 新建预设 / 目录树与设置文件 / 16949 检查表 / 首页目录文件标识 / 首页项目导航栏 / 首页增强 / 日历 / 知识库页与 Obsidian 跳转 / 导航排序与外观） | 约 45 秒 / 是，`show:false` |
| `npm run smoke` | 只跑首页阶段甘特图冒烟 `scripts/lifecycle-smoke.js`（67 项） | 数秒 / 是 |
| `npm run smoke:nav` / `smoke:insights` | 首页导航栏 15 项（含主机厂添加校验/移除拦截/空组） / 首页增强 54 项（含 16px 等距/周数行/角落信息/侧栏日期/pin 朝向/页面内确认） | 数秒 / 是 |
| `npm run smoke:project` / `smoke:preset` / `smoke:tree` / `smoke:16949` / `smoke:files` / `smoke:nav` / `smoke:insights` / `smoke:knowledge` / `smoke:nav-order` | 单独跑对应冒烟（48 / 40 / 78 / 64 / 23 / 20 / 56 / 知识库 23 / 导航排序与外观 21 项） | 数秒 / 是 |
| `npm run check:fs` / `check:size` | 只跑文件层或行数棘轮 | <1 秒 / 否 |
| `npm run pack` | 打包到 `release/<时间戳>/Workbench-win32-x64/`；60 秒内重复拒绝（`-- --force` 绕过）；旧产物不自动删 | 数秒 / 否 |
| `npm start` | 日常开发启动 | 秒级 / 是 |

## 5. 开发约定（oil-dev）

- 快测：`npm run check`（纯 Node、无窗口，约 4 秒）
- 重测：`npm run verify`（追加十一组真实 Electron 冒烟，约 45 秒）
- 门禁：`pre-commit` 跑 check、`pre-push` 跑 verify（`.githooks/`，`npm install` 自动装）；CI 只跑 `check`；发布前另跑 `npm run pack`。逃生口 `--no-verify`（提交说明写明原因）。
- 文件上限：500 行（`scripts/` 800），存量基线见 `scripts/size-baseline.json` 只降不升。
- 基线：`size-check` 按 `WB_BASELINE_REF` → `origin/<GITHUB_BASE_REF>` → `origin/main` → `HEAD` 取历史基线。
- 高风险：`lib/store.js`、`lib/project-fs.js`、`lib/settings-io.js`、`lib/tree-preset.js`、`main.js`、`preload.js`、`scripts/pack.js`、`assets/project-template.json`、`src/core/**`；改前补测试，改完至少跑快测，动 IPC 或交互加跑 verify。
- 禁改：`node_modules/`、`release/` 内既有产物（测试只碰 `os.tmpdir()`）。
- 规范：弹窗用 `WBOverlay`（`openDialog` / `dropdown`，右击图钉用坐标菜单 `dropdown(null, items, {left, top})`），点击用 `WBOverlay.pressClick`（首页阶段色块/交付物条拖拽落点用 `suppressNextClick`（pointer 拖动在 `home/lifecycle-drag.js`）），模块离开守卫用可选 `guardLeave(ctx, nav)`（返回 true / false / Promise<boolean>，`kernel.open` 同步返回并在确认后跳转），模块 IIFE + `var` + `'use strict'`，`lib/` / `scripts/` 用 `const`；细则见 `docs/dev-guide.md` §7。
- 打包双防线（运行锁 `.packing` + 完成标记 `.last-pack`）与既有技术债见 `docs/dev-guide.md` §5、§9。
