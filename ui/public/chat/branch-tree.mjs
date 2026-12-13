// ui/public/chat/branch-tree.mjs — the source branch picker of a chat run card: one popover, two trees. Local, then
// Remote, each with its branches under it; a field on top filters both. A press on a branch answers which tree it is in
// and its name (`onPick`), closes the popover and gives the focus back to the button that opened it. The local list is
// there when the popover opens; the remote one needs a fetch, so it may be a promise (its tree says Loading until then).
// One popover at a time. role=tree with the focus moved by the arrow keys; Escape, a press outside or the focus leaving
// close it. It owns every plain key it gets, as the menus do (workflows/menu.mjs).
import { icon } from '../icons.mjs';

const TEXT = Object.freeze({
  find: 'Find a branch',
  local: 'Local',
  remote: 'Remote',
  loading: 'Loading…',
  noLocal: 'No local branches.',
  noRemote: 'No remote branches.',
  noMatch: 'No branches match.',
  current: 'current',
  stale: (name) => `${name} could not be reached. These are from the last fetch.`,
});

let shown = null;

const namesOf = (list) => (Array.isArray(list) ? list.filter((b) => typeof b === 'string' && b) : []);

/**
 * @param {object} o
 * @param {Document} o.doc
 * @param {HTMLElement} o.anchor  the button that opens it: aria-expanded follows the popover, and the focus goes back to it
 * @param {string[]} o.local  the local branches
 * @param {string|null} [o.current]  the checked-out branch: its row under Local says so
 * @param {{name:string, branches:string[], stale?:boolean}|null|Promise<object|null>} [o.remote]  the remote's branches;
 *   null: there are none to show
 * @param {{from:'local'|'remote', name:string}|null} [o.picked]  the branch in use: its row is selected, its tree open
 * @param {string} [o.localNote]  the line under Local when it has no branches
 * @param {(pick:{from:'local'|'remote', name:string, remote?:string}) => void} o.onPick
 * @param {string} [o.label]  the popover's aria-label
 * @returns {{el:HTMLElement, close:() => void, anchor:HTMLElement}}
 */
export function openBranchTree({ doc, anchor, local = [], current = null, remote = null, picked = null, localNote = '', onPick, label = 'Source branch' }) {
  closeBranchTree();
  const win = doc.defaultView || globalThis;
  const make = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const el = make('div', 'menu rpc-tree-pop');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', label);
  el.dataset.canvasKeys = 'off';
  const find = make('input', 'input rpc-tree-find');
  find.type = 'search';
  find.placeholder = TEXT.find;
  find.setAttribute('aria-label', TEXT.find);
  find.autocomplete = 'off';
  find.spellcheck = false;
  const tree = make('div', 'rpc-tree');
  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', 'Branches');
  const empty = make('p', 'rpc-tree-empty', TEXT.noMatch);
  empty.hidden = true;
  el.append(find, tree, empty);

  const isPicked = (from, name) => Boolean(picked) && picked.from === from && picked.name === name;
  /** One tree: its row (the arrow, the name, the count) and its branches under it. */
  function makeRoot(from, open) {
    const root = make('div', 'rpc-tree-root');
    root.setAttribute('role', 'treeitem');
    root.dataset.root = from;
    root.tabIndex = -1;
    const row = make('div', 'rpc-tree-row');
    const text = make('span', 'rpc-tree-label', TEXT[from]);
    const count = make('span', 'rpc-tree-n', '0');
    row.append(icon(doc, 'chevron', 12, 'ic rpc-tree-arrow'), text, count);
    const group = make('div', 'rpc-tree-group');
    group.setAttribute('role', 'group');
    root.append(row, group);
    const t = { from, root, row, text, count, group, open, leaves: [], note: null, remoteName: '' };
    row.addEventListener('click', () => { setOpen(t, !t.open); root.focus(); });
    return t;
  }
  const trees = [makeRoot('local', true), makeRoot('remote', Boolean(picked) && picked.from === 'remote')];
  const [localTree, remoteTree] = trees;
  tree.append(localTree.root, remoteTree.root);

  /** Put a tree's branches (or its one line when it has none) under it. */
  function fill(t, names, note) {
    t.leaves = names.map((name) => {
      const leaf = make('div', 'rpc-tree-leaf');
      leaf.setAttribute('role', 'treeitem');
      leaf.setAttribute('aria-selected', isPicked(t.from, name) ? 'true' : 'false');
      leaf.dataset.from = t.from;
      leaf.dataset.name = name;
      leaf.tabIndex = -1;
      leaf.title = name;
      const mark = make('span', 'rpc-tree-check');
      mark.setAttribute('aria-hidden', 'true');
      if (isPicked(t.from, name)) mark.appendChild(icon(doc, 'check', 12));
      leaf.append(mark, make('span', 'rpc-tree-name', name));
      if (t.from === 'local' && current && name === current) leaf.appendChild(make('span', 'rpc-tree-hint', TEXT.current));
      leaf.addEventListener('click', () => pick(t, name));
      return leaf;
    });
    t.note = note ? make('div', 'rpc-tree-note', note) : null;
    if (t.note) { t.note.setAttribute('role', 'treeitem'); t.note.setAttribute('aria-disabled', 'true'); }
    t.group.replaceChildren(...[t.note, ...t.leaves].filter(Boolean));
  }
  fill(localTree, namesOf(local), namesOf(local).length ? '' : (localNote || TEXT.noLocal));
  fill(remoteTree, [], TEXT.loading);
  function fillRemote(r) {
    const ok = r && typeof r === 'object';
    const names = ok ? namesOf(r.branches) : [];
    remoteTree.remoteName = ok && typeof r.name === 'string' ? r.name : '';
    remoteTree.text.textContent = remoteTree.remoteName ? `${TEXT.remote} · ${remoteTree.remoteName}` : TEXT.remote;
    fill(remoteTree, names, !names.length ? TEXT.noRemote : ok && r.stale ? TEXT.stale(remoteTree.remoteName || 'The remote') : '');
  }
  Promise.resolve(remote).catch(() => null).then((r) => {
    if (!el.isConnected) return;
    fillRemote(r);
    paint();
  });

  const query = () => find.value.trim().toLowerCase();
  function setOpen(t, open) {
    if (query()) return;   // a filter shows every match: the trees are as they were once it is cleared
    t.open = open;
    paint();
  }
  /** Show what the filter leaves: every match with both trees open, or each tree as it was left. */
  function paint() {
    const q = query();
    let any = false;
    for (const t of trees) {
      let n = 0;
      for (const leaf of t.leaves) {
        const hit = !q || leaf.dataset.name.toLowerCase().includes(q);
        leaf.hidden = !hit;
        if (hit) n += 1;
      }
      if (t.note) t.note.hidden = Boolean(q) && t.leaves.length > 0;
      const open = q ? true : t.open;
      t.count.textContent = String(n);
      t.root.setAttribute('aria-expanded', open ? 'true' : 'false');
      t.group.hidden = !open;
      t.root.hidden = Boolean(q) && n === 0;
      if (n) any = true;
    }
    empty.hidden = !q || any;
  }
  /** The rows the arrow keys walk: each tree, then its branches while it is open. */
  function rows() {
    const out = [];
    for (const t of trees) {
      if (t.root.hidden) continue;
      out.push(t.root);
      if (!t.group.hidden) out.push(...t.leaves.filter((l) => !l.hidden));
    }
    return out;
  }
  const treeOf = (node) => trees.find((t) => t.root === node || t.leaves.includes(node)) || null;
  function pick(t, name) {
    close();
    if (anchor.isConnected) anchor.focus({ preventScroll: true });
    if (typeof onPick === 'function') onPick({ from: t.from, name, ...(t.from === 'remote' && t.remoteName ? { remote: t.remoteName } : {}) });
  }
  function onKey(ev) {
    const at = doc.activeElement;
    const plain = !ev.ctrlKey && !ev.metaKey;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      if (anchor.isConnected) anchor.focus({ preventScroll: true });
      return;
    }
    if (ev.key === 'Tab') { close(); return; }
    const list = rows();
    if (at === find) {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); if (list.length) list[0].focus(); }
      else if (ev.key === 'Enter') {
        ev.preventDefault();
        const first = list.find((n) => n.classList.contains('rpc-tree-leaf'));
        if (first && query()) pick(treeOf(first), first.dataset.name);
      }
      if (plain) ev.stopPropagation();
      return;
    }
    const i = list.indexOf(at);
    const t = treeOf(at);
    const onRoot = Boolean(t) && t.root === at;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); if (i >= 0 && i < list.length - 1) list[i + 1].focus(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); if (i > 0) list[i - 1].focus(); else find.focus(); }
    else if (ev.key === 'Home') { ev.preventDefault(); if (list.length) list[0].focus(); }
    else if (ev.key === 'End') { ev.preventDefault(); if (list.length) list[list.length - 1].focus(); }
    else if (ev.key === 'ArrowRight' && onRoot) {
      ev.preventDefault();
      if (t.group.hidden) setOpen(t, true);
      else { const first = t.leaves.find((l) => !l.hidden); if (first) first.focus(); }
    } else if (ev.key === 'ArrowLeft' && t) {
      ev.preventDefault();
      if (onRoot) setOpen(t, false); else t.root.focus();
    } else if ((ev.key === 'Enter' || ev.key === ' ') && t) {
      ev.preventDefault();
      if (onRoot) setOpen(t, !t.open); else pick(t, at.dataset.name);
    }
    if (plain) ev.stopPropagation();
  }
  find.addEventListener('input', paint);
  el.addEventListener('keydown', onKey);
  const outside = (ev) => !el.contains(ev.target) && !anchor.contains(ev.target);
  const onDocDown = (ev) => { if (outside(ev)) close(); };
  const onFocusIn = (ev) => { if (outside(ev)) close(); };

  // Fixed before it is measured, as the menus are; under the button, above it when there is no room below.
  el.style.position = 'fixed';
  el.style.left = '0px';
  el.style.top = '0px';
  doc.body.appendChild(el);
  paint();
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth || 0;
  const h = el.offsetHeight || 0;
  const vw = win.innerWidth || 0;
  const vh = win.innerHeight || 0;
  el.style.left = `${Math.max(8, Math.min(r.left, vw - w - 8))}px`;
  let top = r.bottom + 6;
  if (top + h > vh - 8 && r.top - h - 6 >= 8) top = r.top - h - 6;
  el.style.top = `${top}px`;
  anchor.setAttribute('aria-expanded', 'true');
  doc.addEventListener('pointerdown', onDocDown, true);
  doc.addEventListener('focusin', onFocusIn);

  const handle = { el, close, anchor };
  function close() {
    if (shown !== handle) return;
    shown = null;
    el.removeEventListener('keydown', onKey);
    doc.removeEventListener('pointerdown', onDocDown, true);
    doc.removeEventListener('focusin', onFocusIn);
    el.remove();
    anchor.setAttribute('aria-expanded', 'false');
  }
  shown = handle;
  find.focus({ preventScroll: true });
  return handle;
}

export function closeBranchTree() { if (shown) shown.close(); }
/** The button's second press closes its own popover. */
export function toggleBranchTree(o) {
  if (shown && shown.anchor === o.anchor) { closeBranchTree(); return null; }
  return openBranchTree(o);
}
