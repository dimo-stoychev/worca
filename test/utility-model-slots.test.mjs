// test/utility-model-slots.test.mjs — helper jobs read the slot of the RUN's engine (plans/cascading-settings-design.md
// §4.3, §8 test 7): Codex uses models.codex.utility.<job>; Claude keeps today's keys and takes only a project override;
// a changed default never reaches an older run.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { writeProjectSettings, utilityModelFor, scopeForRunKey, jobSlotPair } from '../src/core/settings-cascade.mjs';
import { generateOverview } from '../src/core/overview-agent.mjs';
import { generatePrDescription } from '../src/core/pr-description.mjs';
import { resolveAutoModel } from '../src/core/auto/model.mjs';
import { generateTitle } from '../src/core/title.mjs';
import { mockSpawnLog } from '../src/core/claude-runner.mjs';
import { listModels, _setRoleAuthForTests, _resetRoleAuthForTests } from '../src/core/config.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const whome = useTempHome(after);
const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, ALLOW: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK, TITLE: process.env.WORCA_TITLE_MODEL };
const home = tmpDir('worca-util-home-');
process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
delete process.env.WORCA_TITLE_MODEL;
after(() => {
  for (const [k, v] of [['HOME', prev.HOME], ['USERPROFILE', prev.USERPROFILE], ['WORCA_TEST_ALLOW_HOME_FALLBACK', prev.ALLOW], ['WORCA_TITLE_MODEL', prev.TITLE]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(home, { recursive: true, force: true });
});
const writeUser = (obj) => { mkdirSync(join(home, '.worca-cc'), { recursive: true }); writeFileSync(join(home, '.worca-cc', 'settings.json'), JSON.stringify(obj)); };
const spy = (seen, text = '{"narrative":"x","diffFindings":[],"diffCheckTruncated":false}') => async (o) => { seen.push(o); return { text }; };
// A definite sign-in: a real probe under the temp HOME reads 'signed-out' wherever a claude binary is installed, which
// turns every empty-role pick into a refusal (Worca's default needs the sign-in).
beforeEach(() => { writeUser({}); _setRoleAuthForTests('signed-in', Date.now() + 3_600_000); });
after(() => _resetRoleAuthForTests());
const pickOf = (p) => ({ model: p.model, effort: p.effort });

test('overview: a Codex run uses Codex\'s overview slot, read-only; a later default change does not reach it', async () => {
  const { id, dir, key } = await seedPipeline(join(whome, 'p-ov-cx'), { engine: 2, runEngine: 'codex', status: 'done' });
  mkdirSync(dir, { recursive: true });
  writeUser({ runEngine: 'claude', utilityModels: { codex: { overview: { model: 'gpt-5.5', effort: 'low' } } } });
  const seen = [];
  await generateOverview(key, id, { force: true, runClaudeImpl: spy(seen) });
  assert.equal(seen[0].model, 'gpt-5.5');
  assert.equal(seen[0].effort, 'low');
  assert.equal(seen[0].engine, 'codex');
  assert.equal(seen[0].sandbox, 'read-only');
});

test('overview: a Claude run is unchanged unless the project overrides its slot', async () => {
  const projectDir = join(whome, 'p-ov-cl');
  const { id, dir, key } = await seedPipeline(projectDir, { engine: 2, status: 'done' });
  mkdirSync(dir, { recursive: true });
  const seen = [];
  await generateOverview(key, id, { force: true, runClaudeImpl: spy(seen) });
  assert.equal(seen[0].model, 'claude-haiku-5-5', 'an empty Quick role: Worca\'s default (#1450), not the CLI default');
  assert.equal('engine' in seen[0], false, 'a Claude spawn carries no engine option');
  writeProjectSettings({ projectKey: key }, { 'models.claude.utility.overview': { model: 'claude-haiku-4-5' } });
  await generateOverview(key, id, { force: true, runClaudeImpl: spy(seen) });
  assert.equal(seen[1].model, 'claude-haiku-4-5');
});


test('PR description: Codex takes its slot; Claude takes a project override in place of the Settings pick', async () => {
  const cx = await seedPipeline(join(whome, 'p-pr-cx'), { engine: 2, runEngine: 'codex', status: 'done', title: 't' });
  writeUser({ utilityModels: { codex: { prDescription: { model: 'gpt-5.5' } } }, prDescriptionModel: 'claude-sonnet-5' });
  const seen = [];
  await generatePrDescription(cx.key, cx.id, { runClaudeImpl: spy(seen, '## Summary\nx') });
  assert.equal(seen[0].model, 'gpt-5.5');
  assert.equal(seen[0].engine, 'codex');
  const cl = await seedPipeline(join(whome, 'p-pr-cl'), { engine: 2, status: 'done', title: 't' });
  await generatePrDescription(cl.key, cl.id, { runClaudeImpl: spy(seen, '## Summary\nx') });
  assert.equal(seen[1].model, 'claude-sonnet-5', 'your Settings pick, as today');
  writeProjectSettings({ projectKey: cl.key }, { 'models.claude.utility.prDescription': { model: 'claude-opus-5-5' } });
  await generatePrDescription(cl.key, cl.id, { runClaudeImpl: spy(seen, '## Summary\nx') });
  assert.equal(seen[2].model, 'claude-opus-5-5');
});

test('overview and PR description of a Cursor run run on Claude, with Claude\'s slot', async () => {
  const ov = await seedPipeline(join(whome, 'p-ov-cu'), { engine: 2, runEngine: 'cursor', status: 'done' });
  mkdirSync(ov.dir, { recursive: true });
  writeUser({ prDescriptionModel: 'claude-sonnet-5' });
  const seen = [];
  await generateOverview(ov.key, ov.id, { force: true, runClaudeImpl: spy(seen) });
  assert.equal('engine' in seen[0], false, 'no engine: Claude');
  assert.equal('sandbox' in seen[0], false);
  const pr = await seedPipeline(join(whome, 'p-pr-cu'), { engine: 2, runEngine: 'cursor', status: 'done', title: 't' });
  await generatePrDescription(pr.key, pr.id, { runClaudeImpl: spy(seen, '## Summary\nx') });
  assert.equal('engine' in seen[1], false, 'no engine: Claude');
  assert.equal(seen[1].model, 'claude-sonnet-5', 'Claude\'s Settings pick');
});

test('classifier: off Claude the slot names a catalog model of the run engine, else no -m', async () => {
  const models = await listModels('');
  assert.equal(resolveAutoModel(models, { engine: 'codex', pick: { model: 'gpt-5.5' } }), 'gpt-5.5');
  assert.equal(resolveAutoModel(models, { engine: 'codex', pick: { model: '' } }), '');
  assert.equal(resolveAutoModel(models, { engine: 'codex', pick: { model: 'claude-sonnet-5' } }), '', 'never a Claude id on Codex');
  const { resolveJobModel } = await import('../src/core/model-roles.mjs');
  assert.equal(resolveAutoModel(models, { engine: 'codex', pick: resolveJobModel('classifier', { engine: 'codex' }) }), 'gpt-6-luna', 'the Claude Settings pick is not Codex\'s: an empty Codex quick role takes Worca\'s default (#1450)');
});

test('title: Codex takes its slot; a Claude project override replaces the Settings pick; Claude without one is unchanged', async () => {
  const cwd = tmpDir('worca-util-title-');
  mockSpawnLog.length = 0;
  await generateTitle('Fix the login bug', { cwd, mock: true, engine: 'codex', model: 'gpt-5.5', effort: 'low' });
  assert.deepEqual(mockSpawnLog.at(-1), { engine: 'codex', sandbox: 'read-only', model: 'gpt-5.5' });
  await generateTitle('Fix the login bug', { cwd, mock: true, pick: { model: 'claude-sonnet-5', effort: 'low', source: 'slot', stale: null, refusal: null } });
  assert.equal(mockSpawnLog.at(-1).model, 'claude-sonnet-5');
  await generateTitle('Fix the login bug', { cwd, mock: true });
  assert.equal(mockSpawnLog.at(-1).model, 'claude-haiku-5-5', 'no setting, no run model: Worca\'s Quick default');
  rmSync(cwd, { recursive: true, force: true });

  const projectDir = tmpDir('worca-util-run-');
  writeUser({ utilityModels: { codex: { title: { model: 'gpt-5.5', effort: 'low' }, memoryDefrag: { model: 'gpt-5.5', effort: 'medium' }, workspaceScan: { model: 'gpt-5.6-luna' } } } });
  const codexRun = createOrchestrator({ projectDir, claude: { mock: true, engine: 'codex' } });
  assert.equal((await codexRun._titleGenOpts()).model, 'gpt-5.5');
  assert.equal((await codexRun._titleGenOpts()).effort, 'low');
  const claudeRun = createOrchestrator({ projectDir, claude: { mock: true } });
  assert.equal((await claudeRun._titleGenOpts()).pick.source, 'worca-default', 'no override: Worca\'s Quick default');
  writeProjectSettings({ projectDir }, { 'models.claude.utility.title': { model: 'claude-haiku-4-5' } });
  assert.deepEqual([(await claudeRun._titleGenOpts()).pick.model, (await claudeRun._titleGenOpts()).pick.source], ['claude-haiku-4-5', 'slot']);
  // WORCA_TITLE_MODEL beats every setting on a Claude run's title (the operator escape hatch), never on Codex.
  process.env.WORCA_TITLE_MODEL = 'env-title-model';
  try {
    assert.deepEqual([(await claudeRun._titleGenOpts()).pick.model, (await claudeRun._titleGenOpts()).pick.source], ['env-title-model', 'explicit']);
    assert.equal((await codexRun._titleGenOpts()).model, 'gpt-5.5');
  } finally { delete process.env.WORCA_TITLE_MODEL; }
  rmSync(projectDir, { recursive: true, force: true });
});

test('memory defragment and workspace scan follow their own run\'s engine', async () => {
  const projectDir = tmpDir('worca-util-defrag-');
  writeUser({ utilityModels: { codex: { memoryDefrag: { model: 'gpt-5.5', effort: 'medium' }, workspaceScan: { model: 'gpt-5.6-luna' } } }, memory: { defrag: { model: 'claude-sonnet-5', effort: 'high' } } });
  const codexDefrag = createOrchestrator({ projectDir, workflowId: 'wf_memory_defrag', memoryScope: 'project', claude: { mock: true, engine: 'codex' } });
  assert.deepEqual((await codexDefrag._defragAgentPair()).pair, { model: 'gpt-5.5', effort: 'medium' });
  const claudeDefrag = createOrchestrator({ projectDir, workflowId: 'wf_memory_defrag', memoryScope: 'project', claude: { mock: true } });
  assert.deepEqual((await claudeDefrag._defragAgentPair()).pair, { model: 'claude-sonnet-5', effort: 'high' }, 'Settings › Memory, as today');
  const scan = createOrchestrator({ projectDir, claude: { mock: true, engine: 'codex' } });
  scan._isWorkspaceScan = () => true;
  scan.opts.scanModels = { scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium' };
  assert.deepEqual(scan._scanModelPins(), { agentPair: { model: 'gpt-5.6-luna', effort: null }, subagentPin: null });
  assert.deepEqual(utilityModelFor('codex', 'workspaceScan', scopeForRunKey('workspaces/wks-x-deadbeef')), { model: 'gpt-5.6-luna', effort: null, source: 'user' });
  rmSync(projectDir, { recursive: true, force: true });
});

test('requirementsInterview: the stored pair resolves through utilityModelFor on Claude only, user-only, unlisted', async () => {
  const { settingEntry, settingIds, assertProjectSettingsPatch } = await import('../src/core/settings-cascade.mjs');
  assert.deepEqual(utilityModelFor('claude', 'requirementsInterview'), { model: null, effort: null, source: 'default' });
  writeUser({ requirementsInterview: { model: 'claude-opus-5-5', effort: 'high' } });
  assert.deepEqual(utilityModelFor('claude', 'requirementsInterview'), { model: 'claude-opus-5-5', effort: 'high', source: 'user' });
  writeUser({ requirementsInterview: { effort: 'max' } });
  assert.deepEqual(utilityModelFor('claude', 'requirementsInterview'), { model: null, effort: 'max', source: 'user' });
  assert.deepEqual(utilityModelFor('codex', 'requirementsInterview'), { model: null, effort: null, source: 'default' });
  assert.equal(settingEntry('models.claude.requirementsInterview').userOnly, true);
  assert.throws(() => assertProjectSettingsPatch({ 'models.claude.requirementsInterview': { model: 'claude-opus-5-5' } }), /is set per user/);
  assert.ok(!settingIds({ roles: ['planner'] }).some((id) => /requirementsInterview/.test(id)));
});

test('requirementsInterview: assertRequirementsInterviewInput and the codex job refusal', async () => {
  const { assertRequirementsInterviewInput, assertUtilityModelsInput, UTILITY_JOBS } = await import('../src/core/settings.mjs');
  const { settingsErrorReply } = await import('../src/core/settings-errors.mjs');
  assert.deepEqual(assertRequirementsInterviewInput({ model: 'claude-opus-5-5' }), { model: 'claude-opus-5-5' });
  assert.deepEqual(assertRequirementsInterviewInput({ effort: 'high' }), { effort: 'high' });
  assert.deepEqual(assertRequirementsInterviewInput({ model: 'claude-opus-5-5', effort: 'xhigh' }), { model: 'claude-opus-5-5', effort: 'xhigh' });
  assert.equal(assertRequirementsInterviewInput(null), null);
  assert.throws(() => assertRequirementsInterviewInput({ effort: 'low' }), /effort must be one of/);
  assert.throws(() => assertRequirementsInterviewInput({ model: 'x', foo: 1 }), /unknown field "foo"/);
  assert.ok(!UTILITY_JOBS.includes('requirementsInterview'));
  let err;
  try { assertUtilityModelsInput({ codex: { requirementsInterview: { model: 'gpt-5.5' } } }); } catch (e) { err = e; }
  assert.match(err.message, /unknown job "requirementsInterview"/);
  const reply = settingsErrorReply(err, 'utilityModels');
  assert.equal(reply.error, 'The requirements interview runs on Claude: set it under Models › Jobs › Claude Code.');
  assert.equal(reply.field, 'utilityModels');
});

test('secondOpinion: Claude reads secondOpinionModel, Codex its utilityModels job; user-only; no model role', async () => {
  const { settingEntry, assertProjectSettingsPatch } = await import('../src/core/settings-cascade.mjs');
  const { roleOf, roleOfSettingId, roleOfJob } = await import('../src/shared/model-roles.mjs');
  const projectDir = tmpDir('worca-util-2nd-');
  assert.deepEqual(utilityModelFor('claude', 'secondOpinion'), { model: null, effort: null, source: 'default' });
  writeUser({ secondOpinionModel: { model: 'claude-haiku-4-5', effort: 'high' }, utilityModels: { codex: { secondOpinion: { model: 'gpt-5.5', effort: 'low' } } } });
  assert.deepEqual(utilityModelFor('claude', 'secondOpinion'), { model: 'claude-haiku-4-5', effort: 'high', source: 'user' });
  assert.deepEqual(utilityModelFor('codex', 'secondOpinion'), { model: 'gpt-5.5', effort: 'low', source: 'user' });
  mkdirSync(join(projectDir, '.worca-cc'), { recursive: true });
  writeFileSync(join(projectDir, '.worca-cc', 'settings.json'), JSON.stringify({ utilityModels: { codex: { secondOpinion: { model: 'gpt-5.6-luna' } } } }));
  assert.deepEqual(utilityModelFor('codex', 'secondOpinion', { projectDir }), { model: 'gpt-5.5', effort: 'low', source: 'user' }, 'a project layer is ignored');
  assert.equal(settingEntry('models.claude.secondOpinion').userOnly, true);
  assert.equal(settingEntry('models.codex.secondOpinion').userOnly, true);
  assert.throws(() => assertProjectSettingsPatch({ 'models.codex.secondOpinion': { model: 'gpt-5.5' } }), /is set per user/);
  assert.equal(roleOf('secondOpinionModel'), null);
  assert.equal(roleOf('utilityModels.secondOpinion'), null);
  assert.equal(roleOfSettingId('models.claude.secondOpinion'), null);
  assert.equal(roleOfSettingId('models.codex.secondOpinion'), null);
  assert.equal(roleOfJob('codex', 'secondOpinion'), null);
  rmSync(projectDir, { recursive: true, force: true });
});

test('jobSlotPair: the Ask slot of an Ask engine; a non-Ask engine is an empty pair, no throw', () => {
  writeUser({ askModels: { codex: { model: 'gpt-5.5', effort: 'high' } } });
  assert.deepEqual(pickOf(jobSlotPair('codex', 'ask')), { model: 'gpt-5.5', effort: 'high' });
  assert.equal(jobSlotPair('codex', 'ask').source, 'user');
  assert.deepEqual(jobSlotPair('cursor', 'ask'), { model: null, effort: null, source: 'default' });
  assert.deepEqual(pickOf(jobSlotPair('claude', 'ask')), { model: null, effort: null });
});

test('jobSlotPair(\'claude\',\'title\') equals utilityModelFor', () => {
  writeUser({ titleModel: 'claude-haiku-4-5' });
  assert.deepEqual(jobSlotPair('claude', 'title'), utilityModelFor('claude', 'title'));
  assert.equal(jobSlotPair('claude', 'title').model, 'claude-haiku-4-5');
  assert.deepEqual(jobSlotPair('codex', 'memoryDefrag'), utilityModelFor('codex', 'memoryDefrag'));
});

test('jobSlotPair(\'claude\', k) returns the stored pair for naming, agentGen and commandSummary', () => {
  const keys = { naming: 'namingModel', agentGen: 'agentGenModel', commandSummary: 'commandSummaryModel' };
  for (const [job, key] of Object.entries(keys)) {
    writeUser({ [key]: { model: 'claude-sonnet-5-5', effort: 'high' } });
    assert.deepEqual(jobSlotPair('claude', job), { model: 'claude-sonnet-5-5', effort: 'high', source: 'user' }, job);
    assert.deepEqual(jobSlotPair('codex', job), { model: null, effort: null, source: 'default' }, `${job} is Claude only`);
    writeUser({});
    assert.deepEqual(jobSlotPair('claude', job), { model: null, effort: null, source: 'default' }, `${job} unset`);
  }
});
