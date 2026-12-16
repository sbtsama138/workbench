'use strict';

/**
 * Electron 冒烟脚本共用的渲染进程 DOM 辅助（仅测试使用，不参与打包）
 * ---------------------------------------------------------------
 * 由脚本传入 run(js)（win.webContents.executeJavaScript 包装）与可选 getWin。
 * 统一走 WBOverlay.pressClick 的按钮用 press / pressTreeTool / pressDirAction 派发
 * mousedown + mouseup（真实点击语义）；普通 click 按钮用 click。
 * 设置页资源管理器的选择器（.st-explorer / .st-tree / .st-dir-node / .st-detail / .st-tool-*）
 * 与 settings/tree-view.js、settings/tree-ui.js 的 DOM 结构保持一致。
 */
function create(run) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeoutMs) {
    const deadline = Date.now() + (timeoutMs || 8000);
    while (Date.now() < deadline) {
      try {
        const v = await fn();
        if (v) return v;
      } catch (_) {}
      await sleep(60);
    }
    return null;
  }
  function dialogTitle() {
    return run("(function(){ var t = document.querySelector('.wb-dialog-title'); return t ? t.textContent : ''; })()");
  }
  function dialogText() {
    return run("(function(){ var d = document.querySelector('.wb-dialog'); return d ? d.textContent : ''; })()");
  }
  function dialogError() {
    return run("(function(){ var n = document.querySelector('.wb-dialog .proj-field-err:not([hidden])'); return n ? n.textContent : ''; })()");
  }
  function click(selector) {
    return run(`(function(){
    var n = document.querySelector(${JSON.stringify(selector)});
    if (!n || n.disabled) return false;
    n.click();
    return true;
  })()`);
  }
  function press(selector) {
    return run(`(function(){
    var n = document.querySelector(${JSON.stringify(selector)});
    if (!n || n.disabled) return false;
    var o = { bubbles: true, cancelable: true, button: 0 };
    n.dispatchEvent(new MouseEvent('mousedown', o));
    n.dispatchEvent(new MouseEvent('mouseup', o));
    return true;
  })()`);
  }
  function pressTreeTool(name, toolSelector) {
    return run(`(function(){
    var branch = [].slice.call(document.querySelectorAll('.st-tree')).filter(function(c){
      var n = c.querySelector('.st-tree-name'); return n && n.textContent === ${JSON.stringify(name)};
    })[0];
    if (!branch) return false;
    var treeNode = branch.querySelector('.st-tree-node');
    if (!treeNode) return false;
    var main = treeNode.querySelector('.ex-node-main');
    if (main) {
      var o = { bubbles: true, cancelable: true, button: 0 };
      main.dispatchEvent(new MouseEvent('mousedown', o));
      main.dispatchEvent(new MouseEvent('mouseup', o));
    }
    var tool = document.querySelector(${JSON.stringify(toolSelector)});
    if (!tool || tool.disabled) return false;
    var ev = { bubbles: true, cancelable: true, button: 0 };
    tool.dispatchEvent(new MouseEvent('mousedown', ev));
    tool.dispatchEvent(new MouseEvent('mouseup', ev));
    return true;
  })()`);
  }
  function pressDirAction(rel, selector) {
    return run(`(function(){
    var sel = document.querySelector('.st-explorer .ex-node.is-selected');
    var scope = sel && sel.closest('.st-tree') ? sel.closest('.st-tree') : document;
    var nodes = [].slice.call(scope.querySelectorAll('.st-dir-node'));
    var node = nodes.filter(function(r){ return r.dataset.path === ${JSON.stringify(rel)}; })[0];
    if (!node) {
      node = [].slice.call(document.querySelectorAll('.st-dir-node')).filter(function(r){ return r.dataset.path === ${JSON.stringify(rel)}; })[0];
    }
    if (!node) return false;
    var main = node.querySelector('.ex-node-main');
    var o = { bubbles: true, cancelable: true, button: 0 };
    if (main) {
      main.dispatchEvent(new MouseEvent('mousedown', o));
      main.dispatchEvent(new MouseEvent('mouseup', o));
    }
    var tool = document.querySelector('.st-detail ' + ${JSON.stringify(selector)});
    if (!tool || tool.disabled) return false;
    var ev = { bubbles: true, cancelable: true, button: 0 };
    tool.dispatchEvent(new MouseEvent('mousedown', ev));
    tool.dispatchEvent(new MouseEvent('mouseup', ev));
    return true;
  })()`);
  }
  function treeNames() {
    return run("[].slice.call(document.querySelectorAll('.st-tree .st-tree-name')).map(function(n){ return n.textContent; })");
  }
  function activeTreeName() {
    return run("(function(){ var n = document.querySelector('.st-tree.is-active .st-tree-name'); return n ? n.textContent : ''; })()");
  }
  function dirPaths() {
    return run("(function(){ var sel = document.querySelector('.st-explorer .ex-node.is-selected'); var branch = sel && sel.closest('.st-tree') ? sel.closest('.st-tree') : document.querySelector('.st-tree'); if (!branch) return []; return [].slice.call(branch.querySelectorAll('.st-dir-node')).map(function(r){ return r.dataset.path; }); })()");
  }
  function selectedDirPath() {
    return run("(function(){ var n = document.querySelector('.st-dir-node.is-selected'); return n ? n.dataset.path : ''; })()");
  }
  function setInput(selector, value) {
    return run(`(function(){
    var i = document.querySelector(${JSON.stringify(selector)});
    if (!i) return false;
    i.value = ${JSON.stringify(value)};
    i.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  }
  function clickDialogPrimary() {
    return run("(function(){ var b = document.querySelectorAll('.wb-dialog-foot button'); if (!b.length) return false; b[b.length - 1].click(); return true; })()");
  }
  function clickDialogCancel() {
    return run("(function(){ var b = document.querySelectorAll('.wb-dialog-foot button'); if (!b.length) return false; b[0].click(); return true; })()");
  }
  function dialogClosed() {
    return waitFor(async () => run("document.querySelectorAll('.wb-dialog').length === 0"), 4000);
  }
  return {
    sleep,
    waitFor,
    dialogTitle,
    dialogText,
    dialogError,
    click,
    press,
    pressTreeTool,
    pressDirAction,
    treeNames,
    activeTreeName,
    dirPaths,
    selectedDirPath,
    setInput,
    clickDialogPrimary,
    clickDialogCancel,
    dialogClosed,
  };
}

module.exports = { create };
