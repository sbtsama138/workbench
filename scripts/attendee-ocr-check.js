'use strict';

/**
 * 参会人截图识别 · 纯逻辑与主进程桥用例（Node，不弹窗口）
 * ---------------------------------------------------------------
 * 运行：node scripts/attendee-ocr-check.js（登记进 npm run check）
 * 覆盖：attendee-parse 去空格/标题与角色标签清洗/去重/已存在标记/未入会警告/多姓名拆分/合并；
 *       lib/meeting-ocr 矩形收拢与最小尺寸、放大倍数上限、OCR JSON 规范化与中文语言包缺省提示、
 *       截屏隐藏/恢复窗口与钩子顺序、源选择回退、认领 token、裁剪与缩放传参、IPC 主窗口校验。
 */

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const P = require(path.join(ROOT, 'src', 'modules', 'calendar', 'attendee-parse.js'));
const MO = require(path.join(ROOT, 'lib', 'meeting-ocr.js'));

let pass = 0;
let fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))); }
}
function eq(name, actual, expected) { ok(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected }); }
function section(t) { console.log('[' + t + ']'); }

(async function main() {
  // ---------- 1. 文本清洗 ----------
  section('1 attendee-parse 规范化与角色清洗');
  eq('去掉 OCR 在汉字间插入的空格', P.normalizeLine('张 三 （ 我 ） 主 持 人'), '张三（我）主持人');
  eq('保留英文姓名词间空格', P.normalizeLine('Alice  Wang'), 'Alice Wang');
  eq('全角括号与汉字之间的空格同样清掉', P.normalizeLine('赵 六 〔 我 ） 主 持 人'), '赵六〔我）主持人');
  eq('空值与 null 规范化成空串', [P.normalizeLine(null), P.normalizeLine(undefined), P.normalizeLine('   ')], ['', '', '']);

  section('2 attendee-parse extract 候选/跳过/警告');
  const realLines = [
    '参 会 人',
    '全 部 （ 8 ）',
    '张 三 （ 我 ） 主 持 人',
    '李 四 外 部',
    '三 小 明',
    '赵 六 （ 朕 席 主 持 人 ）',
    'Alice Wang',
    '刘 洋',
    '刘 洋',
    '未 入 会 (2)',
    '王 五',
    '（ 8 ）',
    '主持人',
    '1 2 3',
    '张 三 （ 我 ） 主 持 人',
  ];
  const r1 = P.extract(realLines, { existing: ['张三', 'alice wang'] });
  eq('候选姓名顺序稳定、精确去重并标出已在名单', r1.candidates.map(function (c) { return c.name + (c.duplicate ? '*' : ''); }), ['张三*', '李四', '三小明', '赵六', 'Alice Wang*', '刘洋', '王五']);
  ok('界面标题（参会人/全部(8)/(8)/未入会）被跳过', r1.skipped.filter(function (s) { return s.reason === '界面标题'; }).length === 4, r1.skipped);
  ok('纯角色词与纯数字行被跳过', r1.skipped.some(function (s) { return s.raw === '主持人' && s.reason === '角色标签'; }) && r1.skipped.some(function (s) { return s.raw === '1 2 3' && s.reason === '不像姓名'; }), r1.skipped);
  ok('出现未入会/建议参会标题时给出警告', r1.warning.indexOf('未入会') !== -1 && r1.warning.indexOf('建议参会') !== -1, r1.warning);
  eq('total 记录输入行数', r1.total, realLines.length);

  const r2 = P.extract(['参 会 人', '全 部 ( 3 )', '王 小明', '李 四'], { existing: [] });
  ok('无未入会标题时不给警告', r2.warning === '', r2.warning);
  eq('建议参会同理给警告', P.extract(['建议参会(1)', '王五']).warning.indexOf('建议参会') !== -1, true);
  eq('空输入安全返回空结果', P.extract([], {}), { candidates: [], skipped: [], warning: '', total: 0 });
  eq('字符串输入按行拆分', P.extract('参 会 人\n张 三\n李 四').candidates.map(function (c) { return c.name; }), ['张三', '李四']);
  eq('整行被括号包住的姓名保留（（张三）→ 张三）', P.extract(['（ 张 三 ）']).candidates.map(function (c) { return c.name; }), ['张三']);
  eq('括号里是公司/角色标签时去掉标签', P.extract(['张 三 （ 供 应 商 ）']).candidates.map(function (c) { return c.name; }), ['张三']);
  eq('同一行用顿号分隔的多人会拆开', P.extract(['张 三 、 李 四']).candidates.map(function (c) { return c.name; }), ['张三', '李四']);
  eq('含中文与数字混杂的 OCR 噪声行不当作姓名', P.extract(['测 试 工 程 刂 0 周 杰']).candidates.length, 0);
  eq('英文短名/双名可作为候选', P.extract(['Li Na', 'Bo']).candidates.map(function (c) { return c.name; }), ['Li Na', 'Bo']);
  eq('单字中文行不当作姓名', P.extract(['王']).candidates.length, 0);
  eq('括号里的中文身份/公司标签去掉（供应商）', P.extract(['张 三 （ 供 应 商 ）']).candidates.map(function (c) { return c.name; }), ['张三']);
  eq('括号里的英文别名保留（(Arthur)）', P.extract(['张 三 (Arthur)']).candidates.map(function (c) { return c.name; }), ['张三(Arthur)']);

  section('2.1 真实截图 OCR 文本清洗与历史参会人建议（只建议、不静默替换）');
  const winReal = ['参 会 人', 'Q 搜 索 或 呼 叫', '全 部 （ 1 ） 建 议 参 会 （ 0 ）', '邀 请', '巫 舀 (Arthur) （ 我 ）'];
  const winNoHist = P.extract(winReal, { existing: [] });
  eq('Windows OCR 误识字保留原文，无历史时不建议', [winNoHist.candidates.length, winNoHist.candidates[0].name, winNoHist.candidates[0].suggested], [1, '巫舀(Arthur)', '']);
  ok('搜索/邀请/帮助横幅等界面文字被跳过', winNoHist.skipped.some(function (s) { return s.raw === '邀 请' && s.reason === '界面文字'; }), winNoHist.skipped);
  const winHist = P.extract(winReal, { existing: [], history: ['苏昞韬 (Arthur)', '张三'] });
  eq('英文别名匹配历史参会人给出建议名', [winHist.candidates[0].name, winHist.candidates[0].suggested, winHist.candidates[0].suggestReason], ['巫舀(Arthur)', '苏昞韬 (Arthur)', '英文名匹配']);
  eq('候选 name 仍是 OCR 原文，suggested 才用建议名', winHist.candidates[0].raw.indexOf('Arthur') !== -1 && winHist.candidates[0].name !== winHist.candidates[0].suggested, true);
  const padHist = P.extract(['苏 韬 (Arthur) (我)', '主持人'], { existing: [], history: ['苏昞韬 (Arthur)'] });
  eq('缺一个字的中文名靠英文别名拉回历史全名', padHist.candidates[0].suggested, '苏昞韬 (Arthur)');
  eq('无英文别名时按中文编辑距离 ≤1 给建议', P.extract(['苏 韬'], { history: ['苏昞韬', '张三'] }).candidates[0].suggested, '苏昞韬');
  eq('历史里中文完全相同不算建议（精确同名由去重处理）', P.extract(['李 四'], { history: ['李四'] }).candidates[0].suggested, '');
  eq('编辑距离大于 1 不硬凑', P.extract(['王 大 明'], { history: ['李四'] }).candidates[0].suggested, '');
  const padDup = P.extract(['苏 韬 (Arthur)'], { existing: ['苏昞韬 (Arthur)'], history: ['苏昞韬 (Arthur)'] });
  eq('建议名已在名单时标为重复（默认不勾选）', [padDup.candidates[0].suggested, padDup.candidates[0].duplicate], ['苏昞韬 (Arthur)', true]);
  eq('短英文缩写（<3 位）不拿来撞历史别名', P.extract(['Bo'], { history: ['Bob Li'] }).candidates[0].suggested, '');

  section('3 attendee-parse 名单拆分与合并');
  eq('已有名单按顿号/逗号/分号拆分', P.splitNames('张三、李四,王五；赵六\n钱七'), ['张三', '李四', '王五', '赵六', '钱七']);
  eq('合并去重（忽略大小写与空格）并保持顺序', P.mergeNames('张三、李四', ['张三', ' 王小明 ', '李四', 'Alice Wang']), '张三、李四、王小明、Alice Wang');
  eq('合并时与已存在英文名大小写不敏感去重', P.mergeNames('Alice Wang', ['alice  wang', 'Bob']), 'Alice Wang、Bob');
  eq('空已有名单合并正常', P.mergeNames('', ['甲', '乙']), '甲、乙');
  eq('合并时忽略空姓名', P.mergeNames('甲', ['', '  ', '乙']), '甲、乙');

  // ---------- 4. lib/meeting-ocr 纯函数 ----------
  section('4 meeting-ocr 矩形与缩放');
  eq('矩形越界收拢到截图内', MO.sanitizeRect({ x: -10, y: -5, width: 120, height: 80 }, 100, 60), { x: 0, y: 0, width: 100, height: 60 });
  eq('矩形右侧越界按边界截断', MO.sanitizeRect({ x: 80, y: 40, width: 100, height: 100 }, 100, 60), { x: 80, y: 40, width: 20, height: 20 });
  eq('镜像/负宽高不合法', MO.sanitizeRect({ x: 50, y: 50, width: -30, height: -20 }, 100, 100), null);
  eq('低于最小尺寸（8px）拒绝', MO.sanitizeRect({ x: 10, y: 10, width: 7, height: 40 }, 100, 100), null);
  eq('非数字入参拒绝', MO.sanitizeRect({ x: 'a', y: 0, width: 50, height: 50 }, 100, 100), null);
  eq('缺参/非法截图尺寸拒绝', [MO.sanitizeRect(null, 100, 100), MO.sanitizeRect({ x: 0, y: 0, width: 20, height: 20 }, 0, 100)], [null, null]);
  eq('小数坐标取整到像素', MO.sanitizeRect({ x: 10.6, y: 5.2, width: 40.4, height: 30.7 }, 100, 100), { x: 10, y: 5, width: 40, height: 31 });
  const fakePng = Buffer.alloc(24);
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].forEach(function (b, i) { fakePng[i] = b; });
  fakePng.writeUInt32BE(1920, 16);
  fakePng.writeUInt32BE(1200, 20);
  eq('PNG 头部读出像素宽高（不受系统 DPI 影响）', MO.pngSize(fakePng), { width: 1920, height: 1200 });
  eq('非 PNG 或过短返回 null', [MO.pngSize(Buffer.from('abc')), MO.pngSize(Buffer.alloc(24))], [null, null]);
  eq('普通裁剪默认放大 3 倍', MO.calcScale(420, 300), 3);
  ok('超大截图按 6000 边长上限自动降档', MO.calcScale(3000, 2000) === 2 && MO.calcScale(5000, 3000) === 1, [MO.calcScale(3000, 2000), MO.calcScale(5000, 3000)]);
  ok('畸大尺寸至少保留 1 倍（不返回 0/负）', MO.calcScale(9000, 100) === 1 && MO.calcScale(0, 0) === 3, [MO.calcScale(9000, 100), MO.calcScale(0, 0)]);

  section('5 meeting-ocr OCR 结果规范化');
  eq('正常结果原样保留', MO.parseOcrJson(JSON.stringify({ ok: true, lang: 'zh-Hans-CN', lines: ['张 三', '李 四'] })), { ok: true, engine: 'windows-ocr', lang: 'zh-Hans-CN', lines: ['张 三', '李 四'] });
  eq('单行被序列化成字符串时补成数组', MO.parseOcrJson('{"ok":true,"lines":"张 三"}').lines, ['张 三']);
  eq('lines 缺失时返回空数组', MO.parseOcrJson('{"ok":true}').lines, []);
  eq('无法解析时返回错误而不是抛异常', MO.parseOcrJson('not-json').ok, false);
  eq('系统无中文 OCR 语言包时给中文指引', MO.parseOcrJson('{"ok":false,"error":"NO_ZH_OCR_LANGUAGE"}').error.indexOf('中文 OCR 语言包') !== -1, true);
  eq('其他 OCR 失败保留原因', MO.parseOcrJson('{"ok":false,"error":"boom"}').error, '系统 OCR 失败：boom');
  ok('内置脚本为纯 ASCII 且声明中文语言与放大绘制', /^[\x00-\x7F]+$/.test(MO.PS_SCRIPT) && MO.PS_SCRIPT.indexOf('Windows.Media.Ocr.OcrEngine') !== -1 && MO.PS_SCRIPT.indexOf('HighQualityBicubic') !== -1, MO.PS_SCRIPT.length);

  // ---------- 6. 主进程桥（注入替身） ----------
  section('6 createMeetingOcr 截屏/识别流程（注入替身）');
  function makeEnv(over) {
    const calls = { hide: 0, show: 0, focus: 0, hooks: [], ocr: [], crop: null };
    const win = {
      webContents: { id: 'main' },
      isDestroyed: () => false,
      hide: () => { calls.hide++; },
      show: () => { calls.show++; },
      focus: () => { calls.focus++; },
    };
    const png = Buffer.from('fake-png-bytes');
    const env = {
      calls: calls,
      win: win,
      deps: Object.assign({
        platform: 'win32',
        fs: { writeFileSync: () => {}, mkdirSync: () => {}, unlinkSync: () => {} },
        os: { tmpdir: () => 'TMP' },
        path: { join: function () { return Array.prototype.join.call(arguments, '/'); } },
        spawn: () => { throw new Error('spawn should not be called'); },
        delay: () => Promise.resolve(),
        getMainWindow: () => win,
        desktopCapturer: {
          getSources: async () => [{ display_id: '7', thumbnail: { isEmpty: () => false, toPNG: () => png } }],
        },
        screen: {
          getCursorScreenPoint: () => ({ x: 10, y: 10 }),
          getDisplayNearestPoint: () => ({ id: 7, size: { width: 800, height: 600 }, scaleFactor: 2 }),
        },
        nativeImage: {
          createFromBuffer: (buf) => ({
            getSize: () => ({ width: 1600, height: 1200 }),
            crop: (r) => { calls.crop = r; return { toPNG: () => Buffer.from('cropped:' + JSON.stringify(r)) }; },
          }),
        },
        ocrRunner: async (buf, opts) => { calls.ocr.push({ buf: String(buf), opts: opts }); return { ok: true, engine: 'windows-ocr', lang: 'zh-Hans-CN', lines: ['张 三 （ 我 ） 主 持 人', '李 四'] }; },
        onCaptureStart: () => { calls.hooks.push('start'); },
        onCaptureEnd: () => { calls.hooks.push('end'); },
      }, over || {}),
    };
    return env;
  }

  {
    const env = makeEnv();
    const api = MO.createMeetingOcr(env.deps);
    const cap = await api.capture();
    ok('截屏成功返回 token/dataUrl/尺寸', cap.ok === true && typeof cap.token === 'string' && cap.token.indexOf('cap_') === 0 && cap.dataUrl.indexOf('data:image/png;base64,') === 0 && cap.width === 1600 && cap.height === 1200, cap && { ok: cap.ok, token: cap.token, width: cap.width, height: cap.height });
    ok('截屏期间隐藏主窗口并在完成后恢复聚焦', env.calls.hide === 1 && env.calls.show === 1 && env.calls.focus === 1, env.calls);
    eq('截屏开始/结束钩子按顺序调用（供主进程压住悬浮球）', env.calls.hooks, ['start', 'end']);

    const bad = await api.recognize({ token: 'cap_other', rect: { x: 0, y: 0, width: 50, height: 50 } });
    ok('token 不匹配拒绝识别', bad.ok === false && bad.error.indexOf('重新截图') !== -1, bad);
    const small = await api.recognize({ token: cap.token, rect: { x: 0, y: 0, width: 3, height: 3 } });
    ok('框选过小拒绝并提示重新框选', small.ok === false && small.error.indexOf('太小') !== -1, small);
    const rec = await api.recognize({ token: cap.token, rect: { x: 100, y: 50, width: 420, height: 300 } });
    ok('识别成功返回文本行与引擎', rec.ok === true && rec.engine === 'windows-ocr' && rec.lines.length === 2 && rec.lines[0].indexOf('张 三') !== -1, rec);
    eq('裁剪矩形按框选传入主进程图片', env.calls.crop, { x: 100, y: 50, width: 420, height: 300 });
    ok('小数框选收拢为整数像素', env.calls.ocr.length === 1 && env.calls.ocr[0].opts.scale === 3, env.calls.ocr);
    const sameAgain = await api.recognize({ token: cap.token, rect: { x: 0, y: 0, width: 40, height: 40 } });
    ok('同一张截图允许改框重试识别', sameAgain.ok === true && env.calls.crop.x === 0 && env.calls.crop.width === 40, env.calls.crop);
  }

  {
    const env = makeEnv({
      desktopCapturer: { getSources: async () => [{ display_id: '999', thumbnail: { isEmpty: () => false, toPNG: () => Buffer.from('x') } }] },
    });
    const api = MO.createMeetingOcr(env.deps);
    const cap = await api.capture();
    ok('显示器 id 对不上时回退第一路屏幕源', cap.ok === true, cap);
  }

  {
    const env = makeEnv({
      desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail: { isEmpty: () => true, toPNG: () => Buffer.alloc(0) } }] },
    });
    const api = MO.createMeetingOcr(env.deps);
    const cap = await api.capture();
    ok('空缩略图返回错误且窗口仍恢复、钩子仍收尾', cap.ok === false && cap.error.indexOf('没有取到屏幕画面') !== -1 && env.calls.show === 1 && env.calls.hooks.join(',') === 'start,end', { cap, calls: env.calls });
  }

  {
    const env = makeEnv({ platform: 'darwin' });
    const api = MO.createMeetingOcr(env.deps);
    const cap = await api.capture();
    const rec = await api.recognize({ token: 'x', rect: { x: 0, y: 0, width: 50, height: 50 } });
    ok('非 Windows 平台明确报不支持', cap.ok === false && cap.error.indexOf('Windows') !== -1 && rec.ok === false && rec.error.indexOf('Windows') !== -1, { cap, rec });
  }

  {
    const env = makeEnv({ ocrRunner: async () => ({ ok: false, error: '系统未安装中文 OCR 语言包：请在设置中安装' }) });
    const api = MO.createMeetingOcr(env.deps);
    const cap = await api.capture();
    const rec = await api.recognize({ token: cap.token, rect: { x: 10, y: 10, width: 100, height: 100 } });
    ok('OCR 层失败时原样传递中文错误', rec.ok === false && rec.error.indexOf('中文 OCR 语言包') !== -1, rec);
  }

  {
    const handlers = {};
    const env = makeEnv();
    env.deps.ipcMain = { handle: (name, fn) => { handlers[name] = fn; } };
    env.deps.desktopCapturer.getSources = async () => [{ display_id: '7', thumbnail: { isEmpty: () => false, toPNG: () => Buffer.from('png') } }];
    const api = MO.createMeetingOcr(env.deps);
    api.registerIpc();
    ok('注册两个 IPC 通道', Object.keys(handlers).sort().join(',') === 'wb-calendar:ocr-capture,wb-calendar:ocr-recognize', Object.keys(handlers));
    const denied = await handlers['wb-calendar:ocr-capture']({ sender: { id: 'other' } });
    ok('非主窗口 sender 拒绝截屏', denied.ok === false && env.calls.hide === 0, denied);
    const allowed = await handlers['wb-calendar:ocr-capture']({ sender: env.win.webContents });
    ok('主窗口 sender 正常截屏', allowed.ok === true && env.calls.hide === 1, allowed);
    const recDenied = await handlers['wb-calendar:ocr-recognize']({ sender: { id: 'other' } }, { token: allowed.token, rect: { x: 0, y: 0, width: 50, height: 50 } });
    ok('非主窗口 sender 拒绝识别', recDenied.ok === false && recDenied.error.indexOf('无权') !== -1, recDenied);
  }

  // ---------- 7. PaddleOCR 运行器与引擎选择（注入替身） ----------
  section('7 paddle-ocr 运行器与引擎选择');
  const paddle = require(path.join(ROOT, 'lib', 'paddle-ocr.js'));
  const { EventEmitter } = require('node:events');
  const nodeFs = require('node:fs');
  const nodeOs = require('node:os');
  const tmpRt = nodeFs.mkdtempSync(path.join(nodeOs.tmpdir(), 'wb-paddle-check-'));
  const rtDir = path.join(tmpRt, 'ocr-runtime');
  nodeFs.mkdirSync(path.join(rtDir, 'node_modules', '@gutenye', 'ocr-node'), { recursive: true });
  nodeFs.writeFileSync(path.join(rtDir, 'node_modules', '@gutenye', 'ocr-node', 'package.json'), '{}');
  nodeFs.writeFileSync(path.join(rtDir, 'worker.mjs'), '// worker');
  eq('findRuntime 找到含 @gutenye/ocr-node 与 worker.mjs 的运行时目录', paddle.findRuntime({ runtimeDir: rtDir }), { base: rtDir, worker: path.join(rtDir, 'worker.mjs') });
  eq('findRuntime 目录缺失返回 null', paddle.findRuntime({ runtimeDir: path.join(tmpRt, 'missing') }), null);
  ok('isAvailable 与 findRuntime 一致', paddle.isAvailable({ runtimeDir: rtDir }) === true && paddle.isAvailable({ runtimeDir: path.join(tmpRt, 'missing') }) === false);

  function fakeChild() {
    const c = new EventEmitter();
    c.connected = true; c.killed = false; c.sent = [];
    c.send = (msg) => { c.sent.push(msg); };
    c.kill = () => { c.killed = true; c.connected = false; };
    return c;
  }
  function tick(ms) { return new Promise((r) => setTimeout(r, ms || 5)); }

  {
    const forks = [];
    const kids = [];
    const fakeFork = (worker, args, opts) => { const c = fakeChild(); c.worker = worker; c.opts = opts; c.args = args; forks.push(c); kids.push(c); return c; };
    const runner = paddle.createPaddleRunner({ runtime: { runtimeDir: rtDir }, fork: fakeFork, idleMs: 0, timeout: 500 });
    const p1 = runner.run(Buffer.from('png-bytes'));
    await tick();
    const child = kids[0];
    const sent = child.sent[0];
    ok('首次调用 fork 子进程并带 ELECTRON_RUN_AS_NODE / WB_OCR_RUNTIME', forks.length === 1 && forks[0].worker === path.join(rtDir, 'worker.mjs') && child.opts.env.ELECTRON_RUN_AS_NODE === '1' && child.opts.env.WB_OCR_RUNTIME === rtDir, child.opts && child.opts.env && { wb: child.opts.env.WB_OCR_RUNTIME, node: child.opts.env.ELECTRON_RUN_AS_NODE });
    ok('发送 {type:ocr,id,path} 且临时 PNG 已写入磁盘', !!sent && sent.type === 'ocr' && typeof sent.id === 'string' && nodeFs.existsSync(sent.path), sent);
    child.emit('message', { id: sent.id, ok: true, lines: [' 苏 韬 (Arthur) ', '', '主持人'] });
    const r1 = await p1;
    eq('识别成功返回 paddle-ocr 文本行（去空行）', r1, { ok: true, engine: 'paddle-ocr', lang: 'zh-Hans-CN', lines: ['苏 韬 (Arthur)', '主持人'] });
    ok('识别完成后临时 PNG 被删除', !nodeFs.existsSync(sent.path), sent.path);
    const p2 = runner.run(Buffer.from('png2'));
    await tick();
    ok('子进程复用（第二次不重新 fork）', forks.length === 1 && child.sent.length === 2, { forks: forks.length });
    const s2 = child.sent[1];
    child.emit('message', { id: s2.id, ok: false, error: '模型加载失败' });
    const r2 = await p2;
    ok('worker 报错转成中文失败并带原因', r2.ok === false && r2.error.indexOf('PaddleOCR 识别失败') !== -1 && r2.error.indexOf('模型加载失败') !== -1, r2);
    const p3 = runner.run(Buffer.from('png3'));
    await tick();
    kids[0].emit('exit', 1);
    const r3 = await p3;
    ok('子进程意外退出时挂起请求失败并清理', r3.ok === false && r3.error.indexOf('已退出') !== -1, r3);
    runner.dispose();
  }

  {
    const kids = [];
    const runner = paddle.createPaddleRunner({ runtime: { runtimeDir: rtDir }, fork: () => { const c = fakeChild(); kids.push(c); return c; }, idleMs: 0, timeout: 30 });
    const r = await runner.run(Buffer.from('slow'));
    ok('识别超时返回超时提示并杀掉子进程', r.ok === false && r.error.indexOf('超时') !== -1 && kids[0].killed === true, r);
    runner.dispose();
  }

  {
    let forkError = null;
    const runner = paddle.createPaddleRunner({ runtime: { runtimeDir: rtDir }, fork: () => { const e = new Error('spawn ENOENT'); throw e; }, idleMs: 0 });
    const r = await runner.run(Buffer.from('x'));
    ok('无法 fork 时返回可读错误', r.ok === false && r.error.indexOf('无法启动 PaddleOCR') !== -1 && r.error.indexOf('spawn ENOENT') !== -1, r);
    const miss = paddle.createPaddleRunner({ runtime: { runtimeDir: path.join(tmpRt, 'none') }, fork: () => { throw new Error('should not fork'); } });
    const r2 = await miss.run(Buffer.from('x'));
    ok('运行时目录不存在时返回 unavailable（供上层回退）', r2.ok === false && r2.unavailable === true && r2.error.indexOf('PaddleOCR') !== -1, r2);
    runner.dispose(); miss.dispose();
  }

  {
    // createMeetingOcr：有 Paddle 运行时 + fork 替身时优先 PaddleOCR
    const kids = [];
    const env = makeEnv({ ocrRunner: undefined, ocrRuntimeDir: rtDir, fork: (w, a, o) => { const c = fakeChild(); c.opts = o; c.worker = w; kids.push(c); return c; }, paddleTimeout: 500 });
    const api = MO.createMeetingOcr(env.deps);
    const cap = await api.capture();
    const recP = api.recognize({ token: cap.token, rect: { x: 100, y: 50, width: 420, height: 300 } });
    await tick(20);
    ok('识别优先走 PaddleOCR 子进程并返回 paddle-ocr 引擎', kids.length === 1 && kids[0].sent.length === 1 && kids[0].opts.env.WB_OCR_RUNTIME === rtDir, { forks: kids.length });
    const msg = kids[0].sent[0];
    kids[0].emit('message', { id: msg.id, ok: true, lines: ['苏 韬 (Arthur) (我)'] });
    const rec = await recP;
    eq('Paddle 结果原样透传为识别行', { ok: rec.ok, engine: rec.engine, lines: rec.lines }, { ok: true, engine: 'paddle-ocr', lines: ['苏 韬 (Arthur) (我)'] });
    kids[0].kill();
  }

  {
    // createMeetingOcr：超大框选先缩小到最大边 1280 再交 PaddleOCR
    const resized = [];
    const bigKids = [];
    const bigCrop = {
      getSize: () => ({ width: 1500, height: 1000 }),
      resize: (o) => { resized.push(o); return { toPNG: () => Buffer.from('resized-png'), getSize: () => ({ width: o.width, height: o.height }) }; },
      toPNG: () => Buffer.from('orig-png'),
    };
    const env = makeEnv({
      ocrRunner: undefined, ocrRuntimeDir: rtDir, paddleTimeout: 500,
      fork: () => { const c = fakeChild(); bigKids.push(c); return c; },
      nativeImage: {
        createFromBuffer: () => ({
          getSize: () => ({ width: 1600, height: 1200 }),
          crop: () => bigCrop,
        }),
      },
    });
    delete env.deps.ocrRunner;
    const api = MO.createMeetingOcr(env.deps);
    const cap = await api.capture();
    const recP = api.recognize({ token: cap.token, rect: { x: 0, y: 0, width: 1500, height: 1000 } });
    await tick(20);
    ok('超大裁剪图按最大边 1280 等比缩小并取 best 质量', resized.length === 1 && resized[0].width === 1280 && resized[0].height === 853 && resized[0].quality === 'best', resized);
    const bigMsg = bigKids.length ? bigKids[0].sent[0] : null;
    let sentBytes = '';
    try { sentBytes = bigMsg ? nodeFs.readFileSync(bigMsg.path, 'utf8') : ''; } catch (_) {}
    eq('交给 PaddleOCR 的是缩小后的图', sentBytes, 'resized-png');
    if (bigMsg) bigKids[0].emit('message', { id: bigMsg.id, ok: true, lines: ['张三'] });
    const bigRec = await recP;
    eq('缩小后仍正常返回识别结果', { ok: bigRec.ok, engine: bigRec.engine, lines: bigRec.lines }, { ok: true, engine: 'paddle-ocr', lines: ['张三'] });
    if (bigKids[0]) bigKids[0].kill();
  }

  {
    // createMeetingOcr：运行时缺失 → 回退系统 Windows OCR（spawn 被调用）
    let spawnCalled = 0;
    const env = makeEnv({ ocrRuntimeDir: path.join(tmpRt, 'missing'), fork: () => { throw new Error('should not fork'); }, spawn: () => { spawnCalled++; throw new Error('spawn stub'); } });
    delete env.deps.ocrRunner;
    const api = MO.createMeetingOcr(env.deps);
    const cap = await api.capture();
    const rec = await api.recognize({ token: cap.token, rect: { x: 10, y: 10, width: 100, height: 100 } });
    ok('无 Paddle 运行时自动回退系统 OCR（调用 PowerShell）并透传失败原因', spawnCalled === 1 && rec.ok === false && rec.error.indexOf('无法启动系统 OCR') !== -1, { spawnCalled, rec });
  }
  try { nodeFs.rmSync(tmpRt, { recursive: true, force: true }); } catch (_) {}

  console.log('\n===== 参会人截图识别纯逻辑用例 =====');
  console.log(fail ? fail + ' 项失败 / ' + (pass + fail) : '全部通过：' + pass + ' 项');
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.log('FAIL 用例执行异常 → ' + (e && e.stack));
  process.exit(1);
});
