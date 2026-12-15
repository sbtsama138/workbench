'use strict';

/**
 * 标准目录树 · 本地目录扫描用例（纯 Node，只在 os.tmpdir() 造临时目录）
 * ---------------------------------------------------------------
 * 运行：node scripts/tree-scan-check.js
 * 覆盖：子目录相对正斜杠清单、中文/空格/括号保留、跳过隐藏/依赖/回收站/系统项与 ~$*、
 *       不跟随符号链接/junction、目录数/深度/条目数/路径长度/时间预算截断、
 *       非法路径/非目录/空目录/无权限稳定错误码、pickAndScan 替身对话框。
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TS = require(path.join(ROOT, 'lib', 'tree-scan.js'));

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

function mk(root, rel) {
  fs.mkdirSync(path.join(root, ...rel.split('/')), { recursive: true });
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-tree-scan-'));
  try {
    section('1 基本扫描与跳过规则');
    const root = path.join(tmp, '扫描 项目(测试)');
    const skipDirs = ['.hidden', '.git', '.svn', '.hg', 'node_modules', '.work', '$RECYCLE.BIN', 'System Volume Information'];
    skipDirs.forEach((d) => mk(root, d));
    mk(root, '.hidden/inner');
    mk(root, '.git/objects');
    mk(root, '2_WIP/01_2D');
    mk(root, '2_WIP/中文 空 格');
    mk(root, '4_DOCS/括号（测试）');
    ['Thumbs.db', 'desktop.ini', '~$临时.docx', '2_WIP/普通文件.txt'].forEach((f) => {
      fs.writeFileSync(path.join(root, ...f.split('/')), 'x', 'utf8');
    });

    const r1 = await TS.scanTree(root);
    ok('基本扫描 ok', r1.ok === true, r1);
    eq('建议树名取根文件夹名（不在此处校验名字）', r1.name, path.basename(root));
    const got = r1.dirs.slice().sort();
    eq('只收有效子目录，中文/空格/括号原样保留', got, ['2_WIP', '2_WIP/01_2D', '2_WIP/中文 空 格', '4_DOCS', '4_DOCS/括号（测试）']);
    ok('全部是相对正斜杠路径', r1.dirs.every((d) => d.indexOf('\\') === -1 && d.charAt(0) !== '/'));
    ok('父目录排在子目录之前', r1.dirs.indexOf('2_WIP') < r1.dirs.indexOf('2_WIP/01_2D') && r1.dirs.indexOf('4_DOCS') < r1.dirs.indexOf('4_DOCS/括号（测试）'));
    eq('stats：目录数 / 深度', [r1.stats.dirCount, r1.stats.depth], [5, 2]);
    ok('stats.truncated 为 false', r1.stats.truncated === false);
    ok('skipped 记录了被忽略的隐藏/依赖/系统目录与垃圾文件', r1.skipped.some((s) => s.path === '.git' && s.reason === 'ignored') && r1.skipped.some((s) => s.path === 'node_modules' && s.reason === 'ignored') && r1.skipped.some((s) => s.path === 'Thumbs.db' && s.reason === 'ignored') && r1.skipped.some((s) => s.path === '~$临时.docx' && s.reason === 'ignored'), r1.skipped);
    ok('skippedCount 与实际记录一致（≥ 被跳过项）', r1.stats.skippedCount === r1.skipped.length && r1.stats.skippedCount >= skipDirs.length + 3, r1.stats.skippedCount);
    ok('普通文件不进入 dirs 也不计入 skipped', r1.skipped.every((s) => s.path !== '2_WIP/普通文件.txt'));

    section('2 不跟随符号链接 / junction');
    const linkRoot = path.join(tmp, 'link-root');
    mk(linkRoot, 'normal');
    const outside = path.join(tmp, 'outside-target');
    mk(outside, 'secret/inner');
    let linked = false;
    try {
      fs.symlinkSync(outside, path.join(linkRoot, 'jump'), process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch (_) {
      linked = false;
    }
    if (linked) {
      const rl = await TS.scanTree(linkRoot);
      ok('junction 不进入 dirs', rl.ok === true && rl.dirs.join(',') === 'normal', rl.ok ? rl.dirs : rl);
      ok('junction 记为 symlink 跳过', rl.skipped.some((s) => s.path === 'jump' && s.reason === 'symlink'), rl.skipped);
      ok('被指目录的内容不被扫描', rl.dirs.every((d) => d.indexOf('secret') === -1));
    } else {
      console.log('  跳过（当前环境无法创建符号链接/junction）');
    }

    section('3 上限截断');
    eq('导出常量 MAX_DIRS/MAX_DEPTH/MAX_ENTRIES/MAX_PATH_LEN/TIME_BUDGET_MS', [TS.MAX_DIRS, TS.MAX_DEPTH, TS.MAX_ENTRIES, TS.MAX_PATH_LEN, TS.TIME_BUDGET_MS], [1000, 12, 5000, 512, 8000]);

    const manyRoot = path.join(tmp, 'many');
    for (let i = 1; i <= 6; i++) mk(manyRoot, 'd' + i);
    const rMaxDirs = await TS.scanTree(manyRoot, { maxDirs: 3 });
    ok('maxDirs 截断到 3 并标记 truncated', rMaxDirs.ok === true && rMaxDirs.dirs.length === 3 && rMaxDirs.stats.truncated === true, rMaxDirs);

    const entriesRoot = path.join(tmp, 'entries');
    for (let i = 1; i <= 5; i++) mk(entriesRoot, 'e' + i);
    const rEntries = await TS.scanTree(entriesRoot, { maxEntries: 3 });
    ok('maxEntries 触顶即停并标记 truncated', rEntries.ok === true && rEntries.dirs.length === 3 && rEntries.stats.truncated === true, rEntries);

    const deepRoot = path.join(tmp, 'deep');
    mk(deepRoot, 'd1/d2/d3/d4');
    const rDepth = await TS.scanTree(deepRoot, { maxDepth: 2 });
    ok('maxDepth 超出的层不再收录并标记 truncated', rDepth.ok === true && rDepth.dirs.join(',') === 'd1,d1/d2' && rDepth.stats.truncated === true, rDepth);
    ok('超深度目录记为 depth 跳过', rDepth.skipped.some((s) => s.path === 'd1/d2/d3' && s.reason === 'depth'), rDepth.skipped);

    const pathRoot = path.join(tmp, 'pathlen');
    mk(pathRoot, 'short');
    mk(pathRoot, 'longname');
    const rPath = await TS.scanTree(pathRoot, { maxPathLen: 5 });
    ok('maxPathLen 超长路径跳过并标记 truncated', rPath.ok === true && rPath.dirs.join(',') === 'short' && rPath.stats.truncated === true, rPath);
    ok('超长路径记为 too-long 跳过', rPath.skipped.some((s) => s.path === 'longname' && s.reason === 'too-long'), rPath.skipped);

    const chain = Array.from({ length: 13 }, (_, i) => 'c' + i).join('/');
    mk(deepRoot, chain);
    const rChain = await TS.scanTree(deepRoot);
    const chainDirs = rChain.dirs.filter((d) => d.indexOf('c0') === 0);
    ok('默认深度 12：13 层链路只收 12 层并标记 truncated', rChain.ok === true && chainDirs.length === 12 && rChain.stats.truncated === true, chainDirs.length);

    const timeRoot = path.join(tmp, 'timebudget');
    mk(timeRoot, 't1');
    mk(timeRoot, 't2');
    mk(timeRoot, 't3');
    let calls = 0;
    const fakeNow = () => {
      calls++;
      return calls <= 4 ? 0 : 9000;
    };
    const rTime = await TS.scanTree(timeRoot, { timeBudgetMs: 8000, now: fakeNow });
    ok('时间预算耗尽即停并标记 truncated', rTime.ok === true && rTime.stats.truncated === true && rTime.dirs.length > 0 && rTime.dirs.length < 3, rTime);

    section('4 错误码与权限容错');
    eq('非字符串 / 空 / 相对路径 → invalid-path', [
      (await TS.scanTree(null)).error,
      (await TS.scanTree('')).error,
      (await TS.scanTree('relative/dir')).error,
    ], ['invalid-path', 'invalid-path', 'invalid-path']);
    eq('不存在的目录 → not-a-directory', (await TS.scanTree(path.join(tmp, 'no-such-dir'))).error, 'not-a-directory');
    const aFile = path.join(tmp, 'plain.txt');
    fs.writeFileSync(aFile, 'x', 'utf8');
    eq('文件路径 → not-a-directory', (await TS.scanTree(aFile)).error, 'not-a-directory');
    const emptyRoot = path.join(tmp, 'empty-root');
    mk(emptyRoot, '.hidden');
    eq('没有任何有效子目录 → empty-tree', (await TS.scanTree(emptyRoot)).error, 'empty-tree');

    const eacces = () => {
      const e = new Error('EACCES: permission denied');
      e.code = 'EACCES';
      return e;
    };
    const rootDenied = {
      lstat: async () => {
        throw eacces();
      },
      readdir: fsp.readdir,
    };
    eq('根目录 lstat 无权限 → no-permission', (await TS.scanTree(root, { fs: rootDenied })).error, 'no-permission');
    const readDenied = {
      lstat: fsp.lstat,
      readdir: async () => {
        throw eacces();
      },
    };
    eq('根目录 readdir 无权限 → no-permission', (await TS.scanTree(root, { fs: readDenied })).error, 'no-permission');

    const permRoot = path.join(tmp, 'perm-root');
    mk(permRoot, 'ok1/sub');
    mk(permRoot, 'denied');
    mk(permRoot, 'child-err');
    const partialFs = {
      lstat: async (p) => {
        if (path.basename(p) === 'child-err') {
          const e = new Error('EPERM');
          e.code = 'EPERM';
          throw e;
        }
        return fsp.lstat(p);
      },
      readdir: async (p, o) => {
        if (path.basename(p) === 'denied') throw eacces();
        return fsp.readdir(p, o);
      },
    };
    const rPerm = await TS.scanTree(permRoot, { fs: partialFs });
    ok('子目录无权限/读取失败跳过而不中断其余扫描', rPerm.ok === true && rPerm.dirs.join(',') === 'ok1,ok1/sub', rPerm);
    ok('权限跳过的目录记入 skipped 且计入 skippedCount', rPerm.skipped.some((s) => s.path === 'denied' && s.reason === 'no-permission') && rPerm.skipped.some((s) => s.path === 'child-err' && s.reason === 'no-permission') && rPerm.stats.skippedCount >= 2, rPerm.skipped);

    section('5 pickAndScan 替身对话框（不弹原生窗口）');
    const canceled = await TS.pickAndScan({ showOpenDialog: async () => ({ canceled: true, filePaths: [] }) }, null);
    eq('点取消 → canceled:true / error canceled', [canceled.ok, canceled.canceled, canceled.error], [false, true, 'canceled']);
    const picked = await TS.pickAndScan(
      {
        showOpenDialog: async (_win, opts) => {
          ok('对话框参数是选目录', Array.isArray(opts.properties) && opts.properties.indexOf('openDirectory') !== -1, opts);
          return { canceled: false, filePaths: [root] };
        },
      },
      { id: 1 }
    );
    ok('选中目录后直接返回扫描结果', picked.ok === true && picked.name === path.basename(root) && picked.dirs.length === 5, picked);
    const broken = await TS.pickAndScan({
      showOpenDialog: async () => {
        throw new Error('boom');
      },
    });
    eq('对话框异常 → dialog-failed', [broken.ok, broken.error], [false, 'dialog-failed']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('');
    if (fail) {
      console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
      process.exit(1);
    }
    console.log('全部通过：' + pass + ' 项');
  })
  .catch((e) => {
    console.log('FAIL 用例执行异常 → ' + (e && e.stack ? e.stack : e));
    process.exit(1);
  });
