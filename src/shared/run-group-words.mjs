// src/shared/run-group-words.mjs — the one source of every word on a group's card, action row, member list and line
// of runs (group page card plan, Task 1). Pure, no DOM, no node: imports. The Runs-list row (plan 2) composes its line
// from groupHeadline. `row` is runs-list.mjs groupRow's output: { model (groupModel), members[] (each with `model`,
// `title`, `position`, `plans?`, `run?`, `startedAt?`), groupKind, stop?, grow? }.
import { reviewReasonText, reviewerStopSentence, REVIEWER_STOP_WORDS } from './reviewer-stop-words.mjs';
import { buildMembersOf, growStopText, isGrowStop, memberRunNumber, sequenceStopAlso, sequenceStopHead } from './run-sequence-words.mjs';

/** The reviewer's reason for a member that was stopped by the reviewer, else ''. The sequence's stop carries it; a group of
 *  plain runs carries it on the member's run (`run.reviewStop`). */
function reviewReasonFor(row, mb) {
  if (!mb) return '';
  const stop = row.stop;
  if (stop && stop.by === 'reviewer' && stop.position === mb.position) return reviewReasonText(stop.reviewReason);
  return reviewReasonText(mb.run && mb.run.reviewStop && mb.run.reviewStop.reason);
}

/** @typedef {{ total:number, current:number, tone:string, name:string, word:string, aria:string }} RunsLine */

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const WAIT_STATES = new Set(['waiting']);
const LIVE_STATES = new Set(['starting', 'working', 'needs-you', 'paused']);
const SETTLED = new Set(['ready', 'in-review', 'merged']);
const PAUSE_WORD = Object.freeze({ usage_limit: 'the usage limit was reached', cost_pipeline: 'the run cost limit was reached',
  cost_total: 'the total cost limit was reached' });

/** "one" … "twenty", digits above. */
export const countWord = (n) => (Number.isInteger(n) && n >= 0 && n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n));

/** "run 4" · "runs 4 and 5" · "runs 4, 5 and 6". */
export function runsWord(numbers) {
  const ns = (Array.isArray(numbers) ? numbers : []).filter((n) => n != null);
  if (ns.length <= 1) return `run ${ns[0] ?? ''}`.trim();
  return `runs ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
}

/** "4m", "46m", "1h 08m", "<1m"; '' when not finite, negative or zero. */
export function groupClock(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
  const m = Math.floor(ms / 60000);
  if (ms === 0) return '';   // nothing ran: no figure
  if (m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** The numbers (1-based) a line of `total` runs shows under its dots: all when a slot is at least 22px wide, else the
 *  first, the last, every fifth and the current. */
export function runsLineLabels(total, current, slotPx) {
  const all = Array.from({ length: Math.max(0, total) }, (_, i) => i + 1);
  if (!(slotPx < 22)) return all;
  return all.filter((k) => k === 1 || k === total || k % 5 === 0 || k === current);
}

const runsOf = (row) => buildMembersOf(row);
const numberOf = (row, mb) => memberRunNumber(row, mb) ?? mb.position;

/** The member the card is about: a sequence's stop names it; else the model's current member. */
function currentMember(row) {
  const stop = row && row.stop;
  if (stop && !isGrowStop(stop)) {
    const at = (row.members || []).find((mb) => !mb.plans && mb.position === stop.position);
    if (at) return at;
  }
  const cur = row.model && row.model.current;
  return (row.members || []).find((mb) => mb.model === cur) || null;
}

/** A stop of a growing sequence's planning run (not a growth stop): the planning member sits at the stop's position. */
const planningStopOf = (row) => (row.stop && !isGrowStop(row.stop) && (row.members || []).some((mb) => mb.plans && mb.position === row.stop.position) ? row.stop : null);

const stopTone = (stop) => (stop && stop.reason === 'failed' ? 'failed' : 'stopped');
const TONE_OF = Object.freeze({ starting: 'working', working: 'working', 'needs-you': 'asks', paused: 'paused', failed: 'failed',
  stopped: 'stopped', waiting: 'waiting' });
const WORD_OF = Object.freeze({ asks: 'asks', failed: 'failed', stopped: 'stopped', paused: 'paused' });

function rangeWord(from, to) {
  if (to < from) return '';
  if (from === to) return `Run ${from} is done.`;
  return `Runs ${from} to ${to} are done.`;
}

/** The line of runs as the group card draws it, or null when the group has no build run. */
export function runsLineOf(row) {
  if (!row || !row.model) return null;
  const runs = runsOf(row);
  const total = runs.length;
  if (total < 2) return null;   // board B1-A: one run draws no line
  const state = row.model.state;
  if (SETTLED.has(state)) {
    const tone = state === 'ready' ? 'done' : state === 'in-review' ? 'review' : 'merged';
    const ran = runs.filter((r) => !r.skipped).length;
    const all = ran === 2 ? 'Both runs are' : `All ${ran} runs are`;
    const aria = tone === 'done' ? `${all} done.` : tone === 'review' ? `${all} done. The pull request is open.`
      : `${all} done and merged.`;
    return { total, current: 0, tone, name: '', word: '', aria };
  }
  const cur = currentMember(row);
  const at = cur ? runs.indexOf(cur) : -1;
  if (at < 0) return null;
  const k = at + 1;
  const stop = row.stop && !isGrowStop(row.stop) && cur.position === row.stop.position ? row.stop : null;
  const tone = stop ? stopTone(stop) : TONE_OF[cur.model.state] || 'working';
  const after = runs.slice(at + 1).map((mb) => numberOf(row, mb));
  const verb = { working: 'is working', asks: 'asks you', failed: 'failed', stopped: 'was stopped', paused: 'is paused', waiting: 'waits' }[tone];
  let aria = `Run ${k} of ${total} ${verb}.`;
  if (tone === 'failed' || tone === 'stopped') { if (after.length) aria += ` ${after.length === 1 ? 'Run' : 'Runs'} ${runsWord(after).replace(/^runs? /, '')} ${after.length === 1 ? 'waits' : 'wait'}.`; }
  else if (k > 1) aria += ` ${rangeWord(1, k - 1)}`;
  return { total, current: k, tone, name: cur.title || '(untitled)', word: WORD_OF[tone] || '', aria };
}

/** The mini line of one run's own four stages (Plan, Build, Review, Ready). */
export function stageLineOf(memberModel) {
  const m = memberModel || {};
  const p = m.progress || {};
  const order = ['plan', 'build', 'review', 'ready'];
  const stages = Array.isArray(p.stages) ? p.stages : [];
  const byState = stages.findIndex((s) => s && s.state === 'current');
  const byStage = order.indexOf(p.stage);
  const current = byState >= 0 ? byState + 1 : byStage >= 0 ? byStage + 1 : 0;
  const tone = TONE_OF[m.state] || (SETTLED.has(m.state) || m.state === 'merged' ? 'done' : 'working');
  return { total: 4, current, tone };
}

/** What a run is doing now: its step, then " · task i of n" or " · round n". */
function stageWord(mb) {
  const p = (mb && mb.model && mb.model.progress) || {};
  const base = String(p.step || p.label || '');
  if (!base) return '';
  if (p.tasks && p.tasks.total > 0) return `${base} · task ${Math.min(p.tasks.total, (p.tasks.done || 0) + 1)} of ${p.tasks.total}`;
  if (p.stage === 'review' && p.passes >= 2) return `${base} · round ${p.passes}`;
  return base;
}

/** The failing step of a run: its stage label, else its step. */
const stepOf = (mb) => { const p = (mb && mb.model && mb.model.progress) || {}; return String(p.step || p.label || ''); };

function failureSentence(mb) {
  const r = (mb && mb.run) || {};
  // No member run carries an error text: the review facts and the failing step say it.
  const reviews = (r.progressFacts && r.progressFacts.reviews) || {};
  const bad = Object.entries(reviews).find(([, v]) => v && Number(v.blocking) > 0);
  if (bad) {
    const nodes = (r.stepper && r.stepper.graph && r.stepper.graph.nodes) || [];
    const n = nodes.find((x) => x && x.id === bad[0]);
    const label = n ? String(n.label || n.key || n.id) : stepOf(mb) || 'The review';
    const b = Number(bad[1].blocking);
    return `${label} still found ${b} blocking issue${b === 1 ? '' : 's'} after ${Number(bad[1].pass) || 1} round${(Number(bad[1].pass) || 1) === 1 ? '' : 's'}.`;
  }
  const step = stepOf(mb);
  return step ? `It failed at ${step}.` : 'It failed.';
}

/** The ms a member ran: its own figure, else end − start, else (live) now − start. */
function memberMs(mb, now) {
  const r = (mb && mb.run) || {};
  for (const v of [r.durationMs, r.elapsedMs]) if (typeof v === 'number' && Number.isFinite(v)) return v;
  const start = Date.parse(mb.startedAt || r.startedAt || '');
  if (!Number.isFinite(start)) return 0;
  const end = Date.parse(r.endedAt || r.finishedAt || '');
  if (Number.isFinite(end)) return Math.max(0, end - start);
  const s = mb.model && mb.model.state;
  return LIVE_STATES.has(s) ? Math.max(0, now - start) : 0;
}
/** The sum of the members' run times. */
export function groupTime(row, now) {
  return (row.members || []).reduce((a, mb) => a + memberMs(mb, now), 0);
}

const lower1 = (s) => s.charAt(0).toLowerCase() + s.slice(1);

/** The reviewer's whole reason when the group's current run ended stopped by the reviewer, else ''. The same two branches
 *  that put " by the reviewer" into groupHeadline. */
export function groupReviewReason(row) {
  const cur = currentMember(row);
  if (!cur || cur.plans) return '';
  const stop = row.stop;
  const stopped = (stop && stop.position === cur.position && stop.reason === 'stopped') || (cur.model && cur.model.state === 'stopped');
  return stopped ? reviewReasonFor(row, cur) : '';
}

/** The headline and its sub-line. */
export function groupHeadline(row) {
  const m = row.model;
  const runs = runsOf(row);
  const total = runs.length;
  const cur = currentMember(row);
  const k = cur && !cur.plans ? runs.indexOf(cur) + 1 : 0;
  const state = m.state;
  const ran = runs.filter((r) => !r.skipped).length;
  const doneN = `${ran} run${ran === 1 ? '' : 's'} done`;
  // A settled sequence that will still open its own pull request: no current run, so never "Run 0 of N".
  if (m.opening) return { headline: m.line, sub: doneN };
  if (m.noShip) return { headline: 'Nothing to ship', sub: doneN };
  if (SETTLED.has(state)) {
    if (m.prUnknown) return { headline: 'PR status unknown', sub: doneN };
    return { headline: state === 'ready' ? 'Ready to ship' : state === 'in-review' ? 'In review' : 'Merged', sub: doneN };
  }
  const stop = row.stop;
  if (stop && isGrowStop(stop)) return { headline: 'Planning stopped', sub: '' };
  if (planningStopOf(row)) return { headline: 'Planning stopped', sub: '' };
  if (!cur || k < 1) {
    const g = row.grow;
    return { headline: 'Planning', sub: g && Number.isInteger(g.plans) && g.plans > 0 ? `plan ${Math.min(g.plans, (g.built || 0) + 1)} of ${g.plans}` : '' };
  }
  const after = runs.length - k;
  const waits = `${after} run${after === 1 ? '' : 's'} wait${after === 1 ? 's' : ''}`;
  if (stop && stop.position === cur.position) {
    const last = (stop.waiting ?? after) === 0;
    const byReviewer = stop.reason === 'stopped' && reviewReasonFor(row, cur) ? ' by the reviewer' : '';
    const headline = stop.reason === 'stopped' ? `Run ${k} was stopped${byReviewer}` : stop.reason === 'not-started' ? `Run ${k} could not start` : `Run ${k} failed`;
    const sub = last ? (k === total && total > 1 ? 'the last run' : '') : `${stop.waiting ?? after} run${(stop.waiting ?? after) === 1 ? '' : 's'} wait${(stop.waiting ?? after) === 1 ? 's' : ''}`;
    return { headline: total === 1 && stop.reason === 'stopped' ? `Run 1 was stopped${byReviewer}` : headline, sub };
  }
  switch (cur.model.state) {
    case 'needs-you': return { headline: `Run ${k} asks you`, sub: '' };
    case 'failed': return { headline: `Run ${k} failed`, sub: after === 0 ? (total > 1 ? 'the last run' : '') : waits };
    case 'stopped': return { headline: `Run ${k} was stopped${reviewReasonFor(row, cur) ? ' by the reviewer' : ''}`, sub: after === 0 ? '' : waits };
    case 'paused': return { headline: `Paused at run ${k}`, sub: '' };
    case 'starting': return { headline: `Run ${k} of ${total}`, sub: 'Starting' };
    case 'waiting': {
      const line = String(cur.model.line || '').replace(/^Waiting\s*·\s*/, '').replace(/^Waiting$/, '');
      return { headline: `Run ${k} of ${total}`, sub: line };
    }
    default: return { headline: `Run ${k} of ${total}`, sub: stageWord(cur) };
  }
}

const PRIMARY_NOTE = 'branch of run';

/** "both runs" for two, "all three runs" from three up (one run keeps "all one run"). */
const allRunsWord = (n) => (n === 2 ? 'both runs' : `all ${countWord(n)} run${n === 1 ? '' : 's'}`);

function stackWords(row, runs) {
  const n = runs.length;
  if (row.groupKind === 'user') return "Each run's work is on its own branch.";
  if (row.groupKind === 'sequence') {
    let last = 0;
    runs.forEach((r, i) => { if (r.canPr) last = i + 1; });
    if (!last) return 'No run kept a branch to ship.';
    const counted = runs.filter((r) => !r.skipped).length;
    return `The work of ${allRunsWord(counted)} is on the branch of run ${last}.`;
  }
  return `The work of ${allRunsWord(n)} is on the branch of run ${n}.`;
}

function retryHelp(k, facts) {
  if (k > 1) return `Retry starts run ${k} again from the ${PRIMARY_NOTE} ${k - 1}.`;
  const from = facts && facts.sourceBranch;
  return `Retry starts run ${k} again from ${from || 'its start branch'}.`;
}

/** @typedef {{ icon:string, title:string, help:string, verbs:string[], labels:Record<string,string> }} ActionRow */

/** The group card's words. `ctx`: { now, clock(ms)→string, at(iso)→'HH:MM', facts? }. */
export function groupCard(row, ctx = {}) {
  const m = row.model;
  const clock = ctx.clock || groupClock;
  const at = ctx.at || ((iso) => iso);
  const facts = ctx.facts || {};
  const runs = runsOf(row);
  const total = runs.length;
  const cur = currentMember(row);
  const k = cur && !cur.plans ? runs.indexOf(cur) + 1 : 0;
  const { headline, sub } = groupHeadline(row);
  const line = runsLineOf(row);
  const time = clock(groupTime(row, ctx.now ?? Date.now()));
  const state = m.state;
  const kind = row.groupKind;
  const stop = row.stop && !isGrowStop(row.stop) ? row.stop : null;
  const card = { tone: line ? line.tone : TONE_OF[state] || (state === 'in-review' ? 'review' : state), headline, sub, help: '', line, time, action: null };
  const labels = {};
  const act = (icon, title, help, verbs, extra = {}) => { Object.assign(labels, extra); card.action = { icon, title, help, verbs, labels }; };

  // A growth stop of a growing sequence: its own sentence and answers.
  if (row.stop && isGrowStop(row.stop)) {
    card.tone = 'stopped';
    card.help = growStopText(row);
    act('stopped', headline, '', row.stop.reason === 'open-plans' ? ['seq-cancel', 'seq-retry', 'seq-build'] : ['seq-cancel', 'seq-retry'],
      { 'seq-cancel': 'Cancel the rest', 'seq-retry': 'Plan again', 'seq-build': 'Build anyway' });
    card.action.title = 'Planning stopped';
    return card;
  }

  // The stop of the planning run itself: the stop's own sentence, answered by Cancel the rest and Retry.
  const pstop = planningStopOf(row);
  if (pstop) {
    card.tone = stopTone(pstop);
    card.help = `${sequenceStopHead(pstop)}.`;
    act('stopped', headline, '', ['seq-cancel', 'seq-retry'], { 'seq-cancel': 'Cancel the rest', 'seq-retry': 'Retry' });
    return card;
  }

  if (SETTLED.has(state)) {
    if (m.prUnknown) { card.help = ''; return card; }
    if (state === 'ready') {
      act('done', 'No pull request yet', stackWords(row, runs), ['ship'], { ship: 'Create PR' });
      const why = facts.pr && facts.pr.notOpened;
      if (kind === 'sequence' && typeof why === 'string' && why) card.action.why = `Pull request not opened: ${why}`;
    } else if (m.landed) {
      // The last run's PR went into the branch the first run started from (groupModel `landed`): it held every run's work.
      const num = m.landed.number != null ? `PR #${m.landed.number}` : 'The pull request';
      act('merged', `${num} merged into ${m.landed.base}`, total > 1 ? `It held the work of ${allRunsWord(total)}.` : '', ['open-pr'], { 'open-pr': 'View PR' });
    } else {
      const prs = m.prCount || 1;
      // The number comes from the members' PRs (a /api/run-groups group carries none of its own): one distinct PR, one number.
      const urls = new Map();
      for (const mb of row.members || []) { const p = mb.model && mb.model.pr; if (p && p.id !== 'closed') urls.set(p.url || `#${p.number}`, p.number); }
      const number = urls.size === 1 ? [...urls.values()][0] : m.pr && m.pr.number;
      const num = number != null ? `PR #${number}` : 'The pull request';
      const base = facts.pr && facts.pr.base ? ` into ${facts.pr.base}` : '';
      const merged = state === 'merged';
      const title = prs >= 2 ? groupPrWords(prs, merged) : `${num}${merged ? ' merged' : ''}${base}`;
      const checks = facts.pr && facts.pr.checks ? `Checks ${facts.pr.checks}` : '';
      const watch = facts.pr && facts.pr.watch ? 'Watch is on' : '';
      act(merged ? 'merged' : 'review', title, merged ? '' : [checks, watch].filter(Boolean).join(' · '), ['open-pr'],
        { 'open-pr': prs >= 2 ? 'View PRs' : 'View PR' });
    }
    return card;
  }
  if (!cur || k < 1) return card;

  if (stop && stop.position === cur.position) {
    const waiting = stop.waiting ?? 0;
    const alsoN = Array.isArray(stop.alsoSkips) ? stop.alsoSkips.length : 0;
    card.tone = stopTone(stop);
    const when = cur.run && cur.run.stoppedAt ? at(cur.run.stoppedAt) : '';
    const where = stepOf(cur);
    const reviewReason = stop.reason === 'stopped' ? reviewReasonFor(row, cur) : '';
    card.help = reviewReason ? `${reviewerStopSentence(reviewReason)}${waiting === 0 ? ' No run is queued after it.' : ''}`
      : stop.reason === 'stopped'
      ? waiting === 0 ? `Stopped${when ? ` at ${when}` : ''}. No run is queued after it.`
        : `Stopped${when ? ` at ${when}` : ''}${where ? `${when ? ',' : ''} in ${where}` : ''}.`
      : stop.reason === 'not-started' ? 'It could not start.' : failureSentence(cur);
    const retry = retryHelp(k, facts);
    if (waiting === 0) {
      act(stopTone(stop), 'Run it again?', retry, ['seq-skip', 'seq-retry'], { 'seq-skip': 'End here', 'seq-retry': `Retry run ${k}` });
    } else {
      const after = runs.slice(k).map((mb) => numberOf(row, mb));
      const alsoRuns = alsoN ? runsWord(runs.filter((mb) => stop.alsoSkips.includes(mb.title)).map((mb) => numberOf(row, mb))) : '';
      const also = alsoN ? (alsoRuns && alsoRuns !== 'run' ? `Skip also leaves out ${alsoRuns}, which build${/^runs/.test(alsoRuns) ? '' : 's'} on run ${k}.` : sequenceStopAlso(stop.alsoSkips)) : '';
      act(stopTone(stop), `${lower1(`Runs ${after.join(' and ')}`).replace(/^runs?/, (w) => (after.length === 1 ? 'Run' : 'Runs'))} ${after.length === 1 ? 'waits' : 'wait'} for your call`,
        also, ['seq-cancel', 'seq-skip', 'seq-retry'],
        { 'seq-cancel': `Cancel ${runsWord(after)}`, 'seq-skip': `Skip run ${k}`, 'seq-retry': `Retry run ${k}` });
      card.action.title = `${after.length === 1 ? 'Run' : 'Runs'} ${runsWord(after).replace(/^runs? /, '')} ${after.length === 1 ? 'waits' : 'wait'} for your call`;
    }
    if (kind !== 'sequence') card.action = null;
    return card;
  }

  const cm = cur.model;
  switch (cm.state) {
    case 'needs-you': {
      if (cm.prNeeds || !cm.pendingQuestion && !(cur.run && cur.run.pendingQuestion)) {
        card.headline = `Run ${k} needs you`;
        card.help = String(cm.line || '');
        act('asks', String(cm.line || 'Needs you'), '', [...cm.actions].filter((a) => a === 'open-pr' || a === 'answer'),
          { 'open-pr': 'View PR' });
        break;
      }
      card.help = runs.length > k ? 'The runs after it wait until it is answered.' : '';
      const q = (cur.run && cur.run.pendingQuestion) || {};
      const text = String(q.text || q.title || (Array.isArray(q.questions) && q.questions[0] && (q.questions[0].question || q.questions[0].text)) || 'A question needs an answer');
      act('asks', text, `Asked by run ${k}, in ${stepOf(cur) || 'its run'}.`, ['answer'], { answer: 'Answer' });
      break;
    }
    case 'failed': {
      card.help = failureSentence(cur);
      const last = k === total;
      if (kind === 'sequence') {
        act('failed', last ? 'Run it again?' : `${runsWord(runs.slice(k).map((mb) => numberOf(row, mb))).replace(/^r/, 'R')} ${runs.length - k === 1 ? 'waits' : 'wait'} for your call`, retryHelp(k, facts),
          last ? ['seq-skip', 'seq-retry'] : ['seq-cancel', 'seq-skip', 'seq-retry'],
          { 'seq-cancel': `Cancel ${runsWord(runs.slice(k).map((mb) => numberOf(row, mb)))}`, 'seq-skip': last ? 'End here' : `Skip run ${k}`, 'seq-retry': `Retry run ${k}` });
      } else {
        act('failed', 'Run failed', last ? '' : 'The runs after it wait.', ['retry'], { retry: `Retry run ${k}` });
      }
      break;
    }
    case 'paused': {
      const r = cur.run || {};
      const resets = r.limitResetAt ? at(r.limitResetAt) : '';
      card.help = r.pauseReason === 'usage_limit' && resets ? `The usage limit was reached. Run ${k} goes on by itself at ${resets}.`
        : `Run ${k} is paused: ${PAUSE_WORD[r.pauseReason] || 'it was paused'}.`;
      act('paused', resets ? `Goes on at ${resets}` : 'Paused', '', ['resume'], { resume: 'Resume now' });
      break;
    }
    case 'waiting': {
      if (kind === 'sequence') break;
      act('paused', 'Waiting to start', String(cm.line || '').replace(/^Waiting\s*·\s*/, ''), ['start-now', 'cancel'], { 'start-now': 'Start now', cancel: 'Cancel' });
      break;
    }
    default: break;
  }
  return card;
}

/** One member row of the Runs tab. */
export function memberLine(row, mb, ctx = {}) {
  const at = ctx.at || ((iso) => iso);
  const clock = ctx.clock || groupClock;
  const now = ctx.now ?? Date.now();
  const m = mb.model || {};
  const number = mb.plans || mb.adhoc || row.groupKind === 'user' ? null : numberOf(row, mb);
  const time = LIVE_STATES.has(m.state) || (m.state && !WAIT_STATES.has(m.state)) ? clock(memberMs(mb, now)) : '';
  const stop = row.stop && !isGrowStop(row.stop) && mb.position === row.stop.position ? row.stop : null;
  const base = { number, time, muted: false };
  if (mb.plans) return { ...base, mark: m.state === 'working' ? 'working' : 'done', status: 'Planning' };
  const r = mb.run || {};
  if (stop) {
    if (stop.reason === 'stopped') return { ...base, mark: 'stopped', status: `${reviewReasonFor(row, mb) ? REVIEWER_STOP_WORDS : 'Stopped'}${r.stoppedAt ? ` at ${at(r.stoppedAt)}` : ''}` };
    const step = stepOf(mb);
    const rounds = Number(m.progress && m.progress.passes) || 0;
    return { ...base, mark: stop.reason === 'failed' ? 'failed' : 'stopped',
      status: stop.reason === 'failed' ? `Failed${step ? ` at ${step}` : ''}${rounds > 1 ? ` · ${rounds} rounds` : ''}` : 'Could not start' };
  }
  switch (m.state) {
    case 'working': case 'starting': return { ...base, mark: 'working', status: stageWord(mb) || (m.state === 'starting' ? 'Starting' : 'Working') };
    case 'needs-you': return { ...base, mark: 'asks', status: 'Asks you' };
    case 'paused': return { ...base, mark: 'paused', status: 'Paused' };
    case 'failed': {
      const step = stepOf(mb);
      const rounds = Number(m.progress && m.progress.passes) || 0;
      return { ...base, mark: 'failed', status: `Failed${step ? ` at ${step}` : ''}${rounds > 1 ? ` · ${rounds} rounds` : ''}` };
    }
    case 'stopped': return { ...base, mark: 'stopped', status: `${reviewReasonFor(row, mb) ? REVIEWER_STOP_WORDS : 'Stopped'}${r.stoppedAt ? ` at ${at(r.stoppedAt)}` : ''}` };
    case 'waiting': {
      const held = !!(m.held || (r.ticket && r.ticket.held));
      const a = r.ticket && r.ticket.after;
      const status = held ? 'Waits for your call'
        : (a && a.index) ? `Starts after run ${a.index}`
        : mb.after ? `Starts after run ${mb.after}`
        : r.ticket && r.ticket.runAt ? `Starts ${at(r.ticket.runAt)}` : 'Waiting';
      return { ...base, mark: 'waiting', status, time: '', muted: true };
    }
    default:
      if (mb.skipped) return { ...base, mark: 'skipped', status: 'Skipped', muted: true };
      if (mb.canceled) return { ...base, mark: 'canceled', status: 'Canceled', muted: true };
      return { ...base, mark: 'done', status: 'Done' };
  }
}

/** The words for several pull requests of one group: "2 pull requests in review" / "3 pull requests merged". */
export function groupPrWords(count, merged) {
  return `${count} pull requests ${merged ? 'merged' : 'in review'}`;
}
