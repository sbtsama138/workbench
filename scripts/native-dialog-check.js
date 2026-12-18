'use strict';

/**
 * 渲染层禁用原生确认 / 提示框（无需 Electron）
 * ---------------------------------------------------------------
 * 为什么：Electron 在 Windows 上原生 window.confirm / window.alert 关闭后，窗口会失去键盘焦点，
 * 之后弹出的输入框无法键入（要切出再切回窗口才恢复）。统一改用 WBOverlay.ui.confirm / message。
 * 做法：扫描 src/ 下 .js/.html，去掉整行注释后匹配 window.confirm/alert/prompt 或裸调用同名函数，
 * 排除 `function confirm(` 这类声明与 `.confirm(` 方法调用；发现即失败并列出文件:行号。
 * 运行：node scripts/native-dialog-check.js
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const EXTS = new Set(['.js', '.html']);

/** 去掉整行注释（//、* 开头的 JSDoc/块注释行与 HTML 注释行），保留行号 */
function stripComments(src, isHtml) {
  return src
    .split('\n')
    .map(function (line) {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || (isHtml && t.startsWith('<!--'))) return '';
      return line;
    })
    .join('\n');
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, out);
    else if (e.isFile() && EXTS.has(path.extname(e.name))) out.push(abs);
  }
}

function findHits(src, isHtml) {
  const code = stripComments(src, isHtml);
  const hits = [];
  const re = /(^|[^.\w$])((?:window\s*\.\s*)?)(alert|confirm|prompt)\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    const before = code.slice(Math.max(0, m.index - 12), m.index + m[1].length);
    if (/function\s+$/.test(before)) continue;
    if (!m[2] && /\.\s*$/.test(code.slice(0, m.index + m[1].length))) continue;
    const line = code.slice(0, m.index).split('\n').length;
    hits.push({ line, text: (m[2] + m[3] + '(').trim() });
  }
  return hits;
}

const files = [];
walk(SRC, files);
const bad = [];
for (const abs of files.sort()) {
  const hits = findHits(fs.readFileSync(abs, 'utf8'), path.extname(abs) === '.html');
  for (const h of hits) bad.push(path.relative(ROOT, abs).split(path.sep).join('/') + ':' + h.line + '  ' + h.text);
}

if (bad.length) {
  console.error('发现渲染层原生对话框调用（Windows 上关闭后会丢失键盘焦点、输入框无法键入）：');
  bad.forEach((b) => console.error('  ' + b));
  console.error('请改用 WBOverlay.ui.confirm / WBOverlay.ui.message。');
  process.exit(1);
}
console.log('ok  渲染层无原生 window.confirm/alert/prompt 调用（扫描 ' + files.length + ' 个文件）');
