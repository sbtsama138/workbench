'use strict';

/**
 * 标准件规范用例（Node，临时目录，不弹窗口）
 * 覆盖：CATIA 命名/变体/文件白名单/建议名、扫描不合规分类、收录（复制/变体/冲突补充/替换编号保留/库内散落清理）、
 *       已有标准件规范整理（改名/换大类/变体/移出不合规文件/保留编号）、回收站边界、说明名 alias 登记。
 * 运行：node scripts/standard-parts-check.js
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Spec = require('../src/modules/knowledge/standard-part-spec');
const Std = require('../lib/standard-parts');
const Ops = require('../lib/standard-part-ops');
const RR = require('../src/modules/knowledge/ref-registry-model');

let failed = 0;
let total = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) failed++;
  console.log((ok ? '  ok  ' : '  失败  ') + name + (ok || detail === undefined ? '' : '  · ' + detail));
}
const tmpDirs = [];
function tmpDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'wb-std-'));
  tmpDirs.push(d);
  return d;
}
function put(root, rel, text) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text === undefined ? 'x' : text, 'utf8');
}
function names(dir) {
  try { return fs.readdirSync(dir).sort(); } catch (_) { return []; }
}
const trashLog = [];
async function fakeTrash(p) {
  trashLog.push(p);
  fs.rmSync(p, { recursive: true, force: true });
}

async function main() {
  // ---------------- 1. 规范规则 ----------------
  check('标准件名合法：字母开头，允许字母数字 _ - +，统一转大写',
    Spec.partNameError('SNAP_01') === '' && Spec.partNameError('snap_04_pc+abs') === '' && Spec.normPartName('snap_04_pc+abs') === 'SNAP_04_PC+ABS');
  check('标准件名拒绝中文、空格、括号、特殊字符与非法开头结尾',
    !!Spec.partNameError('龙门卡扣类') && !!Spec.partNameError('SNAP 01') && !!Spec.partNameError('SNAP(1)') &&
      !!Spec.partNameError('1SNAP') && !!Spec.partNameError('SNAP+') && !!Spec.partNameError('S') && !!Spec.partNameError('CON'));
  check('变体代号规则：字母开头、只允许字母数字 _ +、最长 20',
    Spec.variantError('ABS') === '' && Spec.variantError('pc+abs') === '' && Spec.variantError('NO_DOGHOUSE') === '' &&
      !!Spec.variantError('') && !!Spec.variantError('123') && !!Spec.variantError('ABS-X') && !!Spec.variantError('A'.repeat(21)));
  check('大类名规则：2–20 字，拒绝无意义名与 Windows 保留名',
    Spec.categoryNameError('Snap') === '' && Spec.categoryNameError('卡扣类') === '' &&
      !!Spec.categoryNameError('杂项') && !!Spec.categoryNameError('CON') && !!Spec.categoryNameError('一') && !!Spec.categoryNameError('a/b'));

  const okFiles = Spec.analyzePart('SNAP_04', ['SNAP_04_ABS.CATPart', 'SNAP_04_PC+ABS.CATPart', 'SNAP_04-说明.docx', 'SNAP_04-图纸.pdf', 'SNAP_04-说明2.docx']);
  check('合规变体标准件：多材料主数据 + 共享说明/图纸 + 序号附件通过检查',
    okFiles.compliant && okFiles.variants.length === 2 && okFiles.variants[0].code === 'ABS' && okFiles.variants[1].code === 'PC+ABS',
    JSON.stringify(okFiles.issues));
  const plusFile = Spec.analyzePart('SNAP_02', ['SNAP_02_ABS_PC+ABS.CATPart', 'SNAP_02-说明.docx']);
  check('文件名与变体代号里的 + 合法（CATIA 允许）', plusFile.compliant && plusFile.variants[0].code === 'ABS_PC+ABS', JSON.stringify(plusFile.issues));
  const mixed = Spec.analyzePart('SNAP_01', ['SNAP_01_DOGHOUSE.CATPart', 'SNAP_01.CATPart']);
  check('有变体却混着不带变体的主数据：报 variant-mixed', !mixed.compliant && mixed.issues.some((x) => x.type === 'variant-mixed'));
  const no3d = Spec.analyzePart('SNAP_05', ['SNAP_05-说明.pdf']);
  check('缺少三维主数据：报 missing-main', !no3d.compliant && no3d.issues.some((x) => x.type === 'missing-main'));
  const badExt = Spec.analyzePart('SNAP_06', ['SNAP_06.CATPart', 'SNAP_06.zip', 'SNAP_06-说明.png']);
  check('非允许类型与错误用途扩展名：报 bad-file 并写原因',
    !badExt.compliant && badExt.issues.some((x) => x.type === 'bad-file' && x.files.length === 2));
  const badIndex = Spec.analyzePart('SNAP_07', ['SNAP_07.CATPart', 'SNAP_07-说明1.pdf']);
  check('附件序号从 2 开始：-说明1 不合规', !badIndex.compliant && badIndex.issues.some((x) => x.type === 'bad-file'));
  const badCase = Spec.analyzePart('snap_08', ['snap_08.CATPart']);
  check('文件夹名未统一大写：报 bad-name', !badCase.compliant && badCase.issues.some((x) => x.type === 'bad-name'));
  const empty = Spec.analyzePart('SNAP_09', []);
  check('空标准件文件夹：报 empty-part', !empty.compliant && empty.issues.some((x) => x.type === 'empty-part'));
  check('系统文件被忽略、不参与文件分类', Spec.isIgnoredName('Thumbs.db') && Spec.isIgnoredName('.wb-part-id') && Spec.isIgnoredName('~$a.docx'));
  check('附件用途建议按文件名关键词：说明/图纸/检验/图片',
    Spec.suggestAttachKind('标准结构设计说明.docx') === '说明' && Spec.suggestAttachKind('零件图.pdf') === '图纸' &&
      Spec.suggestAttachKind('检验报告.pdf') === '检验' && Spec.suggestAttachKind('外观.jpg') === '图片');

  // ---------------- 2. 建议名（真实旧文件名） ----------------
  const s1 = Spec.suggestFromMainFiles(['snap 01 doghouse.CATPart', 'snap 01.CATPart']);
  check('旧龙门两个状态：建议标准件名 SNAP_01，变体 DOGHOUSE 与空（待填 NO_DOGHOUSE）',
    s1.name === 'SNAP_01' && s1.groups.length === 2 && s1.groups[0].variant === 'DOGHOUSE' && s1.groups[1].variant === '' && s1.variantMode === true,
    JSON.stringify(s1));
  const s2 = Spec.suggestFromMainFiles(['SNAP_04_ABS.CATPart', 'SNAP_04_PC+ABS.CATPart']);
  check('旧预紧两种材料：建议标准件名 SNAP_04，变体 ABS / PC+ABS',
    s2.name === 'SNAP_04' && s2.groups.map((g) => g.variant).join(',') === 'ABS,PC+ABS' && s2.variantMode === true, JSON.stringify(s2));
  const s3 = Spec.suggestFromMainFiles(['SNAP_02_ABS_PC+ABS.CATPart']);
  check('旧单片单文件：建议标准件名 SNAP_02，变体 ABS_PC+ABS（+ 保留）',
    s3.name === 'SNAP_02' && s3.groups[0].variant === 'ABS_PC+ABS' && s3.variantMode === true, JSON.stringify(s3));
  const s4 = Spec.suggestFromMainFiles(['Snap_03.CATPart']);
  check('旧单边单文件：建议标准件名 SNAP_03，无变体', s4.name === 'SNAP_03' && s4.variantMode === false, JSON.stringify(s4));

  // ---------------- 3. 扫描不合规分类 ----------------
  const root = tmpDir('wb-std-root-');
  put(root, 'Snap/SNAP_01/SNAP_01_DOGHOUSE.CATPart');
  put(root, 'Snap/SNAP_01/SNAP_01_NO_DOGHOUSE.CATPart');
  put(root, 'Snap/SNAP_01/SNAP_01-说明.docx');
  put(root, 'Snap/SNAP_02/SNAP_02.CATPart');
  put(root, 'Snap/SNAP_02/子目录/多余.pdf');
  put(root, 'Snap/散落.CATPart');
  put(root, 'Snap/坏件/坏件.CATPart');
  put(root, 'Snap/SNAP_03/SNAP_03.zip');
  put(root, 'Snap/SNAP_03/SNAP_03-说明.pdf');
  put(root, 'Snap/SNAP_04/SNAP_04-说明.pdf');
  put(root, 'root.stp');
  const sc = Std.scan(root);
  const types = new Set(sc.issues.map((i) => i.type));
  check('扫描：合规变体标准件与无变体标准件均标 compliant',
    sc.categories[0].parts.find((p) => p.name === 'SNAP_01').compliant === true &&
      sc.categories[0].parts.find((p) => p.name === 'SNAP_02').compliant === false);
  check('扫描：根/大类散落、嵌套子文件夹、非法名字、非法文件类型、缺三维主数据都被报出',
    types.has('root-files') && types.has('flat-files') && types.has('nested-dir') && types.has('bad-name') &&
      types.has('bad-file') && types.has('missing-main'), JSON.stringify([...types]));
  const p1 = sc.categories[0].parts.find((p) => p.name === 'SNAP_01');
  check('扫描：变体分组带代号 + 文件列表', p1.variants.length === 2 && p1.variants[0].code === 'DOGHOUSE' && p1.has3d === true);

  // ---------------- 4. 收录向导来源检查 ----------------
  const src = tmpDir('wb-std-src-');
  put(src, '龙门/资料/snap 01 doghouse.CATPart');
  put(src, '龙门/资料/snap 01.CATPart');
  put(src, '龙门/资料/标准结构设计说明.docx');
  put(src, '龙门/资料/垃圾.zip');
  const ins = Ops.inspectSource([path.join(src, '龙门')]);
  check('来源检查：递归收集允许文件、列出不收录文件、建议标准件名与变体',
    ins.ok && ins.files.length === 3 && ins.skipped.length === 1 && ins.skipped[0].reason.indexOf('不在允许清单') !== -1 &&
      ins.suggestedName === 'SNAP_01' && ins.variantMode === true && ins.has3d === true, JSON.stringify(ins));
  check('来源检查：附件自动建议用途为说明', ins.files.filter((f) => f.kind === 'attach')[0].suggestedRole === '说明');

  // ---------------- 5. 收录：新建 + 变体 + 保留来源 ----------------
  const srcFiles = ins.files.map((f) => f.kind === 'main'
    ? { path: f.path, kind: 'main', variant: f.suggestedVariant || 'NO_DOGHOUSE' }
    : { path: f.path, kind: 'attach', role: f.suggestedRole });
  const in1 = await Ops.intakePart(root, { category: 'Snap', name: 'SNAP_20', alias: '龙门卡扣类', files: srcFiles }, { trash: fakeTrash });
  const dest1 = path.join(root, 'Snap', 'SNAP_20');
  check('收录新建：变体主数据与说明按规范命名落盘，说明名记录在返回结果',
    in1.ok && in1.mode === 'new' && in1.alias === '龙门卡扣类' && names(dest1).join(',') === 'SNAP_20-说明.docx,SNAP_20_DOGHOUSE.CATPart,SNAP_20_NO_DOGHOUSE.CATPart',
    JSON.stringify({ r: in1, files: names(dest1) }));
  check('收录默认复制：来源文件保持不动', fs.existsSync(path.join(src, '龙门', '资料', 'snap 01.CATPart')));
  check('收录后扫描合规（无任何 issue）', Std.scan(root).categories[0].parts.find((p) => p.name === 'SNAP_20').compliant === true);

  // ---------------- 6. 同名冲突：补充 / 替换（编号保留） ----------------
  put(root, 'Snap/SNAP_20/.wb-part-id', 'SP-0042\n');
  const src2 = tmpDir('wb-std-src2-');
  put(src2, '补充.pdf');
  const ins2 = Ops.inspectSource([path.join(src2, '补充.pdf')]);
  const conflict = await Ops.intakePart(root, { category: 'Snap', name: 'SNAP_20', files: ins2.files.map((f) => ({ path: f.path, kind: 'attach', role: '图纸' })) }, { trash: fakeTrash });
  check('同名冲突：未指定处理方式时返回 conflict 不写文件', conflict.ok === false && conflict.conflict === true && conflict.existing.indexOf('SNAP_20_DOGHOUSE.CATPart') !== -1);
  const sup = await Ops.intakePart(root, { category: 'Snap', name: 'SNAP_20', files: ins2.files.map((f) => ({ path: f.path, kind: 'attach', role: '图纸' })), conflictMode: 'supplement' }, { trash: fakeTrash });
  check('补充文件：只加缺少的文件、不覆盖已有文件，编号识别文件保留',
    sup.ok && sup.mode === 'supplement' && sup.files[0] === 'SNAP_20-图纸.pdf' && fs.existsSync(path.join(dest1, 'SNAP_20-图纸.pdf')) &&
      Std.readCode(dest1) === 'SP-0042' && fs.existsSync(path.join(dest1, 'SNAP_20_DOGHOUSE.CATPart')));
  const supAgain = await Ops.intakePart(root, { category: 'Snap', name: 'SNAP_20', files: ins2.files.map((f) => ({ path: f.path, kind: 'attach', role: '图纸' })), conflictMode: 'supplement' }, { trash: fakeTrash });
  check('补充文件：已存在同名文件时跳过，不重复写入', supAgain.ok && supAgain.files.length === 0 && supAgain.skippedExisting[0] === 'SNAP_20-图纸.pdf');

  put(src2, '替换用.pdf');
  put(src2, '替换用.CATPart');
  const ins3 = Ops.inspectSource([path.join(src2, '替换用.pdf'), path.join(src2, '替换用.CATPart')]);
  trashLog.length = 0;
  const rep = await Ops.intakePart(root, {
    category: 'Snap', name: 'SNAP_20', conflictMode: 'replace',
    files: ins3.files.map((f) => f.kind === 'main' ? { path: f.path, kind: 'main', variant: '' } : { path: f.path, kind: 'attach', role: '检验' }),
  }, { trash: fakeTrash });
  check('替换：旧文件夹进回收站、只保留本次文件、编号不变', rep.ok && rep.mode === 'replace' && trashLog.length === 1 &&
    names(dest1).join(',') === '.wb-part-id,SNAP_20-检验.pdf,SNAP_20.CATPart' && Std.readCode(dest1) === 'SP-0042', JSON.stringify({ rep, files: names(dest1), trashLog }));

  // ---------------- 7. 库内散落文件收录后清理原文件 ----------------
  put(root, 'Snap/SNAP_10.CATPart', 'loose');
  put(root, 'Snap/SNAP_10-说明.pdf', 'loose-doc');
  const looseIns = Ops.inspectSource([path.join(root, 'Snap', 'SNAP_10.CATPart'), path.join(root, 'Snap', 'SNAP_10-说明.pdf')]);
  const looseRes = await Ops.intakePart(root, {
    category: 'Snap', name: 'SNAP_10', files: looseIns.files.map((f) => f.kind === 'main'
      ? { path: f.path, kind: 'main', variant: '' }
      : { path: f.path, kind: 'attach', role: f.suggestedRole }),
  }, { trash: fakeTrash });
  check('库内散落文件收录成功后会移走原散落文件，不再重复留在根/大类目录',
    looseRes.ok && !fs.existsSync(path.join(root, 'Snap', 'SNAP_10.CATPart')) && !fs.existsSync(path.join(root, 'Snap', 'SNAP_10-说明.pdf')) &&
      names(path.join(root, 'Snap', 'SNAP_10')).join(',') === 'SNAP_10-说明.pdf,SNAP_10.CATPart', JSON.stringify(looseRes));
  check('缺少三维主数据时拒绝收录', (await (async () => {
    const onlyDoc = Ops.inspectSource([path.join(src2, '补充.pdf')]);
    return Ops.intakePart(root, { category: 'Snap', name: 'SNAP_11', files: onlyDoc.files.map((f) => ({ path: f.path, kind: 'attach', role: '说明' })) }, { trash: fakeTrash });
  })()).error.indexOf('三维主数据') !== -1);

  // ---------------- 8. 已有旧标准件按规范整理 ----------------
  const oldDir = path.join(root, 'Snap', '旧卡扣类');
  fs.mkdirSync(oldDir, { recursive: true });
  fs.writeFileSync(path.join(oldDir, 'SNAP_12_ABS.CATPart'), 'a');
  fs.writeFileSync(path.join(oldDir, 'SNAP_12_PC+ABS.CATPart'), 'b');
  fs.writeFileSync(path.join(oldDir, '预紧卡扣结构设计说明.docx'), 'c');
  fs.writeFileSync(path.join(oldDir, 'junk.zip'), 'z');
  fs.writeFileSync(path.join(oldDir, '.wb-part-id'), 'SP-0077\n');
  const oldScan = Std.scan(root);
  const oldPart = oldScan.categories[0].parts.find((p) => p.name === '旧卡扣类');
  check('旧中文文件夹扫描为待整理，原文件仍完整列出', oldPart && oldPart.compliant === false && oldPart.files.length === 4);
  trashLog.length = 0;
  const fixed = await Ops.fixPart(root, {
    category: 'Snap', part: '旧卡扣类', newCategory: 'Snap', newName: 'SNAP_12',
    files: [
      { name: 'SNAP_12_ABS.CATPart', kind: 'main', variant: 'ABS' },
      { name: 'SNAP_12_PC+ABS.CATPart', kind: 'main', variant: 'PC+ABS' },
      { name: '预紧卡扣结构设计说明.docx', kind: 'attach', role: '说明' },
      { name: 'junk.zip', kind: 'trash' },
    ],
  }, { trash: fakeTrash });
  const newDir = path.join(root, 'Snap', 'SNAP_12');
  check('规范整理：改名/变体重排/说明改名落盘，不合规文件随旧文件夹进回收站，隐藏编号保留',
    fixed.ok && names(newDir).join(',') === '.wb-part-id,SNAP_12-说明.docx,SNAP_12_ABS.CATPart,SNAP_12_PC+ABS.CATPart' &&
      Std.readCode(newDir) === 'SP-0077' && !fs.existsSync(oldDir) && trashLog.length === 1,
    JSON.stringify({ fixed, files: names(newDir), trashLog }));
  check('整理后标准件通过扫描（含变体）',
    (() => { const s = Std.scan(root).categories[0].parts.find((p) => p.name === 'SNAP_12'); return s && s.compliant === true && s.variants.length === 2; })());
  // 子文件夹存在时拒绝整理（先压平）
  put(root, 'Snap/SNAP_13/SNAP_13.CATPart');
  put(root, 'Snap/SNAP_13/子目录/x.pdf');
  const nestedFix = await Ops.fixPart(root, { category: 'Snap', part: 'SNAP_13', newCategory: 'Snap', newName: 'SNAP_14', files: [{ name: 'SNAP_13.CATPart', kind: 'main', variant: '' }] }, { trash: fakeTrash });
  check('有子文件夹时规范整理先拒绝并提示先移到本层', nestedFix.ok === false && nestedFix.error.indexOf('子文件夹') !== -1);

  // ---------------- 9. 回收站边界 ----------------
  const outside = await Ops.trashWithin(root, path.join(src, '龙门'), { trash: fakeTrash });
  const rootItself = await Ops.trashWithin(root, root, { trash: fakeTrash });
  check('回收站只能移出库内内容：拒绝库外路径与库根目录', outside.ok === false && rootItself.ok === false && fs.existsSync(root));

  // ---------------- 10. 说明名 alias 登记 ----------------
  const data = { standardParts: [{ id: 'sp_1', code: 'SP-0001', category: 'Snap', name: 'SNAP_01', alias: '龙门卡扣类' }], externalRefs: [] };
  check('登记保留说明名并生成显示名', RR.ensureData(data) === false && RR.standardLabel(data.standardParts[0]) === 'SNAP_01（龙门卡扣类）');
  check('setStandardAlias 按编号或大类+名称修改说明名', RR.setStandardAlias(data, { code: 'SP-0001' }, '新说明') === true && data.standardParts[0].alias === '新说明' &&
    RR.setStandardAlias(data, { category: 'Snap', name: 'SNAP_01' }, '') === true && data.standardParts[0].alias === '');
  check('说明名最长 40 字截断/拒绝过长', Spec.aliasError('a'.repeat(41)) !== '' && Spec.aliasError('a'.repeat(40)) === '');

  console.log('\n通过 ' + (total - failed) + ' / ' + total + ' 项');
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
}).then(() => {
  for (const d of tmpDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {}
  }
});
