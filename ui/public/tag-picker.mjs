// ui/public/tag-picker.mjs — the one tag picker (a run page's tag line) and the Runs list's tag filter. Both group by key:
// a head per key (chevron, dot, key), the values under it, then the free tags below a divider. The picker applies each
// change at once (one value per key, so its rows are radios) and puts a refused one back; the filter ticks.
// Pure DOM; `doc` is injected for jsdom. The rules are src/shared/tag-groups.mjs; the chrome is label-picker.mjs.
import { icon } from './icons.mjs';
import { labelRow, openPickerShell } from './label-picker.mjs';
import { keyHue, chooseValue, parseTagQuery } from '../../src/shared/tag-groups.mjs';
import { parseTag } from '../../src/shared/run-tags.mjs';

const el = (doc, tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const dotFor = (doc, key) => { const d = el(doc, 'span', `label-dot hue-${keyHue(key)}`); d.setAttribute('aria-hidden', 'true'); return d; };

function head(doc, g, open, current, { onToggle }) {
  const h = el(doc, 'div', 'tg-head');
  h.setAttribute('role', 'treeitem');
  h.setAttribute('aria-expanded', String(open));
  h.tabIndex = -1;
  h.dataset.key = g.key;
  if (g.label && g.label !== g.key) h.title = g.label;
  const chev = el(doc, 'span', 'tg-chev');
  chev.append(icon(doc, open ? 'chevron-down' : 'chevron', 12));
  h.append(chev, dotFor(doc, g.key), el(doc, 'span', 'tg-key', g.key));
  if (g.required) h.append(el(doc, 'span', 'tag-dim-req', 'required'));
  if (!open && current) h.append(el(doc, 'span', 'tg-current', current));
  h.addEventListener('click', (e) => { if (!e.target.closest?.('input')) onToggle(); });
  return h;
}

function note(doc, text) {
  const p = el(doc, 'p', 'tg-note', text);
  p.setAttribute('role', 'status');
  return p;
}

/**
 * Open the picker for one run. groups: tagGroups(); labels: { known, chosen } or null (flag off).
 * onSetKey(change) / onToggleLabel(label, on) return a promise that rejects when refused: the row goes back.
 * → { el, close }.
 */
export function openTagPicker({ doc, anchor, groups, labels = null, focusKey = null, onSetKey, onToggleLabel, onClose = () => {} }) {
  const shell = openPickerShell({ doc, anchor, mode: 'down', title: 'Tags', className: 'tag-picker', toggle: true, focusBackOnOutside: true, onClose });
  const root = shell.el;
  const cur = new Map(groups.map((g) => [g.key, g.bare ? '' : g.current]));   // key → value | '' (bare) | null
  const chosen = new Set(labels?.chosen || []);
  const known = [...(labels?.known || [])];
  const opened = new Set(groups.filter((g) => g.open).map((g) => g.key));
  if (focusKey) opened.add(focusKey);
  const userOpen = new Map();   // key → boolean once the person toggled it
  let chain = Promise.resolve();
  let focusAfter = null;
  let enterTarget = null;

  const q = el(doc, 'input', 'input lp-search');
  q.type = 'search';
  q.placeholder = labels ? 'Find or create a tag' : 'Find a tag';
  q.setAttribute('aria-label', q.placeholder);
  const list = el(doc, 'div', 'tg-list');
  list.setAttribute('role', 'tree');
  root.append(q, list);

  const runTags = () => [...cur].filter(([, v]) => v != null).map(([k, v]) => (v ? `${k}:${v}` : k));
  const derived = () => groups.map((g) => {
    const v = cur.get(g.key);
    return { ...g, current: v || null, bare: v === '', values: v && !g.values.includes(v) ? [...g.values, v] : g.values };
  });
  const isOpen = (g, forced) => forced || (userOpen.has(g.key) ? userOpen.get(g.key) : opened.has(g.key));

  // What the server last confirmed per key, and a generation per key that a refusal bumps: a change queued before
  // the refusal was computed from a state that never happened, so it is dropped, not sent.
  const confirmed = new Map(cur);
  const gen = new Map();
  const choose = (g, value) => {
    const { change, next } = chooseValue(runTags(), g.key, value);
    const nv = parseTag(next.find((t) => parseTag(t).tag?.key === g.key) || '').tag?.value;
    cur.set(g.key, nv === undefined ? null : nv);
    focusAfter = { kind: 'value', key: g.key, value };
    paint();
    const mine = gen.get(g.key) || 0;
    chain = chain.then(async () => {
      if ((gen.get(g.key) || 0) !== mine) return;
      try {
        await onSetKey(change);
        confirmed.set(g.key, nv === undefined ? null : nv);
      } catch {
        gen.set(g.key, mine + 1);
        cur.set(g.key, confirmed.get(g.key) ?? null);
        paint();
      }
    });
  };
  const toggleLabel = (label, on) => {
    const prior = chosen.has(label);
    if (on) { chosen.add(label); if (!known.includes(label)) known.push(label); } else chosen.delete(label);
    focusAfter = { kind: 'label', label };
    paint();
    chain = chain.then(() => onToggleLabel(label, on)).catch(() => { if (prior) chosen.add(label); else chosen.delete(label); paint(); });
  };

  function paint() {
    const gs = derived();
    const qr = parseTagQuery(q.value, { groups: gs, labels: known, labelsOn: !!labels });
    const text = qr.kind === 'word' ? qr.word : '';
    const nodes = [];
    let first = null;
    const noteNodes = [];
    const showGroup = (g) => {
      if (qr.kind === 'key') return g.key === qr.key;
      if (qr.kind === 'word') return g.key.includes(text) || g.values.some((v) => v.includes(text));
      if (qr.kind === 'unknownKey') return false;
      return true;
    };
    for (const g of gs.filter(showGroup)) {
      const forced = qr.kind === 'key' || (qr.kind === 'word' && !g.key.includes(text));
      const open = isOpen(g, forced);
      nodes.push(head(doc, g, open, g.bare ? g.key : g.current, { onToggle: () => { userOpen.set(g.key, !open); paint(); } }));
      if (!open) continue;
      const box = el(doc, 'div', 'tg-values');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', g.key);
      const vals = g.values.filter((v) => qr.kind !== 'word' || g.key.includes(text) || v.includes(text))
        .filter((v) => qr.kind !== 'key' || !qr.value || v.includes(qr.value));
      const rows = [];
      if (g.bare) rows.push({ label: 'no value', value: null, on: true });
      for (const v of vals) rows.push({ label: v, value: v, on: g.current === v });
      for (const r of rows) {
        const row = el(doc, 'div', 'lp-row tg-val');
        row.setAttribute('role', 'radio');
        row.setAttribute('aria-checked', String(r.on));
        row.tabIndex = -1;
        row.dataset.key = g.key;
        row.dataset.value = r.value ?? '';
        const mark = el(doc, 'span', 'tg-radio');
        mark.setAttribute('aria-hidden', 'true');
        row.append(mark, el(doc, 'span', 'lp-name', r.label));
        row.addEventListener('click', () => choose(g, r.value));
        box.append(row);
        first ||= row;
      }
      nodes.push(box);
    }
    if (qr.kind === 'key' && qr.offer === 'add') {
      const b = el(doc, 'button', 'lp-create', `Add "${qr.value}" to ${qr.key}`);
      b.type = 'button';
      b.addEventListener('click', () => { q.value = ''; const g = gs.find((x) => x.key === qr.key); if (g) choose(g, qr.value); });
      noteNodes.push(b);
      first = b;
    } else if (qr.kind === 'key' && qr.offer === 'notListed') {
      noteNodes.push(note(doc, `"${qr.value}" is not a value of ${qr.key}.`));
    } else if (qr.kind === 'unknownKey') {
      noteNodes.push(note(doc, `No key "${qr.key}". Keys are added in Settings, Tags.`));
      if (qr.near) {
        const b = el(doc, 'button', 'link-btn tg-near', `Did you mean ${qr.near}?`);
        b.type = 'button';
        b.addEventListener('click', () => { q.value = `${qr.near}:${q.value.split(':').slice(1).join(':')}`; paint(); q.focus(); });
        noteNodes.push(b);
      }
    }
    if (labels && qr.kind !== 'key' && qr.kind !== 'unknownKey') {
      const states = new Map([...known].map((l) => [l, chosen.has(l) ? 'all' : 'none']));
      const shown = known.filter((l) => qr.kind !== 'word' || l.includes(text));
      const free = [];
      if (qr.kind === 'word' && qr.create) {
        const b = el(doc, 'button', 'lp-create', `Create "${qr.word}"`);
        b.type = 'button';
        b.addEventListener('click', () => { q.value = ''; toggleLabel(qr.word, true); });
        free.push(b);
        first = shown.some((l) => l.startsWith(qr.word)) ? first : (first || b);
        if (!shown.some((l) => l.startsWith(qr.word))) first = b;
      } else if (qr.kind === 'word' && qr.problem) noteNodes.push(note(doc, qr.problem));
      for (const l of shown) {
        const r = labelRow(doc, l, states.get(l), { counts: false, onToggle: (lab, on) => toggleLabel(lab, on) });
        free.push(r);
        first ||= r;
      }
      if (nodes.length && free.length) nodes.push(el(doc, 'hr', 'tg-sep'));
      nodes.push(...free);
    }
    if (!nodes.length && !noteNodes.length) nodes.push(el(doc, 'p', 'lp-empty', q.value ? 'No tags match.' : 'No tags yet.'));
    enterTarget = first;
    list.replaceChildren(...noteNodes, ...nodes);
    if (focusAfter) {
      const f = focusAfter;
      focusAfter = null;
      const target = f.kind === 'value'
        ? [...list.querySelectorAll('.tg-val')].find((n) => n.dataset.key === f.key && n.dataset.value === (f.value ?? ''))
          || list.querySelector(`.tg-head[data-key="${f.key}"]`)
        : [...list.querySelectorAll('.lp-row[data-label]')].find((n) => n.dataset.label === f.label)?.querySelector('.lp-check');
      target?.focus();
    }
  }

  const focusables = () => [q, ...list.querySelectorAll('.tg-head, .tg-val, .lp-create, .tg-near, .lp-check')];
  const activate = (n) => n.click();
  q.addEventListener('input', paint);
  q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!enterTarget) return;
    if (enterTarget.classList.contains('lp-row') && !enterTarget.classList.contains('tg-val')) enterTarget.querySelector('.lp-check')?.click();
    else enterTarget.click();
  });
  root.addEventListener('keydown', (e) => {
    const t = e.target;
    const items = focusables();
    const i = items.indexOf(t);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (t.classList?.contains('tg-head') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const open = t.getAttribute('aria-expanded') === 'true';
      if (e.key === 'ArrowRight') { if (!open) { userOpen.set(t.dataset.key, true); focusAfter = { kind: 'head', key: t.dataset.key }; paint(); list.querySelector(`.tg-head[data-key="${t.dataset.key}"]`)?.focus(); } else items[i + 1]?.focus(); }
      else if (open) { userOpen.set(t.dataset.key, false); paint(); list.querySelector(`.tg-head[data-key="${t.dataset.key}"]`)?.focus(); }
    } else if (t.classList?.contains('tg-val') && e.key === 'ArrowLeft') {
      e.preventDefault();
      list.querySelector(`.tg-head[data-key="${t.dataset.key}"]`)?.focus();
    } else if ((e.key === ' ' || e.key === 'Enter') && t.matches?.('.tg-head, .tg-val, .tg-near, .lp-create')) {
      e.preventDefault();
      activate(t);
    } else if (e.key === 'Enter' && t.classList?.contains('lp-check')) {
      e.preventDefault();
      t.click();
    }
  });
  paint();
  q.focus();
  if (focusKey) list.querySelector(`.tg-head[data-key="${focusKey}"]`)?.focus();
  return { el: root, close: shell.close };
}

/**
 * Open the Runs list's tag filter. chosen: ['client', 'client:acme', …] (a bare key = any value). labels: { known, chosen } or null.
 * onChange({ tags, labels }) fires after every tick (localStorage only, so it cannot fail). → { el, close }.
 */
export function openTagFilter({ doc, anchor, groups, labels = null, chosen = [], onChange }) {
  const shell = openPickerShell({ doc, anchor, mode: 'down', title: 'Filter by tags', className: 'tag-picker tag-filter', toggle: true, focusBackOnOutside: true });
  const root = shell.el;
  const tags = new Set(chosen);
  const lab = new Set(labels?.chosen || []);
  const userOpen = new Map();
  const list = el(doc, 'div', 'tg-list');
  list.setAttribute('role', 'tree');
  root.append(list);
  const emit = () => onChange({ tags: [...tags], labels: [...lab] });
  const tick = (on, text, onClick) => {
    const b = el(doc, 'input', 'lp-check');
    b.type = 'checkbox';
    b.checked = on;
    if (text) b.setAttribute('aria-label', text);
    b.addEventListener('change', onClick);
    return b;
  };
  function paint() {
    const nodes = [];
    for (const g of groups) {
      const anyOn = tags.has(g.key);
      const has = anyOn || [...tags].some((t) => t.startsWith(`${g.key}:`));
      const open = userOpen.has(g.key) ? userOpen.get(g.key) : has;
      const h = head(doc, g, open, '', { onToggle: () => { userOpen.set(g.key, !open); paint(); } });
      h.prepend(tick(anyOn, `Any ${g.key}`, (e) => { if (e.target.checked) tags.add(g.key); else tags.delete(g.key); emit(); paint(); list.querySelector(`.tg-head[data-key="${g.key}"] .lp-check`)?.focus(); }));
      h.querySelector('.lp-check').addEventListener('click', (e) => e.stopPropagation());
      nodes.push(h);
      if (!open) continue;
      const box = el(doc, 'div', 'tg-values');
      box.setAttribute('role', 'group');
      for (const v of g.values) {
        const t = `${g.key}:${v}`;
        const row = el(doc, 'label', 'lp-row tg-val');
        row.dataset.key = g.key;
        row.dataset.value = v;
        row.append(tick(tags.has(t), t, (e) => { if (e.target.checked) tags.add(t); else tags.delete(t); emit(); }), el(doc, 'span', 'lp-name', v));
        box.append(row);
      }
      nodes.push(box);
    }
    if (labels) {
      const names = [...new Set([...(labels.known || []), ...lab])];
      if (nodes.length && names.length) nodes.push(el(doc, 'hr', 'tg-sep'));
      for (const l of names) {
        nodes.push(labelRow(doc, l, lab.has(l) ? 'all' : 'none', { counts: false, onToggle: (name, on) => { if (on) lab.add(name); else lab.delete(name); emit(); } }));
      }
    }
    if (!nodes.length) nodes.push(el(doc, 'p', 'lp-empty', 'No tags yet.'));
    list.replaceChildren(...nodes);
  }
  const refocusHead = (key) => list.querySelector(`.tg-head[data-key="${key}"]`)?.focus();
  root.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...list.querySelectorAll('.tg-head, .lp-check')];
      const i = items.indexOf(t);
      items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (t.classList?.contains('tg-head') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      const open = t.getAttribute('aria-expanded') === 'true';
      const want = e.key === 'ArrowRight' ? true : e.key === 'ArrowLeft' ? false : !open;
      if (want === open) return;
      userOpen.set(t.dataset.key, want);
      paint();
      refocusHead(t.dataset.key);
    } else if (e.key === 'Enter' && t.classList?.contains('lp-check')) {
      e.preventDefault();
      t.click();
    }
  });
  paint();
  list.querySelector('.lp-check')?.focus();
  return { el: root, close: shell.close };
}
