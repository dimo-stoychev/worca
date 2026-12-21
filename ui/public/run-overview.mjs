// ui/public/run-overview.mjs — the run page's Overview cards (run page restyle plan 2): the Progress card's numerals and
// headline (C2), the row that needs you (C4), Now (C6) and Result (C7). The models are pure: the same input gives the
// same output, the input is not changed and no clock is read (`now` comes in). The painters draw through the host's own
// document and repaint in place: an unchanged part keeps its nodes. Runs 6 to 8 mount them; the stylesheet is
// runs/run-overview.css (the `rov-` classes).
import { isSafeHref } from './actions-view.mjs';
import { icon } from './icons.mjs';
import { paintStatusDot } from './status-dot.mjs';
import { openMenu } from './workflows/menu.mjs';
import { RUN_STATES } from '../../src/shared/run-model.mjs';
import { ledgerRows, rowMs } from './graph/run-decor.mjs';

/** A link the page may follow: an in-app route (`#…`) or http(s). */
const okHref = (u) => typeof u === 'string' && (/^#/.test(u) || isSafeHref(u));
/** A whole finite count of at least 0, else 0. */
const countOf = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;
const setText = (el, text) => { const t = String(text ?? ''); if (el.textContent !== t) el.textContent = t; };
const setData = (el, key, v) => {
  const t = String(v ?? '');
  if (!t) { if (key in el.dataset) delete el.dataset[key]; } else if (el.dataset[key] !== t) el.dataset[key] = t;
};
const setHidden = (el, hide) => { if (el.hidden !== !!hide) el.hidden = !!hide; };

// ── C2: the Progress card ───────────────────────────────────────────────────────────────────────────────────────

/** A numeral's text as its parts: digit runs (with `,` and `.` inside) are numbers, every other run, without its
 *  spaces, a unit. "58m 13s" → 58, m, 13, s; "$1,204.50" → $, 1,204.50. */
export function numeralParts(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/(\d(?:[\d,.]*\d)?)|(\D+)/g)) {
    if (m[1]) out.push({ n: m[1] });
    else {
      const u = m[2].replace(/\s+/g, '');
      if (u) out.push({ u });
    }
  }
  return out;
}

/** The Progress card's numerals (D8): Time and Cost, and Changes once the run finished its work. An unknown figure is
 *  left out. `fmt = { duration, usd }` (the page's fmtDuration and fmtUsd). Pure. */
export function progressNums(o, fmt) {
  const x = o || {};
  const out = [];
  const num = (id, label, text, more = {}) => out.push({ id, label, text, title: '', href: '', tick: false, ...more });
  if (x.activeMs != null) num('time', 'Time', fmt.duration(x.activeMs) || '0s', { tick: !!x.ticking });
  if (x.cost != null) num('cost', x.costNote ? `Cost · ${x.costNote}` : 'Cost', fmt.usd(x.cost));
  if (x.changes) num('changes', 'Changes', plural(countOf(x.changes.files), 'file'), { href: String(x.changes.href || '') });
  return out;
}

/** Paint `text` into `dd` as number and unit spans, each digit its own `span.rov-num-d` (the ticking Time gives every
 *  digit the same width, so a new second never moves it); nothing when it already shows that text. */
export function setNumeral(dd, text) {
  if (!dd) return;
  const t = String(text ?? '');
  if (dd.dataset.text === t) return;
  dd.dataset.text = t;
  const doc = dd.ownerDocument;
  dd.replaceChildren(...numeralParts(t).map((p) => {
    const s = doc.createElement('span');
    s.className = p.n != null ? 'rov-num-n' : 'rov-num-u';
    if (p.u != null) s.textContent = p.u;
    else s.append(...[...p.n].map((c) => {
      if (!/\d/.test(c)) return c;
      const d = doc.createElement('span');
      d.className = 'rov-num-d';
      d.textContent = c;
      return d;
    }));
    return s;
  }));
}

/** The Progress card's words: `headline` is the run line's `{ title, sub, href }` (plain words; `href` only when the
 *  sub is a pull request). `state` and `tone` go to the card's dataset. Touches nothing else in the card. */
export function paintRovHeadline(card, { state = '', tone = '', headline = null } = {}) {
  if (!card) return;
  const h = headline || {};
  setData(card, 'state', state);
  setData(card, 'tone', tone);
  const title = card.querySelector('.rov-headline');
  if (title) setText(title, h.title);
  let sub = card.querySelector('.rov-sub');
  if (!sub) return;
  const href = h.href && isSafeHref(String(h.href)) ? String(h.href) : '';
  const tag = href ? 'A' : 'SPAN';
  if (sub.tagName !== tag) {
    const next = card.ownerDocument.createElement(tag.toLowerCase());
    next.className = sub.className;
    sub.replaceWith(next);
    sub = next;
  }
  if (href) {
    if (sub.getAttribute('href') !== href) sub.setAttribute('href', href);
    if (sub.target !== '_blank') sub.target = '_blank';
    if (sub.rel !== 'noopener') sub.rel = 'noopener';
  }
  setText(sub, h.sub);
  setHidden(sub, !h.sub);
}

/** The numerals' `dl.rov-nums`: rebuilt only when the list of id, label, title and href changes; every value goes
 *  through setNumeral (a Changes value inside its `a.rov-num-link`). A ticking Time value is `.rov-time`, the ticker's.
 *  An empty list hides the `dl`. */
export function paintRovNums(card, nums) {
  const dl = card && card.querySelector('.rov-nums');
  if (!dl) return;
  const list = Array.isArray(nums) ? nums : [];
  const doc = dl.ownerDocument;
  const key = JSON.stringify(list.map((n) => [n.id, n.label, n.title || '', n.href || '']));
  if (dl.dataset.key !== key) {
    dl.dataset.key = key;
    dl.replaceChildren(...list.map((n) => {
      const item = doc.createElement('div');
      item.className = 'rov-num';
      item.dataset.num = n.id;
      if (n.title) item.title = n.title;
      const dt = doc.createElement('dt');
      dt.textContent = n.label;
      const dd = doc.createElement('dd');
      dd.className = 'rov-num-v';
      if (n.href && okHref(n.href)) {
        const a = doc.createElement('a');
        a.className = 'rov-num-link';
        a.href = n.href;
        dd.append(a);
      }
      item.append(dt, dd);
      return item;
    }));
  }
  list.forEach((n, i) => {
    const dd = dl.children[i] && dl.children[i].querySelector('.rov-num-v');
    if (!dd) return;
    setNumeral(dd.querySelector(':scope > a.rov-num-link') || dd, n.text);
    dd.classList.toggle('rov-time', n.id === 'time' && !!n.tick);
  });
  setHidden(dl, !list.length);
}

// ── C4: the row that needs you ─────────────────────────────────────────────────────────────────────────────────

/** The dots the Overview's rows draw (the values status-dot.mjs's run marks had; that map left with the old Shaper). */
const OVERVIEW_DOTS = Object.freeze({
  live: Object.freeze({ dot: 'peach', pulse: true, symbol: null }),
  ask: Object.freeze({ dot: 'amber', pulse: false, symbol: 'question' }),
  faint: Object.freeze({ dot: 'grey-ring', pulse: false, symbol: null }),
  failed: Object.freeze({ dot: 'red', pulse: false, symbol: 'alert' }),
});
/** The row's icons: the product's status symbol for a question or a failure, the peach pulsing dot for work under way,
 *  else a 16px glyph (amber for a warning, in the stylesheet). */
const NEED_DOT = Object.freeze({
  ask: Object.freeze({ state: 'needs-you', ...RUN_STATES['needs-you'] }),
  alert: Object.freeze({ state: 'failed', ...RUN_STATES.failed }),
  live: Object.freeze({ state: 'working', ...OVERVIEW_DOTS.live }),
});
const NEED_GLYPH = Object.freeze({ warn: 'warning', info: 'info', pause: 'pause', stop: 'stop-square' });
/** A link the row may draw as an anchor: an in-app route, a path on this server or http(s). Never one with a backslash
 *  or a control character in it: a browser reads `/\x` and `/<tab>/x` as `//x`, another host. */
const linkHref = (u) => {
  const t = typeof u === 'string' ? u.trim() : '';
  return /^(?:#|\/(?!\/)|https?:)/i.test(t) && !/[\\\x00-\x1f\x7f]/.test(t) ? t : '';
};
/** A row control that can take the focus. */
const FOCUSABLE = 'button:not(:disabled), a[href]';
/** host → { key, custom }: the painted need's JSON and its `custom` kind ('' for a plain need). */
const needKeys = new WeakMap();
let needSeq = 0;

/** The row's parts (C1), made when the host lacks them: icon, text (the words and "+N more"), actions, details. */
function needParts(host) {
  const doc = host.ownerDocument;
  const kid = (p, cls) => [...p.children].find((c) => c.classList.contains(cls)) || null;
  const make = (tag, cls) => { const e = doc.createElement(tag); e.className = cls; return e; };
  let ic = kid(host, 'rov-need-ic');
  let tx = kid(host, 'rov-need-tx');
  let acts = kid(host, 'rov-need-acts');
  let details = kid(host, 'rov-need-details');
  if (!ic || !tx || !acts || !details) {
    if (!ic) ic = make('span', 'rov-need-ic');
    if (!tx) { tx = make('div', 'rov-need-tx'); tx.setAttribute('role', 'status'); }
    if (!acts) acts = make('div', 'rov-need-acts');
    if (!details) { details = make('div', 'rov-need-details'); details.hidden = true; }
    host.append(ic, tx, acts, details);
  }
  let text = kid(tx, 'rov-need-text');
  let more = kid(tx, 'rov-need-more');
  if (!text || !more) {
    if (!text) text = make('span', 'rov-need-text');
    if (!more) more = make('span', 'rov-need-more');
    tx.append(text, more);
  }
  if (!details.id) details.id = `rov-need-details-${++needSeq}`;
  return { ic, text, more, acts, details };
}

/** What Details opens: the scope line's list (h.scopeDetails) or a list of plain items. */
function detailsBody(doc, details, h) {
  if (!details) return null;
  if (details.kind === 'scope') return typeof h.scopeDetails === 'function' ? h.scopeDetails(details.scope) : null;
  const ul = doc.createElement('ul');
  for (const item of Array.isArray(details.items) ? details.items : []) {
    const li = doc.createElement('li');
    li.textContent = String(item ?? '');
    ul.append(li);
  }
  return ul;
}

/** One action's control. `primary` says whether it may wear the row's one primary look. */
function needControl(doc, a, { need, h, row, primary }) {
  const act = (id, el, action) => { if (typeof h.onAct === 'function') h.onAct(id, el, action, row); };
  const label = (el) => { const t = doc.createElement('span'); t.textContent = a.label; el.append(t); return el; };
  const common = (el) => {
    el.dataset.act = a.id;
    if (a.title) el.title = a.title;
    if (a.minLevel) el.dataset.minLevel = a.minLevel;
    if (a.disabled) { if (el.tagName === 'A') el.setAttribute('aria-disabled', 'true'); else el.disabled = true; }
    return el;
  };
  const button = (cls) => { const b = doc.createElement('button'); b.type = 'button'; b.className = cls; return b; };
  if (a.kind === 'link' || a.kind === 'chev') {
    const href = a.id === 'details' ? '' : linkHref(a.href) || linkHref(typeof h.hrefOf === 'function' ? h.hrefOf(a) : '');
    let el;
    if (href) {
      el = doc.createElement('a');
      el.className = 'rov-link';
      el.setAttribute('href', href);
      if (a.download) el.setAttribute('download', a.download);
    } else el = button('link-btn rov-link');
    label(el);
    if (a.kind === 'chev') el.append(icon(doc, 'chevron', 14));
    common(el);
    if (a.id === 'details') {
      const details = row.details;
      el.setAttribute('aria-expanded', 'false');
      el.setAttribute('aria-controls', details.id);
      el.addEventListener('click', () => {
        if (el.disabled) return;
        const open = details.hidden;
        if (open) { const body = detailsBody(doc, need.details, h); details.replaceChildren(...(body ? [body] : [])); }
        details.hidden = !open;
        el.setAttribute('aria-expanded', String(open));
      });
    } else if (!href) el.addEventListener('click', () => { if (!el.disabled) act(a.id, el, a); });
    return el;
  }
  if (a.kind === 'switch') {
    const wrap = doc.createElement('label');
    wrap.className = 'rov-watch';
    const sw = button(a.checked ? 'switch on' : 'switch');
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(!!a.checked));
    sw.setAttribute('aria-label', 'Watch this pull request');
    common(sw);
    sw.addEventListener('click', () => { if (!sw.disabled) act(a.id, sw, a); });
    const t = doc.createElement('span');
    t.textContent = a.label;
    wrap.append(t, sw);
    return wrap;
  }
  if (a.kind === 'split') {
    const main = common(label(button(primary ? 'btn btn-primary' : 'btn')));
    main.addEventListener('click', () => { if (!main.disabled) act(a.id, main, a); });
    const caret = button(primary ? 'btn btn-icon btn-primary' : 'btn btn-icon');
    caret.dataset.act = `${a.id}-more`;
    caret.setAttribute('aria-haspopup', 'menu');
    caret.setAttribute('aria-expanded', 'false');
    caret.setAttribute('aria-label', a.menuLabel);
    if (a.disabled) caret.disabled = true;
    caret.append(icon(doc, 'chevron-down', 16));
    // The head's way (app.js onHeadMenu): fixed in <body>, a pick runs the item's action on the main half.
    caret.addEventListener('click', () => {
      if (caret.disabled) return;
      openMenu({ doc, anchor: caret, align: 'end', label: a.menuLabel,
        items: (Array.isArray(a.menu) ? a.menu : []).map((it) => ({ label: it.label, icon: it.icon, onSelect: () => act(it.id, main, it) })) });
    });
    const split = doc.createElement('span');
    split.className = 'btn-split mini';
    if (a.minLevel) split.dataset.minLevel = a.minLevel;
    split.append(main, caret);
    return split;
  }
  const el = common(label(button(a.kind === 'primary' && primary ? 'btn btn-primary' : 'btn')));
  el.addEventListener('click', () => { if (!el.disabled) act(a.id, el, a); });
  return el;
}

/**
 * Paint the row that needs you (`div.rov-need`) for `need` (run-needs.mjs runNeed), or hide it for null (children kept).
 * The row is rebuilt only when the need changes, so a busy or focused control stays (I2); a rebuild closes and empties
 * the details and gives the focus back to the enabled control with the same data-act (else the row's first enabled
 * one), when it was in the row. A custom need's words and actions are `h.custom`'s, called on every paint before the
 * focus goes back: the painter writes nothing in those two hosts, but empties them (words, title, controls) when the
 * need before was not of the same custom kind, so no plain need's words or working buttons stay under the custom's.
 * `h = { onAct(id, el, action, row), custom(need, textEl, actsEl), scopeDetails(scope) → Node, hrefOf(action) → string }`.
 */
export function paintRovNeed(host, need, h = {}) {
  if (!host) return;
  if (!need) {
    setHidden(host, true);
    if ('need' in host.dataset) delete host.dataset.need;
    return;
  }
  const doc = host.ownerDocument;
  const p = needParts(host);
  setHidden(host, false);
  setData(host, 'need', need.id);
  const key = JSON.stringify(need);
  const was = needKeys.get(host);
  let back = null;   // after a rebuild: the element that had the focus in the row, and its data-act
  if (!was || was.key !== key) {
    needKeys.set(host, { key, custom: need.custom || '' });
    const active = doc.activeElement;
    const inside = !!active && active !== host && host.contains(active);
    if (inside) back = { active, act: ((active.closest('[data-act]') || {}).dataset || {}).act || '' };
    host.toggleAttribute('data-one-line', !!need.oneLine);
    setData(p.ic, 'icon', need.icon);
    if (NEED_DOT[need.icon]) {
      const dot = doc.createElement('span');
      paintStatusDot(dot, NEED_DOT[need.icon]);
      p.ic.replaceChildren(dot);
    } else p.ic.replaceChildren(icon(doc, NEED_GLYPH[need.icon] || 'info', 16));
    setText(p.more, need.more);
    setHidden(p.more, !need.more);
    p.details.replaceChildren();
    setHidden(p.details, true);
    if (!need.custom) {
      setText(p.text, need.text);
      const title = need.oneLine ? String(need.text ?? '') : String(need.title ?? '');
      if (title) p.text.title = title; else p.text.removeAttribute('title');
      const row = { details: p.details };
      let primary = need.id !== 'question';   // the question card keeps the one primary (S12)
      p.acts.replaceChildren(...(Array.isArray(need.actions) ? need.actions : []).map((a) => {
        const mine = primary && (a.kind === 'primary' || a.kind === 'split');
        if (mine) primary = false;
        return needControl(doc, a, { need, h, row, primary: mine });
      }));
    } else if ((was ? was.custom : '') !== need.custom) {
      p.text.textContent = '';
      p.text.removeAttribute('title');
      p.acts.replaceChildren();
    }
  }
  if (need.custom && typeof h.custom === 'function') h.custom(need, p.text, p.acts);
  if (back && !back.active.isConnected) {
    const to = (back.act && [...host.querySelectorAll('[data-act]')].find((el) => el.dataset.act === back.act && el.matches(FOCUSABLE)))
      || p.acts.querySelector(FOCUSABLE);
    if (to) to.focus();
  }
}

// ── C6: Now ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Node kinds that do work (run-glance's WORK_KINDS); a node missing from the stepper counts as an agent. */
const WORK_KINDS = new Set(['agent', 'script']);
const LIVE_STATUS = new Set(['starting', 'running']);
const PARKED_STATUS = new Set(['paused', 'pausing', 'interrupted']);
const MARK_WORD = Object.freeze({ run: '', ask: 'Asking', paused: 'Paused', failed: 'Failed', stopped: 'Stopped' });
const MARK_DOT = Object.freeze({ run: 'live', ask: 'ask', paused: 'faint', failed: 'failed', stopped: 'faint' });

function nodesOf(stepper) {
  const map = new Map();
  const nodes = stepper && stepper.graph && Array.isArray(stepper.graph.nodes) ? stepper.graph.nodes : [];
  for (const n of nodes) if (n && n.id) map.set(n.id, n);
  return map;
}
const ordinalOf = (r) => Number(r.ordinal ?? r.cycle) || 0;

/**
 * A step's own time (D9): its rows of the highest ordinal (a task row carries its parent's ordinal), grouped by
 * `phaseOrdinal` (rows without one are one group); a group counts its longest row, the step is the sum of its groups.
 * Rows that ran side by side are never added up. Pure: `now` comes in.
 */
export function stepRunMs(steps, nodeId, now, live) {
  const rows = ledgerRows({ steps }).filter((r) => r.nodeId === nodeId);
  if (!rows.length) return 0;
  const top = Math.max(...rows.map(ordinalOf));
  const groups = new Map();
  for (const r of rows) {
    if (ordinalOf(r) !== top) continue;
    const k = r.phaseOrdinal == null ? '' : String(r.phaseOrdinal);
    groups.set(k, Math.max(groups.get(k) || 0, rowMs(r, now, live)));
  }
  let sum = 0;
  for (const ms of groups.values()) sum += ms;
  return sum;
}

/**
 * The Now card (D9, D10): the executions in flight, one row per task, or where a parked or ended run stopped. Hidden
 * once the run finished its work (Result shows instead). `run = { steps, stepper, active, pendingQuestion, status }`,
 * `o = { state, models, now, roles, setup }`. `now` is required and non-zero: without it a live row's time reads the
 * clock (`rowMs` falls back to `Date.now()`). Pure, given `now`.
 * @returns {{hidden:boolean, title:string, countText:string, live:boolean, step:object|null, rows:object[], roles:object|null, empty:string}}
 */
export function nowModel(run, o = {}) {
  const r = run || {};
  const status = String(r.status || '');
  const state = String(o.state || '');
  const models = o.models || {};
  const now = o.now;
  const roles = o.roles || null;
  const setup = o.setup || {};
  const base = { hidden: false, title: 'Now', countText: '', live: false, step: null, rows: [], roles, empty: '' };
  if (status === 'done') return { ...base, hidden: true };
  const failed = status === 'error' || (!status && state === 'failed');
  const stopped = status === 'stopped' || (!status && state === 'stopped');
  const parked = PARKED_STATUS.has(status) || (!status && state === 'paused');
  const pq = r.pendingQuestion || null;
  const live = LIVE_STATUS.has(status) && !pq;
  // The rows' clocks: a draining (pausing) run's rows still run; an interrupted run's runningSince is stale.
  const clock = live || status === 'pausing';
  const nodes = nodesOf(r.stepper);
  const steps = Array.isArray(r.steps) ? r.steps : [];
  const work = ledgerRows(r).filter((x) => {
    const n = nodes.get(x.nodeId);
    return (!n || WORK_KINDS.has(n.kind || 'agent')) && !/^role-/.test(String(x.taskId || ''));
  });
  let listed;
  if (failed || stopped || parked) {
    const top = new Map();
    for (const x of work) top.set(x.nodeId, Math.max(top.get(x.nodeId) || 0, ordinalOf(x)));
    listed = work.filter((x) => ordinalOf(x) === top.get(x.nodeId) && x.status !== 'done');
    if (failed) listed = [...listed.filter((x) => x.status === 'error'), ...listed.filter((x) => x.status !== 'error')];
  } else listed = work.filter((x) => x.status === 'start');
  const label = (id) => { const n = nodes.get(id); return String((n && (n.label || n.key)) || id || ''); };
  const model = (id) => String(models[id] || '');
  const ms = new Map();
  const timeOf = (id) => { if (!ms.has(id)) ms.set(id, stepRunMs(steps, id, now, clock)); return ms.get(id); };
  // A held gate: its node has no row in flight, so the ask gets a row of its own.
  const asked = pq && pq.nodeId && !failed && !stopped && !parked && !listed.some((x) => x.nodeId === pq.nodeId) ? String(pq.nodeId) : '';
  const all = [...listed, ...(asked ? [{ key: `ask:${asked}`, nodeId: asked, added: true }] : [])];
  if (!all.length && (failed || stopped || parked)) return { ...base, hidden: true };
  const one = all.length > 0 && all.every((x) => x.nodeId === all[0].nodeId);
  const form = !all.length ? 0 : one && all.every((x) => !x.added && x.title) ? 1 : one ? 2 : 3;
  let marked = new Set();
  if (pq && !failed && !stopped && !parked) {
    let hit = all.filter((x) => pq.executionId && x.executionId === pq.executionId);
    if (!hit.length && pq.nodeId) hit = all.filter((x) => x.nodeId === pq.nodeId);
    if (!hit.length && !pq.nodeId) hit = all;
    marked = new Set(hit);
  }
  const markOf = (x) => {
    if (failed) return x.status === 'error' ? 'failed' : 'stopped';
    if (stopped) return 'stopped';
    if (parked) return 'paused';
    return marked.has(x) ? 'ask' : 'run';
  };
  const rows = all.map((x) => {
    const mark = markOf(x);
    const title = x.added ? '' : String(x.title || '');
    const row = { key: String(x.key || x.executionId), nodeId: String(x.nodeId || ''), title, sub: '', ms: null, mark, word: MARK_WORD[mark] };
    if (form === 1) return row;
    if (form === 2) return { ...row, title: label(x.nodeId), sub: model(x.nodeId), ms: timeOf(x.nodeId) };
    return { ...row, title: label(x.nodeId), sub: [title, model(x.nodeId)].filter(Boolean).join(' · '), ms: timeOf(x.nodeId) };
  });
  const n = listed.length;
  const countText = failed || stopped || !n ? '' : `${n} ${n === 1 ? 'agent' : 'agents'}`;
  const step = form === 1 ? { nodeId: String(all[0].nodeId), label: label(all[0].nodeId), model: model(all[0].nodeId), ms: timeOf(all[0].nodeId) } : null;
  const noRoles = !roles || (!(Array.isArray(roles.rows) && roles.rows.length) && !roles.refine);
  let empty = '';
  if (!rows.length && noRoles && !failed && !stopped && !parked) {
    if (status === 'starting' || state === 'starting') empty = setup.workMode === 'folder' ? 'Copying the folder' : setup.workMode === 'none' ? '' : 'Setting up the worktree';
    else if (setup.preflight) empty = setup.stage ? `Preflight · ${setup.stage}` : 'Preflight';
    else empty = 'Between steps';
  }
  return { ...base, title: failed || stopped ? 'Where it stopped' : parked ? 'Paused here' : 'Now', countText, live, step, rows, empty };
}

/** The Now card's parts (C1), made when the card lacks them. */
function nowParts(card) {
  const doc = card.ownerDocument;
  const make = (tag, cls, parent) => { const e = doc.createElement(tag); e.className = cls; parent.append(e); return e; };
  let head = card.querySelector(':scope > .rov-card-head');
  if (!head) { head = doc.createElement('header'); head.className = 'rov-card-head'; card.prepend(head); }
  const title = head.querySelector('.rov-title') || make('h2', 'rov-title', head);
  const count = head.querySelector('.rov-count') || make('span', 'rov-count', head);
  const step = card.querySelector(':scope > .rov-step') || make('div', 'rov-step', card);
  const name = step.querySelector('.rov-step-name') || make('span', 'rov-step-name', step);
  const model = step.querySelector('.rov-step-model') || make('span', 'rov-step-model', step);
  const time = step.querySelector('.rov-step-time') || make('span', 'rov-step-time', step);
  const rows = card.querySelector(':scope > .rov-rows') || make('ul', 'rov-rows', card);
  const empty = card.querySelector(':scope > .rov-empty') || make('p', 'rov-empty', card);
  return { title, count, step, name, model, time, rows, empty };
}
const nowKeys = new WeakMap();
const dotSpan = (doc, m) => { const s = doc.createElement('span'); paintStatusDot(s, m); return s; };
const setStepTime = (el, on, nodeId) => { if (on) setData(el, 'stepTime', nodeId); else if ('stepTime' in el.dataset) delete el.dataset.stepTime; };

/**
 * Paint the Now card from nowModel. Rebuilt only when the model without its ms values changes; every time text is
 * written on every paint. A time element carries `data-step-time="<nodeId>"` (the ticker's) only while the model is live.
 * `fmt = { duration }` (the page's fmtDuration).
 */
export function paintRovNow(card, model, fmt) {
  if (!card) return;
  if (!model || model.hidden) { setHidden(card, true); return; }
  setHidden(card, false);
  const doc = card.ownerDocument;
  const p = nowParts(card);
  const live = !!model.live;
  const key = JSON.stringify({ ...model, step: model.step ? { ...model.step, ms: 0 } : null,
    rows: model.rows.map((r) => ({ ...r, ms: r.ms == null ? null : 0 })) });
  if (nowKeys.get(card) !== key) {
    nowKeys.set(card, key);
    setText(p.title, model.title);
    setText(p.count, model.countText);
    setHidden(p.count, !model.countText);
    setHidden(p.step, !model.step);
    if (model.step) {
      setText(p.name, model.step.label);
      setText(p.model, model.step.model);
      setHidden(p.model, !model.step.model);
      setStepTime(p.time, live, model.step.nodeId);
    }
    const items = model.rows.map((r) => {
      const li = doc.createElement('li');
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'row-btn rov-row';
      b.dataset.rdTab = 'workflow';
      const dot = OVERVIEW_DOTS[MARK_DOT[r.mark]] || OVERVIEW_DOTS.faint;
      b.append(dotSpan(doc, { state: r.mark, ...dot, pulse: dot.pulse && live, word: r.word || 'Running' }));
      const tx = doc.createElement('span');
      tx.className = 'rov-row-tx';
      const t = doc.createElement('span');
      t.className = 'rov-row-title';
      t.textContent = r.title;
      tx.append(t);
      if (r.sub) {
        const s = doc.createElement('span');
        s.className = 'rov-row-sub';
        s.textContent = r.sub;
        tx.append(s);
      }
      b.append(tx);
      if (r.ms != null) {
        const time = doc.createElement('span');
        time.className = 'rov-row-time';
        setStepTime(time, live, r.nodeId);
        b.append(time);
      }
      if (r.word) {
        const w = doc.createElement('span');
        w.className = 'rov-row-word';
        w.textContent = r.word;
        b.append(w);
      }
      b.append(icon(doc, 'chevron', 16, 'ic rov-row-chev'));
      li.append(b);
      return li;
    });
    const roles = model.roles || null;
    if (roles && roles.refine) {
      const li = doc.createElement('li');
      li.className = 'rov-role rov-refine';
      li.textContent = roles.refine;
      items.push(li);
    }
    for (const x of roles && Array.isArray(roles.rows) ? roles.rows : []) {
      const li = doc.createElement('li');
      li.className = 'rov-role';
      li.append(dotSpan(doc, x.live ? { state: 'live', ...OVERVIEW_DOTS.live } : { state: 'waiting', ...OVERVIEW_DOTS.faint }));
      const l = doc.createElement('span');
      l.className = 'rov-role-label';
      l.textContent = x.label;
      const s = doc.createElement('span');
      s.className = 'rov-role-state';
      s.textContent = x.state;
      li.append(l, s);
      items.push(li);
    }
    p.rows.replaceChildren(...items);
    setHidden(p.rows, !items.length);
    setText(p.empty, model.empty);
    setHidden(p.empty, !model.empty);
  }
  // The times, on every paint (a tick changes only these).
  if (model.step) setText(p.time, fmt.duration(model.step.ms));
  model.rows.forEach((r, i) => {
    if (r.ms == null) return;
    const time = p.rows.children[i] && p.rows.children[i].querySelector('.rov-row-time');
    if (time) setText(time, fmt.duration(r.ms));
  });
}

// ── C7: Result ──────────────────────────────────────────────────────────────────────────────────────────────────

const NUM = new Intl.NumberFormat('en-US');

/**
 * The Result card (D11): the review's verdict, the tasks done, the files changed and the artifacts, for a run that
 * finished its work. `o = { done, checks, tasksDone, files: { n, added, removed } | null, folderFiles, artifacts,
 * artifactsLevel }`. Each row opens its tab (`tab`); the verdict opens nothing, and shows only for a `checks` that is a
 * finite number of 0 or more (null, or anything else, is no review: no verdict). Pure.
 */
export function resultModel(o = {}) {
  const x = o || {};
  const rows = [];
  const add = (id, icon, text, more = {}) => rows.push({ id, icon, tone: '', text, chip: '', chipTone: '', added: '', removed: '', tab: '',
    minLevel: '', ...more });
  if (Number.isFinite(x.checks) && x.checks >= 0) {
    const n = countOf(x.checks);
    if (!n) add('verdict', 'shield', 'No blocking issues flagged', { tone: 'green', chip: 'Clean', chipTone: 'clean' });
    else add('verdict', 'warning', n === 1 ? '1 thing to check' : `${n} things to check`, { tone: 'amber', chip: String(n), chipTone: 'warn' });
  }
  const tasks = countOf(x.tasksDone);
  if (tasks) add('tasks', 'tasks', tasks === 1 ? '1 task done' : `${tasks} tasks done`, { tab: 'workflow' });
  if (x.files) {
    add('files', 'file', `${plural(countOf(x.files.n), 'file')} changed`,
      { added: `+${NUM.format(countOf(x.files.added))}`, removed: `−${NUM.format(countOf(x.files.removed))}`, tab: 'diff' });
  }
  if (x.folderFiles != null) add('folder', 'file', `${plural(countOf(x.folderFiles), 'file')} changed`, { tab: 'changes' });
  const artifacts = countOf(x.artifacts);
  if (artifacts) add('artifacts', 'cube', plural(artifacts, 'artifact'), { tab: 'artifacts', minLevel: String(x.artifactsLevel || '') });
  return { hidden: !x.done, rows };
}

const resultKeys = new WeakMap();

/** Paint the Result card from resultModel: title "Result"; rows are Row buttons into their tab, the verdict a plain row
 *  with the product's chip. Rebuilt only when the model changes. */
export function paintRovResult(card, model) {
  if (!card) return;
  if (!model || model.hidden) { setHidden(card, true); return; }
  setHidden(card, false);
  const key = JSON.stringify(model);
  if (resultKeys.get(card) === key) return;
  resultKeys.set(card, key);
  const doc = card.ownerDocument;
  let head = card.querySelector(':scope > .rov-card-head');
  if (!head) { head = doc.createElement('header'); head.className = 'rov-card-head'; card.prepend(head); }
  let title = head.querySelector('.rov-title');
  if (!title) { title = doc.createElement('h2'); title.className = 'rov-title'; head.append(title); }
  setText(title, 'Result');
  let list = card.querySelector(':scope > .rov-rows');
  if (!list) { list = doc.createElement('ul'); list.className = 'rov-rows'; card.append(list); }
  list.replaceChildren(...model.rows.map((r) => {
    const li = doc.createElement('li');
    const el = doc.createElement(r.tab ? 'button' : 'div');
    if (r.tab) { el.type = 'button'; el.className = 'row-btn rov-row'; el.dataset.rdTab = r.tab; } else el.className = 'rov-row';
    if (r.minLevel) el.dataset.minLevel = r.minLevel;
    const ic = icon(doc, r.icon, 16, 'ic rov-row-ic');
    if (r.tone) ic.dataset.tone = r.tone;
    const tx = doc.createElement('span');
    tx.className = 'rov-row-tx';
    const t = doc.createElement('span');
    t.className = 'rov-row-title';
    t.textContent = r.text;
    tx.append(t);
    el.append(ic, tx);
    if (r.chip) {
      const chip = doc.createElement('span');
      chip.className = `hd-ov-chip ${r.chipTone}`;
      chip.textContent = r.chip;
      el.append(chip);
    }
    if (r.added || r.removed) {
      const end = doc.createElement('span');
      end.className = 'rov-row-end';
      const a = doc.createElement('span');
      a.className = 'rov-row-add';
      a.textContent = r.added;
      const d = doc.createElement('span');
      d.className = 'rov-row-del';
      d.textContent = r.removed;
      end.append(a, d);
      el.append(end);
    }
    if (r.tab) el.append(icon(doc, 'chevron', 16, 'ic rov-row-chev'));
    li.append(el);
    return li;
  }));
}
