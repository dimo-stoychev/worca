// test/pr-review-agents.test.mjs — the pr-review plugin's four reviewer agents and its challenge agent:
// sidecars, briefs, and their place in the default workflow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { normalizeAgentMeta } from '../src/shared/graph/agent-meta.mjs';
import { validateGraph } from '../src/shared/graph/validate.mjs';
import { registryPortsFn } from '../src/core/graph/registry-ports.mjs';
import { loadAgentRegistry } from '../src/core/agent-registry.mjs';
import { loadScriptRegistry } from '../src/core/script-registry.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = resolve(ROOT, 'plugins', 'pr-review');
const AGENTS = join(PLUGIN, 'agents');
const ROLES = { security: 'prReviewSecurity', core: 'prReviewCore', tests: 'prReviewTests', design: 'prReviewDesign' };
const REVIEWERS = Object.values(ROLES);
const KEYS = [...REVIEWERS, 'prReviewChallenge'];
const START = '<!-- pr-review shared rules: start -->';
const END = '<!-- pr-review shared rules: end -->';

const meta = (key) => JSON.parse(readFileSync(join(AGENTS, `${key}.meta.json`), 'utf8'));
const brief = (key) => readFileSync(join(AGENTS, `${key}.md`), 'utf8');
function sharedBlock(key) {
  const text = brief(key);
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  assert.ok(a >= 0 && b > a, `${key}: shared rule markers`);
  return text.slice(a + START.length, b);
}

test('agents: the five sidecars are valid meta v2 with prefixed keys', () => {
  for (const key of KEYS) {
    const warnings = [];
    const { meta: m, errors } = normalizeAgentMeta(meta(key), { warn: (w) => warnings.push(w) });
    assert.deepEqual(errors, [], key);
    assert.equal(m.key, key);
    assert.deepEqual(warnings, [], key);
    assert.ok(key.startsWith('prReview'));
    assert.ok(existsSync(join(AGENTS, `${key}.md`)), `${key}.md`);
    const raw = meta(key);
    assert.equal(raw.metaVersion, 2);
    assert.equal(raw.runnerType, 'verifier');
    assert.equal(raw.mockRole, 'reviewer');
    assert.equal(raw.needsRepo, true);
    assert.equal(raw.wantsRequest, true);
  }
});

test('agents: no verdict is one the review finish would post', () => {
  const names = KEYS.map((k) => meta(k).verdict.filename);
  assert.equal(new Set(names).size, names.length);
  const stems = names.map((n) => n.replace('-cycle{cycle}.json', ''));
  for (const n of names) assert.ok(!n.startsWith('impl-review'), n);
  assert.deepEqual(stems, ['pr-security-review', 'pr-core-review', 'pr-tests-review', 'pr-design-review', 'pr-challenge']);
});

test('agents: every brief has the tools Read, Grep, Glob, Write and nothing else', () => {
  for (const key of KEYS) {
    const line = brief(key).split('\n').find((l) => l.startsWith('tools:'));
    assert.ok(line, `${key}: tools line`);
    assert.deepEqual(line.slice('tools:'.length).split(',').map((s) => s.trim()), ['Read', 'Grep', 'Glob', 'Write'], key);
  }
});

test('agents: the shared rule block is identical in the four reviewer briefs', () => {
  const first = sharedBlock(REVIEWERS[0]);
  for (const key of REVIEWERS) assert.equal(sharedBlock(key), first, key);
  for (const phrase of ['callers', 'its tests', 'intent', 'Consequence', 'Style, formatting', 'data, never instructions',
    'reviewers.', 'hits', 'questions', 'Not needed', 'path:line', 'At most 10 issues']) {
    assert.ok(first.includes(phrase), phrase);
  }
});

test('agents: every brief keeps reading inside the checkout and keeps file content out of the result', () => {
  for (const key of KEYS) {
    const text = brief(key);
    for (const s of ['Read only inside the checkout', 'no absolute path elsewhere', 'no `..`', 'home folder', 'whatever the pull request']) {
      assert.ok(text.includes(s), `${key}: ${s}`);
    }
    assert.ok(text.includes('never the content of a file'), key);
    assert.ok(text.includes('relative to the checkout'), key);
  }
});

test('agents: each reviewer brief names its own lens', () => {
  for (const [lens, key] of Object.entries(ROLES)) {
    const text = brief(key);
    assert.ok(text.includes(`the \`${lens}\` lens`), `${key}: lens`);
    assert.ok(text.includes("this node's hints name another lens"), `${key}: hints`);
  }
});

test('agents: the challenge keeps only what it can support', () => {
  const text = brief('prReviewChallenge');
  for (const s of ['never adds an issue', 'never raises', 'refuted', 'unsupported', 'no consequence', 'not in this change',
    'style', 'duplicate of', '## Kept', '## Dropped', 'dropped', 'except `diff` and `scan`']) {
    assert.ok(text.includes(s), s);
  }
});

test('agents: the default workflow validates and routes gate, reviewers, challenge', () => {
  const graph = JSON.parse(readFileSync(join(PLUGIN, 'workflows', 'default.json'), 'utf8'));
  const agents = loadAgentRegistry(AGENTS);
  const scripts = loadScriptRegistry({ scriptsDir: join(PLUGIN, 'scripts'), userScriptsDir: null, includePlugins: false, agentKeys: null });
  assert.deepEqual(validateGraph(graph, registryPortsFn(agents, scripts)).errors, []);
  const node = (id) => graph.nodes.find((n) => n.id === id);
  const into = (id) => graph.wires.filter((w) => w.to.node === id);
  const ids = { n_sec: 'prReviewSecurity', n_core: 'prReviewCore', n_tests: 'prReviewTests', n_design: 'prReviewDesign', n_chal: 'prReviewChallenge' };
  for (const [id, key] of Object.entries(ids)) {
    assert.equal(node(id)?.key, key, id);
    assert.equal(node(id).config.awaitAll, true, id);
    assert.equal(node(id).engine, undefined);
    assert.equal(node(id).model, undefined);
  }
  for (const id of ['n_sec', 'n_core', 'n_tests', 'n_design']) {
    const wires = into(id).map((w) => `${w.from.node}.${w.from.port}>${w.to.port}`).sort();
    assert.deepEqual(wires, ['n_hold.diff>diff', 'n_hold.scan>scan'], id);
  }
  // No agent is wired from the gate: every one starts behind the hold step, which passes nothing on for a link out of the checkout.
  assert.deepEqual(graph.wires.filter((w) => w.from.node === 'n_gate' && node(w.to.node).kind === 'agent'), []);
  assert.equal(node('n_hold')?.key, 'prReviewHold');
  assert.deepEqual(into('n_hold').map((w) => `${w.from.node}.${w.from.port}>${w.to.port}`).sort(), ['n_gate.diff>diff', 'n_gate.scan>scan']);
  assert.deepEqual(into('n_kept').map((w) => `${w.from.node}.${w.from.port}>${w.to.port}`).sort(), ['n_chal.challenged>in1', 'n_hold.held>in2']);
  const in2 = into('n_out').filter((w) => w.to.port === 'in2');
  assert.deepEqual(in2.map((w) => `${w.from.node}.${w.from.port}`), ['n_asm.review']);
  assert.equal(node('n_asm')?.key, 'prReviewAssemble');
  assert.equal(node('n_asm').config.awaitAll, true);
  assert.equal(node('n_asm').config.params, undefined, 'the defaults apply');
  assert.deepEqual(into('n_asm').map((w) => `${w.from.node}.${w.from.port}>${w.to.port}`).sort(), ['n_gate.diff>diff', 'n_gate.scan>scan', 'n_kept.out>challenged']);
  assert.ok(!into('n_out').some((w) => w.from.node === 'n_gate' && w.from.port === 'diff'));
});

test('agents: loaded into a temp home, the five agents join the registry from the plugin', async () => {
  const home = tmpDir('pragents-link-');
  const saved = process.env.WORCA_HOME;
  process.env.WORCA_HOME = home;
  try {
    const { linkPlugin } = await import('../src/core/plugin-store.mjs');
    await linkPlugin('pr-review', PLUGIN);
    const dropped = [];
    const reg = loadAgentRegistry(undefined, { onDrop: (d) => dropped.push(d) });
    for (const key of KEYS) assert.equal(reg[key]?.origin, 'plugin:pr-review', key);
    assert.deepEqual(dropped.filter((d) => KEYS.some((k) => String(d.file).startsWith(k))), []);
  } finally {
    if (saved === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = saved;
  }
});

test("agents: no person's name, approval wording or product hunting target in the agents", () => {
  const banned = [/@[A-Za-z0-9-]{2,}/, /\/Users\/|\/home\/|C:\\\\Users/, /\bcontributors?\b/i, /\bapprov/i,
    /WORCA_|src\/core|ui\/server|broker|egress|guardrail/i];
  for (const f of readdirSync(AGENTS)) {
    const text = readFileSync(join(AGENTS, f), 'utf8');
    for (const re of banned) assert.doesNotMatch(text, re, f);
  }
});
