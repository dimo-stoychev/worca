// ui/public/schedules-view.mjs
// The Schedules page: one page drawn from pageModel (scheduled-runs/schedule-model.mjs). A live headline, the "Any
// day" month calendar, Needs you, At a time, One after another and Done (what already ran, newest first, 40 rows and
// a Load more for the next 40). Rows open in place; the hash names the open row (#schedules/t:<ticketId>,
// #schedules/s:<scheduleId>, scheduled-runs/schedule-links.mjs). app.js owns routing and the WebSocket; this module
// owns the hosts it is given.
//
//   const view = createSchedulesView({ host, headlineEl, dayBtn, msgEl, deps });
//   view.load()          fetch + paint (view entry, `schedules-changed`)
//   view.loadFeed()      the notices only (`notification`, `notifications-changed`)
//   view.show(route)     route = parseScheduleParam(param): go to Done, open one row after the next load()
//   view.upcoming(ms)    tickets due within `ms` — the Running view's Scheduled group
//   view.chains()        the server's live after-ticket chains (last load())
//   view.tickets() / noteTicket(t) / forgetTicket(id)   every ticket; upsert one by id; drop one
//   view.repaint()       redraw from the loaded data (state.runGroups changed)
//   view.destroy()       stop the minute timer and the calendar's outside-click listener

import { browserTimeZone } from './schedule-sheet.mjs';
import { splitMessage } from './feedback.mjs';
import { actionError, httpError } from './action-errors.mjs';
import { setRunButton } from './icons.mjs';
import { makeButton } from './button.mjs';
import { pageModel, calendarRange } from './scheduled-runs/schedule-model.mjs';
import { inWords, dayTitle, timeOf, headline, runningWords, SCHEDULE_EXAMPLES } from './scheduled-runs/schedule-words.mjs';
import { scheduleHref } from './scheduled-runs/schedule-links.mjs';
import { paintCalendar, focusCalendar } from './scheduled-runs/schedule-calendar.mjs';

export { plainFeedMessage } from './scheduled-runs/schedule-words.mjs';

const TICK_MS = 30_000;
/** Done shows this many rows, and Load more adds as many. */
const DONE_PAGE = 40;
/** The newest past starts every load reads: Done's first pages. */
const HISTORY_LIMIT = 200;
/** The most starts one GET /api/schedules/history answers (src/core/schedule-history.mjs): a longer list is read in pages. */
const HISTORY_PAGE = 500;
/** The most past starts the calendar reads for its month (a busy month's oldest days then have no marks). */
const RANGE_CAP = 10_000;
const MORE_KEY = 'more:done';
const DONE_HEAD = '#sx-done .sx-part h2';
const PARTS = { needs: 'Needs you', timed: 'At a time', chains: 'One after another', done: 'Done' };
const ICON = {
  repeat: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3l3 3-3 3"></path><path d="M4 11V9a3 3 0 0 1 3-3h13"></path><path d="M7 21l-3-3 3-3"></path><path d="M20 13v2a3 3 0 0 1-3 3H4"></path></svg>',
  chev: '<svg class="sx-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>',
  plus: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>',
  // A line's head marks: the ring of a run that works (a grey track, an ink arc) and the clock of a start time.
  live: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle class="sx-live-track" cx="8" cy="8" r="6" stroke-width="2.5"></circle><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="14 37.7" transform="rotate(-90 8 8)"></circle></svg>',
  clock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>',
};
/** A line head's mark: its class and its drawing (none for the dots). */
const MARKS = { live: ['sx-live-dot', ICON.live], time: ['sx-time-mark', ICON.clock], bad: ['sx-bad-dot', null], done: ['sx-done-dot', null], wait: ['sx-wait-dot', null] };

/** A constant SVG string from ICON as a node, parsed as XML. */
function svgIcon(markup) {
  const doc = new DOMParser().parseFromString(markup.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '), 'image/svg+xml');
  return document.importNode(doc.documentElement, true);
}

function h(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'icon') node.append(svgIcon(v));
    else if (k === 'hidden') node.hidden = !!v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid != null) node.append(kid);
  return node;
}

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw httpError(res, data);
  return data;
}

/** The link a row key stands for: `s:<id>` (or a day view's `s:<id>@<ms>`) a series, `t:<id>` a ticket. */
function hrefOfKey(key) {
  const m = /^([ts]):([^@]+)/.exec(String(key || ''));
  if (!m) return scheduleHref({});
  return scheduleHref(m[1] === 's' ? { scheduleId: m[2] } : { ticketId: m[2] });
}

/**
 * @param {object} o
 * @param {HTMLElement} o.host        the page body (#schedules-page): the calendar aside and the timetable go in here
 * @param {HTMLElement} [o.headlineEl] the page's headline (#schedules-headline, an h2: the top bar's h1 names the page)
 * @param {HTMLElement} [o.dayBtn]     the "Any day" button (#schedules-day)
 * @param {HTMLElement} [o.msgEl]      a .form-msg line for load errors
 * @param {object} o.deps  { confirmModal, notify, targetLabel, workflowLabel, onCounts, openRun, personLabel, personShown,
 *   personIni, labelResumeTarget, groupHrefOf, gitOn, projectLabel, runGroups, openExample, editSeries, changeTicket }
 */
export function createSchedulesView({ host, headlineEl = null, dayBtn = null, msgEl = null, deps }) {
  const tz = browserTimeZone();
  const data = {
    schedules: [], tickets: [], chains: [], stoppedChains: [], starts: [], startsEnd: true, monthStarts: null, feed: [], problems: [], counts: {},
    defaults: { graceMin: 360, ifMissed: 'run', maxFailures: 3 }, loaded: false,
  };
  const ui = { openKey: null, doneLimit: DONE_PAGE, toDone: false, day: null, calOpen: false, pendingOpen: null, details: new Set() };
  const notes = new Map();
  const busy = new Set();
  let last = null;   // the last pageModel
  let focusOwed = null;   // a focus spot whose control was disabled (held) when it was rebuilt
  let timer = null;
  let destroyed = false;

  const win = () => document.defaultView || globalThis;
  const replaceHash = (hash) => { try { win().history.replaceState(null, '', hash); } catch { /* no history */ } };
  const shown = () => {
    const section = host && host.closest ? host.closest('section.view') : null;
    return !section || !section.classList.contains('hidden');
  };

  // #555: an action's result is a toast through deps.notify; 'err-inline' (what load()/loadFeed() report) stays on msgEl.
  const say = (text, kind = '') => {
    if (kind && kind !== 'err-inline' && text && deps.notify) { deps.notify({ tone: kind, ...splitMessage(text) }); text = ''; kind = ''; }
    if (kind === 'err-inline') kind = 'err';
    if (msgEl) { msgEl.textContent = text || ''; msgEl.className = `form-msg${kind ? ` ${kind}` : ''}`; }
  };

  /** `what` completes "Could not …" (D8): the failure toast then names the action and the next step. Resolves true when
   *  `fn` succeeded. The list reloads either way. */
  async function act(fn, okText = '', what = '') {
    say('');
    let ok = false;
    try { await fn(); ok = true; if (okText) say(okText, 'ok'); }
    catch (err) {
      if (what && deps.notify) deps.notify(actionError(what, err));
      else say(err.message, 'err');
    }
    await load();
    return ok;
  }

  // #1482: one click, one run or one skip. An action whose request is in flight keeps its item's buttons disabled until
  // the request and the reload after it finish — across repaints too (the server's schedules-changed event reloads the
  // list mid-request) — and a click meanwhile is ignored. A local server finishes before a double click's second click
  // lands, so that click (`detail` 2+, the browser's count of a double click's clicks) is ignored as well.
  async function holdAct(e, key, run) {
    if (e.detail > 1 || busy.has(key)) return;
    busy.add(key);
    if (e.currentTarget && e.currentTarget.setAttribute) e.currentTarget.setAttribute('aria-busy', 'true');
    paint();
    try { await run(); } finally { busy.delete(key); paint(); }
  }
  const holdKey = (act, id) => `${act}:${id}`;
  /** Every in-flight action of one item holds all of that item's buttons. */
  const itemBusy = (id) => [...busy].some((k) => k.slice(k.indexOf(':') + 1) === id);

  // ── the actions ───────────────────────────────────────────────────────────────────────────────────────────────
  /** Run-now (or start-anyway) answered 200 for a run that did NOT start: `failed` at its fire, or `skipped` (a fire-time
   *  rule refused it, or a resume's run is no longer paused). Either is an error, with the server's reason. */
  const didNotStart = (out) => !!out && (out.status === 'failed' || out.status === 'skipped');
  async function runTicket(t) {
    const out = await api('POST', `/api/schedules/${t.id}/run-now`);
    if (didNotStart(out)) throw new Error(out.failReason || 'The run could not be started.');
    if (out.status === 'fired' && deps.openRun) deps.openRun(out.resume ? { runId: out.runId, pipelineId: out.pipelineId } : { runId: out.runId });
  }
  async function runSeries(id) {
    const out = await api('POST', `/api/schedules/${id}/run-now`);
    if (didNotStart(out)) throw new Error(out.failReason || 'The run could not be started.');
  }

  /** Today's Cancel flow (the waiting runs it strands, then a confirm). Resolves true when the person confirmed. The same
   *  sentence and cap as app.js's afterDependentsNote (the Archive note). The read is async and no modal is up yet: the
   *  caller holds the button through holdAct (its item's buttons repaint disabled), or a second click sends a second DELETE. */
  async function confirmCancel(t) {
    let note = '';
    try {
      const d = await api('GET', `/api/schedules/dependents?ticketId=${encodeURIComponent(t.id)}`);
      const waiting = Array.isArray(d && d.dependents) ? d.dependents : [];
      if (waiting.length) {
        const names = waiting.slice(0, 4).map((x) => `“${x.title || 'Scheduled run'}”`).join(', ');
        note = `\n\n${names}${waiting.length > 4 ? ` and ${waiting.length - 4} more` : ''} ${waiting.length === 1 ? 'waits' : 'wait'} for this run and will be marked missed.`;
      }
    } catch { /* the note is optional */ }
    return !!(await deps.confirmModal({ title: 'Cancel scheduled run', message: `Cancel “${t.title || 'this run'}”?\nIt will not start. Nothing has run yet, so there is nothing to clean up.${note}`, confirmLabel: 'Cancel run' }));
  }
  async function cancelTicket(t) {
    if (!(await confirmCancel(t))) return false;
    return act(() => api('DELETE', `/api/schedules/${t.id}`), 'Schedule cancelled', 'cancel the waiting run');
  }

  /** "Cancel the N that wait": a confirm, then the row's bulk cancel. */
  async function confirmCancelWaiting(n) {
    return !!(await deps.confirmModal({
      title: 'Cancel the runs that wait',
      message: n === 1 ? 'Cancel the 1 run that waits in this row? It will not start.' : `Cancel the ${n} runs that wait in this row? They will not start.`,
      confirmLabel: n === 1 ? 'Cancel 1 run' : `Cancel ${n} runs`,
    }));
  }
  // A plain chain's request names the count the confirm named: the server refuses (409) when another count waits now.
  const cancelWaitingCall = (ref, n) => (ref.sequenceId
    ? api('POST', `/api/run-sequences/${encodeURIComponent(ref.sequenceId)}/cancel`, {})
    : api('POST', '/api/schedules/chains/cancel-waiting', { chainId: ref.chainId, ...(n > 0 ? { expect: n } : {}) }));
  const countIn = (label) => Number((/\d+/.exec(String(label || '')) || ['0'])[0]);

  /** Resolve each notice on its own; one that fails does not stop the rest. `strict` (Dismiss, whose whole act is the
   *  resolve) throws the first failure after trying them all. */
  async function resolveNotices(ids, { strict = false } = {}) {
    let failed = null;
    for (const id of ids || []) {
      try { await api('POST', `/api/notifications/${encodeURIComponent(id)}/resolve`, {}); } catch (err) { failed = failed || err; }
    }
    if (strict && failed) throw failed;
  }
  async function markRead(ids) {
    for (const id of ids) {
      try { await api('POST', `/api/notifications/${encodeURIComponent(id)}/read`, {}); } catch (err) { say(err.message, 'err'); }
    }
  }

  function setNote(key, text) { notes.set(key, text); }

  /** One open row's action. */
  async function rowAction(row, a) {
    const item = row.item;
    const series = row.kind === 'series';
    if (a.act === 'run' && series) {
      if (await act(() => runSeries(item.id), '', 'start the run now')) { setNote(row.key, 'Extra run started.'); paint(); }
    } else if (a.act === 'run' || a.act === 'resume') {
      await act(() => runTicket(item), '', 'start the run now');
    } else if (a.act === 'skip') {
      if (await act(() => api('POST', `/api/schedules/${item.id}/skip-next`))) {
        const s = data.schedules.find((x) => x.id === item.id);
        const next = s && s.nextRunAt ? Date.parse(s.nextRunAt) : NaN;
        setNote(row.key, Number.isFinite(next) ? `Skipped. Next: ${dayTitle(next, tz)} at ${timeOf(next, tz)}.` : 'Skipped.');
        paint();
      }
    } else if (a.act === 'switch') {
      const paused = item.status === 'paused';
      await act(() => api('POST', `/api/schedules/${item.id}/${paused ? 'resume' : 'pause'}`), paused ? 'Resumed' : 'Paused');
    } else if (a.act === 'edit') {
      if (deps.editSeries) await deps.editSeries(item);
    } else if (a.act === 'change') {
      if (deps.changeTicket) await deps.changeTicket(item);
    } else if (a.act === 'after') {
      location.hash = `#new/after/t:${item.id}`;
    } else if (a.act === 'cancel') {
      await cancelTicket(item);
    } else if (a.act === 'delete') {
      if (!(await deps.confirmModal({ title: 'Delete schedule', message: `Delete “${item.title || 'this schedule'}”?\nIt stops repeating. Runs it already started stay in Runs.`, confirmLabel: 'Delete schedule' }))) return;
      await act(() => api('DELETE', `/api/schedules/${item.id}`), 'Schedule deleted');
    }
  }

  /** One Needs you button. Every successful action resolves the card's notices, then the list reloads. The action
   *  succeeded once `fn` did: a resolve that fails after it never reads as the action failing (a second Run now would
   *  start a second run). */
  async function needAction(card, b) {
    const ref = card.ref || {};
    const t = ref.item && ref.kind === 'ticket' ? ref.item : (ref.ticketId ? data.tickets.find((x) => x.id === ref.ticketId) : null);
    const done = (fn, okText = '', what = '', strict = false) => act(async () => { await fn(); await resolveNotices(card.noticeIds, { strict }); }, okText, what);
    switch (b.act) {
      case 'run': case 'resume':
        return done(() => runTicket(t || { id: ref.ticketId }), '', 'start the run now');
      case 'run-series':
        return done(() => runSeries(ref.scheduleId), 'Run started', 'start the run now');
      case 'resume-series':
        return done(() => api('POST', `/api/schedules/${ref.scheduleId}/resume`), 'Resumed', 'resume the schedule');
      case 'cancel':
        if (!(await confirmCancel(t || { id: ref.ticketId, title: card.title }))) return false;
        return done(() => api('DELETE', `/api/schedules/${ref.ticketId}`), 'Schedule cancelled', 'cancel the waiting run');
      case 'reschedule':
        // The sheet's PATCH re-arms the ticket, and the server resolves its missed notice then (updateTicket).
        if (deps.changeTicket) await deps.changeTicket(t || ref.item);
        return true;
      case 'open-run':
        return done(() => { if (deps.openRun) deps.openRun({ runId: ref.ticketId, pipelineId: ref.pipelineId, projectDir: ref.projectDir, projectKey: ref.projectKey || null }); });
      case 'open':
        return done(() => { if (ref.href) location.hash = ref.href; });
      case 'start-anyway':
        return done(async () => {
          if (ref.sequenceId) { await api('POST', `/api/run-sequences/${encodeURIComponent(ref.sequenceId)}/skip`, {}); return; }
          const out = await api('POST', '/api/schedules/chains/start-anyway', { chainId: ref.chainId });
          if (didNotStart(out)) throw new Error(out.failReason || 'The run could not be started.');
        }, '', 'start the run');
      case 'cancel-waiting': {
        // A stopped line with nothing to start or open: the line foot's request, from its card.
        if (!(await confirmCancelWaiting(ref.waiting))) return false;
        return done(() => cancelWaitingCall(ref, ref.waiting), '', 'cancel the runs that wait');
      }
      case 'dismiss':
        return done(() => {}, '', 'dismiss it', true);
      default:
        return false;
    }
  }

  // ── painting ──────────────────────────────────────────────────────────────────────────────────────────────────
  function buildModel() {
    const pass = {};
    for (const k of ['personShown', 'personLabel', 'projectLabel', 'workflowLabel', 'gitOn']) {
      if (typeof deps[k] === 'function') pass[k] = deps[k];
    }
    // The model names a group; app.js's groupHrefOf finds the group of a run or ticket (a notice's ids): ask by a member.
    if (typeof deps.groupHrefOf === 'function') {
      pass.groupHrefOf = (g) => {
        const m = ((g && g.members) || []).find((x) => x && (x.pipelineId || x.ticketId));
        return m ? deps.groupHrefOf({ pipelineId: m.pipelineId || null, ticketId: m.ticketId || null }) : null;
      };
    }
    const groups = typeof deps.runGroups === 'function' ? deps.runGroups() || [] : [];
    return pageModel({
      schedules: data.schedules, tickets: data.tickets, chains: data.chains, stoppedChains: data.stoppedChains, groups,
      starts: data.starts, monthStarts: data.monthStarts, feed: data.feed, problems: data.problems, defaults: data.defaults, now: Date.now(), tz,
      day: ui.day, doneLimit: ui.doneLimit, deps: pass,
    });
  }

  function etaNode(row) {
    const live = row.etaAt != null && /^in |^now$/.test(row.eta);
    return h('span', { class: `sx-eta is-${row.etaTone || 'ink'}`, 'data-at': live ? String(row.etaAt) : null, text: row.eta || '' });
  }

  function titleNode(row) {
    const t = h('div', { class: 'sx-title' });
    if (row.unread) t.append(h('span', { class: 'sx-unread-dot', 'aria-hidden': 'true' }), h('span', { class: 'sr-only', text: 'Unread' }));
    t.append(h('span', { class: 'sx-title-text', text: row.title }));
    return t;
  }

  function metaNode(row) {
    const meta = h('div', { class: 'sx-meta' });
    if (row.series) meta.append(svgIcon(ICON.repeat));
    if (row.dot) meta.append(h('span', { class: `sx-out-dot is-${row.dot}`, 'aria-hidden': 'true' }));
    if (row.rule) meta.append(h('span', { class: 'sx-rule', text: row.rule }));
    if (row.rule && row.project) meta.append(h('span', { 'aria-hidden': 'true', text: '·' }));
    if (row.project) meta.append(h('span', { class: 'sx-project', text: row.project }));
    if (row.defrag) {
      if (row.rule || row.project) meta.append(h('span', { 'aria-hidden': 'true', text: '·' }));
      meta.append(h('span', { class: 'sx-defrag', text: row.defrag }));
    }
    return meta;
  }

  function rowInner(row, { chevron }) {
    return [
      h('div', { class: 'sx-time' }, h('span', { class: `sx-t1${row.t1 === 'Off' ? ' is-muted' : ''}`, text: row.t1 }), h('span', { class: 'sx-t2', text: row.t2 || '' })),
      h('div', { class: 'sx-mid' }, titleNode(row), metaNode(row)),
      h('div', { class: 'sx-end' }, etaNode(row), chevron ? svgIcon(ICON.chev) : null),
    ];
  }

  function actionButton(row, a) {
    const id = row.item && row.item.id;
    const key = holdKey(a.act, id);
    const held = itemBusy(id);
    let node;
    if (a.tone === 'switch') {
      const s = row.item;
      const paused = s.status === 'paused';
      const sw = h('div', { class: `switch${s.status === 'active' ? ' on' : ''}`, role: 'switch', tabindex: '0', 'aria-checked': s.status === 'active' ? 'true' : 'false',
        'aria-label': paused ? 'Resume this schedule' : 'Pause this schedule', title: paused ? 'Resume' : 'Pause', 'data-act': 'switch', 'aria-disabled': held ? 'true' : null,
        'aria-busy': busy.has(key) ? 'true' : null });
      const toggle = (e) => holdAct(e, key, () => rowAction(row, a));
      sw.addEventListener('click', toggle);
      sw.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle({ detail: 0, currentTarget: sw }); } });
      return h('label', { class: 'sx-onoff' }, sw, h('span', { text: paused ? 'Off' : 'On' }));
    }
    const cls = a.tone === 'primary' ? 'btn btn-primary btn-pill' : a.tone === 'danger' ? 'btn btn-lg btn-quiet is-danger' : 'btn btn-pill';
    if (a.act === 'run') {
      const runNow = h('button', { type: 'button', class: cls, 'data-act': 'run', disabled: held, 'aria-busy': busy.has(key) ? 'true' : null,
        title: row.kind === 'series' ? 'Start one extra run now. The schedule itself does not shift' : null });
      setRunButton(runNow, 'Run now');
      node = runNow;
    } else {
      node = h('button', { type: 'button', class: cls, 'data-act': a.act, disabled: held, 'aria-busy': busy.has(key) ? 'true' : null, text: a.label });
    }
    node.addEventListener('click', (e) => holdAct(e, key, () => rowAction(row, a)));
    return node;
  }

  function openBody(row) {
    const o = row.open;
    const when = h('div', { class: 'sx-col-when' },
      h('div', {}, h('div', { class: 'sx-label', text: 'When' }), h('div', { class: 'sx-sentence', text: o.sentence }),
        o.chips && o.chips.length ? h('div', { class: 'sx-chips' }, o.chips.map((c, i) => h('span', { class: `time-pill sx-chip${i === 0 ? ' is-next' : ''}`, text: c }))) : null));
    const facts = h('div', { class: 'sx-col-facts' },
      o.lastLine ? h('div', {}, h('div', { class: 'sx-label', text: 'Last run' }), h('div', { class: 'sx-last-line', text: o.lastLine })) : null,
      o.rules && o.rules.length ? h('div', {}, h('div', { class: 'sx-label', text: 'Rules' }), h('ul', { class: 'sx-rules' }, o.rules.map((r) => h('li', { text: r })))) : null);
    const kvOpen = ui.details.has(row.key);
    const kvs = h('div', { class: 'sx-kvs', hidden: !kvOpen },
      (o.details || []).map(([k, v]) => h('div', { class: 'sx-kv' }, h('span', { class: 'sx-k', text: k }), h('span', { class: 'sx-v', text: v }))));
    const more = makeButton(document, { label: 'Details', variant: 'quiet', size: 'small', hook: 'sx-details-btn', data: { act: 'details' } });
    more.setAttribute('aria-expanded', kvOpen ? 'true' : 'false');
    more.addEventListener('click', () => {
      kvs.hidden = !kvs.hidden;
      more.setAttribute('aria-expanded', kvs.hidden ? 'false' : 'true');
      if (kvs.hidden) ui.details.delete(row.key); else ui.details.add(row.key);
    });
    const acts = h('div', { class: 'sx-acts' });
    let gap = false;
    for (const a of o.actions || []) {
      if (!gap && (a.tone === 'switch' || a.tone === 'danger')) { acts.append(h('span', { class: 'sx-gap' })); gap = true; }
      acts.append(actionButton(row, a));
    }
    const note = notes.get(row.key);
    return h('div', { class: 'sx-open', id: `sx-open-${row.key}` },
      h('div', { class: 'sx-cols' }, when, facts),
      h('div', { class: 'sx-details' }, more, kvs),
      note ? h('div', { class: 'sx-note', role: 'status', text: note }) : null,
      o.actions && o.actions.length ? acts : null);
  }

  function toggleRow(row) {
    if (ui.openKey === row.key) {
      ui.openKey = null;
      replaceHash('#schedules');
    } else {
      notes.clear();
      ui.openKey = row.key;
      replaceHash(hrefOfKey(row.key));
    }
    paint();
  }

  function pastClick(row) {
    const tg = row.target;
    if (!tg) return;
    const ids = row.kind === 'note'
      ? (row.unread ? [row.item.id] : [])
      : data.feed.filter((n) => n.ticketId && n.ticketId === row.item.ticketId && n.unread && !n.resolvedAt).map((n) => n.id);
    if (tg.href) location.hash = tg.href;
    else if (deps.openRun) deps.openRun({ runId: tg.runId, pipelineId: tg.pipelineId, projectDir: tg.projectDir });
    if (ids.length) void markRead(ids).then(() => loadFeed());
  }

  function rowNode(row) {
    const rail = row.rail;
    const cls = ['sx-row', row.kind === 'past' || row.kind === 'note' ? 'is-past' : '', rail ? 'is-rail' : '',
      rail && rail.first ? 'is-first' : '', rail && rail.last ? 'is-last' : '', rail && rail.next ? 'is-next' : ''].filter(Boolean).join(' ');
    const node = h('div', { class: cls, 'data-key': row.key });
    if (rail) node.append(h('span', { class: 'sx-rail-dot', 'aria-hidden': 'true' }));
    if (row.kind === 'past' || row.kind === 'note') {
      if (row.target) {
        const b = h('button', { type: 'button', class: 'row-btn row-btn-card sx-row-btn', 'data-act': 'open-past' }, rowInner(row, { chevron: false }));
        b.addEventListener('click', () => pastClick(row));
        node.append(b);
      } else node.append(h('div', { class: 'sx-row-static' }, rowInner(row, { chevron: false })));
      return node;
    }
    if (!row.open) {
      node.append(h('div', { class: 'sx-row-static' }, rowInner(row, { chevron: false })));
      return node;
    }
    const isOpen = ui.openKey === row.key;
    const b = h('button', { type: 'button', class: 'row-btn row-btn-card sx-row-btn', 'aria-expanded': isOpen ? 'true' : 'false', 'aria-controls': `sx-open-${row.key}`, 'data-act': 'toggle' },
      rowInner(row, { chevron: row.chevron !== false }));
    b.addEventListener('click', () => toggleRow(row));
    node.append(b);
    if (isOpen) node.append(openBody(row));
    return node;
  }

  function needNode(card) {
    const acts = h('div', { class: 'sx-need-acts' });
    for (const spec of card.buttons) {
      const key = holdKey(spec.act, card.key);
      const cls = `btn btn-pill${spec.primary ? ' btn-primary' : ''}`;
      const b = h('button', { type: 'button', class: cls, 'data-act': spec.act, disabled: itemBusy(card.key), 'aria-busy': busy.has(key) ? 'true' : null,
        text: spec.act === 'run' || spec.act === 'run-series' ? null : spec.label });
      if (spec.act === 'run' || spec.act === 'run-series') setRunButton(b, 'Run now');
      b.addEventListener('click', (e) => holdAct(e, key, () => needAction(card, spec)));
      acts.append(b);
    }
    return h('div', { class: 'sx-need', 'data-key': card.key },
      h('div', { class: 'sx-need-text' }, h('div', { class: 'sx-need-title', text: card.title }), card.why ? h('div', { class: 'sx-need-why', text: card.why }) : null),
      acts);
  }

  /** The Needs you heading, and "Dismiss all" from two cards with a Dismiss: one request for all their notices. */
  function needsHead(m) {
    const head = h('div', { class: 'sx-needs-head' }, h('h2', { class: 'sx-needs', text: PARTS.needs }));
    if (m.dismissAll) {
      const key = holdKey('dismiss-all', 'needs');
      const ids = m.dismissAll.noticeIds.map(Number);
      const b = makeButton(document, { label: 'Dismiss all', variant: 'quiet', size: 'small', hook: 'sx-dismiss-all', disabled: busy.has(key), data: { act: 'dismiss-all' } });
      if (busy.has(key)) b.setAttribute('aria-busy', 'true');
      b.addEventListener('click', (e) => holdAct(e, key, () => act(() => api('POST', '/api/notifications/resolve', { ids }), '', 'dismiss them')));
      head.append(b);
    }
    return head;
  }

  function emptyNode() {
    const box = h('div', { class: 'sx-empty' }, h('h2', { text: 'Start from an example' }));
    for (const ex of SCHEDULE_EXAMPLES) {
      const a = h('a', { class: 'sx-example', href: '#new/schedule', 'data-example': ex.id },
        h('span', { class: 'sx-ex-time', text: ex.time }),
        h('span', { class: 'sx-ex-text' }, h('span', { class: 'sx-ex-title', text: ex.title }), h('span', { class: 'sx-ex-sub', text: ex.sub })));
      a.addEventListener('click', (e) => {
        // A middle-click or a modified click keeps the plain link (a new tab, a new window).
        if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || typeof deps.openExample !== 'function') return;
        e.preventDefault();
        deps.openExample(ex);
      });
      box.append(a);
    }
    return box;
  }

  /** Done: what already ran, newest first, and Load more while rows wait past the ones shown. */
  function doneNode(m) {
    const head = h('div', { class: 'sx-part sx-done-head' }, h('h2', { tabindex: '-1', text: PARTS.done }));
    if (m.done.unread > 0) {
      const mark = makeButton(document, { label: 'Mark all read', variant: 'quiet', size: 'small', hook: 'sx-mark-read', data: { act: 'read-all' } });
      mark.addEventListener('click', async () => {
        try { await api('POST', '/api/notifications/read-all', {}); } catch (err) { say(err.message, 'err'); }
        await load();
      });
      head.append(mark);
    }
    const node = h('div', { id: 'sx-done', class: 'sx-done' }, head, m.done.rows.map(rowNode));
    const reading = busy.has(MORE_KEY);
    if (m.done.more || reading) {
      const more = makeButton(document, { label: 'Load more', shape: 'pill', hook: 'sx-more', disabled: reading, data: { act: 'more' } });
      if (reading) more.setAttribute('aria-busy', 'true');
      more.addEventListener('click', loadMore);
      node.append(more);
    }
    return node;
  }

  /** A line's head: the run the others wait for, its mark on the rail, how it stands, and Open run once it ran. */
  function lineHeadNode(head) {
    const [cls, svg] = MARKS[head.mark] || MARKS.wait;
    const node = h('div', { class: `sx-line-head${head.rail ? ' has-rail' : ''}` },
      h('span', { class: `sx-line-mark ${cls}`, 'aria-hidden': 'true', icon: svg }),
      h('h3', { class: 'sx-line-title', text: head.title }),
      h('span', { class: `sx-line-state${head.tone === 'warn' ? ' is-warn' : ''}`, 'data-since': head.since != null ? String(head.since) : null, text: head.text }),
      h('span', { class: 'sx-gap' }));
    if (head.open) {
      const b = h('button', { type: 'button', class: 'link-btn link-btn-ink link-btn-line sx-line-open', 'data-act': 'open-run', 'aria-label': `Open run ‘${head.title}’`, text: 'Open run' });
      b.addEventListener('click', () => { if (deps.openRun) deps.openRun(head.open); });
      node.append(b);
    }
    return node;
  }

  function chainNode(g) {
    const node = h('div', { class: 'sx-chain', 'data-chain': g.key, 'data-key': g.key }, g.head ? lineHeadNode(g.head) : null, g.rows.map(rowNode));
    const foot = g.foot;
    if (foot && (foot.addEndHref || foot.cancelLabel)) {
      const f = h('div', { class: 'sx-chain-foot' });
      if (foot.addEndHref) f.append(h('a', { class: 'sx-add-end', href: foot.addEndHref, icon: ICON.plus }, 'Add a run at the end'));
      f.append(h('span', { class: 'sx-gap' }));
      if (foot.cancelLabel) {
        const key = holdKey('cancel-waiting', g.key);
        const b = makeButton(document, { label: foot.cancelLabel, variant: 'quiet', size: 'small', danger: true, hook: 'sx-cancel-waiting', disabled: itemBusy(g.key), data: { act: 'cancel-waiting' } });
        if (busy.has(key)) b.setAttribute('aria-busy', 'true');
        b.addEventListener('click', (e) => holdAct(e, key, async () => {
          const ref = g.ref || {};
          if (ref.ticketId) {
            const t = data.tickets.find((x) => x.id === ref.ticketId) || { id: ref.ticketId };
            await cancelTicket(t);
            return;
          }
          const n = countIn(foot.cancelLabel);
          if (!(await confirmCancelWaiting(n))) return;
          await act(() => cancelWaitingCall(ref, n), '', 'cancel the runs that wait');
        }));
        f.append(b);
      }
      node.append(f);
    }
    return node;
  }

  function dayHeadNode(dv) {
    const back = makeButton(document, { label: 'Back to all days', shape: 'pill', hook: 'sx-back-days', data: { act: 'back-days' } });
    back.addEventListener('click', () => { ui.day = null; paint(); if (dayBtn) dayBtn.focus(); });
    return h('div', { class: 'sx-dayhead' }, h('h2', { tabindex: '-1', text: dv.title }), h('span', { class: 'sx-dayhead-sub', text: dv.sub }), back);
  }

  /** Where the focus sits, as (row or card key, control act), so a rebuilt control can take it back. Done's head too
   *  (the old Activity link focuses it). */
  function focusSpot() {
    const a = document.activeElement;
    if (a && host.contains(a) && a.matches && a.matches(DONE_HEAD)) return { head: true };
    if (!a || !host.contains(a) || !a.dataset || !(a.dataset.act || a.dataset.day)) return null;
    const owner = a.closest('[data-key]');
    return { key: owner ? owner.dataset.key : null, act: a.dataset.act, day: a.dataset.day || null };
  }
  /** Focus the rebuilt control of `spot`; answers that control (null when the focus is elsewhere in the page or it is gone). */
  function restoreFocus(spot) {
    if (!spot || host.contains(document.activeElement)) return null;
    if (spot.head) {
      const head = host.querySelector(DONE_HEAD);
      if (head) head.focus();
      return head || null;
    }
    if (spot.day) {
      const cell = [...host.querySelectorAll('.sx-cal-day')].find((n) => n.dataset.day === spot.day);
      if (cell && !cell.closest('[hidden]')) { for (const c of host.querySelectorAll('.sx-cal-day')) c.tabIndex = c === cell ? 0 : -1; cell.focus(); }
      return cell || null;
    }
    const hit = [...host.querySelectorAll('[data-act]')].find((n) => n.dataset.act === spot.act && ((n.closest('[data-key]') || {}).dataset || {}).key === (spot.key || undefined));
    if (hit && typeof hit.focus === 'function') hit.focus();
    return hit || null;
  }
  /** The focus is nowhere (on the body): an owed spot may take it back. */
  const focusAtRest = () => { const a = document.activeElement; return !a || a === document.body; };

  function paintHeadline(m) {
    if (headlineEl) headlineEl.textContent = m.headline;
    if (dayBtn) {
      const label = dayBtn.querySelector('.sx-day-label');
      const text = m.dayView ? m.dayView.title : 'Any day';
      if (label) label.textContent = text; else dayBtn.textContent = text;
      if (m.dayView) dayBtn.setAttribute('data-picked', ''); else dayBtn.removeAttribute('data-picked');
      dayBtn.classList.toggle('is-picked', Boolean(m.dayView));
      dayBtn.setAttribute('aria-expanded', ui.calOpen ? 'true' : 'false');
    }
  }

  function calendarAside() {
    let aside = host.querySelector(':scope > aside#schedules-cal');
    if (!aside) aside = h('aside', { id: 'schedules-cal', class: 'sx-cal', 'aria-label': 'Pick a day', hidden: true });
    return aside;
  }

  function paint() {
    if (destroyed || !host || !data.loaded) return;
    const spot = focusSpot();
    const m = buildModel();
    last = m;
    paintHeadline(m);

    const aside = calendarAside();
    paintCalendar(aside, m.calendar, { onPick: pickDay, onClose: () => closeCalendar(true) });
    aside.hidden = !ui.calOpen;

    const table = h('section', { class: 'sx-table', 'aria-label': 'Schedules' });
    if (m.needs.length) table.append(needsHead(m), ...m.needs.map(needNode));
    if (m.dayView) {
      table.append(dayHeadNode(m.dayView), ...m.dayView.rows.map(rowNode));
    } else {
      if (m.empty) table.append(emptyNode());
      if (m.timed.length) {
        table.append(h('div', { class: 'sx-part' }, h('h2', { text: PARTS.timed })));
        for (const g of m.timed) {
          table.append(h('div', { class: 'sx-group' }, h('h3', { text: g.title }), g.sub ? h('span', { class: 'sx-group-sub', text: g.sub }) : null), ...g.rows.map(rowNode));
        }
      }
      if (m.rows.length) table.append(h('div', { class: 'sx-part' }, h('h2', { text: PARTS.chains })), ...m.rows.map(chainNode));
      if (m.done.rows.length) table.append(doneNode(m));
    }
    host.replaceChildren(aside, table);
    // A press held its own control (rebuilt disabled, it cannot be focused): keep the spot until a paint enables it.
    // Only while the focus is nowhere: a person who moved it on keeps it where they put it.
    const want = spot || (focusOwed && focusAtRest() ? focusOwed : null);
    const hit = restoreFocus(want);
    focusOwed = want && hit && hit.disabled ? want : null;
    ensureTimer();
  }

  /** show({ done }): after a load, the old Activity link lands on Done, once (nothing to go to while nothing ran). */
  function goDone() {
    // Hidden, another page owns the focus; show(route) sets (or drops) it on the next visit.
    if (!ui.toDone || !last || !shown()) return;
    ui.toDone = false;
    const head = host.querySelector(DONE_HEAD);
    if (!head) return;
    if (typeof head.scrollIntoView === 'function') head.scrollIntoView({ block: 'start' });
    head.focus();
  }

  // ── the day filter ────────────────────────────────────────────────────────────────────────────────────────────
  function openCalendar() {
    ui.calOpen = true;
    paint();
    const aside = host.querySelector(':scope > aside#schedules-cal');
    if (aside) focusCalendar(aside);
  }
  function closeCalendar(focusBtn) {
    if (!ui.calOpen) return;
    ui.calOpen = false;
    paint();
    if (focusBtn && dayBtn) dayBtn.focus();
  }
  function pickDay(key) {
    ui.day = ui.day === key ? null : key;
    ui.calOpen = false;
    if (ui.openKey) { ui.openKey = null; replaceHash('#schedules'); }
    paint();
    const h2 = host.querySelector('.sx-dayhead h2');
    if (h2) h2.focus(); else if (dayBtn) dayBtn.focus();
  }
  const onDayBtn = () => (ui.calOpen ? closeCalendar(false) : openCalendar());
  const onDocClick = (e) => {
    if (!ui.calOpen) return;
    const aside = host.querySelector(':scope > aside#schedules-cal');
    if (!aside || aside.contains(e.target) || (dayBtn && dayBtn.contains(e.target))) return;
    // Only the floating calendar closes on an outside click; at phone width it sits in the page flow.
    if (win().getComputedStyle(aside).position !== 'absolute') return;
    closeCalendar(false);
  };
  if (dayBtn) dayBtn.addEventListener('click', onDayBtn);
  document.addEventListener('click', onDocClick, true);

  // ── the minute timer ──────────────────────────────────────────────────────────────────────────────────────────
  function tick() {
    if (!shown()) { clearInterval(timer); timer = null; return; }
    const now = Date.now();
    if (last && headlineEl) headlineEl.textContent = headline({ needs: last.needs.length, next: last.nextAt, empty: last.empty, ran: last.ran, waiting: last.waiting, now });
    for (const node of host.querySelectorAll('.sx-eta[data-at]')) {
      const at = Number(node.dataset.at);
      if (Number.isFinite(at)) node.textContent = inWords(at - now);
    }
    // A line's head that runs: its running time grows with the clock.
    for (const node of host.querySelectorAll('.sx-line-state[data-since]')) {
      const since = Number(node.dataset.since);
      if (Number.isFinite(since)) node.textContent = runningWords(since, now);
    }
  }
  // Started on a paint (never at import: app.js is also imported under Node by the jsdom tests, where a live interval
  // would hold the process open) and unref'd there.
  function ensureTimer() {
    if (timer || destroyed || !shown()) return;
    timer = setInterval(tick, TICK_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  // ── data ──────────────────────────────────────────────────────────────────────────────────────────────────────
  /** The newest `want` past starts, fewer when no more exist. One end time for every page, so a start that comes due
   *  between two pages shifts nothing. */
  async function readStarts(want) {
    const to = encodeURIComponent(new Date().toISOString());
    const out = [];
    while (out.length < want) {
      const limit = Math.min(HISTORY_PAGE, want - out.length);
      const r = await api('GET', `/api/schedules/history?limit=${limit}&to=${to}${out.length ? `&offset=${out.length}` : ''}`);
      const page = Array.isArray(r.starts) ? r.starts : [];
      out.push(...page);
      if (page.length < limit) break;
    }
    return out;
  }
  /** Every past start from `fromMs` to now (the calendar's month): pages of HISTORY_PAGE by `offset`, one `to` (now)
   *  for every page, until a short page or RANGE_CAP. */
  async function readRange(fromMs) {
    const from = encodeURIComponent(new Date(fromMs).toISOString());
    const to = encodeURIComponent(new Date().toISOString());
    const out = [];
    while (out.length < RANGE_CAP) {
      const r = await api('GET', `/api/schedules/history?limit=${HISTORY_PAGE}&from=${from}&to=${to}${out.length ? `&offset=${out.length}` : ''}`);
      const page = Array.isArray(r.starts) ? r.starts : [];
      out.push(...page);
      if (page.length < HISTORY_PAGE) break;
    }
    return out.slice(0, RANGE_CAP);
  }
  /** Read the month's past starts into `data.monthStarts`; a read that fails says so and keeps the old list. */
  const loadMonth = () => readRange(calendarRange(Date.now(), tz).fromMs)
    .then((list) => { data.monthStarts = list; }, (err) => { say(err.message, 'err-inline'); });
  /** How many starts the page needs: HISTORY_LIMIT, or one more than Done shows (the one more says rows wait). */
  const startsWanted = () => Math.max(HISTORY_LIMIT, ui.doneLimit + 1);
  /** Read the past starts into `data`. Done may grow while a read is out (Load more): a read that asked for fewer than
   *  the page needs by then, and got them all, reads again instead of cutting the list short. */
  async function loadStarts() {
    for (;;) {
      const want = startsWanted();
      const got = await readStarts(want);
      if (got.length >= want && want < startsWanted()) continue;
      data.starts = got;
      data.startsEnd = got.length < want;
      return;
    }
  }

  /** Load more: 40 more rows in Done. Rows already read show at once; the rest are read first. A read that fails
   *  leaves the list as it was. When the last row is in, the focus goes to the first row it added. */
  async function loadMore(e) {
    if (e.detail > 1 || busy.has(MORE_KEY)) return;
    say('');
    const had = last ? last.done.rows.length : 0;
    ui.doneLimit += DONE_PAGE;
    if (data.starts.length < startsWanted() && !data.startsEnd) {
      busy.add(MORE_KEY);
      paint();
      try { await loadStarts(); } catch (err) { ui.doneLimit -= DONE_PAGE; say(err.message, 'err-inline'); }
      busy.delete(MORE_KEY);
    }
    paint();
    if (host.querySelector('#sx-done [data-act="more"]') || !focusAtRest()) return;
    const row = host.querySelectorAll('#sx-done .sx-row')[had];
    const btn = row && row.querySelector('.sx-row-btn');
    if (btn) btn.focus();
  }

  /** The notices. Each request settles on its own: what came is stored, the first failure is said inline, what did not
   *  come keeps its old value. Whatever loaded is painted; this never rejects (app.js chains on load() with no catch). */
  async function loadFeed() {
    const [all, open] = await Promise.allSettled([
      api('GET', '/api/notifications?scope=schedule'),
      api('GET', '/api/notifications?scope=schedule&problems=1'),
    ]);
    if (all.status === 'fulfilled') {
      data.feed = Array.isArray(all.value.notifications) ? all.value.notifications : [];
      data.counts = { ...data.counts, unread: all.value.unread || 0 };
      try { deps.onCounts?.(data.counts); } catch (err) { say(err.message, 'err-inline'); }
    }
    if (open.status === 'fulfilled') data.problems = Array.isArray(open.value.notifications) ? open.value.notifications : [];
    const failed = [all, open].find((r) => r.status === 'rejected');
    if (failed) say(failed.reason && failed.reason.message ? failed.reason.message : String(failed.reason), 'err-inline');
    try { paint(); } catch (err) { say(err.message, 'err-inline'); }
  }

  async function load() {
    try {
      const withHistory = shown();
      const [list] = await Promise.all([
        api('GET', '/api/schedules'),
        withHistory ? loadStarts().catch((err) => { say(err.message, 'err-inline'); }) : null,
        withHistory ? loadMonth() : null,
      ]);
      data.schedules = Array.isArray(list.schedules) ? list.schedules : [];
      data.tickets = Array.isArray(list.tickets) ? list.tickets : [];
      data.chains = Array.isArray(list.chains) ? list.chains : [];
      data.stoppedChains = Array.isArray(list.stoppedChains) ? list.stoppedChains : [];
      data.counts = { ...(list.counts || {}), unread: data.counts.unread || 0 };
      if (list.defaults) data.defaults = list.defaults;
      data.loaded = true;
      deps.onCounts?.(data.counts);
    } catch (err) { say(err.message, 'err-inline'); }
    await loadFeed();
    if (data.loaded) { openPending(); goDone(); }
  }

  /** show()'s row: after a load, open it, scroll to it and focus its toggle; an unknown one resets the hash. */
  function openPending() {
    const want = ui.pendingOpen;
    // Hidden, another page owns the hash; show(route) sets (or drops) the pending row on the next visit.
    if (!want || !last || !shown()) return;
    ui.pendingOpen = null;
    const key = `${want.kind === 'series' ? 's' : 't'}:${want.id}`;
    const rows = [...last.timed.flatMap((g) => g.rows), ...last.rows.flatMap((g) => g.rows)];
    const row = rows.find((r) => r.key === key && r.open);
    let target = null;
    if (row) {
      if (ui.openKey !== key) notes.clear();
      ui.openKey = key;
      paint();
      const node = [...host.querySelectorAll('.sx-row[data-key]')].find((n) => n.dataset.key === key);
      target = node && node.querySelector('.sx-row-btn');
    } else if (want.kind === 'ticket') {
      // A chain head, or a missed run that waits in Needs you.
      const chain = last.rows.find((g) => g.key === key);
      const need = last.needs.find((c) => c.ref && c.ref.ticketId === want.id);
      const node = chain ? [...host.querySelectorAll('.sx-chain')].find((n) => n.dataset.chain === key)
        : need ? [...host.querySelectorAll('.sx-need')].find((n) => n.dataset.key === need.key) : null;
      target = node && node.querySelector('button');
      if (node && !target) target = node;
    }
    if (!target) { replaceHash('#schedules'); return; }
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
    target.focus();
  }

  return {
    load, loadFeed,
    /** route = parseScheduleParam(param) (schedule-links.mjs): after the next load(), `done` goes to Done and `open`
     *  opens that row. */
    show(route = {}) {
      ui.toDone = !!(route && route.done);
      if (ui.toDone) ui.day = null;
      if (route && route.open) { ui.pendingOpen = route.open; ui.day = null; } else ui.pendingOpen = null;
      if (data.loaded) paint();
    },
    /** Repaint from the loaded data (state.runGroups or the viewer arrived after the first paint). */
    repaint() { if (data.loaded) paint(); },
    get defaults() { return data.defaults; },
    get counts() { return data.counts; },
    /** One-off tickets and series occurrences due within `ms` (in the list's own order), plus missed — plus
     *  EVERY waiting after-ticket (its runAt is the sentinel): Running › Scheduled shows a chain whole. */
    upcoming(ms) {
      const limit = Date.now() + ms;
      return data.tickets.filter((t) => t.status === 'missed' || (t.after && (t.status === 'scheduled' || t.status === 'firing')) || Date.parse(t.runAt) <= limit);
    },
    /** Every ticket the server listed (scheduled, firing, missed) — unlike upcoming(), none is dropped for being far out. */
    tickets() { return data.tickets; },
    /** The live after-ticket chains the server listed with the last load(). */
    chains() { return data.chains; },
    /** Upsert a ticket by id (an optimistic add before the next load). */
    noteTicket(t) {
      const i = data.tickets.findIndex((x) => x.id === t.id);
      if (i < 0) data.tickets.push(t);
      else data.tickets[i] = t;
    },
    forgetTicket(id) { data.tickets = data.tickets.filter((t) => t.id !== id); },
    isLoaded: () => data.loaded,
    destroy() {
      destroyed = true;
      clearInterval(timer);
      timer = null;
      if (dayBtn) dayBtn.removeEventListener('click', onDayBtn);
      document.removeEventListener('click', onDocClick, true);
    },
  };
}
