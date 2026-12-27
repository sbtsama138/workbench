'use strict';

/**
 * 会议 · 截图识别参会人（主进程）
 * ---------------------------------------------------------------
 * 能力：截取当前鼠标所在显示器的整屏画面 → 渲染层框选成员列表区域 → 裁剪放大 → 本地 OCR。
 * OCR 用 Windows 自带 Windows.Media.Ocr（PowerShell 5.1 桥接，不联网、不装依赖、不采集音频）。
 * 截图只存在主进程内存（单张、按 token 取用），临时 PNG / 结果 JSON 用完即删。
 * 依赖全部可注入，纯 Node 可测，不碰真实桌面。
 */
const PS_SCRIPT_LINES = [
  'param([string]$ImagePath, [string]$OutPath, [double]$Scale = 3)',
  "$ErrorActionPreference = 'Stop'",
  '$ok = $false',
  "$errText = ''",
  "$lang = ''",
  '$lines = @()',
  '$scaled = $null',
  'try {',
  '  Add-Type -AssemblyName System.Drawing',
  '  $src = [System.Drawing.Image]::FromFile($ImagePath)',
  '  try {',
  '    $sw = [int][math]::Max(1, [math]::Round($src.Width * $Scale))',
  '    $sh = [int][math]::Max(1, [math]::Round($src.Height * $Scale))',
  '    $pad = 16',
  '    $bmp = New-Object System.Drawing.Bitmap(($sw + $pad * 2), ($sh + $pad * 2))',
  '    try {',
  '      $g = [System.Drawing.Graphics]::FromImage($bmp)',
  '      try {',
  '        $g.Clear([System.Drawing.Color]::White)',
  '        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
  '        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality',
  '        $g.DrawImage($src, $pad, $pad, $sw, $sh)',
  '      } finally { $g.Dispose() }',
  "      $scaled = $OutPath + '.scaled.png'",
  '      $bmp.Save($scaled, [System.Drawing.Imaging.ImageFormat]::Png)',
  '    } finally { $bmp.Dispose() }',
  '  } finally { $src.Dispose() }',
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '  [void][Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]',
  '  [void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]',
  '  [void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]',
  '  [void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]',
  '  [void][Windows.Storage.FileAccessMode, Windows.Storage, ContentType=WindowsRuntime]',
  '  [void][Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]',
  '  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  "    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
  '  })[0]',
  '  function Await($op, [Type]$type) {',
  '    $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))',
  '    [void]$task.Wait(-1)',
  '    return $task.Result',
  '  }',
  '  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($scaled)) ([Windows.Storage.StorageFile])',
  '  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
  '  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
  '  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
  '  $engine = $null',
  "  $avail = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages",
  "  $want = @('zh-Hans-CN', 'zh-CN', 'zh-Hans', 'zh-Hant-TW')",
  '  foreach ($tag in $want) {',
  '    foreach ($l in $avail) {',
  '      if ($l.LanguageTag -ieq $tag) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l); if ($engine) { break } }',
  '    }',
  '    if ($engine) { break }',
  '  }',
  '  if (-not $engine) {',
  "    foreach ($l in $avail) { if ($l.LanguageTag -like 'zh*') { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l); if ($engine) { break } } }",
  '  }',
  "  if (-not $engine) { throw 'NO_ZH_OCR_LANGUAGE' }",
  "  $lang = [string]$engine.RecognizerLanguage.LanguageTag",
  '  $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
  '  foreach ($ln in $result.Lines) { $lines += [string]$ln.Text }',
  '  $ok = $true',
  '} catch {',
  '  $errText = [string]$_.Exception.Message',
  '}',
  'if ($scaled) { try { if (Test-Path $scaled) { Remove-Item $scaled -Force -ErrorAction SilentlyContinue } } catch {} }',
  'if ($ok) {',
  "  $payload = [pscustomobject]@{ ok = $true; engine = 'windows-ocr'; lang = $lang; lines = @($lines) }",
  '} else {',
  '  $payload = [pscustomobject]@{ ok = $false; error = $errText }',
  '}',
  '$json = $payload | ConvertTo-Json -Depth 6 -Compress',
  'try { [System.IO.File]::WriteAllText($OutPath, $json, (New-Object System.Text.UTF8Encoding($false))) } catch {}',
  'if ($ok) { exit 0 } else { exit 1 }',
];
const PS_SCRIPT = PS_SCRIPT_LINES.join('\r\n');

const paddle = require('./paddle-ocr');

const MAX_OCR_EDGE = 6000;
const PADDLE_MAX_EDGE = 1280;
const DEFAULT_TIMEOUT = 20000;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/** 把框选像素矩形收拢到截图范围内；太小或非法返回 null */
function sanitizeRect(rect, maxW, maxH) {
  if (!rect || typeof rect !== 'object') return null;
  const mw = Math.floor(num(maxW));
  const mh = Math.floor(num(maxH));
  if (!(mw > 0) || !(mh > 0)) return null;
  let x = Math.floor(num(rect.x));
  let y = Math.floor(num(rect.y));
  let w = Math.round(num(rect.width));
  let h = Math.round(num(rect.height));
  if (![x, y, w, h].every(Number.isFinite)) return null;
  const x1 = Math.max(0, Math.min(mw, x));
  const y1 = Math.max(0, Math.min(mh, y));
  const x2 = Math.max(0, Math.min(mw, x + w));
  const y2 = Math.max(0, Math.min(mh, y + h));
  const cw = x2 - x1;
  const ch = y2 - y1;
  if (cw < 8 || ch < 8) return null;
  x = x1; y = y1;
  return { x: x, y: y, width: cw, height: ch };
}

/** 从 PNG 头部读像素宽高（不依赖 nativeImage 的 DPI 视图，保证与截图/框选同一坐标系） */
function pngSize(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  return null;
}

/** 放大倍数：默认 3 倍（实测小字识别率明显提升），超大截图自动降档避免超出 OCR 最大边长 */
function calcScale(width, height) {
  const m = Math.max(1, Math.max(num(width) || 1, num(height) || 1));
  const fit = Math.floor(MAX_OCR_EDGE / m);
  return Math.max(1, Math.min(3, fit));
}

/** 解析 PowerShell 输出的 JSON 文本，统一 lines 为字符串数组 */
function parseOcrJson(text) {
  let data = null;
  try { data = JSON.parse(String(text || '')); } catch (_) { return { ok: false, error: 'OCR 返回内容无法解析' }; }
  if (!data || typeof data !== 'object') return { ok: false, error: 'OCR 返回内容为空' };
  if (!data.ok) {
    const er = String(data.error || '未知错误');
    if (/NO_ZH_OCR_LANGUAGE/.test(er)) {
      return { ok: false, error: '系统未安装中文 OCR 语言包：请在「设置 → 时间和语言 → 语言」为中文(简体)添加「光学字符识别」后重试' };
    }
    return { ok: false, error: '系统 OCR 失败：' + er };
  }
  let lines = data.lines;
  if (typeof lines === 'string') lines = [lines];
  if (!Array.isArray(lines)) lines = [];
  return { ok: true, engine: 'windows-ocr', lang: String(data.lang || ''), lines: lines.map(function (s) { return String(s == null ? '' : s); }) };
}

function createMeetingOcr(deps) {
  const d = deps || {};
  const fs = d.fs || require('node:fs');
  const os = d.os || require('node:os');
  const path = d.path || require('node:path');
  const spawn = d.spawn || require('node:child_process').spawn;
  const platform = d.platform || process.platform;
  const psExe = d.psExe || 'powershell.exe';
  const timeout = d.ocrTimeout || DEFAULT_TIMEOUT;
  const delay = d.delay || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const getMainWindow = d.getMainWindow || function () { return null; };
  const ipcMain = d.ipcMain || null;
  const desktopCapturer = d.desktopCapturer || null;
  const screen = d.screen || null;
  const nativeImage = d.nativeImage || null;
  let paddleRunner = null;
  let paddleChecked = false;
  let runOcr = d.ocrRunner || null;
  let lastCapture = null;

  /** 默认引擎：PaddleOCR 运行时可用则优先（中文小字更准），否则回退系统 Windows OCR */
  function engineRunner() {
    if (runOcr) return runOcr;
    if (!paddleChecked) {
      paddleChecked = true;
      let rt = null;
      try {
        rt = paddle.defaultRuntime({ runtimeDir: d.ocrRuntimeDir, resourcesPath: d.resourcesPath, appRoot: d.appRoot, workerPath: d.ocrWorkerPath });
      } catch (_) { rt = null; }
      if (rt && paddle.isAvailable(rt)) {
        paddleRunner = paddle.createPaddleRunner({ runtime: rt, timeout: d.paddleTimeout || timeout, fork: d.fork });
        runOcr = function (png) { return paddleRunner.run(png); };
      } else {
        runOcr = defaultRunOcr;
      }
    }
    return runOcr;
  }

  function allowed(evt) {
    const win = getMainWindow();
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return null;
    if (!evt || !evt.sender || evt.sender !== win.webContents) return null;
    return win;
  }

  /** 临时目录里跑一次 Windows OCR（先写临时脚本与输入图，再读结果 JSON，用完清理） */
  async function defaultRunOcr(pngBuffer, opts) {
    const dir = path.join(os.tmpdir(), 'wb-ocr');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    const stamp = Date.now() + '-' + process.pid + '-' + Math.floor(Math.random() * 1e6);
    const inPath = path.join(dir, 'in-' + stamp + '.png');
    const outPath = path.join(dir, 'out-' + stamp + '.json');
    const scriptPath = path.join(dir, 'ocr-' + stamp + '.ps1');
    try {
      fs.writeFileSync(scriptPath, PS_SCRIPT, 'utf8');
      fs.writeFileSync(inPath, pngBuffer);
    } catch (e) {
      return { ok: false, error: 'OCR 临时文件写入失败：' + ((e && e.message) || '未知错误') };
    }
    return new Promise(function (resolve) {
      let settled = false;
      let stderr = '';
      function done(res) {
        if (settled) return;
        settled = true;
        for (const f of [inPath, outPath, scriptPath]) { try { fs.unlinkSync(f); } catch (_) {} }
        resolve(res);
      }
      let child = null;
      try {
        child = spawn(psExe, [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
          '-File', scriptPath, '-ImagePath', inPath, '-OutPath', outPath, '-Scale', String(opts && opts.scale ? opts.scale : 3),
        ], { windowsHide: true });
      } catch (e) {
        return done({ ok: false, error: '无法启动系统 OCR：' + ((e && e.message) || '未知错误') });
      }
      const timer = setTimeout(function () {
        try { if (child && child.kill) child.kill(); } catch (_) {}
        done({ ok: false, error: '系统 OCR 超时，请缩小框选区域后重试' });
      }, timeout);
      if (child.stderr && typeof child.stderr.on === 'function') {
        child.stderr.on('data', function (b) { stderr = (stderr + String(b)).slice(-600); });
      }
      if (typeof child.on === 'function') {
        child.on('error', function (e) {
          clearTimeout(timer);
          done({ ok: false, error: '无法启动系统 OCR（PowerShell）：' + ((e && e.message) || '未知错误') });
        });
        child.on('close', function (code) {
          clearTimeout(timer);
          let raw = '';
          try { raw = fs.readFileSync(outPath, 'utf8'); } catch (_) {}
          if (!raw) {
            const detail = stderr.trim();
            if (/running scripts is disabled|禁止运行脚本|UnauthorizedAccess|AuthorizationManager/i.test(detail)) {
              return done({ ok: false, error: '系统禁止运行 PowerShell 脚本（执行策略限制），无法调用系统 OCR' });
            }
            return done({ ok: false, error: '系统 OCR 没有返回结果' + (detail ? '（' + detail.slice(0, 120) + '）' : '（退出码 ' + code + '）') });
          }
          done(parseOcrJson(raw));
        });
      }
    });
  }

  async function capture() {
    if (platform !== 'win32') return { ok: false, error: '截图识别当前仅支持 Windows' };
    if (!desktopCapturer || !screen || !nativeImage) return { ok: false, error: '当前环境不支持截屏' };
    const win = getMainWindow();
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return { ok: false, error: '主窗口不可用' };
    if (typeof d.onCaptureStart === 'function') { try { d.onCaptureStart(); } catch (_) {} }
    let hidden = false;
    try {
      win.hide();
      hidden = true;
      await delay(d.captureDelay || 380);
      const pt = screen.getCursorScreenPoint();
      const disp = screen.getDisplayNearestPoint(pt);
      const sf = disp.scaleFactor || 1;
      const thumbSize = {
        width: Math.max(1, Math.round(disp.size.width * sf)),
        height: Math.max(1, Math.round(disp.size.height * sf)),
      };
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: thumbSize });
      const list = Array.isArray(sources) ? sources : [];
      const src = list.filter(function (s) { return s && String(s.display_id) === String(disp.id); })[0] || list[0];
      if (!src || !src.thumbnail || (typeof src.thumbnail.isEmpty === 'function' && src.thumbnail.isEmpty())) {
        return { ok: false, error: '没有取到屏幕画面，请重试' };
      }
      const png = src.thumbnail.toPNG();
      if (!png || !png.length) return { ok: false, error: '屏幕截图为空，请重试' };
      const img = nativeImage.createFromBuffer(png);
      const size = pngSize(png) || (img && typeof img.getSize === 'function' ? img.getSize() : null) || { width: 0, height: 0 };
      if (!(size.width > 0) || !(size.height > 0)) return { ok: false, error: '屏幕截图尺寸异常，请重试' };
      const token = 'cap_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      lastCapture = { token: token, png: png, width: size.width, height: size.height };
      return { ok: true, token: token, dataUrl: 'data:image/png;base64,' + png.toString('base64'), width: size.width, height: size.height };
    } catch (e) {
      return { ok: false, error: '截屏失败：' + ((e && e.message) || '未知错误') };
    } finally {
      if (hidden) {
        try { win.show(); if (typeof win.focus === 'function') win.focus(); } catch (_) {}
      }
      if (typeof d.onCaptureEnd === 'function') { try { d.onCaptureEnd(); } catch (_) {} }
    }
  }

  async function recognize(payload) {
    if (platform !== 'win32') return { ok: false, error: '截图识别当前仅支持 Windows' };
    const p = payload || {};
    if (!lastCapture || p.token !== lastCapture.token) return { ok: false, error: '截图已失效，请重新截图' };
    const rect = sanitizeRect(p.rect, lastCapture.width, lastCapture.height);
    if (!rect) return { ok: false, error: '框选区域太小或无效，请重新框选成员列表' };
    const runner = engineRunner();
    let png = null;
    try {
      const img = nativeImage.createFromBuffer(lastCapture.png);
      let cropped = img.crop(rect);
      // PaddleOCR 检测耗时随分辨率上升：过大框选先等比缩小到最大边 1280，避免整屏误框导致识别超时
      if (paddleRunner && typeof cropped.resize === 'function') {
        const sz = cropped.getSize();
        const m = Math.max(sz.width, sz.height);
        if (m > PADDLE_MAX_EDGE) {
          const ratio = PADDLE_MAX_EDGE / m;
          cropped = cropped.resize({ width: Math.max(1, Math.round(sz.width * ratio)), height: Math.max(1, Math.round(sz.height * ratio)), quality: 'best' });
        }
      }
      png = cropped.toPNG();
    } catch (e) {
      return { ok: false, error: '裁剪截图失败：' + ((e && e.message) || '未知错误') };
    }
    if (!png || !png.length) return { ok: false, error: '裁剪区域为空，请重新框选' };
    const scale = calcScale(rect.width, rect.height);
    const res = await runner(png, { scale: scale });
    if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'OCR 失败' };
    return { ok: true, engine: res.engine || 'windows-ocr', lang: res.lang || '', lines: res.lines || [] };
  }

  function registerIpc() {
    if (!ipcMain) return;
    ipcMain.handle('wb-calendar:ocr-capture', async function (evt) {
      if (!allowed(evt)) return { ok: false, error: '无权调用截屏识别' };
      return capture();
    });
    ipcMain.handle('wb-calendar:ocr-recognize', async function (evt, payload) {
      if (!allowed(evt)) return { ok: false, error: '无权调用截屏识别' };
      return recognize(payload);
    });
  }

  return { capture: capture, recognize: recognize, registerIpc: registerIpc };
}

module.exports = {
  PS_SCRIPT: PS_SCRIPT,
  createMeetingOcr: createMeetingOcr,
  sanitizeRect: sanitizeRect,
  calcScale: calcScale,
  pngSize: pngSize,
  parseOcrJson: parseOcrJson,
};
