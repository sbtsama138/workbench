# 中文个人工作台 v0.0.1

Electron 桌面应用。双击桌面快捷方式「工作台」启动，无需命令行。

## 功能

- 首页显示项目进度与横向流程图：项目开始 → 可编辑阶段 → 项目结束
- 阶段支持添加、重命名、状态循环（未开始 → 进行中 → 已完成）、前后移动、删除
- 模块化框架 + 统一通信总线；单个模块崩溃不影响其他模块

## 目录

- `main.js`：主进程，窗口生命周期与 IPC
- `lib/store.js`：本地数据读写
- `src/core/bus.js`：通信总线
- `src/core/kernel.js`：模块加载、导航、崩溃隔离
- `src/core/storage.js`：渲染进程唯一数据写入口
- `src/modules/`：功能模块，新增模块在 `src/modules/manifest.js` 注册
- `scripts/pack.js`：打包为 Windows 独立应用
- `scripts/make-shortcut.js`：创建桌面快捷方式
- `build/make-icon.py`：生成图标（需 Pillow）

## 开发

```bash
npm install
npm start
```

国内镜像安装 Electron：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
```

打包：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm run pack
```

## 数据

`%APPDATA%\Workbench\workbench-data.json`，原子写入并保留 `.bak` 备份。
