// ui/public/group-page.mjs — the group page (runs redesign spec §3.4, §3.5; group card plan): the page for user groups,
// Run-after chains and run sequences. The bar (Back, crumbs "Runs > title", Stop run N or Archive, ⋯) · the title and its
// status line · the card (headline, line of runs, one action row, inline question; group-card.mjs) · tabs Runs ·
// Decisions · Logs. The Runs tab is a rail of members and a facts footer. Pure DOM; app.js owns the data (runs-list.mjs groupRow) and binds every dep. Classes
// use `gpage-`: group-picker.mjs owns `gp-`.
import { fmtUsd } from './graph/run-decor.mjs';
import { groupKindWord, paintCrumbs } from './run-page-head.mjs';
import { icon } from './icons.mjs';
import { groupHead } from './run-head.mjs';
import { prChip } from './runs-list.mjs';
import { paintStatusDot } from './status-dot.mjs';
import { buildGroupCard, paintGroupCard } from './group-card.mjs';
import { paintRunsLine } from './runs-line.mjs';
import { RUN_STATES } from '../../src/shared/run-model.mjs';
import { isGrowStop, memberRunNumber } from '../../src/shared/run-sequence-words.mjs';
import { groupCard, groupClock, groupPrWords, memberLine, stageLineOf } from '../../src/shared/run-group-words.mjs';
import { answerFieldOpen } from './ask/card-chrome.mjs';

export const GROUP_TABS = Object.freeze([['runs', 'Runs'], ['decisions', 'Decisions'], ['logs', 'Logs']]);
const el = (doc, tag, cls, text = '') => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
// Slice 3: replace a host's children only when their HTML changed. The last HTML is kept in a JS property, never in
// the DOM. Contract: the member table (the Runs rows) and the Logs items carry no listeners, so a kept node acts
// as a new one would. A row that gains a listener or other non-HTML state breaks that contract: bind it on the host.
// A focused link in a replaced host moves to its successor: the link of the same class and href in the same row.
function keepUnchanged(host, kids) {
  const sig = kids.map((k) => k.outerHTML).join('');
  if (host.__sig === sig) return;
  host.__sig = sig;
  const a = host.ownerDocument.activeElement;
  const at = (n) => [n.className, n.getAttribute('href'), n.closest('[data-key]')?.dataset.key].join('\n');
  const was = a && a !== host && host.contains(a) && a.matches('a[href]') ? at(a) : null;
  host.replaceChildren(...kids);
  if (was) [...host.querySelectorAll('a[href]')].find((n) => at(n) === was)?.focus();
}

/** The page skeleton, built once per host. */
export function buildGroupPage(doc) {
  const root = el(doc, 'div', 'gpage');
  // The bar: Back (a 28px chevron), the crumbs "Runs > title", then Stop run N or Archive, then ⋯.
  const bar = el(doc, 'div', 'gpage-bar');
  const back = el(doc, 'a', 'btn btn-sm btn-quiet btn-icon gpage-back');
  back.append(icon(doc, 'chevron-left', 16));
  back.setAttribute('href', '#runs');
  back.setAttribute('aria-label', 'Back to Runs');
  back.title = 'Back to Runs';
  const crumbs = el(doc, 'nav', 'rd-crumbs');
  crumbs.setAttribute('aria-label', 'Breadcrumb');
  crumbs.hidden = true;
  const stop = el(doc, 'button', 'btn gpage-stop');
  stop.type = 'button';
  stop.hidden = true;
  stop.append(icon(doc, 'stop-square', 14), el(doc, 'span', 'gpage-stop-long', 'Stop'), el(doc, 'span', 'gpage-stop-short', 'Stop'));
  stop.addEventListener('click', () => { if (root.__onAction) root.__onAction('stop', stop); });
  const archive = el(doc, 'button', 'btn gpage-archive', 'Archive');
  archive.type = 'button';
  archive.hidden = true;
  archive.addEventListener('click', () => { if (root.__onAction) root.__onAction('archive', archive); });
  const more = el(doc, 'button', 'btn btn-quiet btn-icon gpage-more');
  more.type = 'button';
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-label', 'More for this group');
  more.title = 'More for this group';
  more.append(icon(doc, 'more', 16));
  more.addEventListener('click', () => { if (root.__onMore) root.__onMore(more); });
  bar.append(back, crumbs, el(doc, 'span', 'gpage-spacer'), stop, archive, more);
  const head = el(doc, 'header', 'gpage-head');
  head.append(el(doc, 'h1', 'gpage-title rd-page-title'), el(doc, 'p', 'gpage-state'));
  const card = buildGroupCard(doc);
  card.classList.add('gpage-card');
  const tabs = el(doc, 'nav', 'gpage-tabs rd-tabs tabs');
  tabs.setAttribute('role', 'tablist');
  const panels = [];
  for (const [id, label] of GROUP_TABS) {
    const t = el(doc, 'button', 'rd-tab tab', label);
    t.type = 'button';
    t.setAttribute('role', 'tab');
    t.dataset.tab = id;
    tabs.append(t);
    const p = el(doc, 'div', 'gpage-panel');
    p.dataset.tab = id;
    p.setAttribute('role', 'tabpanel');
    panels.push(p);
  }
  const facts = el(doc, 'dl', 'gpage-facts');
  for (const [k, label] of [['project', 'Project'], ['from', 'Starts from'], ['pr', 'Pull request'], ['labels', 'Tags']]) {
    const f = el(doc, 'div', 'gpage-fact');
    f.dataset.fact = k;
    f.hidden = true;
    f.append(el(doc, 'dt', 'gpage-fact-k', label), el(doc, 'dd', 'gpage-fact-v'));
    facts.append(f);
  }
  panels[0].append(el(doc, 'ol', 'gruns'), facts);
  panels[1].append(el(doc, 'div', 'gpage-decisions'));
  panels[2].append(el(doc, 'ul', 'gpage-logs'));
  root.append(bar, head, card, tabs, ...panels);
  tabs.addEventListener('click', (e) => { const t = e.target.closest('.rd-tab'); if (t && root.__onTab) root.__onTab(t.dataset.tab); });
  return root;
}

/** R-po-1 (D12): the status card, reachable from every tab. When it sits in a hidden panel, the first tab (id `runs`)
 *  is selected in place and `__onTab('runs')` lets the hash follow. */
export function showCard(root) {
  const card = root.querySelector('.gpage-card');
  const panel = card.closest('.gpage-panel');
  if (!panel || !panel.hidden) return card;
  for (const t of root.querySelectorAll('.gpage-tabs .rd-tab')) {
    t.setAttribute('aria-selected', String(t.dataset.tab === 'runs'));
    t.classList.toggle('active', t.dataset.tab === 'runs');
  }
  for (const p of root.querySelectorAll('.gpage-panel')) p.hidden = p.dataset.tab !== 'runs';
  if (root.__onTab) root.__onTab('runs');
  return card;
}

/** The group's distinct PRs in merge order, closed ones left out (prMenuItems' item shape). The group's own PR comes last unless a member already carries it. A PR several members share (a chain's One PR)
 *  belongs to the last of them: its head is that run's branch, so Fix conflicts and Watch PR act on it. */
export function groupPrList(row) {
  const seen = new Map();
  const out = [];
  const add = (pr, mb) => {
    if (!pr || !pr.url || pr.id === 'closed' || pr.inBase) return;
    const owner = { key: (mb && mb.pipelineId) || '', name: mb ? `Run ${memberRunNumber(row, mb) ?? mb.position}` : '', position: mb ? mb.position : null,
      pipelineId: (mb && mb.pipelineId) || null };
    if (seen.has(pr.url)) { if (mb) Object.assign(seen.get(pr.url), owner); return; }
    const item = { ...owner, number: pr.number, url: pr.url, open: pr.id !== 'merged', merged: pr.id === 'merged',
      conflicts: pr.id === 'conflicts' };
    seen.set(pr.url, item);
    out.push(item);
  };
  for (const mb of row.members || []) add(mb.model && mb.model.pr, mb);
  add(row.model && row.model.pr, null);
  return out;
}

const RAIL = Object.freeze({
  done: { state: 'ready', dot: 'check', icon: 'check', word: 'Done' },
  working: { state: 'working', dot: 'peach', pulse: true, word: 'Working' },
  asks: { state: 'needs-you', dot: 'ask', symbol: 'question', word: 'Asks you' },
  failed: { state: 'failed', dot: 'red', symbol: 'alert', word: 'Failed' },
  stopped: { state: 'stopped', dot: 'dark-grey', word: 'Stopped' },
  paused: { state: 'paused', dot: 'dark-grey', word: 'Paused' },
  waiting: { state: 'waiting', dot: 'grey-ring', word: 'Waiting' },
  skipped: { state: 'waiting', dot: 'grey-ring', word: 'Skipped' },
  canceled: { state: 'waiting', dot: 'grey-ring', word: 'Canceled' },
});
const LIVE_STATE = new Set(['starting', 'working', 'needs-you', 'paused']);
const clock = (ms) => `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;

/** One Runs-tab row (built fresh, then kept or replaced by keepUnchanged: it carries no listener). */
function memberRow(doc, row, mb, ctx, isCurrent) {
  const line = memberLine(row, mb, ctx);
  const li = el(doc, 'li', `gruns-row${line.muted ? ' is-muted' : ''}`);
  li.dataset.mark = line.mark;
  li.dataset.key = mb.isPlanning ? 'planning' : String(mb.pipelineId || mb.ticketId || mb.position || '');
  const rail = el(doc, 'span', 'gruns-rail');
  const dot = el(doc, 'span', '');
  paintStatusDot(dot, RAIL[line.mark] || RAIL.waiting);
  rail.append(dot);
  const title = el(doc, 'a', 'gruns-title', mb.isPlanning ? 'Planning' : (mb.title || '(untitled)'));
  title.setAttribute('href', mb.href || '#runs');
  title.title = title.textContent;
  const main = el(doc, 'div', 'gruns-main');
  main.append(title, el(doc, 'span', 'gruns-line', line.status));
  const mini = el(doc, 'span', 'gruns-mini');
  if (isCurrent && mb.model) { paintRunsLine(mini, stageLineOf(mb.model), { size: 'mini' }); mini.removeAttribute('hidden'); } else mini.hidden = true;
  const pr = el(doc, 'span', 'gruns-pr');
  const m = mb.model;
  if (mb.adhoc) pr.append(el(doc, 'span', 'runs-indep', 'Independent'));
  if (m && m.pr && !m.pr.pending) pr.append(prChip(doc, m.pr, { link: true }));
  const go = el(doc, 'span', 'gruns-go');
  go.setAttribute('aria-hidden', 'true');
  go.append(icon(doc, 'chevron', 14));
  li.append(rail, el(doc, 'span', 'gruns-num', line.number == null ? '' : String(line.number)), main, mini, pr,
    el(doc, 'span', 'gruns-time', line.muted ? '' : line.time),
    el(doc, 'span', 'gruns-cost mono', line.muted || mb.cost == null ? '' : fmtUsd(mb.cost)), line.muted ? el(doc, 'span', 'gruns-go') : go);
  return li;
}

function setFact(root, key, value) {
  const f = root.querySelector(`.gpage-fact[data-fact="${key}"]`);
  const v = f.querySelector('.gpage-fact-v');
  if (typeof value === 'string') { if (v.textContent !== value) v.textContent = value; }
  f.hidden = !(typeof value === 'string' ? value : value > 0);
  return v;
}

/** The footer's Pull request: a sequence with a live PR names it (one: its chip, a link; several: the card's words), else its setting. */
function paintPrFact(root, doc, row, prs, f) {
  if (row.groupKind !== 'sequence' || !prs.length) {
    const pr = f.pr || null;
    const dd = setFact(root, 'pr', row.groupKind !== 'sequence' || !pr ? '' : pr.open === 'none' ? 'none' : pr.mode === 'one' ? 'one, at the end' : pr.mode === 'stacked' ? 'one per run' : '');
    delete dd.dataset.sig;
    return;
  }
  if (prs.length >= 2) {
    const dd = setFact(root, 'pr', groupPrWords(prs.length, prs.every((p) => p.merged)));
    delete dd.dataset.sig;
    return;
  }
  const item = prs[0];
  const mb = (row.members || []).find((x) => x.model && x.model.pr && x.model.pr.url === item.url);
  const pr = (mb && mb.model.pr) || (row.model && row.model.pr);
  if (!pr) {
    const dd = setFact(root, 'pr', '');
    delete dd.dataset.sig;
    return;
  }
  const dd = setFact(root, 'pr', 1);
  const sig = `one\n${item.url}\n${pr.id}\n${pr.word}\n${pr.number}`;
  if (dd.dataset.sig !== sig) {
    dd.dataset.sig = sig;
    dd.replaceChildren(prChip(doc, pr, { link: true, number: true }));
  }
}

/**
 * Paint (idempotent). `view`: { row (groupRow output), project, tab, logs:boolean, labels: [] (the members' labels),
 * facts?: { sourceBranch?, pr?: { open, mode }, prBase?, checks?, watch? }, now? }.
 * `deps`: { onAction(id, btn), onTab(tab), onMore(anchor), mountQuestion(slot, member|null), plainQuestion?(slot) (true
 * while the just-mounted slot draws a plain run's form, so the card draws no Answer), answerLabel?(), mountDecisions(host,
 * row), logsHref(member), labelChip(doc, label), paintHead?(acts, slot, head), at?(iso)→'HH:MM', when?(iso)→'Sat 21:04' }.
 * paintHead paints groupHead's head (Create PR, View PR ▾, the stop answers) into the card's action row.
 */
export function paintGroupPage(root, view, deps) {
  const doc = root.ownerDocument;
  const { row } = view;
  const m = row.model;
  const now = view.now ?? Date.now();
  const at = deps.at || ((iso) => clock(Date.parse(iso)));
  const when = deps.when || at;
  root.__onTab = deps.onTab;
  root.__onAction = deps.onAction;
  root.__onMore = deps.onMore || null;
  const offered = (id) => id !== 'logs' || !!view.logs;
  const tab = GROUP_TABS.some(([id]) => id === view.tab) && offered(view.tab) ? view.tab : 'runs';
  const title = root.querySelector('.gpage-title');
  title.textContent = row.title;
  title.title = row.title;   // the heading is one line cut with "…"; the full title is the tooltip
  paintCrumbs(root.querySelector('.gpage-bar .rd-crumbs'), [{ label: 'Runs', href: '#runs' }, { label: row.title }]);
  const crumb = root.querySelector('.gpage-bar .rd-crumb[aria-current]');
  if (crumb) crumb.title = `${row.title} · ${groupKindWord(row)}`;   // the group's kind reads in the tooltip, not a chip
  // The status line: the dot, the state word, the project, when it started (or finished).
  const stateLine = root.querySelector('.gpage-state');
  if (!stateLine.__sl) {
    const d = el(doc, 'span', '');
    const w = el(doc, 'b', 'gpage-state-word');
    const rest = el(doc, 'span', 'gpage-state-rest');
    stateLine.append(d, w, rest);
    stateLine.__sl = { d, w, rest };
  }
  const { d: sdot, w: sword, rest: srest } = stateLine.__sl;
  paintStatusDot(sdot, m);
  const word = m.state === 'ready' ? 'Ready to ship' : (RUN_STATES[m.state] || {}).word || m.word;
  if (sword.textContent !== word) sword.textContent = word;
  const settled = m.state === 'ready' || m.state === 'in-review' || m.state === 'merged';
  const started = (row.members || []).map((mb) => mb.startedAt).find(Boolean);
  const ended = [...(row.members || [])].reverse().map((mb) => (mb.run && (mb.run.endedAt || mb.run.finishedAt)) || null).find(Boolean);
  const stamp = settled && (ended || started) ? `finished ${when(ended || started)}` : started ? `started ${when(started)}` : '';
  const restText = [view.project, stamp].filter(Boolean).map((t) => ` · ${t}`).join('');
  if (srest.textContent !== restText) srest.textContent = restText;
  stateLine.dataset.state = m.state;
  // The card.
  const cur = (row.members || []).find((mb) => mb.model === m.current) || null;
  const planningStop = !!row.stop && (row.members || []).some((mb) => mb.plans && mb.position === row.stop.position);
  const ctx = { now, clock: groupClock, at, facts: view.facts || {} };
  const gc = groupCard(row, ctx);
  const question = root.querySelector('.gpage-question');
  deps.mountQuestion(question, cur);
  const plainForm = typeof deps.plainQuestion === 'function' && deps.plainQuestion(question) === true;
  const stopOpen = 'stop' in question.dataset && !question.hidden;
  const labels = gc.action ? gc.action.labels : {};
  const stopWaiting = row.stop && row.stop.waiting === 0;
  const words = { cancel: labels['seq-cancel'], skip: labels['seq-skip'], retry: labels['seq-retry'], ...(stopWaiting ? { endHere: labels['seq-skip'] } : {}) };
  const prs = groupPrList(row);
  const head = groupHead({ state: m.state, prs, stop: row.stop || null, planning: planningStop,
    words: gc.action && !(row.stop && isGrowStop(row.stop)) ? words : null });
  const answer = deps.answerLabel ? deps.answerLabel() : '';
  paintGroupCard(root.querySelector('.gcard'), gc, {
    cost: row.costUsd > 0 ? fmtUsd(row.costUsd) : '', onAction: deps.onAction, head, paintHead: deps.paintHead,
    labels: answer ? { answer } : {}, plain: answerFieldOpen(question) ? ['answer'] : [], skip: stopOpen || plainForm ? ['answer'] : [] });
  // The header buttons: Stop run k while a run goes, Archive once nothing goes or waits, neither while a run waits on a call.
  const members = row.members || [];
  // Stop is offered only where the group model offers it: a finished chain whose PR needs a person offers its PR, not Stop.
  const live = Array.isArray(m.actions) && m.actions.includes('stop') && members.some((mb) => mb.model && LIVE_STATE.has(mb.model.state));
  const waiting = members.some((mb) => mb.model && mb.model.state === 'waiting');
  const stop = root.querySelector('.gpage-stop');
  const archive = root.querySelector('.gpage-archive');
  const longText = !cur ? 'Stop' : cur.plans ? 'Stop the planning run' : `Stop run ${memberRunNumber(row, cur) ?? cur.position}`;
  stop.hidden = !live;
  if (live) stop.dataset.modelAction = 'stop'; else delete stop.dataset.modelAction;
  stop.title = longText;
  const long = stop.querySelector('.gpage-stop-long');
  if (long.textContent !== longText) long.textContent = longText;
  archive.hidden = live || waiting;
  for (const t of root.querySelectorAll('.gpage-tabs .rd-tab')) {
    t.hidden = !offered(t.dataset.tab);
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
    t.classList.toggle('active', t.dataset.tab === tab);
  }
  for (const p of root.querySelectorAll('.gpage-panel')) p.hidden = p.dataset.tab !== tab;
  // The Runs tab: a frame that changes nothing keeps the nodes (a focused row, the scroll anchor).
  const items = [...(row.planning && row.planning.model ? [{ ...row.planning, isPlanning: true }] : []), ...members];
  const mctx = { now, clock: groupClock, at };
  const curOf = row.stop && !isGrowStop(row.stop) ? members.find((mb) => !mb.plans && mb.position === row.stop.position) || cur : cur;
  keepUnchanged(root.querySelector('.gruns'), items.map((mb) => memberRow(doc, row, mb, mctx, !!curOf && mb === curOf && !settled)));
  // The facts footer.
  const f = view.facts || {};
  setFact(root, 'project', view.project || '');
  setFact(root, 'from', f.sourceBranch || '');
  paintPrFact(root, doc, row, prs, f);
  const labelsHost = setFact(root, 'labels', (view.labels || []).length);
  const labelList = view.labels || [];
  if (labelsHost.dataset.sig !== labelList.join('\n')) {
    labelsHost.dataset.sig = labelList.join('\n');
    labelsHost.replaceChildren(...labelList.map((l) => (deps.labelChip ? deps.labelChip(doc, l) : el(doc, 'span', 'label-chip', l))));
  }
  if (tab === 'decisions') deps.mountDecisions(root.querySelector('.gpage-decisions'), row);
  keepUnchanged(root.querySelector('.gpage-logs'), runLogItems(row, deps.logsHref).map((it) => {
    const li = el(doc, 'li', 'gpage-log');
    const a = el(doc, 'a', 'btn btn-sm btn-quiet', 'Open logs');
    a.setAttribute('href', it.href);
    li.append(el(doc, 'span', 'gpage-log-title', it.title), a);
    return li;
  }));
}

/** Slice 5 (E3): the group's run-log links, one per member: its title (`{number} · {title}` for a numbered member,
 *  `(untitled)` without one), its logs page and whether it has a run. A growing sequence's planning run has no number. */
export function runLogItems(row, logsHref) {
  const numbered = (mb) => !mb.adhoc && !mb.plans && row.groupKind !== 'user';
  return (row.members || []).map((mb, i) => ({ key: `member-${i}`,
    title: `${numbered(mb) ? `${memberRunNumber(row, mb) ?? mb.position} · ` : ''}${mb.title || '(untitled)'}`,
    href: logsHref(mb), hasRun: !!mb.pipelineId }));
}

/** D15: the plan / gate receipts a run already carries client-side (its ledger rows, progressFacts.reviews and its
 *  manifest's labels). No fetch. A finished member whose raw run is only its History row has none. */
export function runReceipts(run) {
  const r = run || {};
  const nodes = (r.stepper && r.stepper.graph && r.stepper.graph.nodes) || [];
  const node = (id) => nodes.find((n) => n && n.id === id) || null;
  const out = [];
  const planned = (r.steps || []).some((s) => s && s.status === 'done' && (node(s.nodeId) || {}).key === 'planner');
  if (planned) out.push('Plan accepted');
  const reviews = (r.progressFacts && r.progressFacts.reviews) || {};
  for (const [id, f] of Object.entries(reviews)) {
    const n = node(id);
    if (!n || !f) continue;
    const b = Number(f.blocking) || 0;
    const fx = Number(f.fixed) || 0;   // blockers a refiner fixed in this pass
    out.push(`${n.label || n.key || id} · pass ${Number(f.pass) || 1} · ${b ? `${b} blocking, sent back` : 'passed'}${fx ? `, ${fx} fixed` : ''}`);
  }
  return out;
}
