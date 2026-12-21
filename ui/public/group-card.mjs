// ui/public/group-card.mjs — the group page's card (group card plan, Task 5): the headline with its stage word, time and
// cost at the top right, the help sentence, the line of runs, and one action row. The words come from
// src/shared/run-group-words.mjs (groupCard); the buttons are the existing handlers: the model's verbs go through
// run-status-card.mjs syncActions, the sequence and PR verbs through run-head.mjs groupHead. Classes `gcard-*`.
import { syncActions } from './run-status-card.mjs';
import { paintRunsLine, watchRunsLine } from './runs-line.mjs';
import { paintStatusDot } from './status-dot.mjs';

const el = (doc, tag, cls, text = '') => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const setText = (e, t) => { if (e.textContent !== t) e.textContent = t; };
const setHidden = (e, h) => { if (e.hidden !== h) e.hidden = h; };

// Verbs the model's own buttons carry; every other verb is groupHead's (the sequence answers, Create PR, View PR).
const MODEL_VERBS = new Set(['answer', 'resume', 'start-now', 'cancel', 'retry', 'report']);
// The action row's mark: a status dot per tone (an ask is the 14px blue disc with its "?").
const MARK = Object.freeze({
  asks: { state: 'needs-you', dot: 'ask', symbol: 'question', word: 'Asks you' },
  failed: { state: 'failed', dot: 'red', symbol: 'alert', word: 'Failed' },
  stopped: { state: 'stopped', dot: 'dark-grey', word: 'Stopped' },
  paused: { state: 'paused', dot: 'dark-grey', word: 'Paused' },
  done: { state: 'ready', dot: 'green', word: 'Ready' },
  review: { state: 'in-review', dot: 'green', word: 'In review' },
  merged: { state: 'merged', dot: 'violet', word: 'Merged' },
});

/** The card skeleton, built once per page. */
export function buildGroupCard(doc) {
  const card = el(doc, 'section', 'gcard');
  const body = el(doc, 'div', 'gcard-body');
  const head = el(doc, 'div', 'gcard-head');
  const what = el(doc, 'div', 'gcard-what');
  const hl = el(doc, 'div', 'gcard-hl');
  hl.append(el(doc, 'h2', 'gcard-title'), el(doc, 'span', 'gcard-sub'));
  what.append(hl, el(doc, 'p', 'gcard-help'));
  const stats = el(doc, 'div', 'gcard-stats');
  for (const [k, label] of [['time', 'Time'], ['cost', 'Cost']]) {
    const s = el(doc, 'div', 'gcard-stat');
    s.dataset.stat = k;
    s.append(el(doc, 'span', 'gcard-stat-v'), el(doc, 'span', 'gcard-stat-k', label));
    stats.append(s);
  }
  head.append(what, stats);
  body.append(head, el(doc, 'div', 'gcard-line'));
  const act = el(doc, 'div', 'gcard-act');
  act.hidden = true;
  const text = el(doc, 'div', 'gcard-act-text');
  const info = el(doc, 'div', 'gcard-act-info');
  info.append(el(doc, 'div', 'gcard-act-title'), el(doc, 'div', 'gcard-act-help'), el(doc, 'div', 'gcard-act-why'));
  text.append(el(doc, 'span', 'gcard-act-icon'), info);
  const btns = el(doc, 'div', 'gcard-act-btns');
  const slot = el(doc, 'span', 'rd-pr-slot');
  slot.hidden = true;
  slot.setAttribute('data-needs-git', '');
  const headHost = el(doc, 'span', 'gcard-act-head');
  headHost.append(slot);
  btns.append(el(doc, 'span', 'gcard-act-model'), headHost);
  act.append(text, btns);
  const q = el(doc, 'div', 'gpage-question');
  q.hidden = true;
  card.append(body, act, q);
  return card;
}

/**
 * Paint `gc` (run-group-words groupCard) into `root` (idempotent: the page's hold rule, a live update never moves the card).
 * `opts`: { cost, onAction(verb, btn), paintHead?(acts, slot, head), head (groupHead's result), labels?, plain?, skip? }.
 */
export function paintGroupCard(root, gc, opts = {}) {
  const $ = (s) => root.querySelector(s);
  setText($('.gcard-title'), gc.headline);
  const sub = $('.gcard-sub');
  setText(sub, gc.sub || '');
  setHidden(sub, !gc.sub);
  const help = $('.gcard-help');
  setText(help, gc.help || '');
  setHidden(help, !gc.help);
  const stat = (k, v) => { const s = $(`.gcard-stat[data-stat="${k}"]`); setText(s.querySelector('.gcard-stat-v'), v || ''); setHidden(s, !v); };
  stat('time', gc.time);
  stat('cost', opts.cost);
  setHidden($('.gcard-stats'), !gc.time && !opts.cost);
  root.dataset.tone = gc.tone;
  const lineHost = $('.gcard-line');
  paintRunsLine(lineHost, gc.line);
  if (!lineHost.__watch && lineHost.ownerDocument.defaultView) lineHost.__watch = watchRunsLine(lineHost);
  const act = $('.gcard-act');
  const a = gc.action;
  setHidden(act, !a);
  const modelHost = $('.gcard-act-model');
  const headHost = $('.gcard-act-head');
  const why = $('.gcard-act-why');
  const whyText = (a && a.why) || '';
  setText(why, whyText);
  why.title = whyText;
  setHidden(why, !whyText);
  if (!a) {
    syncActions(modelHost, { actions: [] }, { onAction: opts.onAction });
    if (opts.paintHead && opts.head) opts.paintHead(headHost, $('.rd-pr-slot'), opts.head);
    return;
  }
  // The dot is a child of the 16x22 slot: paintStatusDot owns its element's class and size, so the slot never sizes it.
  const icon = $('.gcard-act-icon');
  if (icon.dataset.tone !== a.icon) {
    icon.dataset.tone = a.icon;
    if (MARK[a.icon]) {
      const dot = icon.ownerDocument.createElement('span');
      paintStatusDot(dot, MARK[a.icon]);
      icon.replaceChildren(dot);
    } else icon.replaceChildren();
  }
  setText($('.gcard-act-title'), a.title || '');
  const ah = $('.gcard-act-help');
  setText(ah, a.help || '');
  setHidden(ah, !a.help);
  const verbs = a.verbs.filter((v) => MODEL_VERBS.has(v));
  syncActions(modelHost, { actions: verbs }, { onAction: opts.onAction, labels: { ...a.labels, ...(opts.labels || {}) }, plain: opts.plain || [], skip: opts.skip || [], small: false });
  if (opts.paintHead && opts.head) opts.paintHead(headHost, $('.rd-pr-slot'), opts.head);
}
