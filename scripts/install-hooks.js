'use strict';

/**
 * 启用仓库自带的 Git 钩子（`.githooks/`）
 * ---------------------------------------------------------------
 * 为什么需要这段：`core.hooksPath` 是**本地** git 配置，不进版本库，
 * 单独把钩子文件提交上去不会自动生效。挂到 npm 的 `prepare` 生命周期上，
 * `npm install` / `npm ci` 后自动装好，不必引入 husky 之类依赖。
 *
 * 刻意做成「失败不阻塞」：CI 里可能无 git、无写权限、或是在 worktree 里，
 * 那时装不上钩子不该让安装/流水线失败（CI 的门禁由 workflow 自己负责）。
 *
 * 运行：npm install 时自动触发；也可手动 node scripts/install-hooks.js
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const HOOKS_DIR = '.githooks';
const HOOKS = ['pre-commit', 'pre-push'];

function skip(reason) {
  console.log('[hooks] 跳过：' + reason);
  process.exit(0);
}

let gitDir = '';
try {
  gitDir = execFileSync('git', ['rev-parse', '--git-dir'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
} catch (_) {
  skip('当前目录不是 git 工作区');
}

// 钩子在打包产物里没有意义（release/ 不带 .githooks），装了只会报错
if (path.resolve(ROOT).indexOf(path.sep + 'release' + path.sep) !== -1) skip('位于打包产物目录内');

for (const name of HOOKS) {
  if (!fs.existsSync(path.join(ROOT, HOOKS_DIR, name))) skip('缺少 ' + HOOKS_DIR + '/' + name);
}

try {
  execFileSync('git', ['config', 'core.hooksPath', HOOKS_DIR], { cwd: ROOT, stdio: 'ignore' });
} catch (err) {
  skip('写 git 配置失败（' + (err.code || err.message) + '）');
}

// Windows 上 chmod 基本是空操作，但 Linux/macOS 与 CI 需要可执行位
for (const name of HOOKS) {
  try {
    fs.chmodSync(path.join(ROOT, HOOKS_DIR, name), 0o755);
  } catch (_) {
    // 无权限时忽略：git for Windows 通过 sh 执行，不看可执行位
  }
}

console.log('[hooks] 已启用 ' + HOOKS_DIR + '（pre-commit = npm run check，pre-push = npm run verify）');
console.log('[hooks] 临时跳过：git commit --no-verify / git push --no-verify');
