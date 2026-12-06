import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';

const require = createRequire(import.meta.url);
const { buildTextContextMenu, installTextContextMenu } = require('../desktop/context-menu.cjs') as {
  buildTextContextMenu: (params: Partial<ContextMenuParams>) => MenuItemConstructorOptions[];
  installTextContextMenu: (window: unknown, menu: unknown) => void;
};
const allFlags = {
  canUndo: true, canRedo: true, canCut: true, canCopy: true, canPaste: true,
  canDelete: true, canSelectAll: true, canEditRichly: false,
};

test('editable text uses native editing roles with Chinese labels', () => {
  const items = buildTextContextMenu({ isEditable: true, editFlags: allFlags }).filter(item => item.role);
  assert.deepEqual(items.map(item => item.role), ['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll']);
  assert.deepEqual(items.map(item => item.label), ['撤销', '重做', '剪切', '复制', '粘贴', '删除', '全选']);
  assert.ok(items.every(item => item.enabled === true && item.click === undefined));
});

test('empty inputs keep paste available without enabling unavailable edits', () => {
  const items = buildTextContextMenu({ isEditable: true, editFlags: {
    ...allFlags, canUndo: false, canRedo: false, canCut: false, canCopy: false, canDelete: false, canSelectAll: false,
  } });
  assert.deepEqual(items.filter(item => item.enabled).map(item => item.role), ['paste']);
  assert.ok(buildTextContextMenu({ isEditable: true }).filter(item => item.role).every(item => item.enabled === false));
});

test('each edit flag independently disables its action', () => {
  for (const [role, flag] of Object.entries({ undo: 'canUndo', redo: 'canRedo', cut: 'canCut', copy: 'canCopy', paste: 'canPaste', delete: 'canDelete', selectAll: 'canSelectAll' })) {
    const items = buildTextContextMenu({ isEditable: true, editFlags: { ...allFlags, [flag]: false } });
    assert.equal(items.find(item => item.role === role)?.enabled, false);
  }
});

test('selected noneditable text has no modifying actions; blank pages have no menu', () => {
  const items = buildTextContextMenu({ isEditable: false, selectionText: '课程标题', editFlags: allFlags });
  assert.deepEqual(items.map(item => item.role), ['copy', 'selectAll']);
  assert.deepEqual(buildTextContextMenu({ isEditable: false, selectionText: '', editFlags: allFlags }), []);
});

test('password fields cannot be copied or cut even with permissive flags', () => {
  const items = buildTextContextMenu({ isEditable: true, formControlType: 'input-password', editFlags: allFlags });
  assert.equal(items.find(item => item.role === 'copy')?.enabled, false);
  assert.equal(items.find(item => item.role === 'cut')?.enabled, false);
  assert.equal(items.find(item => item.role === 'paste')?.enabled, true);
});

test('right-click targets the owning window and frame, then detaches on close', () => {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const window = Object.assign(new EventEmitter(), { webContents: contents, isDestroyed: () => false });
  const popped: unknown[] = [];
  installTextContextMenu(window, { buildFromTemplate: () => ({ popup: (options: unknown) => popped.push(options) }) });
  const frame = {};
  contents.emit('context-menu', {}, { isEditable: true, editFlags: allFlags, frame, menuSourceType: 'mouse' });
  assert.deepEqual(popped, [{ window, frame, sourceType: 'mouse' }]);
  contents.emit('context-menu', {}, { isEditable: false, selectionText: '' });
  assert.equal(popped.length, 1);
  contents.isDestroyed = () => true;
  contents.emit('context-menu', {}, { isEditable: true, editFlags: allFlags });
  assert.equal(popped.length, 1);
  window.emit('closed');
  assert.equal(contents.listenerCount('context-menu'), 0);
});
