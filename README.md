# 中文个人工作台 v0.4.3

Electron 桌面应用。双击桌面快捷方式「工作台」启动，无需命令行。

## 功能

- **首页 · 三栏（左侧项目导航 + 阶段甘特图 + 右侧超期报警/待办）**：左侧 208px 按主机厂分组（无图标、无「新建项目」入口）：标题「主机厂 N 家」右侧「+」弹窗添加（必填/≤20 字/非未分组/不区分大小写查重且覆盖项目已用主机厂），有名分组悬停移除（有项目时禁止并提示先在导航里移动项目；空组直接移除；未分组不可删）、项目卡片悬停「换主机厂」下拉或直接拖到另一主机厂标题换组、搜索主机厂/项目、全部/进行中/已完成筛选（状态自动：过期且交付物全勾已完成，否则进行中；未勾项继续超期）、组折叠、项目卡片（状态徽标 / 当前阶段与剩余或超期天数 / 交付物完成数），点击切换当前项目与项目管理同步；中间甘特图占满剩余高度（原顶栏已移除：项目名与「当前阶段 · 阶段进度」在表头左上角固定列，底部一行左图例、右下角「添加类别」「添加阶段」；进入首页/切项目自动把「今天」竖线居中，之后同项目重绘保持滚动），右侧 232px 上下两张等高等宽卡片（上「超期报警」、下「待办」，与导航卡片同圆角/边框/阴影、各自内部滚动），三栏底边一起贴页面底部；原底栏（保存状态与总线消息）已删除，左侧深色侧栏最底部显示「今天 YYYY-MM-DD」（跨零点刷新）。横向可滚动的时间轴（今天蓝色竖线贯穿全图），左右滚动时左侧交付物列（表头左上角 / 分组行 / 交付物行）冻结不动；交付物名称统一左端对齐（有/无文件夹图标都预留 44px 图标槽，无图标留空，日期范围右对齐）；时间轴表头从上到下是「阶段色块 + 月份 + 周数行（WKxx，ISO 周：含当年第一个周四的那一周为第 1 周，格宽不足隐藏文字但保留悬停说明）+ 日期刻度（+ 有标记时日期行下方的 pin 图钉轨）」，长跨度自动加宽日宽/刻度步长避免 DOM 爆炸
  - 阶段色块：位于月份/日期刻度上方，按各阶段 `start/end` 在时间轴上定位（left=起始日偏移、width=时长），按时间自然排序；默认 6 个阶段 `M0 → M1EM → M1 → M2EM → M2 → Freeze` 各 14 天从项目创建当天起顺排，配色默认按阶段顺序取色板（红 / 蓝 / 黄 / 绿 / 深色 + 备用色），阶段 `color` 支持自定义 `#rrggbb`；当前阶段按今天自动判定并高亮描边（表头左上角显示项目名、当前阶段与阶段 x/N，不再有顶栏）
  - 阶段交互：点击色块（非拖动）打开编辑弹窗（名称 / 起止日期 / 颜色 / 删除，至少保留 1 个）；拖色块中段为「互换位置」——左拖越过前一阶段一半时长即磁吸前移（可连续越过多个），右拖按重叠超过下一阶段一半为阈值依次越过后续阶段（被越过的按原顺序前移占据原区块、被拖阶段排其后，各阶段时长与首尾相连守恒、前面阶段结尾不变，未过阈值回弹不落盘，最后一阶段右拖不生效，加长请拖右边缘），拖左右边缘改 start/end，按天吸附、最短 1 天、1970–2100、单阶段跨度 ≤3660 天；拖动中只预览，松手才落盘且抑制误点击；新增阶段默认从最后阶段结束次日开始 14 天、颜色取色板下一色
  - 交付物单条：每条交付物在右侧只渲染一条连续圆角横条（按独立 `start/end` 定位），展示进度按今天自动判定：未完成且今天<开始=未开始（灰虚线）、今天>=开始=进行中（琥珀，过了结束日仍未完成仍显示进行中并触发超期）、已完成=绿色；持久化 `status` 只有 todo（未完成）/ done（已完成），条上状态点二态（未完成空心圆 ⇄ 已完成绿勾）点击切换；拖条左端改 start、右端改 end、中段整体平移（按天吸附、最短 1 天、跨度 ≤3660 天）；交付物起止日期独立于阶段，阶段改期不再联动条目
  - 日期标记 pin：点击时间轴日期表头任意日期格（按点击 x 换算具体某天，兼容多日刻度）打开弹窗（固定日期 + 名称必填、trim、最长 40）；该日期已有 pin 或点击已有图钉则打开编辑弹窗（改名 / 删除），每个日期最多一个；图钉显示在日期行下方（旋转 135° 尖端朝上指向日期；未完成蓝 / 已完成绿 / 超期红；悬停或聚焦在下方显示名字气泡，aria-label 含名字）；右键图钉弹菜单「已完成 / 未完成 / 删除」；未完成且今日晚于标记日期进入右侧超期报警
  - 右侧栏：超期报警列出当前项目未完成且超期的交付物（超期 N 天）与未完成且已过期的 pin（类型标签 交付物/标记、名称、日期、超期 N 天），按超期天数倒序，顶部数量 + 空态「暂无超期项」；待办为全工作台共用手动清单（不随项目切换）：顶部输入框回车/按钮新增（空白不添加、新任务置顶、保持焦点），行内勾选完成移入底部「已完成 N」分组（默认折叠、会话内记忆，可取消完成/删除），hover 出现编辑/删除图标，行内编辑 Enter/失焦保存、Esc 取消、空白不改
  - 完整管理：类别折叠、增删改；交付物增删改（名称 / 所属类别 / 起止日期 / 描述，含独立校验文案）；图例（未开始 / 进行中 / 已完成 + 当前阶段 + 今天）；项目下拉切换
  - 交付物关联目录：条目 `path` 非空时左侧缩进内显示文件夹按钮（已有文件叠绿点 / 空目录无点 / 缺失或检测失败置灰并提示），悬停 title 显示相对/绝对路径；点击用系统文件管理器打开 `rootPath + path`，不触发编辑、状态切换或拖拽；旧项目缺 `path` 自动补空串
  - 首页是当前项目的生命周期视图；首次打开旧项目会自动补齐默认 16949 检查表内容、阶段日期与颜色，并把旧条目的按阶段要求/进度迁移为独立起止日期与整体状态
- **项目管理**（第 2 个模块，左侧栏切换；与本页共用同一份项目列表，切换项目两边同步）：
  - 顶部固定项目标签，点击下拉切换项目或「＋ 新建项目…」；新建时选父目录，按设置页「标准目录树」当前生效树的目录建标准资料树（默认 `Default` 树来自 `assets/project-template.json`：`1_INCOMING_DATA` / `2_WIP` 七个分类 / `3_DELIVERY` / `4_DOCS` 33 个编号目录 / `5_MISCELLANEOUS`）
  - 新建项目默认 **0 版块**（未配置「新建项目预设」时不创建版块、不写项目索引）；在项目里可新增自定义版块、改名、移除（允许删到 0 个）；版块顺序与显隐按项目各自独立；每个版块下建「标签」＝名称 + 索引名 + 目标目录，建标签时同步生成同名 `.md` 索引
  - 文件拖进标签卡片即移动归档：md 首行是标签名（`# 标签名`，标签改名时跟着改），之后每条归档追加 `## 文件名 2026-12-09 18:30`；旧格式文件（首行就是带时间戳的条目）照旧可读、不改写
  - 同名冲突逐个选覆盖或跳过；勾了「按日期分类存放文件」的版块会先落到 `标签路径\YYYYMMDD\`
  - 右键标签：改名、改绑路径、打开目录、查看历史、删除；历史按日期聚合 md 里带时间戳的条目（`#` / `##` 都认，兼容旧文件）
  - 目录失效的标签标红并可重选根目录；失效索引进 `orphanIndexes` 台账，清理弹窗里勾选后移入系统回收站，并给出失败明细
  - 右下角 5 个纯图标按钮：添加版块、移除版块、打开根目录、文件与版本、设置，名称悬停显示；按住 1 秒进入拖拽排序（新建项目入口在顶部项目标签下拉里）
  - **文件与版本**（档案库弹窗，与知识库页「项目文件」卡共用）：搜索框 + 项目筛选 + 全部 / 待升版 / 待复核；首次扫描把项目目录内置档为 `v1`，磁盘改动只标「有改动」，写备注后点「升版」才存新副本（内容相同拒绝）；旧版倒序可「取回」（先把当前未升版改动自动存一版再写回原文件）；关联四类「基于 / 引用 / 替代 / 交付给」，默认钉建立时对方版本（对方升版显示「落后 N 版」+「改到最新」）或跟最新版；「关系图」一圈展示一跳关系（最多 6 节点，可点节点跳文件）；档案库存数据目录 `assets/`（`state.json` + 按内容指纹去重副本），原文件不改名、不锁、不联网；改名/移动按旧版指纹认回；关键词检索覆盖文件名/路径/备注与 Word/Excel/PPT/常见文本正文（PDF 暂不抽），不含语义向量检索
- **设置**（第 3 个模块）：
  - 工作台名称（最多 20 字）与**外观**：四套莫兰迪配色方案（A 晨雾蓝灰为默认，B 暖砂陶土 / C 鼠尾草 / D 藕荷备选）+ 明暗模式（浅色 / 深色 / 跟随系统），四套各配深色；点选立即预览，保存才落盘；原 RGB 自定义导航栏配色已取消
  - **标准目录树**（资源管理器：左树右详情双栏 + 顶部图标工具条）：默认单棵 `Default`（45 个目录）；最多 3 棵、至少 1 棵，名称 `^[A-Za-z][A-Za-z0-9]*$`（1–20 字符，大小写不敏感重名），结构（清洗排序后的目录集合、大小写不敏感）不能重复；左侧可展开树（folder 图标、折叠、选中高亮），右侧显示选中项详情与子项列表（添加子目录 / 重命名 / 删除）；可逐行添加子目录、重命名（子孙前缀自动联动）、连带删除子树；可上传本地文件夹扫描成新树（只新增，不改已有树）；顶部工具条：添加根目录 / 上传本地文件夹 / 设为当前生效 / 重命名选中项 / 删除选中项（不能删当前生效树，至少保留 1 棵）；切换当前生效树决定新建项目建哪些目录
  - **16949 检查表**（资源管理器：左树右详情双栏 + 顶部图标工具条）：全局维护 5 类 31 项检查项（类别代号 / 名称 / 检查项名称 / 描述）；检查项可激活 / 停用（默认激活；列表里未激活项整行置灰、无「未激活」标签，绿点只在配置了关联目录时显示；详情与编辑弹窗均可切换；新建项目只复制激活项，整类无激活项时不生成该类别，全停用生成 0 类 0 项）；检查项按标准目录树分别配置关联目录 `paths[treeId]`（详情「关联目录」区逐树显示未设置/相对路径/失效红标，路径弹窗先选树再选顶层或嵌套目录或清空；保存时校验启用项路径，失效阻断并指明检查项/树/路径，停用项不阻塞；目录重命名时检查项路径自动跟随新名字、删除目录时自动清空指向它的路径；预设标签路径在生效树目录重命名时同样跟随；删树/导入移除树/重置时清理悬空配置）；左树独立纵向滚动，详情不重复列出同类别检查项 / 子目录）；删光类别保存为合法空检查表 `{ groups: [], items: [] }`（不会还原默认）；设置文件导出 / 导入不包含也不覆盖该表
  - 设置页离开未保存守卫：有未保存修改切到其它模块时弹「继续编辑 / 不保存并离开 / 保存并离开」三按钮（遮罩/×/Esc 等价继续编辑；保存失败留在设置页显示错误），无未保存直接切换
  - **新建项目预设**：版块 / 标签 / 按日期归档；标签路径从草稿当前生效的目录树里点选。切换/编辑目录树导致预设标签路径缺失时**不静默丢标签**：相关标签标红、列出受影响标签、保存被阻止，改标签或切回后在保存
  - **配置文件导出 / 导入**：导出为 JSON（`version: 2`，只含工作台名称、外观（配色方案 + 明暗模式）、标准目录树、新建项目预设 4 项，不含项目/画布配色/首页布局/16949 检查表）；导入严格校验（坏 JSON / 版本 / 方案名 / 明暗模式 / 名称 / 树名 / 目录 / 预设路径等整份拒绝，8MB 上限，支持 UTF-8 BOM、拒绝 UTF-16）；兼容导入 `version: 1` 旧文件（旧背景/文字色合法时按 A 浅色处理）。目录树按结构合并：同结构同名复用、同结构不同名给现有树改名（保留 id 不新增）、新结构按导入名新增；合并超过 3 棵时弹「保留 3 棵目录树」恰好选 3 棵并单选 1 棵生效，再按所选生效树校验预设；确认后只覆写上面 4 个设置键，保留 mindmap / dockOrder / layout / 项目 / 16949 检查表；取消任何一步都不改数据
- 左侧功能导航栏（首页 / 项目管理 / 日历 / 知识库 / 设置）支持按住拖动排序与右键「上移 / 下移 / 恢复默认顺序」（也可键盘 ↑/↓/Home/End/Esc 操作菜单）；顺序立即保存、重启保持，只改显示顺序，启动仍默认进入首页；满 4px 才起拖，Esc / 拖回原位取消，保存失败恢复原顺序并提示
- 模块化框架 + 统一通信总线；单个模块崩溃不影响其他模块

## 目录

- `main.js`：主进程，窗口生命周期、`store:*` / `wb-project:*` / `wb-tree:*` / `wb-settings:*` / `wb-knowledge:*` / `wb-assets:*` IPC 与 `workbench://` 协议（文件档案库经 `createAssetManager` 接线）
- `preload.js`：contextBridge 暴露 `wbHost`（数据读写）、`wbProject`（文件层能力 + `pickTreeFolder` / `defaultTreeSeed` + `dirsHaveFiles` + `getDroppedPath`）、`wbSettings`（`exportFile` / `importFile`）、`wbTray`（悬浮球）、`wbKnowledge`（知识库）与 `wbAssets`（文件档案库：scan / bump / restore / addRef / removeRef / catchUpRef / reveal）
- `lib/store.js`：本地数据读写（v4）、校验、旧版（v1/v2/v3 → v4）清旧项目仅留设置、画布坐标清洗
- `lib/project-fs.js`：主进程文件能力（建树、索引 md、批量移动、回收站，均可注入替身）
- `lib/dir-files.js`：目录文件状态批量探测 `dirsHaveFiles(rootPath, relPaths)`（files/empty/missing/error，安全边界、忽略隐藏与 Thumbs.db/desktop.ini、不跟随符号链接、异步限额）
- `lib/asset-model.js` / `asset-fs.js` / `asset-text.js` / `asset-store.js` / `asset-manager.js`：项目文件档案库（独立存 `<数据目录>/assets/`：`state.json` 索引 + `blobs/<前两位>/<sha256>` 按内容去重；扫描建档 `v1`、改动静默标脏、手动升版、取回先自动保存当前改动、改名按任一旧版指纹认回、关联 `pin`/`latest` 与落后计算、正文抽取 docx/pptx/xlsx/txt 等，PDF 不抽；`wb-assets:*` IPC 仅主窗口）
- `lib/tree-preset.js`：标准目录树规则（normDirs / 树名 / 结构判重 / ≤3 / 种子 Default 树）唯一口径
- `lib/tree-scan.js`：本地目录扫描成标准目录树（跳过隐藏/依赖/符号链接，上限截断）
- `lib/settings-io.js`：设置文件导出 / 导入的主进程文件层（保存/打开对话框、8MB 限制、拒绝 UTF-16、支持 UTF-8 BOM、临时文件原子替换；fs/dialog 可注入）
- `src/core/bus.js`：通信总线
- `src/core/kernel.js`：模块加载、导航（按 `settings.navOrder` 渲染侧栏，模块加载与启动顺序不变）、崩溃隔离
- `src/core/nav-order.js` / `src/core/nav-reorder.js`：左侧功能导航栏排序纯逻辑（UMD）与拖动/右键交互
- `src/theme-light.css` / `src/theme-dark.css` / `src/theme-motion.css`：四套莫兰迪方案 × 浅/深的全部颜色变量、深色专属规则与方案动效（业务样式只引用变量）
- `src/core/storage.js`：渲染进程唯一数据写入口
- `src/core/overlay.js`：弹窗与下拉菜单（`openDialog` / `dropdown` / `closeTransient` / `pressClick`）
- `src/core/knowledge-bridge.js`：知识库自动同步与 `workbench://project/<id>` 回跳（独立于知识库页面）
- `src/modules/manifest.js`：模块与模块内部脚本清单
- `src/modules/knowledge/`：知识库模块（Obsidian 集成）：一个统一仓库，自动生成项目总览 / 检查表 / 参考资料 / 经验总结模板与主页 / 主机厂 / 外部参考 / 标准件（只为已关联的标准件生成）；项目参考关系统一在项目管理页右侧参考抽屉维护，存 `project.refs`（工作台项目 / 外部参考 / 标准件），自动同步为双向链接；知识库页负责同步设置与标准件库（扫描、合规提醒、工作台内整理、快速关联项目）；只覆盖带生成标记的笔记，手写笔记与经验总结永不覆盖；工作台按钮经 `obsidian://open?path=` 打开具体笔记，笔记内链接经 `workbench://` 回到工作台切到项目
- `lib/knowledge-vault.js` / `lib/knowledge-obsidian.js` / `lib/knowledge-manager.js`：知识库主进程文件层、Obsidian 检测/仓库登记/URI、IPC 管理器（路径校验、同步串行队列）
- `src/modules/home/`：首页模块（左侧项目导航栏 + 阶段甘特图 + 交付物单条进度条）
  - `lifecycle-dates.js`：纯日期帮助（`dateParts / formatDate / todayStr / addDays / daysBetween` 等，UMD，Node 可 require；`manifest.js` 登记在 `lifecycle-model.js` 之前）
  - `lifecycle-config.js`：16949 检查项 `enabled/paths` 与条目 `path` 规范化 / 生效树解析 / 按当前树清理与校验 paths（UMD，Node 可 require；`manifest.js` 登记在 `lifecycle-model.js` 之前）
  - `lifecycle-pins.js`：日期标记 pin 纯逻辑（`normalizePins / findPin / upsertPin / setPinDone / removePin`：非法日期/空名丢弃、重复保留第一个、按 date 排序、done 仅 true 为真；UMD，登记在 `lifecycle-model.js` 之前）
  - `lifecycle-chain.js`：阶段链式约束纯逻辑（首尾相连；中段左拖磁吸交换、右拖越过阈值互换位置；左右缘改期联动；弹窗改期/新增/删除）
  - `lifecycle-model.js`：生命周期纯逻辑（默认 16949 检查表 / 旧键迁移 / 阶段颜色与自然排序 / 缺日期补齐 / 自动当前阶段 / 旧 `req/progress` → 条目 `start/end/status` 迁移（status 二态，旧 doing 迁 todo）/ pins 规范化 / 拖期纯计算 `dragRange` / 汇总，Node 可 require，`lib/store.js` 迁移共用）
  - `lifecycle-alerts.js`：自动进度与超期报警纯逻辑（`progressOf` 返回 todo|doing|done；`overdueItems / overduePins / collectAlerts` 含类型标签/名称/日期/超期天数倒序排序）
  - `todos-model.js`：全局待办纯逻辑（`normalizeTodos / addTodo / toggleTodo / renameTodo / removeTodo`，UMD，Node 可 require，`lib/store.js` 直接 require 做迁移）
  - `customers-model.js`：显式主机厂列表纯逻辑（`normalizeCustomers / hasCustomer / addCustomer / removeCustomer`，UMD，Node 可 require，`lib/store.js` 直接 require）
  - `project-nav-model.js` / `project-nav.js`：首页左侧项目导航栏纯逻辑（状态/显式主机厂空组/摘要/筛选）与视图交互（含添加主机厂弹窗与移除拦截）
  - `item-files.js`：首页关联目录文件夹按钮交互（批量 dirsHaveFiles 状态贴 DOM 局部更新、绿点/置灰、缓存与 focus 节流刷新、token 丢弃旧请求、openPath 打开与失败提示、不写 storage）
  - `lifecycle-ui.js`：首页渲染（表头左上角项目名/阶段信息、表头上方阶段色块与自适应月/周/日刻度、日期行下方 pin 图钉轨、交付物单条连续条与二态状态点、底部左图例右添加按钮、空态、三栏外壳）
  - `lifecycle-dialogs.js`：交付物（含起止日期）/ 类别 / 阶段（名称、起止日期与颜色）/ 标记（固定日期 + 名称必填）编辑弹窗
  - `lifecycle-drag.js`：阶段色块与交付物条的 pointer 拖拽预览（按天吸附、最短 1 天、越界收敛；松手回调一次落盘，不读写 storage）
  - `pin-ui.js`：日期格点击按 x 换算具体某天与图钉点击/右键事件委托控制器（只回调，不改 storage；纯换算 `dayAt` 可 Node require）
  - `side-panels.js`：右侧「超期报警 + 待办」视图与交互控制器（持久宿主、局部重绘保留输入焦点/滚动/编辑态；待办回调交 actions）
  - `home-actions.js`：首页数据写操作与弹窗入口（交付物/类别/阶段/拖拽落盘/二态完成/pin/待办/项目切换，全部走 storage.update）
  - `module.js`：模块入口、事件委托、拖后点击抑制、接线导航（含主机厂增删）/侧栏/pin/drag/files 与渲染
  - `src/core/clock.js`：侧栏左下角日期（#sidebar-date，跨零点刷新）
  - `src/lifecycle.css`：首页样式（三栏布局 + 导航栏 + 甘特图 + pin 轨/气泡 + 右侧卡片与待办；含共享 `lc-form` 表单类，16949 弹窗复用）
- `src/modules/project/assets-api.js` / `assets-views.js` / `assets-graph.js` / `assets-ui.js`（+ `src/assets.css`）：文件与版本面板（项目管理页第 5 个按钮「文件与版本」与知识库页「项目文件」卡共用；搜索/项目筛选/全部·待升版·待复核/版本记录/关联与被关联/关系图）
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
  - `model.js`：名称 / 外观（四套方案 + 明暗模式）纯逻辑（归一、明暗解析、显示名与摘要）
  - `appearance-ui.js`：设置页「外观」组件（四张方案卡 + 浅色/深色/跟随系统，点选即预览）；`motion-ui.js`：设置页「动效」速度四档（关闭 / 舒缓 0.75× / 标准 1× / 轻快 1.35×，点选即预览，保存后写 `settings.motion`）
  - `preset-model.js`：新建项目预设校验 / 清洗 / 展开（标签路径在 dirs 内、跨版块重复、上限）
  - `tree-model.js`：目录树渲染层纯逻辑（与 `lib/tree-preset.js` 同口径：normDirs / 树名 / 结构判重 / CRUD / 目录编辑 / 上传合并）
  - `settings-tree-merge.js`：导入目录树合并 / 3 选校验 / 按所选生效树校验导入预设
  - `settings-file.js`：设置文件格式（导出 `version: 2`，兼容导入 `version: 1` 旧配色）、严格解析、序列化、只覆写 5 个设置键（含动效速度，旧文件缺省按 normal）
  - `theme.js`：把方案与明暗写到 `html[data-scheme][data-theme]`、记 localStorage 供首帧预铺、跟随系统实时切换，并通知主进程同步窗口底色与右上角按钮区
  - `preset-ui.js` / `tree-ui.js` / `tree-view.js` / `tree-ui-dialogs.js` / `settings-file-ui.js` / `template16949-ui.js` / `template16949-dialogs.js` / `template16949-path.js` / `leave-guard.js` / `default-reset.js`：设置页各区块与弹窗（草稿交互，不直接写 storage）；标准目录树与 16949 检查表为「左树右详情」资源管理器（`tree-ui.js` 管工具栏 / 选中 / 草稿操作，`tree-view.js` 拼左树右详情 HTML；16949 的树 / 详情与类别、检查项弹窗在 `template16949-ui.js` / `template16949-dialogs.js`，关联目录区与路径选择弹窗在 `template16949-path.js`，离开未保存三按钮守卫在 `leave-guard.js`）
  - `module.js`：设置页骨架、草稿保存（一次 `storage.update` 写 5 项：名称 / 外观 / 标准目录树 / 新建项目预设 / 16949 检查表；保存前清理失效树 paths 并校验启用项关联目录）、回滚、恢复默认、导入套用后刷新、离开未保存守卫接入（`guardLeave`）
- `assets/project-template.json`：默认目录树 `Default` 的种子目录清单（随产物发布，恢复默认时由主进程读取）
- `assets/icons/*.png`：11 个统一线性图标（512×512 透明底、描边约 38px、界面统一按 20px 显示；与本地图标库 `workbench-icons-linear` 同步的随包副本）：`chevron-down / dashboard / folder / minus / plus / settings`（本次统一重做）+ `check / edit / file / trash / upload`（本次新增）
- `assets/app-icon.png` / `assets/tray-orb.png`：E2 图标方案的应用主图标与悬浮球（暖米白圆角方砖 / 圆底 + 墨蓝 L 形记号；窗口托盘与侧栏徽标共用 `app-icon.png`，悬浮球用 `tray-orb.png` 直接铺满 52px、无蓝底白边）；`build/icon.ico`（16–256 多尺寸，保留透明）由 `build/make-icon.py` 从 `icon-options/final/workbench-icon-e2.png` 生成，`icon-options/` 仅作设计存档、被 pack 排除不进产物
- `docs/dev-guide.md`：开发细则（目录职责、模块机制、数据层细节、测试隔离、打包、规范、技术债）；`docs/` 不进产物
- `scripts/lifecycle-model-check.js`：生命周期纯逻辑与 16949 旧键迁移用例（旧键迁移 / 默认阶段与颜色 / 旧 `req/progress` 迁移（状态二态，旧 doing 迁 todo）/ pins 输出 / 当前阶段 / 校验与拖期 / 检查项 `enabled/paths` 与条目 `path` 规范化、生效树 path 复制与路径校验清理 / 目录重命名跟随与删除清理 / 导航模型分组与筛选 / 阶段链式互换（右拖阈值/多阶段/末阶段无效）/ store.migrate 集成与幂等，195 项）
- `scripts/home-insights-check.js`：首页增强纯逻辑用例（pin 规范化/增删改/完成/去重排序；自动进度三态与超期边界、交付物+pin 报警排序；阶段右拖互换阈值/连续越过多阶段/时长与首尾相连守恒/前阶段结尾不变/末阶段无效/回弹不落盘；待办规范化与增删改勾选；日期格 x 偏移→具体某天（多日刻度/夹紧）；store.migrate 补齐 todos/customers 与 pins 幂等、旧 doing 迁 todo；ISO 周（含第一个周四为 WK1）跨年；主机厂规范化/增删校验/显式空组筛选；buildTimeline 纳入 pin 日期与周数段，72 项）
- `scripts/selfcheck.js`：数据迁移 v4 与纯逻辑自检
- `scripts/project-fs-check.js`：文件层建树 / 移动 / 回收站 / 路径判定 / `dirsHaveFiles` 批量状态、realpath 与逐段 lstat 拒绝链接/junction 安全边界检查（124 项）
- `scripts/standard-tree-check.js`：目录树 pure 逻辑 + 渲染层 tree-model 与主进程口径一致性检查（116 项）
- `scripts/tree-scan-check.js`：本地目录扫描纯逻辑检查（34 项）
- `scripts/settings-io-check.js`：设置文件导出/导入与合并纯逻辑检查（141 项；含 v2 导出/解析、v1 旧文件兼容、非法 scheme/mode/motion 拒绝；注入 fs/dialog）；`scripts/motion-check.js` 校验动效档位与时长换算
- `scripts/nav-order-check.js`：左侧导航排序纯逻辑检查（29 项：缺省顺序、未知/重复过滤、新模块补尾、上移/下移、恢复默认、幂等）
- `scripts/size-check.js`：文件行数棘轮（配置 `scripts/size-baseline.json`；历史基线按 ref 回退链取，防止提交后抬高基线绕过）
- `scripts/size-check-cases.js`：棘轮判定用例（10 项，纯函数，不碰磁盘与 git）
- `scripts/lifecycle-smoke.js`：真实 Electron 首页阶段甘特图冒烟（旧项目迁移补齐 16949 检查表与 6 阶段 × 14 天日期/颜色及条目新结构 / 表头上方阶段色块定位与自适应时间轴 / 今天线与当前阶段高亮 / 交付物单条、自动进度与二态状态点 / 阶段弹窗颜色自定义与日期校验 / 添加阶段 / 阶段色块拖动（右拖未过阈值回弹、右拖越过互换位置、左右缘改期、左拖磁吸互换、取消还原与点击抑制）/ 交付物条中段与端点拖动、按天吸附、预览不落盘与点击抑制 / 交付物弹窗校验、添加删除 / 折叠类别 / 添加删除类别 / 删除阶段至少保留 1 个且不联动条目 / 空态，67 项）
- `scripts/new-project-preset-smoke.js`：新建项目预设冒烟（预设配置/应用/已有索引优先/0 版块/卸载、检查项激活过滤与生效树 path 带入，40 项）
- `scripts/standard-tree-smoke.js`：标准目录树资源管理器与设置文件冒烟（左树右详情选择与编辑/上传/3 棵上限/切树缺路径阻止保存/导入改名前增、3 选、导出、恢复默认/保留非设置数据/未保存离开守卫，78 项；全 IPC 桩不弹原生框）
- `scripts/template16949-smoke.js`：设置页 16949 检查表资源管理器与旧键迁移冒烟（旧键迁移 / 详情与弹窗 / 保存 5 键与导出导入边界 / 激活切换与计数 / 按树关联目录弹窗、校验与清理 / 离开未保存三按钮与保存失败留页，64 项）
- `scripts/home-nav-smoke.js`：首页左侧项目导航栏冒烟（主机厂分组无图标 / 无新建入口 / 四类计数与筛选 / 折叠展开 / 搜索项目名与主机厂名 / 输入焦点保持 / 点击切换项目同步甘特 / 主机厂添加校验与移除拦截，20 项）
- `scripts/home-files-smoke.js`：首页交付物关联目录按钮冒烟（文件夹按钮布局与单击 openPath、files/empty/missing/error 绿点与置灰、失败友好提示、缓存/focus 节流/切项目丢旧请求、首次进入请求去重与 >200 分片、rootPath 为空终态、卸载后 focus 不触发、不写 storage、自动进度条颜色不受影响、有/无图标名称左端对齐、二态状态点点击落盘 done、bridge 缺失降级，23 项）
- `scripts/nav-order-smoke.js`：左侧功能导航栏排序与设置页外观冒烟（默认顺序与 A 浅色、无 RGB 输入/四卡三明暗、实时预览与放弃回滚、保存落盘与窗口外壳主题同步、拖动换位与落盘、拖后吞点击、Esc 取消、右键菜单首末置灰与键盘操作、下移与恢复默认、保存失败回滚提示、重启保持与启动仍进首页，21 项）
- `scripts/home-insights-smoke.js`：首页增强冒烟（三栏布局与右侧等高等宽卡片贴底/内部滚动；甘特横向滚动左列冻结与名称左端对齐；自动进度三态与二态状态点；超期交付物报警排序；pin 新增必填/同日编辑不重复/聚焦名字气泡与 aria-label/右键已完成·未完成·删除/超期报警联动/编辑弹窗删除页面内确认与删除后新建可键入；待办全局增删改勾选、已完成分组折叠与会话记忆、行内编辑 Enter·失焦·Esc·空白、切项目保留、保存失败页面内提示；表头精简（角落项目信息/周数行 WKxx/底部右下角按钮/侧栏日期/底栏删除）/pin 尖端朝上、阶段右拖互换且前阶段结尾不变、未过阈值回弹、末阶段无效，56 项）
- `scripts/smoke-dom.js`：Electron 冒烟共用的渲染进程 DOM 辅助（`press` / `pressTreeTool` / `pressDirAction` 等走 `pressClick` 语义的选择、点击与等待）
- `scripts/project-flow-smoke.js`：窗口级项目流程冒烟（建项目/标签/移动/历史/清理/重启/索引同步与恢复）
- `scripts/pack.js`：打包为 Windows 独立应用（优先用本机 Electron 缓存，离线可打；旧产物不再自动删除，打包结束只打印现存产物清单）
- `scripts/pack-prune-check.js`：产物清理逻辑自检（7 项，用临时目录，不碰真实 `release/`）
- `scripts/make-shortcut.js`：创建桌面快捷方式
- `scripts/install-hooks.js`：启用 `.githooks/`（挂 npm `prepare`，`core.hooksPath` 是本地配置不能随仓库传播）
- `.githooks/pre-commit`：提交前跑 `npm run check`；`.githooks/pre-push`：推送前跑 `npm run verify`
- `.github/workflows/verify.yml`：远端门禁，`windows-latest` 跑 `npm run check`；需 `fetch-depth: 0` 才能读到 `origin/main` 的基线

## 开发

```bash
npm install         # 顺带装好 Git 钩子（.githooks：提交跑 check、推送跑 verify）
npm start
npm run check       # 纯 Node 快测：生命周期模型/首页增强/文件层/目录树/设置文件/外观/导航排序/行数棘轮/原生对话框禁用/参会人截图识别/会议监测(窗口信号/托盘气泡)/文件档案库等 25 个脚本
npm run check:assets  # 只跑项目文件档案库检查（scripts/asset-check.js）
npm run verify      # 快测 + 十二组真实 Electron 冒烟（首页甘特图 / 项目 / 预设 / 目录树与设置文件 / 16949 检查表 / 首页目录文件标识 / 首页项目导航栏 / 首页增强 / 日历 / 知识库 / 导航排序与外观 / 文件与版本），推送前跑一次
npm run smoke       # 只跑首页阶段甘特图冒烟；真实 Electron、临时目录
npm run smoke:project  # 只跑项目流程冒烟；真实 Electron、临时目录
npm run smoke:preset   # 只跑新建项目预设冒烟；真实 Electron、临时目录
npm run smoke:tree     # 只跑标准目录树与设置文件冒烟；真实 Electron、临时目录、全 IPC 桩
npm run smoke:16949    # 只跑设置页 16949 检查表与旧键迁移冒烟；真实 Electron、临时目录、全 IPC 桩
npm run smoke:files    # 只跑首页交付物关联目录按钮与目录文件标识冒烟；真实 Electron、临时目录、全 IPC 桩
npm run smoke:nav      # 只跑首页左侧项目导航栏冒烟
npm run smoke:insights # 只跑首页增强冒烟（冻结/自动进度/侧栏/待办/pin/阶段互换）
npm run smoke:nav-order # 只跑左侧功能导航栏排序与设置页外观冒烟
npm run smoke:assets   # 只跑项目文件与版本（档案库 + 面板 + 关系图）冒烟
npm run check:fs       # 只跑文件层检查；npm run check:size 只跑行数棘轮；npm run check:assets 只跑文件档案库
```

全部测试都用临时目录，不会碰真实的 `%APPDATA%\Workbench` 数据。

门禁三层，不依赖「记得跑」：

| 层 | 触发 | 内容 |
| --- | --- | --- |
| 本地提交前 | `git commit` → `.githooks/pre-commit` | `npm run check`（纯 Node 快测） |
| 本地推送前 | `git push` → `.githooks/pre-push` | `npm run verify`（快测 + 十二组 Electron 冒烟，含 `home-files-smoke.js`、`home-nav-smoke.js`、`home-insights-smoke.js`、`nav-order-smoke.js`、`assets-smoke.js`） |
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

产物落在 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/`。**旧产物不再自动删除**，打包结束只打印现存产物清单，需手动清理（`pack.js` 仍保留 `pruneReleases` 工具函数与用例，但打包主流程不调用）。

## 数据格式（v4）

`%APPDATA%\Workbench\data\workbench-data.json`，原子写入并保留 `.bak` 备份。旧版本的文件在
`%APPDATA%\Workbench\`（与 Electron 缓存同目录），首次启动自动搬到 `data\` 子目录。

- 项目：`{ id, name, customer, refs[], createdAt, fields[], stages[], links[], lifecycle, rootPath, tags[], sections[], sectionOrder[], hiddenSections[], orphanIndexes[] }`（`sections` 缺省为 `[]`，即 **0 版块**；`customer` 为主机厂字符串（空串归「未分组」）；`refs` 为项目间参考关系 `[{ id, targetId, part, note, createdAt }]`（目标项目 + 可选零件/结构≤40 字 + 说明≤200 字，缺省 `[]`）；旧 `status` 手动字段已停用（迁移兼容保留，不再读取；状态按甘特显示自动判定）；`fields/stages/links` 为已下线旧画布的遗留字段，保留不丢数据）
- 字段：`{ id, name, type, options? }`（全项目共用）
- 旧画布阶段/连线（遗留字段，不再展示）：`stages[{ id, name, status, deadline, isCurrent, values{}, x, y, w, h }]`、`links[{ id, from, to, label }]`
- 资料树：`rootPath` 为项目根目录（空串＝未绑定）；`tags[]` 为 `{ id, section, name, index, path, createdAt }`，`section` 是版块 id，`index` 只允许 `[A-Za-z0-9_-]` 且对应目录下的 `<index>.md`
- 版块：`sections[]` 为 `{ id, name, dateFolder }`；`sectionOrder[]` 与 `hiddenSections[]` 每项目独立
- 失效索引台账：`orphanIndexes[]` 记 `{ path, index, removedAt }`，清理成功即移除
- 全局：`settings.appName`、`settings.appearance.{scheme,mode}`（`scheme`: a/b/c/d，`mode`: light/dark/system；默认 `{scheme:'a',mode:'light'}`，旧 `{sidebarBg,sidebarFg}` 读到即回落 A 浅色、下次保存设置时写回新结构）、`settings.motion`（动效速度 `off/slow/normal/fast`，默认 `normal`；不进 `validateShape`、不升数据版本）、`settings.navOrder`（左侧导航顺序，模块 id 数组；不进 `validateShape`、不升数据版本、不进设置导出；缺省按模块注册顺序）、`settings.standardTrees.{trees:[{id,name,dirs}],activeId}`（1–3 棵、默认 `Default`/`default` + 45 个模板目录）、`settings.newProjectPreset.{sections:[{name,dateFolder,tags:[{name,index,path}]}]}`、`settings.template16949.{groups,items}`（全局 16949 检查表，项 `{ id, groupId, name, desc, enabled, paths }`：`enabled` 默认 true，`paths` 为 `{ 树id: 相对目录 }` 默认 {}，键按字典序稳定；旧键 `deliverableTemplate` 启动时一次性迁移并删除旧键）、`settings.mindmap.{currentColor,normalColor}`、`settings.project.{dockOrder}`、`layout.home.panels.{id}.{span,height}`（遗留）
- 设置文件导出（`workbench-settings-*.json`）：`{ kind:'workbench-settings', version:2, exportedAt, settings:{ appName, appearance:{scheme,mode}, motion, standardTrees, newProjectPreset } }`，不含项目 / 画布配色 / dockOrder / layout / 16949 检查表；导入兼容 `version:1` 旧文件（按 A 浅色）；未知字段忽略、已知字段严格校验；导入合并目录树与 3 选规则见上文「设置」一节

旧数据启动时自动迁移，结果立即落盘，原文件先备份为 `.bak`：

- **v1/v2/v3 → v4**：旧版内置三版块与旧项目结构整体退场。只保留用户设置（`appName / appearance / newProjectPreset / mindmap / settings.project.dockOrder / layout` 等）并补 v4 默认值（空预设、`standardTrees` 默认种子），`projects` 清空为 `[]`、`activeProjectId` 置 `''`；旧全局版块排序/显隐字段清除
- **v4 数据**：只做防御性清洗（设置默认值、画布坐标/尺寸/连线静默修正、`settings.template16949` 旧键迁移与补齐并剥离 `req`、每个项目补 `customer`/`status`/`refs` 默认并迁移 `lifecycle` 阶段日期/颜色、条目 `start/end/status` 与 `pins`、顶层 `todos` 与 `customers` 缺失补 `[]` 并规范化），不丢项目；`standardTrees` / 预设结构损坏时由 `migrate` 兜底补齐
- **项目文件档案库（独立目录）**：数据目录下 `assets/state.json`（`version: 1`，资产 / 版本 / 关联索引）与 `assets/blobs/<hash 前两位>/<sha256>`（按内容去重副本）；不进 `workbench-data.json`、`validateShape` 或 `DATA_VERSION`，也不随设置文件导出。
- **知识库配置（独立文件）**：数据目录下 `knowledge-prefs.json`，`{ vaultPath, autoSync, lastSyncAt, projectFolders }`（不进 `workbench-data.json`、不进 `validateShape`）；知识库笔记默认生成在用户选择的仓库目录，`.obsidian/app.json` 仅在缺失时创建，不覆盖用户已有 Obsidian 配置
- **项目 `lifecycle`**：`{ stages:[{ id, name, start, end, color }], groups:[{id,code,name}], items:[{ id, groupId, name, desc, start, end, status, path }], pins:[{ date, name, done }] }`（`path` 为相对目录，旧项目缺省补 `''`；`pins` 旧项目缺省补 `[]`，每个日期最多一个，非法日期/空名丢弃、重复保留第一个、按 `date` 排序、`done` 仅严格 true 为真）
  - `stages[].start/end` 为 `YYYY-MM-DD` 本地日期（含端点、`end >= start`、跨度 ≤3660 天），`color` 为 `#rrggbb`（缺失/非法按阶段自然顺序补色板默认色）；阶段按起止日期自然排序，旧项目缺日期时按今天为锚补齐默认 6 段 × 14 天并落盘（幂等）；当前阶段不持久化，由今天自动判定
  - `items[].start/end` 为独立于阶段的起止日期（1970–2100、`end >= start`、跨度 ≤3660 天），持久化 `status` 仅 `todo`（未完成）/`done`（已完成）；展示进度按今天自动判定：未完成且今天<开始=未开始（灰虚线）、今天>=开始=进行中（琥珀，过了结束日仍未完成仍显示进行中并触发超期）、已完成=绿色；旧 `doing` 迁为 `todo`；旧 `req` / `progress` 字段在迁移时剥离：缺 `start/end` 的旧条目按旧 `req` 非 none 阶段的最早 start / 最晚 end 推导（无 req / 全 none / 推导非法则回退首阶段区间），`status` 非法时由旧 `progress` 推导（所有所要求阶段 done 且至少一个 required→done；其余含 doing 统一为 todo；无旧 progress→todo），已有合法 `todo`/`done` 原样保留；之后阶段改期不再联动条目
  - 阶段链式互换：中段右拖按 `2*(delta-passed) > dur(next)` 依次越过后续阶段（可连续越过多个），k 之前阶段（含前一阶段结尾）与越过之后阶段位置完全不变，被越过的按原顺序前移占据原 k 区块、被拖阶段排其后，各阶段时长与首尾相连守恒；未过阈值回弹不落盘，最后一阶段右拖不生效（加长请拖右边缘）；左拖保持磁吸向前互换与首阶段左移
- **顶层 `todos`**：`[{ id, text, done }]` 全工作台共用手动待办（不随项目切换、不进 `validateShape`、不升 `DATA_VERSION`）；`text` trim 后非空且 ≤200 字、`done` 仅严格 true 为真；缺失时 `migrate` 补 `[]` 并置 `changed`
- **顶层 `customers`**：`['北汽', ...]` 显式主机厂顺序列表（含 0 项目空组；不进 `validateShape`、不升 `DATA_VERSION`）；trim、≤20 字、排除「未分组」、不区分大小写去重保序；缺失时 `migrate` 补 `[]` 并置 `changed`；导航分组顺序为 `customers` → 项目中未列入的新名称 → 未分组
  - 设置 `settings.template16949.items` 为 `{ id, groupId, name, desc, enabled, paths }`（旧模板项 `req` 数组剥离，缺省补 `enabled:true, paths:{}`）；新项目由 `project/create-flow.js` 复制 `settings.template16949` 中 `enabled !== false` 的检查项（无需启用项的类别整类不生成，全停用生成 0 类 0 项），条目默认首阶段区间、`status=todo`、`path = paths[activeTreeId] || ''`；设置页保存时清理已删除树对应 `paths` 并校验启用项路径仍在该树 `dirs` 内；`validateShape` 不校验该结构（缺失/坏结构由 migrate 与首页规范化兜底）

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

## 扩展首页

- 数据与规则：`src/modules/home/lifecycle-dates.js` + `lifecycle-config.js` + `lifecycle-pins.js` + `lifecycle-chain.js` + `lifecycle-model.js` + `lifecycle-alerts.js` + `todos-model.js` + `customers-model.js`（默认 16949 检查表 / 旧键迁移 / 日期工具 / 默认阶段与色板颜色 / 规范化与条目迁移（二态 status）/ pins 规范化 / 自动当前阶段 / 拖期计算 / 自动进度与超期报警 / 待办规范化 / 检查项 enabled、paths 与条目 path，Node 可直接 require；`todos-model.js` 由 `lib/store.js` 直接 require）
- 渲染：`src/modules/home/lifecycle-ui.js`（三栏外壳、表头角落项目信息、表头上方阶段色块与自适应时间轴（含周数行）、pin 图钉轨、今天线（进入/切项目居中）、交付物单条与二态状态点、关联目录文件夹按钮、图例、空态）；项目管理右侧参考窄轨/抽屉在 `src/modules/project/ref-rail.js`
- 交互与落盘：`src/modules/home/home-actions.js`（数据写操作与弹窗入口，全部走 `storage.update`）+ `src/modules/home/item-files.js`（关联目录按钮状态/缓存/focus 刷新/openPath）+ `src/modules/home/lifecycle-drag.js`（阶段色块与交付物条 pointer 拖动预览）+ `src/modules/home/pin-ui.js`（日期格点击换算与图钉点击/右键）+ `src/modules/home/side-panels.js`（右侧超期报警/待办局部重绘）+ `src/modules/home/module.js`（事件委托、接线、`suppressNextClick` 点击抑制、渲染与项目切换、主机厂增删）
- 弹窗：`src/modules/home/lifecycle-dialogs.js`；样式：`src/lifecycle.css`（含共享 `lc-form` 表单类与 `lc-color-*` 颜色控件、右侧栏与待办样式，16949 弹窗复用 `lc-form` 等共享类）；主题：`src/theme-light.css` / `theme-dark.css` / `theme-motion.css`（四套方案 × 浅/深变量与动效）+ `src/modules/settings/appearance-ui.js`
- 新增阶段字段 / 条目状态 / 目录按钮 / pin / 待办时同步改渲染、模型、`scripts/lifecycle-smoke.js`、`scripts/lifecycle-model-check.js`、`scripts/home-files-smoke.js`、`scripts/home-insights-check.js` 与 `scripts/home-insights-smoke.js`

## 数据容错约定

`validateShape` 只校验「缺了就运行不起来」的字段。**画布坐标、节点尺寸、连线、面板尺寸、配色一律不得写进校验**——校验失败会触发恢复流程（归档 → 回退 `.bak` → 重建），代价是用户数据被换掉。

表现层/扩展字段只由 `migrate()` / `sanitizeProjectCanvas()` 静默修正：坐标/尺寸收敛到合法范围、悬空/自环/重复连线丢弃、连线最多 500 条、标签截断 200 字；预设结构、标准目录树、全局 16949 检查表与项目 `lifecycle` 由 `ensurePreset()` / `ensureStandardTrees()` / `ensureTemplate16949()` / `ensureLifecycle()` 补默认与规范化（同样不进 `validateShape`）。

加载时若原文件无法归档（`copyFileSync` 失败），应用进入**只读保护**：不覆盖原文件，任何保存直接被拒并提示，宁可本次不可写也不丢唯一副本。
