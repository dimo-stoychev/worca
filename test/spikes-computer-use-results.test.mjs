import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GATES, GATE_IDS, SAFE_DEFAULTS } from '../tools/spikes/computer-use/verdict.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('RESULTS.md Decisions block has every safe-default key with the right type', () => {
  const doc = read('tools/spikes/computer-use/RESULTS.md');
  const after = doc.slice(doc.indexOf('## Decisions'));
  const m = /```json\n([\s\S]*?)\n```/.exec(after);
  assert.ok(m, 'fenced JSON block under ## Decisions');
  const d = JSON.parse(m[1]);
  for (const [k, v] of Object.entries(SAFE_DEFAULTS)) {
    assert.ok(k in d, `missing ${k}`);
    assert.equal(typeof d[k], typeof v, k);
    assert.equal(Array.isArray(d[k]), Array.isArray(v), k);
  }
  assert.equal(d.runtime, 'own');
  assert.notEqual(d.language, 'swift');
  assert.ok(['rust', 'swift'].includes(d.macPlatformLanguage));
});

test('decision table has a row for every gate id, and unmeasured G4-G6 count as fail', () => {
  const doc = read('plans/computer-use-spike.md');
  for (const id of GATE_IDS) assert.match(doc, new RegExp(`^\\| ${id} \\|`, 'm'), id);
  assert.ok(GATES.length > 0);
  for (const id of ['G4-latency', 'G5-accuracy', 'G6-safety']) {
    const rows = doc.split('\n').filter((l) => l.startsWith(`| ${id} |`));
    assert.equal(rows.length, 3, id);
    for (const r of rows) assert.match(r, /unmeasured — counts as fail|\d/, r);
  }
});
