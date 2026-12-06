'use strict';

/** Use Chromium's edit permissions; never read the clipboard to build a menu. */
function buildTextContextMenu(params) {
  const flags = params.editFlags ?? {};
  const password = params.formControlType === 'input-password';
  const item = (label, role, flag) => ({ label, role, enabled: flags[flag] === true });
  const copy = { ...item('复制', 'copy', 'canCopy'), enabled: !password && flags.canCopy === true };
  if (!params.isEditable) {
    return !password && params.selectionText?.length > 0
      ? [copy, item('全选', 'selectAll', 'canSelectAll')]
      : [];
  }
  return [
    item('撤销', 'undo', 'canUndo'),
    item('重做', 'redo', 'canRedo'),
    { type: 'separator' },
    { ...item('剪切', 'cut', 'canCut'), enabled: !password && flags.canCut === true },
    copy,
    item('粘贴', 'paste', 'canPaste'),
    item('删除', 'delete', 'canDelete'),
    { type: 'separator' },
    item('全选', 'selectAll', 'canSelectAll'),
  ];
}

function installTextContextMenu(window, Menu) {
  const contents = window.webContents;
  const onContextMenu = (_event, params) => {
    if (window.isDestroyed() || contents.isDestroyed()) return;
    const template = buildTextContextMenu(params);
    if (template.length === 0) return;
    Menu.buildFromTemplate(template).popup({
      window,
      frame: params.frame ?? undefined,
      sourceType: params.menuSourceType,
    });
  };
  contents.on('context-menu', onContextMenu);
  window.once('closed', () => contents.removeListener('context-menu', onContextMenu));
}

module.exports = { buildTextContextMenu, installTextContextMenu };
