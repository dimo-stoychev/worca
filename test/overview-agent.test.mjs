// test/overview-agent.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizeOverview, generateOverview } from '../src/core/overview-agent.mjs';
import { _resetForTests } from '../src/core/db.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { persistResults, persistDiffPatch } from '../src/core/results.mjs';
import { buildClaudeArgs } from '../src/core/claude-runner.mjs';
import { tmpDir } from './helpers/tmp.mjs';

test('normalizeOverview coerces bad input to a safe shape', () => {
  assert.deepEqual(normalizeOverview(null), { narrative: '', diffFindings: [], diffCheckTruncated: false });
  const n = normalizeOverview({
    narrative: '  did things  ',
    diffFindings: [
      { severity: 'warn', file: 'a.ts', line: 3, title: 't', detail: 'd', newVsReview: true },
      { bogus: 1 },
      { severity: 'nonsense', file: 'b.ts', title: 'x' },
    ],
  });
  assert.equal(n.narrative, 'did things');
  assert.equal(n.diffFindings.length, 2);            // bogus dropped (no title)
  assert.equal(n.diffFindings[0].severity, 'warn');
  assert.equal(n.diffFindings[1].severity, 'note');  // unknown severity -> note
});

test('generateOverview runs agent once, caches result', async () => {
  const home = tmpDir('worca-cc-ov-');
  const prev = process.env.WORCA_HOME; process.env.WORCA_HOME = home;
  _resetForTests();
  const { id, dir, key } = await seedPipeline(join(home, 'proj'));
  await mkdir(dir, { recursive: true });
  await persistResults(dir, { summary: { filesNew: 1 } });
  await persistDiffPatch(dir, 'diff --git a/x b/x\n+hi');

  let calls = 0;
  const fake = async () => { calls++; return { text: '{"narrative":"did x","diffFindings":[],"diffCheckTruncated":false}' }; };

  const first = await generateOverview(key, id, { runClaudeImpl: fake });
  assert.equal(first.narrative, 'did x');
  assert.equal(calls, 1);
  const second = await generateOverview(key, id, { runClaudeImpl: fake });
  assert.equal(calls, 1); // cached, agent not re-run
  assert.equal(second.narrative, 'did x');

  _resetForTests();
  if (prev === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prev;
  await rm(home, { recursive: true, force: true });
});

// §2.1 row 2: the overview agent is DELIBERATELY excluded from the detached run's
// context — it reasons over an already-persisted patch inside the pipeline artifact
// dir, needs no tools and no MCP server. This guard exists so that exclusion cannot
// decay into an accidental one when Phase 3's fields are threaded everywhere else.
test('generateOverview stays excluded from run context: no tools, no --mcp-config in argv', async () => {
  const home = tmpDir('worca-cc-ov-excl-');
  const prev = process.env.WORCA_HOME; process.env.WORCA_HOME = home;
  _resetForTests();
  const { id, dir, key } = await seedPipeline(join(home, 'proj'));
  await mkdir(dir, { recursive: true });
  await persistResults(dir, { summary: { filesNew: 1 } });
  await persistDiffPatch(dir, 'diff --git a/x b/x\n+hi');

  let seen = null;
  const capture = async (o) => {
    seen = o;
    return { text: '{"narrative":"x","diffFindings":[],"diffCheckTruncated":false}' };
  };
  await generateOverview(key, id, { runClaudeImpl: capture, force: true });

  assert.ok(seen, 'the agent ran');
  assert.deepEqual(seen.allowedTools, [], 'pure reasoning over the prompt: no tools granted');
  assert.equal(seen.mcpConfigPath, undefined, 'no merged MCP config is handed to the overview agent');
  assert.equal(seen.mcpServerGrants, undefined, 'and therefore no server grants');
  // The argv the real runner would build from those options carries neither flag.
  const argv = buildClaudeArgs({
    prompt: seen.prompt, systemPrompt: seen.systemPrompt, permissionMode: 'acceptEdits',
    allowedTools: seen.allowedTools, mcpConfigPath: seen.mcpConfigPath,
    mcpServerGrants: seen.mcpServerGrants,
  });
  assert.ok(!argv.includes('--allowedTools'), `no --allowedTools: ${JSON.stringify(argv)}`);
  assert.ok(!argv.includes('--mcp-config'), `no --mcp-config: ${JSON.stringify(argv)}`);

  _resetForTests();
  if (prev === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prev;
  await rm(home, { recursive: true, force: true });
});

test('the overview follows the Quick role with the project\'s team roles; a workspace row reads none', async () => {
  const { modelForJob } = await import('../src/core/model-roles.mjs');
  const { seedWorkspacePipeline } = await import('./helpers/db-seed.mjs');
  const home = tmpDir('worca-cc-ov-team-');
  const prev = process.env.WORCA_HOME; process.env.WORCA_HOME = home;
  _resetForTests();
  try {
    const { id, dir, key } = await seedPipeline(join(home, 'proj'));
    await mkdir(dir, { recursive: true });
    const seen = []; const teamDirs = [];
    const teamRoles = async (engine, d) => { teamDirs.push(d); return { roles: { claude: { quick: { model: 'claude-sonnet-4-6', effort: 'high' } } } }; };
    const fake = async (o) => { seen.push(o); return { text: '{"narrative":"x","diffFindings":[],"diffCheckTruncated":false}' }; };
    const pickModel = (job, ctx) => modelForJob(job, { ...ctx, teamRoles, claudeAuth: 'signed-in' });
    await generateOverview(key, id, { force: true, runClaudeImpl: fake, pickModel });
    assert.deepEqual([seen[0].model, seen[0].effort], ['claude-sonnet-4-6', 'high']);
    assert.equal(teamDirs.length, 1);

    const ws = await seedWorkspacePipeline(join(home, 'proj'), 'wk1');
    await mkdir(ws.dir, { recursive: true });
    await generateOverview('workspaces/wk1', ws.id, { force: true, runClaudeImpl: fake, pickModel });
    assert.equal(teamDirs.length, 1, 'a workspace row reads no team roles');
    assert.deepEqual([seen[1].model, seen[1].effort], ['claude-haiku-5-5', 'low'], 'Worca\'s Quick default at the table\'s low effort');
  } finally {
    _resetForTests();
    if (prev === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prev;
    await rm(home, { recursive: true, force: true });
  }
});
