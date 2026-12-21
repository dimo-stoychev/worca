// test/run-sequence-pr.test.mjs — the run sequence's one pull request (plan 04 C11, README S18), 04-4: its body
// (sequencePrBody, pure), the store's URL (setSequencePrUrl), a member's PR fact (prAutoView), the one PR from the last
// finished member (openSequencePr, its server paths injected), and the route module's `ended` handler and Cancel the
// rest, which reach the PR finisher.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { sequencePrBody, sequencePrHead, keptForPr, lastReviewSummary, runSummary } from '../src/core/run-sequence-pr.mjs';

useTempHome(after, 'worca-run-sequence-pr-');
useSandboxHome(after);

let getDb, seqs, scheduler, prAuto, finish, routes, seqPr, mod, srv, base;
before(async () => {
  process.env.WORCA_MOCK = '1';
  ({ getDb } = await import('../src/core/db.mjs'));
  seqs = await import('../src/core/run-sequences.mjs');
  scheduler = await import('../src/core/scheduler.mjs');
  prAuto = await import('../src/core/pr-auto.mjs');
  finish = await import('../src/core/pr-auto-finish.mjs');
  // The route module first: the server reads its hooks while this module may still be loading (F5).
  seqPr = await import('../ui/routes/runs/sequence-pr.mjs');
  routes = await import('../ui/routes/runs/run-sequences.mjs');
  mod = await import('../ui/server.mjs');   // imported => no port bind, no scheduler timer
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await Promise.race([
    new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
    new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
  ]);
  delete process.env.WORCA_MOCK;
});
beforeEach(() => {
  getDb().exec('DELETE FROM run_sequence_members; DELETE FROM run_sequences; DELETE FROM scheduled_runs;');
});

const FOUR = ['Roles and permissions', 'Invites', 'Billing data', 'Billing page'];
const T0 = Date.parse('2026-12-03T10:00:00Z');
const DIR = '/tmp/worca-seq-pr-proj';

test('sequencePrBody for the page\'s four with Invites skipped', () => {
  const view = { title: 'Team accounts', members: FOUR.map((title, i) => ({ position: i + 1, title, state: i === 1 ? 'skipped' : 'done', run: `b${i + 1}` })) };
  const long = 'x'.repeat(650);
  const body = sequencePrBody(view, { 1: 'Adds the roles table and the permission checks.', 3: long, 4: '' });
  assert.equal(body, [
    'This pull request holds the 4 runs of “Team accounts”, each built on the one before.',
    '## 1. Roles and permissions',
    'Adds the roles table and the permission checks.',
    '## 2. Invites',
    'Skipped.',
    '## 3. Billing data',
    'x'.repeat(600),
    '## 4. Billing page',
  ].join('\n\n'));
  assert.equal(sequencePrBody(view, {}), sequencePrBody(view), 'no summaries reads as none');
});

test('sequencePrBody of a growing sequence: its planning run has no section and is not counted', () => {
  const view = { title: 'Team accounts', members: [{ position: 1, title: 'Plan: Team accounts', state: 'done', run: 'p1', plans: true },
    { position: 2, title: 'Roles', state: 'done', run: 'b2' }, { position: 3, title: 'Invites', state: 'done', run: 'b3' }] };
  assert.equal(sequencePrBody(view, { 1: 'The plans.', 2: 'Roles done.', 3: 'Invites done.' }), [
    'This pull request holds the 2 runs of “Team accounts”, each built on the one before.',
    '## 1. Roles', 'Roles done.', '## 2. Invites', 'Invites done.',
  ].join('\n\n'));
});

/** A sequence of the four with member k's run `pid(k)` known (`known` positions). */
function made({ known = [1, 2, 3, 4], pr = { open: 'draft', mode: 'one' } } = {}) {
  const id = seqs.newSequenceId();
  const out = seqs.createRunSequence({ id, title: 'Team accounts', projectKey: 'k', projectDir: DIR, sourceBranch: 'main', pr, actor: 'ana', now: T0,
    members: FOUR.map((title, i) => ({ title, request: { projectDir: DIR, title, workflowId: 'wf_default', prompt: title }, dependsOn: i ? [i] : [] })) });
  const pid = (k) => `${id.slice(4, 11)}${k}`;
  for (const k of known) {
    seedPipelineRow({ id: pid(k), projectKey: 'k', title: FOUR[k - 1], status: 'done', startedAt: new Date(T0).toISOString() });
    scheduler.markTicketFired(out.members[k - 1].ticketId, { pipelineId: pid(k), now: T0 });
  }
  seqs.reconcileMemberPipelines();
  return { id, pid };
}

test('setSequencePrUrl stores the one PR once; the view reads it', () => {
  const { id } = made();
  assert.equal(seqs.readRunSequence(id).pr.url, null);
  assert.equal(seqs.setSequencePrUrl(id, 'https://github.com/o/r/pull/7'), true);
  assert.equal(seqs.setSequencePrUrl(id, 'https://github.com/o/r/pull/8'), false, 'written once');
  assert.equal(seqs.readRunSequence(id).pr.url, 'https://github.com/o/r/pull/7');
  assert.equal(seqs.setSequencePrUrl('seq_000000000000', 'https://x'), false);
  assert.deepEqual(seqs.sequenceOwner(id), { createdBy: 'ana', projectDir: DIR });
  assert.equal(seqs.sequenceOwner('nope'), null);
});

test('prAutoView for a member: the sequence\'s value, From the run sequence, read-only, with its position', () => {
  const { id, pid } = made({ pr: { open: 'ready', mode: 'one' } });
  getDb().prepare('UPDATE pipelines SET pr_auto = ? WHERE id = ?').run(JSON.stringify({ open: 'none', slices: null, scope: 'project',
    source: { open: 'project', slices: null }, outcome: { status: 'waiting', final: false, at: 'x' } }), pid(2));
  const v = prAuto.prAutoView(pid(2));
  assert.equal(v.open, 'ready');
  assert.deepEqual(v.source, { open: 'sequence' });
  assert.equal(v.readOnly, true);
  assert.deepEqual(v.sequence, { id, title: 'Team accounts', position: 2, total: 4 });
  assert.equal(v.outcome.status, 'waiting');
  // A run outside any sequence reads as before.
  seedPipelineRow({ id: 'c0000001', projectKey: 'k', status: 'done', startedAt: new Date(T0).toISOString() });
  getDb().prepare('UPDATE pipelines SET pr_auto = ? WHERE id = ?').run(JSON.stringify({ open: 'draft', source: { open: 'run' } }), 'c0000001');
  assert.deepEqual(prAuto.prAutoView('c0000001'), { open: 'draft', source: { open: 'run' }, readOnly: true });
});

test('prAutoView in a growing sequence counts build runs: the first build run is 1 of 2, the planning run says plans', () => {
  const id = seqs.newSequenceId();
  const out = seqs.createRunSequence({ id, title: 'Team accounts', projectKey: 'k', projectDir: DIR, sourceBranch: 'main', pr: { open: 'draft', mode: 'one' },
    actor: 'ana', now: T0, grow: { v: 1, workflowId: 'wf_build_plan', shared: {}, state: 'done', plans: 2 },
    members: [{ title: 'Plan: Team accounts', request: { projectDir: DIR, title: 'Plan', prompt: 'Plan' } }] });
  const t2 = scheduler.createTicket({ title: 'Roles', projectDir: DIR, request: {}, runAtMs: T0, now: T0 });
  const t3 = scheduler.createTicket({ title: 'Invites', projectDir: DIR, request: {}, after: { kind: 'ticket', id: t2.id }, afterPolicy: 'hold', now: T0 });
  const ins = getDb().prepare('INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, ticket_id) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run(id, 2, 'Roles', '[]', '{}', t2.id);
  ins.run(id, 3, 'Invites', '[2]', '{}', t3.id);
  const pid = (k) => `${id.slice(4, 11)}${k}`;
  for (const [k, ticket] of [[1, out.members[0].ticketId], [2, t2.id]]) {
    seedPipelineRow({ id: pid(k), projectKey: 'k', status: 'done', startedAt: new Date(T0).toISOString() });
    scheduler.markTicketFired(ticket, { pipelineId: pid(k), now: T0 });
    getDb().prepare('UPDATE pipelines SET pr_auto = ? WHERE id = ?').run(JSON.stringify({ open: 'none', source: { open: 'project' } }), pid(k));
  }
  seqs.reconcileMemberPipelines();
  assert.deepEqual(prAuto.prAutoView(pid(2)).sequence, { id, title: 'Team accounts', position: 1, total: 2 });
  assert.deepEqual(prAuto.prAutoView(pid(1)).sequence, { id, title: 'Team accounts', position: 0, total: 2, plans: true });
});

/** openSequencePr's server paths, faked and recorded. */
function fakes({ states, prs = {}, reviews = {}, result = null } = {}) {
  const w = { created: [], persisted: [], audits: [], watched: [], retryArgs: null };
  w.deps = {
    readState: (id) => states[id] || null,
    prTargetFor: (state) => ({ repoDir: DIR, feature: state.branch.feature, source: state.branch.source, memberKey: null, memberName: null }),
    readPipelineExtras: (id) => ({ reviews: reviews[id] || [] }),
    readPrState: (id) => prs[id] || null,
    createRunPr: async (args) => { w.created.push(args); return result || { ok: true, pr: { url: 'https://github.com/o/r/pull/9', number: 9, state: 'OPEN' }, newDraft: !!args.draft, pushRemote: 'origin', pipelineIdForPr: args.id }; },
    createPrWithDraftRetry: async (create, args, onDraftFallback) => { w.retryArgs = { args, onDraftFallback }; return create(args); },
    persistPrState: (id, pr) => w.persisted.push([id, pr]),
    appendAuditById: (id, line) => w.audits.push([id, line]),
    setWatch: (o) => w.watched.push(o),
    forgeOfPrUrl: () => 'github',
    broadcast: () => {}, prWatchFrame: () => ({}), kickPrWatch: () => {},
  };
  return w;
}
const kept = (feature, over = {}) => ({ id: feature, projectDir: DIR, branch: { feature, source: 'main', branchKept: true, ...over } });

test('openSequencePr: one PR from the last finished member whose branch is kept, into the source branch; the others share it', async () => {
  const view = { id: 'seq_0123456789ab', title: 'Team accounts', sourceBranch: 'main',
    members: FOUR.map((title, i) => ({ position: i + 1, title, state: i === 1 ? 'skipped' : 'done', run: `b${i + 1}` })) };
  const w = fakes({
    states: { b1: kept('b1'), b2: kept('b2'), b3: kept('b3'), b4: kept('b4', { branchKept: false }) },
    prs: { b1: { url: 'https://github.com/o/r/pull/3', state: 'OPEN' } },   // Δ7: a member with a live PR keeps it
    reviews: { b1: [{ kind: 'impl', cycle: 1, summary: 'first' }, { kind: 'impl', cycle: 2, summary: 'Roles done.' }, { kind: 'plan', cycle: 3, summary: 'no' }] },
  });
  const onDraftFallback = () => {};
  const r = await seqPr.openSequencePr(view, { actor: 'ana', draft: true, onDraftFallback }, w.deps);
  assert.deepEqual(r, { ok: true, url: 'https://github.com/o/r/pull/9', newDraft: true, fellBack: false, existed: false, head: 3 });
  assert.equal(w.created.length, 1);
  const a = w.created[0];
  assert.deepEqual([a.id, a.base, a.title, a.draft, a.actor, a.preamble, a.target.feature], ['b3', 'main', 'Team accounts', true, 'ana', false, 'b3']);
  assert.equal(a.description, sequencePrBody(view, { 1: 'Roles done.', 3: '', 4: '' }));
  assert.equal(w.retryArgs.onDraftFallback, onDraftFallback, 'Δ7: the third argument');
  assert.deepEqual(w.persisted.map(([id, pr]) => [id, pr.url]), [['b4', 'https://github.com/o/r/pull/9']]);
  assert.deepEqual(w.audits, [['b4', 'Shipped with its run sequence as one PR by ana: https://github.com/o/r/pull/9']]);
  assert.deepEqual(w.watched.map((o) => [o.prUrl, o.pipelineId, o.enabled, o.enabledBy]), [['https://github.com/o/r/pull/9', 'b3', true, 'ana']]);
});

test('sequencePrHead: the last done, non-planning member whose branch is kept', () => {
  const m = (position, state, run, over = {}) => ({ position, state, run, ...over });
  const br = { a: { feature: 'a' }, b: { feature: 'b' }, c: { feature: 'c', branchKept: false }, d: { feature: 'd' }, p: { feature: 'p' } };
  const of = (r) => br[r];
  assert.equal(sequencePrHead([m(3, 'done', 'c'), m(1, 'done', 'a'), m(2, 'done', 'b')], of).run, 'b', 'order by position, unkept skipped');
  assert.equal(sequencePrHead([m(1, 'done', 'a'), m(2, 'skipped', 'b')], of).run, 'a', 'skipped is never the head');
  assert.equal(sequencePrHead([m(1, 'done', 'a'), m(2, 'done', 'p', { plans: true })], of).run, 'a', 'planning run is never the head');
  assert.equal(sequencePrHead([m(1, 'done', 'zz')], of), null, 'a missing branch');
  assert.equal(keptForPr(null), false);
  assert.equal(keptForPr({ feature: 'x', branchKept: false }), false);
  assert.equal(keptForPr({ feature: 'x' }), true);
});

test('openSequencePr: title, description and watch overrides', async () => {
  const view = { id: 'seq_0123456789ab', title: 'T', sourceBranch: 'main', members: [{ position: 1, title: 'a', state: 'done', run: 'b1' }] };
  const w = fakes({ states: { b1: kept('b1') } });
  await seqPr.openSequencePr(view, { actor: 'ana', title: 'My title', description: 'My body', watch: false }, w.deps);
  assert.deepEqual([w.created[0].title, w.created[0].description, w.watched.length], ['My title', 'My body', 0]);
  const d = fakes({ states: { b1: kept('b1') } });
  await seqPr.openSequencePr(view, { actor: 'ana', title: '', description: '' }, d.deps);
  assert.deepEqual([d.created[0].title, d.watched.length], ['T', 1], 'empty strings fall back');
});

test('openSequencePr of a growing sequence: the planning run is never the head and gets no record', async () => {
  const view = { id: 'seq_0123456789ab', title: 'Team accounts', sourceBranch: 'main', members: [
    { position: 1, title: 'Plan: Team accounts', state: 'done', run: 'p1', plans: true },
    { position: 2, title: 'Roles', state: 'done', run: 'b2' }, { position: 3, title: 'Invites', state: 'done', run: 'b3' }] };
  // Only the planning run's branch is kept: there is nothing to ship.
  const none = fakes({ states: { p1: kept('p1'), b2: kept('b2', { branchKept: false }), b3: kept('b3', { branchKept: false }) } });
  assert.deepEqual(await seqPr.openSequencePr(view, { actor: 'ana' }, none.deps), { ok: false, error: 'the runs committed no work' });
  const w = fakes({ states: { p1: kept('p1'), b2: kept('b2'), b3: kept('b3') }, reviews: { p1: [{ kind: 'impl', cycle: 1, summary: 'plans' }] } });
  const r = await seqPr.openSequencePr(view, { actor: 'ana' }, w.deps);
  assert.equal(r.head, 3);
  assert.deepEqual(w.persisted.map(([id]) => id), ['b2']);
  assert.deepEqual(w.audits.map(([id]) => id), ['b2']);
  assert.ok(!w.created[0].description.includes('Plan: Team accounts'));
});

test('openSequencePr: no kept branch is "the runs committed no work"; a refused PR is its error', async () => {
  const view = { id: 'seq_0123456789ab', title: 'T', sourceBranch: 'main', members: [{ position: 1, title: 'a', state: 'done', run: 'b1' }, { position: 2, title: 'b', state: 'done', run: 'b2' }] };
  const none = fakes({ states: { b1: kept('b1', { branchKept: false }), b2: kept('b2', { branchKept: false }) } });
  assert.deepEqual(await seqPr.openSequencePr(view, { actor: 'ana' }, none.deps), { ok: false, error: 'the runs committed no work' });
  assert.equal(none.created.length, 0);
  const refused = fakes({ states: { b1: kept('b1'), b2: kept('b2') }, result: { ok: false, status: 409, error: 'This project has no git remote' } });
  assert.deepEqual(await seqPr.openSequencePr(view, { actor: 'ana' }, refused.deps), { ok: false, error: 'This project has no git remote' });
  assert.deepEqual([refused.persisted, refused.watched], [[], []]);
});

test('the route module: the ended event and Cancel the rest reach the PR finisher', async () => {
  const was = finish.prAutoFinisher();
  const calls = [];
  finish.setPrAutoFinisher({ onSequenceEnded: async (id) => { calls.push(id); return null; } });
  try {
    seqs.emitSequenceEvent({ type: 'stopped', id: 'seq_0123456789ab', position: 1 });
    seqs.emitSequenceEvent({ type: 'ended', id: 'seq_0123456789ab' });
    assert.deepEqual(calls, ['seq_0123456789ab']);
    const { id } = made({ known: [1] });
    const r = await fetch(`${base}/api/run-sequences/${id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 200);
    assert.deepEqual(calls, ['seq_0123456789ab', id]);
  } finally { finish.setPrAutoFinisher(was); }
  assert.equal(typeof routes.noteSequenceStatesNow, 'function');
});

test('lastReviewSummary: the highest impl cycle with a summary; plan reviews and empty summaries are skipped', () => {
  const reviews = [{ kind: 'impl', cycle: 1, summary: 'first' }, { kind: 'impl', cycle: 2, summary: 'second' }, { kind: 'impl', cycle: 3, summary: '' }, { kind: 'plan', cycle: 4, summary: 'no' }];
  assert.equal(lastReviewSummary(() => ({ reviews }), 'p'), 'second');
});

test('lastReviewSummary: a reader that throws or returns nothing reads as none', () => {
  assert.equal(lastReviewSummary(() => { throw new Error('db'); }, 'p'), '');
  assert.equal(lastReviewSummary(() => null, 'p'), '');
});

test('runSummary: trimmed and cut to 600 characters; whitespace only is none', () => {
  assert.equal(runSummary(() => ({ reviews: [{ kind: 'impl', cycle: 1, summary: `  ${'x'.repeat(650)}` }] }), 'p'), 'x'.repeat(600));
  assert.equal(runSummary(() => ({ reviews: [{ kind: 'impl', cycle: 1, summary: '   ' }] }), 'p'), '');
});

const summaryOfText = (summary) => runSummary(() => ({ reviews: [{ kind: 'impl', cycle: 1, summary }] }), 'p');

test('runSummary: a code fence the cut leaves open goes, whole fences stay', () => {
  const whole = 'Done.\n\n```js\na();\n```\n\nMore.';
  assert.equal(summaryOfText(whole), whole);
  assert.equal(summaryOfText(`${whole}\n\n\`\`\`js\n${'x'.repeat(700)}\n\`\`\``), whole, 'cut inside the second fence');
  assert.equal(summaryOfText(`Done.\n\n~~~\n\`\`\`\n${'x'.repeat(700)}\n~~~`), 'Done.', 'another mark does not close it');
  assert.equal(summaryOfText(`Done.\n\n- \`\`\`\n  a\n  \`\`\`\n\nMore.`), 'Done.\n\n- ```\n  a\n  ```\n\nMore.', 'a fence in a list item');
  assert.equal(summaryOfText(`\`\`\`\n${'x'.repeat(700)}\n\`\`\``), '', 'nothing but a cut fence is no summary');
});

test('runSummary: the cut never splits a surrogate pair', () => {
  assert.equal(summaryOfText(`${'x'.repeat(599)}\u{1F600}y`), 'x'.repeat(599));
  assert.equal(summaryOfText(`${'x'.repeat(598)}\u{1F600}y`), `${'x'.repeat(598)}\u{1F600}`);
});

test('sequencePrBody: a fence cut open in one run\'s section does not swallow the next section', () => {
  const view = { title: 'T', members: [{ position: 1, title: 'A', state: 'done', run: 'b1' }, { position: 2, title: 'B', state: 'done', run: 'b2' }] };
  const body = sequencePrBody(view, { 1: `One.\n\n\`\`\`\n${'x'.repeat(700)}\n\`\`\``, 2: 'Two.' });
  assert.ok(!body.includes('```'));
  assert.match(body, /\nOne\.\n\n## 2\. B\n\nTwo\.$/);
});

test('openSequencePr: the body takes each run\'s last impl summary, uncut by the reader', async () => {
  const view = { id: 'seq_0123456789ab', title: 'T', sourceBranch: 'main', members: [{ position: 1, title: 'A', state: 'done', run: 'b1' }] };
  const w = fakes({ states: { b1: kept('b1') }, reviews: { b1: [{ kind: 'impl', cycle: 1, summary: 'y'.repeat(650) }] } });
  await seqPr.openSequencePr(view, {}, w.deps);
  assert.ok(w.created[0].description.endsWith('y'.repeat(600)));
  assert.ok(!w.created[0].description.includes('y'.repeat(601)));
});
