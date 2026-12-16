// test/model-for-job.test.mjs — the one job model resolver (src/core/model-roles.mjs resolveJobModel / modelForJob):
// explicit > own slot > role > the run's model > Worca's role default > a refusal on Claude Code and Codex, else the
// tool decides. Roles, owners and the Claude sign-in are injected; slot reads hit a temp HOME.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);
const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, ALLOW: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK, TITLE: process.env.WORCA_TITLE_MODEL };
const home = tmpDir('worca-mfj-home-');
process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
delete process.env.WORCA_TITLE_MODEL;
after(() => {
  for (const [k, v] of [['HOME', prev.HOME], ['USERPROFILE', prev.USERPROFILE], ['WORCA_TEST_ALLOW_HOME_FALLBACK', prev.ALLOW], ['WORCA_TITLE_MODEL', prev.TITLE]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(home, { recursive: true, force: true });
});
const writeUser = (obj) => { mkdirSync(join(home, '.worca-cc'), { recursive: true }); writeFileSync(join(home, '.worca-cc', 'settings.json'), JSON.stringify(obj)); };
beforeEach(() => writeUser({}));

const { resolveJobModel, modelForJob, requireJobModel, JobModelRefusal, ROLE_UNSET_CODE, roleUnsetMessage } = await import('../src/core/model-roles.mjs');
const { writeStoreMeta } = await import('../src/core/artifacts.mjs');

// claude-* ids run on Claude Code, gpt-* on Codex; anything else is an id no catalog knows.
const owners = (id) => (/^claude-/.test(id) ? ['claude'] : /^gpt-/.test(id) ? ['codex'] : null);
const base = { owners, claudeAuth: 'signed-in', roles: {} };
const R = (jobId, ctx = {}) => resolveJobModel(jobId, { ...base, ...ctx });
const SONNET_HIGH = { model: 'claude-sonnet-5-5', effort: 'high' };

test('1. explicit beats a stored slot; a blank explicit is ignored', () => {
  writeUser({ titleModel: 'claude-haiku-4-5' });
  const hit = R('title', { explicit: { model: 'claude-opus-5-5' } });
  assert.deepEqual([hit.model, hit.source, hit.effort], ['claude-opus-5-5', 'explicit', 'low']);
  assert.deepEqual([R('title', { explicit: { model: '  ' } }).model, R('title', { explicit: { model: '  ' } }).source], ['claude-haiku-4-5', 'slot']);
  assert.equal(R('title', { explicit: { model: 'claude-opus-5-5', effort: 'max' } }).effort, 'max');
});

test('2. the slot beats the role, and its effort wins', () => {
  writeUser({ askModels: { claude: { model: 'claude-opus-5-5', effort: 'max' } } });
  const hit = R('chat', { roles: { claude: { everyday: SONNET_HIGH } } });
  assert.deepEqual([hit.model, hit.effort, hit.source], ['claude-opus-5-5', 'max', 'slot']);
});

test('3. a caller own the engine cannot run is skipped and reported stale; an id no catalog knows is accepted', () => {
  const roles = { claude: { deep: { model: 'claude-opus-5-5' } } };
  const stale = R('awayDecider', { own: { model: 'gpt-5.5' }, roles });
  assert.deepEqual([stale.model, stale.source, stale.stale], ['claude-opus-5-5', 'role', 'gpt-5.5']);
  const unknown = R('awayDecider', { own: { model: 'my-gateway-model' }, roles });
  assert.deepEqual([unknown.model, unknown.source, unknown.stale], ['my-gateway-model', 'slot', null]);
});

test('4. an empty slot follows the role, with the role\'s effort', () => {
  const hit = R('chat', { roles: { claude: { everyday: SONNET_HIGH } } });
  assert.deepEqual([hit.model, hit.effort, hit.source, hit.role], ['claude-sonnet-5-5', 'high', 'role', 'everyday']);
});

test('5. an effort-only slot gives its effort to the role\'s model; a borrowed slot (pinpoint) gives no effort', () => {
  const hit = R('awayDecider', { own: { effort: 'max' }, roles: { claude: { deep: { model: 'claude-opus-5-5', effort: 'high' } } } });
  assert.deepEqual([hit.model, hit.effort, hit.source], ['claude-opus-5-5', 'max', 'role']);
  writeUser({ askModels: { claude: { model: 'claude-opus-5-5', effort: 'max' } } });
  const pin = R('pinpoint');
  assert.deepEqual([pin.model, pin.effort, pin.source], ['claude-opus-5-5', 'low', 'slot']);
});

test('6. "Let Claude Code decide": no model, no refusal signed out, the run model unused, an effort-only slot kept', () => {
  const roles = { claude: { quick: { cliDecides: true }, deep: { cliDecides: true } } };
  const hit = R('title', { roles, claudeAuth: 'signed-out', runModel: 'claude-sonnet-5-5' });
  assert.deepEqual([hit.model, hit.source, hit.refusal], [null, 'cli-decides', null]);
  assert.equal(R('awayDecider', { roles, own: { effort: 'high' } }).effort, 'high');
});

test('7. the run\'s model sits below the role and above Worca\'s default', () => {
  assert.equal(R('title', { roles: { claude: { quick: { model: 'claude-haiku-4-5' } } }, runModel: 'claude-sonnet-5' }).model, 'claude-haiku-4-5');
  const run = R('title', { runModel: 'claude-sonnet-5' });
  assert.deepEqual([run.model, run.source, run.effort], ['claude-sonnet-5', 'run-model', 'low']);
});

test('8. a run model the engine cannot run is skipped', () => {
  const hit = R('title', { runModel: 'gpt-5.5' });
  assert.deepEqual([hit.model, hit.source], ['claude-haiku-5-5', 'worca-default']);
});

test('9. empty role: Worca\'s default with effort exactly low on Claude', () => {
  const hit = R('title');
  assert.deepEqual([hit.model, hit.source, hit.effort, hit.refusal], ['claude-haiku-5-5', 'worca-default', 'low', null]);
});

test('10. signed out + empty role: a model-role-unset refusal naming the role', () => {
  const hit = R('title', { claudeAuth: 'signed-out' });
  assert.equal(hit.model, null);
  assert.equal(hit.refusal.code, ROLE_UNSET_CODE);
  assert.equal(hit.refusal.code, 'model-role-unset');
  assert.deepEqual([hit.refusal.job, hit.refusal.role, hit.refusal.engine], ['title', 'quick', 'claude']);
  assert.match(hit.refusal.message, /Set the Quick jobs role in Models › Jobs/);
  assert.match(hit.refusal.message, /Let Claude Code decide/);
  assert.match(hit.refusal.message, /Claude Code isn't signed in/);
});

test('11. an unknown sign-in never gives a signed-out refusal', () => {
  const hit = R('title', { claudeAuth: 'unknown' });
  assert.deepEqual([hit.model, hit.refusal], ['claude-haiku-5-5', null]);
});

test('12. engines with no Worca default: tool-decides, or the caller\'s floor; codex never uses the floor', () => {
  const gem = R('chat', { engine: 'gemini' });
  assert.deepEqual([gem.model, gem.source, gem.refusal], [null, 'tool-decides', null]);
  const floored = R('chat', { engine: 'gemini', floor: 'g-1' });
  assert.deepEqual([floored.model, floored.source], ['g-1', 'engine-floor']);
  const codex = R('chat', { engine: 'codex', floor: 'g-1' });
  assert.equal(codex.source, 'worca-default');
  assert.match(codex.model, /^gpt-/);
});

test('13. the classifier follows quick on codex and everyday on claude', () => {
  const roles = { claude: { everyday: { model: 'claude-sonnet-5-5' }, quick: { model: 'claude-haiku-4-5' } }, codex: { quick: { model: 'gpt-5.5' }, everyday: { model: 'gpt-6.1-sol' } } };
  assert.deepEqual([R('classifier', { roles }).model, R('classifier', { roles }).role], ['claude-sonnet-5-5', 'everyday']);
  assert.deepEqual([R('classifier', { roles, engine: 'codex' }).model, R('classifier', { roles, engine: 'codex' }).role], ['gpt-5.5', 'quick']);
  assert.equal(R('classifier').effort, 'medium');
});

test('14. the second opinion never reads a role', () => {
  const hit = R('secondOpinion', { roles: { claude: { deep: { model: 'claude-opus-5-5' } } }, claudeAuth: 'signed-out' });
  assert.deepEqual([hit.model, hit.source, hit.role, hit.refusal], [null, 'none', null, null]);
});

test('15. an unknown job id throws a TypeError', () => {
  assert.throws(() => R('nope'), TypeError);
});

test('16. modelForJob: a project applies team roles; projectKey alone maps to the store-meta dir; a workspace reads none', async () => {
  const seen = [];
  const teamRoles = async (engine, dir) => { seen.push([engine, dir]); return { roles: { claude: { quick: { model: 'claude-haiku-4-5' } } }, unmapped: [] }; };
  const ctx = { owners, claudeAuth: 'signed-in', teamRoles };
  assert.equal((await modelForJob('prDescription', { ...ctx, scope: { projectDir: '/p/one' } })).model, 'claude-haiku-4-5');
  writeStoreMeta('proj-key-1', 'project', { path: '/p/two' });
  assert.equal((await modelForJob('prDescription', { ...ctx, scope: { projectKey: 'proj-key-1' } })).model, 'claude-haiku-4-5');
  const ws = await modelForJob('prDescription', { ...ctx, scope: { workspace: true, projectDir: '/p/three' } });
  assert.equal(ws.model, 'claude-haiku-5-5', 'a workspace scope reads no team roles');
  assert.deepEqual(seen, [['claude', '/p/one'], ['claude', '/p/two']]);
});

test('17. modelForJob probes the sign-in only when the default is at stake; signed out turns it into a refusal', async () => {
  let calls = 0;
  const probeAuth = async () => { calls += 1; return 'signed-out'; };
  const ctx = { owners, claudeAuth: 'unknown', probeAuth };
  const role = await modelForJob('title', { ...ctx, roles: { claude: { quick: { model: 'claude-haiku-4-5' } } } });
  assert.deepEqual([role.model, calls], ['claude-haiku-4-5', 0]);
  const dflt = await modelForJob('title', { ...ctx, roles: {} });
  assert.equal(calls, 1);
  assert.equal(dflt.model, null);
  assert.equal(dflt.refusal.code, 'model-role-unset');
  const signedIn = await modelForJob('title', { owners, claudeAuth: 'unknown', roles: {}, probeAuth: async () => 'signed-in' });
  assert.equal(signedIn.model, 'claude-haiku-5-5');
  await modelForJob('chat', { owners, engine: 'codex', claudeAuth: 'unknown', roles: {}, probeAuth });
  assert.equal(calls, 1, 'codex never probes Claude Code');
});

test('17b. an expired signed-out memo reads unknown, so the next job probes again and sees the sign-in', async () => {
  const { _setRoleAuthForTests, _resetRoleAuthForTests, ROLE_AUTH_TTL_MS } = await import('../src/core/config.mjs');
  const { roleAuthState } = await import('../src/core/model-roles.mjs');
  try {
    _setRoleAuthForTests('signed-out', Date.now() - ROLE_AUTH_TTL_MS - 1);
    assert.equal(roleAuthState(), 'unknown');
    let calls = 0;
    const pick = await modelForJob('title', { owners, roles: {}, probeAuth: async () => { calls += 1; return 'signed-in'; } });
    assert.deepEqual([pick.model, pick.refusal, calls], ['claude-haiku-5-5', null, 1]);
    _setRoleAuthForTests('signed-out');
    assert.equal(roleAuthState(), 'signed-out', 'a fresh memo is still read');
  } finally { _resetRoleAuthForTests(); }
});

test('18. requireJobModel throws JobModelRefusal with status 409', async () => {
  await assert.rejects(requireJobModel('pinpoint', { owners, claudeAuth: 'signed-out', roles: {} }), (err) => {
    assert.ok(err instanceof JobModelRefusal);
    assert.deepEqual([err.status, err.code, err.role, err.job, err.engine], [409, 'model-role-unset', 'everyday', 'pinpoint', 'claude']);
    assert.match(err.message, /Set the Everyday tasks role/);
    return true;
  });
  const ok = await requireJobModel('pinpoint', { owners, claudeAuth: 'signed-in', roles: {} });
  assert.equal(ok.model, 'claude-sonnet-5-5');
});

test('19. a refusal on codex says the default is not in your model list, never that Claude Code is signed out', () => {
  const hit = R('chat', { engine: 'codex', owners: () => ['claude'], claudeAuth: 'signed-out' });
  assert.equal(hit.refusal.code, 'model-role-unset');
  assert.match(hit.refusal.message, /isn't in your model list/);
  assert.doesNotMatch(hit.refusal.message, /signed in/);
  assert.match(hit.refusal.message, /Let OpenAI Codex decide|Let Codex decide/);
  assert.match(roleUnsetMessage({ job: 'workflowTestJudge', role: 'deep', engine: 'claude', reason: 'not-ready', model: 'claude-opus-5-5' }), /needs a sign-in, and no other ready model can do this/);
});

test('20. a stored getter-slot id the catalog lost is stale and the role applies (naming, command summaries, Refiner)', () => {
  writeUser({ namingModel: { model: 'plugin-gone', effort: 'high' }, commandSummaryModel: { model: 'claude-sonnet-5' } });
  const inCatalog = (id) => id !== 'plugin-gone';
  const roles = { claude: { quick: { model: 'claude-haiku-5-5', effort: 'low' } } };
  const naming = R('naming', { inCatalog, roles });
  assert.deepEqual([naming.model, naming.source, naming.stale, naming.effort], ['claude-haiku-5-5', 'role', 'plugin-gone', 'medium'], 'the role\'s effort; the stale pair\'s (high) stays with it');
  const summary = R('commandSummary', { inCatalog, roles });
  assert.deepEqual([summary.model, summary.source, summary.stale], ['claude-sonnet-5', 'slot', null], 'a carried id still wins');
  // A helper slot read by the cascade (utilityModelFor) is not checked again here.
  writeUser({ titleModel: 'claude-haiku-4-5' });
  assert.equal(R('title', { inCatalog: () => false, roles }).source, 'slot');
});
