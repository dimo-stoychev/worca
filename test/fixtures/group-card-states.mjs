// test/fixtures/group-card-states.mjs — groupRow-shaped rows (built through the real groupRow and groupModel) for every
// state of the group card (board 4), the pages of boards 1-3 and the lines of board 6. Shared by the words test, the DOM
// tests and tools/verify-group-card-cdp.mjs.
import { RUN_STATE_ROWS, NOW } from '../helpers/run-states.mjs';
import { groupRow } from '../../ui/public/runs-list.mjs';

export { NOW };
const RUN = Object.fromEntries(RUN_STATE_ROWS.map((r) => [r.state, r.run]));
export const TITLES = ['Rename anchors to moments', 'Left track, one per message', 'Heading and first lines', 'Keep moments after reload', 'Tests and docs'];
const T0 = NOW - 68 * 60e3;
const done = (i) => ({ ...RUN.ready, pr: null, elapsedMs: (10 + i * 3) * 60e3 });
const ASK = { ...RUN['needs-you'], pendingQuestion: { kind: 'form', questions: [{ question: 'Should anchors keep their old ids?' }] } };

/** Members 1..n, `cur` (1-based) in the state `run`; earlier ones done, later ones waiting (or `tail`). */
function members(n, cur, run, { titles = TITLES, tail = 'waiting', plain } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const k = i + 1;
    const title = titles[i] || `Run ${k}`;
    const base = { position: k, title, pipelineId: `p${k}`, startedAt: new Date(T0 + i * 12 * 60e3).toISOString(), cost: 2.5 + k };
    if (k < cur || cur === 0) return { ...base, run: done(i) };
    if (k === cur) return { ...base, run };
    return { ...base, pipelineId: null, ticketId: `t${k}`, run: undefined, after: k - 1, startedAt: null, cost: null, tail, plain };
  });
}
const raw = (kind, n, cur, run, over = {}) => ({ id: over.id || `g_${kind}`, groupKind: kind, title: over.title || 'Rename anchors to moments',
  members: members(n, cur, run, over), groupName: 'worca', cost: null, ...over.group });

const row = (kind, n, cur, run, over = {}) => {
  const g = raw(kind, n, cur, run, over);
  // A waiting member has no run: groupRow reads its ticket through `mb.run`.
  g.members = g.members.map((mb) => (mb.ticketId && !mb.run ? { ...mb, run: { ticket: { status: 'scheduled', after: { index: mb.after } } } } : mb));
  return groupRow(g, { now: NOW });
};
const stop = (position, title, reason, waiting, alsoSkips = []) => ({ position, title, reason, waiting, alsoSkips });
// A live member's raw run carries its review facts (progressFacts) and its graph; no run carries an error text.
const FAILED = { ...RUN.failed, progressFacts: { reviews: { n_review: { blocking: 2, pass: 3 } } },
  stepper: { ...RUN.failed.stepper, graph: { ...(RUN.failed.stepper && RUN.failed.stepper.graph), nodes: [...((RUN.failed.stepper && RUN.failed.stepper.graph && RUN.failed.stepper.graph.nodes) || []), { id: 'n_review', label: 'Review Implementation' }] } } };
const STOPPED = { ...RUN.stopped, stoppedAt: new Date(NOW - 20 * 60e3).toISOString() };
const PAUSED = { ...RUN.paused, limitResetAt: new Date(NOW + 100 * 60e3).toISOString() };
const WORKING = { ...RUN.working, startedAt: new Date(T0).toISOString() };
const ALL = (n, state = 'ready') => ({ ...RUN[state] });
const finished = (n, kind, run, pr = null) => {
  const g = raw(kind, n, 0, null);
  // The chain's one PR rides on every member's run, as memberRun / runPrFor send it; the group itself carries none.
  g.members = g.members.map((mb, i) => ({ ...mb, run: { ...(i === n - 1 ? run : done(i)), pr } }));
  return groupRow(g, { now: NOW });
};
const seqStop = (n, cur, run, st) => { const g = raw('sequence', n, cur, run); g.members = g.members.map((mb) => (mb.ticketId && !mb.run ? { ...mb, run: { ticket: { status: 'scheduled', held: true } } } : mb)); g.stop = st; return groupRow(g, { now: NOW }); };

// A sequence whose last run's PR is merged into the branch run 1 started from (groupModel `landed`): run 1 has no PR.
const landed = () => {
  const g = raw('sequence', 2, 0, null, { title: 'Build combined run cards', titles: ['Group page card and line of runs', 'Group row in the Runs list'] });
  g.source = 'feat/chat-flow';
  g.members = g.members.map((mb, i) => ({ ...mb, run: { ...done(i),
    pr: i === 1 ? { url: 'https://github.com/acme/app/pull/1899', number: 1899, state: 'MERGED', base: 'feat/chat-flow' } : null } }));
  return groupRow(g, { now: NOW });
};

const make = (key, board, kind, row, facts = {}) => ({ key, board, kind, row, facts, now: NOW });
const lineRow = (n, cur) => row('chain', n, cur, WORKING, { titles: Array.from({ length: n }, (_, i) => TITLES[i % TITLES.length]) });

export const GROUP_CARD_STATES = [
  make('first-works', 4, 'chain', row('chain', 5, 1, WORKING)),
  make('later-works', 4, 'chain', row('chain', 5, 3, WORKING)),
  make('asks', 4, 'chain', row('chain', 5, 2, ASK)),
  make('failed', 4, 'sequence', seqStop(5, 3, FAILED, stop(3, TITLES[2], 'failed', 2, [TITLES[3]]))),
  make('stopped', 4, 'sequence', seqStop(5, 3, STOPPED, stop(3, TITLES[2], 'stopped', 2))),
  make('last-failed', 4, 'sequence', seqStop(5, 5, FAILED, stop(5, TITLES[4], 'failed', 0))),
  make('paused', 4, 'chain', row('chain', 5, 3, PAUSED)),
  make('ready', 4, 'chain', finished(5, 'chain', done(4))),
  make('in-review', 4, 'chain', finished(5, 'chain', done(4), { url: 'https://github.com/acme/app/pull/1812', number: 1812, state: 'OPEN' }), { pr: { base: 'dev', checks: 'passing', watch: true } }),
  make('merged', 4, 'chain', finished(5, 'chain', done(4), { url: 'https://github.com/acme/app/pull/1812', number: 1812, state: 'MERGED' }), { pr: { base: 'dev' } }),
  make('landed', 4, 'sequence', landed(), { sourceBranch: 'feat/chat-flow', pr: { open: 'none', mode: 'one' } }),
  make('one-stopped', 1, 'sequence', seqStop(1, 1, STOPPED, stop(1, TITLES[0], 'stopped', 0)), { sourceBranch: 'dev' }),
  make('working-6', 1, 'chain', row('chain', 6, 4, WORKING)),
  make('ready-6', 1, 'chain', finished(6, 'chain', done(5))),
  make('ready-13', 1, 'chain', finished(13, 'chain', done(12))),
  make('line-2', 6, 'chain', lineRow(2, 2)),
  make('line-5', 6, 'chain', lineRow(5, 3)),
  make('line-13', 6, 'chain', lineRow(13, 7)),
  make('line-20', 6, 'chain', lineRow(20, 12)),
  // Kind twins
  make('failed-chain', 4, 'chain', row('chain', 5, 3, FAILED)),
  make('asks-user', 4, 'user', row('user', 3, 2, ASK)),
  make('ready-user', 4, 'user', finished(3, 'user', done(2))),
  make('ready-sequence', 4, 'sequence', finished(5, 'sequence', done(4))),
  make('paused-sequence', 4, 'sequence', row('sequence', 5, 3, PAUSED)),
];
void ALL;
