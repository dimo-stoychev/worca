// test/read-scope-start.test.mjs — a run whose guardrail set confines reads (`confineReads`) is refused before it
// starts when a step could read around the scope: a tool the hook cannot hold, or an engine other than Claude Code.
// And a resume never continues such a run unconfined.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { writeGuardrailSet, deleteGuardrailSet } from '../src/core/guardrail-store.mjs';

useTempHome(after);

const orch = (claude = {}, guardrails = { confineReads: true }) => {
  const o = createOrchestrator({ projectDir: '/tmp/scope-proj', guardrailsId: 'confined', claude: { mock: true, ...claude } });
  o.guardrails = guardrails;
  o.pipeline = { id: 'p1', dir: '/tmp/scope-proj/.p1' };
  return o;
};
const gate = (o, nodes) => { o.resolved = { nodeCtx: nodes }; return o._engineGate(); };
const node = (key, tools, extra = {}) => ({ nodeId: `n_${key}`, kind: 'agent', key, tools, ...extra });

test('a confined run whose agents declare only tools the scope holds passes the start check', () => {
  assert.deepEqual(gate(orch(), { a: node('prReviewCore', ['Read', 'Grep', 'Glob', 'Write']), b: node('plain', undefined) }), []);
});

test('a confined run is refused, naming the node and the tool, when an agent declares a tool the scope cannot hold', () => {
  for (const tool of ['Bash', 'BashOutput', 'Skill', 'mcp__files__read_file', 'WebFetch', 'Monitor']) {
    assert.throws(() => gate(orch(), { a: node('prReviewCore', ['Read']), b: node('builder', ['Read', tool]) }),
      (e) => e.engineRefused === true && e.message.includes('node "builder"') && e.message.includes(tool) && /guardrail set "confined" keeps file reads inside the run's folders/.test(e.message), tool);
  }
});

test('a confined run is refused when a step runs on another engine, even with the consent to run unguarded', () => {
  assert.throws(() => gate(orch({ engine: 'codex', allowUnguardedEngine: true }), { a: node('prReviewCore', ['Read']) }),
    (e) => e.engineRefused === true && e.engine === 'codex' && /node "prReviewCore" runs on codex/.test(e.message) && /only Claude Code can hold/.test(e.message));
  assert.throws(() => gate(orch(), { a: node('prReviewCore', ['Read']), b: node('other', ['Read'], { engine: 'codex' }) }),
    (e) => e.engine === 'codex' && /node "other" runs on codex/.test(e.message));
});

test('a run whose set does not confine reads is judged as before', () => {
  assert.deepEqual(gate(orch({}, {}), { a: node('builder', ['Read', 'Bash', 'Skill', 'mcp__files__read_file']) }), []);
  assert.deepEqual(gate(orch({}, null), { a: node('builder', ['Bash']) }), []);
});

test('the resume point says the run was confined, and only then', () => {
  assert.equal(orch()._buildResumePoint(null).confineReads, true);
  assert.equal('confineReads' in orch({}, {})._buildResumePoint(null), false);
});

test('resume: a confined run whose set is gone or no longer confines is refused; other runs keep the Permissive fallback', async () => {
  const set = await writeGuardrailSet({ name: 'Scoped', settings: { confineReads: true } });
  const o = orch();
  assert.deepEqual(await o._engineResumeGate({ guardrailsId: set.id, confineReads: true }), [], 'the set still confines: the resume reads it again');
  assert.deepEqual(await o._engineResumeGate({ guardrailsId: 'confined', confineReads: true }), []);
  await writeGuardrailSet({ id: set.id, name: 'Scoped', settings: {} });
  await assert.rejects(() => o._engineResumeGate({ guardrailsId: set.id, confineReads: true }), /no longer keeps file reads inside the run's folders/);
  await deleteGuardrailSet(set.id);
  await assert.rejects(() => o._engineResumeGate({ guardrailsId: set.id, confineReads: true }), new RegExp(`guardrail set "${set.id}" was not found.*will not continue`));
  assert.deepEqual(await o._engineResumeGate({ guardrailsId: set.id }), [], 'a run that was never confined still falls back');
});
