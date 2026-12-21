// src/shared/run-group-row-words.mjs — the words of a group row in the Runs list (group row plan, Task 1): the second
// line ({ lead, rest }) and the PR number the line names. The row's ring (run-ring.mjs) says how far the group is, and
// its runs are plain rows under it. Pure, no DOM, no node: imports. Built on run-group-words.mjs (plan 1), which it
// does not edit. `row` is runs-list.mjs groupRow's output.
import { groupHeadline } from './run-group-words.mjs';
import { buildMembersOf, isGrowStop, memberRunNumber, sequenceStopHead } from './run-sequence-words.mjs';

const SETTLED = new Set(['ready', 'in-review', 'merged']);
// The pause reasons runs-list.mjs PAUSE_WORDS names.
const PAUSE_WORDS = Object.freeze({ cost_pipeline: 'Cost limit', cost_total: 'Total budget', cost_pipeline_policy: 'Team cap',
  cost_total_policy: 'Team total', usage_limit: 'Usage limit', drain: 'Restart', model_confirm: 'Confirm model' });
const pauseRest = (reason) => (PAUSE_WORDS[reason] || '').toLowerCase();

const compact = (xs) => xs.filter((x) => typeof x === 'string' && x !== '');
const waitsWord = (n) => `${n} run${n === 1 ? '' : 's'} wait${n === 1 ? 's' : ''}`;
const members = (row) => (row && Array.isArray(row.members) ? row.members : []);

/** The PR number of a model's `pr`: its `number`, else the digits of its url (`/pull/12`, `!12`). */
function prNumberOf(pr) {
  if (!pr) return null;
  if (Number.isInteger(pr.number)) return pr.number;
  const m = /\/pull\/(\d+)|!(\d+)/.exec(String(pr.url || ''));
  return m ? Number(m[1] || m[2]) : null;
}

/** The group PR's number; else the one member PR's number when exactly one member has a PR; else null. */
export function groupPrNumber(row) {
  if (!row || !row.model) return null;
  const own = prNumberOf(row.model.pr);
  if (own != null) return own;
  const urls = new Map();
  for (const mb of members(row)) {
    const p = mb.model && mb.model.pr;
    if (p && p.id !== 'closed' && !p.inBase && (row.model.state === 'merged' || p.id !== 'merged')) urls.set(p.url || `#${p.number}`, prNumberOf(p));
  }
  return urls.size === 1 ? [...urls.values()][0] : null;
}

/** Open and merged PR counts over the group's own PR and its members' (as groupModel counts them, merged ones apart). */
function prCounts(row) {
  const seen = new Set();
  let open = 0;
  let merged = 0;
  for (const p of [row.model.pr, ...members(row).map((mb) => mb.model && mb.model.pr)]) {
    if (!p || p.id === 'closed' || p.inBase) continue;
    const k = p.url || `#${p.number}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const n = p.count > 1 ? p.count : 1;
    if (p.id === 'merged') merged += n; else open += n;
  }
  return { open, merged };
}

/** The member the line is about: a sequence stop's, else the model's current one. */
function currentOf(row) {
  const stop = row.stop;
  if (stop && !isGrowStop(stop)) {
    const at = members(row).find((mb) => !mb.plans && mb.position === stop.position);
    if (at) return at;
  }
  return members(row).find((mb) => mb.model === (row.model && row.model.current)) || null;
}

/** D9: a group that needs you through a member that is not its current one, or through a PR: "Run 1 needs you · …". */
function needsLine(row) {
  const mb = members(row).find((x) => x.needs && x.model);
  if (!mb) return null;
  const m = mb.model;
  if (m === row.model.current && !m.prNeeds) return null;
  const who = mb.plans ? 'The planning run' : `Run ${memberRunNumber(row, mb) || members(row).indexOf(mb) + 1}`;
  const rounds = mb.rounds && mb.rounds.length ? `${mb.rounds.length} ${mb.rounds.length === 1 ? 'round' : 'rounds'}` : '';
  if (m.prNeeds) return { lead: `${who} needs you`, rest: compact([m.notMergedBack ? 'Not merged back' : m.pr && m.pr.needsYou ? m.pr.word : 'Watch stopped', rounds]) };
  if (m.state === 'needs-you') return { lead: `${who} needs you`, rest: [] };
  if (m.state === 'paused') return { lead: `${who} paused`, rest: compact([PAUSE_WORDS[mb.run && mb.run.pauseReason] || '']) };
  return m.state === 'failed' ? { lead: `${who} failed`, rest: [] } : null;
}

const questionText = (cur) => {
  const q = (cur.run && cur.run.pendingQuestion) || {};
  return String(q.text || q.title || (Array.isArray(q.questions) && q.questions[0] && (q.questions[0].question || q.questions[0].text)) || 'A question needs an answer');
};

/**
 * The group row's second line: `lead` (500, ink) says where the group is, `rest` follows in --ink-2.
 * `time`: the row's rowTime word. `at(iso)`: a clock word ("18:00").
 */
export function groupRowLine(row, { time = '', at = () => '' } = {}) {
  const m = row.model;
  if (row.archived) return { lead: 'Archived', rest: compact([time]) };
  const runs = buildMembersOf(row);
  const total = runs.length;
  if (SETTLED.has(m.state)) {
    const skipped = runs.filter((mb) => mb.skipped || mb.canceled).length;
    const lead = skipped ? `${total - skipped} of ${total} runs done` : `${total} run${total === 1 ? '' : 's'} done`;
    if (m.prUnknown) return { lead, rest: compact(['PR status unknown', time]) };
    const counts = prCounts(row);
    const prs = m.state === 'merged' ? counts.merged || (counts.open ? 0 : m.prCount || 0) : counts.open || (counts.merged ? 0 : m.prCount || 0);
    if (m.state === 'ready') return { lead, rest: compact(['Ready to ship', time]) };
    const n = groupPrNumber(row);
    const word = m.state === 'merged' ? 'merged' : 'in review';
    const pr = prs >= 2 ? `${prs} PRs ${word}` : m.state === 'merged' ? 'Merged' : n != null ? `PR #${n} in review` : 'PR in review';
    return { lead, rest: compact([pr, m.state === 'merged' ? time : '']) };
  }
  const stop = row.stop;
  if (stop && isGrowStop(stop)) return { lead: sequenceStopHead(stop), rest: compact([time]) };
  const { headline, sub } = groupHeadline(row);
  if (headline === 'Planning stopped') return { lead: headline, rest: compact([time]) };
  // A settled sequence that will still open its own pull request has no current run.
  if (m.opening) return { lead: headline, rest: compact([sub, time]) };
  const cur = currentOf(row);
  if (headline === 'Planning') {
    const plan = members(row).find((mb) => mb.plans);
    const ps = plan && plan.model && plan.model.state;
    const said = { 'needs-you': 'needs you', paused: 'paused', failed: 'failed' }[ps];
    if (said) {
      const r = plan.run || {};
      return { lead: `The planning run ${said}`, rest: ps === 'failed' ? compact([time]) : ps === 'paused' ? compact([PAUSE_WORDS[r.pauseReason] || '']) : [] };
    }
    return { lead: 'Planning', rest: compact([plan && plan.title ? String(plan.title) : sub]) };
  }
  const k = runs.indexOf(cur) + 1;
  const waits = sub && sub !== 'the last run' ? sub : '';
  if (stop && cur && stop.position === cur.position) return { lead: headline, rest: compact([waits, time]) };
  const needs = row.needs ? needsLine(row) : null;
  if (needs) return needs;
  switch (cur.model.state) {
    case 'needs-you': return { lead: headline, rest: compact([questionText(cur)]) };
    case 'failed': case 'stopped': return { lead: headline, rest: compact([waits, time]) };
    case 'paused': {
      const r = cur.run || {};
      const resets = r.pauseReason === 'usage_limit' && r.limitResetAt ? at(r.limitResetAt) : '';
      if (r.pauseReason === 'usage_limit') return { lead: headline, rest: [resets ? `usage limit, goes on at ${resets}` : 'usage limit'] };
      return { lead: headline, rest: compact([pauseRest(r.pauseReason)]) };
    }
    case 'starting': case 'waiting': return { lead: headline, rest: compact([sub]) };
    default: {
      // D5: a member's live fix round names itself: "Run 3 of 3 · Round 9 · merge dev in".
      const rd = cur.model.state === 'working' ? cur.model.round : null;
      if (rd) return { lead: `Run ${k} of ${total}`, rest: compact([`Round ${rd.n}`, rd.by === 'watch' || rd.by === 'resolve' ? String(rd.request || '') : '']) };
      return { lead: `Run ${k} of ${total}`, rest: compact([cur.title ? String(cur.title) : '']) };
    }
  }
}
