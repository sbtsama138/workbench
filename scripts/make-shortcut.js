'use strict';

/**
 * 生成 Windows 快捷方式（.lnk）
 * 用 Electron 原生 shell.writeShortcutLink，避免手写二进制或依赖 COM。
 * 运行：electron scripts/make-shortcut.js
 */

const { app, shell } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const EXE = path.join(ROOT, 'dist', 'Workbench-win32-x64', 'Workbench.exe');
const CWD = path.dirname(EXE);

app.whenReady().then(() => {
  if (!fs.existsSync(EXE)) {
    console.error('未找到目标程序：' + EXE);
    app.exit(1);
    return;
  }

  const targets = [path.join(os.homedir(), 'Desktop', '工作台.lnk'), path.join(ROOT, '工作台.lnk')];

  for (const lnk of targets) {
    if (fs.existsSync(lnk)) fs.rmSync(lnk, { force: true });
    const ok = shell.writeShortcutLink(lnk, 'create', {
      target: EXE,
      cwd: CWD,
      description: '个人工作台',
      icon: EXE,
      iconIndex: 0,
      appUserModelId: 'com.su.workbench',
    });
    console.log((ok ? 'OK   ' : 'FAIL ') + lnk);
  }

  app.exit(0);
});
