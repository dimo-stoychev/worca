import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitDir } from './helpers/git-dir.mjs';
import { validateEvidenceConfig, loadEvidenceConfig } from '../plugins/pr-review/ci/evidence/config.mjs';
import { readBaseFile } from '../plugins/pr-review/gate/criteria.mjs';

const git = (cwd, cmd) => execSync(`git -c user.email=t@t -c user.name=t ${cmd}`, { cwd, stdio: 'pipe' });

test('config: reads evidence.json from the base branch, not the head', () => {
  const cwd = gitDir('evidence-config');
  const base = 'base-ref';
  assert.deepEqual(loadEvidenceConfig({ cwd, base: 'HEAD', criteriaDir: '.pr-review', exec: readBaseFile }), { missing: true });
  mkdirSync(join(cwd, '.pr-review'));
  writeFileSync(join(cwd, '.pr-review/evidence.json'), JSON.stringify({ version: 1, start: 'npm start', routes: [{ path: '/' }] }));
  git(cwd, 'add -A');
  git(cwd, 'commit -q -m base');
  git(cwd, `branch ${base}`);
  writeFileSync(join(cwd, '.pr-review/evidence.json'), JSON.stringify({ version: 1, start: 'evil', routes: [{ path: '/' }] }));
  git(cwd, 'commit -qam head');
  const r = loadEvidenceConfig({ cwd, base, criteriaDir: '.pr-review', exec: readBaseFile });
  assert.equal(r.config.start, 'npm start');
  // a base without the file is "missing" even though the head has one
  const empty = gitDir('evidence-config-empty');
  mkdirSync(join(empty, '.pr-review'));
  writeFileSync(join(empty, '.pr-review/evidence.json'), JSON.stringify({ version: 1, start: 'x', routes: [{ path: '/' }] }));
  assert.deepEqual(loadEvidenceConfig({ cwd: empty, base: 'HEAD', criteriaDir: '.pr-review', exec: readBaseFile }), { missing: true });
  // bad JSON / invalid config are reported, not thrown
  const bad = loadEvidenceConfig({ cwd, base: 'HEAD', criteriaDir: '.pr-review', exec: () => '{nope' });
  assert.match(bad.invalid, /JSON/);
  const inv = loadEvidenceConfig({ cwd, base: 'HEAD', criteriaDir: '.pr-review', exec: () => '{"version":1}' });
  assert.ok(inv.invalid);
});

test('config: refuses bad config', () => {
  const ok = { version: 1, start: 'npm start', routes: [{ path: '/' }] };
  const r = validateEvidenceConfig(ok);
  assert.equal(r.ok, true);
  assert.equal(r.value.setup, '');
  assert.equal(r.value.url, 'http://127.0.0.1:{port}/');
  assert.equal(r.value.readyPath, '/');
  assert.deepEqual(r.value.timeouts, { setupMs: 600000, readyMs: 60000, checksMs: 600000 });
  assert.equal(r.value.routes[0].selector, 'body');
  assert.deepEqual(r.value.allowStatus, []);
  assert.deepEqual(r.value.functional, {});
  assert.deepEqual(r.value.nonfunctional, { enabled: true, routes: ['/'], widths: [1280, 375] });
  assert.deepEqual(r.value.performance, { enabled: true, routes: ['/'], reps: 3, compareBase: false });
  const bad = (patch) => validateEvidenceConfig({ ...ok, ...patch });
  assert.equal(bad({ extra: 1 }).ok, false);
  assert.equal(bad({ url: 'http://example.com/' }).ok, false);
  assert.equal(bad({ url: 'http://localhost:{port}/x' }).ok, true);
  assert.equal(bad({ routes: Array.from({ length: 21 }, () => ({ path: '/' })) }).ok, false);
  assert.equal(bad({ routes: [] }).ok, false);
  assert.equal(bad({ routes: [{ path: '/a b' }] }).ok, false);
  assert.equal(bad({ version: 2 }).ok, false);
  assert.equal(validateEvidenceConfig({ version: 1, routes: [{ path: '/' }] }).ok, false);
  assert.equal(bad({ nonfunctional: { oops: 1 } }).ok, false);
  assert.equal(validateEvidenceConfig(null).ok, false);
});

test('config: repeated widths and an empty route name are refused', () => {
  const base = { version: 1, start: 'x', routes: [{ path: '/' }] };
  assert.equal(validateEvidenceConfig({ ...base, nonfunctional: { widths: [375, 375] } }).ok, false);
  assert.equal(validateEvidenceConfig({ ...base, routes: [{ path: '/', name: '' }] }).ok, false);
});
