'use strict';

/**
 * 会议 · 会议开始/结束监测（主进程，MVP：会议窗口轮询 + 防抖状态机）
 * ---------------------------------------------------------------
 * 不依赖会议厂商 API：常驻 PowerShell 每 2s 用 EnumWindows 枚举飞书 / 腾讯会议进程的可见顶层窗口（按 Z 序，含 hwnd 与 pid）：
 *   飞书：出现标题含「飞书会议」的窗口（2026-12-27 实测 1v1 视频通话与群会议均为该标题）→ 飞书会议
 *   腾讯会议：wemeetapp / wwmapp 窗口标题不是主界面「腾讯会议」等固定界面（实测会中为「xx的快速会议」）→ 腾讯会议
 * 2026-12-27 实测：Windows 11 26H2 的 ConsentStore 麦克风登记（LastUsedTimeStop=0）会中开麦也不更新，
 * 放弃注册表麦克风信号，改用窗口信号。只产出事件（start / end），不落盘、不自动建会议；提示与写入由确认后完成。
 * 窗口身份（平台 + hwnd）：同一平台最上层会议窗口换成另一个 hwnd 且连续 2 次确认 → 视为「直接切换到另一场会议」，
 * 立即补发上一场 end 并发出新一场 start（边界时刻取新窗口首次出现时刻），用于飞书接受新邀请直接切会议的场景。
 * 阈值：连续 2 次命中判开始（4s，过滤短暂窗口）；连续 4 次无命中（≈8s）或会话超 8h 判结束，结束即回到 idle
 * （不做跨会议冷却：实测腾讯会议结束后紧接着开飞书会议，30s 冷却会让飞书开始时间被推迟）；
 * 数据流中断超 5 个周期按新候选处理。
 * 依赖可注入，纯 Node 可测（见 scripts/meeting-watch-check.js）。
 */
const nodePath = require('node:path');
const nodeFs = require('node:fs');
const nodeOs = require('node:os');
const childProcess = require('node:child_process');

const POLL_MS = 2000;
const CONFIRM_TICKS = 2;
const END_TICKS = 4;
const MAX_SESSION_MS = 8 * 60 * 60 * 1000;
const RETRY_MS = 5000;

/** exe 文件名（小写）→ 会议平台标识 */
const DEFAULT_WHITELIST = {
  'feishu.exe': 'feishu',
  'lark.exe': 'feishu',
  'wemeetapp.exe': 'tencent',
  'wwmapp.exe': 'tencent',
};
const PLATFORM_LABELS = { feishu: '飞书会议', tencent: '腾讯会议' };

/** 标题规则：命中=会议窗口；腾讯会议为排除法（除已知固定界面标题外均视为会中） */
const TITLE_RULES = {
  feishu: { includes: ['飞书会议'] },
  tencent: {
    ignoreExact: ['腾讯会议'],
    ignorePrefix: ['预定会议', '加入会议', '历史会议', '设置', '登录', '个人中心'],
  },
};

/** 常驻 PowerShell 采集脚本（纯 ASCII；每周期一行 JSON 到 stdout，UTF-8 无 BOM） */
const PS_SCRIPT_LINES = [
  'param([int]$IntervalMs = 2000)',
  "$ErrorActionPreference = 'SilentlyContinue'",
  'try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}',
  "Add-Type -TypeDefinition @'",
  'using System;',
  'using System.Collections.Generic;',
  'using System.Runtime.InteropServices;',
  'using System.Text;',
  'public class WbWinEnum {',
  '  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "GetWindowTextLengthW")] public static extern int GetWindowTextLength(IntPtr hWnd);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "GetWindowTextW")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);',
  '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
  '  public static string[] List() {',
  '    var list = new List<string>();',
  '    EnumWindows(delegate(IntPtr h, IntPtr l) {',
  '      if (!IsWindowVisible(h)) return true;',
  '      int n = GetWindowTextLength(h);',
  '      if (n <= 0) return true;',
  '      var sb = new StringBuilder(n + 2);',
  '      GetWindowText(h, sb, sb.Capacity);',
  '      string t = sb.ToString().Trim();',
  '      if (t.Length == 0) return true;',
  '      uint pid;',
  '      GetWindowThreadProcessId(h, out pid);',
  '      list.Add(pid.ToString() + "\\t" + h.ToInt64().ToString() + "\\t" + t);',
  '      return true;',
  '    }, IntPtr.Zero);',
  '    return list.ToArray();',
  '  }',
  '}',
  "'@",
  'while ($true) {',
  '  $procs = @{}',
  '  foreach ($pr in @(Get-Process)) {',
  "    if ($pr.ProcessName -notmatch '^(Feishu|Lark|wemeetapp|wwmapp)$') { continue }",
  '    $procs[[int]$pr.Id] = [string]($pr.ProcessName + ".exe")',
  '  }',
  '  $wins = @()',
  '  if ($procs.Count -gt 0) {',
  '    foreach ($ln in [WbWinEnum]::List()) {',
  '      $a = $ln.IndexOf("`t"); if ($a -lt 1) { continue }',
  '      $b = $ln.IndexOf("`t", $a + 1); if ($b -lt 0) { continue }',
  '      $wpid = 0',
  '      if (-not [int]::TryParse($ln.Substring(0, $a), [ref]$wpid)) { continue }',
  '      if (-not $procs.ContainsKey($wpid)) { continue }',
  '      $wins += [pscustomobject]@{ exe = $procs[$wpid]; title = $ln.Substring($b + 1); pid = $wpid; hwnd = $ln.Substring($a + 1, $b - $a - 1) }',
  '    }',
  '  }',
  '  $payload = [pscustomobject]@{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); windows = [object[]]$wins }',
  '  [Console]::Out.WriteLine(($payload | ConvertTo-Json -Depth 4 -Compress))',
  '  [Console]::Out.Flush()',
  '  Start-Sleep -Milliseconds $IntervalMs',
  '}',
];
const PS_SCRIPT = PS_SCRIPT_LINES.join('\r\n');

/** 取 exe 文件名并小写（兼容 \、/ 与 # 分隔） */
function exeBase(p) {
  const s = String(p == null ? '' : p).replace(/[\\/#]/g, '/');
  const i = s.lastIndexOf('/');
  return (i >= 0 ? s.slice(i + 1) : s).toLowerCase();
}

/** 按白名单归属平台；不在白名单返回 '' */
function platformOf(exe, whitelist) {
  const map = whitelist || DEFAULT_WHITELIST;
  return map[exeBase(exe)] || '';
}

/** 该平台的窗口标题是否代表「会议中」（纯函数，供状态机与调试脚本共用） */
function isMeetingWindowTitle(platform, title) {
  const t = String(title == null ? '' : title).trim();
  if (!t) return false;
  const rule = TITLE_RULES[platform];
  if (!rule) return false;
  if (rule.includes) {
    for (let i = 0; i < rule.includes.length; i++) {
      if (t.indexOf(rule.includes[i]) !== -1) return true;
    }
    return false;
  }
  if (rule.ignoreExact) {
    for (let i = 0; i < rule.ignoreExact.length; i++) {
      if (t === rule.ignoreExact[i]) return false;
    }
  }
  if (rule.ignorePrefix) {
    for (let i = 0; i < rule.ignorePrefix.length; i++) {
      if (t.indexOf(rule.ignorePrefix[i]) === 0) return false;
    }
  }
  return true;
}

/** 解析采集脚本一行 JSON → { ts, windows:[{exe, base, title, pid?, hwnd?}] }；坏行返回 null */
function parseSample(line) {
  let o = null;
  try { o = JSON.parse(String(line == null ? '' : line)); } catch (_) { return null; }
  if (!o || typeof o !== 'object') return null;
  const ts = Number(o.ts);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  const raw = Array.isArray(o.windows) ? o.windows : (o.windows && typeof o.windows === 'object' ? [o.windows] : []);
  const windows = [];
  raw.forEach(function (it) {
    if (!it || typeof it !== 'object') return;
    const base = exeBase(it.exe);
    if (!base) return;
    const title = String(it.title == null ? '' : it.title).trim();
    if (!title) return;
    const w = { exe: String(it.exe || ''), base: base, title: title };
    const pid = Number(it.pid);
    if (Number.isFinite(pid) && pid > 0) w.pid = Math.floor(pid);
    const hwnd = String(it.hwnd == null ? '' : it.hwnd).trim();
    if (hwnd) w.hwnd = hwnd;
    windows.push(w);
  });
  return { ts: ts, windows: windows };
}

/** 窗口身份键：平台 + hwnd（无 hwnd 时退回 pid，再退回进程名）：同一窗口保持不变，换窗口即换身份 */
function winKey(platform, w) {
  const wid = w && (w.hwnd || (w.pid ? 'p' + w.pid : w.base));
  return String(platform || '') + '|' + String(wid == null ? '' : wid);
}

/**
 * 防抖状态机（纯逻辑；时间全部来自 sample.ts，不读时钟）
 * phase：idle → candidate（连续 confirmTicks 次命中会议窗口）→ active（连续 endTicks 次无命中结束）→ idle
 * @param {{pollMs?:number, confirmTicks?:number, endTicks?:number, maxSessionMs?:number, whitelist?:Object, onStart?:Function, onEnd?:Function}} [opts]
 */
function createStateMachine(opts) {
  const o = opts || {};
  const pollMs = Number(o.pollMs) > 0 ? Number(o.pollMs) : POLL_MS;
  const confirmTicks = Math.max(1, Math.floor(Number(o.confirmTicks) > 0 ? Number(o.confirmTicks) : CONFIRM_TICKS));
  const endTicks = Math.max(1, Math.floor(Number(o.endTicks) > 0 ? Number(o.endTicks) : END_TICKS));
  const maxSessionMs = Number(o.maxSessionMs) > 0 ? Number(o.maxSessionMs) : MAX_SESSION_MS;
  const whitelist = o.whitelist || DEFAULT_WHITELIST;
  let phase = 'idle';
  let cand = null;
  let cur = null;
  let switchCand = null;
  let lastTs = 0;

  function hitsOf(sample) {
    const list = sample.windows || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (!w) continue;
      const platform = platformOf(w.base, whitelist);
      if (!platform || !isMeetingWindowTitle(platform, w.title)) continue;
      out.push({ w: w, platform: platform, key: winKey(platform, w) });
    }
    return out;
  }
  function emitStart(hit, startTs, ts) {
    if (typeof o.onStart !== 'function') return;
    o.onStart({ type: 'start', platform: hit.platform, label: PLATFORM_LABELS[hit.platform] || hit.platform, exe: hit.w.exe, startTs: startTs, detectedTs: ts });
  }
  function emitEnd(ended, endTs, ts) {
    if (typeof o.onEnd !== 'function') return;
    const safeEnd = Math.max(ended.startTs, endTs);
    o.onEnd({ type: 'end', platform: ended.platform, label: PLATFORM_LABELS[ended.platform] || ended.platform, exe: ended.exe, startTs: ended.startTs, endTs: safeEnd, durationMs: safeEnd - ended.startTs, detectedTs: ts });
  }
  function beginCandidate(hit) {
    phase = 'candidate';
    cand = { exe: hit.w.exe, base: hit.w.base, platform: hit.platform, key: hit.key, count: 1 };
  }
  function promote(hit, ts) {
    // 窗口标题没有起始时间戳：回退为「检出时刻 -(确认次数-1)×轮询周期」
    const startTs = ts - (confirmTicks - 1) * pollMs;
    cur = { exe: hit.w.exe, base: hit.w.base, platform: hit.platform, key: hit.key, startTs: startTs, inactive: 0, firstInactiveTs: 0 };
    cand = null;
    switchCand = null;
    phase = 'active';
    emitStart(hit, startTs, ts);
  }
  function finish(endTs, ts) {
    const ended = cur;
    cur = null;
    cand = null;
    switchCand = null;
    phase = 'idle';
    if (ended) emitEnd(ended, endTs, ts);
  }
  function switchTo(hit, boundaryTs, ts) {
    const prev = cur;
    emitEnd(prev, boundaryTs, ts);
    cur = { exe: hit.w.exe, base: hit.w.base, platform: hit.platform, key: hit.key, startTs: boundaryTs, inactive: 0, firstInactiveTs: 0 };
    emitStart(hit, boundaryTs, ts);
  }

  function tick(sample) {
    if (!sample || typeof sample !== 'object') return;
    const ts = Number(sample.ts);
    if (!Number.isFinite(ts) || ts <= 0) return;
    if (lastTs && ts <= lastTs) return;
    const gap = !!lastTs && (ts - lastTs > Math.max(15000, pollMs * 5));
    lastTs = ts;
    const hits = hitsOf(sample);
    const top = hits.length ? hits[0] : null;
    if (phase === 'idle') {
      if (!top) return;
      if (confirmTicks <= 1) { promote(top, ts); return; }
      beginCandidate(top);
      return;
    }
    if (phase === 'candidate') {
      if (!top) { phase = 'idle'; cand = null; return; }
      if (gap || !cand || top.key !== cand.key) { beginCandidate(top); return; }
      cand.count += 1;
      if (cand.count >= confirmTicks) promote(top, ts);
      return;
    }
    // active
    if (ts - cur.startTs >= maxSessionMs) {
      finish(ts, ts);
      return;
    }
    let same = null;
    for (let i = 0; i < hits.length; i++) {
      if (hits[i].platform === cur.platform) { same = hits[i]; break; }
    }
    if (same) {
      if (same.key === cur.key) {
        switchCand = null;
        cur.inactive = 0;
        cur.firstInactiveTs = 0;
        return;
      }
      // 同平台最上层会议窗口换成另一个窗口：连续确认后拆成上一场 end + 新一场 start（直接切换会议）
      if (!switchCand || switchCand.key !== same.key) {
        switchCand = { key: same.key, platform: same.platform, w: same.w, count: 1, firstTs: ts };
      } else {
        switchCand.count += 1;
      }
      cur.inactive = 0;
      cur.firstInactiveTs = 0;
      if (switchCand.count >= confirmTicks) {
        const sw = switchCand;
        switchCand = null;
        switchTo({ w: sw.w, platform: sw.platform, key: sw.key }, sw.firstTs, ts);
      }
      return;
    }
    switchCand = null;
    if (hits.length) {
      // 其他平台窗口命中（双客户端窗口并存）：保持当前会议进行中
      cur.inactive = 0;
      cur.firstInactiveTs = 0;
      return;
    }
    if (cur.inactive === 0) cur.firstInactiveTs = ts;
    cur.inactive += 1;
    if (cur.inactive >= endTicks) finish(cur.firstInactiveTs, ts);
  }

  return {
    tick: tick,
    phase: function () { return phase; },
    current: function () { return cur ? { platform: cur.platform, exe: cur.exe, startTs: cur.startTs, key: cur.key } : null; },
  };
}

/**
 * 主进程控制器：写临时 PS 脚本 → 常驻轮询 → 按行喂状态机 → 回调 onEvent / onError；异常自动重试
 * @param {Object} [deps] 可注入 platform/spawn/fs/os/path/psExe/pollMs/retryMs/confirmTicks/endTicks/maxSessionMs/whitelist/onEvent/onError
 */
function createMeetingWatch(deps) {
  const d = deps || {};
  const platform = d.platform || process.platform;
  const fs = d.fs || nodeFs;
  const os = d.os || nodeOs;
  const path = d.path || nodePath;
  const spawn = d.spawn || childProcess.spawn;
  const psExe = d.psExe || 'powershell.exe';
  const pollMs = d.pollMs || POLL_MS;
  const retryMs = d.retryMs || RETRY_MS;
  let child = null;
  let stopped = true;
  let retryTimer = null;
  let scriptPath = '';
  let buffer = '';
  let machine = null;
  let events = typeof d.onEvent === 'function' ? d.onEvent : null;
  let onError = typeof d.onError === 'function' ? d.onError : null;

  function emit(evt) { if (events) { try { events(evt); } catch (_) {} } }
  function warn(text) { if (onError) { try { onError(text); } catch (_) {} } }
  function cleanupScript() { if (scriptPath) { try { fs.unlinkSync(scriptPath); } catch (_) {} scriptPath = ''; } }

  function scheduleRetry() {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(function () { retryTimer = null; spawnCollector(); }, retryMs);
    if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref();
  }

  function spawnCollector() {
    if (stopped) return;
    const dir = path.join(os.tmpdir(), 'wb-meeting-watch');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    scriptPath = path.join(dir, 'watch-' + process.pid + '.ps1');
    try { fs.writeFileSync(scriptPath, PS_SCRIPT, 'utf8'); } catch (e) {
      warn('会议监测脚本写入失败：' + ((e && e.message) || '未知错误'));
      scheduleRetry();
      return;
    }
    let c;
    try {
      c = spawn(psExe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-IntervalMs', String(pollMs)], { windowsHide: true });
    } catch (e) {
      warn('无法启动会议监测（PowerShell）：' + ((e && e.message) || '未知错误'));
      cleanupScript();
      scheduleRetry();
      return;
    }
    child = c;
    buffer = '';
    if (c.stdout && typeof c.stdout.setEncoding === 'function') c.stdout.setEncoding('utf8');
    if (c.stdout && typeof c.stdout.on === 'function') {
      c.stdout.on('data', function (chunk) {
        buffer += String(chunk);
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          if (!line.trim()) continue;
          const sample = parseSample(line);
          if (sample && machine) machine.tick(sample);
        }
        if (buffer.length > 65536) buffer = '';
      });
    }
    let finished = false;
    function onDead(msg) {
      if (finished) return;
      finished = true;
      if (child === c) child = null;
      cleanupScript();
      if (stopped) return;
      if (msg) warn(msg);
      scheduleRetry();
    }
    if (typeof c.on === 'function') {
      c.on('error', function (e) { onDead('会议监测进程启动失败：' + ((e && e.message) || '未知错误')); });
      c.on('exit', function (code) { onDead('会议监测进程已退出（代码 ' + code + '），稍后自动重试'); });
    }
  }

  function start(opts) {
    if (platform !== 'win32') return false;
    const oo = opts || {};
    if (typeof oo.onEvent === 'function') events = oo.onEvent;
    if (typeof oo.onError === 'function') onError = oo.onError;
    if (!stopped) return true;
    stopped = false;
    machine = createStateMachine({
      pollMs: pollMs, confirmTicks: d.confirmTicks, endTicks: d.endTicks,
      maxSessionMs: d.maxSessionMs, whitelist: d.whitelist, onStart: emit, onEnd: emit,
    });
    spawnCollector();
    return true;
  }

  function stop() {
    stopped = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (child) {
      try { if (typeof child.kill === 'function') child.kill(); } catch (_) {}
      child = null;
    }
    cleanupScript();
    machine = null;
    buffer = '';
  }

  return {
    start: start,
    stop: stop,
    phase: function () { return machine ? machine.phase() : 'stopped'; },
  };
}

module.exports = {
  POLL_MS: POLL_MS,
  CONFIRM_TICKS: CONFIRM_TICKS,
  END_TICKS: END_TICKS,
  MAX_SESSION_MS: MAX_SESSION_MS,
  DEFAULT_WHITELIST: DEFAULT_WHITELIST,
  PLATFORM_LABELS: PLATFORM_LABELS,
  TITLE_RULES: TITLE_RULES,
  PS_SCRIPT: PS_SCRIPT,
  exeBase: exeBase,
  platformOf: platformOf,
  isMeetingWindowTitle: isMeetingWindowTitle,
  parseSample: parseSample,
  winKey: winKey,
  createStateMachine: createStateMachine,
  createMeetingWatch: createMeetingWatch,
};
