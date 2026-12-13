// ui/public/scheduled-runs/schedule-model.mjs
// The Schedules page as data: every grouping rule of the page, pure (no DOM, no fetch, no clock). The view
// (schedules-view.mjs) draws exactly what `pageModel` returns; the words come from schedule-words.mjs.
//
//   pageModel({ schedules, tickets, chains, stoppedChains, groups, starts, monthStarts, feed, problems, defaults, now, tz, day,
//               doneLimit = 40, deps: { personShown, personLabel, projectLabel, groupHrefOf, workflowLabel, gitOn } })
//     -> { headline, empty, ran, needs, done: { rows, unread, more }, dayView, timed, rows, waiting, calendar, nextAt, dismissAll }
//
// `rows` are the lines of runs (One after another): `{ key, kind, head, rows, foot, ref }`, where `head` is the run the
// others wait for (`{ title, mark, text, tone, since, rail, open }` or null) and `waiting` counts their waiting cards.
//
// Done is what already ran, newest first, `doneLimit` rows at most; `more` says rows wait past them (the view's Load
// more asks for the next 40). The view loads at least `doneLimit + 1` starts while the server has them.
//
// Inputs: GET /api/schedules (schedules with lastRun, tickets, chains, stoppedChains), the app's state.runGroups
// (`groups`), GET /api/schedules/history (`starts`, newest first), the schedule notices (`feed`) and the unresolved
// problems among them (`problems`). `day` is a picked 'YYYY-MM-DD' or null.

import { nextOccurrence, occurrencesBetween, describeRule, zonedParts } from '../../../src/shared/schedule/recurrence.mjs';
import { prRowText } from '../pr-auto-view.mjs';
import {
  toMs, dayNumber, weekdayOf, dayStart, weekdayShort, MONTHS, MONTHS_LONG, inWords, dayTitle, timeOf, dayWord,
  chipWords, groupOf, onceSentence, closedRule, graceWords, ruleLines, lastRunLine, outcomeWords, KIND, afterWord,
  plainFeedMessage, localMessage, memberWhen, memberChip, cancelWaitingLabel, headline, isResumeTicket, defragRowWords, defragScopeDetail,
  lineSpot, afterName, headWords, timeHeadWords, stopTitle, behindWords,
} from './schedule-words.mjs';

// The server parks an after-ticket at this sentinel time (src/core/scheduler.mjs AFTER_RUN_AT, server-only). The page
// tells timed from after-run tickets by `after`; the literal only keeps a stray sentinel off the clock.
const AFTER_RUN_AT = '9999-12-31T00:00:00.000Z';
const DAY = 86_400_000;
/** A notice whose cause no longer stands is a Needs you card for this many days, then only a row in Done. */
const REPORT_DAYS = 7;
// The calendar's horizon is at most six weeks; a rule's slots are at least 15 minutes apart (recurrence.mjs
// MIN_SPACING_MINUTES): about 4,000 starts. The cap only guards a malformed rule.
const OCCURRENCE_CAP = 20_000;
// A series' coming starts up to a horizon, per schedule object: GET /api/schedules hands new objects on each load, so
// every paint between two loads reads the list once worked out (the view repaints on every press and frame).
const occurrenceMemo = new WeakMap();
const WAITING_STATUS = new Set(['scheduled', 'missed']);
/** Notice kinds a past start already shows: such a notice is not a row of its own in Done. */
const CARRIED = new Set(['missed', 'failed', 'completed', 'run_error', 'run_paused', 'started', 'skipped', 'late', 'retrying', 'ended', 'canceled']);
const FAMILY_TONE = { amber: 'amber', red: 'red', green: 'green', blue: 'ink', grey: 'muted', peach: 'amber' };
const GROWTH_REASONS = new Set(['open-plans', 'no-plans', 'too-many', 'refused']);

const isResolved = (n) => !!n.resolvedAt;
const isUnread = (n) => !!n.unread && !isResolved(n);
const quoted = (s) => `‘${s}’`;

function row(o) {
  return { key: '', kind: 'once', t1: '', t2: '', title: '', rule: '', project: '', series: false, dot: null, unread: false,
    eta: '', etaTone: 'ink', etaAt: null, chevron: true, item: null, open: null, rail: null, target: null, at: null,
    // A memory defragment's scope words for the meta line ('' for every other run; Done rows' starts carry no summary).
    defrag: defragRowWords(o.item && o.item.summary), ...o };
}

/** The month's grid in `tz`: Monday of the first week to Sunday of the last, as civil day numbers. */
function monthGrid(now, tz) {
  const np = zonedParts(now, tz);
  const firstNo = Math.floor(Date.UTC(np.y, np.m - 1, 1) / DAY);
  const lastNo = Math.floor(Date.UTC(np.y, np.m, 0) / DAY);
  return { np, gridStart: firstNo - weekdayOf(firstNo), gridEnd: lastNo + (6 - weekdayOf(lastNo)) };
}

/** The days the calendar draws for `now`: the month's grid. `fromMs`: the first day's start; `endMs`: the last
 *  day's last millisecond. */
export function calendarRange(now, tz) {
  const { gridStart, gridEnd } = monthGrid(now, tz);
  return { fromMs: dayStart(gridStart, tz), endMs: dayStart(gridEnd + 1, tz) - 1 };
}

export function pageModel(input) {
  const {
    schedules = [], tickets = [], chains = [], stoppedChains = [], groups = [], starts = [], feed = [], problems = [],
    now, tz, day = null, doneLimit = 40,
    // The past starts of calendarRange (the view reads them by range); null: the calendar reads `starts`.
    monthStarts = null,
  } = input;
  const deps = {
    personShown: () => '', personLabel: () => '', projectLabel: () => '', groupHrefOf: () => null,
    workflowLabel: (id) => id || '', gitOn: () => true, ...(input.deps || {}),
  };
  const project = (item) => (item ? deps.projectLabel(item) || '' : '');
  const shown = (v) => (v ? deps.personShown(v) || '' : '');
  /** A notice's words, every UTC instant in them as a local time and day. */
  const noticeText = (message) => localMessage(plainFeedMessage(message).text, now, tz);

  // ── 1. sequences first: their member tickets are never plain rows ────────────────────────────────────────────
  const allSequences = groups.filter((g) => g && g.kind === 'sequence');
  const sequences = allSequences.filter((g) => !['done', 'canceled', 'skipped'].includes(g.state));
  const seqTickets = new Set(sequences.flatMap((g) => (g.members || []).map((m) => m.ticketId).filter(Boolean)));
  const ticketById = new Map(tickets.map((t) => [t.id, t]));
  const openTickets = tickets.filter((t) => !seqTickets.has(t.id));
  const touchesSequence = (c) => (c.members || []).some((m) => m.ticketId && seqTickets.has(m.ticketId));
  // GET /api/schedules keeps an all-done chain while it ships (D8, for Runs): here it has nothing left to start.
  const allDone = (c) => (c.members || []).length > 0 && c.members.every((m) => m.state === 'done');
  const liveChains = chains.filter((c) => !touchesSequence(c) && !allDone(c));
  const stopped = stoppedChains.filter((c) => !touchesSequence(c));
  const chainTickets = new Set([...liveChains, ...stopped].flatMap((c) => c.members.map((m) => m.ticketId).filter(Boolean)));
  const statusOf = (m) => m.ticketStatus || (m.ticketId && ticketById.has(m.ticketId) ? ticketById.get(m.ticketId).status : null);
  // A member a run sequence owns (a finished one too: a live one hides the whole row): the chain verbs never touch it
  // (src/core/schedule-chains.mjs), so it is never counted as waiting nor started anyway.
  const allSeqTickets = new Set(allSequences.flatMap((g) => (g.members || []).map((m) => m.ticketId).filter(Boolean)));
  const seqOwned = (m) => !!m.ticketId && (allSeqTickets.has(m.ticketId)
    || !!(ticketById.get(m.ticketId) && ticketById.get(m.ticketId).after && ticketById.get(m.ticketId).after.policy === 'hold'));
  const waitsHere = (m) => !seqOwned(m) && WAITING_STATUS.has(statusOf(m));
  // A member with nothing left to start: its ticket was canceled, skipped or failed before it made a run. It is not a
  // row of the group (it neither waits nor runs) and nothing can be added after it.
  const gone = (m) => m.state === 'failed' && !m.pipelineId && statusOf(m) !== 'missed';

  // A sequence a start or notice belongs to (every sequence, finished ones too): its group page is where it opens.
  const groupOfRef = ({ ticketId = null, pipelineId = null }) => allSequences.find((g) => (g.members || [])
    .some((m) => (ticketId && m.ticketId === ticketId) || (pipelineId && m.pipelineId === pipelineId))) || null;

  // ── details (today's Details list, as pairs) ─────────────────────────────────────────────────────────────────
  function detailsOf(item) {
    if (!item) return [];
    const sm = item.summary || {};
    const src = sm.source && sm.source.type === 'plugin' ? sm.source : null;
    const git = deps.gitOn();
    const recurring = item.kind === 'recurring';
    const pol = item.after && item.after.policy;
    return [
      ['Task', src ? `${src.plugin} · ${src.taskId} (fetched when the run starts)` : (sm.prompt || '—')],
      ['Workflow', sm.workflowId ? deps.workflowLabel(sm.workflowId) || '' : ''],
      ['Memory scope', defragScopeDetail(sm, project(item))],
      ['Project', project(item)],
      ['Created by', shown(item.createdBy)],
      shown(item.updatedBy) && shown(item.updatedBy) !== shown(item.createdBy) ? ['Changed by', shown(item.updatedBy)] : null,
      item.after ? ['After', `${(item.after.title || String(item.after.id || '').slice(0, 8))} · ${afterWord(item.after, { waiting: item.status === 'scheduled' })}`] : null,
      item.after ? ['If it fails', pol === 'any' ? 'Start anyway' : pol === 'hold' ? 'Wait for its run sequence' : 'Do not start'] : null,
      git ? ['Source branch', item.sourceFromPrevious ? 'the run before it' : (sm.sourceBranch || '')] : null,
      git ? ['Feature branch', sm.sameAsSource ? 'none (commits onto the source branch)'
        : (sm.featureBranch ? (recurring ? `${sm.featureBranch}-<date>` : sm.featureBranch) : '')] : null,
      ['Guardrails', sm.guardrailsId && sm.guardrailsId !== 'permissive' ? sm.guardrailsId : ''],
      ['Preset', item.presetId ? (item.presetName ? `${item.presetName} (read when the run starts)`
        : `${item.presetGoneName || 'A preset'} (deleted: the next run will fail)`) : ''],
      ['Pull request', prRowText(sm.pr)],
      ['Extra files', sm.extras ? String(sm.extras) : ''],
      ['Mock run', sm.mock ? 'Yes, no model is called' : ''],
      item.after ? null : ['If Worca is not running', item.ifMissed === 'skip' ? 'Skip it' : `Start it late, at most ${graceWords(item.graceMin ?? 360)}`],
      recurring ? ['If the previous run is still going', { skip: 'Skip this one', queue: 'Wait, then start', start: 'Start anyway' }[item.overlap]] : null,
      recurring ? ['Pause after failures in a row', item.maxFailures ? String(item.maxFailures) : 'Never'] : null,
      recurring ? ['Runs so far', String(item.runsCount ?? 0)] : null,
      item.ownerPid != null && item.status === 'scheduled' ? ['Held by', 'a waiting terminal (worca --wait), which starts the run'] : null,
    ].filter((r) => r && r[1]);
  }

  // ── open bodies ──────────────────────────────────────────────────────────────────────────────────────────────
  const runAct = (t) => (isResumeTicket(t) ? { act: 'resume', label: 'Resume now', tone: 'primary' } : { act: 'run', label: 'Run now', tone: 'primary' });
  function onceBody(t, at, head) {
    return {
      sentence: onceSentence(at, now, tz), chips: [chipWords(at, now, tz)], lastLine: '', rules: ruleLines(t, { chainHead: head }),
      details: detailsOf(t),
      actions: t.status === 'firing' ? [] : [
        runAct(t),
        { act: 'change', label: 'Change time', tone: 'outline' },
        { act: 'after', label: head ? 'Add a run after this one' : 'Add a run after', tone: 'outline' },
        { act: 'cancel', label: head ? 'Cancel this run' : 'Cancel', tone: 'danger' },
      ],
    };
  }
  function memberBody(t, prevPos, prev, before, isNext, { sequence = false } = {}) {
    const policy = sequence ? 'hold' : (t.after && t.after.policy) || 'done';
    const hold = policy === 'hold';
    return {
      sentence: memberWhen(prevPos, prev, policy), chips: [memberChip(prevPos, prev, before, isNext)], lastLine: '',
      rules: hold ? ['Waits for its run sequence'] : ruleLines(t), details: detailsOf(t),
      actions: hold || t.status === 'firing' ? [] : [
        runAct(t),
        { act: 'change', label: 'Change', tone: 'outline' },
        { act: 'after', label: 'Add a run after this one', tone: 'outline' },
        { act: 'cancel', label: 'Cancel this run', tone: 'danger' },
      ],
    };
  }

  // A series' coming starts: its next run first (a Skip next moves it), then the rule's steps, until `until`.
  function occurrences(s, until, max = OCCURRENCE_CAP) {
    const none = { list: [], days: [] };
    if (!s || s.status !== 'active' || !s.rule) return none;
    // An "after N runs" end: only the runs it has left (the waiting one is not counted yet: the server counts a run
    // when it starts). A count that is not a whole number caps nothing.
    const end = s.rule.end;
    const count = end && end.type === 'count' ? Number(end.count) : NaN;
    const left = Number.isInteger(count) ? Math.max(0, count - (Number(s.runsCount) || 0)) : Infinity;
    max = Math.min(max, left);
    let first = toMs(s.nextRunAt);
    if (!Number.isFinite(first)) first = nextOccurrence(s.rule, now);
    if (first == null || !(first < until) || max < 1) return none;
    const memoKey = `${first}|${until}|${max}|${tz}`;
    if (!occurrenceMemo.has(s)) occurrenceMemo.set(s, new Map());
    const memo = occurrenceMemo.get(s);
    if (!memo.has(memoKey)) {
      const list = [first, ...occurrencesBetween(s.rule, first, until, max - 1)];
      // The day of each start in the page's zone, read once with the list: the starts ascend, so the zone is read once
      // per day boundary, not once per start.
      const days = [];
      let no = list.length ? dayNumber(list[0], tz) : 0;
      let next = dayStart(no + 1, tz);
      for (const at of list) {
        while (at >= next) { no += 1; next = dayStart(no + 1, tz); }
        days.push(no);
      }
      memo.set(memoKey, { list, days });
    }
    return memo.get(memoKey);
  }
  function seriesBody(s) {
    const paused = s.status === 'paused', ended = s.status !== 'active' && !paused;
    const chips = paused ? ['Paused, no next start'] : ended ? [] : occurrences(s, Infinity, 3).list.map((at) => chipWords(at, now, tz));
    const actions = ended ? [{ act: 'delete', label: 'Delete', tone: 'danger' }] : [
      { act: 'run', label: 'Run now', tone: 'primary' },
      ...(paused ? [] : [{ act: 'skip', label: 'Skip next', tone: 'outline' }]),
      { act: 'edit', label: 'Edit', tone: 'outline' },
      { act: 'switch', label: paused ? 'Off' : 'On', tone: 'switch', on: !paused },
      { act: 'delete', label: 'Delete', tone: 'danger' },
    ];
    return { sentence: describeRule(s.rule), chips, lastLine: lastRunLine(s.lastRun, now, tz), rules: ruleLines(s), details: detailsOf(s), actions };
  }

  // ── 2. "At a time" ──────────────────────────────────────────────────────────────────────────────────────────
  const timedTickets = openTickets.filter((t) => (t.status === 'scheduled' || t.status === 'firing') && !t.after && !t.scheduleId
    && t.runAt !== AFTER_RUN_AT && Number.isFinite(toMs(t.runAt)));
  // A plain chain whose first run is a timed ticket that has not fired: that ticket heads the row in "At a time".
  const headChain = new Map();
  for (const c of liveChains) {
    const first = c.members[0];
    const t = first && first.ticketId ? ticketById.get(first.ticketId) : null;
    if (t && timedTickets.includes(t)) headChain.set(t.id, c);
  }
  function onceRow(t, { eta = true } = {}) {
    const at = toMs(t.runAt);
    const head = headChain.get(t.id);
    const firing = t.status === 'firing';
    return row({
      key: `t:${t.id}`, kind: 'once', t1: timeOf(at, tz), t2: '', title: t.title || 'Scheduled run',
      rule: closedRule(t), project: project(t), eta: eta ? (firing ? 'starting now' : inWords(at - now)) : '', etaAt: eta ? at : null,
      item: t, open: onceBody(t, at, !!head), at,
    });
  }
  function seriesRow(s, at = null, { eta = true } = {}) {
    const live = at != null;
    const why = s.status === 'paused'
      ? (s.pauseReason === 'failure_streak' ? `paused after ${s.maxFailures} failure${s.maxFailures === 1 ? '' : 's'}` : s.pauseReason === 'user' ? 'paused by you' : 'paused')
      : 'ended';
    return row({
      key: `s:${s.id}`, kind: 'series', t1: live ? timeOf(at, tz) : 'Off', title: s.title || 'Repeating schedule', rule: closedRule(s),
      project: project(s), series: true, eta: live ? (eta ? inWords(at - now) : '') : why, etaTone: live ? 'ink' : 'muted',
      etaAt: live && eta ? at : null, item: s, open: seriesBody(s), at,
    });
  }
  const entries = timedTickets.map((t) => ({ at: toMs(t.runAt), row: onceRow(t) }));
  const pausedRows = [];
  for (const s of schedules) {
    const at = toMs(s.nextRunAt);
    if (s.status === 'active' && Number.isFinite(at)) entries.push({ at, row: seriesRow(s, at) });
    else pausedRows.push(seriesRow(s));
  }
  entries.sort((a, b) => a.at - b.at || a.row.title.localeCompare(b.row.title));
  let timed = [];
  for (const e of entries) {
    const g = groupOf(e.at, now, tz);
    const last = timed[timed.length - 1];
    if (last && last.key === g.key) last.rows.push(e.row);
    else timed.push({ ...g, rows: [e.row] });
  }
  if (pausedRows.length) timed.push({ key: 'paused', title: 'Paused', sub: '', rows: pausedRows.sort((a, b) => a.title.localeCompare(b.title)) });
  const nextAt = entries.length ? entries[0].at : null;

  // ── 3. "One after another" ───────────────────────────────────────────────────────────────────────────────────
  // The run a member waits for, as memberWhen/memberChip/headWords read it.
  const enrich = (m, own) => ({
    ...m, ticketStatus: statusOf(m), firing: statusOf(m) === 'firing',
    interrupted: m.state === 'current' && !!(own && own.after && own.after.status === 'interrupted'),
  });
  function prevFromAfter(a) {
    const st = a && a.status;
    const base = { title: (a && a.title) || null, pipelineId: (a && (a.pipelineId || (a.kind === 'pipeline' ? a.id : null))) || null };
    if (st === 'interrupted') return { ...base, state: 'current', interrupted: true };
    if (['running', 'starting', 'created', 'pausing', 'paused', 'fired', 'firing'].includes(st)) return { ...base, state: 'current', firing: st === 'firing' };
    if (st === 'done') return { ...base, state: 'done' };
    if (['error', 'stopped'].includes(st)) return { ...base, state: 'failed', runStatus: st };
    if (['missed', 'canceled', 'skipped', 'failed'].includes(st)) return { ...base, state: 'failed', pipelineId: null, ticketStatus: 'missed' };
    return { ...base, state: 'waiting' };
  }
  // The run clock of what a waiting ticket waits for (GET /api/schedules resolves it into `after`).
  const clockOf = (a) => (a ? { runStatus: a.status || null, runningSince: a.runningSince } : {});
  const memberStarted = (m) => m.state === 'done' || m.state === 'current' || m.state === 'skipped'
    || (m.state === 'failed' && !!m.pipelineId && statusOf(m) !== 'missed');

  // A line's head: the run the others wait for, in headWords' words. Its Open run goes to that run: only once it made
  // one, or while it starts (a fired ticket's id is its runId); never for a run that has not started.
  function lineHead(prev, { runId = null, projectDir = null, projectKey = null } = {}) {
    const words = headWords(prev, now);
    if (!words) return null;
    const pipelineId = prev.pipelineId || null;
    const opens = !!pipelineId || (prev.state === 'current' && !!runId);
    return { title: prev.title || 'Scheduled run', ...words,
      open: opens ? { runId: runId || null, pipelineId, projectDir: projectDir || null, projectKey: projectKey || null } : null };
  }
  // A line whose first run has a start time: the clock, and no Open run (nothing ran yet).
  const timeHead = (title, at) => ({ title: title || 'Scheduled run', ...timeHeadWords(at, now, tz), open: null });
  // A waiting card of a line. `stopped`: its line stopped, so its first card cannot start.
  function lineRow(idx, count, { key, title, rule, item, open, firing, stopped, hasHead, projectName }) {
    const blocked = stopped && idx === 0;
    return row({
      key, kind: 'member', t1: lineSpot(idx), t2: 'in line', title, rule, project: projectName,
      eta: blocked ? 'cannot start' : firing ? 'starting now' : '', etaTone: blocked ? 'warn' : 'ink', chevron: !!open, item, open,
      rail: { first: idx === 0 && !hasHead, last: idx === count - 1, next: idx === 0 },
    });
  }
  // A line is drawn only when it has waiting cards or a foot (a planning-only run sequence has neither).
  const line = (g) => ({ ...g, head: g.head ? { ...g.head, rail: g.rows.length > 0 } : null });
  const historyKeyOf = (m) => (m && (m.historyKey || m.projectKey)) || null;

  function chainGroup(c, isStopped) {
    const ms = c.members;
    const headTicket = ms[0] && ms[0].ticketId && headChain.get(ms[0].ticketId) === c ? ticketById.get(ms[0].ticketId) : null;
    // The cards: the runs that have not started (in a fork, a run that runs is a head, never a card).
    const listed = ms.map((m, i) => ({ m, i })).filter(({ m, i }) => !memberStarted(m) && !(i === 0 && headTicket) && !gone(m));
    // The head: the timed first run, else the run right before the first card, else the row's last run.
    let head = null;
    if (headTicket) {
      const title = headTicket.title || ms[0].title;
      head = headTicket.status === 'firing'
        ? lineHead({ title, state: 'current', firing: true }, { runId: headTicket.id, projectDir: headTicket.projectDir, projectKey: historyKeyOf(ms[0]) || headTicket.projectKey })
        : timeHead(title, toMs(headTicket.runAt));
    } else if (listed.length) {
      const t = listed[0].m.ticketId ? ticketById.get(listed[0].m.ticketId) : null;
      const pos = listed[0].m.after || null;
      if (pos) {
        const pm = ms[pos - 1];
        head = lineHead({ ...enrich(pm, t), ...clockOf(t && t.after) },
          { runId: pm.ticketId, projectDir: pm.projectDir || (t && t.projectDir), projectKey: historyKeyOf(pm) });
      } else if (t && t.after) {
        head = lineHead({ ...prevFromAfter(t.after), ...clockOf(t.after) },
          { runId: t.after.kind === 'ticket' ? t.after.id : null, projectDir: t.projectDir, projectKey: t.projectKey });
      }
    } else {
      const lastOn = [...ms].reverse().find((m) => !gone(m));
      if (lastOn) head = lineHead(enrich(lastOn, null), { runId: lastOn.ticketId, projectDir: lastOn.projectDir, projectKey: historyKeyOf(lastOn) });
    }
    const rows = listed.map(({ m }, idx) => {
      const t = m.ticketId ? ticketById.get(m.ticketId) : null;
      const prevPos = m.after || null;
      const prev = prevPos ? enrich(ms[prevPos - 1], t) : prevFromAfter(t && t.after);
      const openable = !!t && statusOf(m) !== 'missed';
      return lineRow(idx, listed.length, {
        key: m.ticketId ? `t:${m.ticketId}` : `p:${m.pipelineId}`, title: m.title || (t && t.title) || 'Scheduled run',
        rule: prevPos || (t && t.after) ? afterName(prev) : 'Once', item: t || m,
        open: openable ? memberBody(t, prevPos, prev, idx, idx === 0) : null,
        firing: !!t && t.status === 'firing', stopped: isStopped, hasHead: !!head, projectName: project(m),
      });
    });
    // The row's end, past any member with nothing left to start; a run is added after it only when it can still be
    // waited on (done, going or waiting: never a missed or failed one).
    const last = [...ms].reverse().find((m) => !gone(m));
    const waitable = last && ['done', 'current', 'waiting'].includes(last.state);
    const addEndHref = !waitable ? null : last.pipelineId ? `#new/after/${last.pipelineId}` : last.ticketId ? `#new/after/t:${last.ticketId}` : null;
    const waiting = ms.filter(waitsHere).length;
    const cancelLabel = waiting > 0 ? cancelWaitingLabel(waiting) : null;
    return line({ key: c.id, kind: 'chain', head, rows, foot: addEndHref || cancelLabel ? { addEndHref, cancelLabel } : null, ref: { chainId: c.id } });
  }

  // A sequence member's state, from its run row's status or its ticket's. One with neither a run nor a ticket never waits:
  // purgeScheduler deletes a canceled or failed ticket after 30 days, a skipped member's too (seqPassedOver reads `skipped`).
  function seqState(m) {
    if (m.pipelineId) {
      if (m.status === 'done') return 'done';
      if (['error', 'stopped', 'failed'].includes(m.status)) return 'failed';
      return 'current';
    }
    const st = (m.ticketId && ticketById.has(m.ticketId) ? ticketById.get(m.ticketId).status : null) || (m.ticket && m.ticket.status) || null;
    if (st === 'scheduled') return 'waiting';
    if (st === 'firing' || st === 'fired') return 'current';
    if (st === 'skipped') return 'skipped';
    return 'failed';
  }
  const seqTicketOf = (m) => (m.ticketId && ticketById.get(m.ticketId)) || (m.ticket ? { ...m.ticket, title: m.title, after: { policy: 'hold' } } : null);
  // A member "Start the next anyway" passed over: skipped (`skipped`; an older server sends none, so also a member whose
  // ticket was canceled before it made a run). It neither waits nor heads a line, and it is never the next run to start.
  const seqPassedOver = (m) => !!m.skipped || (!m.pipelineId && (seqTicketOf(m) || {}).status === 'canceled');
  // A sequence member as the run before another: its run row's status and run clock ride along.
  const seqPrev = (pm) => ({ ...pm, firing: pm.ticketStatus === 'firing', runStatus: pm.status || null, runningSince: pm.runningSince });
  function sequenceGroup(g) {
    const ms = (g.members || []).map((m) => ({ ...m, state: seqState(m), ticketStatus: (seqTicketOf(m) || {}).status || null }));
    const isStopped = g.state === 'stopped' && !!g.stop;
    // The cards: the members that still wait. The run before a member: the last one before it that was not passed over.
    const listed = ms.filter((m) => m.state === 'waiting');
    const before = (m) => ms.filter((x) => x.position < m.position && !seqPassedOver(x)).pop() || null;
    const headOf = (pm) => lineHead(seqPrev(pm), { runId: pm.ticketId, projectDir: (seqTicketOf(pm) || {}).projectDir, projectKey: g.projectKey });
    let head = null;
    const headM = listed.length ? before(listed[0]) : null;
    if (headM) head = headOf(headM);
    else if (listed.length) {
      const first = seqTicketOf(listed[0]);
      const headAt = first && first.status === 'scheduled' && !first.after && first.runAt && first.runAt !== AFTER_RUN_AT ? toMs(first.runAt) : null;
      if (Number.isFinite(headAt)) head = timeHead(listed[0].title, headAt);
    }
    // A timed first member heads the line itself; every other waiting member is a card.
    const cards = head && head.mark === 'time' ? listed.slice(1) : listed;
    const rows = cards.map((m, idx) => {
      const t = seqTicketOf(m);
      const prevM = before(m);
      const prevPos = prevM ? prevM.position : null;
      const prev = prevM ? seqPrev(prevM) : null;
      const openable = !!t && m.ticketStatus !== 'missed';
      return lineRow(idx, cards.length, {
        key: m.ticketId ? `t:${m.ticketId}` : `p:${m.pipelineId}`, title: m.title || 'Scheduled run', rule: prev ? afterName(prev) : 'Once',
        item: t || m, open: openable ? memberBody(t, prevPos, prev, idx, idx === 0, { sequence: true }) : null,
        // The card names its project from its ticket's folder; the group carries only its key.
        firing: m.ticketStatus === 'firing', stopped: isStopped, hasHead: !!head, projectName: project(t && t.projectDir ? t : g),
      });
    });
    const waiting = isStopped ? g.stop.waiting || 0 : ms.filter((m) => m.ticketStatus === 'scheduled').length;
    return line({
      key: `seq:${g.id}`, kind: 'sequence', head, rows, foot: waiting > 0 ? { addEndHref: null, cancelLabel: cancelWaitingLabel(waiting) } : null,
      ref: { sequenceId: g.id },
    });
  }

  // A lone after-run ticket (no row of runs holds it) waits for a run outside the page: that run heads its line.
  function waitGroup(t) {
    const prev = prevFromAfter(t.after);
    const head = lineHead({ ...prev, ...clockOf(t.after) },
      { runId: t.after && t.after.kind === 'ticket' ? t.after.id : null, projectDir: t.projectDir, projectKey: t.projectKey });
    return line({
      key: `wait:${t.id}`, kind: 'wait', head,
      rows: [lineRow(0, 1, {
        key: `t:${t.id}`, title: t.title || 'Scheduled run', rule: afterName(prev), item: t, open: memberBody(t, null, prev, 0, true),
        firing: t.status === 'firing', stopped: false, hasHead: !!head, projectName: project(t),
      })],
      // A run sequence's member (its group not loaded) is answered from its group page: the server refuses its cancel (Δ6).
      foot: t.after && t.after.policy === 'hold' ? null : { addEndHref: `#new/after/t:${t.id}`, cancelLabel: cancelWaitingLabel(1) }, ref: { ticketId: t.id },
    });
  }
  const loneWaits = openTickets.filter((t) => t.after && (t.status === 'scheduled' || t.status === 'firing') && !chainTickets.has(t.id));
  let chainRows = [
    ...liveChains.map((c) => chainGroup(c, false)),
    ...stopped.map((c) => chainGroup(c, true)),
    ...sequences.map(sequenceGroup),
    ...loneWaits.map(waitGroup),
  ].filter((g) => g.rows.length > 0 || !!g.foot);
  // The cards that wait their turn, counted before a picked day empties the section (the headline reads them).
  const waiting = chainRows.reduce((n, g) => n + g.rows.length, 0);

  // ── 6. Needs you ─────────────────────────────────────────────────────────────────────────────────────────────
  const open = problems.filter((n) => !isResolved(n));
  const used = new Set();
  const needs = [];
  for (const c of stopped) {
    const ms = c.members;
    const ids = new Set(ms.map((m) => m.ticketId).filter(Boolean));
    const folded = open.filter((n) => n.ticketId && ids.has(n.ticketId));
    const stopIdx = Math.max(0, ms.findIndex((m) => m.state === 'failed'));
    const km = ms[stopIdx];
    const ranBad = !!km.pipelineId && statusOf(km) !== 'missed';
    const w = ms.filter((m, i) => i > stopIdx && waitsHere(m)).length;
    const startIdx = ms.findIndex((m) => !seqOwned(m) && statusOf(m) === 'missed');
    const waiting = ms.filter(waitsHere).length;
    // Run N starts on the branch of the run before it: when that run never ran, run-now refuses N (409).
    const before = startIdx >= 0 && ms[startIdx].after ? ms[ms[startIdx].after - 1] : null;
    const canStart = startIdx >= 0 && (!before || !!before.pipelineId);
    const st = statusOf(km);
    const reason = ranBad ? (km.runStatus === 'stopped' ? 'stopped' : 'failed')
      : st === 'canceled' ? 'canceled' : st === 'skipped' ? 'skipped' : 'not-started';
    // "Cancel the N that wait" is the line's foot: the card repeats it only when it has no other button. A card never
    // offers Dismiss (it would stand for ever); a stop with nothing to press draws no card, and its notices stay cards.
    const buttons = [
      ...(canStart ? [{ act: 'start-anyway', label: startIdx === stopIdx ? 'Start it anyway' : 'Start the next anyway', primary: true }] : []),
      ...(ranBad ? [{ act: 'open-run', label: 'Open run', primary: !canStart }] : []),
    ];
    if (!buttons.length && waiting > 0) buttons.push({ act: 'cancel-waiting', label: cancelWaitingLabel(waiting), primary: false });
    if (!buttons.length) continue;
    folded.forEach((n) => used.add(n.id));
    needs.push({
      key: `stop:${c.id}`, title: stopTitle(km.title, reason), why: behindWords(w),
      buttons, noticeIds: folded.map((n) => String(n.id)),
      ref: { kind: 'chain', chainId: c.id, startTicketId: canStart ? ms[startIdx].ticketId : null, waiting, ticketId: km.ticketId || null,
        pipelineId: ranBad ? km.pipelineId : null, projectDir: km.projectDir || null, projectKey: historyKeyOf(km) },
    });
  }
  for (const g of sequences.filter((x) => x.state === 'stopped' && x.stop)) {
    const tids = new Set((g.members || []).map((m) => m.ticketId).filter(Boolean));
    const pids = new Set((g.members || []).map((m) => m.pipelineId).filter(Boolean));
    const folded = open.filter((n) => !used.has(n.id) && ((n.pipelineId && pids.has(n.pipelineId)) || (n.ticketId && tids.has(n.ticketId))));
    const { position: k, reason, waiting = 0, alsoSkips = [] } = g.stop;
    const km = (g.members || []).find((m) => m.position === k) || {};
    const growth = GROWTH_REASONS.has(reason);
    let why;
    if (growth) {
      const own = folded.find((n) => n.kind === 'sequence_stopped') || folded[0];
      why = own ? noticeText(own.message) : `Run ${k} stopped.`;
    } else why = behindWords(waiting);
    const skips = new Set(alsoSkips);
    const nextM = (g.members || []).find((m) => m.position > k && !skips.has(m.title) && !seqPassedOver(m) && seqState(m) !== 'done');
    const href = deps.groupHrefOf(g) || null;
    // A growth stop is answered on the group page (Build lives there), never from its planning run (Plan 04 C10).
    const go = !growth && km.pipelineId ? [{ act: 'open-run', label: 'Open run', primary: !nextM }]
      : href ? [{ act: 'open', label: 'Open', primary: false }] : [];
    const buttons = [...(nextM ? [{ act: 'start-anyway', label: 'Start the next anyway', primary: true }] : []), ...go];
    if (!buttons.length && waiting > 0) buttons.push({ act: 'cancel-waiting', label: cancelWaitingLabel(waiting), primary: false });
    if (!buttons.length) continue;
    folded.forEach((n) => used.add(n.id));
    needs.push({
      key: `stop:seq:${g.id}`, title: stopTitle(km.title || g.stop.title, reason), why,
      buttons, noticeIds: folded.map((n) => String(n.id)),
      ref: { kind: 'sequence', sequenceId: g.id, href, waiting, ticketId: km.ticketId || null, pipelineId: km.pipelineId || null,
        projectDir: (seqTicketOf(km) || {}).projectDir || null, projectKey: g.projectKey || null },
    });
  }
  const scheduleById = new Map(schedules.map((s) => [s.id, s]));
  const dismiss = { act: 'dismiss', label: 'Dismiss', primary: false };
  const openRun = (primary = false) => ({ act: 'open-run', label: 'Open run', primary });
  const dueWords = (t, n) => {
    const due = toMs(t.runAt);
    if (t.after || t.runAt === AFTER_RUN_AT || !Number.isFinite(due)) return t.failReason || noticeText(n.message);
    const lead = `Due ${dayWord(due, now, tz)} at ${timeOf(due, tz)}.`;
    if (t.failReason === 'Worca was not running.') {
      const back = toMs(n.createdAt);
      return Number.isFinite(back) ? `${lead} Worca was closed until ${timeOf(back, tz)}.` : `${lead} ${t.failReason}`;
    }
    return t.failReason ? `${lead} ${t.failReason}` : lead;
  };
  const rest = open.filter((n) => !used.has(n.id)).sort((a, b) => (toMs(b.createdAt) || 0) - (toMs(a.createdAt) || 0) || Number(b.id) - Number(a.id));
  for (const n of rest) {
    const t = n.ticketId ? ticketById.get(n.ticketId) : null;
    const s = scheduleById.get(n.scheduleId || (t && t.scheduleId)) || null;
    // A card while its cause still stands (a one-off still missed that the page can start or cancel, a series still
    // paused), else for REPORT_DAYS; older ones are rows in Done only. A run sequence's ticket (a finished one's too):
    // the server refuses Run now, Cancel and Reschedule on it.
    const owned = !!t && seqOwned({ ticketId: t.id });
    const oneOff = n.kind === 'missed' && t && t.status === 'missed' && !t.scheduleId;
    const standing = (oneOff && !owned) || (n.kind === 'paused' && s && s.status === 'paused');
    if (!standing && !(now - toMs(n.createdAt) <= REPORT_DAYS * DAY)) continue;
    const title = (t && t.title) || (s && s.title) || n.title || 'Scheduled run';
    const plain = noticeText(n.message);
    const group = groupOfRef(n);
    const ref = { kind: 'notice', ticketId: n.ticketId || null, scheduleId: n.scheduleId || (t && t.scheduleId) || null, pipelineId: n.pipelineId || null,
      projectDir: n.projectDir || (t && t.projectDir) || null, href: group ? deps.groupHrefOf(group) || null : null, item: t || s || null };
    let card;
    if (oneOff && owned) {
      card = { title: `${quoted(title)} did not start`, why: dueWords(t, n), ref,
        buttons: [...(ref.href ? [{ act: 'open', label: 'Open', primary: false }] : []), dismiss] };
    } else if (oneOff) {
      card = { title: `${quoted(title)} did not start`, why: dueWords(t, n), ref: { ...ref, kind: 'ticket' },
        buttons: [{ ...runAct(t), primary: true, tone: undefined }, { act: 'cancel', label: 'Cancel it', primary: false }, { act: 'reschedule', label: 'Reschedule', primary: false }] };
    } else if (n.kind === 'missed' && s) {
      card = { title: `${quoted(title)} did not start`, why: t ? dueWords(t, n) : plain, ref: { ...ref, kind: 'series' },
        buttons: [{ act: 'run-series', label: 'Run now', primary: true }, dismiss] };
    } else if (n.kind === 'failed') {
      card = { title: `${quoted(title)} could not start`, why: (t && t.failReason) || plain, ref, buttons: [dismiss, ...(n.pipelineId ? [openRun()] : [])] };
    } else if (n.kind === 'paused') {
      const max = s ? s.maxFailures : null;
      card = { title: `${quoted(title)} paused after ${max} failure${max === 1 ? '' : 's'}`, why: plain, ref: { ...ref, kind: 'series' },
        buttons: [{ act: 'resume-series', label: 'Resume schedule', primary: true }, dismiss] };
    } else if (n.kind === 'run_error') {
      card = { title: `${quoted(title)} ended with an error`, why: plain, ref, buttons: [openRun(true), dismiss] };
    } else if (n.kind === 'run_paused') {
      card = { title: `${quoted(title)} is paused`, why: plain, ref, buttons: [openRun(), dismiss] };
    } else {
      // Plan 04 C10: a stopped sequence's notice opens its group page, never its run; no group, no Open.
      const open1 = ref.href ? [{ act: 'open', label: 'Open', primary: false }] : [];
      const go = n.kind === 'sequence_stopped' ? open1 : n.pipelineId ? [openRun()] : open1;
      card = { title: n.title || (KIND[n.kind] ? KIND[n.kind][0] : 'Notice'), why: plain, ref, buttons: [...go, dismiss] };
    }
    card.buttons = card.buttons.map(({ act, label, primary }) => ({ act, label, primary: !!primary }));
    needs.push({ key: `n:${n.id}`, ...card, noticeIds: [String(n.id)] });
  }
  // "Dismiss all": the notices of every card that has a Dismiss of its own, from two such cards.
  const dismissable = needs.filter((c) => c.buttons.some((b) => b.act === 'dismiss'));
  const dismissAll = dismissable.length >= 2 ? { noticeIds: dismissable.flatMap((c) => c.noticeIds) } : null;

  // ── 10. empty, headline ──────────────────────────────────────────────────────────────────────────────────────
  // Each stopped line and each open notice is a Needs you card; a planning-only run sequence draws no line (D6).
  const empty = !schedules.length && !tickets.length && !chainRows.length && !needs.length;

  // ── 7. Done ──────────────────────────────────────────────────────────────────────────────────────────────────
  const startTickets = new Set(starts.map((s) => s.ticketId).filter(Boolean));
  const carried = (n) => !!n.ticketId && startTickets.has(n.ticketId) && CARRIED.has(n.kind);
  const carriedBy = new Map();
  for (const n of feed) if (carried(n)) carriedBy.set(n.ticketId, [...(carriedBy.get(n.ticketId) || []), n]);
  const pastDay = (at) => {
    const d = dayNumber(at, tz) - dayNumber(now, tz);
    if (d === 0) return 'Today';
    if (d === -1) return 'Yesterday';
    if (d >= -6 && d < 0) return weekdayShort(at, tz);
    const p = zonedParts(at, tz);
    return `${MONTHS[p.m - 1]} ${p.d}`;
  };
  const people = { personShown: deps.personShown, personLabel: deps.personLabel };
  function pastRow(s, { t2 = true } = {}) {
    const at = toMs(s.at);
    const out = outcomeWords(s, people);
    const group = s.pipelineId ? null : groupOfRef({ ticketId: s.ticketId });
    const href = group ? deps.groupHrefOf(group) || null : null;
    return row({
      key: `h:${s.ticketId}`, kind: 'past', t1: timeOf(at, tz), t2: t2 ? pastDay(at) : '', title: s.title || 'Scheduled run', rule: out.text,
      project: project(s), series: !!s.scheduleId, dot: out.tone, unread: (carriedBy.get(s.ticketId) || []).some(isUnread),
      eta: s.pipelineId ? 'Open run' : href ? 'Open' : '', chevron: false, item: s, at,
      target: s.pipelineId ? { runId: s.ticketId, pipelineId: s.pipelineId, projectDir: s.projectDir || null } : href ? { href } : null,
    });
  }
  function noteRow(n) {
    const at = toMs(n.createdAt);
    const fam = KIND[n.kind] ? KIND[n.kind][1] : 'grey';
    const seqStop = n.kind === 'sequence_stopped';
    const group = n.pipelineId && !seqStop ? null : groupOfRef(n);
    const href = group ? deps.groupHrefOf(group) || null : null;
    const toRun = !!n.pipelineId && !seqStop;
    return row({
      key: `n:${n.id}`, kind: 'note', t1: timeOf(at, tz), t2: pastDay(at), title: n.title || (KIND[n.kind] ? KIND[n.kind][0] : 'Notice'),
      rule: noticeText(n.message), project: n.projectDir ? project({ projectDir: n.projectDir }) : '',
      dot: isResolved(n) ? 'muted' : FAMILY_TONE[fam] || 'muted', unread: isUnread(n), eta: toRun ? 'Open run' : href ? 'Open' : '',
      chevron: false, item: n, at,
      target: toRun ? { runId: n.ticketId || null, pipelineId: n.pipelineId, projectDir: n.projectDir || null } : href ? { href } : null,
    });
  }
  // Listed with the empty state too: most schedules run once, and a page with nothing left to start still has a past.
  const pastRows = day ? [] : [...starts.map((s) => pastRow(s)), ...feed.filter((n) => !carried(n)).map(noteRow)]
    .filter((r) => Number.isFinite(r.at))
    .sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
  const shownDone = Math.max(0, doneLimit);
  const done = { rows: pastRows.slice(0, shownDone), unread: feed.filter(isUnread).length, more: pastRows.length > shownDone };

  // ── 9. calendar (and the future starts the day view shares) ─────────────────────────────────────────────────
  const { np, gridStart, gridEnd } = monthGrid(now, tz);
  const pickedNo = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? Math.floor(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / DAY) : null;
  const horizon = dayStart(Math.max(gridEnd, pickedNo ?? gridEnd) + 1, tz);
  const future = timedTickets.map((t) => ({ at: toMs(t.runAt), t, day: dayNumber(toMs(t.runAt), tz) }));
  for (const s of schedules) {
    const { list, days } = occurrences(s, horizon);
    for (let i = 0; i < list.length; i++) future.push({ at: list[i], s, day: days[i] });
  }
  const startsByDay = new Map();
  for (const s of monthStarts || starts) {
    const at = toMs(s.at);
    if (!Number.isFinite(at)) continue;
    const k = dayNumber(at, tz);
    if (!startsByDay.has(k)) startsByDay.set(k, []);
    startsByDay.get(k).push(s);
  }
  const futureByDay = new Map();
  for (const f of future) {
    if (!futureByDay.has(f.day)) futureByDay.set(f.day, []);
    futureByDay.get(f.day).push(f);
  }
  const todayNo = dayNumber(now, tz);
  const days = [];
  for (let no = gridStart; no <= gridEnd; no++) {
    const d = new Date(no * DAY);
    const m = d.getUTCMonth() + 1, dn = d.getUTCDate();
    const past = startsByDay.get(no) || [];
    const will = (futureByDay.get(no) || []).length;
    const count = past.length + will;
    days.push({
      key: `${d.getUTCFullYear()}-${String(m).padStart(2, '0')}-${String(dn).padStart(2, '0')}`, n: dn,
      label: `${MONTHS[m - 1]} ${dn}, ${count} ${count === 1 ? 'start' : 'starts'}`, today: no === todayNo, other: m !== np.m,
      picked: no === pickedNo, done: past.some((s) => s.outcome === 'finished'),
      bad: past.some((s) => s.outcome === 'error' || s.outcome === 'failed' || (s.outcome === 'missed' && !s.resolved)),
      will: Math.min(3, will),
    });
  }
  const calendar = { title: `${MONTHS_LONG[np.m - 1]} ${np.y}`, days };

  // ── 8. day view ──────────────────────────────────────────────────────────────────────────────────────────────
  let dayView = null;
  if (pickedNo != null) {
    const isToday = pickedNo === todayNo;
    const list = [
      ...(startsByDay.get(pickedNo) || []).map((s) => pastRow(s, { t2: false })),
      ...(futureByDay.get(pickedNo) || []).map((f) => (f.t ? onceRow(f.t, { eta: isToday })
        : { ...seriesRow(f.s, f.at, { eta: isToday }), key: `s:${f.s.id}@${f.at}` })),
    ].sort((a, b) => a.at - b.at);
    const startMs = dayStart(pickedNo, tz);
    dayView = { title: dayTitle(startMs, tz), sub: list.length ? `${list.length} ${list.length === 1 ? 'start' : 'starts'}` : 'Nothing starts on this day', rows: list };
    timed = [];
    chainRows = [];
  }

  // `ran`: a schedule started before (the empty page's headline drops its "yet").
  const hasRun = starts.length > 0;
  return {
    headline: headline({ needs: needs.length, next: nextAt, empty, ran: hasRun, waiting, now }), empty, ran: hasRun, needs, done, dayView, timed,
    rows: chainRows, waiting, calendar, nextAt, dismissAll,
  };
}

