/**
 * 会议 · 参会人截图识别：PaddleOCR(ONNX) 子进程 worker
 * ---------------------------------------------------------------
 * 由 lib/paddle-ocr.js 用 ELECTRON_RUN_AS_NODE=1 fork；环境变量 WB_OCR_RUNTIME 指向运行时目录
 * （含 node_modules/@gutenye/ocr-node，打包后为 resources/ocr-runtime）。
 * IPC：收到 { type:'ocr', id, path } → 懒加载模型后识别图片 → 回 { id, ok:true, lines } / { id, ok:false, error }。
 * 模型常驻本进程，连续框选识别不重复加载；父进程断开（退出）即自行结束。
 */
import { createRequire } from 'node:module';
import nodePath from 'node:path';
import { pathToFileURL } from 'node:url';

const runtimeDir = process.env.WB_OCR_RUNTIME || '';
let ocrPromise = null;

function loadOcr() {
  if (!ocrPromise) {
    ocrPromise = (async () => {
      const anchor = nodePath.join(runtimeDir || process.cwd(), 'package.json');
      const req = createRequire(anchor);
      const entry = req.resolve('@gutenye/ocr-node');
      const mod = await import(pathToFileURL(entry).href);
      const Ocr = mod.default || mod;
      return Ocr.create();
    })();
  }
  return ocrPromise;
}

function reply(payload) {
  try {
    if (typeof process.send === 'function') process.send(payload);
  } catch (_) {}
}

process.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object' || msg.type !== 'ocr') return;
  try {
    const ocr = await loadOcr();
    const res = await ocr.detect(String(msg.path || ''));
    const texts = Array.isArray(res && res.texts) ? res.texts : [];
    const lines = texts.map((t) => String((t && t.text) || '').trim()).filter(Boolean);
    reply({ id: msg.id, ok: true, lines: lines });
  } catch (e) {
    reply({ id: msg.id, ok: false, error: String((e && e.message) || e || '未知错误') });
  }
});

process.on('disconnect', () => process.exit(0));
