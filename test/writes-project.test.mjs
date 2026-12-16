// test/writes-project.test.mjs — 07-3 C18.6: does a run write the project? Asked of the run's own manifest, so a
// resumed run answers as it started; and the audit sentence for files changed anyway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writesProjectOf, notWrittenText, NOT_WRITTEN_PATHS_MAX } from '../src/shared/graph/writes-project.mjs';

const agent = (id, extra = {}) => ({ id, kind: 'agent', key: id, ...extra });
const flow = (id, kind) => ({ id, kind, key: null });
const manifest = (nodes) => ({ version: 2, graph: { nodes, wires: [] } });
const NOT = { writesProject: false };

test('writesProjectOf: false only when every agent cell says false and there is no script cell; true for no manifest, an empty graph, a cell without the key', () => {
  assert.equal(writesProjectOf(manifest([flow('t', 'task'), agent('a', NOT), agent('b', NOT), flow('e', 'end')])), false);
  assert.equal(writesProjectOf(manifest([flow('t', 'task'), agent('a', NOT), agent('b'), flow('e', 'end')])), true, 'one agent without the key writes');
  assert.equal(writesProjectOf(manifest([agent('a', NOT), agent('b', { writesProject: true })])), true);
  assert.equal(writesProjectOf(manifest([agent('a', NOT), { id: 's', kind: 'script', key: 'deckPdf' }])), true, 'a script may write anything');
  assert.equal(writesProjectOf(manifest([flow('t', 'task'), flow('e', 'end')])), true, 'no agent at all');
  assert.equal(writesProjectOf(manifest([])), true, 'an empty graph');
  for (const m of [null, undefined, {}, { graph: null }, { graph: { nodes: 'x' } }, manifest(null)]) assert.equal(writesProjectOf(m), true);
});

test('notWrittenText: one file, three files, and 25 files (\'and 5 more\')', () => {
  assert.equal(NOT_WRITTEN_PATHS_MAX, 20);
  assert.equal(notWrittenText(['src/x.js']),
    'This run\'s steps do not change the project. 1 changed file was left uncommitted: src/x.js');
  assert.equal(notWrittenText(['a.js', 'b/c.md', 'd.txt']),
    'This run\'s steps do not change the project. 3 changed files were left uncommitted: a.js, b/c.md, d.txt');
  const many = Array.from({ length: 25 }, (_, i) => `f${i + 1}.js`);
  assert.equal(notWrittenText(many),
    `This run's steps do not change the project. 25 changed files were left uncommitted: ${many.slice(0, 20).join(', ')} and 5 more`);
  const twenty = many.slice(0, 20);
  assert.equal(notWrittenText(twenty).endsWith('f20.js'), true, 'exactly 20 names no rest');
});
