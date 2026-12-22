/**
 * 模块清单
 * ---------------------------------------------------------------
 * 新增功能的标准动作：在 modules/ 下新建目录并实现 module.js，
 * 然后把模块 id 加进下面的数组。框架会自动加载、注册并出现在侧栏。
 * 不需要改动 kernel、bus 或其他任何已有模块。
 *
 * 条目两种写法：
 *   'home'            模块入口，加载 modules/home/module.js
 *   'home/model.js'   模块内部拆分出来的辅助脚本，按清单顺序先于入口加载
 * 模块内部的辅助脚本不要调用 register，也不要在顶层访问 storage（此时数据还没就绪）。
 */
window.WorkbenchManifest = {
  modules: [
    'home/lifecycle-dates.js',
    'home/lifecycle-config.js',
    'home/lifecycle-pins.js',
    'home/lifecycle-chain.js',
    'home/lifecycle-model.js',
    'home/lifecycle-alerts.js',
    'home/todos-model.js',
    'home/customers-model.js',
    'home/project-nav-model.js',
    'home/project-nav.js',
    'home/lifecycle-ui.js',
    'home/lifecycle-dialogs.js',
    'home/lifecycle-drag.js',
    'home/pin-ui.js',
    'home/side-panels.js',
    'home/home-actions.js',
    'home/item-files.js',
    'home/module.js',
    'project/model.js',
    'project/index-import.js',
    'project/projectbar.js',
    'project/sections.js',
    'project/board.js',
    'project/dialogs.js',
    'project/dock.js',
    'project/project-index-sync.js',
    'project/section-admin.js',
    'project/history.js',
    'project/cleanup.js',
    'project/drop.js',
    'project/remove-project.js',
    'project/create-flow.js',
    'knowledge/knowledge-model.js',
    'project/ref-model.js',
    'project/ref-dialogs.js',
    'project/ref-rail.js',
    'project/module.js',
    'knowledge/standard-parts-ui.js',
    'knowledge/standard-parts-dialogs.js',
    'knowledge/module.js',
    'settings/model.js',
    'settings/color-row.js',
    'settings/default-reset.js',
    'settings/preset-model.js',
    'settings/tree-model.js',
    'settings/settings-tree-merge.js',
    'settings/settings-file.js',
    'settings/theme.js',
    'settings/preset-ui.js',
    'settings/tree-ui-dialogs.js',
    'settings/tree-view.js',
    'settings/tree-ui.js',
    'settings/settings-file-ui.js',
    'settings/template16949-dialogs.js',
    'settings/template16949-path.js',
    'settings/template16949-ui.js',
    'settings/leave-guard.js',
    'settings/module.js',
  ],
};
