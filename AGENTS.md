# AGENTS.md · 工作台开发约定

> 原生 JS 的 Electron 桌面工作台，无前端框架、无构建。数据存 `workbench-data.json`（v4；旧 v1/v2/v3 启动升级时清空旧项目、只保留设置）。
> 本文件只保留红线与路由；目录全量职责、模块机制、测试隔离、打包、规范细则见 `docs/dev-guide.md`。

## 1. 这是什么

- Electron 主进程 + 渲染层模块化外壳：`kernel` 按 `manifest.js` 加载模块，模块间只走 `bus`；渲染层直接 `<script>` 引入，改完刷新窗口生效。
- 数据落盘在主进程 `lib/store.js`，渲染层唯一写入口是 `WB.storage.update()`。
- 首页「项目阶段甘特图」（时间轴表头上方阶段色块 + 交付物连续进度条，原工作流画布与左侧阶段行/泳道分段/阶段拖拽重排已删除）与「项目管理」共用 `projects[]` 与 `activeProjectId`，切项目两边同步。
- 生命周期口径唯一来源 `src/modules/home/lifecycle-model.js`、扩展配置 `lifecycle-config.js` 与日期工具 `home/lifecycle-dates.js`（UMD）：全局 16949 检查表 `settings.template16949`（项 `{id,groupId,name,desc,enabled,paths}`，默认 `enabled:true, paths:{}`；旧键 `deliverableTemplate` 启动迁移并删旧键、剥离旧 `req` 数组）→ 新项目复制为独立 `project.lifecycle`（`stages[{id,name,start,end,color}]` 按起止日期自然排序、当前阶段按今天自动判定；`items[{id,groupId,name,desc,start,end,status,path}]`，`status` ∈ todo|doing|done 整体进度，`path` 为相对目录默认 `''`；只复制 `enabled !== false` 的检查项，无激活项的类别整类不生成）。
- 新建项目默认 **0 版块**；版块/标签来自项目内自建或设置页「新建项目预设」，预设标签路径与建树目录来自 `settings.standardTrees` 当前生效树（默认单棵 `Default`）；项目 `item.path` 取模板 `paths[activeId]`；设置页保存校验启用项检查项在各树中的 `paths`，删树/导入/重置同步清理悬空配置。
- 数据格式见 `README.md`「数据格式（v4）」。

## 2. 核心目录与任务路由

| 任务 / 改动区域 | 入口 | 细节 / 坑 |
| --- | --- | --- |
| 首页生命周期模型、默认 16949 检查表、阶段日期与颜色、条目迁移、拖期计算 | `src/modules/home/lifecycle-model.js`、`lifecycle-config.js`、`home/lifecycle-dates.js` | 唯一口径，Node 可 require（model 依赖 dates/config）；`store.migrate` 与首页共用；旧键迁移在 `ensureTemplate16949()`；改后跑 `selfcheck` + `scripts/lifecycle-model-check.js` + `scripts/lifecycle-smoke.js` |
| 首页甘特渲染 / 拖拽 / 交互 / 弹窗 / 关联目录按钮 / 样式 | `home/{lifecycle-ui,module,lifecycle-drag,lifecycle-dialogs,item-files}.js`、`src/lifecycle.css` | 模板字符串必须过 `esc()`；事件委托；阶段色块与交付物条 pointer 拖动改期（预览在 `lifecycle-drag.js`，松手才一次 `storage.update`），拖后调 `suppressNextClick` + 时间戳抑制误点击；所有写盘走 `storage.update`；`item.path` 非空时左侧文件夹按钮与 `dirsHaveFiles` 状态/绿点逻辑在 `item-files.js`（不写 storage） |
| 设置页「16949 检查表」 | `src/modules/settings/template16949-ui.js`、`template16949-dialogs.js`、`template16949-path.js`、`settings/module.js` | 左树右详情资源管理器；草稿交互，保存时一次写 5 键并清理/校验启用项关联目录路径；关联目录区与路径选择弹窗在 `template16949-path.js`；设置页离开未保存三按钮守卫在 `leave-guard.js`（`guardLeave` 由 `kernel.open` 调用，异步确认后才跳转） |
| 设置页「标准目录树」资源管理器 | `src/modules/settings/{tree-ui,tree-view,tree-ui-dialogs}.js`、`src/preset.css` | 左树右详情 + 顶部图标工具条；视图拼装在 `tree-view.js`、草稿与操作在 `tree-ui.js` |
| 新建项目（复制 16949 检查表） | `src/modules/project/create-flow.js` | 依赖 `lifecycle-model.js`（及 `lifecycle-config.js` / `lifecycle-dates.js`）先加载；复制 `settings.template16949` 中启用项为项目独立 `lifecycle`（条目默认首阶段区间、status=todo、path 取当前生效树 paths[activeId]） |
| 数据迁移 / 校验 / 清洗 | `lib/store.js` | 新增字段在 `migrate()` 补默认并置 `changed`；不进 `validateShape` |
| 项目管理 / 拖放 / 索引 | `src/modules/project/*`、`lib/project-fs.js`、`lib/dir-files.js` | 纯逻辑在 `model.js`（Node 可测）；文件操作可注入替身；`dirsHaveFiles` 批量探测相对目录是否有文件（只返回状态枚举，安全边界/限额/不跟随链接） |
| 设置 / 目录树 / 设置文件 | `src/modules/settings/*`、`lib/tree-preset.js`、`lib/settings-io.js` | 树规则 `lib/tree-preset.js` 与 `settings/tree-model.js` 两边同步；导入合并见 `settings-tree-merge.js` |
| 模块登记 / 脚本顺序 | `src/modules/manifest.js`、`src/index.html` | 辅助脚本在前、`module.js` 最后；首页顺序 `lifecycle-dates → lifecycle-config → lifecycle-chain → lifecycle-model → lifecycle-ui → lifecycle-dialogs → lifecycle-drag → item-files → module`；设置页 `template16949-path` 在 `template16949-ui` 前、`leave-guard` 在 `module` 前；新增/改名脚本必须登记；`src/core/*.js` 只在 `index.html` 加载 |
| 样式 | `styles.css` 通用 / `appearance.css` 外观 / `preset.css` 设置页 / `lifecycle.css` 首页甘特图 / `project-title.css` 项目名 | `appearance.css` 接近 500 行，新增样式写 `preset.css`；`preset.css` 含资源管理器 `.ex-*` / `.st-*` / `.t16949-*`；`lifecycle.css` 的 `lc-form` 等共享表单类被 16949 弹窗复用，不要改类名 |
| 图标 | `assets/icons/*.png`（同步本地库 `C:/Users/SU/Pictures/icon/workbench-icons-linear`） | 512×512 透明底、统一描边约 38px/512、界面统一 20px 显示；新图标必须同描边同尺寸并同步图标库；已统一重做集合见 `docs/dev-guide.md` §7 |
| 测试与门禁 | `scripts/*`、`.githooks/`、`.github/workflows/` | 分组见 `docs/dev-guide.md` §8（含 `scripts/home-files-smoke.js`）；`scripts/smoke-dom.js` 为 Electron 冒烟共用 DOM 辅助 |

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
| `lifecycle` 阶段漏 `start/end`/颜色，或条目漏独立 `start/end/status`/`path` | 阶段 `YYYY-MM-DD` 含端点、`end >= start`、跨度 ≤3660 天、`color` 为 `#rrggbb`（缺失/非法补色板默认色）；阶段按起止日期自然排序、当前阶段不持久化按今天自动判定；删阶段至少保留 1 个且不联动条目；条目 `start/end` 独立于阶段、跨度 ≤3660 天、`status` 为 todo|doing|done、`path` 为相对目录默认 `''`；旧 `req/progress` 迁移后剥离；16949 检查项 `enabled` 默认 true、`paths` 键排序稳定且保存前按当前草稿树清理/校验 |
| 设置页离开未保存：有草稿切走不确认直接卸载，或校验失败仍跳转 | 走 `leave-guard.js` 三按钮守卫；「保存并离开」必须保存成功才跳转，失败留在设置页显示错误；遮罩/×/Esc 等价继续编辑并释放锁 |
| 阶段色块 / 交付物条拖拽结束后不抑制点击 | 拖完误触发阶段编辑弹窗 / 误切交付物状态；必须 `suppressNextClick` + 时间戳忽略 450ms 内误点击（拖动中只预览，松手才一次写盘） |
| 新图标描边/尺寸不一致或未同步图标库 | 界面图标粗细不一；必须 512×512 透明底、约 38px 描边、统一 20px 显示并同步 `workbench-icons-linear` |
| 渲染层按目录树重新清洗预设 | 切树/改树后树外标签被悄悄删除；正确做法是保留标签、标红提示、保存阻止 |
| 测试读写真实数据或弹原生框 | 必须 `WB_DATA_DIR` 指临时目录、dialog/fs/trash 注入替身或 IPC 桩（详见 `docs/dev-guide.md` §4） |
| 单文件超过上限不拆 | 500 行（`scripts/` 800）；存量见 `scripts/size-baseline.json`，只降不升 |

## 4. 命令速查

| 命令 | 说明 | 耗时 / 窗口 |
| --- | --- | --- |
| `npm run check` | 纯 Node 快测（15 个脚本：生命周期模型与旧键迁移、自检、文件层、目录树、扫描、索引、预设、设置文件、外观、空库、行数棘轮） | ~4 秒 / 否 |
| `npm run verify` | `check` + 六组 Electron 冒烟（首页甘特图 / 项目流程 / 新建预设 / 目录树与设置文件 / 16949 检查表 / 首页目录文件标识） | 约 20 余秒 / 是，`show:false` |
| `npm run smoke` | 只跑首页阶段甘特图冒烟 `scripts/lifecycle-smoke.js`（64 项） | 数秒 / 是 |
| `npm run smoke:project` / `smoke:preset` / `smoke:tree` / `smoke:16949` / `smoke:files` | 单独跑对应冒烟（47 / 40 / 76 / 62 / 22 项） | 数秒 / 是 |
| `npm run check:fs` / `check:size` | 只跑文件层或行数棘轮 | <1 秒 / 否 |
| `npm run pack` | 打包到 `release/<时间戳>/Workbench-win32-x64/`；60 秒内重复拒绝（`-- --force` 绕过）；旧产物不自动删 | 数秒 / 否 |
| `npm start` | 日常开发启动 | 秒级 / 是 |

## 5. 开发约定（oil-dev）

- 快测：`npm run check`（纯 Node、无窗口，约 4 秒）
- 重测：`npm run verify`（追加六组真实 Electron 冒烟，约 20 余秒）
- 门禁：`pre-commit` 跑 check、`pre-push` 跑 verify（`.githooks/`，`npm install` 自动装）；CI 只跑 `check`；发布前另跑 `npm run pack`。逃生口 `--no-verify`（提交说明写明原因）。
- 文件上限：500 行（`scripts/` 800），存量基线见 `scripts/size-baseline.json` 只降不升。
- 基线：`size-check` 按 `WB_BASELINE_REF` → `origin/<GITHUB_BASE_REF>` → `origin/main` → `HEAD` 取历史基线。
- 高风险：`lib/store.js`、`lib/project-fs.js`、`lib/settings-io.js`、`lib/tree-preset.js`、`main.js`、`preload.js`、`scripts/pack.js`、`assets/project-template.json`、`src/core/**`；改前补测试，改完至少跑快测，动 IPC 或交互加跑 verify。
- 禁改：`node_modules/`、`release/` 内既有产物（测试只碰 `os.tmpdir()`）。
- 规范：弹窗用 `WBOverlay`（`openDialog` / `dropdown`），点击用 `WBOverlay.pressClick`（首页阶段色块/交付物条拖拽落点用 `suppressNextClick`（pointer 拖动在 `home/lifecycle-drag.js`）），模块离开守卫用可选 `guardLeave(ctx, nav)`（返回 true / false / Promise<boolean>，`kernel.open` 同步返回并在确认后跳转），模块 IIFE + `var` + `'use strict'`，`lib/` / `scripts/` 用 `const`；细则见 `docs/dev-guide.md` §7。
- 打包双防线（运行锁 `.packing` + 完成标记 `.last-pack`）与既有技术债见 `docs/dev-guide.md` §5、§9。
