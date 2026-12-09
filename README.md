# 中文个人工作台 v0.0.3

Electron 桌面应用。双击桌面快捷方式「工作台」启动，无需命令行。

## 功能

- **工作流画布**：自由排版。拖动节点摆位（按 22px 网格吸附）、框选多个、拖右下角改大小；从节点四边圆点拖到另一个节点即建连线，选中连线可拖端点改接、按 Delete 删除
- **视图**：滚轮缩放（含触控板捏合）、Shift+滚轮横向平移、空格/中键拖动平移、右上角「适应窗口」；背景点阵随缩放/平移与吸附网格同步
- **右键节点**编辑：改名、勾选完成、改截止日期、设为当前阶段、增删字段、删除阶段；**右键空白**在落点新建阶段
- **自定义字段**：项目级字段表（所有阶段共用），支持文本、数字、货币、百分比、日期、单选、多选、复选框、进度、评分、链接、人员
- **超期报警**：每次渲染检查「未完成且已过截止日期」的节点，汇总成列表；画布节点同步标红
- **标签配色**：工作流面板右上角 ⚙ → 更改标签颜色，用 RGB 三个值分别设置「当前阶段」「非当前阶段」底色
- **可调布局**：点「编辑布局」进入色块预览，拖动色块右下角调整宽高，退出即保存；新面板登记后自动纳入
- 模块化框架 + 统一通信总线；单个模块崩溃不影响其他模块

## 目录

- `main.js`：主进程，窗口生命周期与 IPC
- `lib/store.js`：本地数据读写、v1→v3 迁移、校验、画布几何补齐与清洗
- `src/core/bus.js`：通信总线
- `src/core/kernel.js`：模块加载、导航、崩溃隔离
- `src/core/storage.js`：渲染进程唯一数据写入口
- `src/modules/manifest.js`：模块与模块内部脚本清单
- `src/modules/home/`：首页模块
  - `module.js`：骨架、布局编辑、对话框、事件编排
  - `panels.js`：首页面板注册表（新增元素从这里加）
  - `canvas.js`：自由画布（视口滚轮缩放/平移、节点拖动吸附与改大小、框选、连线增删改）
  - `canvas-model.js`：画布纯逻辑（网格吸附、连接点、贝塞尔路径、命中检测）
  - `fields.js`：字段类型注册表（展示 + 编辑控件）
  - `ui.js`：对话框、下拉菜单
  - `model.js`：日期、超期、配色、堆叠坐标（纯函数，可被 Node 直接测）
- `docs/canvas-v3.md`：画布与数据 v3 的规格说明
- `scripts/selfcheck.js`：数据迁移与纯逻辑自检
- `scripts/canvas-smoke.js`：真实 Electron 画布交互冒烟（拖动吸附/连线/删除/滚轮缩放）
- `scripts/pack.js`：打包为 Windows 独立应用（优先用本机 Electron 缓存，离线可打）
- `scripts/make-shortcut.js`：创建桌面快捷方式

## 开发

```bash
npm install
npm start
npm run check   # 数据迁移 / 画布几何 / 连线清洗自检，使用临时目录
npm run smoke   # 真实 Electron 里跑拖动吸附、连线、删除、滚轮缩放，使用临时目录
```

国内镜像安装 Electron：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
```

打包：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm run pack
```

## 数据格式（v3）

`%APPDATA%\Workbench\data\workbench-data.json`，原子写入并保留 `.bak` 备份。旧版本的文件在
`%APPDATA%\Workbench\`（与 Electron 缓存同目录），首次启动自动搬到 `data\` 子目录。

- 项目：`{ id, name, fields[], stages[], links[] }`
- 字段：`{ id, name, type, options? }`（全项目共用）
- 阶段：`{ id, name, status: 'pending'|'done', deadline: 'YYYY-MM-DD'|'', isCurrent, values{}, x, y, w, h }`
- 连线：`{ id, from, to, label }`（纯视觉，不参与超期判断；`from/to` 指向阶段 id）
- 全局：`settings.mindmap.{currentColor,normalColor}`、`layout.home.panels.{id}.{span,height}`

旧数据启动时自动迁移，结果立即落盘，原文件先备份为 `.bak`：

- **v1 → v2**：三态 `active` 转 `pending` 并标记为当前阶段，补 `deadline / values / fields / layout / settings`
- **v2 → v3**：每个阶段补 `x/y/w/h`，项目补 `links[]`；缺几何的阶段按数组顺序**横排一行**（x 递增、y 相同），已有坐标原样保留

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
