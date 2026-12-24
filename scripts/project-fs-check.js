'use strict';

/**
 * 项目管理 · 文件层用例（临时目录，不碰任何真实文件）
 * ---------------------------------------------------------------
 * 运行：node scripts/project-fs-check.js
 * 覆盖：模板清单、建树、索引 md 建/追加/解析、批量移动、同名覆盖走回收站、
 *       覆盖时回收站失败不留半截、目标目录缺失整批拒绝、路径状态 pathInfo、
 *       trashIndex 越界拒绝、同名目标是目录时不回收、大小写不同的同一路径、迁移补默认字段。
 * 所有磁盘操作都在 os.tmpdir() 下的随机目录里，跑完删除。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TEMPLATE = path.join(ROOT, 'assets', 'project-template.json');

const projectFs = require(path.join(ROOT, 'lib', 'project-fs.js'));
const store = require(path.join(ROOT, 'lib', 'store.js'));

let pass = 0;
let fail = 0;

function ok(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('  ok  ' + name);
  } else {
    fail++;
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' → ' + JSON.stringify(detail)));
  }
}

function eq(name, actual, expected) {
  ok(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
}

function section(title) {
  console.log('[' + title + ']');
}

function countDirs(abs) {
  let n = 0;
  const stack = [abs];
  while (stack.length) {
    const cur = stack.pop();
    for (const it of fs.readdirSync(cur, { withFileTypes: true })) {
      if (it.isDirectory()) {
        n++;
        stack.push(path.join(cur, it.name));
      }
    }
  }
  return n;
}

function writeFile(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content, 'utf8');
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-project-fs-'));
  // 回收站 stub：记录被回收的路径，可在单个用例里改成「失败」
  const trashed = [];
  let trashShouldFail = false;
  const fsApi = projectFs.createProjectFs({
    templatePath: TEMPLATE,
    trash: async (p) => {
      if (trashShouldFail) {
        const err = new Error('EPERM: operation not permitted');
        err.code = 'EPERM';
        throw err;
      }
      trashed.push(p);
      fs.rmSync(p, { force: true });
    },
  });

  try {
    // ---------- 模板 ----------
    section('1 模板清单');
    const dirs = projectFs.readTemplate(TEMPLATE);
    eq('模板为 45 条目录', dirs.length, 45);
    ok('模板不含 Thumbs.db', !dirs.some((d) => /thumbs\.db/i.test(d)));
    ok('模板用正斜杠分隔', dirs.every((d) => d.indexOf('\\') === -1));
    ok(
      '含中文/空格/括号的目录名原样保留',
      dirs.indexOf('4_DOCS/202 项目人员联络信息表（职责分工）') !== -1 &&
        dirs.indexOf('2_WIP/03_Near Parts') !== -1
    );
    ok('模板无 211（与现状一致）', !dirs.some((d) => d.indexOf('211') === 0 || /^4_DOCS\/211/.test(d)));

    // ---------- 建树 ----------
    section('2 按模板建树');
    const root = path.join(tmp, '项目A');
    const tree1 = await fsApi.createTree(root);
    ok('建树返回 ok', tree1.ok === true, tree1.error);
    eq('首次建树 created 数量 = 45', tree1.created.length, 45);
    eq('首次建树 existed 为空', tree1.existed.length, 0);
    eq('磁盘上实际目录数 = 45', countDirs(root), 45);
    ok('父目录 2_WIP 下的子目录都在', fs.existsSync(path.join(root, '2_WIP', '07_REF')));
    ok('深层中文目录已创建', fs.existsSync(path.join(root, '4_DOCS', '229 其他')));

    const tree2 = await fsApi.createTree(root);
    eq('二次建树 created 为空', tree2.created.length, 0);
    eq('二次建树 existed = 45', tree2.existed.length, 45);
    writeFile(path.join(root, '1_INCOMING_DATA', 'keep.txt'), 'x');
    await fsApi.createTree(root);
    ok('重复建树不覆盖已有文件', fs.readFileSync(path.join(root, '1_INCOMING_DATA', 'keep.txt'), 'utf8') === 'x');

    // 选项 dirs / 注入 getActiveDirs / 不依赖 electron 的默认模板解析
    const customRoot = path.join(tmp, '自定义树');
    const custom = await fsApi.createTree(customRoot, { dirs: ['A/B', ' A/C/ ', '../越界', 'a/b/'] });
    eq('dirs 入参再经 normDirs：补父目录 / 去重 / 拒绝越界', [custom.ok, custom.created], [true, ['A', 'A/B', 'A/C']]);
    const isDirCheck = (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } };
    ok('自定义树目录真实建出', isDirCheck(path.join(customRoot, 'A', 'B')) && isDirCheck(path.join(customRoot, 'A', 'C')) && !fs.existsSync(path.join(customRoot, '..', '越界')));
    const injected = projectFs.createProjectFs({
      getActiveDirs: () => ['X/Y', 'Z'],
      trash: async () => {},
    });
    eq('注入 getActiveDirs：templateDirs 返回清洗后的生效树', injected.templateDirs(), { ok: true, dirs: ['X', 'X/Y', 'Z'] });
    const injectedRoot = path.join(tmp, '生效树项目');
    const injectedTree = await injected.createTree(injectedRoot);
    eq('createTree 默认使用生效树 dirs', [injectedTree.ok, injectedTree.created], [true, ['X', 'X/Y', 'Z']]);
    eq('注入解析失败 → template-missing', projectFs.createProjectFs({ getActiveDirs: () => { throw new Error('x'); }, trash: async () => {} }).templateDirs(), { ok: false, dirs: [], error: 'template-missing' });
    const defaultApi = projectFs.createProjectFs({ trash: async () => {} });
    ok('纯 Node 不传 templatePath 也能读默认模板（45 条）', defaultApi.templateDirs().ok && defaultApi.templateDirs().dirs.length === 45, defaultApi.templateDirs().dirs.length);
    ok('导出 resolveTemplatePath（不依赖 electron）', typeof projectFs.resolveTemplatePath === 'function' && path.resolve(projectFs.resolveTemplatePath()) === path.resolve(TEMPLATE), projectFs.resolveTemplatePath);

    // ---------- 索引 md ----------
    section('3 索引 md：建 / 追加 / 解析');
    const target = path.join(root, '3_DELIVERY');
    const missingDir = await fsApi.ensureIndex(path.join(tmp, 'nope'), 'delivery', '交付物');
    eq('目录不存在 → dir-missing', { ok: missingDir.ok, error: missingDir.error }, { ok: false, error: 'dir-missing' });

    const idx1 = await fsApi.ensureIndex(target, 'delivery', '交付物');
    ok('首次建索引返回 created', idx1.ok === true && idx1.created === true, idx1);
    eq('索引文件名为 <indexName>.md', path.basename(idx1.path), 'delivery.md');
    eq('新建索引首行是标签名', fs.readFileSync(idx1.path, 'utf8'), '# 交付物\n');

    const idx2 = await fsApi.ensureIndex(target, 'delivery', '交付物');
    ok(
      '首行已等于标签名 → 一个字节都不改',
      idx2.retitled === false && fs.readFileSync(idx1.path, 'utf8') === '# 交付物\n',
      idx2
    );

    // 标签改名：只改首行，其余行原样保留（第 4 个参数 = 旧标签名，首行对上才动）
    fs.writeFileSync(idx1.path, '# 旧标签名\n## 老条目.step 2026-12-01 09:00\n', 'utf8');
    const renamed = await fsApi.ensureIndex(target, 'delivery', '交付物', '旧标签名');
    ok('带 title + prevTitle 二次调用改写首行（retitled）', renamed.retitled === true, renamed);
    eq('只改首行，其它行原样保留', fs.readFileSync(idx1.path, 'utf8'), '# 交付物\n## 老条目.step 2026-12-01 09:00\n');

    // 旧格式：首行就是历史条目（带时间戳）→ 绝不能被当成标题覆盖
    const legacyText = '# 旧记录.step 2026-12-01 09:00\n# 更旧.step 2026-11-30 08:00\n';
    fs.writeFileSync(idx1.path, legacyText, 'utf8');
    const legacyKeep = await fsApi.ensureIndex(target, 'delivery', '交付物');
    ok('旧格式首行带时间戳 → 不改写', legacyKeep.retitled === false && fs.readFileSync(idx1.path, 'utf8') === legacyText);

    // 旧格式首行结尾多一个空格：仍然是旧条目，一个字节都不能动
    // （老实现不 trim 首行，`\s*$` 前面的空格会让时间戳判定失败，这条归档会被标题覆盖掉）
    const legacySpace = '# 旧条目 2026-12-09 18:30 \n## 后面的条目 2026-12-08 10:00\n';
    fs.writeFileSync(idx1.path, legacySpace, 'utf8');
    const spaceKeep = await fsApi.ensureIndex(target, 'delivery', '新标题', '旧标题');
    ok(
      '首行是「# 旧条目 时间戳 + 空格」→ 不改写、字节不变',
      spaceKeep.retitled === false && fs.readFileSync(idx1.path, 'utf8') === legacySpace,
      spaceKeep
    );

    // prevTitle 与首行一致 → 确认这行就是旧标签名，改写成新标题
    fs.writeFileSync(idx1.path, '# 旧标签名\n## 老条目.step 2026-12-01 09:00\n', 'utf8');
    const prevHit = await fsApi.ensureIndex(target, 'delivery', '新标题', '旧标签名');
    ok('首行等于 prevTitle → 改写成新标题（retitled）', prevHit.retitled === true, prevHit);
    eq(
      'prevTitle 命中时只改首行',
      fs.readFileSync(idx1.path, 'utf8'),
      '# 新标题\n## 老条目.step 2026-12-01 09:00\n'
    );

    // 首行是用户手写的备注（不等于 prevTitle）→ 绝不动
    const handText = '# 手写备注\n## 老条目.step 2026-12-01 09:00\n';
    fs.writeFileSync(idx1.path, handText, 'utf8');
    const handKeep = await fsApi.ensureIndex(target, 'delivery', '新标题', '旧标签名');
    ok(
      '手写首行与 prevTitle 不符 → 不改写',
      handKeep.retitled === false && fs.readFileSync(idx1.path, 'utf8') === handText,
      handKeep
    );

    // 不传 prevTitle（老调用）→ 一律不改写，手写内容照样安全
    fs.writeFileSync(idx1.path, handText, 'utf8');
    const noPrev = await fsApi.ensureIndex(target, 'delivery', '新标题');
    ok('不传 prevTitle → 不改写', noPrev.retitled === false && fs.readFileSync(idx1.path, 'utf8') === handText, noPrev);

    eq('非法索引名被拒', (await fsApi.ensureIndex(target, '中文 名')).error, 'invalid-index');

    // 清成新格式再测追加
    fs.writeFileSync(idx1.path, '# 交付物\n', 'utf8');
    const a1 = await fsApi.appendEntry(target, 'delivery', '零件A.step', '2026-12-09 18:30');
    const a2 = await fsApi.appendEntry(target, 'delivery', '零件B.step', '2026-12-09 19:05');
    ok('追加成功', a1.ok === true && a2.ok === true, [a1, a2]);
    eq(
      '首行标题保留，条目写成二级 ##',
      fs.readFileSync(idx1.path, 'utf8'),
      '# 交付物\n## 零件A.step 2026-12-09 18:30\n## 零件B.step 2026-12-09 19:05\n'
    );

    // md 不存在：先按 title 建首行，再追加二级条目
    const fresh = await fsApi.appendEntry(target, 'fresh', '新文件.step', '2026-12-09 20:30', '新标签');
    ok('md 不存在 → 先建首行', fresh.ok === true, fresh);
    eq(
      '新文件首行是标签名、条目是二级',
      fs.readFileSync(path.join(target, 'fresh.md'), 'utf8'),
      '# 新标签\n## 新文件.step 2026-12-09 20:30\n'
    );

    // 旧文件没有首行标题：只追加二级条目，不补标题
    const noHead = path.join(target, 'nohead.md');
    fs.writeFileSync(noHead, '# 旧条目.step 2026-12-01 09:00\n', 'utf8');
    await fsApi.appendEntry(target, 'nohead', '新条目.step', '2026-12-09 21:00', '不该出现的标题');
    eq('没有首行标题的旧文件只追加二级条目', fs.readFileSync(noHead, 'utf8').split('\n').filter(Boolean), [
      '# 旧条目.step 2026-12-01 09:00',
      '## 新条目.step 2026-12-09 21:00',
    ]);

    const hist = await fsApi.readHistory(target, 'delivery');
    ok('readHistory ok', hist.ok === true, hist.error);
    eq('只读回 2 条记录（标签名标题不算条目）', hist.entries.length, 2);
    eq(
      '按文件顺序返回且字段正确',
      hist.entries.map((e) => [e.date, e.time, e.title]),
      [
        ['2026-12-09', '18:30', '零件A.step'],
        ['2026-12-09', '19:05', '零件B.step'],
      ]
    );
    ok('raw 为整行标题', hist.entries[0].raw === '## 零件A.step 2026-12-09 18:30', hist.entries[0]);
    ok('无日期格式的行被忽略', hist.entries.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date)));

    // 新旧混排：一级标题（标签名）与二级无日期标题都不算条目
    const mixed = path.join(target, 'mixed.md');
    fs.writeFileSync(
      mixed,
      '# 标签名\n# 旧条目 2026-12-01 09:00\n## 二级标题\n## 新条目 2026-12-09 18:30\n',
      'utf8'
    );
    const mixHist = await fsApi.readHistory(target, 'mixed');
    eq(
      '新旧混排只回带时间戳的条目',
      mixHist.entries.map((e) => [e.date, e.time, e.title]),
      [
        ['2026-12-01', '09:00', '旧条目'],
        ['2026-12-09', '18:30', '新条目'],
      ]
    );

    const noNl = path.join(target, 'noeol.md');
    fs.writeFileSync(noNl, '# 旧记录 2026-12-01 09:00', 'utf8');
    await fsApi.appendEntry(target, 'noeol', '新文件.step', '2026-12-09 20:00');
    eq(
      '末尾缺换行时先补一行再接',
      fs.readFileSync(noNl, 'utf8').split('\n').filter(Boolean),
      ['# 旧记录 2026-12-01 09:00', '## 新文件.step 2026-12-09 20:00']
    );
    eq('不存在的 md 读历史 → file-missing', (await fsApi.readHistory(target, 'nofile')).error, 'file-missing');

    // ---------- 移动文件 ----------
    section('4 批量移动文件');
    const srcDir = path.join(tmp, 'drop');
    const f1 = path.join(srcDir, 'a.txt');
    const f2 = path.join(srcDir, 'b.txt');
    writeFile(f1, 'A');
    writeFile(f2, 'B');
    const mv = await fsApi.moveFiles(target, [f1, f2], { overwrite: false });
    ok('移动返回 ok', mv.ok === true, mv.error);
    eq('2 个文件 moved', mv.moved.length, 2);
    eq('无跳过', mv.skipped.length, 0);
    ok('目标文件就位', fs.existsSync(path.join(target, 'a.txt')) && fs.existsSync(path.join(target, 'b.txt')));
    ok('源文件已消失', !fs.existsSync(f1) && !fs.existsSync(f2));

    // ---------- 同名冲突 ----------
    section('5 同名覆盖走回收站');
    const f3 = path.join(srcDir, 'a.txt');
    writeFile(f3, 'A2');
    const skip = await fsApi.moveFiles(target, [f3], { overwrite: false });
    eq('不覆盖时 skipped reason=exists', skip.skipped, [{ path: f3, reason: 'exists' }]);
    ok('不覆盖时源文件仍在', fs.existsSync(f3));
    eq('不覆盖时目标内容未变', fs.readFileSync(path.join(target, 'a.txt'), 'utf8'), 'A');

    trashed.length = 0;
    const ovw = await fsApi.moveFiles(target, [f3], { overwrite: true });
    eq('覆盖时 moved 1 个', ovw.moved.length, 1);
    eq('被覆盖的旧文件进了回收站（stub 收到）', trashed, [path.join(target, 'a.txt')]);
    eq('目标换成新内容', fs.readFileSync(path.join(target, 'a.txt'), 'utf8'), 'A2');
    ok('源文件已消失', !fs.existsSync(f3));

    // ---------- 回收站失败 ----------
    section('6 覆盖时回收站失败');
    const f4 = path.join(srcDir, 'b.txt');
    writeFile(f4, 'B2');
    trashShouldFail = true;
    const failTrash = await fsApi.moveFiles(target, [f4], { overwrite: true });
    eq('该文件 skipped reason=overwrite-failed', failTrash.skipped, [{ path: f4, reason: 'overwrite-failed' }]);
    trashShouldFail = false;
    ok('旧文件仍在原位', fs.readFileSync(path.join(target, 'b.txt'), 'utf8') === 'B');
    ok('新文件没被搬走（不留半截状态）', fs.existsSync(f4));

    // ---------- 目标目录不存在 ----------
    section('7 目标目录不存在');
    const f5 = path.join(srcDir, 'c.txt');
    const f6 = path.join(srcDir, 'd.txt');
    writeFile(f5, 'C');
    writeFile(f6, 'D');
    const ghost = await fsApi.moveFiles(path.join(tmp, 'ghost'), [f5, f6], { overwrite: true });
    eq('整批拒绝 dir-missing', { ok: ghost.ok, error: ghost.error }, { ok: false, error: 'dir-missing' });
    eq('没有文件被搬走', ghost.moved.length, 0);
    ok('源文件都还在', fs.existsSync(f5) && fs.existsSync(f6));

    const noSrc = await fsApi.moveFiles(target, [path.join(srcDir, 'nope.txt')], { overwrite: false });
    eq('源文件不存在 → missing-source', noSrc.skipped, [{ path: path.join(srcDir, 'nope.txt'), reason: 'missing-source' }]);
    const dirSource = await fsApi.moveFiles(target, [srcDir], { overwrite: false });
    eq('拖入目录 → not-a-file', dirSource.skipped, [{ path: srcDir, reason: 'not-a-file' }]);

    // ---------- 路径状态 ----------
    section('8 路径状态 pathInfo');
    const infoTxt = path.join(target, 'info.txt');
    writeFile(infoTxt, 'I');
    eq('目录 → exists 真 / isDirectory 真', fsApi.pathInfo(target), { exists: true, isDirectory: true });
    eq('同名文件 → exists 真 / isDirectory 假', fsApi.pathInfo(infoTxt), { exists: true, isDirectory: false });
    eq('不存在 → 两者皆假', fsApi.pathInfo(path.join(tmp, 'none')), { exists: false, isDirectory: false });
    eq('空路径 → 两者皆假', fsApi.pathInfo(''), { exists: false, isDirectory: false });

    // ---------- 按日期归档（环境件） ----------
    section('8b 按日期归档 dateFolder');
    const dateSrc = path.join(srcDir, 'env');
    fs.mkdirSync(dateSrc, { recursive: true });
    const e1 = path.join(dateSrc, 'e1.txt');
    const e2 = path.join(dateSrc, 'e2.txt');
    writeFile(e1, 'E1');
    writeFile(e2, 'E2');

    const dated = await fsApi.moveFiles(target, [e1], { overwrite: false, dateFolder: '20260908' });
    ok('日期归档返回 ok', dated.ok === true, dated.error);
    eq('targetDir 指向日期子目录', dated.targetDir, path.join(target, '20260908'));
    ok('文件落在日期子目录里', fs.existsSync(path.join(target, '20260908', 'e1.txt')));
    ok('标签根目录没有多出文件', !fs.existsSync(path.join(target, 'e1.txt')));

    // 同一天再来一批：复用已有目录，不重建
    const dated2 = await fsApi.moveFiles(target, [e2], { overwrite: false, dateFolder: '20260908' });
    ok('同一天复用已有目录', dated2.ok === true && fs.existsSync(path.join(target, '20260908', 'e2.txt')));

    // 不传 dateFolder 的老路径（零件 / 交付物）必须一字不差地维持原行为
    const plain = path.join(dateSrc, 'p1.txt');
    writeFile(plain, 'P1');
    const noDate = await fsApi.moveFiles(target, [plain], { overwrite: false });
    ok('不传 dateFolder 仍落在标签根目录', fs.existsSync(path.join(target, 'p1.txt')));
    eq('不传时不建任何子目录（targetDir 即根）', noDate.targetDir, target);

    // 日期名非法：整批拒绝，绝不退回根目录
    const bad = await fsApi.moveFiles(target, [path.join(dateSrc, 'p1.txt')], { dateFolder: '../x' });
    eq('非法日期名 → invalid-date-folder', { ok: bad.ok, error: bad.error }, { ok: false, error: 'invalid-date-folder' });

    // 同名文件占着日期目录的位置：不能把文件散落到根目录
    const blockedSrc = path.join(dateSrc, 'blk.txt');
    writeFile(blockedSrc, 'BLK');
    fs.writeFileSync(path.join(target, '20260909'), 'not a dir', 'utf8');
    const blocked = await fsApi.moveFiles(target, [blockedSrc], { dateFolder: '20260909' });
    eq('位置被同名文件占 → dir-conflict', { ok: blocked.ok, error: blocked.error }, { ok: false, error: 'dir-conflict' });
    ok('冲突时文件没有被挪走', fs.existsSync(blockedSrc));

    // ---------- trashIndex ----------
    section('9 trashIndex：只认目录 + 索引名');
    const idxGone = await fsApi.ensureIndex(target, 'gone');
    ok('准备 gone.md', idxGone.ok === true, idxGone.error);
    trashed.length = 0;
    eq('正常命中 → ok', await fsApi.trashIndex(target, 'gone'), { ok: true });
    eq('stub 收到 <index>.md', trashed, [path.join(target, 'gone.md')]);
    ok('回收后文件消失', !fs.existsSync(path.join(target, 'gone.md')));

    trashed.length = 0;
    for (const bad of ['../x', 'a/b', '..', 'C:\\']) {
      const r = await fsApi.trashIndex(target, bad);
      ok('越界索引 ' + JSON.stringify(bad) + ' 被拒', r && r.ok === false && r.error === 'invalid-index', r);
    }
    eq('越界时 stub 一次也没被调用', trashed.length, 0);

    trashed.length = 0;
    eq('目标不存在 → missing', await fsApi.trashIndex(target, 'nofile'), { ok: true, missing: true });
    eq('目标不存在时 stub 未调用', trashed.length, 0);

    fs.mkdirSync(path.join(target, 'isdir.md'), { recursive: true });
    eq('同名 md 是目录 → not-a-file', (await fsApi.trashIndex(target, 'isdir')).error, 'not-a-file');

    // ---------- 同名目标是目录（破坏性回归） ----------
    section('10 同名目标是目录');
    const clashSrc = path.join(srcDir, 'clash.txt');
    writeFile(clashSrc, 'NEW');
    const clashDir = path.join(target, 'clash.txt');
    fs.mkdirSync(clashDir, { recursive: true });
    writeFile(path.join(clashDir, 'inner.txt'), 'inner');
    trashed.length = 0;
    const clash = await fsApi.moveFiles(target, [clashSrc], { overwrite: true });
    eq('skipped reason=target-not-file', clash.skipped, [{ path: clashSrc, reason: 'target-not-file' }]);
    eq('回收站一次也没被调用', trashed.length, 0);
    ok('同名目录仍在原处且仍是目录', fs.existsSync(clashDir) && fs.statSync(clashDir).isDirectory());
    ok('目录内容没丢', fs.readFileSync(path.join(clashDir, 'inner.txt'), 'utf8') === 'inner');
    ok('源文件没被搬走', fs.existsSync(clashSrc));

    // ---------- 大小写不同的同一路径 ----------
    section('11 已在目标目录（盘符/大小写不同）');
    const caseFile = path.join(target, 'case.txt');
    writeFile(caseFile, 'C');
    if (process.platform === 'win32') {
      // 只有 win32 路径大小写不敏感，才能构造出「同一路径不同写法」
      const flip = (s) => s.replace(/[A-Za-z]/g, (ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()));
      const res = await fsApi.moveFiles(flip(target), [caseFile], { overwrite: false });
      eq('不产生同名冲突', res.skipped, []);
      eq('按「已在原处」记入 moved', res.moved, [caseFile]);
      ok('文件仍在原处', fs.existsSync(caseFile));
    } else {
      // 非 win32 平台大小写不同即为不同路径，构造不出等价路径，跳过
      console.log('  跳过（当前平台路径大小写敏感，构造不出等价路径）');
    }

    // ---------- 数据迁移 ----------
    section('12 老数据升级 v4：清空旧项目、保留设置、补标准树种子');
    const legacy = {
      version: 3,
      activeProjectId: 'p1',
      savedAt: 1,
      settings: {
        appName: '老工作台',
        mindmap: { currentColor: '#123456', normalColor: '#eef2f7' },
        project: { dockOrder: ['settings', 'remove-section'], hiddenSections: ['env'], sectionOrder: ['env'] },
      },
      layout: { home: { panels: { mindmap: { span: 12, height: 600 }, overdue: { span: 12, height: 240 } } } },
      projects: [
        {
          id: 'p1',
          name: '我的项目',
          createdAt: 1,
          fields: [],
          links: [],
          stages: [
            { id: 's1', name: '阶段', status: 'pending', deadline: '', isCurrent: true, values: {}, x: 48, y: 48, w: 280, h: 200 },
          ],
        },
      ],
    };
    const m1 = store.migrate(legacy);
    eq('旧版本项目被清空，activeProjectId 置空', [m1.data.projects, m1.data.activeProjectId], [[], '']);
    eq('版本升到 v4', m1.data.version, store.DATA_VERSION);
    eq('保留用户设置（appName / mindmap / dockOrder）', [
      m1.data.settings.appName,
      m1.data.settings.mindmap.currentColor,
      m1.data.settings.project,
    ], ['老工作台', '#123456', { dockOrder: ['settings', 'remove-section'] }]);
    eq('补默认预设与标准目录树种子', [
      m1.data.settings.newProjectPreset,
      m1.data.settings.standardTrees.trees[0].name,
      m1.data.settings.standardTrees.trees[0].dirs.length,
    ], [{ sections: [] }, 'Default', 45]);
    eq('迁移置 changed', m1.changed, true);
    eq('迁移后仍通过结构校验', store.validateShape(m1.data), null);
    const m2 = store.migrate(m1.data);
    eq('二次迁移不再产生变更', m2.changed, false);
    ok('moveFile 已从 store 导出', typeof store.moveFile === 'function');
    ok('旧迁移专用 ensureGeometry 已移除', store.ensureGeometry === undefined);

    // ---------- dirsHaveFiles：目录文件状态批量探测 ----------
    section('13 dirsHaveFiles：files / empty / missing / error 与安全边界');
    const probeRoot = path.join(tmp, 'probe-root');
    writeFile(path.join(probeRoot, 'with-files', 'nested', 'deep', 'data.txt'), 'x');
    fs.mkdirSync(path.join(probeRoot, 'empty-dir', 'sub'), { recursive: true });
    writeFile(path.join(probeRoot, 'hidden-only', '.secret'), 'x');
    writeFile(path.join(probeRoot, 'hidden-only', '.git', 'config'), 'x');
    writeFile(path.join(probeRoot, 'ignored-only', 'Thumbs.db'), 'x');
    writeFile(path.join(probeRoot, 'ignored-only', 'DESKTOP.INI'), 'x');
    writeFile(path.join(probeRoot, 'ignored-only', '.dot'), 'x');
    writeFile(path.join(probeRoot, 'mixed', 'Thumbs.db'), 'x');
    writeFile(path.join(probeRoot, 'mixed', 'real.txt'), 'x');
    writeFile(path.join(probeRoot, 'not-a-dir.txt'), 'x');
    writeFile(path.join(probeRoot, 'index-only', 'tag-a.md'), '# 标签');
    writeFile(path.join(probeRoot, 'index-only', 'nested', 'tag-b.md'), '# 标签');
    writeFile(path.join(tmp, 'outside', 'leak.txt'), 'x');

    const probeList = [
      'with-files',
      'empty-dir',
      'hidden-only',
      'ignored-only',
      'mixed',
      'not-a-dir.txt',
      'no-such-dir',
      '../outside',
      path.join(tmp, 'outside'),
      'C:\\Windows',
      'with-files/../empty-dir',
      '',
      123,
      'not-a-dir.txt/sub',
      '\\\\server\\share',
    ];
    const probeRes = await fsApi.dirsHaveFiles(probeRoot, probeList);
    eq(
      '按输入顺序返回状态枚举（含非法路径 / 越界 / 非目录 / .. 段 / UNC）',
      probeRes,
      ['files', 'empty', 'empty', 'empty', 'files', 'missing', 'missing', 'error', 'error', 'error', 'error', 'error', 'error', 'missing', 'error']
    );
    eq('只返回状态字符串数组，不泄漏文件名', probeRes.every((s) => typeof s === 'string' && /^(files|empty|missing|error)$/.test(s)), true);
    const topProbe = await projectFs.dirsHaveFiles(probeRoot, ['with-files', 'empty-dir']);
    eq('模块顶层 dirsHaveFiles 同样可用', topProbe, ['files', 'empty']);
    eq(
      'ignoreFiles：可忽略程序自动生成的标签索引 md（含嵌套）',
      await fsApi.dirsHaveFiles(probeRoot, ['index-only', 'index-only/nested'], {
        ignoreFiles: ['index-only/tag-a.md', 'index-only/nested/tag-b.md'],
      }),
      ['empty', 'empty']
    );
    eq(
      'ignoreFiles：仅忽略列出的文件，其它文件仍算 files',
      await fsApi.dirsHaveFiles(probeRoot, ['index-only'], { ignoreFiles: ['index-only/tag-a.md'] }),
      ['files']
    );
    eq(
      'ignoreFiles：非法 / 越界路径直接忽略，不影响目录判定',
      await fsApi.dirsHaveFiles(probeRoot, ['with-files'], { ignoreFiles: ['../outside/leak.txt', 'C:/x.md', ''] }),
      ['files']
    );
    eq('非数组 / 空数组输入', [await fsApi.dirsHaveFiles(probeRoot, null), await fsApi.dirsHaveFiles(probeRoot, [])], [[], []]);
    const tooMany = new Array(201).fill('with-files');
    eq('超过 200 项上限整批返回 error', (await fsApi.dirsHaveFiles(probeRoot, tooMany)).every((s) => s === 'error'), true);
    const exactly200 = await fsApi.dirsHaveFiles(probeRoot, new Array(200).fill('empty-dir'));
    ok('恰好 200 项仍正常探测', exactly200.length === 200 && exactly200.every((s) => s === 'empty'));
    eq('非法根路径整批 error', await fsApi.dirsHaveFiles('', ['with-files']), ['error']);
    // 前缀绕过：兄弟目录名以 root 名为前缀，path.relative 必须以 .. 拒绝
    const sibling = path.join(tmp, 'probe-root2');
    writeFile(path.join(sibling, 'inside.txt'), 'x');
    eq('前缀相似兄弟目录越界被拒绝', await fsApi.dirsHaveFiles(probeRoot, ['../probe-root2']), ['error']);
    // 符号链接 / junction：不跟随且路径解析阶段逐段 lstat 拒绝（首段 / 中间段 / 根路径本身）
    writeFile(path.join(tmp, 'outside', 'sub', 'deep.txt'), 'x');
    const tryDirLink = (target, link) => {
      try {
        fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
        return true;
      } catch (e) {
        linkErr = e;
        return false;
      }
    };
    let linkErr = null;
    const linkOut = path.join(probeRoot, 'link-out');
    const linkIn = path.join(probeRoot, 'link-in');
    fs.mkdirSync(path.join(probeRoot, 'mid'), { recursive: true });
    const linkMid = path.join(probeRoot, 'mid', 'link-to-out');
    const linkAliasRoot = path.join(tmp, 'probe-alias');
    const linkInsideEmpty = path.join(probeRoot, 'empty-dir', 'linked');
    const outsideTarget = path.join(tmp, 'outside');
    const linkOk = [
      tryDirLink(outsideTarget, linkOut),
      tryDirLink(path.join(probeRoot, 'with-files'), linkIn),
      tryDirLink(outsideTarget, linkMid),
      tryDirLink(probeRoot, linkAliasRoot),
      tryDirLink(path.join(probeRoot, 'with-files'), linkInsideEmpty),
    ];
    ok('测试环境可创建真实目录链接（Windows junction / 非 Windows dir symlink）', linkOk.every(Boolean), linkErr && linkErr.message);
    eq('rel 首段 / 中间段为链接（junction）→ error，不跟随到根外或根内', await fsApi.dirsHaveFiles(probeRoot, ['link-out', 'link-in', 'mid/link-to-out', 'link-out/sub']), ['error', 'error', 'error', 'error']);
    eq('根路径本身为链接时先 realpath 后正常探测（其下链接仍拒绝）', await fsApi.dirsHaveFiles(linkAliasRoot, ['with-files', 'link-out']), ['files', 'error']);
    eq('不跟随目录内的符号链接 / junction 项（链接指向有文件目录仍为 empty）', await fsApi.dirsHaveFiles(probeRoot, ['empty-dir']), ['empty']);
    eq('不存在的根目录整批 missing', await fsApi.dirsHaveFiles(path.join(tmp, 'ghost-root'), ['a', 'b']), ['missing', 'missing']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('');
    if (fail === 0) {
      console.log('全部通过：' + pass + ' 项');
      process.exit(0);
    }
    console.log('失败 ' + fail + ' 项 / 通过 ' + pass + ' 项');
    process.exit(1);
  })
  .catch((e) => {
    console.error('用例异常终止: ' + (e && e.stack ? e.stack : e));
    process.exit(1);
  });
