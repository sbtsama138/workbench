# AGENTS.md · 工作台开发约定

> 原生 JS 的 Electron 桌面工作台，无前端框架、无构建。数据存 `workbench-data.json`（v3）。
> 动手前读完本文件即可，不必再探查仓库。

## 1. 这是什么

- Electron 主进程 + 渲染层模块化外壳：`kernel` 按清单加载模块，模块之间只走 `bus`，不走直接调用。
- 渲染层直接 `<script>` 引入脚本，改完刷新窗口生效；没有打包/转译步骤。
- 数据落盘在主进程 `lib/store.js`，渲染层唯一写入口是 `WB.storage.update()`。

## 2. 目录职责

| 路径 | 职责 |
| --- | --- |
| `main.js` | 主进程：窗口生命周期、`store:*` 与 `wb-project:*` IPC 注册（`main.js:38`） |
| `preload.js` | contextBridge 暴露 `window.wbHost`（load/save）与 `window.wbProject`（文件能力 + `getDroppedPath`） |
| `src/core/` | `bus.js` 总线、`storage.js` 数据入口、`kernel.js` 模块加载/崩溃隔离、`overlay.js` 弹窗与下拉 |
| `src/modules/` | 按 `manifest.js` 登记的模块：`home/`（工作流画布、字段、布局）、`project/`（文件层项目管理） |
| `src/app.js` | 引导：校验 `wbHost` → 读清单 → `kernel.boot()` |
| `lib/store.js` | 数据层：原子写、`.bak` 备份、迁移、结构校验、损坏恢复 |
| `lib/project-fs.js` | 主进程文件能力：建树、索引 md、批量移动、回收站（可注入） |
| `assets/` | 内置资源，如 `project-template.json` |
| `scripts/` | 自检、冒烟、打包、快捷方式脚本 |

## 3. 模块机制

- 只注入 `src/modules/manifest.js:13` 里列出的脚本（`src/core/kernel.js:359`）。`src/core/*.js` **不会**自动加载，必须写进 `src/index.html:45` 起那 4 行。
- 条目写法：`'home'` = `modules/home/module.js`；`'home/model.js'` = 模块内部辅助脚本。拆文件时**辅助脚本在前、`module.js` 最后**。
- 辅助脚本不调 `register`，顶层不读 `storage`（数据在 `kernel.js:413` 才 init，早于此时拿到的是 null）。
- 模块契约：`{ id, title, order?, mount(ctx), unmount? }`，`ctx` 给 `container / bus / storage / safe / uid`。
- 同时只有一个模块挂载：切换时先 `unmount` 旧的并 `bus.clearOwner(id)`（`kernel.js:269`）。
- 卸载要收口：调 `WBOverlay.ui.closeTransient()` 关全部弹窗菜单（`src/modules/project/module.js:1237`），并移除自己挂到 `document.body` 的浮层。

## 4. 数据层红线

| 红线 | 位置 | 后果 |
| --- | --- | --- |
| 改 `DATA_VERSION` 或加严 `validateShape` | `lib/store.js:23` / `:396` | 旧文件校验失败 → 归档 `.corrupt-*`、回退 `.bak`、再不行覆盖为默认数据（`store.js:625`） |
| 新字段不在 `migrate()` 补默认值 | `lib/store.js:228` | 旧数据缺字段，模块读到 undefined |
| 补默认值忘了置 `changed` | 同上 | 不落盘（`store.js:616` 只在 changed 时写） |
| 绕过 `storage.update()` 直接调 `wbHost.save` | `src/core/storage.js:81` | 破坏串行队列，产生覆盖竞态 |
| 把展示层字段写进 `validateShape` | `lib/store.js:396` | 一个 NaN 就让整份数据被判损坏 |

展示层字段（画布 `x/y/w/h`、`links`、面板 `span/height`、配色、`tags/orphanIndexes/rootPath`）一律只由 `migrate()` / `sanitizeProjectCanvas()` 静默修正（`lib/store.js:131`、`:314`）。

## 5. 命令

| 命令 | 真实入口 | 耗时 | 启窗口 | 说明 |
| --- | --- | --- | --- | --- |
| `npm run check` | `scripts/selfcheck.js` | 秒级 | 否 | 纯 Node；当前 62 项，覆盖迁移/校验/画布几何/项目纯逻辑/清理汇总 |
| `node scripts/project-fs-check.js` | 同名 | 秒级 | 否 | 临时目录；当前 81 项，覆盖建树/移动/回收站/路径状态 |
| `npm run smoke` | `scripts/run-smoke.js` → `canvas-smoke.js` | 数十秒 | 是，`show:false` | 真实渲染进程派发鼠标事件，验证拖动/连线/缩放 |
| `npm run smoke:project` | `scripts/project-flow-smoke.js` | 数十秒 | 是，`show:false` | 窗口级流程冒烟：建项目/标签/移动/历史/清理/重启，30 项；全程用临时目录与回收站替身 |
| `npm run pack` | `scripts/pack.js` | 约 5 秒 | 否 | 产物 `release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/Workbench.exe`；`overwrite:false`，每次一个新时间戳目录 |
| `npm start` | `main.js` | 秒级 | 是 | 日常开发启动 |

打包细节：

- `out` 是 `release/<YYYYMMDD-HHmmss>/`（`scripts/pack.js:61`），打包器会在里面再套一层 `Workbench-win32-x64/`；`overwrite:false`（`pack.js:62`），实跑约 5 秒，示例 `release/20261209-195249/Workbench-win32-x64/Workbench.exe`。
- 排除规则（`pack.js:17`）：`release/`、`dist/`、`build/`、`scripts/`、`docs/`、`.verify/`、`.workbuddy/`、`node_modules/`、`*.lnk`、`.gitignore`、`AGENTS.md` 都不进包；`assets/` 保留（模板必须随包）。
- 版本号读 `package.json` 的 `version`（`pack.js:20`，当前 `0.0.3`），不再写死。

## 6. 测试隔离红线

- 必须 `WB_DATA_DIR` 指向临时目录（`lib/store.js:554` 优先读它）；禁止读写真实 `%APPDATA%\Workbench\data\workbench-data.json`。参考 `scripts/selfcheck.js:19`。
- 不弹系统对话框：`pickDirectory` 会开原生 dialog（`lib/project-fs.js:125`）。用例走 `createProjectFs({ ... })` 注入替身，或只测下层函数。
- 不进系统回收站：`trash` 可注入（`lib/project-fs.js:121`），测试传 stub 记录调用，可模拟失败。
- 不调真实外部服务；不依赖真实桌面交互，DOM 层用 `executeJavaScript` 驱动（`scripts/canvas-smoke.js`）。

## 7. 风险目录与高风险操作

| 等级 | 文件 / 操作 |
| --- | --- |
| 高 | `lib/store.js`、`lib/project-fs.js`、`main.js` 与 `preload.js` 的 IPC 通道、`scripts/pack.js` 打包配置、任何删除/移动文件（`moveFiles` / `trashIndex`） |
| 中 | `src/core/*`（影响所有模块）、`src/modules/manifest.js`（漏登记 = 模块静默消失） |

改高风险项先补测试；改完至少跑 `npm run check` + `node scripts/project-fs-check.js`，动 IPC 或交互再加 `npm run smoke` / `npm run smoke:project`。

## 8. 代码规范

- 单文件超过 500 行且还要加独立逻辑 → 先拆。现状已超：`project/module.js` 871、`home/canvas.js` 1015、`home/module.js` 949（`project/drop.js` 426 是上一次拆出来的）。
- 用户输入必须校验：索引名 `/^[A-Za-z0-9_-]+$/`（`src/modules/project/model.js:21` 与 `lib/project-fs.js:22` 同口径，两处都要改）；项目名去掉 `[\\/:*?"<>|]`、首尾点空格，限 40 字（`src/modules/project/dialogs.js:55`）。
- 弹窗/下拉统一用 `src/core/overlay.js`（`openDialog` / `dropdown` / `closeTransient`），不要各写一份。
- 点击统一用 `WBOverlay.pressClick`（mouseup 且按下 <500ms），拖放落点用 `suppressNextClick`。
- 路径比较在 Windows 下大小写不敏感：先 `path.resolve` 再 `toLowerCase()`，与 `lib/project-fs.js` 判定同口径。
- 模块内沿用 IIFE + `var` + `'use strict'`；`lib/` 与 `scripts/` 用 `const`。注释写「为什么」，关键分支都已有先例，跟着写。

## 9. 已知技术债

- `src/modules/project/module.js` 871 行、`src/modules/project/drop.js` 426 行：拖放逻辑已拆到 `drop.js`，`manifest` 里登记在 `module.js` 之前；`module.js` 仍偏大但暂不再拆，另两个大户是 `home/canvas.js`、`home/module.js`。
- 清理失效索引的 DOM 层仍缺自动用例：`model.js` 的 `summarize` 已有纯函数用例、窗口冒烟也覆盖了清理流程，但弹窗内的勾选交互仍靠人手点（`src/modules/project/cleanup.js` 只剩 DOM）。
- `release/` 下的历史产物会累积，没有自动清理，需手动删旧时间戳目录。
