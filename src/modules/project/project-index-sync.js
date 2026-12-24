/**
 * 项目管理 · 项目索引同步（`<项目根>/.work/项目索引.md`）
 * ---------------------------------------------------------------
 * 渲染层只负责「取当前项目的版块 → 标签」并按版块顺序排好，写盘交给主进程
 * （lib/project-index.js：读旧文件合并 + 原子写）。
 * 边界：不碰 DOM（只读 storage / 文件桥 / 版块顺序，模块卸载后队列照样跑完）；
 * 没有项目或 rootPath 为空 → 静默跳过不写盘；失败只提示一次，成功一次后复位。
 * 对外：window.WBProjectIndexSync = { sync(opts), read() }
 */
(function (root) {
  'use strict';
  var M = root.WBProjectModel;

  // 串行队列：上一次写完再写下一次。
  // 为什么必须串：写盘是异步的，连点两下「添加标签」时两次各读一份旧索引再各自覆盖，
  // 后写完的那次会把先写完的结果抹掉（索引里凭空少一个标签）。
  var queue = Promise.resolve();
  var notified = false;

  function storage() { return root.Workbench && root.Workbench.storage; }
  function bridge() { return root.wbProject || null; }

  /** 当前项目；没有项目 / 没绑项目目录一律返回 null（调用方据此跳过） */
  function current() {
    var st = storage();
    var p = st && typeof st.activeProject === 'function' ? st.activeProject() : null;
    if (!p || typeof p.rootPath !== 'string' || !p.rootPath.trim()) return null;
    return p;
  }

  /** 版块顺序就是索引里的顺序（WBSections.order() 已归一化），标签按数据里的顺序；子版块按 project.subsections 顺序 */
  function buildSections(p) {
    var list = M.listSections(p);
    var SM = root.WBProjectSubsections;
    var order =
      root.WBSections && typeof root.WBSections.order === 'function' ? root.WBSections.order() : M.sectionOrderOf(p);
    var tags = Array.isArray(p.tags) ? p.tags : [];
    var byId = {};

    function entry(sec) {
      var subs = SM ? SM.ofSection(p, sec.id) : [];
      var subName = {};
      subs.forEach(function (sub) { subName[sub.id] = sub.name; });
      var out = { name: sec.name, dateFolder: !!sec.dateFolder };
      if (subs.length) out.subsections = subs.map(function (sub) { return sub.name; });
      out.tags = tags
        .filter(function (t) { return t && t.section === sec.id; })
        .map(function (t) {
          var item = { name: t.name, index: t.index, path: t.path };
          var sid = SM ? SM.subOfTag(p, t) : '';
          if (sid && subName[sid]) item.subsection = subName[sid];
          return item;
        });
      return out;
    }

    list.forEach(function (s) { byId[s.id] = s; });

    var out = [];
    order.forEach(function (id) {
      if (!byId[id]) return;
      out.push(entry(byId[id]));
      delete byId[id]; // order() 漏掉的版块在下面兜底补上：索引不能缺版块
    });
    list.forEach(function (s) {
      if (byId[s.id]) out.push(entry(s));
    });
    return out;
  }

  function report(file, error) {
    if (notified) return;
    notified = true;
    if (root.WBProjectDialogs && typeof root.WBProjectDialogs.message === 'function') {
      root.WBProjectDialogs.message({
        title: '项目索引未写入',
        text: '项目索引没跟上本次改动（' + error + '），可再操作一次重试。',
        detail: file || '',
      });
    }
  }

  /** 写索引。opts 原样透传（目前只有 { dropNames }）；无项目时返回跳过标记 */
  function sync(opts) {
    var p = current();
    var b = bridge();
    if (!p || !b) return Promise.resolve({ ok: false, skipped: true });
    var rootPath = p.rootPath;
    var sections = buildSections(p);
    var job = queue.then(function () {
      return Promise.resolve(b.writeProjectIndex(rootPath, sections, opts)).then(
        function (res) {
          if (res && res.ok) {
            notified = false;
            return res;
          }
          report((res && res.path) || '', (res && res.error) || '未知错误');
          return res || { ok: false };
        },
        function (err) {
          var message = (err && err.message) || '未知错误';
          report('', message);
          return { ok: false, error: message };
        }
      );
    });
    // 队列自身永远 resolve：一次失败不能卡死后面的同步
    queue = job.then(function () {}, function () {});
    return job;
  }

  /** 读索引：排在同一队列后面，保证读到的是刚写完的那份；结果原样返回 */
  function read() {
    var p = current();
    var b = bridge();
    if (!p || !b) return Promise.resolve({ ok: false, exists: false, sections: [], path: '', error: 'no-project' });
    return queue.then(function () {
      return Promise.resolve(b.readProjectIndex(p.rootPath)).then(
        function (res) { return res || { ok: false, exists: false, sections: [], path: '', error: 'unknown' }; },
        function (err) {
          return { ok: false, exists: false, sections: [], path: '', error: (err && err.message) || 'unknown' };
        }
      );
    });
  }

  root.WBProjectIndexSync = { sync: sync, read: read };
})(window);
