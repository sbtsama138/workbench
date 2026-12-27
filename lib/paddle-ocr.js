'use strict';

/**
 * 会议 · 参会人截图识别：PaddleOCR（ONNX）引擎调度（主进程侧）
 * ---------------------------------------------------------------
 * 与系统 Windows OCR 二选一：本引擎对飞书/腾讯会议小字中文的识别明显更准，
 * 模型跑在独立子进程（ELECTRON_RUN_AS_NODE=1，lib/paddle-ocr-worker.mjs），常驻加载、不阻塞主进程。
 * 运行时目录：开发=仓库根（node_modules + lib/paddle-ocr-worker.mjs）；
 *            打包=resources/ocr-runtime（精简 node_modules + worker.mjs，由 scripts/pack.js 复制）。
 * 运行时缺失时 isAvailable 返回 false，调用方自动回退系统 OCR。依赖可注入，纯 Node 可测。
 */
const nodePath = require('node:path');
const nodeFs = require('node:fs');
const nodeOs = require('node:os');
const childProcess = require('node:child_process');

const DEFAULT_TIMEOUT = 25000;

/** 默认运行时定位（主进程环境）；显式传入 runtime 时原样使用 */
function defaultRuntime(over) {
  const o = over || {};
  const out = {};
  if (o.runtimeDir) out.runtimeDir = o.runtimeDir;
  if (o.resourcesPath) out.resourcesPath = o.resourcesPath;
  if (o.appRoot) out.appRoot = o.appRoot;
  if (o.workerPath) out.workerPath = o.workerPath;
  if (out.runtimeDir || out.resourcesPath || out.appRoot) return out;
  if (process.resourcesPath) out.resourcesPath = process.resourcesPath;
  if (process.versions && process.versions.electron) out.appRoot = nodePath.join(__dirname, '..');
  return out;
}

/**
 * 定位可用的 PaddleOCR 运行时
 * @returns {{base:string, worker:string}|null}
 */
function findRuntime(runtime) {
  const r = runtime || defaultRuntime();
  const fs = (r.fs && typeof r.fs.existsSync === 'function') ? r.fs : nodeFs;
  const p = (r.path && typeof r.path.join === 'function') ? r.path : nodePath;
  const candidates = [];
  function add(base) {
    if (!base) return;
    const b = String(base);
    candidates.push({ base: b, workers: r.workerPath ? [r.workerPath] : [p.join(b, 'worker.mjs'), p.join(b, 'lib', 'paddle-ocr-worker.mjs')] });
  }
  add(r.runtimeDir);
  if (r.resourcesPath) add(p.join(String(r.resourcesPath), 'ocr-runtime'));
  add(r.appRoot);
  for (const c of candidates) {
    try {
      if (!fs.existsSync(p.join(c.base, 'node_modules', '@gutenye', 'ocr-node', 'package.json'))) continue;
      for (const w of c.workers) {
        if (fs.existsSync(w)) return { base: c.base, worker: w };
      }
    } catch (_) {}
  }
  return null;
}

function isAvailable(runtime) {
  return !!findRuntime(runtime);
}

/**
 * 创建一个 PaddleOCR 运行器：run(pngBuffer) → { ok:true, engine:'paddle-ocr', lang, lines } / { ok:false, error }
 * 子进程复用；超时/子进程退出时清理挂起请求并杀掉子进程，下次调用自动重启。
 */
function createPaddleRunner(options) {
  const o = options || {};
  const fs = o.fs || nodeFs;
  const p = o.path || nodePath;
  const osm = o.os || nodeOs;
  const fork = o.fork || childProcess.fork;
  const timeout = o.timeout || DEFAULT_TIMEOUT;
  const idleMs = o.idleMs == null ? 90000 : o.idleMs;
  const runtime = o.runtime || defaultRuntime(o);
  let child = null;
  let idleTimer = null;
  let seq = 0;
  const pending = new Map();

  function clearIdle() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  }

  /** 无进行中请求时空闲一段时间关掉子进程释放内存（下次识别自动重启加载模型） */
  function armIdle() {
    clearIdle();
    if (!idleMs || pending.size || !child) return;
    idleTimer = setTimeout(function () {
      idleTimer = null;
      if (pending.size || !child) return;
      try { child.kill(); } catch (_) {}
      child = null;
    }, idleMs);
    if (idleTimer && typeof idleTimer.unref === 'function') idleTimer.unref();
  }

  function settleAll(errorText) {
    for (const entry of pending.values()) {
      pending.delete(entry.id);
      clearTimeout(entry.timer);
      entry.finish({ ok: false, error: errorText });
    }
  }

  function ensureChild(rt) {
    if (child && child.connected !== false && !child.killed) return child;
    const env = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1', WB_OCR_RUNTIME: rt.base });
    const c = fork(rt.worker, [], { env: env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
    child = c;
    clearIdle();
    let dead = false;
    function onDead(errorText) {
      if (dead) return;
      dead = true;
      if (child === c) child = null;
      settleAll(errorText);
    }
    c.on('message', function (msg) {
      if (!msg || typeof msg !== 'object' || msg.id == null) return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.finish({ ok: true, engine: 'paddle-ocr', lang: 'zh-Hans-CN', lines: Array.isArray(msg.lines) ? msg.lines.map(function (s) { return String(s).trim(); }).filter(Boolean) : [] });
      } else {
        entry.finish({ ok: false, error: 'PaddleOCR 识别失败：' + String(msg.error || '未知错误').slice(0, 200) });
      }
    });
    c.on('error', function (e) { onDead('无法启动 PaddleOCR 子进程：' + ((e && e.message) || '未知错误')); });
    c.on('exit', function () { onDead('PaddleOCR 子进程已退出，请重试'); });
    return c;
  }

  /**
   * @param {Buffer} pngBuffer 裁剪后的 PNG（调用方已控制尺寸）
   * @returns {Promise<{ok:boolean, engine?:string, lang?:string, lines?:string[], error?:string}>}
   */
  function run(pngBuffer) {
    const rt = findRuntime(Object.assign({}, runtime, { fs: fs, path: p }));
    if (!rt) return Promise.resolve({ ok: false, error: '未找到本地 PaddleOCR 运行时，请重新安装依赖后重试', unavailable: true });
    let childRef = null;
    try { childRef = ensureChild(rt); } catch (e) {
      return Promise.resolve({ ok: false, error: '无法启动 PaddleOCR：' + ((e && e.message) || '未知错误') });
    }
    const dir = p.join(osm.tmpdir(), 'wb-ocr');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    const id = 'o' + (++seq) + '_' + Date.now();
    const file = p.join(dir, 'paddle-' + id + '.png');
    try {
      fs.writeFileSync(file, pngBuffer);
    } catch (e) {
      return Promise.resolve({ ok: false, error: 'OCR 临时文件写入失败：' + ((e && e.message) || '未知错误') });
    }
    return new Promise(function (resolve) {
      function unlink() { try { fs.unlinkSync(file); } catch (_) {} }
      const entry = {
        id: id,
        timer: null,
        finish: function (res) { unlink(); resolve(res); armIdle(); },
      };
      entry.timer = setTimeout(function () {
        if (!pending.has(id)) return;
        pending.delete(id);
        entry.finish({ ok: false, error: 'PaddleOCR 识别超时，请缩小框选区域后重试' });
        try { childRef.kill(); } catch (_) {}
      }, timeout);
      pending.set(id, entry);
      try {
        childRef.send({ type: 'ocr', id: id, path: file });
      } catch (e) {
        pending.delete(id);
        clearTimeout(entry.timer);
        entry.finish({ ok: false, error: 'PaddleOCR 子进程通信失败：' + ((e && e.message) || '未知错误') });
      }
    });
  }

  function dispose() {
    clearIdle();
    settleAll('PaddleOCR 已关闭');
    if (child) {
      try { child.kill(); } catch (_) {}
      child = null;
    }
  }

  return { run: run, dispose: dispose, available: function () { return !!findRuntime(Object.assign({}, runtime, { fs: fs, path: p })); } };
}

module.exports = {
  DEFAULT_TIMEOUT: DEFAULT_TIMEOUT,
  defaultRuntime: defaultRuntime,
  findRuntime: findRuntime,
  isAvailable: isAvailable,
  createPaddleRunner: createPaddleRunner,
};
