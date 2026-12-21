// test/chat-widgets-readers.test.mjs — the real readers of the server's widget check (plan 01 C4, README S5):
// what a row may bind or open. A real run and attachment on a temp home.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { recordArtifact } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { createThread, appendMessage, addAttachment, updateThread } from '../src/core/ask/store.mjs';
import { createRunSequence, newSequenceId } from '../src/core/run-sequences.mjs';
import { widgetTargetReaders } from '../src/core/chat-widgets/readers.mjs';
import { createPreset } from '../src/core/run-presets-store.mjs';
import { addProject } from '../src/core/projects.mjs';
import { gitDir } from './helpers/git-dir.mjs';

useTempHome(after);
const projectDir = mkdtempSync(join(tmpdir(), 'worca-widget-readers-'));
after(() => rmSync(projectDir, { recursive: true, force: true }));

const r = widgetTargetReaders();
const setRow = (sql, id) => getDb().prepare(sql).run(id);

test('a run and its file: there, exact path only, and a malformed id is not there', async () => {
  const run = await seedPipeline(projectDir, { title: 'R', status: 'done' });
  writeFileSync(join(run.dir, 'plan.md'), '# plan');
  recordArtifact(run.id, 'plan', 'plan.md');
  assert.equal(r.run(run.id), true);
  assert.equal(await r.artifact(run.id, 'plan.md'), true);
  assert.equal(await r.artifact(run.id, 'x/plan.md'), false, 'the resolver\'s suffix match opens another path: refused');
  assert.equal(await r.artifact(run.id, 'nope.md'), false);
  assert.equal(await r.artifact(run.id, ''), false);
  // The row lookup lower-cases the id; the reader still wants the run id's own form.
  // A random id can be all digits (one in about 40), which upper-casing leaves as it is: take one with a letter.
  let lettered = run;
  while (!/[a-f]/.test(lettered.id)) lettered = await seedPipeline(projectDir, { title: 'L', status: 'done' });
  assert.equal(r.run(lettered.id), true);
  assert.equal(r.run(lettered.id.toUpperCase()), false);
  assert.equal(await r.artifact(lettered.id.toUpperCase(), 'plan.md'), false);
  assert.equal(r.run('0badc0de'), false);
});

test('a deleted run and a test try are not in reach', async () => {
  const run = await seedPipeline(projectDir, { title: 'D', status: 'done' });
  writeFileSync(join(run.dir, 'plan.md'), '# plan');
  recordArtifact(run.id, 'plan', 'plan.md');
  setRow("UPDATE pipelines SET deleted_at = '2026-12-01T00:00:00Z' WHERE id = ?", run.id);
  assert.equal(r.run(run.id), false);
  assert.equal(await r.artifact(run.id, 'plan.md'), false);
  setRow('UPDATE pipelines SET deleted_at = NULL, is_test = 1 WHERE id = ?', run.id);
  assert.equal(r.run(run.id), false);
  assert.equal(await r.artifact(run.id, 'plan.md'), false);
  setRow('UPDATE pipelines SET is_test = 0 WHERE id = ?', run.id);
  assert.equal(r.run(run.id), true, 'the same run back in reach');
});

test('an attachment only in its own chat, and only under the store\'s id form', () => {
  const own = createThread();
  const other = createThread();
  const m = appendMessage(own.id, { role: 'user', blocks: [{ kind: 'text', text: 'x' }] });
  const att = addAttachment(own.id, m.id ?? m, { name: 'n.md', text: 'hello' });
  assert.equal(r.attachment(own.id, att.id), true);
  assert.equal(r.attachment(other.id, att.id), false);
  getDb().prepare('UPDATE ask_attachments SET id = ? WHERE id = ?').run('att_nothex!', att.id);
  assert.equal(r.attachment(own.id, 'att_nothex!'), false, 'a row this store never minted is not there');
  assert.equal(r.attachment(own.id, 7), false);
});

test("groups and proposals: the readers' real answers", async () => {
  // A sequence (S16): there when readRunSequence reads it; another id, or another form (grp_, 8 hex), is not.
  const seq = createRunSequence({ id: newSequenceId(), title: 'Two in a row', projectKey: 'k', projectDir, sourceBranch: 'main',
    members: ['One', 'Two'].map((title) => ({ title, request: { projectDir, title, prompt: title }, dependsOn: [] })) });
  assert.equal(r.sequence(seq.id), true);
  assert.equal(r.sequence('seq_0123456789ab'), false);
  for (const bad of ['grp_5b7c9d1e', `${seq.id}x`, 'SEQ_0123456789ab', 7, null]) assert.equal(r.sequence(bad), false, String(bad));
  // A proposal: checkThreadProposal with no turn (S9), its answer cut to ok and errors.
  const t = createThread();
  assert.deepEqual(await r.proposal(t.id, 'propose_run', { brief: 'x', replaces: 'card_00000001' }),
    { ok: false, errors: ["replaces is only for the chat's own proposals"] });
  assert.deepEqual(await r.proposal(t.id, 'propose_workflow', {}), { ok: false, errors: ['unknown proposal tool "propose_workflow"'] });
  assert.deepEqual(await r.proposal('ask_00000000', 'propose_run', { brief: 'x' }), { ok: false, errors: ['chat not found'] });
  updateThread(t.id, { context: { pinned: true, projectKey: 'gone-00000009' } });
  const gone = await r.proposal(t.id, 'propose_run', { brief: 'x' });
  assert.equal(gone.ok, false);
  assert.deepEqual(Object.keys(gone), ['ok', 'errors']);
  assert.match(gone.errors.join('; '), /gone-00000009/, "the validator's own words");
});

test("the chat's reader reaches the proposal check: another person's preset is not found (M13)", async () => {
  const t = createThread();
  const preset = createPreset({ name: 'Theirs', scope: { kind: 'global' }, setup: {} }, { owner: 'owner@example.com' });
  const input = { brief: 'x', presetId: preset.id };
  const notFound = new RegExp(`preset ${preset.id} not found`);
  const other = await widgetTargetReaders({ viewer: 'someone@example.com' }).proposal(t.id, 'propose_run', input);
  assert.equal(other.ok, false);
  assert.match(other.errors.join('; '), notFound, 'a reader who cannot see the preset is refused');
  for (const reader of [widgetTargetReaders({ viewer: 'owner@example.com' }), widgetTargetReaders()]) {
    const own = await reader.proposal(t.id, 'propose_run', input);
    assert.doesNotMatch((own.errors || []).join('; '), notFound, 'its owner, or the local install, sees it');
  }
});

test('chat flow C13: a button whose proposal counts large is refused when the list is written (the singletons\' planning dep)', async () => {
  const dir = gitDir('widget-readers-size');
  try {
    const project = (await addProject({ name: 'sized', path: dir })).find((p) => p.name === 'sized');
    const t = createThread();
    updateThread(t.id, { context: { pinned: true, projectKey: project.key } });
    const LARGE = { parts: 4, areas: 3, unknowns: 'some', risk: 'low' };
    const large = await r.proposal(t.id, 'propose_run', { brief: 'Team accounts: roles, invites, billing.', size: LARGE });
    assert.deepEqual(large, { ok: false, errors: ['This counts as a large task (4 parts, 3 areas, some open decisions, low risk). Plan it first: call propose_run_sequence with plansFirst. Pass size.person "run" only if the person said to just run it.'] });
    const asked = await r.proposal(t.id, 'propose_run', { brief: 'Team accounts: roles, invites, billing.', size: { ...LARGE, person: 'run' } });
    assert.deepEqual(asked, { ok: true }, 'the person said to just run it');
    // And the sequence's own gate: plans first for a small count is one run.
    const { buildCatalog, planningPair } = await import('../src/core/ask/catalog.mjs');
    const pair = planningPair(await buildCatalog());
    const small = await r.proposal(t.id, 'propose_run_sequence', { workflowId: pair.build.id,
      plansFirst: { workflowId: pair.planning.id, brief: 'Fix the typo.' }, size: { parts: 1, areas: 1, unknowns: 'none', risk: 'low' } });
    assert.deepEqual(small, { ok: false, errors: ['This counts as a small task (1 part, 1 area, no open decisions, low risk): one run is enough. Use propose_run. Pass size.person "plan" only if the person asked for a plan first.'] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
