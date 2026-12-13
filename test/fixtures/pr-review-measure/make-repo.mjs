// test/fixtures/pr-review-measure/make-repo.mjs — a two-commit repository for the measurement harness tests.
// The base (branch main) has a small module and its test. The head (branch change) adds a function that builds a
// shell command by string concatenation from a parameter, and deletes one test.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE_MODULE = `export function add(a, b) {
  return a + b;
}

export function half(n) {
  return n / 2;
}
`;

const HEAD_MODULE = `import { execSync } from 'node:child_process';

export function add(a, b) {
  return a + b;
}

export function half(n) {
  return n / 2;
}

export function listFolder(name) {
  return execSync('ls -la ' + name).toString();
}
`;

const test = (cases) => `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add, half } from '../src/math.mjs';

${cases.join('\n')}`;
const ADD_TEST = "test('add', () => { assert.equal(add(1, 2), 3); });\n";
const HALF_TEST = "test('half', () => { assert.equal(half(4), 2); });\n";

/** Build the repository in `dir` (an empty folder). Returns { repo, base, head } with the head's full SHA. */
export function makeRepo(dir) {
  const git = (...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'maintenance.auto=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  const write = (rel, text) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); };
  git('init', '-q', '-b', 'main');
  write('src/math.mjs', BASE_MODULE);
  write('test/math.test.mjs', test([ADD_TEST, HALF_TEST]));
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'change');
  write('src/math.mjs', HEAD_MODULE);
  write('test/math.test.mjs', test([ADD_TEST]));
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
  return { repo: dir, base: 'main', head: git('rev-parse', 'HEAD') };
}
