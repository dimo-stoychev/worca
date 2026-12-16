// ui/public/activity-model.mjs — the top bar's Activity panel: what needs you (dense rows), what happened lately
// (Recent), and the Activity button's one badge. Pure: app.js adapts its runs (runsLiveItem / runsHistItem, plus
// `live`) into the plain inputs below; nothing here reads the DOM, fetches or keeps state.
//
// Needs you is EXACTLY the Runs badge's rule (runs-list.mjs needsYouItems, which countNeedsYou counts) plus the Design
// builds that wait on you or are paused. Recent draws on the same inputs, minus whatever is under Needs you: running
// runs ("<title> started"), finished History rows ("<title> finished / failed / stopped") and live Design builds
// ("<title> building"), newest first. The badge is the amber Needs you count, else a neutral count of Recent lines
// newer than the seen marker (the panel's last opening).
//
// Inputs: `live` = the Runs list's live items { runId, pipelineId, title, status, ask, unread, … } (overviewRuns),
// `history` = History rows { id, projectKey, title, status, … }, `active` = the same item shape for every run
// liveRuns() holds, `designs` = the open Design builds { designId, title, status, waiting } (design/activity.mjs).
// A `group` row is a stopped run sequence (`groups`: GET /api/run-groups' groups; plan 04 Δ1: one stop, one item, the
// Runs badge's needsYouStops).
import { needsYouItems, needsYouStops, liveRow, histRow, cmpNeeds } from './runs-list.mjs';
import { growStopText, isGrowStop, sequenceStopHead } from '../../src/shared/run-sequence-words.mjs';
import { fmtUsd } from './graph/run-decor.mjs';
import { zonedParts, formatInstant } from '../../src/shared/schedule/recurrence.mjs';

export const RECENT_MAX = 4;
export const SEEN_KEY = 'worca-cc.activity.seenAt';
export const SECTION_EMPTY = Object.freeze({ needs: 'Nothing needs you', recent: 'Nothing yet' });

const DAY_MS = 86400000;
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad2 = (n) => String(n).padStart(2, '0');

/** Needs you (the Runs badge's items) and Running (the live runs that are not among them). */
function splitRuns({ live = [], history = [], active = [], groups = [] } = {}) {
  // Slice 16: a run held for its turn (flag on: app.js passes `groups`) is not in Needs you; a live one lists as Running.
  const needs = needsYouItems({ live, history, groups });
  const asking = new Set(needs.live.map((it) => it.runId));
  // Plan 04 Δ1: a stopped run sequence is one more item (app.js passes the sequences whatever the flag).
  return { needs, stops: needsYouStops({ groups }, needs), running: active.filter((it) => it && !asking.has(it.runId)) };
}

const DESIGN_LIVE = ['planning', 'building', 'integrating'];

/** The Design builds' rows (design/activity.mjs items()): a question waiting (named over a pause) or a pause
 *  needs you, a live build runs, anything else is not listed. */
function designRows(designs = []) {
  const needs = [];
  const running = [];
  for (const d of designs) {
    const waiting = Number(d.waiting) > 0 ? Number(d.waiting) : 0;
    const row = (sub, tone) => ({
      kind: 'design', key: `design:${d.designId}`, href: `#design/${encodeURIComponent(d.designId)}`,
      title: String(d.title || 'Design'), time: '', sub: `Design · ${sub}`, tone,
    });
    if (waiting > 0) needs.push(row(`${waiting} question${waiting === 1 ? '' : 's'}`, 'need'));
    else if (d.status === 'paused') needs.push(row('Paused', 'need'));
    else if (DESIGN_LIVE.includes(d.status)) running.push(row('Building', 'run'));
  }
  return { needs, running };
}

/** The two numbers the badge shows, from the light items app.js builds on every frame
 *  (live: { runId, pipelineId, status, ask, unread }, history: { id, status }, active: { runId }),
 *  plus the stopped run sequences (groups: GET /api/run-groups' groups) and the Design builds (designs: { designId,
 *  status, waiting }). */
export function activityCounts(src = {}) {
  const { needs, stops, running } = splitRuns(src);
  const design = designRows(src.designs);
  return {
    needs: needs.live.length + needs.history.length + stops.length + design.needs.length,
    running: running.length + design.running.length,
  };
}

/** Civil day number, weekday (0 = Sunday) and "HH:MM" of an instant in `tz` (undefined = the browser's). */
function civil(ms, tz) {
  const p = zonedParts(ms, tz);
  const day = Date.UTC(p.y, p.m - 1, p.d);
  return { day: day / DAY_MS, dow: new Date(day).getUTCDay(), clock: `${pad2(p.hh)}:${pad2(p.mm)}` };
}

/** A scheduled row's time: "Fri 02:00" within six days of today, else "Mon Oct 19, 06:00" (formatInstant). */
export function schedTime(ms, now = Date.now(), tz = undefined) {
  if (!Number.isFinite(ms)) return '';
  const a = civil(ms, tz);
  return Math.abs(a.day - civil(now, tz).day) <= 6 ? `${WD[a.dow]} ${a.clock}` : formatInstant(ms, tz);
}

/** The day group of a start: today (overdue included), tomorrow, the rest of this week (weeks start
 *  on Monday), else later. */
export function schedDayGroup(ms, now = Date.now(), tz = undefined) {
  const a = civil(ms, tz);
  const n = civil(now, tz);
  const diff = a.day - n.day;
  if (diff <= 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return diff <= 6 - ((n.dow + 6) % 7) ? 'week' : 'later';
}

/** Plan 04 Δ1: a stopped run sequence's row opens its group page; its meta is the stop's head, or a growing sequence's
 *  growth stop's one sentence (chat flow C15). */
function stopRow(g, place) {
  return {
    kind: 'group', key: `group:${g.id}`, href: `#group/${encodeURIComponent(g.id)}`, title: String(g.title || 'Run sequence'),
    project: place, pill: { text: 'Stopped', tone: 'need' }, meta: isGrowStop(g.stop) ? growStopText(g) : sequenceStopHead(g.stop),
  };
}

/** A short age: '' for a non-finite time, then now · Nm · Nh · yesterday · Nd. */
export function relTime(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || !Number.isFinite(now)) return '';
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  if (s < 60) return 'now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  if (h < 48) return 'yesterday';
  return `${Math.floor(h / 24)}d`;
}

const FINISHED = Object.freeze({
  done: { verb: 'finished', icon: 'check' },
  failed: { verb: 'failed', icon: 'alert' },
  stopped: { verb: 'stopped', icon: 'stop' },
});

/** The Recent candidates, newest first, uncapped: running live runs, finished History rows (not archived), live Design
 *  builds; anything in `needsKeys` (a Set of row keys, design keys included) is left out. A row with no known time
 *  (ms NaN) sorts last and is never "new". */
export function recentItems({ active = [], history = [], designs = [], needsKeys = new Set(), now = Date.now() } = {}) {
  const out = [];
  for (const it of active) {
    if (!it) continue;
    const r = liveRow(it, now);
    if (needsKeys.has(r.key)) continue;
    out.push({ key: r.key, href: r.href, icon: 'run', text: `${r.title} started`, ms: r.sortMs });
  }
  for (const p of history) {
    if (!p) continue;
    const r = histRow(p, now);
    const f = FINISHED[r.status];
    if (!f || r.archived || needsKeys.has(r.key)) continue;
    out.push({ key: r.key, href: r.href, icon: f.icon, text: `${r.title} ${f.verb}`, ms: r.activityMs });
  }
  for (const row of designRows(designs).running) {
    if (needsKeys.has(row.key)) continue;
    out.push({ key: row.key, href: row.href, icon: 'design', text: `${row.title} building`, ms: NaN });
  }
  const at = (x) => (Number.isFinite(x.ms) ? x.ms : -Infinity);
  return out.sort((a, b) => at(b) - at(a));
}

/** The button's badge: the amber Needs you count, else the neutral count of new activity, else hidden (n 0). */
export function badgeState({ needs = 0, fresh = 0 } = {}) {
  const n = needs > 0 ? needs : fresh > 0 ? fresh : 0;
  const text = n > 99 ? '99+' : String(n);
  if (needs > 0) return { tone: 'need', n, text, title: `${needs} need${needs === 1 ? 's' : ''} you` };
  if (fresh > 0) return { tone: '', n, text, title: `${fresh} new` };
  return { tone: '', n: 0, text, title: '' };
}

const needRow = (r) => ({
  kind: 'run', key: r.key, href: r.href, title: r.title, project: r.groupName || '',
  pill: { text: r.word, tone: 'need' },
  meta: [r.time, r.cost == null ? '' : fmtUsd(r.cost)].filter(Boolean).join(' · '),
});

/**
 * The panel's model: { needs: NeedRow[], recent: RecentRow[] (at most RECENT_MAX), counts: { needs, fresh } }.
 * `fresh` counts every Recent candidate newer than `seenAt` (not only the shown ones); no seenAt (null) counts none.
 */
export function activityModel({
  live = [], history = [], active = [], designs = [], groups = [], now = Date.now(), seenAt = null, placeOf = (x) => x.projectKey || '',
} = {}) {
  const { needs, stops } = splitRuns({ live, history, active, groups });
  const design = designRows(designs);
  const liveNeeds = needs.live.map((it) => liveRow(it, now));
  const histNeeds = needs.history.map((p) => histRow(p, now));
  // The run needs, then the stopped run sequences ("Stopped", the runs list's word), then the Design builds.
  const needRows = [...liveNeeds, ...histNeeds].sort(cmpNeeds).map(needRow).concat(stops.map((g) => stopRow(g, placeOf(g))), design.needs.map((d) => ({
    kind: 'design', key: d.key, href: d.href, title: d.title, project: '', pill: { text: d.sub.replace(/^Design · /, ''), tone: 'need' }, meta: '',
  })));
  const needsKeys = new Set(needRows.map((r) => r.key));
  const all = recentItems({ active, history, designs, needsKeys, now });
  const fresh = Number.isFinite(seenAt) ? all.filter((x) => Number.isFinite(x.ms) && x.ms > seenAt).length : 0;
  return {
    needs: needRows,
    recent: all.slice(0, RECENT_MAX).map((x) => ({ key: x.key, href: x.href, icon: x.icon, text: x.text, time: relTime(x.ms, now) })),
    counts: { needs: needRows.length, fresh },
  };
}
