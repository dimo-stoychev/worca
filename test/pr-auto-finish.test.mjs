// test/pr-auto-finish.test.mjs — the PR-when-done step (src/core/pr-auto-finish.mjs) against fakes: when a settled run
// opens a PR, when it does not and why, the account preflight, and a run sequence's member and its one pull request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrAutoFinisher, accountCheck, commitFailedReason, noWorkReason, uncommittedMember } from '../src/core/pr-auto-finish.mjs';
import { PR_SEQUENCE_WAITING } from '../src/shared/pr-auto.mjs';
import { sequencePrBody } from '../src/core/run-sequence-pr.mjs';

const OK = { ok: true, url: 'https://github.com/o/r/pull/1', fellBack: false };

/** A fake world: run rows (pr_auto) and every server dependency recorded. */
function world({ runs = {} } = {}) {
  const w = { logs: [], notices: [], notifs: [], opened: [], members: [], billed: [], changed: [], runs,
    prs: {}, commits: true, accountResult: { ok: true } };
  w.deps = {
    readRunPrAuto: (id) => (runs[id] ? runs[id].pa : null),
    setRunPrOutcome: (id, o) => {
      const pa = runs[id]?.pa;
      if (!pa || pa.outcome?.final) return false;
      pa.outcome = o; return true;
    },
    logToRun: (id, level, text) => { w.logs.push({ id, level, text }); },
    readPrState: (id) => w.prs[id] || null,
    readState: (id) => w.states?.[id] || null,
    readMemberPrStates: () => ({}),
    sequenceOfPipeline: () => null,
    branchExists: async () => true,
    commitsAhead: async () => (w.commits ? 2 : 0),
    addNotification: (n) => { w.notifs.push(n); return n; },
    withBillTo: (who, fn) => { w.billed.push(who); return fn(); },
    accountCheck: async (a) => { w.accountArgs = a; return w.accountResult; },
    now: () => '2026-01-01T00:00:00.000Z',
    pushRemoteUrls: async (dirs) => { w.pushDirs = dirs; return ['https://github.com/o/r.git']; },
    changed: (k) => w.changed.push(k),
    postNotice: (thread, text) => w.notices.push({ thread, text }),
    openRunPrs: async (id, o) => { w.opened.push({ id, ...o, who: w.billed.at(-1) }); return w.openRunResult ? w.openRunResult(o) : { ...OK, newDraft: !!o.draft }; },
    openMemberPr: async (id, o) => { w.members.push({ id, ...o, who: w.billed.at(-1) }); return w.memberResult ? w.memberResult(id, o) : { ok: true, newDraft: !!o.draft, pr: { url: `https://github.com/o/r/pull/${id}` } }; },
  };
  w.fin = createPrAutoFinisher(w.deps);
  return w;
}
const PA = (over = {}) => ({ open: 'draft', scope: 'project', source: { open: 'project' }, ...over });
const st = (over = {}) => ({ id: 'r1', status: 'done', startedBy: 'ann@acme.test', projectDir: '/p', target: 'project',
  branch: { feature: 'feat/x', source: 'main' }, ...over });
const logTexts = (w) => w.logs.map((l) => l.text);
const outcomeOf = (w, id = 'r1') => w.runs[id].pa.outcome;

test('error / stopped: nothing opened, the reason logged, outcome skipped and non-final', async () => {
  for (const status of ['error', 'stopped']) {
    const w = world({ runs: { r1: { pa: PA() } } });
    await w.fin.afterSettled(st({ status }));
    assert.equal(w.opened.length, 0);
    assert.deepEqual([outcomeOf(w).status, outcomeOf(w).final], ['skipped', false]);
    assert.deepEqual(logTexts(w), [`Pull request not opened: the run ended with status ${status}`]);
  }
});

test('error then resumed to done: the second settle opens the PR', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  await w.fin.afterSettled(st({ status: 'error' }));
  const o = await w.fin.afterSettled(st());
  assert.equal(w.opened.length, 1);
  assert.deepEqual([o.status, o.final, outcomeOf(w).status], ['opened', true, 'opened']);
});

test('paused: no-op, no outcome', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  assert.equal(await w.fin.afterSettled(st({ status: 'paused' })), null);
  assert.equal(outcomeOf(w), undefined);
  assert.deepEqual(w.logs, []);
});

test('done with commitFailed: kept uncommitted work, nothing opened', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  await w.fin.afterSettled(st({ branch: { feature: 'f', source: 'main', commitFailed: { step: 'commit' } } }));
  assert.equal(w.opened.length, 0);
  assert.deepEqual(logTexts(w), ['Pull request not opened: the run kept uncommitted work (commit failed at git commit)']);
  assert.equal(outcomeOf(w).final, true);
});

test('done with no commits ahead: nothing opened', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  w.commits = false;
  await w.fin.afterSettled(st());
  assert.equal(w.opened.length, 0);
  assert.deepEqual(logTexts(w), ['Pull request not opened: the run committed no work on feat/x']);
});

test('a branch dropped as unchanged (07-3 C14) opens nothing, though a newer run reuses its name with commits', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });   // branchExists and commitsAhead both answer yes: the reused name
  await w.fin.afterSettled(st({ branch: { feature: 'feat/x', source: 'main', branchKept: false, branchDeleted: { reason: 'unchanged', at: 'x' } } }));
  assert.equal(w.opened.length, 0);
  assert.deepEqual(logTexts(w), ['Pull request not opened: the run committed no work on a branch']);
});

test('a branch record whose commitFailed.code is not_written records \'the run committed no work\', and a commit_failed one keeps \'the run kept uncommitted work\'', async () => {
  const notWritten = world({ runs: { r1: { pa: PA() } } });
  notWritten.commits = false;   // the branch never moved: the kept checkout holds it with no commit
  await notWritten.fin.afterSettled(st({ branch: { feature: 'feat/x', source: 'main',
    commitFailed: { code: 'not_written', step: 'not-written', message: 'This run\'s steps do not change the project. 1 changed file was left uncommitted: src/x.js' } } }));
  assert.equal(notWritten.opened.length, 0);
  assert.deepEqual(logTexts(notWritten), ['Pull request not opened: the run committed no work on feat/x']);
  assert.equal(outcomeOf(notWritten).final, true);
  const failed = world({ runs: { r1: { pa: PA() } } });
  await failed.fin.afterSettled(st({ branch: { feature: 'feat/x', source: 'main', commitFailed: { code: 'commit_failed', step: 'commit' } } }));
  assert.equal(failed.opened.length, 0);
  assert.deepEqual(logTexts(failed), ['Pull request not opened: the run kept uncommitted work (commit failed at git commit)']);
});

test('already has a PR: nothing opened (a closed one does not count)', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  w.prs.r1 = { url: 'https://github.com/o/r/pull/5', state: 'OPEN' };
  await w.fin.afterSettled(st());
  assert.equal(w.opened.length, 0);
  assert.deepEqual(logTexts(w), ['Pull request not opened: the run already has one (https://github.com/o/r/pull/5)']);
  const closed = world({ runs: { r1: { pa: PA() } } });
  closed.prs.r1 = { url: 'https://github.com/o/r/pull/5', state: 'CLOSED' };
  await closed.fin.afterSettled(st());
  assert.equal(closed.opened.length, 1);
});

test('open none: nothing opened, no log line', async () => {
  const w = world({ runs: { r1: { pa: PA({ open: 'none' }) } } });
  await w.fin.afterSettled(st());
  assert.equal(w.opened.length, 0);
  assert.deepEqual(w.logs, []);
  assert.equal(outcomeOf(w).status, 'skipped');
});

test('exempt runs (automation, pr-watch, a round, resolve, no-work, same-as-source): nothing opened, a quiet skipped record with the reason', async () => {
  for (const exempt of ['automation', 'pr-watch', 'round', 'resolve', 'no-work', 'same-as-source']) {
    const w = world({ runs: { r1: { pa: PA({ open: 'none', exempt }) } } });
    await w.fin.afterSettled(st());
    assert.equal(w.opened.length + w.members.length, 0, exempt);
    assert.deepEqual([outcomeOf(w).status, outcomeOf(w).final], ['skipped', true], exempt);
    assert.deepEqual(w.logs, [], exempt);
  }
  // Plan 08 (Δ36): a round still records the round's own reason; it ships nothing.
  const w = world({ runs: { r1: { pa: PA({ open: 'none', exempt: 'round' }) } } });
  await w.fin.afterSettled(st());
  assert.equal(outcomeOf(w).reason, "A requirements round's work goes into its feature, not a PR of its own");
});

test('pre-v86 run (pr_auto null): nothing at all', async () => {
  const w = world({ runs: {} });
  assert.equal(await w.fin.afterSettled(st()), null);
  assert.deepEqual([w.opened, w.logs, w.notifs], [[], [], []]);
});

test('final outcome already set: a second settle does nothing', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  await w.fin.afterSettled(st());
  await w.fin.afterSettled(st());
  assert.equal(w.opened.length, 1);
});

test('done and committed: openRunPrs called once with draft true and actor = startedBy inside withBillTo(startedBy)', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  const o = await w.fin.afterSettled(st());
  assert.equal(w.opened.length, 1);
  assert.deepEqual([w.opened[0].draft, w.opened[0].actor, w.opened[0].who], [true, 'ann@acme.test', 'ann@acme.test']);
  assert.deepEqual([o.status, o.draft, o.urls], ['opened', true, ['https://github.com/o/r/pull/1']]);
  assert.deepEqual(logTexts(w), ['Opened a draft pull request: https://github.com/o/r/pull/1']);
  assert.ok(w.changed.includes('pipelines-changed'));
});

test('ready: draft false', async () => {
  const w = world({ runs: { r1: { pa: PA({ open: 'ready' }) } } });
  await w.fin.afterSettled(st());
  assert.equal(w.opened[0].draft, false);
  assert.deepEqual(logTexts(w), ['Opened a pull request ready for review: https://github.com/o/r/pull/1']);
});

test('a PR a person opened during the gate is skipped, not recorded as an auto-opened draft', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  w.openRunResult = () => ({ ...OK, existed: true, newDraft: false });
  const o = await w.fin.afterSettled(st());
  assert.deepEqual([o.status, o.final], ['skipped', true]);
  assert.match(o.reason, /^the run already has one \(https:\/\/github\.com\/o\/r\/pull\/1\)/);
  assert.deepEqual(logTexts(w), [`Pull request not opened: ${o.reason}`]);
});

test('draft refused: opened ready and a run-log line says so', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  w.openRunResult = (o) => { o.onDraftFallback({ memberKey: null, error: 'drafts are off' }); return { ...OK, fellBack: true }; };
  const o = await w.fin.afterSettled(st());
  assert.deepEqual([o.draft, o.fellBack], [false, true]);
  assert.deepEqual(logTexts(w), [
    'Draft pull requests are not available for this repository (drafts are off): opened it ready for review instead.',
    'Opened a pull request ready for review: https://github.com/o/r/pull/1']);
});

const wsState = (over = {}) => st({ target: 'workspace', projectDir: '/a', branch: null, projects: [
  { projectKey: 'a', projectName: 'a', projectDir: '/a' }, { projectKey: 'b', projectName: 'b', projectDir: '/b' }],
  branches: { a: { feature: 'f-a', source: 'main' }, b: { feature: 'f-b', source: 'main' } }, ...over });

test('workspace: member PRs reported; any member with commitFailed opens nothing', async () => {
  const w = world({ runs: { r1: { pa: PA({ scope: 'workspace' }) } } });
  w.openRunResult = () => ({ ok: true, url: 'u1', prs: [{ name: 'a', url: 'u1' }, { name: 'b', url: null, error: 'push denied' }], fellBack: false, newDraft: true });
  const o = await w.fin.afterSettled(wsState());
  assert.deepEqual(o.urls, ['u1']);
  assert.deepEqual(w.pushDirs, ['/a', '/b']);
  assert.deepEqual(logTexts(w), ['Opened a draft pull request: u1', 'Pull request not opened for b: push denied']);
  const kept = world({ runs: { r1: { pa: PA({ scope: 'workspace' }) } } });
  await kept.fin.afterSettled(wsState({ branches: { a: { feature: 'f-a', source: 'main' }, b: { feature: 'f-b', source: 'main', commitFailed: { step: 'add' } } } }));
  assert.equal(kept.opened.length, 0);
  assert.match(logTexts(kept)[0], /kept uncommitted work \(commit failed at git add\)/);
  const none = world({ runs: { r1: { pa: PA({ scope: 'workspace' }) } } });
  none.openRunResult = () => ({ ok: false, error: 'the run changed no repository' });
  assert.equal((await none.fin.afterSettled(wsState())).status, 'skipped');
});

test('as-person mode, starter with no GitHub: failed with the reason recorded, notification, the run\'s status untouched, no opener call', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  const env = { WORCA_BROKER_URL: 'http://127.0.0.1:1', WORCA_GH_AS_PERSON: 'prefer' };
  w.deps.accountCheck = (a) => accountCheck({ ...a, env, personGithubToken: async () => { throw new Error('not connected'); } });
  const fin = createPrAutoFinisher(w.deps);
  const s = st();
  const o = await fin.afterSettled(s);
  assert.equal(w.opened.length, 0);
  assert.equal(o.status, 'failed');
  assert.match(o.reason, /ann@acme.test has no usable GitHub account for pushes \(not connected\)/);
  assert.equal(w.notifs.length, 1);
  assert.deepEqual([w.notifs[0].kind, w.notifs[0].pipelineId], ['pr_auto', 'r1']);
  assert.equal(s.status, 'done');
  assert.match(logTexts(w)[0], /^Pull request not opened: ann@acme.test has no usable/);
});

test('accountCheck: the starter is normalised like the push (lower-cased) before the token is asked for', async () => {
  const asked = [];
  const env = { WORCA_BROKER_URL: 'http://x', WORCA_GH_AS_PERSON: 'required' };
  await accountCheck({ startedBy: ' Ann@Acme.test ', repoUrls: ['git@github.com:o/r.git'], env, personGithubToken: async (who) => { asked.push(who); return {}; } });
  assert.deepEqual(asked, ['ann@acme.test']);
});

test('accountCheck: off → ok; a non-GitHub remote needs no preflight; a non-person starter is refused', async () => {
  let asked = 0;
  const token = async () => { asked++; return { token: 't' }; };
  const env = { WORCA_BROKER_URL: 'http://x', WORCA_GH_AS_PERSON: 'required' };
  assert.deepEqual(await accountCheck({ startedBy: 'local', repoUrls: ['https://github.com/o/r.git'], env: {}, personGithubToken: token }), { ok: true });
  assert.deepEqual(await accountCheck({ startedBy: 'ann@acme.test', repoUrls: ['https://gitlab.com/o/r.git'], env, personGithubToken: token }), { ok: true });
  assert.equal(asked, 0);
  const local = await accountCheck({ startedBy: 'local', repoUrls: ['git@github.com:o/r.git'], env, personGithubToken: token });
  assert.equal(local.ok, false);
  assert.match(local.reason, /go out as the person who started the run, and local is not a signed-in person/);
  assert.deepEqual(await accountCheck({ startedBy: 'ann@acme.test', repoUrls: ['git@github.com:o/r.git'], env, personGithubToken: token }), { ok: true });
  assert.equal(asked, 1);
});

test('an opener that throws → failed, never rejects', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  w.deps.openRunPrs = async () => { throw new Error('boom'); };
  const fin = createPrAutoFinisher(w.deps);
  const o = await fin.afterSettled(st());
  assert.deepEqual([o.status, o.final], ['failed', true]);
  assert.match(o.reason, /boom/);
});

test('workspace: member PRs that already existed are neither logged nor recorded as opened', async () => {
  const w = world({ runs: { r1: { pa: PA({ scope: 'workspace' }) } } });
  w.openRunResult = () => ({ ok: true, url: 'u-new', prs: [{ name: 'a', url: 'u-old', existed: true }, { name: 'b', url: 'u-new', draft: true }], fellBack: false, existed: false, newDraft: true });
  const o = await w.fin.afterSettled(wsState());
  assert.deepEqual([o.status, o.urls], ['opened', ['u-new']]);
  assert.deepEqual(logTexts(w), ['Opened a draft pull request: u-new']);
});

test('a resumed run whose in-memory state has no starter takes it from the row', async () => {
  const w = world({ runs: { r1: { pa: PA() } } });
  w.states = { r1: { startedBy: 'bob@acme.test' } };
  await w.fin.afterSettled(st({ startedBy: null }));
  assert.deepEqual([w.opened[0].actor, w.opened[0].who], ['bob@acme.test', 'bob@acme.test']);
  const none = world({ runs: { r1: { pa: PA() } } });
  await none.fin.afterSettled(st({ startedBy: null }));
  assert.equal(none.opened[0].actor, 'worca', 'no starter anywhere: worca opens it');
});

// ── Run sequences (plan 04 C11, README S18, 04-4): the sequence owns the pull request ──────────────────────────────────

const SEQ = 'seq_0123456789ab';
const FOUR = ['Roles and permissions', 'Invites', 'Billing data', 'Billing page'];
const MEMBER_PIDS = FOUR.map((_, i) => `m${i + 1}`);
const NO_RUN = new Set(['waiting', 'canceled']);
/** The sequence's view as readRunSequence answers it, from the world's sequence. */
function seqView(w) {
  const s = w.seq;
  const members = FOUR.map((title, i) => ({ position: i + 1, title, state: s.states[i], run: NO_RUN.has(s.states[i]) ? null : MEMBER_PIDS[i], dependsOn: [], attempts: 0 }));
  const state = s.canceledAt ? 'canceled' : members.every((m) => m.state === 'done' || m.state === 'skipped') ? 'done' : 'working';
  return { id: SEQ, title: 'Team accounts', state, done: members.filter((m) => m.state === 'done').length, total: 4, members,
    pr: { open: s.open, mode: s.mode, url: s.url }, sourceBranch: 'main', projectKey: 'k', askThreadId: null, askCardId: null, stop: null,
    canceledAt: s.canceledAt, endedAt: null, createdAt: '2026-01-01T00:00:00.000Z' };
}
/** A world with one four-member sequence whose members are runs m1..m4, each with its own pr_auto. */
function seqWorld({ mode = 'one', open = 'draft', canceledAt = null, states = ['done', 'done', 'done', 'done'], pa = () => PA() } = {}) {
  const w = world({ runs: Object.fromEntries(MEMBER_PIDS.map((p) => [p, { pa: pa(p) }])) });
  w.seq = { mode, open, canceledAt, url: null, states: [...states] };
  w.seqOpened = []; w.noted = 0;
  w.states = Object.fromEntries(MEMBER_PIDS.map((p) => [p, st({ id: p, branch: { feature: `feat/${p}`, source: 'main' } })]));
  Object.assign(w.deps, {
    sequenceOfPipeline: (id) => (MEMBER_PIDS.includes(id) ? { id: SEQ, title: 'Team accounts', position: MEMBER_PIDS.indexOf(id) + 1, total: 4 } : null),
    readRunSequence: (id) => (id === SEQ ? seqView(w) : null),
    sequenceOwner: (id) => (id === SEQ ? { createdBy: 'ana@acme.test', projectDir: '/p' } : null),
    setSequencePrUrl: (id, url) => { w.seq.url = url; return true; },
    noteSequenceStates: async () => { w.noted++; },
    openSequencePr: async (view, o) => {
      w.seqOpened.push({ view, ...o, who: w.billed.at(-1) });
      return w.seqResult ? w.seqResult(view, o) : { ok: true, url: 'https://github.com/o/r/pull/77', newDraft: !!o.draft };
    },
  });
  w.fin = createPrAutoFinisher(w.deps);
  return w;
}
const member = (k, over = {}) => st({ id: `m${k}`, branch: { feature: `feat/m${k}`, source: 'main' }, ...over });
const seqOutcomes = (w) => MEMBER_PIDS.map((p) => (w.runs[p].pa.outcome ? [w.runs[p].pa.outcome.status, w.runs[p].pa.outcome.final] : null));

test('sequence, one: each member records waiting; the ended event opens one PR from the last finished member into the source branch', async () => {
  const w = seqWorld();
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  assert.deepEqual(seqOutcomes(w), [['waiting', false], ['waiting', false], ['waiting', false], ['waiting', false]]);
  assert.equal(w.runs.m2.pa.outcome.reason, PR_SEQUENCE_WAITING);
  assert.equal(PR_SEQUENCE_WAITING, 'This run opens no PR of its own: the run sequence opens one pull request when every run is done.');
  assert.deepEqual(logTexts(w), MEMBER_PIDS.map(() => PR_SEQUENCE_WAITING));
  assert.deepEqual([w.opened.length, w.members.length, w.seqOpened.length], [0, 0, 0]);
  assert.equal(w.noted, 4, 'every member settle reads the sequences\' states (the last member has no dependents to nudge a tick)');
  // The ended event, twice at once: one pull request (the busy guard), then none (the URL is stored).
  await Promise.all([w.fin.onSequenceEnded(SEQ), w.fin.onSequenceEnded(SEQ)]);
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 1);
  const call = w.seqOpened[0];
  assert.deepEqual([call.view.id, call.view.sourceBranch, call.actor, call.draft, call.who], [SEQ, 'main', 'ana@acme.test', true, 'ana@acme.test']);
  assert.equal(typeof call.onDraftFallback, 'function');
  assert.deepEqual([w.accountArgs.startedBy, w.pushDirs], ['ana@acme.test', ['/p']]);
  assert.equal(w.seq.url, 'https://github.com/o/r/pull/77');
  assert.deepEqual(seqOutcomes(w), [['opened', true], ['opened', true], ['opened', true], ['opened', true]]);
  assert.deepEqual(w.runs.m1.pa.outcome.urls, ['https://github.com/o/r/pull/77']);
  assert.equal(logTexts(w).at(-1), 'Opened a draft pull request: https://github.com/o/r/pull/77');
  assert.equal(w.logs.at(-1).id, 'm4', 'the opened line is on the last finished member');
  assert.ok(w.changed.includes('pipelines-changed'));
});

test('isOpeningSequence is true only while onSequenceEnded works', async () => {
  const w = seqWorld();
  let release;
  const held = new Promise((r) => { release = r; });
  w.deps.openSequencePr = async () => { await held; return { ok: true, url: 'https://github.com/o/r/pull/77', newDraft: true }; };
  w.fin = createPrAutoFinisher(w.deps);
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  assert.equal(w.fin.isOpeningSequence(SEQ), false);
  assert.equal(w.fin.isOpeningSequence('seq_unknown00000'), false);
  const p = w.fin.onSequenceEnded(SEQ);
  assert.equal(w.fin.isOpeningSequence(SEQ), true, 'set before the first await');
  release();
  await p;
  assert.equal(w.fin.isOpeningSequence(SEQ), false);
});

test('isSettlingRun is true only while afterSettled works on that run', async () => {
  const w = seqWorld({ mode: 'stacked' });
  let release;
  const held = new Promise((r) => { release = r; });
  w.deps.openMemberPr = async () => { await held; return { ok: true, pr: { url: 'https://github.com/o/r/pull/5' } }; };
  w.fin = createPrAutoFinisher(w.deps);
  assert.equal(w.fin.isSettlingRun('m1'), false);
  const p = w.fin.afterSettled(member(1));
  assert.equal(w.fin.isSettlingRun('m1'), true, 'set before the first await');
  assert.equal(w.fin.isSettlingRun('m2'), false);
  release();
  await p;
  assert.equal(w.fin.isSettlingRun('m1'), false);
});

test('commitFailedReason and noWorkReason return the reasons gate records', async () => {
  const failed = st({ branch: { feature: 'f', source: 'main', commitFailed: { code: 'commit_failed', step: 'commit' } } });
  assert.equal(commitFailedReason(failed), 'the run kept uncommitted work (commit failed at git commit)');
  assert.equal(commitFailedReason(st({ branch: { feature: 'f', source: 'main', commitFailed: { code: 'not_written' } } })), null);
  assert.equal(commitFailedReason(null), null);
  const deps = (n, exists = true) => ({ branchExists: async () => exists, commitsAhead: async () => n });
  const ok = st({ branch: { feature: 'f', source: 'main' } });
  assert.equal(await noWorkReason({ ...ok, target: 'workspace' }, deps(0)), null);
  assert.equal(await noWorkReason(ok, deps(0)), 'the run committed no work on f');
  assert.equal(await noWorkReason(ok, deps(1)), null);
  assert.equal(await noWorkReason(ok, deps(1, false)), 'the run committed no work on f');
});

test('uncommittedMember reads every done member that is not a planning run', () => {
  const bad = { branch: { commitFailed: { code: 'commit_failed' } } };
  const read = (run) => (run === 'ok' ? { branch: {} } : bad);
  const m = (run, over = {}) => ({ run, state: 'done', ...over });
  assert.equal(uncommittedMember([m('ok'), m('x')], read).run, 'x');
  assert.equal(uncommittedMember([m('x', { plans: true }), m('y', { state: 'skipped' }), m(null)], read), null);
  assert.equal(uncommittedMember([m('ok')], read), null);
});

test('sequence, one: a member that did not end well records skipped, not final, and still reads the states', async () => {
  const w = seqWorld({ states: ['done', 'failed', 'waiting', 'waiting'] });
  await w.fin.afterSettled(member(2, { status: 'error' }));
  assert.deepEqual(seqOutcomes(w)[1], ['skipped', false]);
  assert.equal(w.runs.m2.pa.outcome.reason, 'the run ended with status error');
  assert.equal(w.noted, 1);
  await w.fin.onSequenceEnded(SEQ);   // not done: nothing
  assert.equal(w.seqOpened.length, 0);
});

test('sequence, one: a skipped last member still ends the sequence and the PR opens; the body says Skipped.', async () => {
  const w = seqWorld({ states: ['done', 'done', 'done', 'skipped'] });
  w.seqResult = (view) => { w.body = sequencePrBody(view, {}); return { ok: true, url: 'https://github.com/o/r/pull/78', newDraft: true }; };
  for (const k of [1, 2, 3]) await w.fin.afterSettled(member(k));
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 1);
  assert.ok(w.body.endsWith('## 4. Billing page\n\nSkipped.'), w.body);
  assert.deepEqual(seqOutcomes(w), [['opened', true], ['opened', true], ['opened', true], null]);
});

test('sequence, stacked: each member opens its own PR as it settles', async () => {
  const w = seqWorld({ mode: 'stacked', open: 'ready' });
  for (const k of [1, 2]) await w.fin.afterSettled(member(k));
  assert.deepEqual(w.members.map((m) => [m.id, m.draft, m.actor, m.who]), [['m1', false, 'ann@acme.test', 'ann@acme.test'], ['m2', false, 'ann@acme.test', 'ann@acme.test']]);
  assert.equal(typeof w.members[0].onDraftFallback, 'function');
  assert.deepEqual(seqOutcomes(w).slice(0, 2), [['opened', true], ['opened', true]]);
  assert.deepEqual(w.runs.m2.pa.outcome.urls, ['https://github.com/o/r/pull/m2']);
  assert.equal(w.noted, 2);
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 0, 'stacked opens no one PR at the end');
  // The gate still holds: no work, no PR.
  const none = seqWorld({ mode: 'stacked' });
  none.commits = false;
  await none.fin.afterSettled(member(1));
  assert.equal(none.members.length, 0);
  assert.deepEqual(seqOutcomes(none)[0], ['skipped', true]);
});

test('sequence, none: no PR, no log line', async () => {
  const w = seqWorld({ open: 'none' });
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  assert.deepEqual([w.opened.length, w.members.length], [0, 0]);
  assert.deepEqual(w.logs, []);
  assert.deepEqual(seqOutcomes(w), [['skipped', true], ['skipped', true], ['skipped', true], ['skipped', true]]);
  assert.equal(w.runs.m1.pa.outcome.reason, "the run sequence's setting is Don't create a PR");
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 0);
});

test('sequence, one: a member with a failed commit blocks the PR with its notice', async () => {
  const w = seqWorld();
  w.states.m2 = member(2, { branch: { feature: 'feat/m2', source: 'main', commitFailed: { step: 'commit' } } });
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 0);
  const text = 'One pull request for “Team accounts” was not opened: run 2 kept uncommitted work, so the last branch does not hold every run\'s work. Create each run\'s PR from its page.';
  assert.deepEqual(w.notifs.map((n) => [n.kind, n.pipelineId, n.message]), [['pr_auto', 'm2', text]]);
  assert.deepEqual(w.logs.filter((l) => l.text === text).map((l) => l.id), ['m2']);
  assert.deepEqual(seqOutcomes(w), [['skipped', true], ['skipped', true], ['skipped', true], ['skipped', true]], 'Δ3: no member waits forever');
});

test('a sequence whose member is kept for not_written still refuses its one pull request', async () => {
  const w = seqWorld();
  w.states.m2 = member(2, { branch: { feature: 'feat/m2', source: 'main', commitFailed: { code: 'not_written', step: 'not-written' } } });
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 0, 'never the member\'s empty branch as the head of the one PR');
  const text = 'One pull request for “Team accounts” was not opened: run 2 kept uncommitted work, so the last branch does not hold every run\'s work. Create each run\'s PR from its page.';
  assert.deepEqual(w.notifs.map((n) => [n.kind, n.pipelineId, n.message]), [['pr_auto', 'm2', text]]);
});

test('one: the working member ends after Cancel the rest and no pull request opens', async () => {
  const w = seqWorld({ states: ['done', 'working', 'waiting', 'waiting'] });
  await w.fin.afterSettled(member(1));
  assert.deepEqual(seqOutcomes(w)[0], ['waiting', false]);
  // Cancel the rest: the route tells the finisher, and the done member's wait ends (Δ3).
  w.seq.canceledAt = '2026-01-01T00:00:00.000Z';
  w.seq.states = ['done', 'working', 'canceled', 'canceled'];
  await w.fin.onSequenceEnded(SEQ);
  assert.deepEqual(seqOutcomes(w)[0], ['skipped', true]);
  assert.equal(w.runs.m1.pa.outcome.reason, 'the run sequence was canceled');
  // The working member ends well later: skipped, final, quiet.
  w.seq.states[1] = 'done';
  await w.fin.afterSettled(member(2));
  assert.deepEqual(seqOutcomes(w).slice(0, 2), [['skipped', true], ['skipped', true]]);
  assert.equal(w.runs.m2.pa.outcome.reason, 'the run sequence was canceled');
  assert.deepEqual([w.seqOpened.length, w.members.length, w.opened.length], [0, 0, 0]);
  assert.ok(!logTexts(w).some((t) => t.includes('canceled')), 'quiet');
});

test('stacked: the working member ends well after Cancel the rest and its own pull request opens', async () => {
  const w = seqWorld({ mode: 'stacked', canceledAt: '2026-01-01T00:00:00.000Z', states: ['done', 'done', 'canceled', 'canceled'] });
  await w.fin.afterSettled(member(2));
  assert.deepEqual(w.members.map((m) => m.id), ['m2']);
  assert.deepEqual(seqOutcomes(w)[1], ['opened', true]);
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 0);
});

test('a member never opens its own PR, whatever its run\'s pr setting', async () => {
  // Its run says ready, the sequence says one: no PR of the run's own.
  const one = seqWorld({ pa: () => PA({ open: 'ready' }) });
  await one.fin.afterSettled(member(1));
  assert.deepEqual([one.opened.length, one.members.length], [0, 0]);
  assert.deepEqual(seqOutcomes(one)[0], ['waiting', false]);
  // Its run says none, the sequence says stacked draft: the sequence's PR opens, as a draft.
  const stacked = seqWorld({ mode: 'stacked', pa: () => PA({ open: 'none' }) });
  await stacked.fin.afterSettled(member(1));
  assert.deepEqual([stacked.opened.length, stacked.members.length, stacked.members[0].draft], [0, 1, true]);
  // An exempt run that is a member still follows its sequence.
  const exempt = seqWorld({ pa: () => PA({ exempt: 'automation' }) });
  await exempt.fin.afterSettled(member(1));
  assert.deepEqual(seqOutcomes(exempt)[0], ['waiting', false]);
});

test('Δ3: every ended arm that opens no PR gives each done member a final outcome with its reason', async () => {
  const done = async (w) => { for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k)); await w.fin.onSequenceEnded(SEQ); return w; };
  // The account check fails.
  const account = seqWorld();
  account.accountResult = { ok: false, reason: 'ana has no usable GitHub account' };
  await done(account);
  assert.equal(account.seqOpened.length, 0);
  assert.deepEqual(seqOutcomes(account), [['failed', true], ['failed', true], ['failed', true], ['failed', true]]);
  assert.equal(account.runs.m3.pa.outcome.reason, 'ana has no usable GitHub account');
  assert.deepEqual(account.notifs.map((n) => n.message), ['Pull request not opened for “Team accounts”: ana has no usable GitHub account']);
  // The PR is refused.
  const refused = seqWorld();
  refused.seqResult = () => ({ ok: false, error: 'This project has no git remote' });
  await done(refused);
  assert.deepEqual(seqOutcomes(refused), [['failed', true], ['failed', true], ['failed', true], ['failed', true]]);
  assert.deepEqual(refused.notifs.map((n) => [n.kind, n.message]), [['pr_auto', 'Pull request not opened for “Team accounts”: This project has no git remote']]);
  assert.equal(refused.seq.url, null);
  // No run committed work: skipped, no notification.
  const empty = seqWorld();
  empty.seqResult = () => ({ ok: false, error: 'the runs committed no work' });
  await done(empty);
  assert.deepEqual(seqOutcomes(empty), [['skipped', true], ['skipped', true], ['skipped', true], ['skipped', true]]);
  assert.equal(empty.runs.m1.pa.outcome.reason, 'the runs committed no work');
  assert.deepEqual(empty.notifs, []);
});

test('Δ6: onSequenceEnded never rejects; a throwing openSequencePr gives the members a failed outcome', async () => {
  const w = seqWorld();
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  w.seqResult = () => { throw new Error('boom'); };
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  const errors = [];
  const was = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    assert.doesNotThrow(() => { void w.fin.onSequenceEnded(SEQ); });
    await w.fin.onSequenceEnded(SEQ);   // the busy guard answers the second at once
    await new Promise((r) => setTimeout(r, 20));
  } finally { console.error = was; process.off('unhandledRejection', onUnhandled); }
  assert.deepEqual(unhandled, []);
  assert.deepEqual(seqOutcomes(w), [['failed', true], ['failed', true], ['failed', true], ['failed', true]]);
  assert.match(w.runs.m1.pa.outcome.reason, /boom/);
  assert.ok(errors.some((e) => e.includes('boom')));
});

test('Δ7: a draft the host refuses falls back to ready: the fallback is logged and recorded', async () => {
  const w = seqWorld();
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  w.seqResult = (_view, o) => { o.onDraftFallback({ memberKey: null, error: 'draft PRs are not supported' }); return { ok: true, url: 'https://github.com/o/r/pull/79', fellBack: true }; };
  await w.fin.onSequenceEnded(SEQ);
  assert.ok(logTexts(w).includes('Draft pull requests are not available for “Team accounts” (draft PRs are not supported): opened it ready for review instead.'));
  assert.equal(w.runs.m1.pa.outcome.fellBack, true);
  assert.equal(w.runs.m1.pa.outcome.draft, false);
  assert.equal(logTexts(w).at(-1), 'Opened a pull request ready for review: https://github.com/o/r/pull/79');
});

// ── A sequence that grows (chat flow C15): m1 is its planning run (`plans: true`), m2..m4 its build runs ──────────────

/** seqWorld with m1 as the planning run: while `grow` is pending and every member is settled the view reads working. */
function growWorld(opts = {}) {
  const w = seqWorld(opts);
  w.grow = opts.grow || 'done';
  w.deps.readRunSequence = (id) => {
    if (id !== SEQ) return null;
    const v = seqView(w);
    v.members[0].plans = true;
    if (!v.canceledAt && v.state === 'done' && w.grow === 'pending') v.state = 'working';
    v.grow = { state: w.grow, workflowId: 'wf_build_plan' };
    return v;
  };
  w.fin = createPrAutoFinisher(w.deps);
  return w;
}

test('a growing sequence: its planning run waits like a member; ended, the one PR holds the build runs only and the planning run records a quiet skipped', async () => {
  const w = growWorld();
  w.states.m1 = member(1, { branch: { feature: 'feat/m1', source: 'main', commitFailed: { step: 'commit' } } });
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  assert.deepEqual(seqOutcomes(w), [['waiting', false], ['waiting', false], ['waiting', false], ['waiting', false]]);
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 1, 'the planning run\'s kept work is not the build runs\' business');
  assert.deepEqual(seqOutcomes(w), [['skipped', true], ['opened', true], ['opened', true], ['opened', true]]);
  assert.equal(w.runs.m1.pa.outcome.reason, 'the planning run of a run sequence opens no pull request');
  assert.ok(!logTexts(w).some((t) => t.includes('planning run')), 'quiet');
  assert.equal(w.logs.at(-1).id, 'm4');
  // Canceled: the planning run's wait ends with its own reason; the build runs' with the canceled one.
  const c = growWorld({ states: ['done', 'done', 'waiting', 'waiting'] });
  for (const k of [1, 2]) await c.fin.afterSettled(member(k));
  c.seq.canceledAt = '2026-01-01T00:00:00.000Z';
  c.seq.states = ['done', 'done', 'canceled', 'canceled'];
  await c.fin.onSequenceEnded(SEQ);
  assert.deepEqual(seqOutcomes(c), [['skipped', true], ['skipped', true], null, null]);
  assert.deepEqual([c.runs.m1.pa.outcome.reason, c.runs.m2.pa.outcome.reason],
    ['the planning run of a run sequence opens no pull request', 'the run sequence was canceled']);
  assert.equal(c.seqOpened.length, 0);
});

test('a growing sequence: a build run that kept uncommitted work is named by its build number', async () => {
  const w = growWorld();
  w.states.m3 = member(3, { branch: { feature: 'feat/m3', source: 'main', commitFailed: { step: 'commit' } } });
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 0);
  assert.deepEqual(w.notifs.map((n) => [n.pipelineId, n.message]), [['m3', 'One pull request for “Team accounts” was not opened: run 2 kept uncommitted work, so the last branch does not hold every run\'s work. Create each run\'s PR from its page.']]);
});

test('a growing sequence: the planning run\'s end opens no pull request while its growth is pending, and its wait goes on', async () => {
  const w = growWorld({ grow: 'pending', states: ['done', 'waiting', 'waiting', 'waiting'] });
  w.seq.states = ['done', 'done', 'done', 'done'];   // every member settled, growth pending: the view reads working
  await w.fin.afterSettled(member(1));
  await w.fin.onSequenceEnded(SEQ);
  assert.equal(w.seqOpened.length, 0);
  assert.deepEqual(seqOutcomes(w)[0], ['waiting', false]);
  // Stacked (an older row: the door refuses it): the planning run opens no PR of its own.
  const s = growWorld({ mode: 'stacked' });
  await s.fin.afterSettled(member(1));
  assert.equal(s.members.length, 0);
  assert.deepEqual(seqOutcomes(s)[0], ['skipped', true]);
  assert.equal(s.runs.m1.pa.outcome.reason, 'the planning run of a run sequence opens no pull request');
  await s.fin.afterSettled(member(2));
  assert.deepEqual(s.members.map((m) => m.id), ['m2'], 'a build run still opens its own');
});

// An attempt that ended without a PR tells the group page once, after the finisher is no longer busy.
const watchChanged = (w) => { w.rgc = []; const push = w.changed.push.bind(w.changed);
  w.changed.push = (k) => { if (k === 'run-groups-changed') w.rgc.push(w.fin.isOpeningSequence(SEQ)); return push(k); }; };

test('sequence, one: a refused or an uncommitted attempt sends run-groups-changed once, after the busy flag clears', async () => {
  const w = seqWorld();
  watchChanged(w);
  w.seqResult = () => ({ ok: false, error: 'host refused' });
  for (const k of [1, 2, 3, 4]) await w.fin.afterSettled(member(k));
  await w.fin.onSequenceEnded(SEQ);
  assert.deepEqual(w.rgc, [false]);
  const kept = seqWorld();
  watchChanged(kept);
  kept.states.m2 = st({ id: 'm2', branch: { feature: 'feat/m2', source: 'main', commitFailed: { step: 'commit' } } });
  for (const k of [1, 2, 3, 4]) await kept.fin.afterSettled(member(k));
  await kept.fin.onSequenceEnded(SEQ);
  assert.deepEqual(kept.rgc, [false]);
});

test('sequence, one: an opened PR keeps its two broadcasts; none, not finished and a canceled sequence send no extra run-groups-changed', async () => {
  const opened = seqWorld();
  for (const k of [1, 2, 3, 4]) await opened.fin.afterSettled(member(k));
  await opened.fin.onSequenceEnded(SEQ);
  assert.deepEqual(opened.changed.filter((k) => k === 'run-groups-changed'), ['run-groups-changed']);
  const none = seqWorld({ open: 'none' });
  await none.fin.onSequenceEnded(SEQ);
  const early = seqWorld({ states: ['done', 'working', 'waiting', 'waiting'] });
  await early.fin.onSequenceEnded(SEQ);
  const canceled = seqWorld({ canceledAt: '2026-01-02T00:00:00.000Z' });
  await canceled.fin.onSequenceEnded(SEQ);
  for (const w of [none, early, canceled]) assert.ok(!w.changed.includes('run-groups-changed'));
});
