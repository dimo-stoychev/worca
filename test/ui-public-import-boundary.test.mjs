// ui/public is served to the browser as-is: it may import only ui/public and src/shared, never src/core.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'ui', 'public');
const shared = join(root, 'src', 'shared');

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.m?js$/.test(n) ? [p] : [];
  });
}

test('ui/public imports only ui/public and src/shared', () => {
  const bad = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
  for (const f of walk(pub)) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(re)) {
      const target = resolve(dirname(f), m[1]);
      const inPub = target === pub || target.startsWith(pub + sep);
      const inShared = target === shared || target.startsWith(shared + sep);
      if (!inPub && !inShared) bad.push(`${relative(root, f)} -> ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});
