# AGENTS.md · 工作台开发约定

> 原生 JS 的 Electron 桌面工作台，无前端框架、无构建。数据存 `workbench-data.json`（v3）。
> 动手前读完本文件即可，不必再探查仓库。
> 画布与 v3 数据规格细节 → `docs/canvas-v3.md`；`docs/archive/` 只存已落地方案的历史留档，不维护、不作依据。

## 1. 这是什么

- Electron 主进程 + 渲染层模块化外壳：`kernel` 按清单加载模块，模块间只走 `bus`；渲染层直接 `<script>` 引入，改完刷新窗口生效，无转译步骤。
- 数据落盘在主进程 `lib/store.js`，渲染层唯一写入口是 `WB.storage.update()`。
- 首页「工作流画布」与「项目管理」是同一份 `projects[]` 的两个视图：共用 `activeProjectId`，切项目两边同步。

## 2. 目录职责

| 路径 | 职责 |
| --- | --- |
| `main.js` | 主进程：窗口生命周期、`store:*` 与 `wb-project:*` IPC 注册（`main.js:38`） |
| `preload.js` | contextBridge 暴露 `window.wbHost`（load/save）与 `window.wbProject`（文件能力 + `getDroppedPath`） |
| `src/core/` | `bus.js` 总线、`storage.js` 数据入口、`kernel.js` 模块加载/崩溃隔离、`overlay.js` 弹窗与下拉 |
| `src/modules/` | 按 `manifest.js` 登记的模块：`home/`（工作流画布、字段、布局；`fixed-stages.js` 负责 M0/M1EM/M1/M2EM/M2 固定标签补齐与锁定，`card-fit.js` 负责卡片名称字号自适应，`empty-state.js` 负责「一个项目都没有」时的空态）、`project/`（文件层项目管理；`sections.js` 负责版块拖动排序，`remove-project.js` 负责删除当前项目，`create-flow.js` 负责新建项目的「确认目录 / 按索引导入」，`index-import.js` 是导入与同名旧版块检测的纯逻辑）、`settings/`（全局导航栏配色与名称） |
| `src/app.js` | 引导：校验 `wbHost` → 读清单 → `kernel.boot()` |
| `src/appearance.css` | 外观覆盖层（加载在 `styles.css` 之后）：卡片名称区、版块拖动状态、设置页、固定标签角标；因 `styles.css` 触到行数基线，新增样式一律写这里 |
| `src/modules/settings/` | 外观模块，**只调左侧导航栏配色（背景/文字两项）与工作台名称**：`model.js`（纯逻辑，可 Node require）、`theme.js`（订阅 store 事件写 `--sidebar-*` 变量，开机即生效）、`module.js`（设置页） |
| `lib/store.js` | 数据层：原子写、`.bak` 备份、迁移、结构校验、损坏恢复 |
| `lib/project-fs.js` | 主进程文件能力：建树、索引 md、批量移动、回收站（可注入） |
| `assets/` | 内置资源：`project-template.json`（新项目资料树模板，随产物发布） |
| `docs/` | 专题规范与 `archive/` 历史留档；不进产物（`pack.js:18` 排除） |
| `.githooks/` | 仓库自带 Git 钩子：`pre-commit` 跑 `npm run check`，`pre-push` 跑 `npm run verify`；由 `scripts/install-hooks.js` 经 npm `prepare` 自动装（`core.hooksPath` 是本地配置，不随仓库生效） |
| `.github/workflows/` | CI：`verify.yml` 在 `windows-latest` 跑 `npm run check`（`fetch-depth: 0`，否则基线抬高检查退化） |
| `.workbuddy/` | 本机 AI 工作记忆，**不入仓**（`.gitignore` 已排除）；跨会话有用的约定写进本文件 |
| `scripts/` | 自检、冒烟、打包（含产物保留策略）、行数棘轮及其用例、钩子安装、快捷方式脚本 |

## 3. 模块机制

- 只注入 `manifest.js:13` 列出的脚本（`kernel.js:359`）；`src/core/*.js` **不会**自动加载，必须写进 `src/index.html:45` 起那 4 行。
- 条目写法：`'home'` = `modules/home/module.js`；`'home/model.js'` = 模块内部辅助脚本。拆文件时**辅助脚本在前、`module.js` 最后**。
- 辅助脚本不调 `register`，顶层不读 `storage`（数据在 `kernel.js:414` 才 init，早于此时拿到的是 null）。
- 模块契约：`{ id, title, order?, mount(ctx), unmount? }`，`ctx` 给 `container / bus / storage / safe / uid`。
- 同时只有一个模块挂载：切换时先 `unmount` 旧的并 `bus.clearOwner(id)`（`kernel.js:269`）。
- 卸载要收口：`WBOverlay.ui.closeTransient()` 关全部弹窗菜单（`project/module.js:832`、`:861`），并移除挂到 `document.body` 的浮层。

## 4. 数据层红线

| 红线 | 位置 | 后果 |
| --- | --- | --- |
| 改 `DATA_VERSION` 或加严 `validateShape` | `lib/store.js:23` / `:396` | 旧文件校验失败 → 归档 `.corrupt-*`、回退 `.bak`、再不行覆盖为默认数据（`store.js:625`） |
| 新字段不在 `migrate()` 补默认值 | `lib/store.js:228` | 旧数据缺字段，模块读到 undefined |
| 补默认值忘了置 `changed` | 同上 | 不落盘（`store.js:616` 只在 changed 时写） |
| 绕过 `storage.update()` 直接调 `wbHost.save` | `src/core/storage.js:81` | 破坏串行队列，产生覆盖竞态 |
| 把展示层字段写进 `validateShape` | `lib/store.js:396` | 一个 NaN 就让整份数据被判损坏 |
| 空 `projects` 不配 `activeProjectId: ''` | `lib/store.js:400` | 空工作台只认「空数组 + 空 id」这一种自洽组合；项目被截断丢失却留着旧 id 时仍判损坏，恢复流程照旧触发 |

展示层字段（画布几何、`links`、面板尺寸、配色、`tags/orphanIndexes/rootPath`）只由 `migrate()` / `sanitizeProjectCanvas()` 静默修正（`lib/store.js:131`、`:314`）。

## 5. 命令

| 命令 | 真实入口 | 耗时 | 启窗口 | 说明 |
| --- | --- | --- | --- | --- |
| `npm run check` | `selfcheck` + `project-fs-check` + `project-model-check` + `appearance-check` + `store-empty-check` + `size-check` + `size-check-cases` + `pack-prune-check` | 约 5 秒（实测 3–5） | 否 | 纯 Node 快测，265 项 |
| `npm run verify` | 上面八个 + 两个冒烟 | 约 15 秒（实测 11–19） | 是，`show:false` | 合并/推送前的完整门禁，335 项 |
| `npm run smoke` | `scripts/run-smoke.js` → `canvas-smoke.js` | 约 7 秒 | 是，`show:false` | 派发鼠标事件验证拖动/连线/缩放，40 项 |
| `npm run smoke:project` | `scripts/project-flow-smoke.js` | 约 4 秒 | 是，`show:false` | 建项目/标签/移动/历史/清理/重启，30 项 |
| `npm run check:fs` / `check:size` | 同名脚本 | <1 秒 | 否 | 只跑文件层（81 项）或只跑行数棘轮 |
| `npm run pack` | `scripts/pack.js` | 约 5 秒（实测 5–6） | 否 | 产物 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/Workbench.exe`；`overwrite:false`；运行锁 `.packing` + 完成标记 `.last-pack`：60 秒内源码未变则拒绝重复打包（`-- --force` 绕过）；旧产物不再自动删除，需手动清理 |
| `npm start` | `main.js` | 秒级 | 是 | 日常开发启动 |

打包：产物 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/`（`pack.js:344`），`overwrite:false`（`:355`），排除见 `pack.js:18`（`assets/` 必须随包），版本读 `package.json`（`:21`）。两道互不干扰的防线：`release/.packing` 是运行锁（`acquireLock`，`:194`，wx 排他创建、死 pid 先 rename 搬走再校验搬走的仍是那张死锁、然后重建），`release/.last-pack` 是完成标记（`markDone`，`:293`）；`skipReason`（`:276`）在开打前判「60 秒内且 `SOURCE_WATCH` 源码 mtime 未更新」就直接中止（`npm run pack -- --force` 绕过）——专门挡「同一条命令被执行两次」的串行接力（实测一条命令会先后启动两次 npm，间隔≈一次打包耗时），锁只挡并发。**完成标记不能塞进锁**：那会让下一次打包走非原子覆盖，并发下重新打出两份。旧产物**不再自动删除**（本机删除被安全钩子拦成回收站且失败，删不删由人决定）；`pruneReleases()`（`:73`）保留为可选能力，打包结束只用 `listReleases()`（`:310`）打印现存清单。

## 6. 开发约定（oil-dev）

- 快测：`npm run check`（纯 Node、无窗口，约 5 秒，见上表）
- 重测：`npm run verify`（追加两个真实 Electron 冒烟，约 15 秒）
- 门禁：`pre-commit` 自动跑 `check`、`pre-push` 自动跑 `verify`（`.githooks/`，`npm install` 时自动装）；远端 CI（`.github/workflows/verify.yml`）跑 `check`。发布前另跑 `npm run pack`
- 逃生口：`git commit --no-verify` / `git push --no-verify`（有意保留，用完在提交说明里写明原因）
- 基线抬高：`size-check` 按 `WB_BASELINE_REF` → `origin/<GITHUB_BASE_REF>` → `origin/main` → `HEAD` 取历史基线；本地 `origin/main` 是上次 fetch 的快照，久不 fetch 时判定只会更严不会更松
- 高风险：`lib/store.js`、`lib/project-fs.js`、`main.js`、`preload.js`、`src/core/**`、`assets/project-template.json`
- 禁改：`docs/archive/**`（历史留档，只读）、`node_modules/`
- 文件上限：`500`（`scripts/` 为 `800`；存量见 `scripts/size-baseline.json`，只降不升）

## 7. 测试隔离红线

- 必须 `WB_DATA_DIR` 指向临时目录（`lib/store.js:554`）；禁止读写真实 `%APPDATA%\Workbench` 数据，参考 `scripts/selfcheck.js:19`。
- 不弹系统对话框：`pickDirectory` 会开原生 dialog（`lib/project-fs.js:125`）。用例走 `createProjectFs({ ... })` 注入替身，或只测下层函数。
- 不进系统回收站：`trash` 可注入（`lib/project-fs.js:121`），测试传 stub 记录调用，可模拟失败。
- 不调真实外部服务；不依赖真实桌面交互，DOM 层用 `executeJavaScript` 驱动（`scripts/canvas-smoke.js`）。
- `size-check.js` 只读文件行数；判定逻辑是纯函数 `evaluate()`，失败分支用合成数据覆盖（`scripts/size-check-cases.js`，10 项，不碰 git）。
- 产物清理用 `os.tmpdir()` 造 fixture（`scripts/pack-prune-check.js`），**不得**对仓库里的 `release/` 跑测试删除。
- 钩子安装脚本（`scripts/install-hooks.js`）刻意「失败不阻塞」：非 git 目录、无写权限、打包产物内都直接跳过。

## 8. 风险目录与高风险操作

| 等级 | 文件 / 操作 |
| --- | --- |
| 高 | `lib/store.js`、`lib/project-fs.js`、`main.js` 与 `preload.js` 的 IPC 通道、`scripts/pack.js` 打包配置、`assets/project-template.json`、任何删除/移动文件（`moveFiles` / `trashIndex`） |
| 中 | `src/core/*`（影响所有模块）、`src/modules/manifest.js`（漏登记 = 模块静默消失）、`scripts/size-baseline.json`（改高基线等于放闸）、`.githooks/*`（影响每一次提交/推送）、`.github/workflows/*`（影响远端门禁） |

改高风险项先补测试；改完至少跑 `npm run check`，动 IPC 或交互再加 `npm run verify`。

## 9. 代码规范

- 单文件超过 500 行且还要加独立逻辑 → 先拆，拆法先例见 `project/drop.js`（从 `module.js` 拆出 426 行）。当前超限的 7 个文件登记在 `scripts/size-baseline.json`，**只许降不许升**，由 `npm run check:size` 拦截；新建文件硬上限 500（`scripts/` 800）。
- 用户输入必须校验：索引名 `/^[A-Za-z0-9_-]+$/`（`model.js:21` 与 `lib/project-fs.js:22` 同口径，两处同改）；项目名去 `[\\/:*?"<>|]`、首尾点空格，限 40 字（`dialogs.js:55`）；版块名限 10 字（`model.js` 的 `SECTION_NAME_MAX`，索引里更长的旧名导入时截断并计数）。
- 弹窗/下拉统一用 `src/core/overlay.js`（`openDialog` / `dropdown` / `closeTransient`），不要各写一份。
- 点击统一用 `WBOverlay.pressClick`（mouseup 且按下 <500ms），拖放落点用 `suppressNextClick`；悬浮按钮按住满 1 秒进拖拽排序（`project/dock.js`）。
- 路径比较在 Windows 下大小写不敏感：先 `path.resolve` 再 `toLowerCase()`，与 `lib/project-fs.js` 判定同口径。
- 模块内沿用 IIFE + `var` + `'use strict'`；`lib/` 与 `scripts/` 用 `const`。注释写「为什么」，关键分支都已有先例，跟着写。

## 10. 已知技术债

- `src/styles.css` 2148 行是最大单体（无构建、纯 CSS，拆分要同步改引用）。
- `home/canvas.js` 1015、`home/module.js` 949、`project/module.js` 871 行仍偏大；拖放已拆到 `drop.js`（manifest 里登记在 `module.js` 之前）。
- 清理弹窗的勾选交互仍靠人手点（`cleanup.js` 只剩 DOM）；`model.summarize` 有纯函数用例、`smoke:project` 覆盖流程。
- `release/` 每个产物约 269MB；`pack.js` 不再自动清理旧产物（本机删除被安全钩子拦成回收站且失败，且删不删由人决定），目录会持续累积，需定期手动清。
- `docs/archive/` 两篇留档可整目录删。
- 两组 Electron 冒烟（70 项）**只在本地 `pre-push` 跑**，CI 只跑纯 Node 的 `check`：`windows-latest` 无交互桌面，Electron 能否起窗口未验证；改跑 `ubuntu-latest` 需 `xvfb`，且冒烟脚本里的 Windows 路径假设未测过。
- 基线抬高检查比的是本地 `origin/main`（上次 fetch 的快照）。当前 `origin/main` 里还没有基线表，所以在首次推送前会回退到 `HEAD`，只覆盖「改了还没提交」这一种情况；推送后自动具备「已提交也能抓」的能力。
