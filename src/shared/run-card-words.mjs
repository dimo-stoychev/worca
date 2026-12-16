// src/shared/run-card-words.mjs — the short words of a run proposal card (plan 05, C13): the schedule in a few words,
// the workflow's working steps, a feature branch split so it loses its middle (C9b). Pure.
import { formatInstant, describeRule } from './schedule/recurrence.mjs';
import { rankNodes } from './graph/layout.mjs';

const WEEKDAYS = 'mo,tu,we,th,fr';
const DAY_PLURAL = Object.freeze({ mo: 'Mondays', tu: 'Tuesdays', we: 'Wednesdays', th: 'Thursdays', fr: 'Fridays', sa: 'Saturdays', su: 'Sundays' });
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** The one time of a rule that runs once a day, else null. */
function oneTime(rule) {
  if (rule.step) return null;
  if (Array.isArray(rule.times)) return rule.times.length === 1 ? rule.times[0] : null;
  return typeof rule.time === 'string' && rule.time ? rule.time : null;
}

/** "Weekdays 02:00", "Fri Dec 4, 04:00", "After ‘Bump dependencies and f…’": a stored proposal schedule in a few words. */
export function scheduleShortText(schedule, tz) {
  const s = schedule && typeof schedule === 'object' ? schedule : {};
  if (s.kind === 'once') return formatInstant(Date.parse(s.runAt), tz);
  if (s.kind === 'after') return `After ‘${clip((s.after && (s.after.title || s.after.id)) || '', 24)}’`;
  if (s.kind !== 'repeat' || !s.rule) return '';
  const rule = s.rule;
  const time = oneTime(rule);
  if (time && (rule.interval || 1) === 1) {
    const days = Array.isArray(rule.weekdays) ? rule.weekdays.join(',') : '';
    if (rule.freq === 'daily') return `Daily ${time}`;
    if (rule.freq === 'weekly' && days === WEEKDAYS) return `Weekdays ${time}`;
    if (rule.freq === 'weekly' && days === 'sa,su') return `Weekends ${time}`;
    if (rule.freq === 'weekly' && rule.weekdays.length === 1 && DAY_PLURAL[days]) return `${DAY_PLURAL[days]} ${time}`;
  }
  return describeRule(rule);
}

/** A node key in words, first letter upper case: `implementer` → "Implementer", `codeReviewer` → "Code reviewer". */
function keyWords(key) {
  const words = String(key || '').replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}

/** The working steps of a workflow: its agent and script nodes in graph order (the ranks along its wires, loop wires
 *  left out; ties keep the list's order), each the words of its key. */
export function workflowStepNames(template) {
  const nodes = (template && Array.isArray(template.nodes) ? template.nodes : [])
    .filter((n) => n && typeof n === 'object' && typeof n.id === 'string' && (n.kind === 'agent' || n.kind === 'script') && n.key);
  if (!nodes.length) return [];
  // A loop wire carries a cycle budget (or comes back to its own card): it never sets the order.
  const loopWireIds = new Set((Array.isArray(template.wires) ? template.wires : [])
    .filter((w) => w && (w.config?.maxCycles !== undefined || (w.from && w.to && w.from.node === w.to.node)))
    .map((w) => w.id));
  const rank = rankNodes(template, { loopWireIds });
  return nodes.map((n, i) => ({ n, i, r: Number.isFinite(rank[n.id]) ? rank[n.id] : 0 }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(({ n }) => keyWords(n.key));
}

/** C9b: a feature branch loses its middle. Under 12 characters no split; else the tail starts at the first `-`, `/`,
 *  `_` or `.` from 16 to 6 characters before the end, else at the last 10 characters. */
export function splitBranchTail(name) {
  const s = String(name ?? '');
  if (s.length < 12) return [s, ''];
  for (let i = Math.max(1, s.length - 16); i <= s.length - 6; i += 1) {
    if ('-/_.'.includes(s[i])) return [s.slice(0, i), s.slice(i)];
  }
  return [s.slice(0, -10), s.slice(-10)];
}
