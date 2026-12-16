// test/helpers/shape-overview-card.mjs — fixtures of the feature page's Overview card: a marked feature as featureView
// sends it (with its `overview` key) and the group row the page paints beside it, built from the recorded wf_default
// replay, so the current run carries a real Plan / Build stage.
import { groupModel } from '../../src/shared/run-model.mjs';
import { REPLAY_FRAMES, NOW } from './run-states.mjs';

/** Raw member runs by name. `working` is in Build, `asking` waits for an answer in Plan, `paused` stopped in Build. */
export const RUN = Object.freeze({
  done: { status: 'done', endReached: true },
  working: REPLAY_FRAMES[15],
  asking: REPLAY_FRAMES[6],
  starting: { ...REPLAY_FRAMES[0], status: 'starting', steps: [], active: [] },
  paused: { ...REPLAY_FRAMES[15], status: 'paused', active: [], pauseReason: 'usage_limit' },
  failed: { ...REPLAY_FRAMES[15], status: 'error', active: [] },
  stopped: { ...REPLAY_FRAMES[15], status: 'stopped', active: [] },
  scheduled: { ticket: { status: 'scheduled' } },
});
const SLICE_STATE = { done: 'done', working: 'running', asking: 'questions', starting: 'starting', paused: 'paused', failed: 'error', stopped: 'stopped', scheduled: 'planned' };

export const prOf = (number, over = {}) => ({ url: `https://github.com/me/repo/pull/${number}`, number, state: 'OPEN', draft: false, ...over });

/** The feature's group row (runs-list.mjs groupRow's shape) over the runs named in `names`. `prs`: {run number → PR}. */
export function rowOf(names, { prs = {}, hold = null, checks = null } = {}) {
  const model = groupModel({ kind: 'feature', title: 'Run tags', planning: RUN.done, ...(hold ? { hold } : {}), ...(checks ? { checks } : {}),
    members: names.map((n, i) => ({ ...RUN[n], ...(prs[i + 1] ? { pr: prs[i + 1] } : {}) })) }, { now: NOW });
  return { kind: 'chain', groupKind: 'feature', groupId: 'feat_1', title: 'Run tags', model, costUsd: 4.2,
    planning: { title: 'Planning', href: '#running/r0', model: model.planning, cost: 0.4 },
    members: model.members.map((m, i) => ({ position: i + 1, title: `Slice ${i + 1}`, pipelineId: `p${i + 1}`, href: `#running/r${i + 1}`, runId: `r${i + 1}`, model: m, cost: 1 })) };
}

const ownedEntry = ({ id, built = false, shown = true, mark = null, run = null }, i) => { const n = run ?? i + 1; return { id, text: `Requirement ${id}`, run: n, status: built ? 'holds' : 'building',
  ...(shown ? { shown: { owner: `run ${n}`, role: null, word: built ? 'met' : 'being built', text: `run ${n} · ${built ? 'met' : 'being built'}`, mark: mark || (built ? 'check' : 'live') } } : {}) }; };
const confirmedEntry = ({ id, role, state = 'waiting', shown = true, mark = null }) => {
  const met = state === 'confirmed';
  return { id, text: `Requirement ${id}`, role, roleLabel: role, state, mark: met ? 'met' : null, reason: null, at: null,
    ...(shown ? { shown: { owner: 'confirmed by a person', role, word: met ? 'met' : role, text: `confirmed by a person · ${met ? 'met' : role}`, mark: mark || (met ? 'check' : 'wait') } } : {}) };
};

/**
 * A marked feature's view. `runs`: names of RUN, one per run. `ledger`: [{id, built?, run?}] owned by a run (`run`
 * defaults to its place among the owned ones), or
 * [{id, role, state?}] confirmed by a person, in agreed order; either may name its `shown.mark` as `mark`. `overview`:
 * featureView's new key (null omits it). `slices`: per run, in run order, what to lay over that slice: `state`, `stop`,
 * `requirements: { ids }` (the ids the run builds).
 */
export function featureOf({ runs = ['done', 'done', 'done', 'working', 'scheduled'], prs = {}, ledger = [{ id: 'R-po-1', built: true }, { id: 'R-ux-1' }],
  overview = { goal: 'People tag runs and filter by tag.', branch: 'feat/p3', started: 'dev', reason: 'Worca picks Thorough: it touches payments' },
  care = { position: 'balanced', chosenBy: 'person', worcaPick: 'thorough' }, base = 'main', held = null, mode = null, ready = null,
  slices: over = [], verify = null } = {}) {
  const done = runs.filter((n) => n === 'done').length;
  const owned = ledger.filter((e) => !e.role).map(ownedEntry);
  const confirmed = ledger.filter((e) => e.role).map(confirmedEntry);
  const slices = runs.map((n, i) => ({ index: i + 1, title: `Slice ${i + 1}`, state: SLICE_STATE[n], pipelineId: n === 'scheduled' ? null : `p${i + 1}`, pr: prs[i + 1] || null,
    ...(over[i] || {}) }));
  const order = slices.map((s) => ({ index: s.index, pipelineId: s.pipelineId, title: s.title, pr: s.pr, onto: null }));
  return {
    id: 'feat_1', title: 'Run tags', projectKey: 'acme', status: 'active', total: runs.length, done, held, care,
    ...(overview === null ? {} : { overview }),
    ...(verify ? { verify } : {}),
    requirementKinds: ledger.map((e, i) => (e.role ? { id: e.id, kind: 'confirmed', role: e.role } : { id: e.id, kind: 'owned', run: i + 1 })),
    slices,
    ship: { ready: ready ?? (done === runs.length && !mode), mode, smallRuns: { owned, confirmed, base,
      waiting: confirmed.filter((c) => c.state !== 'confirmed').map((c) => c.id), blocked: false, reason: null, order,
      care: { choice: 'Balanced · your choice', outcome: null, line: 'Effort: Balanced · your choice' }, met: { met: 0, total: ledger.length } } },
  };
}

/** R-po-2's example ledger: 9 requirements, 4 built (3 runs are done in the page that goes with it). */
export const NINE_FOUR_BUILT = Object.freeze([...['R-po-1', 'R-po-2', 'R-ux-1', 'R-arch-1'].map((id) => ({ id, built: true })),
  ...['R-po-3', 'R-ux-2', 'R-arch-2', 'R-qa-1'].map((id) => ({ id })), { id: 'R-comp-1', role: 'compliance' }]);

// ── DOM readers ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** [place, second line, row state] of each "Where the work is" row. */
export const routeRows = (root) => [...root.querySelectorAll('.gpage-card .gpage-route .rd-route-row')].map((r) => [
  r.querySelector('.rd-route-place').textContent, r.querySelector('.rd-route-second').textContent,
  [...r.classList].find((c) => c.startsWith('is-') && c !== 'is-linked').slice(3)]);
export const routeRow = (root, place) => [...root.querySelectorAll('.gpage-card .gpage-route .rd-route-row')]
  .find((r) => r.querySelector('.rd-route-place').textContent === place) || null;
/** A label row (Goal, Effort, Requirements) by its fact key. */
export const labelRow = (root, key) => root.querySelector(`.gpage-card > .gpage-labels > .rd-kv-row[data-fact="${key}"]`);
export const labelValue = (root, key) => labelRow(root, key)?.querySelector('.rd-kv-v').textContent ?? null;
/** [value, label] of each tile at the foot of the card (slice 5: runs done, requirements built, cost, time). */
export const tilesOf = (root) => [...root.querySelectorAll('.gpage-card > .gpage-tiles > .rd-stats > div')]
  .map((t) => [t.querySelector('b').textContent, t.querySelector(':scope > span').textContent]);
/** Every primary a reader can see under \`root\`: a \`.btn-primary\` with no \`[hidden]\` on itself or an ancestor. */
export const visiblePrimaries = (root) => [...root.querySelectorAll('.btn-primary')].filter((b) => !b.closest('[hidden]'));
