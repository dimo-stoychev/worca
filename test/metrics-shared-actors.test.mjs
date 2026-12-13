// test/metrics-shared-actors.test.mjs — naming a signed-in person by a one-way key (src/core/metrics/shared-actors.mjs):
// the labels, the migration rule and its git run (one commit, idempotent, concurrent-safe, refusals change nothing), the docs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { useGitSandbox, makeOrigin, cloneAs, branchFiles, git } from './helpers/metrics-git.mjs';
import { addProject } from '../src/core/projects.mjs';
import { getDb } from '../src/core/db.mjs';
import { enableTeamMetrics, writeOutbox, flushSlug } from '../src/core/metrics/sync.mjs';
import { sharedPersonKey } from '../src/core/metrics/record.mjs';
import {
  isGateName, sharedActorNames, labelSharedActors, migrationNames, migrateRecordActor, migrateSharedActors,
} from '../src/core/metrics/shared-actors.mjs';
import { makeRecord } from './fixtures/team-metrics/records.mjs';

useGitSandbox(before, after);
useTempHome(after);
const skip = process.platform === 'win32';
const seedRow = (id, by, source) => getDb().prepare('INSERT INTO pipelines (id, project_key, target, status, started_by, started_by_source) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'k', 'project', 'done', by, source);
const keyOf = (n) => `${sharedPersonKey(n)}@shared`;

test('isGateName: true only for a name a gate (access / header) started a run under; a broken DB reads false', () => {
  seedRow('g1', 'Gate Gina', 'header'); seedRow('g2', 'Op Olga', 'operator'); seedRow('g3', 'Old Otto@x.com', null);
  assert.equal(isGateName('Gate Gina'), true);
  assert.equal(isGateName('Op Olga'), false);
  assert.equal(isGateName('Old Otto@x.com'), false);
  assert.equal(isGateName('Gate Gina', { db: { prepare() { throw new Error('closed'); } } }), false);
});

test('sharedActorNames: the spelling with the most runs wins, a tie goes alphabetically, the viewer only fills a gap; labelSharedActors never mutates', () => {
  seedRow('n1', 'Ada@X.com', 'header'); seedRow('n2', 'ada@x.com', 'header'); seedRow('n3', 'ada@x.com', 'header');
  seedRow('n4', 'Tie@x.com', 'header'); seedRow('n5', 'tie@x.com', 'header');
  const names = sharedActorNames({ extra: ['ADA@x.com', 'Viewer V'] });
  assert.equal(names.get(keyOf('ada@x.com')), 'ada@x.com', 'most runs');
  assert.equal(names.get(keyOf('tie@x.com')), 'Tie@x.com', 'tie: alphabetically first');
  assert.equal(names.get(keyOf('Viewer V')), 'Viewer V', 'the viewer fills a gap');
  const recs = [{ actor: keyOf('ada@x.com'), id: 'a' }, { actor: 'ffffffffffffffff@shared', id: 'b' }, { actor: 'git user', id: 'c' }];
  const out = labelSharedActors(recs, names);
  assert.equal(out[0].actorName, 'ada@x.com');
  assert.equal(recs[0].actorName, undefined, 'input untouched');
  assert.equal(out[1], recs[1], 'an unknown key stays the same object');
  assert.equal(out[2], recs[2]);
});

test('migrationNames (D9): --name, gate names, address-shaped legacy names; never the operator, system starters or "local"', () => {
  for (const [i, [by, src]] of [['Gate Gina', 'access'], ['legacy@x.com', null], ['local', null], ['ada via Slack', null], ['github:bob@x.com', null], ['azure:c@x.com', null],
    ['pr-watch', null], ['op@x.com', null], ['Plain Name', null], ['m@local', null], ['Op Olga', 'operator']].entries()) seedRow(`mn${i}`, by, src);
  const set = migrationNames({ names: [' Extra Name '], env: { WORCA_IDENTITY_NAME: 'OP@x.com' } });
  for (const n of ['gate gina', 'legacy@x.com', 'extra name']) assert.ok(set.has(n), n);
  for (const n of ['local', 'ada via slack', 'github:bob@x.com', 'azure:c@x.com', 'pr-watch', 'op@x.com', 'plain name', 'm@local', 'op olga']) assert.ok(!set.has(n), n);
});

test('migrateRecordActor: pure; only a known, key-less, non-shared actor changes; actorKey goes right after actor', () => {
  const known = new Set(['ada@x.com']);
  const rec = { v: 1, id: 'r', actor: ' Ada@X.com ', tags: ['a'] };
  const out = migrateRecordActor(rec, known);
  assert.deepEqual(Object.keys(out), ['v', 'id', 'actor', 'actorKey', 'tags']);
  assert.equal(out.actor, keyOf('ada@x.com'));
  assert.equal(out.actorKey, sharedPersonKey('ada@x.com'));
  assert.equal(rec.actor, ' Ada@X.com ', 'input untouched');
  for (const r of [{ actor: 'bob@x.com' }, { actor: 'ada@x.com', actorKey: 'aaaaaaaaaaaaaaaa' }, { actor: keyOf('ada@x.com') }, { actor: '  ' }, { actor: null }, {}]) assert.equal(migrateRecordActor(r, known), null);
});

// ---- the git run ----
let root, bare, dir, slug;
const SIGNED = 'ada@example.com';
const gitName = 'plain git user';
const tip = () => git(bare, 'rev-parse', 'worca-metrics');
const commits = () => Number(git(bare, 'rev-list', '--count', 'worca-metrics'));
const recordFiles = () => branchFiles(bare).filter((f) => f.endsWith('.jsonl'));
const show = (f) => JSON.parse(git(bare, 'show', `worca-metrics:${f}`));
async function reseed(records) {
  for (const r of records) await writeOutbox(slug, r);
  const f = await flushSlug(slug);
  assert.equal(f.ok, true, JSON.stringify(f));
}
const writeFileSyncJson = (f, rec) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(rec) + '\n'); };
const at = (n) => `2026-09-${String(10 + n).padStart(2, '0')}T10:00:00Z`;

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'worca-shared-actors-'));
  bare = makeOrigin(root, 'billing-api');
  dir = cloneAs(root, 'machineA', bare, 'billing-api');
  slug = 'billing-api';
  await addProject({ name: 'billing-api', path: dir });
  await enableTeamMetrics(dir, { mode: 'here', attribution: 'git-user' });
});
after(() => { if (root) rmSync(root, { recursive: true, force: true }); });

test('refusals change nothing: no names, not enabled, and a pending outbox the flush cannot push', { skip }, async () => {
  const before = { tip: tip(), files: branchFiles(bare) };
  const noNames = await migrateSharedActors(dir, { env: {}, db: { prepare: () => ({ all: () => [] }) } });
  assert.deepEqual([noNames.ok, noNames.code], [false, 'no-names']);
  const other = mkdtempSync(join(root, 'plain-'));
  git(other, 'init', '-q');
  assert.equal((await migrateSharedActors(other, { names: [SIGNED] })).code, 'not-enabled');
  assert.equal(tip(), before.tip);
  assert.deepEqual(branchFiles(bare), before.files);
});

test('rewrites known sign-in actors in one commit, leaves other records byte-identical, never leaks actorName', { skip }, async () => {
  await reseed([
    makeRecord({ id: 'mig00001', startedAt: at(1), actor: SIGNED }),
    makeRecord({ id: 'mig00002', startedAt: at(2), actor: ' ADA@example.com' }),
    makeRecord({ id: 'mig00003', startedAt: at(3), actor: gitName }),
    makeRecord({ id: 'mig00004', startedAt: at(4), actor: null }),
  ]);
  const untouched = recordFiles().filter((f) => /mig0000[34]/.test(f)).map((f) => [f, git(bare, 'show', `worca-metrics:${f}`)]);
  const n0 = commits();
  const dry = await migrateSharedActors(dir, { names: [SIGNED], dryRun: true });
  assert.deepEqual([dry.ok, dry.dryRun, dry.changed, dry.pushed], [true, true, 2, false]);
  assert.equal(commits(), n0, 'a dry run commits nothing');
  const r = await migrateSharedActors(dir, { names: [SIGNED] });
  assert.deepEqual([r.ok, r.pushed, r.changed], [true, true, 2], JSON.stringify(r));
  assert.equal(commits(), n0 + 1, 'one commit');
  for (const f of recordFiles().filter((x) => /mig0000[12]/.test(x))) {
    const rec = show(f);
    assert.equal(rec.actor, keyOf(SIGNED)); assert.equal(rec.actorKey, sharedPersonKey(SIGNED));
    assert.equal(rec.actorName, undefined, 'a label never reaches the branch');
    assert.ok(!git(bare, 'show', `worca-metrics:${f}`).toLowerCase().includes('ada@example.com'));
  }
  for (const [f, text] of untouched) assert.equal(git(bare, 'show', `worca-metrics:${f}`), text, 'byte-identical');
  // Idempotent: a second run stages nothing.
  const t = tip();
  const again = await migrateSharedActors(dir, { names: [SIGNED] });
  assert.deepEqual([again.ok, again.pushed, again.changed], [true, false, 0]);
  assert.equal(tip(), t);
});

test('a teammate\'s concurrent push between fetch and push: re-applied on the new tip, both survive', { skip }, async () => {
  await reseed([makeRecord({ id: 'con00001', startedAt: at(5), actor: 'bob@example.com' })]);
  const mate = cloneAs(root, 'machineB', bare, 'billing-api');
  let attempts = 0;
  const r = await migrateSharedActors(dir, { names: ['bob@example.com', 'carol@example.com'], hooks: { beforePush: async ({ attempt }) => {
    attempts = attempt;
    if (attempt !== 1) return;
    git(mate, 'fetch', '-q', 'origin', 'worca-metrics');
    git(mate, 'checkout', '-q', '--detach', 'origin/worca-metrics');
    const d = join(mate, '.worca-metrics', 'runs', '2026', '09');
    const name = '20260916T100000Z-con00002.jsonl';
    writeFileSyncJson(join(d, name), makeRecord({ id: 'con00002', startedAt: '2026-09-16T10:00:00Z', actor: 'carol@example.com' }));
    git(mate, 'add', '-f', '-A'); git(mate, 'commit', '-qm', 'teammate');
    git(mate, 'push', '-q', 'origin', 'HEAD:refs/heads/worca-metrics');
  } } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(attempts, 2);
  for (const f of recordFiles().filter((x) => /con0000[12]/.test(x))) assert.match(show(f).actor, /^[0-9a-f]{16}@shared$/, f);
});

test('an outbox file that lands after the flush refuses flush-failed and commits nothing', { skip }, async () => {
  const t = tip();
  const files = branchFiles(bare);
  const r = await migrateSharedActors(dir, { names: [SIGNED], hooks: { afterFlush: () => writeOutbox(slug, makeRecord({ id: 'late0001', startedAt: at(9), actor: SIGNED })) } });
  assert.deepEqual([r.ok, r.code], [false, 'flush-failed']);
  assert.equal(tip(), t); assert.deepEqual(branchFiles(bare), files);
  await flushSlug(slug);
});

test('the flush runs outside the slug lock (a pending record is flushed, not a LOCK_TIMEOUT)', { skip }, async () => {
  await writeOutbox(slug, makeRecord({ id: 'pen00001', startedAt: at(8), actor: SIGNED }));
  const t0 = Date.now();
  const r = await migrateSharedActors(dir, { names: [SIGNED] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(Date.now() - t0 < 20_000);
  const f = recordFiles().find((x) => x.includes('pen00001'));
  assert.equal(show(f).actor, keyOf(SIGNED), 'the flushed old-format record was rewritten too');
});

test('the docs describe both ways of naming a person, and the CLI help matches the doc verb line', () => {
  const team = readFileSync(new URL('../docs/team-metrics.md', import.meta.url), 'utf8');
  const rec = readFileSync(new URL('../docs/team-metrics-record-v1.md', import.meta.url), 'utf8');
  assert.ok(team.includes('@shared') && rec.includes('@shared'));
  const privacy = team.slice(team.indexOf('## Privacy'), team.indexOf('## v1 limits'));
  assert.ok(/git user name/.test(privacy) && /HASH@shared/.test(privacy), 'both shapes');
  assert.ok(team.includes('worca metrics migrate-actors [--project <path>] [--name <value>]... [--dry-run]'));
  const cli = readFileSync(new URL('../src/cli/worca-cc.mjs', import.meta.url), 'utf8');
  assert.ok(cli.includes('worca metrics migrate-actors [--project <path>] [--name <value>]... [--dry-run]'));
});
