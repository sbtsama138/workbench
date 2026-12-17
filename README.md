# 中文个人工作台 v0.0.9

Electron 桌面应用。双击桌面快捷方式「工作台」启动，无需命令行。

## 功能

- **首页 · 项目阶段甘特图**（替代原工作流画布）：横向可滚动的时间轴（今天蓝色竖线贯穿全图）；左侧固定列只放交付物类别与条目（名称 + 起止日期范围），右侧按日期定位；时间轴表头从上到下是「阶段色块 + 月份 + 日期刻度」，长跨度自动加宽日宽/刻度步长避免 DOM 爆炸
  - 阶段色块：位于月份/日期刻度上方，按各阶段 `start/end` 在时间轴上定位（left=起始日偏移、width=时长），按时间自然排序；默认 6 个阶段 `M0 → M1EM → M1 → M2EM → M2 → Freeze` 各 14 天从项目创建当天起顺排，配色默认按阶段顺序取色板（红 / 蓝 / 黄 / 绿 / 深色 + 备用色），阶段 `color` 支持自定义 `#rrggbb`；当前阶段按今天自动判定并高亮描边（顶栏显示当前阶段、阶段 x/N、今天）
  - 阶段交互：点击色块（非拖动）打开编辑弹窗（名称 / 起止日期 / 颜色 / 删除，至少保留 1 个）；拖色块中段整体平移（保留时长）、拖左右边缘改 start/end，按天吸附、最短 1 天、1970–2100、单阶段跨度 ≤3660 天；拖动中只预览，松手才落盘且抑制误点击；新增阶段默认从最后阶段结束次日开始 14 天、颜色取色板下一色
  - 交付物单条：每条交付物在右侧只渲染一条连续圆角横条（按独立 `start/end` 定位），整体进度 `status` 三态可辨（todo 虚线浅底 / doing 琥珀 / done 绿色），条上状态点点击循环 `todo → doing → done → todo`；拖条左端改 start、右端改 end、中段整体平移（按天吸附、最短 1 天、跨度 ≤3660 天）；交付物起止日期独立于阶段，阶段改期不再联动条目
  - 完整管理：类别折叠、增删改；交付物增删改（名称 / 所属类别 / 起止日期 / 描述，含独立校验文案）；图例（整体进度三态 + 当前阶段 + 今天）；项目下拉切换
  - 交付物关联目录：条目 `path` 非空时左侧缩进内显示文件夹按钮（已有文件叠绿点 / 空目录无点 / 缺失或检测失败置灰并提示），悬停 title 显示相对/绝对路径；点击用系统文件管理器打开 `rootPath + path`，不触发编辑、状态切换或拖拽；旧项目缺 `path` 自动补空串
  - 首页是当前项目的生命周期视图；首次打开旧项目会自动补齐默认 16949 检查表内容、阶段日期与颜色，并把旧条目的按阶段要求/进度迁移为独立起止日期与整体状态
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
  - **标准目录树**（资源管理器：左树右详情双栏 + 顶部图标工具条）：默认单棵 `Default`（45 个目录）；最多 3 棵、至少 1 棵，名称 `^[A-Za-z][A-Za-z0-9]*$`（1–20 字符，大小写不敏感重名），结构（清洗排序后的目录集合、大小写不敏感）不能重复；左侧可展开树（folder 图标、折叠、选中高亮），右侧显示选中项详情与子项列表（添加子目录 / 重命名 / 删除）；可逐行添加子目录、重命名（子孙前缀自动联动）、连带删除子树；可上传本地文件夹扫描成新树（只新增，不改已有树）；顶部工具条：添加根目录 / 上传本地文件夹 / 设为当前生效 / 重命名选中项 / 删除选中项（不能删当前生效树，至少保留 1 棵）；切换当前生效树决定新建项目建哪些目录
  - **16949 检查表**（资源管理器：左树右详情双栏 + 顶部图标工具条）：全局维护 5 类 31 项检查项（类别代号 / 名称 / 检查项名称 / 描述）；检查项可激活 / 停用（默认激活，左侧绿点 / 未激活空心标签置灰，详情与编辑弹窗均可切换；新建项目只复制激活项，整类无激活项时不生成该类别，全停用生成 0 类 0 项）；检查项按标准目录树分别配置关联目录 `paths[treeId]`（详情「关联目录」区逐树显示未设置/相对路径/失效红标，路径弹窗先选树再选顶层或嵌套目录或清空；保存时校验启用项路径，失效阻断并指明检查项/树/路径，停用项不阻塞；删树/导入移除树/重置时清理悬空配置）；删光类别保存为合法空检查表 `{ groups: [], items: [] }`（不会还原默认）；设置文件导出 / 导入不包含也不覆盖该表
  - 设置页离开未保存守卫：有未保存修改切到其它模块时弹「继续编辑 / 不保存并离开 / 保存并离开」三按钮（遮罩/×/Esc 等价继续编辑；保存失败留在设置页显示错误），无未保存直接切换
  - **新建项目预设**：版块 / 标签 / 按日期归档；标签路径从草稿当前生效的目录树里点选。切换/编辑目录树导致预设标签路径缺失时**不静默丢标签**：相关标签标红、列出受影响标签、保存被阻止，改标签或切回后在保存
  - **配置文件导出 / 导入**：导出为 JSON（只含工作台名称、导航栏配色、标准目录树、新建项目预设 4 项，不含项目/画布配色/布局/16949 检查表）；导入严格校验（坏 JSON / 版本 / 颜色 / 名称 / 树名 / 目录 / 预设路径等整份拒绝，8MB 上限，支持 UTF-8 BOM、拒绝 UTF-16）。目录树按结构合并：同结构同名复用、同结构不同名给现有树改名（保留 id 不新增）、新结构按导入名新增；合并超过 3 棵时弹「保留 3 棵目录树」恰好选 3 棵并单选 1 棵生效，再按所选生效树校验预设；确认后只覆写上面 4 个设置键，保留 mindmap / dockOrder / layout / 项目 / 16949 检查表；取消任何一步都不改数据
- 模块化框架 + 统一通信总线；单个模块崩溃不影响其他模块

## 目录

- `main.js`：主进程，窗口生命周期与 `store:*` / `wb-project:*` / `wb-tree:*` / `wb-settings:*` IPC
- `preload.js`：contextBridge 暴露 `wbHost`（数据读写）、`wbProject`（文件层能力 + `pickTreeFolder` / `defaultTreeSeed` + `dirsHaveFiles` + `getDroppedPath`）与 `wbSettings`（`exportFile` / `importFile`）
- `lib/store.js`：本地数据读写（v4）、校验、旧版（v1/v2/v3 → v4）清旧项目仅留设置、画布坐标清洗
- `lib/project-fs.js`：主进程文件能力（建树、索引 md、批量移动、回收站，均可注入替身）
- `lib/dir-files.js`：目录文件状态批量探测 `dirsHaveFiles(rootPath, relPaths)`（files/empty/missing/error，安全边界、忽略隐藏与 Thumbs.db/desktop.ini、不跟随符号链接、异步限额）
- `lib/tree-preset.js`：标准目录树规则（normDirs / 树名 / 结构判重 / ≤3 / 种子 Default 树）唯一口径
- `lib/tree-scan.js`：本地目录扫描成标准目录树（跳过隐藏/依赖/符号链接，上限截断）
- `lib/settings-io.js`：设置文件导出 / 导入的主进程文件层（保存/打开对话框、8MB 限制、拒绝 UTF-16、支持 UTF-8 BOM、临时文件原子替换；fs/dialog 可注入）
- `src/core/bus.js`：通信总线
- `src/core/kernel.js`：模块加载、导航、崩溃隔离
- `src/core/storage.js`：渲染进程唯一数据写入口
- `src/core/overlay.js`：弹窗与下拉菜单（`openDialog` / `dropdown` / `closeTransient` / `pressClick`）
- `src/modules/manifest.js`：模块与模块内部脚本清单
- `src/modules/home/`：首页模块（阶段甘特图 + 交付物单条进度条）
  - `lifecycle-dates.js`：纯日期帮助（`dateParts / formatDate / todayStr / addDays / daysBetween` 等，UMD，Node 可 require；`manifest.js` 登记在 `lifecycle-model.js` 之前）
  - `lifecycle-config.js`：16949 检查项 `enabled/paths` 与条目 `path` 规范化 / 生效树解析 / 按当前树清理与校验 paths（UMD，Node 可 require；`manifest.js` 登记在 `lifecycle-model.js` 之前）
  - `lifecycle-model.js`：生命周期纯逻辑（默认 16949 检查表 / 旧键迁移 / 阶段颜色与自然排序 / 缺日期补齐 / 自动当前阶段 / 旧 `req/progress` → 条目 `start/end/status` 迁移 / 拖期纯计算 `dragRange` / 汇总，Node 可 require，`lib/store.js` 迁移共用）
  - `item-files.js`：首页关联目录文件夹按钮交互（批量 dirsHaveFiles 状态贴 DOM 局部更新、绿点/置灰、缓存与 focus 节流刷新、token 丢弃旧请求、openPath 打开与失败提示、不写 storage）
  - `lifecycle-ui.js`：首页渲染（顶栏、表头上方阶段色块与自适应月/日刻度、交付物单条连续条与状态点、图例、空态）
  - `lifecycle-dialogs.js`：交付物（含起止日期）/ 类别 / 阶段（名称、起止日期与颜色）编辑弹窗
  - `lifecycle-drag.js`：阶段色块与交付物条的 pointer 拖拽预览（按天吸附、最短 1 天、越界收敛；松手回调一次落盘，不读写 storage）
  - `module.js`：模块入口、事件委托、拖后点击抑制、storage 写入与项目切换
  - `src/lifecycle.css`：首页甘特图样式（含共享 `lc-form` 表单类，16949 弹窗复用）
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
  - `preset-ui.js` / `tree-ui.js` / `tree-view.js` / `tree-ui-dialogs.js` / `settings-file-ui.js` / `template16949-ui.js` / `template16949-dialogs.js` / `template16949-path.js` / `leave-guard.js` / `color-row.js` / `default-reset.js`：设置页各区块与弹窗（草稿交互，不直接写 storage）；标准目录树与 16949 检查表为「左树右详情」资源管理器（`tree-ui.js` 管工具栏 / 选中 / 草稿操作，`tree-view.js` 拼左树右详情 HTML；16949 的树 / 详情与类别、检查项弹窗在 `template16949-ui.js` / `template16949-dialogs.js`，关联目录区与路径选择弹窗在 `template16949-path.js`，离开未保存三按钮守卫在 `leave-guard.js`）
  - `module.js`：设置页骨架、草稿保存（一次 `storage.update` 写 5 项：名称 / 配色 / 标准目录树 / 新建项目预设 / 16949 检查表；保存前清理失效树 paths 并校验启用项关联目录）、回滚、恢复默认、导入套用后刷新、离开未保存守卫接入（`guardLeave`）
- `assets/project-template.json`：默认目录树 `Default` 的种子目录清单（随产物发布，恢复默认时由主进程读取）
- `assets/icons/*.png`：11 个统一线性图标（512×512 透明底、描边约 38px、界面统一按 20px 显示；与本地图标库 `workbench-icons-linear` 同步的随包副本）：`chevron-down / dashboard / folder / minus / plus / settings`（本次统一重做）+ `check / edit / file / trash / upload`（本次新增）
- `docs/dev-guide.md`：开发细则（目录职责、模块机制、数据层细节、测试隔离、打包、规范、技术债）；`docs/` 不进产物
- `scripts/lifecycle-model-check.js`：生命周期纯逻辑与 16949 旧键迁移用例（旧键迁移 / 默认阶段与颜色 / 旧 `req/progress` 迁移 / 当前阶段 / 校验与拖期 / 检查项 `enabled/paths` 与条目 `path` 规范化、生效树 path 复制与路径校验清理 / store.migrate 集成与幂等，175 项）
- `scripts/selfcheck.js`：数据迁移 v4 与纯逻辑自检
- `scripts/project-fs-check.js`：文件层建树 / 移动 / 回收站 / 路径判定 / `dirsHaveFiles` 批量状态、realpath 与逐段 lstat 拒绝链接/junction 安全边界检查（124 项）
- `scripts/standard-tree-check.js`：目录树 pure 逻辑 + 渲染层 tree-model 与主进程口径一致性检查（116 项）
- `scripts/tree-scan-check.js`：本地目录扫描纯逻辑检查（34 项）
- `scripts/settings-io-check.js`：设置文件导出/导入与合并纯逻辑检查（128 项；注入 fs/dialog）
- `scripts/size-check.js`：文件行数棘轮（配置 `scripts/size-baseline.json`；历史基线按 ref 回退链取，防止提交后抬高基线绕过）
- `scripts/size-check-cases.js`：棘轮判定用例（10 项，纯函数，不碰磁盘与 git）
- `scripts/lifecycle-smoke.js`：真实 Electron 首页阶段甘特图冒烟（旧项目迁移补齐 16949 检查表与 6 阶段 × 14 天日期/颜色及条目新结构 / 表头上方阶段色块定位与自适应时间轴 / 今天线与当前阶段高亮 / 交付物单条与状态点循环 / 阶段弹窗颜色自定义与日期校验 / 添加阶段 / 阶段色块拖动改期、取消还原与点击抑制 / 交付物条中段与端点拖动、按天吸附、预览不落盘与点击抑制 / 交付物弹窗校验、添加删除 / 折叠类别 / 添加删除类别 / 删除阶段至少保留 1 个且不联动条目 / 空态，64 项）
- `scripts/new-project-preset-smoke.js`：新建项目预设冒烟（预设配置/应用/已有索引优先/0 版块/卸载、检查项激活过滤与生效树 path 带入，40 项）
- `scripts/standard-tree-smoke.js`：标准目录树资源管理器与设置文件冒烟（左树右详情选择与编辑/上传/3 棵上限/切树缺路径阻止保存/导入改名前增、3 选、导出、恢复默认/保留非设置数据/未保存离开守卫，76 项；全 IPC 桩不弹原生框）
- `scripts/template16949-smoke.js`：设置页 16949 检查表资源管理器与旧键迁移冒烟（旧键迁移 / 详情与弹窗 / 保存 5 键与导出导入边界 / 激活切换与计数 / 按树关联目录弹窗、校验与清理 / 离开未保存三按钮与保存失败留页，62 项）
- `scripts/home-files-smoke.js`：首页交付物关联目录按钮冒烟（文件夹按钮布局与单击 openPath、files/empty/missing/error 绿点与置灰、失败友好提示、缓存/focus 节流/切项目丢旧请求、首次进入请求去重与 >200 分片、rootPath 为空终态、卸载后 focus 不触发、不写 storage、拖拽/条颜色不受影响、bridge 缺失降级，22 项）
- `scripts/smoke-dom.js`：Electron 冒烟共用的渲染进程 DOM 辅助（`press` / `pressTreeTool` / `pressDirAction` 等走 `pressClick` 语义的选择、点击与等待）
- `scripts/project-flow-smoke.js`：窗口级项目流程冒烟（建项目/标签/移动/历史/清理/重启/索引同步与恢复，47 项）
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
npm run check       # 纯 Node 快测：生命周期模型与旧键迁移 + 文件/预设/目录树/设置文件/行数棘轮等 15 个脚本
npm run verify      # 快测 + 六组真实 Electron 冒烟（首页甘特图 / 项目 / 预设 / 目录树与设置文件 / 16949 检查表 / 首页目录文件标识），推送前跑一次
npm run smoke       # 只跑首页阶段甘特图冒烟；真实 Electron、临时目录
npm run smoke:project  # 只跑项目流程冒烟；真实 Electron、临时目录
npm run smoke:preset   # 只跑新建项目预设冒烟；真实 Electron、临时目录
npm run smoke:tree     # 只跑标准目录树与设置文件冒烟；真实 Electron、临时目录、全 IPC 桩
npm run smoke:16949    # 只跑设置页 16949 检查表与旧键迁移冒烟；真实 Electron、临时目录、全 IPC 桩
npm run smoke:files    # 只跑首页交付物关联目录按钮与目录文件标识冒烟；真实 Electron、临时目录、全 IPC 桩
npm run check:fs       # 只跑文件层检查；npm run check:size 只跑行数棘轮
```

全部测试都用临时目录，不会碰真实的 `%APPDATA%\Workbench` 数据。

门禁三层，不依赖「记得跑」：

| 层 | 触发 | 内容 |
| --- | --- | --- |
| 本地提交前 | `git commit` → `.githooks/pre-commit` | `npm run check`（纯 Node 快测） |
| 本地推送前 | `git push` → `.githooks/pre-push` | `npm run verify`（快测 + 六组 Electron 冒烟，含 `home-files-smoke.js`） |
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

- 项目：`{ id, name, createdAt, fields[], stages[], links[], lifecycle, rootPath, tags[], sections[], sectionOrder[], hiddenSections[], orphanIndexes[] }`（`sections` 缺省为 `[]`，即 **0 版块**；`fields/stages/links` 为已下线旧画布的遗留字段，保留不丢数据）
- 字段：`{ id, name, type, options? }`（全项目共用）
- 旧画布阶段/连线（遗留字段，不再展示）：`stages[{ id, name, status, deadline, isCurrent, values{}, x, y, w, h }]`、`links[{ id, from, to, label }]`
- 资料树：`rootPath` 为项目根目录（空串＝未绑定）；`tags[]` 为 `{ id, section, name, index, path, createdAt }`，`section` 是版块 id，`index` 只允许 `[A-Za-z0-9_-]` 且对应目录下的 `<index>.md`
- 版块：`sections[]` 为 `{ id, name, dateFolder }`；`sectionOrder[]` 与 `hiddenSections[]` 每项目独立
- 失效索引台账：`orphanIndexes[]` 记 `{ path, index, removedAt }`，清理成功即移除
- 全局：`settings.appName`、`settings.appearance.{sidebarBg,sidebarFg}`、`settings.standardTrees.{trees:[{id,name,dirs}],activeId}`（1–3 棵、默认 `Default`/`default` + 45 个模板目录）、`settings.newProjectPreset.{sections:[{name,dateFolder,tags:[{name,index,path}]}]}`、`settings.template16949.{groups,items}`（全局 16949 检查表，项 `{ id, groupId, name, desc, enabled, paths }`：`enabled` 默认 true，`paths` 为 `{ 树id: 相对目录 }` 默认 {}，键按字典序稳定；旧键 `deliverableTemplate` 启动时一次性迁移并删除旧键）、`settings.mindmap.{currentColor,normalColor}`、`settings.project.{dockOrder}`、`layout.home.panels.{id}.{span,height}`（遗留）
- 设置文件导出（`workbench-settings-*.json`）：`{ kind:'workbench-settings', version:1, exportedAt, settings:{ appName, appearance, standardTrees, newProjectPreset } }`，不含项目 / 画布配色 / dockOrder / layout / 16949 检查表；未知字段忽略、已知字段严格校验；导入合并目录树与 3 选规则见上文「设置」一节

旧数据启动时自动迁移，结果立即落盘，原文件先备份为 `.bak`：

- **v1/v2/v3 → v4**：旧版内置三版块与旧项目结构整体退场。只保留用户设置（`appName / appearance / newProjectPreset / mindmap / settings.project.dockOrder / layout` 等）并补 v4 默认值（空预设、`standardTrees` 默认种子），`projects` 清空为 `[]`、`activeProjectId` 置 `''`；旧全局版块排序/显隐字段清除
- **v4 数据**：只做防御性清洗（设置默认值、画布坐标/尺寸/连线静默修正、`settings.template16949` 旧键迁移与补齐并剥离 `req`、每个项目的 `lifecycle` 阶段日期/颜色与条目 `start/end/status` 迁移补齐），不丢项目；`standardTrees` / 预设结构损坏时由 `migrate` 兜底补齐
- **项目 `lifecycle`**：`{ stages:[{ id, name, start, end, color }], groups:[{id,code,name}], items:[{ id, groupId, name, desc, start, end, status, path }] }`（`path` 为相对目录，旧项目缺省补 `''`）
  - `stages[].start/end` 为 `YYYY-MM-DD` 本地日期（含端点、`end >= start`、跨度 ≤3660 天），`color` 为 `#rrggbb`（缺失/非法按阶段自然顺序补色板默认色）；阶段按起止日期自然排序，旧项目缺日期时按今天为锚补齐默认 6 段 × 14 天并落盘（幂等）；当前阶段不持久化，由今天自动判定
  - `items[].start/end` 为独立于阶段的起止日期（1970–2100、`end >= start`、跨度 ≤3660 天），`status` ∈ `todo|doing|done` 为整体进度；旧 `req` / `progress` 字段在迁移时剥离：缺 `start/end` 的旧条目按旧 `req` 非 none 阶段的最早 start / 最晚 end 推导（无 req / 全 none / 推导非法则回退首阶段区间），`status` 由旧 `progress` 推导（有 doing→doing；所有所要求阶段 done 且至少一个 required→done；否则 todo；无旧 progress→todo），已有合法新字段原样保留；之后阶段改期不再联动条目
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

- 数据与规则：`src/modules/home/lifecycle-dates.js` + `lifecycle-config.js` + `lifecycle-model.js`（默认 16949 检查表 / 旧键迁移 / 日期工具 / 默认阶段与色板颜色 / 规范化与条目迁移 / 自动当前阶段 / 拖期计算 / 状态循环 / 汇总 / 检查项 enabled、paths 与条目 path，Node 可直接 require）
- 渲染：`src/modules/home/lifecycle-ui.js`（顶栏、表头上方阶段色块与自适应时间轴、今天线、交付物单条与状态点、关联目录文件夹按钮、图例、空态）
- 交互与落盘：`src/modules/home/item-files.js`（关联目录按钮状态/缓存/focus 刷新/openPath）+ `src/modules/home/lifecycle-drag.js`（阶段色块与交付物条 pointer 拖动预览）+ `src/modules/home/module.js`（事件委托、松手落盘、`suppressNextClick` 点击抑制、storage 更新、项目切换）
- 弹窗：`src/modules/home/lifecycle-dialogs.js`；样式：`src/lifecycle.css`（含共享 `lc-form` 表单类与 `lc-color-*` 颜色控件，16949 弹窗复用 `lc-form` 等共享类）
- 新增阶段字段 / 条目状态 / 目录按钮时同步改渲染、模型、`scripts/lifecycle-smoke.js`、`scripts/lifecycle-model-check.js` 与 `scripts/home-files-smoke.js`

## 数据容错约定

`validateShape` 只校验「缺了就运行不起来」的字段。**画布坐标、节点尺寸、连线、面板尺寸、配色一律不得写进校验**——校验失败会触发恢复流程（归档 → 回退 `.bak` → 重建），代价是用户数据被换掉。

表现层/扩展字段只由 `migrate()` / `sanitizeProjectCanvas()` 静默修正：坐标/尺寸收敛到合法范围、悬空/自环/重复连线丢弃、连线最多 500 条、标签截断 200 字；预设结构、标准目录树、全局 16949 检查表与项目 `lifecycle` 由 `ensurePreset()` / `ensureStandardTrees()` / `ensureTemplate16949()` / `ensureLifecycle()` 补默认与规范化（同样不进 `validateShape`）。

加载时若原文件无法归档（`copyFileSync` 失败），应用进入**只读保护**：不覆盖原文件，任何保存直接被拒并提示，宁可本次不可写也不丢唯一副本。
