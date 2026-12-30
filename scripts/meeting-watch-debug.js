'use strict';

/**
 * 会议监测调试（只读）：实时打印飞书 / 腾讯会议窗口标题采样、命中判断、状态机阶段与 start/end 事件，
 * 用来验证飞书会议 / 飞书视频电话 / 腾讯会议是否被正确识别（不改工作台数据、不落盘）。
 * 用法：node scripts/meeting-watch-debug.js [--poll 2000] [--seconds 0]
 *   --poll    轮询周期毫秒（默认 2000，与工作台一致）
 *   --seconds 运行多少秒后自动退出（默认 0 = 一直运行，Ctrl+C 结束）
 * 会议进行中在终端观察：命中后约 2 个周期出 start；退出约 4 个周期出 end；结束后可立即识别下一场。
 */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const cp = require('node:child_process');
const MW = require('../lib/meeting-watch');

function argVal(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const pollMs = Number(argVal('poll', 2000)) || 2000;
const seconds = Number(argVal('seconds', 0)) || 0;

if (process.platform !== 'win32') {
  console.log('仅支持 Windows。');
  process.exit(1);
}

function pad(n) { return String(n).padStart(2, '0'); }
function clock(ts) {
  const d = new Date(Number(ts) || Date.now());
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

console.log('会议监测调试（窗口信号，周期 ' + pollMs + 'ms）');
console.log('规则: 飞书窗口标题含「飞书会议」；腾讯会议(wemeetapp) 窗口标题不是「腾讯会议」等固定界面');
console.log('同一场会议: 换窗口/辅助窗盖顶/Z 序切换 → 静默续接，不重复发 start；全部窗口消失约 8s 才 end');
console.log('提示: 开会前先运行本脚本；会议中观察「命中=」，结束后等约 10 秒看 EVENT end。Ctrl+C 结束。\n');

const tmpDir = path.join(os.tmpdir(), 'wb-meeting-watch');
fs.mkdirSync(tmpDir, { recursive: true });
const script = path.join(tmpDir, 'debug-' + process.pid + '.ps1');
fs.writeFileSync(script, MW.PS_SCRIPT, 'utf8');

let tickNo = 0;
let lastPhase = 'idle';
let stopping = false;

const machine = MW.createStateMachine({
  pollMs: pollMs,
  onStart: function (evt) {
    console.log('\n★ EVENT start  ' + evt.label + '  开始=' + clock(evt.startTs) + '  检出=' + clock(evt.detectedTs) +
      '  exe=' + evt.exe + '  platform=' + evt.platform + '\n');
  },
  onEnd: function (evt) {
    console.log('\n★ EVENT end    ' + evt.label + '  开始=' + clock(evt.startTs) + '  结束=' + clock(evt.endTs) +
      '  时长=' + Math.round(evt.durationMs / 1000) + 's\n');
  },
});

const child = cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-IntervalMs', String(pollMs)], { windowsHide: true });
child.stdout.setEncoding('utf8');
let buf = '';
child.stdout.on('data', function (chunk) {
  buf += String(chunk);
  let idx;
  while ((idx = buf.indexOf('\n')) !== -1) {
    const line = buf.slice(0, idx).replace(/\r$/, '');
    buf = buf.slice(idx + 1);
    if (!line.trim()) continue;
    const sample = MW.parseSample(line);
    if (!sample) { console.log('无法解析采样行：' + line.slice(0, 120)); continue; }
    tickNo += 1;
    const hits = sample.windows.filter(function (w) {
      const pf = MW.platformOf(w.base);
      return !!pf && MW.isMeetingWindowTitle(pf, w.title);
    });
    machine.tick(sample);
    const phase = machine.phase();
    const parts = ['#' + tickNo, clock(sample.ts), 'phase=' + phase];
    if (sample.windows.length) {
      parts.push('窗口=[' + sample.windows.map(function (w) { return w.exe + ':' + w.title; }).join(' | ') + ']');
    }
    if (hits.length) {
      parts.push('命中=' + hits.map(function (w) {
        return w.exe + '(' + w.title + ',' + MW.platformOf(w.base) + (w.hwnd ? ',hwnd=' + w.hwnd : '') + ')';
      }).join(','));
    }
    if (phase !== lastPhase) {
      parts.push('<< 阶段 ' + lastPhase + ' → ' + phase);
      lastPhase = phase;
    }
    console.log(parts.join(' '));
  }
});
child.stderr.on('data', function (d) {
  const t = String(d).trim();
  if (t) console.log('[powershell] ' + t.slice(0, 200));
});
child.on('error', function (e) {
  console.log('无法启动 PowerShell：' + ((e && e.message) || e));
  cleanup(1);
});
child.on('exit', function (code) {
  if (!stopping) {
    console.log('采集进程意外退出（代码 ' + code + '）');
    cleanup(1);
  }
});

function cleanup(code) {
  stopping = true;
  try { child.kill(); } catch (_) {}
  try { fs.unlinkSync(script); } catch (_) {}
  process.exit(code || 0);
}

if (seconds > 0) setTimeout(function () { cleanup(0); }, seconds * 1000);
process.on('SIGINT', function () { cleanup(0); });
