// test/ui-chat-branch-tree.test.mjs — the source branch picker of a chat run card (ui/public/chat/branch-tree.mjs): one
// popover with two trees, Local and Remote, each with its branches under it; a field that filters both; a pick answers
// which tree and which branch. The remote list may come later than the popover (it needs a fetch).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { openBranchTree, toggleBranchTree } from '../ui/public/chat/branch-tree.mjs';

const settle = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const LOCAL = ['dev', 'feat/chat-flow', 'main'];
const REMOTE = { name: 'origin', branches: ['dev', 'feat/billing', 'main'] };
const doms = [];
after(async () => { for (const d of doms) d.window.close(); await new Promise((r) => setImmediate(r)); });

function setup(over = {}) {
  const dom = new JSDOM('<!doctype html><html><body><button id="a" type="button">feat/chat-flow</button><button id="b" type="button">other</button></body></html>',
    { url: 'http://localhost/' });
  doms.push(dom);
  const doc = dom.window.document;
  const anchor = doc.getElementById('a');
  const picks = [];
  const open = (more = {}) => openBranchTree({ doc, anchor, local: LOCAL, current: 'feat/chat-flow', remote: REMOTE,
    onPick: (p) => picks.push(p), ...over, ...more });
  const ev = (el, type, init = {}) => el.dispatchEvent(new dom.window.Event(type, { bubbles: true, ...init }));
  const key = (el, k) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const type = (input, text) => { input.value = text; ev(input, 'input'); };
  return { dom, doc, anchor, picks, open, ev, key, type };
}
const root = (h, name) => h.el.querySelector(`.rpc-tree-root[data-root="${name}"]`);
const leaves = (h, name) => [...root(h, name).querySelectorAll('.rpc-tree-leaf')].filter((n) => !n.hidden);
const names = (h, name) => leaves(h, name).map((n) => n.dataset.name);
const rowOf = (h, name) => root(h, name).querySelector('.rpc-tree-row');

test('two trees: Local and Remote, each with its branches under it', async () => {
  const t = setup();
  const h = t.open();
  await settle();
  assert.equal(h.el.getAttribute('role'), 'dialog');
  assert.equal(h.el.getAttribute('aria-label'), 'Source branch');
  const tree = h.el.querySelector('.rpc-tree');
  assert.equal(tree.getAttribute('role'), 'tree');
  const roots = [...tree.querySelectorAll('.rpc-tree-root')];
  assert.deepEqual(roots.map((r) => r.dataset.root), ['local', 'remote']);
  for (const r of roots) {
    assert.equal(r.getAttribute('role'), 'treeitem');
    assert.equal(r.querySelector('.rpc-tree-group').getAttribute('role'), 'group');
  }
  assert.equal(rowOf(h, 'local').querySelector('.rpc-tree-label').textContent, 'Local');
  assert.equal(rowOf(h, 'remote').querySelector('.rpc-tree-label').textContent, 'Remote · origin');
  assert.equal(rowOf(h, 'local').querySelector('.rpc-tree-n').textContent, '3');
  assert.equal(rowOf(h, 'remote').querySelector('.rpc-tree-n').textContent, '3');
  assert.deepEqual([...root(h, 'local').querySelectorAll('.rpc-tree-leaf')].map((n) => n.dataset.name), LOCAL);
  assert.deepEqual([...root(h, 'remote').querySelectorAll('.rpc-tree-leaf')].map((n) => n.dataset.name), REMOTE.branches);
  for (const leaf of h.el.querySelectorAll('.rpc-tree-leaf')) assert.equal(leaf.getAttribute('role'), 'treeitem');
  assert.equal(t.anchor.getAttribute('aria-expanded'), 'true');
});

test('Local is open and Remote is closed at first; a press on a tree\'s row opens and closes it', async () => {
  const t = setup();
  const h = t.open();
  await settle();
  assert.equal(root(h, 'local').getAttribute('aria-expanded'), 'true');
  assert.equal(root(h, 'remote').getAttribute('aria-expanded'), 'false');
  assert.equal(root(h, 'remote').querySelector('.rpc-tree-group').hidden, true);
  t.ev(rowOf(h, 'remote'), 'click');
  assert.equal(root(h, 'remote').getAttribute('aria-expanded'), 'true');
  assert.equal(root(h, 'remote').querySelector('.rpc-tree-group').hidden, false);
  t.ev(rowOf(h, 'local'), 'click');
  assert.equal(root(h, 'local').getAttribute('aria-expanded'), 'false');
  assert.equal(root(h, 'local').querySelector('.rpc-tree-group').hidden, true);
});

test('the branch in use is selected, and its tree is open; the checked-out branch says current', async () => {
  const t = setup();
  const h = t.open({ picked: { from: 'remote', name: 'dev' } });
  await settle();
  assert.equal(root(h, 'remote').getAttribute('aria-expanded'), 'true', 'a remote branch in use opens Remote');
  const sel = [...h.el.querySelectorAll('.rpc-tree-leaf[aria-selected="true"]')];
  assert.deepEqual(sel.map((n) => [n.dataset.from, n.dataset.name]), [['remote', 'dev']]);
  const cur = root(h, 'local').querySelector('.rpc-tree-leaf[data-name="feat/chat-flow"]');
  assert.equal(cur.querySelector('.rpc-tree-hint').textContent, 'current');
  assert.equal(root(h, 'local').querySelector('.rpc-tree-leaf[data-name="dev"] .rpc-tree-hint'), null);
});

test('a press on a branch answers the tree and the branch, closes the popover and gives the focus back', async () => {
  const t = setup();
  const h = t.open();
  await settle();
  t.ev(rowOf(h, 'remote'), 'click');
  t.ev(root(h, 'remote').querySelector('.rpc-tree-leaf[data-name="feat/billing"]'), 'click');
  assert.deepEqual(t.picks, [{ from: 'remote', name: 'feat/billing', remote: 'origin' }]);
  assert.equal(h.el.isConnected, false);
  assert.equal(t.anchor.getAttribute('aria-expanded'), 'false');
  assert.equal(t.doc.activeElement, t.anchor);
  const again = t.open();
  t.ev(root(again, 'local').querySelector('.rpc-tree-leaf[data-name="main"]'), 'click');
  assert.deepEqual(t.picks[1], { from: 'local', name: 'main' });
});

test('the remote list may come later: Loading, then its branches; none: a line that says so', async () => {
  const t = setup();
  let give;
  const h = t.open({ remote: new Promise((r) => { give = r; }) });
  await settle();
  assert.equal(rowOf(h, 'remote').querySelector('.rpc-tree-label').textContent, 'Remote');
  assert.equal(root(h, 'remote').querySelector('.rpc-tree-note').textContent, 'Loading…');
  assert.deepEqual(names(h, 'local'), LOCAL, 'the local branches do not wait');
  give(REMOTE);
  await settle();
  assert.equal(rowOf(h, 'remote').querySelector('.rpc-tree-label').textContent, 'Remote · origin');
  assert.equal(root(h, 'remote').querySelector('.rpc-tree-note'), null);
  assert.deepEqual([...root(h, 'remote').querySelectorAll('.rpc-tree-leaf')].map((n) => n.dataset.name), REMOTE.branches);

  const none = setup();
  const h2 = none.open({ remote: Promise.resolve(null) });
  await settle();
  assert.equal(root(h2, 'remote').querySelector('.rpc-tree-note').textContent, 'No remote branches.');
  assert.equal(rowOf(h2, 'remote').querySelector('.rpc-tree-n').textContent, '0');

  const stale = setup();
  const h3 = stale.open({ remote: { ...REMOTE, stale: true } });
  await settle();
  assert.equal(root(h3, 'remote').querySelector('.rpc-tree-note').textContent, 'origin could not be reached. These are from the last fetch.');
});

test('no local branches: the line the caller gives', async () => {
  const t = setup();
  const h = t.open({ local: [], localNote: 'Could not load the branches. Ask in the chat which branch to use.' });
  await settle();
  assert.equal(root(h, 'local').querySelector('.rpc-tree-note').textContent, 'Could not load the branches. Ask in the chat which branch to use.');
});

test('the field filters both trees and opens them; Enter takes the first match; nothing: No branches match.', async () => {
  const t = setup();
  const h = t.open();
  await settle();
  const find = h.el.querySelector('.rpc-tree-find');
  assert.equal(find.getAttribute('aria-label'), 'Find a branch');
  assert.equal(t.doc.activeElement, find, 'the field has the focus when the popover opens');
  t.type(find, 'FEAT');
  assert.deepEqual(names(h, 'local'), ['feat/chat-flow']);
  assert.deepEqual(names(h, 'remote'), ['feat/billing']);
  assert.equal(root(h, 'remote').getAttribute('aria-expanded'), 'true', 'a filter opens both trees');
  assert.equal(rowOf(h, 'remote').querySelector('.rpc-tree-n').textContent, '1');
  t.type(find, 'zzz');
  assert.equal(h.el.querySelector('.rpc-tree-empty').hidden, false);
  assert.equal(h.el.querySelector('.rpc-tree-empty').textContent, 'No branches match.');
  assert.equal(root(h, 'local').hidden, true);
  t.type(find, '');
  assert.equal(h.el.querySelector('.rpc-tree-empty').hidden, true);
  assert.equal(root(h, 'remote').getAttribute('aria-expanded'), 'false', 'without a filter the trees are as they were');
  t.type(find, 'bill');
  t.key(find, 'Enter');
  assert.deepEqual(t.picks, [{ from: 'remote', name: 'feat/billing', remote: 'origin' }]);
});

test('keys: down from the field, up and down the rows, right opens, left closes, Enter picks, Escape closes', async () => {
  const t = setup();
  const h = t.open();
  await settle();
  const find = h.el.querySelector('.rpc-tree-find');
  t.key(find, 'ArrowDown');
  assert.equal(t.doc.activeElement, root(h, 'local'));
  t.key(t.doc.activeElement, 'ArrowDown');
  assert.equal(t.doc.activeElement.dataset.name, 'dev');
  t.key(t.doc.activeElement, 'ArrowLeft');
  assert.equal(t.doc.activeElement, root(h, 'local'), 'left on a branch goes to its tree');
  t.key(t.doc.activeElement, 'ArrowLeft');
  assert.equal(root(h, 'local').getAttribute('aria-expanded'), 'false');
  t.key(t.doc.activeElement, 'ArrowDown');
  assert.equal(t.doc.activeElement, root(h, 'remote'), 'a closed tree\'s branches are skipped');
  t.key(t.doc.activeElement, 'ArrowRight');
  assert.equal(root(h, 'remote').getAttribute('aria-expanded'), 'true');
  t.key(t.doc.activeElement, 'ArrowRight');
  assert.equal(t.doc.activeElement.dataset.name, 'dev');
  assert.equal(t.doc.activeElement.dataset.from, 'remote');
  t.key(t.doc.activeElement, 'ArrowUp');
  t.key(t.doc.activeElement, 'ArrowUp');
  assert.equal(t.doc.activeElement, root(h, 'local'));
  t.key(t.doc.activeElement, 'ArrowUp');
  assert.equal(t.doc.activeElement, find, 'up from the first row goes back to the field');
  t.key(find, 'ArrowDown');
  t.key(t.doc.activeElement, 'Enter');
  assert.equal(root(h, 'local').getAttribute('aria-expanded'), 'true', 'Enter on a tree opens it');
  t.key(t.doc.activeElement, 'ArrowDown');
  t.key(t.doc.activeElement, 'Enter');
  assert.deepEqual(t.picks, [{ from: 'local', name: 'dev' }]);

  const h2 = t.open();
  t.key(h2.el.querySelector('.rpc-tree-find'), 'Escape');
  assert.equal(h2.el.isConnected, false);
  assert.equal(t.doc.activeElement, t.anchor);
  assert.equal(t.picks.length, 1, 'Escape picks nothing');
});

test('one popover at a time; a second press on its button closes it; a press outside closes it', async () => {
  const t = setup();
  const o = { doc: t.doc, anchor: t.anchor, local: LOCAL, remote: REMOTE, onPick: () => {} };
  const first = toggleBranchTree(o);
  assert.ok(first.el.isConnected);
  assert.equal(toggleBranchTree(o), null, 'the second press closes');
  assert.equal(first.el.isConnected, false);
  const a = toggleBranchTree(o);
  const other = t.doc.getElementById('b');
  const b = openBranchTree({ ...o, anchor: other });
  assert.equal(a.el.isConnected, false, 'opening another closes the first');
  t.ev(t.doc.body, 'pointerdown');
  assert.equal(b.el.isConnected, false);
  assert.equal(other.getAttribute('aria-expanded'), 'false');
});
