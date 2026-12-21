// src/shared/run-model.mjs
// The one run model (runs redesign spec §2.1, §2.1a, §2.2, §3.3a). ONE pure function turns a run, or a group of
// runs, into what every surface draws: state, dot, symbol, pulse, status line, actions, PR state, count, progress.
// The list, the chat card, the run and group pages (ui/), the CLI (src/cli/runs.mjs) and Ask Worca
// (src/core/ask/tools.mjs via src/core/run-status.mjs) all call it, so the words are the same everywhere (§5a.7).
// Input: a run state as runProgress reads it (src/shared/run-progress.mjs header) plus `pauseReason`, `pr`
// ({url, number, state, draft? | isDraft?, mergeable?, reviewDecision?}), `ticket` ({status, runAt, after:{index, group, title}}) for a run that has not
// started, and `resumable`. Shared code: no imports from core/ or ui/.
// Optional: `round` ({n, request, by}) or the raw marker `branch.roundOf` ({round, request, by}), a round of the same
// run (spec §3.6); `prDeduped` (true: another run on the same open PR raises it, so this one reads In review, D8);
// `watch` ({status, reason, fixRuns}), the run's Watch PR (§3.6a, statuses of src/core/pr-watch.mjs).
// `memberPrs` ([pr]), a workspace run's member PRs (#784): the PR chip rolls them up (memberPrState).
// A run on its source branch: `sameAsSource`, `sourceBranch` and History's `mergeBack` ({merged, members?}); a refused
// merge back raises the finished run to Needs you (notMergedBackOf).
// Projects, any way: `workMode` ('folder' | 'none', else read off `branch.workMode`; anything else is a git run),
// `changes` ({state, counts}, a Folder run's; else `branch.changes`) and `gitChrome` (false: a git run while git is
// missing). A finished run of these ships nothing, so its `word` and line differ from RUN_STATES[state].word (finishedWords).
// `prUnknown` (true, with no `pr`): a pull request could exist and its status was never read. The internal state and the
// actions (Create PR) are a ready run's, but nothing a person reads or filters by calls it ready: the model carries
// `prUnknown`, PR_UNKNOWN_LOOK's word and muted icon, and the line "PR status unknown".
import { runProgress, groupProgress, askWhat } from './run-progress.mjs';
import { liveRoleRows } from './review/role-review.mjs';
import { parseAzurePrUrl } from './azure-remote.mjs';
import { parseBitbucketPrUrl } from './bitbucket-remote.mjs';

export const RUN_STATES = Object.freeze({
  starting: Object.freeze({ word: 'Starting', dot: 'peach', pulse: true, symbol: null }),
  working: Object.freeze({ word: 'Working', dot: 'peach', pulse: true, symbol: null }),
  'needs-you': Object.freeze({ word: 'Needs you', dot: 'amber', pulse: false, symbol: 'question' }),
  paused: Object.freeze({ word: 'Paused', dot: 'grey', pulse: false, symbol: null }),
  waiting: Object.freeze({ word: 'Waiting', dot: 'grey-ring', pulse: false, symbol: null }),
  failed: Object.freeze({ word: 'Failed', dot: 'red', pulse: false, symbol: 'alert' }),
  stopped: Object.freeze({ word: 'Stopped', dot: 'dark-grey', pulse: false, symbol: null }),
  ready: Object.freeze({ word: 'Ready', dot: 'green', pulse: false, symbol: null }),
  'in-review': Object.freeze({ word: 'In review', dot: 'green', pulse: false, symbol: null }),
  merged: Object.freeze({ word: 'Merged', dot: 'violet', pulse: false, symbol: null }),
});

/** How a finished run (or group) whose PR status is unknown looks: Finished, with Branches' muted unknown icon. */
export const PR_UNKNOWN_LOOK = Object.freeze({ word: 'Finished', dot: 'grey', icon: 'none' });

export const ACTION_LABEL = Object.freeze({
  stop: 'Stop', pause: 'Pause', answer: 'Answer', resume: 'Resume', 'start-now': 'Start now', cancel: 'Cancel',
  retry: 'Retry', report: 'Report', archive: 'Archive', ship: 'Create PR', 'open-pr': 'View PR', 'ask-changes': 'Ask for changes',
});

/** Run-scope actions that live in the run page's ⋯ menu, never in its bar (slice 2). The group header and the Chat
 *  card still make them from the model. */
export const MENU_ACTIONS = Object.freeze(['archive', 'report']);

/** Finished-run actions the run page draws in its card head (slice 3), never in its bar. The group header and the Chat
 *  card still make them from the model. */
export const HEAD_ACTIONS = Object.freeze(['ship', 'open-pr', 'retry', 'ask-changes']);

const ACTIONS = Object.freeze({
  starting: ['stop'], working: ['pause', 'stop'], 'needs-you': ['answer', 'stop'], paused: ['resume', 'stop'],
  waiting: ['start-now', 'cancel'], failed: ['retry', 'report'], stopped: ['archive'], ready: ['ship'],
  'in-review': ['open-pr'], merged: ['archive'],
});

/** What a run sequence's group row never offers: its own PR is the sequence's (plan 04 C11), its tickets are its own (D17). */
const SEQUENCE_OWNS = new Set(['start-now', 'cancel']);

// The pause reasons (src/core/failure-policy.mjs REASON) that ui/public/runs-list.mjs PAUSE_WORDS names, lower-cased.
// Every other reason (error, recoverable, night_guardrail) and a person's own pause read plain "paused", as the list does.
export const PAUSE_WORD = Object.freeze({
  usage_limit: 'usage limit', cost_pipeline: 'cost limit', cost_total: 'total budget', cost_pipeline_policy: 'team cap',
  cost_total_policy: 'team total', drain: 'restart',
});

const PR_STATES = Object.freeze({
  draft: { word: 'Draft', tone: 'ink-2' },
  ready: { word: 'Ready', tone: 'green-ink' },
  changes: { word: 'Changes requested', tone: 'amber-ink' },
  conflicts: { word: 'Conflicts', tone: 'red-ink' },
  failing: { word: 'Checks failing', tone: 'red-ink' },
  running: { word: 'Checks running', tone: 'ink-2' },
  fixing: { word: 'Fixing', tone: 'ink-2' },
  merged: { word: 'Merged', tone: 'violet-ink' },
  closed: { word: 'Closed', tone: 'red-ink' },
});
// QA 5: the icon is the PR's git state (draft / open / merged / closed or abandoned), never its problem word.
const gitIcon = (s, pr) => (s === 'MERGED' ? 'merge' : s === 'CLOSED' ? 'pull-request-closed'
  : pr.draft || pr.isDraft ? 'pull-request-draft' : 'pull-request');

const ENDED = new Set(['done', 'stopped', 'error']);
const PARKED = new Set(['paused', 'pausing', 'interrupted']);
const LIVE = new Set(['starting', 'working', 'needs-you', 'paused']);
const FINISHED = new Set(['ready', 'in-review', 'merged']);
/** A run model state that means the run finished its work (ready to ship, in review or merged). */
export const isFinishedState = (state) => FINISHED.has(state);
const TICKET_STATE = Object.freeze({ scheduled: 'waiting', missed: 'waiting', firing: 'starting', fired: 'starting',
  failed: 'failed', canceled: 'stopped', skipped: 'stopped' });

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const join = (...parts) => cap(parts.filter(Boolean).join(' · '));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The PR state as icon + one word (spec §2.1a). null without a PR. `pr` may carry the refresh's verdict (D31):
 *  `draft`, `reviewDecision`, `mergeable` (MERGEABLE | CONFLICTING | UNKNOWN), `checks` (rollupChecks: {state, total,
 *  failed, pending}) and `fixing` (a Watch PR fix run is live). `needsYou`: Conflicts or Checks failing, no fix run. */
export function prState(pr) {
  if (!pr || (!pr.url && pr.number == null)) return null;
  const s = String(pr.state || '').toUpperCase();
  const checks = pr.checks && typeof pr.checks === 'object' ? pr.checks : null;
  const conflicts = String(pr.mergeable || '').toUpperCase() === 'CONFLICTING';
  const failing = !!checks && checks.state === 'failing';
  const id = s === 'MERGED' ? 'merged' : s === 'CLOSED' ? 'closed'
    : (conflicts || failing) && pr.fixing ? 'fixing'
    : conflicts ? 'conflicts' : failing ? 'failing'
    : String(pr.reviewDecision || '').toUpperCase() === 'CHANGES_REQUESTED' ? 'changes'
    : checks && checks.state === 'pending' ? 'running'
    : pr.fixing ? 'fixing' : pr.draft || pr.isDraft ? 'draft' : 'ready';
  const number = pr.number ?? null;
  const url = pr.url || null;
  const ref = number == null ? 'Pull request' : `PR #${number}`;
  const title = id === 'failing' ? `${checks.failed} of ${checks.total} checks failed · ${ref}`
    : id === 'running' ? `${checks.pending} of ${checks.total} checks running · ${ref}`
    : id === 'conflicts' ? `Conflicts with the base branch · ${ref}`
    : number == null ? 'Pull request' : /github\.com\//.test(url || '') ? `PR #${number} · open on GitHub` : `PR #${number}`;
  // #784: Azure DevOps calls a closed-without-merging PR abandoned, Bitbucket declined; the id, icon and colour stay `closed`.
  const word = id === 'closed' && parseAzurePrUrl(url) ? 'Abandoned'
    : id === 'closed' && parseBitbucketPrUrl(url) ? 'Declined' : PR_STATES[id].word;
  return { id, ...PR_STATES[id], icon: gitIcon(s, pr), word, number, url, title, needsYou: id === 'conflicts' || id === 'failing',
    ...(pr.pending ? { pending: true } : {}),
    // The branch the PR merges into, when the host's answer named it (`pipelines.pr_base`): groupModel's `landed` reads it.
    ...(typeof pr.base === 'string' && pr.base ? { base: pr.base } : {}) };
}

// #784's order for a workspace run's member PRs (what needs a person first), on the chip's ids.
const PR_URGENCY = ['conflicts', 'failing', 'changes', 'running', 'fixing', 'ready', 'draft', 'merged', 'closed'];

/** A workspace run's member PRs as one chip (#784): the most urgent member's state; with two or more PRs the word
 *  and the title carry the count ("Conflicts · 3 PRs"). null when no member names a PR. */
export function memberPrState(prs) {
  const states = (Array.isArray(prs) ? prs : []).map(prState).filter(Boolean);
  if (!states.length) return null;
  const top = PR_URGENCY.map((id) => states.find((s) => s.id === id)).find(Boolean);
  if (states.length === 1) return top;
  return { ...top, count: states.length, word: `${top.word} · ${plural(states.length, 'PR')}`, title: `${states.length} pull requests · ${top.title}` };
}

// QA 3: a run in Needs you through its PR names the chip's reason: "Checks failing · PR #803"; several PRs "Conflicts · 3 PRs".
const prReasonLine = (pr) => (pr.count > 1 || pr.number == null ? pr.word : `${pr.word} · PR #${pr.number}`);

function stateOf(run, pr) {
  const s = String(run.status || '');
  if (!s && run.ticket) return TICKET_STATE[run.ticket.status] || 'waiting';
  if (run.pendingQuestion != null && !ENDED.has(s)) return 'needs-you';
  if (s === 'created' || s === 'starting') return 'starting';
  if (PARKED.has(s)) return 'paused';
  if (s === 'error') return 'failed';
  if (s === 'done') return pr && pr.id === 'merged' ? 'merged' : pr && pr.needsYou ? 'needs-you'
    : pr && pr.id !== 'closed' ? 'in-review' : 'ready';
  if (s === 'running') {
    const rows = (run.steps || []).filter((r) => r && r.nodeId != null);
    return !rows.length && !(run.active || []).length ? 'starting' : 'working';
  }
  return 'stopped';
}

/** "21:00" today, "Mon 03:00" on another day, in `timeZone` (the caller's local zone by default). */
function clock(iso, { now = Date.now(), timeZone } = {}) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const day = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(t);
  return day(t) === day(now) ? hm : `${new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short' }).format(t)} ${hm}`;
}

function labelOfNode(run, nodeId) {
  const nodes = (run.stepper && run.stepper.graph && run.stepper.graph.nodes) || [];
  const n = nodes.find((x) => x && x.id === nodeId);
  return n ? String(n.label || n.key || n.id) : '';
}

function failedStep(run, where) {
  const err = [...(run.steps || [])].reverse().find((r) => r && r.status === 'error');
  const label = err ? labelOfNode(run, err.nodeId) : '';
  return label && label.toLowerCase() !== String(where).toLowerCase() ? label : '';
}

/** The single-run status line (spec §2.1 "Status line (single)"). */
function singleLine(state, run, prog, pr, opts) {
  const where = prog && prog.mode === 'stages' ? prog.label : '';
  switch (state) {
    case 'starting': return 'Starting';
    case 'working': return join(where, prog ? prog.step || prog.what : '') || 'Working';
    case 'needs-you': return join(where, 'needs you', askWhat(run.pendingQuestion).replace(/^answer /, ''));
    case 'paused': {
      const s = String(run.status);
      if (s === 'pausing') return join(where, 'pausing');
      if (run.resumePending) return join(where, 'resuming');   // a Resume request in flight (the browser's flag)
      return join(where, 'paused', s === 'interrupted' ? 'interrupted' : PAUSE_WORD[run.pauseReason] || '');
    }
    case 'waiting': {
      // A held ticket waits on a stopped run sequence (plan 04 C10): "starts after" would be stale; the sequence's
      // stop line says why it waits, once.
      if (run.ticket && run.ticket.held) return 'Waiting';
      const at = run.ticket && run.ticket.runAt ? clock(run.ticket.runAt, opts) : '';
      // D11: what it waits for. A slice of a group names the group and the run; a member names its run; a plain
      // after-ticket names the run before it.
      const a = (run.ticket && run.ticket.after) || null;
      const after = !a ? '' : a.group && a.index ? `starts after ${a.group} · run ${a.index}`
        : a.index ? `starts after run ${a.index}` : a.title ? `starts after ${a.title}` : '';
      return join('Waiting', at ? `starts ${at}` : after);
    }
    case 'failed': return join(where, 'failed', failedStep(run, where));
    case 'stopped': return where ? `Stopped at ${where}` : 'Stopped';
    case 'ready': return 'Ready to ship';
    case 'in-review': return pr && pr.number != null ? `In review · PR #${pr.number}` : 'In review';
    default: return pr && pr.inBase ? pr.word : 'Merged';
  }
}

// Watch PR (src/core/pr-watch.mjs): a fix round owns the PR's branch while starting, fixing or publishing (watchActive);
// it stopped for a person at needs-person, its reason saying why (`cap`: MAX_FIX_RUNS fix runs, checks still failing).
const WATCH_LIVE = new Set(['starting', 'fixing', 'publishing']);
/** Why a Watch PR stopped (or a fix round pushed nothing), in words; runs-list.mjs roundLine reads it too. */
export const WATCH_WHY = Object.freeze({
  cap: 'checks still failing', 'fix-failed': 'the last fix run failed', 'fix-interrupted': 'the last fix run was interrupted',
  'no-change': 'the last fix changed nothing', 'conflict-markers': 'conflicts remain', 'base-not-merged': 'conflicts remain',
  'push-refused': 'the push was refused', 'remote-moved': 'the branch moved',
});

/** A watch stopped because the fetched base lacked the PR's base commit (`base-not-fetched:<remote>/<base>`), in words;
 *  null for any other reason. Remote names hold no `/`, branch names may. */
export function baseNotFetchedText(reason) {
  const [code, ...rest] = String(reason || '').split(':');
  if (code !== 'base-not-fetched') return null;
  const ref = rest.join(':');
  const at = ref.indexOf('/');
  if (at < 1) return "the pull request's base commit was not fetched";
  return `the pull request's base commit is not in ${ref}: fetch ${ref.slice(at + 1)} from its repository`;
}
/** A watch reason in words, or null when neither table knows it. */
export function watchWhy(reason) {
  return baseNotFetchedText(reason) ?? (Object.hasOwn(WATCH_WHY, reason) ? WATCH_WHY[reason] : null);
}

/** D22: the round of the same run, from `run.round` or the raw marker `run.branch.roundOf`. null for round 1 (the
 *  run itself) and without one. */
function roundOf(run) {
  const x = run.round || (run.branch && typeof run.branch === 'object' ? run.branch.roundOf : null);
  const n = x ? Number(x.n ?? x.round) : NaN;
  return n >= 2 ? { n, request: String(x.request || ''), by: x.by || null } : null;
}

/** D23: the Watch PR fact. `{ live }` while a fix round runs, `{ stopped, line }` once it stopped for a person. */
function watchOf(w) {
  if (!w || typeof w !== 'object') return null;
  const s = String(w.status || '');
  if (WATCH_LIVE.has(s)) return { live: true, stopped: false, line: '' };
  if (s !== 'needs-person') return null;
  const n = Number(w.fixRuns) || 0;
  return { live: false, stopped: true, line: join('Needs you', 'Watch stopped', `${plural(n, 'fix run')}, ${watchWhy(w.reason) || 'needs a person'}`) };
}
/** D8: a run with no PR of its own whose work is already in its base (History `inBase`, local refs): the merged chip,
 *  with no url, so nothing offers to open a PR. */
const inBaseChip = (r) => (r.inBase && r.inBase.base ? { id: 'merged', ...PR_STATES.merged, icon: 'merge', word: `Merged · in ${r.inBase.base}`,
  number: null, url: null, title: `Already in ${r.inBase.base} through another branch · no pull request of its own`, needsYou: false, inBase: true } : null);
/** The PR as prState reads it: a workspace run's member PRs first (#784), else its own PR, else the in-base chip (D8).
 *  A live fix round marks the run's own PR `fixing` (among the members, the one with the same url), which prState
 *  ranks above Conflicts / Checks failing. */
const prOf = (r, watch) => {
  const own = watch && watch.live && r.pr && typeof r.pr === 'object' ? r.pr : null;
  const members = own && Array.isArray(r.memberPrs)
    ? r.memberPrs.map((p) => (p && p.url && p.url === own.url ? { ...p, fixing: true } : p)) : r.memberPrs;
  return memberPrState(members) || prState(own ? { ...own, fixing: true } : r.pr) || inBaseChip(r);
};

/** A run on its source branch (History `sameAsSource`) whose merge back was refused: its work stays on the run's own
 *  branch until a person lands it. Its source branch (or a stand-in), else null. A member not tried yet (`merged: null`,
 *  teardown still going) is not refused; a run with a PR of its own lands through that PR. */
function notMergedBackOf(r, pr) {
  const mb = r.sameAsSource === true && !pr && r.mergeBack && typeof r.mergeBack === 'object' ? r.mergeBack : null;
  if (!mb) return null;
  const refused = Array.isArray(mb.members) ? mb.members.some((m) => m && m.merged === false) : mb.merged === false;
  return refused ? String(r.sourceBranch || 'its source branch') : null;
}

/** A finished run that needs a person without a question: its PR fails checks or conflicts with no fix round on it
 *  (D31), its Watch PR stopped for a person (D23), or its merge back was refused. runs-list.mjs prNeedsOf reads this
 *  for the Needs you section. It does not read `status`: its callers (runs-list.mjs needsYou's `prNeeds && s === 'done'`)
 *  gate on a done run, as runModel's own watchNeeds does. */
export function finishedNeedsYou(run) {
  const r = run || {};
  const watch = watchOf(r.watch);
  const pr = prOf(r, watch);
  // A merge back is the run's own, a round's too: unlike its PR, its origin cannot land it.
  if (notMergedBackOf(r, pr)) return true;
  // pr-fix-rounds-stacking D8: a PR's state belongs to the run that opened it; a round only reports its outcome.
  // `prDeduped`: another run on the same open PR already raises it (D8, runs-list.mjs dedupeRows).
  if (roundOf(r) || r.prDeduped) return false;
  if (pr && (pr.id === 'merged' || pr.id === 'closed')) return false;
  return !!(watch && watch.stopped) || !!(pr && pr.needsYou);
}

/** D22: a round names itself. Working reads "Running · Round 2 · STAGE" (or the request, for a Watch PR round), which
 *  states the state ("Running" for Working); other live states and Failed lead with "Round 2"; a finished run keeps
 *  its line. */
function roundLine(state, round, base, prog, finished) {
  if (!round) return { line: base, lineSaysState: false };
  if (state === 'working') {
    const what = (round.by === 'watch' || round.by === 'resolve') && round.request ? round.request : (prog && prog.mode === 'stages' && prog.label) || 'working';
    return { line: join('Running', `Round ${round.n}`, what), lineSaysState: true };
  }
  if ((LIVE.has(state) && !finished) || state === 'failed') return { line: join(`Round ${round.n}`, base), lineSaysState: false };
  return { line: base, lineSaysState: false };
}

// Projects, any way: how a run worked. A live run, a History row or a saved state names it on `workMode` or on its
// branch record; anything else is a git run.
const RUN_MODES = new Set(['folder', 'none']);
function workModeOf(r) {
  for (const x of [r.workMode, r.branch && typeof r.branch === 'object' ? r.branch.workMode : null]) if (RUN_MODES.has(x)) return x;
  return 'git';
}
/** A finished run whose teardown has not settled yet (chat widgets fixes C5). */
const FINISHING = Object.freeze({ word: 'Finishing', line: 'Finishing' });
/** A finished run with nothing to ship (Projects, any way): a Folder run lands its changes through its Apply bar
 *  ("Applied · 14 files changed"), a run without a project leaves only its files, a git run where git is missing
 *  (`gitChrome: false`) shows no git chrome, and a git run in one project that changed nothing has no branch left (its
 *  branch record says `branchDeleted`: dropped at teardown as unchanged, as a run that only writes plans is), so it is
 *  Done. null for a run that ships by pull request. */
function finishedWords(r, mode) {
  if (mode === 'folder') {
    // An own `changes` (even null) wins over the branch record: a workspace run's branch mirrors its FIRST member only.
    const c = (Object.hasOwn(r, 'changes') ? r.changes : r.branch && typeof r.branch === 'object' ? r.branch.changes : null) || null;
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const total = c && c.counts && typeof c.counts === 'object' ? n(c.counts.added) + n(c.counts.modified) + n(c.counts.deleted) : null;
    // A run that changed nothing settles as discarded (P1b S7), yet nobody discarded anything.
    const word = total === 0 ? 'Finished' : c && c.state === 'applied' ? 'Applied' : c && c.state === 'discarded' ? 'Discarded' : 'Finished';
    return { word, line: join(word, total == null ? '' : total === 0 ? 'no files changed' : `${plural(total, 'file')} changed`) };
  }
  if (mode === 'none' || r.gitChrome === false) return { word: 'Finished', line: 'Finished' };
  // A workspace run's branch record mirrors its first member only: the others may have work to ship.
  const one = r.target !== 'workspace' && !(r.branches && typeof r.branches === 'object');
  const br = one && r.branch && typeof r.branch === 'object' ? r.branch : null;
  return br && br.branchDeleted ? { word: 'Done', line: 'Done' } : null;
}

/**
 * One run's model. Besides `line` (the canonical status line, with the stage), `barLine` is the working line beside
 * a stage bar: the step alone ('' when the step is the stage), or null when no bar names the stage or a round owns the line.
 * @param {object} run   see the header
 * @param {{memo?:object, now?:number, timeZone?:string}} [opts]  `memo` is runProgress's monotonic memo (MUTATED)
 */
export function runModel(run, opts = {}) {
  const r = run || {};
  const watch = watchOf(r.watch);
  const pr = prOf(r, watch);
  const round = roundOf(r);
  // D23: a Watch PR that stopped for a person raises a finished run to Needs you; a merged or closed PR has ended it.
  // A round never does, through its watch or its PR (finishedNeedsYou, D8): its page reads In review, its chip stays.
  // Nor does a run whose PR another run on it already raises (`prDeduped`, set by the Runs list's D8 dedupe).
  const quiet = !!round || !!r.prDeduped;
  const watchNeeds = !quiet && !!(watch && watch.stopped) && String(r.status || '') === 'done' && r.pendingQuestion == null
    && !(pr && (pr.id === 'merged' || pr.id === 'closed'));
  // A refused merge back (a round's too, never quieted): the work is not where the run put it, so a person lands it.
  const unmerged = String(r.status || '') === 'done' && r.pendingQuestion == null ? notMergedBackOf(r, pr) : null;
  const state = watchNeeds || unmerged ? 'needs-you' : stateOf(r, quiet && pr && pr.needsYou ? { ...pr, needsYou: false } : pr);
  const mode = workModeOf(r);
  // Chat widgets fixes C5: a finished run whose teardown has not settled (the chat card's `finishing`) says so and offers
  // nothing yet, whatever its finished words would be once it settles.
  const fin = state === 'ready' ? (r.finishing === true ? FINISHING : finishedWords(r, mode)) : null;
  const prUnknown = state === 'ready' && !fin && !pr && r.prUnknown === true;
  const prog = r.status ? runProgress(r, opts.memo || null) : null;
  const meta = RUN_STATES[state];
  // A PR-driven Needs you has no question to answer; its line is the chip's reason (QA 3) and its action View PR (D31).
  // `prNeeds` is every finished run's Needs you without a question: a refused merge back too (`notMergedBack` says
  // which; the run page's How to merge is its way on, so it has no model action).
  const prNeeds = !!unmerged || (!quiet && state === 'needs-you' && r.pendingQuestion == null && (watchNeeds || !!(pr && pr.needsYou)));
  const actions = fin || unmerged ? [] : watchNeeds ? ['open-pr', 'ask-changes'] : prNeeds ? ['open-pr']
    // An interrupted run is never stopped: it archives, and resumes too unless it never can (no resume point, its project gone).
    : r.status === 'interrupted' ? (r.resumable === false ? ['archive'] : ['resume', 'archive'])
    // Plan 04 D17: a run sequence member's ticket is started, canceled and changed only from its sequence (a held one
    // waits on its stopped sequence, whose answers start it).
    : r.ticket && r.ticket.sequence ? ACTIONS[state].filter((a) => a !== 'start-now' && a !== 'cancel')
    : r.ticket && r.ticket.held ? ACTIONS[state].filter((a) => a !== 'start-now') : ACTIONS[state];
  const base = fin ? fin.line : prUnknown ? 'PR status unknown' : state === 'starting' && mode === 'folder' ? 'Copying the folder'
    : unmerged ? `Not merged back into ${unmerged}` : watchNeeds ? watch.line : prNeeds ? prReasonLine(pr) : singleLine(state, r, prog, pr, opts);
  const { line, lineSaysState } = roundLine(state, round, base, prog, prNeeds);
  // Beside a bar that names the stages (paintRunStatus), the line names only the step: "Working · Refine Plan".
  // '' when the step is the stage itself; null where the bar names no stage or the line is a round's own.
  const barLine = state === 'working' && !round && prog && prog.mode === 'stages' ? cap(prog.step || prog.what || '') : null;
  // Review A12: the live role-review rows (or the Refine line) under the status line; null when there are none.
  // QA 6: "?" means Worca is asking. A run in Needs you through its PR (or a stopped Watch PR) is a plain amber dot.
  return { state, ...meta, ...(fin ? { word: fin.word } : {}), symbol: prNeeds ? null : meta.symbol, line, lineSaysState, barLine, actions: [...actions], pr, prNeeds,
    round, progress: prog, roles: liveRoleRows(r, { stage: prog ? prog.stage : null }), ...(r.ticket && r.ticket.held ? { held: true } : {}),
    ...(prUnknown ? { prUnknown: true, ...PR_UNKNOWN_LOOK } : {}), ...(unmerged ? { notMergedBack: unmerged } : {}) };
}

// The PR states that are still open (a group is In review while each of its runs has one).
const OPEN_PR = ['ready', 'draft', 'changes', 'conflicts', 'failing', 'running', 'fixing'];
// A run raised to Needs you by its PR (D31) is still a finished run for count and bar.
const doneLike = (m) => FINISHED.has(m.state) || !!m.prNeeds;
/** A member as groupProgress reads it. */
const asPart = (m) => ({ state: doneLike(m) ? 'done' : m.state === 'failed' ? 'failed'
  : LIVE.has(m.state) ? 'current' : 'waiting', progress: m.progress });

/** A stack's start branch and a PR's base name one branch: the same name, or the start named by its `origin/` ref
 *  (in-base.mjs reads a source the same way). */
const sameBranch = (source, base) => source === base || source === `origin/${base}`;

/**
 * A group's model (a Run-after chain, a user group or a run sequence, spec §2.1 "Status line (group)", §2.2, §2.3).
 * @param {{kind:'chain'|'user'|'sequence', title?:string, members:object[], pr?:object, memo?:object, grow?:object|null, source?:string|null}} group
 *   `pr`: the group's own PR when it shipped as one. `grow` (chat flow C15): a growing run sequence's growth; its
 *   planning run (a member with `plans: true`) is no run a person counts: "Run k of n" and the count read its build runs
 *   only, the planning run reads "Planning", and the count says Planning until the plans became runs.
 *   `source`: the branch the first run started from, given ONLY for a stack (every run started from the branch of the
 *   run before it: a run sequence, a Run-after chain without a fork). The last run's branch then holds the work of every
 *   run, so its PR merged into `source` (the PR's `base`) merged them all: the group is Merged and says so in `landed`
 *   ({ base, number, url }), whatever PR the runs before it have or lack. A base nobody read proves nothing.
 */
export function groupModel(group, opts = {}) {
  const g = group || {};
  const members = (g.members || []).map((m) => runModel(m, { ...opts, memo: m.memo || null }));
  const builds = members.filter((_, i) => !(g.members[i] && g.members[i].plans));
  const planning = !!(g.grow && typeof g.grow === 'object' && g.grow.state !== 'done');
  const total = builds.length;
  const done = builds.filter(doneLike).length;
  const pr = prState(g.pr);
  // A skipped run of a sequence is settled: never failed, never current, and no bar to a ready group (the total still lists it).
  const live = members.filter((_, i) => !(g.members[i] && g.members[i].skipped));
  const failed = live.find((m) => m.state === 'failed');
  const current = failed || live.find((m) => LIVE.has(m.state)) || live.find((m) => m.state === 'waiting')
    || (live.every(doneLike) ? null : live.find((m) => m.state === 'stopped')) || null;
  // A stack whose last run's PR is merged into the branch the first run started from (see `source` above).
  const lastPr = typeof g.source === 'string' && g.source && builds.length ? builds[builds.length - 1].pr : null;
  const landing = lastPr && lastPr.id === 'merged' && lastPr.base && sameBranch(g.source, lastPr.base)
    ? { base: lastPr.base, number: lastPr.number, url: lastPr.url } : null;
  let noShip = false;  // a settled sequence none of whose runs kept a branch: nothing to ship
  let landed = null;   // set only when the landing is what makes the group Merged (not its own PR, not every run's)
  let state;
  if (current) state = current.state;
  // Every member settled while the plans are not runs yet: still growing, or a growth stop (held or failed).
  else if (planning) state = g.grow.state === 'pending' ? 'working' : 'stopped';
  else if (pr) state = pr.id === 'merged' ? 'merged' : pr.id === 'closed' ? 'ready' : 'in-review';
  else if (live.length && live.every((m) => m.state === 'merged')) state = 'merged';
  else if (landing) { state = 'merged'; landed = landing; }
  else {
    // One ship flow (clarify 2): In review once every run not yet merged has an open PR; one still without a PR keeps
    // the group Ready to ship (Create PR then makes only the missing ones).
    const open = (m) => !!(m.pr && OPEN_PR.includes(m.pr.id));
    // A sequence's run that kept no branch (canPr false) can never get a PR: it neither blocks In review nor keeps Ready to ship.
    const rel = members.filter((_, i) => !(g.members[i] && g.members[i].skipped)
      && !(g.kind === 'sequence' && g.members[i] && g.members[i].canPr === false));
    if (!rel.length && !live.some(open)) { state = 'stopped'; noShip = true; }
    else if (!rel.length) state = 'in-review';
    else if (rel.every((m) => m.state === 'merged') && !live.some(open)) state = 'merged';   // nothing left to ship
    else state = live.some(open) && rel.every((m) => open(m) || m.state === 'merged') ? 'in-review' : 'ready';
  }
  // A sequence that settled but will still open its own PR is not ready to ship: it reads Working, with nothing to press.
  const opening = g.kind === 'sequence' && !!g.pr && g.pr.opensItself === true && !current && !planning && state === 'ready';
  if (opening) state = 'working';
  const idx = current ? builds.indexOf(current) : -1;
  const atPlanning = current ? idx < 0 : planning;
  const where = atPlanning ? 'Planning' : `Run ${idx + 1} of ${total}`;
  const tail = () => {
    // Still growing after the planning run finished: no run moves yet (a growth stop reads below, at its planning run).
    if (noShip) return 'No run kept a branch to ship';
    if (opening) return g.pr.mode === 'one' ? 'Opening its pull request' : 'Opening its pull requests';
    if (!current && state === 'working') return where;
    switch (state) {
      case 'starting': return `${where} · starting`;
      case 'working': {
        const rd = current.round;
        const what = rd && (rd.by === 'watch' || rd.by === 'resolve') && rd.request ? rd.request : (current.progress && current.progress.label) || 'working';
        return rd ? `${where} · round ${rd.n} · ${what}` : `${where} · ${what}`;
      }
      case 'needs-you': return `${where} · needs you`;
      case 'paused': return `${where} · paused`;
      case 'failed': return `${where} · failed`;
      // A held run waits on its stopped run sequence, so "waiting for run N" would be stale; the stop line says why.
      case 'waiting': return current.held ? `${where} · waiting` : idx > 0 ?`${where} · waiting for run ${idx}` : join(where, current.line.replace(/^Waiting · /, '').replace(/^Waiting$/, 'waiting'));
      case 'stopped': return atPlanning ? 'Stopped at its planning run' : `Stopped at run ${idx + 1} of ${total}`;
      case 'ready': return `Ready to ship · ${done} of ${total} done`;
      case 'in-review': {
        // Distinct PRs: a chain shipped as One records the same PR on every run.
        const urls = new Set(members.filter((m) => m.pr && m.pr.id !== 'merged' && m.pr.id !== 'closed').map((m) => m.pr.url || `#${m.pr.number}`));
        return `In review · ${plural(pr ? 1 : urls.size, 'PR')}`;
      }
      default: return 'Merged';
    }
  };
  const meta = RUN_STATES[state];
  // A finished group with a run whose PR was never read is not Ready to ship.
  const prUnknown = state === 'ready' && members.some((m) => m.prUnknown);
  const line = prUnknown ? `PR status unknown · ${done} of ${total} done` : tail();
  const progress = groupProgress(members.map(asPart), { memo: g.memo || null });
  // A group whose current member needs you only through its PR has no question to answer and nothing running there,
  // so it offers that PR, not Answer / Stop; `prNeeds` marks a group whose every member is finished. A PR- or
  // watch-driven current member offers its own actions (['open-pr'] or ['open-pr', 'ask-changes']).
  const prNeedsCurrent = !!(current && current.prNeeds);
  // QA 6: the group's "?" only while a member waits on an answer.
  const asks = members.some((x) => x.state === 'needs-you' && !x.prNeeds);
  const symbol = state === 'needs-you' && !asks ? null : meta.symbol;
  // QA 7: how many distinct PRs the group has: its own, plus its members' that are not closed (a chain-root member can
  // carry the group PR itself). The one url when exactly one.
  const prList = [pr, ...members.map((m) => m.pr).filter((p) => p && p.id !== 'closed' && !p.inBase)].filter(Boolean);
  const seen = new Set();
  let prCount = 0;
  for (const p of prList) {
    if (p.count > 1) { prCount += p.count; continue; }     // a workspace member's several PRs (memberPrState)
    const k = p.url || `#${p.number}`;
    if (!seen.has(k)) { seen.add(k); prCount += 1; }
  }
  const prUrl = prCount === 1 ? prList[0].url || null : null;
  return { kind: g.kind || 'chain', title: g.title || '', state, ...(opening ? { opening: true } : {}), ...(noShip ? { noShip: true } : {}), ...meta, symbol, line, actions: prNeedsCurrent ? [...current.actions]
      : opening ? []
      // Plan 04: a run sequence moves its tickets only from its own page (D17); Create PR is the model's, as a chain's.
      : g.kind === 'sequence' ? ACTIONS[state].filter((a) => !SEQUENCE_OWNS.has(a))
      : current && current.held ? ACTIONS[state].filter((a) => a !== 'start-now') : [...ACTIONS[state]],
    prNeeds: prNeedsCurrent && live.every(doneLike), pr, prCount, prUrl, count: { done, total, text: planning ? 'Planning' : `${done}/${total}` }, progress, current, members, builds,
    ...(prUnknown ? { prUnknown: true, ...PR_UNKNOWN_LOOK } : {}),
    ...(landed ? { landed } : {}) };
}
