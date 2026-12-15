# AGENTS.md · 工作台开发约定

> 原生 JS 的 Electron 桌面工作台，无前端框架、无构建。数据存 `workbench-data.json`（v4；旧 v1/v2/v3 启动升级时清空旧项目、只保留设置）。
> 动手前读完本文件即可，不必再探查仓库。
> 当前数据格式见 README「数据格式（v4）」与 `lib/store.js`；`docs/canvas-v3.md` 是画布交互/历史 v3 说明（旧项目迁移描述已过时）；`docs/archive/` 只存已落地方案的历史留档，不维护、不作依据。

## 1. 这是什么

- Electron 主进程 + 渲染层模块化外壳：`kernel` 按清单加载模块，模块间只走 `bus`；渲染层直接 `<script>` 引入，改完刷新窗口生效，无转译步骤。
- 数据落盘在主进程 `lib/store.js`，渲染层唯一写入口是 `WB.storage.update()`。
- 首页「工作流画布」与「项目管理」是同一份 `projects[]` 的两个视图：共用 `activeProjectId`，切项目两边同步。
- 新建项目默认 **0 版块**（没有内置三版块）；版块/标签来自项目内自建或设置页「新建项目预设」，预设标签路径与建树目录来自 `settings.standardTrees` 当前生效树（默认单棵 `Default`）。

## 2. 目录职责

| 路径 | 职责 |
| --- | --- |
| `main.js` | 主进程：窗口生命周期、`store:*` / `wb-project:*` / `wb-tree:*` / `wb-settings:*` IPC 注册（`registerIpc`） |
| `preload.js` | contextBridge 暴露 `wbHost`（load/save）、`wbProject`（文件能力 + `pickTreeFolder` / `defaultTreeSeed` + `getDroppedPath`）与 `wbSettings`（`exportFile` / `importFile`） |
| `src/core/` | `bus.js` 总线、`storage.js` 数据入口、`kernel.js` 模块加载/崩溃隔离、`overlay.js` 弹窗与下拉 |
| `src/modules/` | 按 `manifest.js` 登记的模块：`home/`（工作流画布、字段、布局；`fixed-stages.js` 负责 M0/M1EM/M1/M2EM/M2 固定标签补齐与锁定，`card-fit.js` 负责卡片名称字号自适应，`empty-state.js` 负责「一个项目都没有」时的空态）、`project/`（文件层项目管理；`sections.js` 负责版块拖动排序，`remove-project.js` 负责删除当前项目，`create-flow.js` 负责新建项目的「确认目录 / 按索引导入」，`index-import.js` 是导入与同名旧版块检测的纯逻辑）、`settings/`（外观名称、标准目录树、新建项目预设、配置文件导出/导入） |
| `src/app.js` | 引导：校验 `wbHost` → 读清单 → `kernel.boot()` |
| `src/appearance.css` | 外观覆盖层（加载在 `styles.css` 之后）：卡片名称区、版块拖动状态、设置页基础样式、固定标签角标；已接近 500 行上限，**新增样式写到 `src/preset.css`**（设置页预设/目录树/配置文件样式） |
| `src/modules/settings/` | 设置模块，全部草稿交互只在保存时写盘：`model.js`（名称/配色纯逻辑，Node 可 require）、`preset-model.js`（预设校验/清洗/展开）、`tree-model.js`（目录树纯逻辑，与 `lib/tree-preset.js` 同口径）、`settings-tree-merge.js`（导入目录树合并/3 选/预设校验）、`settings-file.js`（设置文件格式、严格解析、序列化、只覆写 4 键）、`theme.js`（订阅 store 事件写 `--sidebar-*`，开机即生效）、`preset-ui.js` / `tree-ui.js` / `tree-ui-dialogs.js` / `settings-file-ui.js` / `color-row.js` / `default-reset.js`（各区块与弹窗）、`module.js`（编排、保存、回滚、恢复默认、导入后刷新） |
| `lib/store.js` | 数据层（v4）：原子写、`.bak` 备份、v1/v2/v3→v4（清旧项目只保设置）、结构校验 `validateShape`、画布清洗 `sanitizeProjectCanvas`、损坏恢复 |
| `lib/project-fs.js` | 主进程文件能力：建树、索引 md、批量移动、回收站（可注入） |
| `lib/tree-preset.js` | 标准目录树唯一规则口径：normDirs、树名（`^[A-Za-z][A-Za-z0-9]*$` 1–20、大小写不敏感重名）、结构判重、≤3 棵、默认种子 `Default`（读 `assets/project-template.json`） |
| `lib/tree-scan.js` | 本地目录扫描成标准目录树（跳过隐藏/依赖/符号链接、上限截断；`pickAndScan` 注入 dialog） |
| `lib/settings-io.js` | 设置文件主进程文件层：保存/打开对话框、默认文档目录 `workbench-settings-YYYYMMDD-HHmmss.json`、8MB 上限、拒绝 UTF-16、支持 UTF-8 BOM、临时文件替换；fs/dialog 可注入，纯 Node 可测 |
| `lib/project-preset.js` | `settings.newProjectPreset` 结构兜底（缺省 `{ sections: [] }`） |
| `assets/` | 内置资源：`project-template.json`（默认目录树 `Default` 的种子目录清单，随产物发布） |
| `docs/` | 专题规范与 `archive/` 历史留档；不进产物（`pack.js` 排除） |
| `.githooks/` | 仓库自带 Git 钩子：`pre-commit` 跑 `npm run check`，`pre-push` 跑 `npm run verify`；由 `scripts/install-hooks.js` 经 npm `prepare` 自动装（`core.hooksPath` 是本地配置，不随仓库生效） |
| `.github/workflows/` | CI：`verify.yml` 在 `windows-latest` 跑 `npm run check`（`fetch-depth: 0`，否则基线抬高检查退化） |
| `.workbuddy/` | 本机 AI 工作记忆，**不入仓**（`.gitignore` 已排除）；跨会话有用的约定写进本文件 |
| `scripts/` | 自检、冒烟（画布/项目/预设/目录树与设置文件）、打包（含产物保留策略）、行数棘轮及其用例、钩子安装、快捷方式脚本 |

## 3. 模块机制

- 只注入 `manifest.js` 里 `modules` 列出的脚本（`kernel.boot`）；`src/core/*.js` **不会**自动加载，必须写进 `src/index.html` 的 script 标签。
- 条目写法：`'home'` = `modules/home/module.js`；`'home/model.js'` = 模块内部辅助脚本。拆文件时**辅助脚本在前、`module.js` 最后**。
- 辅助脚本不调 `register`，顶层不读 `storage`（数据在 `kernel.boot` 末尾才 `storage.init`，早于此时拿到的是 null）。
- 模块契约：`{ id, title, order?, mount(ctx), unmount? }`，`ctx` 给 `container / bus / storage / safe / uid`。
- 同时只有一个模块挂载：切换时先 `unmount` 旧的并 `bus.clearOwner(id)`。
- 卸载要收口：`WBOverlay.ui.closeTransient()` 关全部弹窗菜单（project / settings 模块 unmount 都调用），并销毁模块自己的草稿/监听（settings 的 `treeUI.destroy()` / `fileUI.destroy()`），移除挂到 `document.body` 的浮层。
- 设置页脚本登记顺序（辅助在前、入口最后）：`model → color-row → preset-model → tree-model → settings-tree-merge → settings-file → theme → preset-ui → tree-ui-dialogs → tree-ui → settings-file-ui → module`。树规则改动必须同步 `lib/tree-preset.js` 与 `src/modules/settings/tree-model.js`，`scripts/standard-tree-check.js` 会逐项对比两套口径。

## 4. 数据层红线

| 红线 | 位置 | 后果 |
| --- | --- | --- |
| 改 `DATA_VERSION` 或加严 `validateShape` | `lib/store.js`（`DATA_VERSION` / `validateShape`） | 旧文件校验失败 → 归档 `.corrupt-*`、回退 `.bak`、再不行覆盖为默认数据 |
| 新字段不在 `migrate()` 补默认值 | `lib/store.js`（`migrate`） | 旧数据缺字段，模块读到 undefined |
| 补默认值忘了置 `changed` | 同上 | 不落盘（`migrate` 返回 changed 才写） |
| 绕过 `storage.update()` 直接调 `wbHost.save` | `src/core/storage.js` | 破坏串行队列，产生覆盖竞态 |
| 把展示层字段写进 `validateShape` | `lib/store.js`（`validateShape`） | 一个 NaN 就让整份数据被判损坏 |
| 空 `projects` 不配 `activeProjectId: ''` | `lib/store.js`（`validateShape`） | 空工作台只认「空数组 + 空 id」这一种自洽组合 |
| 设置页保存整体替换 `settings` / 只写部分键 | `src/modules/settings/module.js`（`save`）、`src/modules/settings/settings-tree-merge.js`（`applySettingsToData`） | 会丢 `mindmap / project.dockOrder` 等其它设置；设置页保存与设置文件导入都只写 `appName / appearance / standardTrees / newProjectPreset` 四个键 |
| 渲染层按目录树重新清洗预设（静默丢标签） | `src/modules/settings/preset-ui.js` | 切树/改树后树外标签被悄悄删除；正确做法是保留标签、标红提示、保存阻止 |

展示层字段（画布几何、`links`、面板尺寸、配色、`tags/orphanIndexes/rootPath`）只由 `migrate()` / `sanitizeProjectCanvas()` 静默修正；`newProjectPreset` 与 `standardTrees` 由 `ensurePreset()` / `ensureStandardTrees()` 补结构，不进入 `validateShape`。

## 5. 命令

| 命令 | 真实入口 | 耗时 | 启窗口 | 说明 |
| --- | --- | --- | --- | --- |
| `npm run check` | `selfcheck` + `project-fs-check` + `standard-tree-check` + `tree-scan-check` + `project-index-check` + `project-index-import-check` + `project-model-check` + `new-project-preset-check` + `settings-io-check` + `appearance-check` + `store-empty-check` + `size-check` + `size-check-cases` + `pack-prune-check` | 数秒 | 否 | 纯 Node 快测；含 `tree-model` 与 `lib/tree-preset` 口径对比、设置文件解析/合并/注入 fs·dialog 用例 |
| `npm run verify` | `npm run check` + `run-smoke` + `project-flow-smoke` + `new-project-preset-smoke` + `standard-tree-smoke` | 约 20 秒 | 是，`show:false` | 合并/推送前完整门禁：纯 Node 快测 + 四组 Electron 冒烟 |
| `npm run smoke` | `scripts/run-smoke.js` → `canvas-smoke.js` | 数秒 | 是，`show:false` | 派发鼠标事件验证拖动/连线/缩放 |
| `npm run smoke:project` | `scripts/project-flow-smoke.js` | 数秒 | 是，`show:false` | 建项目/标签/移动/历史/清理/重启（47 项） |
| `npm run smoke:preset` | `scripts/new-project-preset-smoke.js` | 数秒 | 是，`show:false` | 预设配置/应用/已有索引优先/0 版块/恢复默认确认/卸载清理（37 项） |
| `npm run smoke:tree` | `scripts/standard-tree-smoke.js` | 数秒 | 是，`show:false` | 目录树编辑/上传/3 棵上限/缺路径阻止保存/导入改名新增/3 选/导出/恢复默认；全 IPC 桩，绝不弹原生框（68 项） |
| `npm run check:fs` / `check:size` | 同名脚本 | <1 秒 | 否 | 只跑文件层或只跑行数棘轮 |
| `npm run pack` | `scripts/pack.js` | 数秒 | 否 | 产物 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/Workbench.exe`；`overwrite:false`；运行锁 `.packing` + 完成标记 `.last-pack`：60 秒内源码未变则拒绝重复打包（`-- --force` 绕过）；旧产物不再自动删除，需手动清理 |
| `npm start` | `main.js` | 秒级 | 是 | 日常开发启动 |

打包：产物 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/`，`overwrite:false`，排除规则见 `pack.js`（`assets/` 必须随包），版本读 `package.json`。两道互不干扰的防线：`release/.packing` 是运行锁（`acquireLock`，wx 排他创建、死 pid 先 rename 搬走再校验搬走的仍是那张死锁、然后重建），`release/.last-pack` 是完成标记（`markDone`）；`skipReason` 在开打前判「60 秒内且源码 mtime 未变」就直接中止（`npm run pack -- --force` 绕过）——专门挡「同一条命令被执行两次」的串行接力，锁只挡并发。**完成标记不能塞进锁**：那会让下一次打包走非原子覆盖，并发下重新打出两份。旧产物**不再自动删除**，打包结束只用 `listReleases()` 打印现存清单。

## 6. 开发约定（oil-dev）

- 快测：`npm run check`（纯 Node、无窗口，约 5 秒，见上表）
- 重测：`npm run verify`（追加两个真实 Electron 冒烟，约 15 秒）
- 门禁：`pre-commit` 自动跑 `check`、`pre-push` 自动跑 `verify`（`.githooks/`，`npm install` 时自动装）；远端 CI（`.github/workflows/verify.yml`）跑 `check`。发布前另跑 `npm run pack`
- 逃生口：`git commit --no-verify` / `git push --no-verify`（有意保留，用完在提交说明里写明原因）
- 基线抬高：`size-check` 按 `WB_BASELINE_REF` → `origin/<GITHUB_BASE_REF>` → `origin/main` → `HEAD` 取历史基线；本地 `origin/main` 是上次 fetch 的快照，久不 fetch 时判定只会更严不会更松
- 高风险：`lib/store.js`、`lib/project-fs.js`、`lib/settings-io.js`、`lib/tree-preset.js`、`main.js`、`preload.js` 的 IPC 通道、`src/core/**`、`assets/project-template.json`
- 禁改：`docs/archive/**`（历史留档，只读）、`node_modules/`
- 文件上限：`500`（`scripts/` 为 `800`；存量见 `scripts/size-baseline.json`，只降不升）。`src/appearance.css` 已近上限，设置页新增样式写 `src/preset.css`

## 7. 测试隔离红线

- 必须 `WB_DATA_DIR` 指向临时目录（`lib/store.js:554`）；禁止读写真实 `%APPDATA%\Workbench` 数据，参考 `scripts/selfcheck.js:19`。
- 不弹系统对话框：`pickDirectory` / `pickAndScan` / 设置文件导出导入都会开原生 dialog。用例走 `createProjectFs({ ... })` / `createSettingsIo({ dialog, fs })` 注入替身，或只测下层函数；Electron 冒烟用 IPC 桩（`wb-tree:pick-folder`、`wb-tree:default-seed`、`wb-settings:export/import`）绝不调用原生框。
- 设置文件导出导入测试：`settings-io-check.js` 注入 fs/dialog 覆盖原子写失败清理、8MB、UTF-16/BOM；`standard-tree-smoke.js` 用注入 dialog 的 `createSettingsIo` 走真实文本读写，临时文件全部在 `os.tmpdir()`。
- 不进系统回收站：`trash` 可注入（`lib/project-fs.js:121`），测试传 stub 记录调用，可模拟失败。
- 不调真实外部服务；不依赖真实桌面交互，DOM 层用 `executeJavaScript` 驱动（`scripts/canvas-smoke.js`）。
- `size-check.js` 只读文件行数；判定逻辑是纯函数 `evaluate()`，失败分支用合成数据覆盖（`scripts/size-check-cases.js`，10 项，不碰 git）。
- 产物清理用 `os.tmpdir()` 造 fixture（`scripts/pack-prune-check.js`），**不得**对仓库里的 `release/` 跑测试删除。
- 钩子安装脚本（`scripts/install-hooks.js`）刻意「失败不阻塞」：非 git 目录、无写权限、打包产物内都直接跳过。

## 8. 风险目录与高风险操作

| 等级 | 文件 / 操作 |
| --- | --- |
| 高 | `lib/store.js`、`lib/project-fs.js`、`lib/settings-io.js`（覆盖写用户选择的导出目标、读外部文件）、`lib/tree-preset.js`（标准目录树口径）、`main.js` 与 `preload.js` 的 IPC 通道、`scripts/pack.js` 打包配置、`assets/project-template.json`、任何删除/移动文件（`moveFiles` / `trashIndex`） |
| 中 | `src/core/*`（影响所有模块）、`src/modules/manifest.js`（漏登记 = 模块静默消失）、`scripts/size-baseline.json`（改高基线等于放闸）、`.githooks/*`（影响每一次提交/推送）、`.github/workflows/*`（影响远端门禁） |

改高风险项先补测试；改完至少跑 `npm run check`，动 IPC 或交互再加 `npm run verify`。

## 9. 代码规范

- 单文件超过 500 行且还要加独立逻辑 → 先拆，拆法先例见 `project/drop.js`、`settings/tree-ui-dialogs.js`、`settings/settings-tree-merge.js`。存量超限的 7 个文件登记在 `scripts/size-baseline.json`，**只许降不许升**，由 `npm run check:size` 拦截；新建文件硬上限 500（`scripts/` 800）。
- 用户输入必须校验：索引名 `/^[A-Za-z0-9_-]+$/`（渲染层 `src/modules/project/model.js` 与 `lib/project-fs.js` 同口径，两处同改）；项目名去 `[\\/:*?"<>|]`、首尾点空格，限 40 字；版块名限 10 字（`model.js` 的 `SECTION_NAME_MAX`，索引里更长的旧名导入时截断并计数）。
- 标准目录树：`lib/tree-preset.js` 与 `src/modules/settings/tree-model.js` 同口径（normDirs、树名正则、结构判重、≤3 棵、默认种子），改动必须两边同步并由 `scripts/standard-tree-check.js` 对比；渲染层拿不到 `assets/`，默认树种子只通过主进程 `wb-tree:default-seed` 取。
- 设置文件：严格校验不用 `normalize` 兜底；导入只覆写 `appName / appearance / standardTrees / newProjectPreset` 四个键，保留 `mindmap / project.dockOrder / layout / projects`；`MAX_FILE_BYTES` 主进程与渲染层统一 8MB。
- 弹窗/下拉统一用 `src/core/overlay.js`（`openDialog` / `dropdown` / `closeTransient`），不要各写一份。
- 点击统一用 `WBOverlay.pressClick`（mouseup 且按下 <500ms），拖放落点用 `suppressNextClick`；悬浮按钮按住满 1 秒进拖拽排序（`project/dock.js`）。
- 路径比较在 Windows 下大小写不敏感：先 `path.resolve` 再 `toLowerCase()`，与 `lib/project-fs.js` 判定同口径。
- 模块内沿用 IIFE + `var` + `'use strict'`；`lib/` 与 `scripts/` 用 `const`。注释写「为什么」，关键分支都已有先例，跟着写。

## 10. 已知技术债

- `src/styles.css` 2148 行是最大单体（无构建、纯 CSS，拆分要同步改引用）；`src/appearance.css` 490 行接近上限，设置页新样式放 `src/preset.css`。
- `home/canvas.js`、`home/module.js`、`project/module.js` 等存量文件仍登记在行数基线；拖放已拆到 `drop.js`、设置页目录树弹窗拆到 `tree-ui-dialogs.js`、导入合并拆到 `settings-tree-merge.js`（manifest 里都登记在入口之前）。
- 清理弹窗与目录树/配置文件弹窗的勾选交互仍靠 DOM + `executeJavaScript` 冒烟覆盖；纯逻辑部分都有 Node 用例。
- `release/` 每个产物较大；`pack.js` 不再自动清理旧产物（本机删除被安全钩子拦成回收站且失败，且删不删由人决定），目录会持续累积，需定期手动清。
- `docs/archive/` 两篇留档可整目录删。
- 四组 Electron 冒烟（画布/项目/预设/目录树与设置文件）**只在本地 `pre-push` 跑**，CI 只跑纯 Node 的 `check`：`windows-latest` 无交互桌面，Electron 能否起窗口未验证；改跑 `ubuntu-latest` 需 `xvfb`，且冒烟脚本里的 Windows 路径假设未测过。
- 基线抬高检查比的是本地 `origin/main`（上次 fetch 的快照）；推送后自动具备「已提交也能抓」的能力。
