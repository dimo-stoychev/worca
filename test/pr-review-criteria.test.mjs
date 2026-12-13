import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CRITERIA_FILES, DEFAULTS_DIR, validateCriteria } from '../plugins/pr-review/gate/criteria.mjs';
import { validateScoreConfig } from '../plugins/pr-review/assemble/score.mjs';
import { validateTemplate } from '../plugins/pr-review/assemble/template.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'pr-review');
const read = (name) => JSON.parse(readFileSync(join(DEFAULTS_DIR, name), 'utf8'));

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

test('defaults: every criteria file validates', () => {
  assert.deepEqual(CRITERIA_FILES, ['gate.json', 'areas.json', 'tripwires.json']);
  for (const name of CRITERIA_FILES) {
    const r = validateCriteria(name, read(name));
    assert.equal(r.ok, true, `${name}: ${r.errors}`);
  }
});

test('defaults: score.json and comment.md validate', () => {
  const s = validateScoreConfig(read('score.json'));
  assert.equal(s.ok, true, String(s.errors));
  const t = validateTemplate(readFileSync(join(DEFAULTS_DIR, 'comment.md'), 'utf8'));
  assert.equal(t.ok, true, String(t.errors));
  for (const name of ['score.json', 'comment.md']) {
    assert.doesNotMatch(readFileSync(join(DEFAULTS_DIR, name), 'utf8'), /WORCA_|worca|src\/core|ui\/server|ui\/routes|broker|egress|guardrail|wbt_/i, name);
  }
});

test("defaults: no person's name, handle or home path", () => {
  const forbidden = [
    /@[A-Za-z0-9-]{2,}/,
    /github\.com\/(?!\[|\(|owner\b)[A-Za-z0-9-]+\//,
    /\/Users\/|\/home\/|C:\\\\Users/,
    /\bcontributors?\b/i,
    /\bapprov/i,
  ];
  for (const file of walk(ROOT)) {
    // No tripwire pattern carries a literal @sha256 or @v pin today; none is allowed by name here.
    const text = readFileSync(file, 'utf8');
    for (const rx of forbidden) assert.doesNotMatch(text, rx, `${file} matches ${rx}`);
  }
});

test('defaults: no product-specific hunting targets', () => {
  for (const name of CRITERIA_FILES) {
    const text = readFileSync(join(DEFAULTS_DIR, name), 'utf8');
    assert.doesNotMatch(text, /WORCA_|worca|src\/core|ui\/server|ui\/routes|broker|egress|guardrail|wbt_/i, name);
  }
});

test('defaults: the left-out tripwire ids are absent', () => {
  const left = [
    'egress-fetch', 'egress-raw-socket', 'egress-undici', 'egress-proxy-env', 'egress-cli', 'egress-host-list',
    'new-host', 'credential-var', 'pr-body-unredacted', 'perm-bypass', 'guardrail-edit', 'git-raw-spawn',
    'engine-child-process', 'guard-removed', 'host-guard-edit', 'route-added', 'inline-script',
    'new-runtime-dep-import', 'test-real-claude', 'test-golden-update',
  ];
  const ids = read('tripwires.json').tripwires.map((t) => t.id);
  for (const id of left) assert.ok(!ids.includes(id), id);
  assert.ok(!ids.some((id) => id.startsWith('ui-')));
});

const FAKE_TOKEN = `ghp_${'x'.repeat(36)}`;
const EXAMPLES = {
  'tls-weaken': 'const o = { rejectUnauthorized: false };',
  'secret-literal': `const k = "${'AKIA'}QZ7R3PLMN5TUVW42";`,
  'env-spread': 'const env = { ...process.env, A: 1 };',
  eval: 'const v = eval(x);',
  'shell-string': 'exec(`rm -rf ${dir}`);',
  cors: "res.setHeader('Access-Control-Allow-Origin', '*');",
  'path-from-request': 'const p = path.join(root, req.query.file);',
  'unpinned-action': '      - uses: actions/checkout@v4',
  'workflow-power': 'permissions: write-all',
  'docker-posture': 'USER root',
  'test-only-skip': "it.only('works', () => {});",
};

test('defaults: each strong tripwire fires on its example and not on a fake value', () => {
  const strong = read('tripwires.json').tripwires.filter((t) => t.severity === 'strong');
  assert.deepEqual(strong.map((t) => t.id).sort(), Object.keys(EXAMPLES).sort());
  const hits = (t, line) =>
    new RegExp(t.pattern, t.flags || '').test(line) && !(t.ignore && new RegExp(t.ignore, t.flags || '').test(line));
  for (const t of strong) assert.ok(hits(t, EXAMPLES[t.id]), `${t.id} should hit its example`);
  const secret = strong.find((t) => t.id === 'secret-literal');
  assert.equal(hits(secret, `token = "${FAKE_TOKEN}"`), false);
  assert.equal(secret.inComments, true);
});
