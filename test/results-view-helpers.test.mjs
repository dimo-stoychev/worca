// test/results-view-helpers.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryChips, mergeFindings, statusChip, diffBadges, memoryChangesRows, memoryNoteRows, memoryChanged, memoryHeadText } from '../ui/public/results-view.mjs';
import { memoryRoute } from '../ui/public/memory-view.mjs';
import { checkRows } from './helpers/rows.mjs';

test('results-view helpers: chips/badges and memory-change rows', async () => {
  await checkRows([
    { name: 'summaryChips renders human counts', run: () => {
      const chips = summaryChips({ summary: { filesNew: 3, filesChanged: 7, filesDeleted: 1, linesAdded: 412, linesRemoved: 88, blockingIssues: 2 } });
      assert.deepEqual(chips, ['3 new', '7 changed', '1 deleted', '+412 / −88', '2 to check']);
    } },
    { name: 'summaryChips omits zero buckets', run: () => {
      const chips = summaryChips({ summary: { filesNew: 0, filesChanged: 2, filesDeleted: 0, linesAdded: 5, linesRemoved: 0, blockingIssues: 0 } });
      assert.deepEqual(chips, ['2 changed', '+5 / −0', 'Clean']);
    } },
    { name: 'statusChip is Clean with no blocking issues, else "N to check"', run: () => {
      assert.equal(statusChip({ summary: { blockingIssues: 0 } }), 'Clean');
      assert.equal(statusChip({ summary: { blockingIssues: 3 } }), '3 to check');
      assert.equal(statusChip(null), 'Clean'); // missing results -> Clean
    } },
    { name: 'diffBadges always returns changed + removed, even at zero', run: () => {
      assert.deepEqual(
        diffBadges({ summary: { filesChanged: 1, filesDeleted: 0 } }),
        [{ kind: 'changed', n: 1, text: '1 changed' }, { kind: 'removed', n: 0, text: '0 removed' }],
      );
      assert.deepEqual(
        diffBadges(null),
        [{ kind: 'changed', n: 0, text: '0 changed' }, { kind: 'removed', n: 0, text: '0 removed' }],
      );
    } },
    { name: 'memoryChangesRows: one row per change entry, chips per file, rejected and failed chips carry the reason as title', run: () => {
      const rows = memoryChangesRows({ changes: [
        { executionId: 'x:n_impl:1', nodeId: 'n_impl', agentKey: 'implementer',
          added: [{ scope: 'project', name: 'lesson' }], modified: [{ scope: 'global', name: 'testing' }], deleted: [],
          rejected: [{ scope: 'global', name: 'huge', reason: 'over the 32768-byte cap' }],
          failed: [{ scope: 'project', name: 'trap', reason: 'written into the read-only rules copy — Claude requested permissions to edit /x which is a sensitive file.' }] },
        { executionId: null, nodeId: 'resume', agentKey: null, added: [], modified: [], deleted: [{ scope: 'project', name: 'old' }], rejected: [] },
        { executionId: null, nodeId: 'final', agentKey: null, added: [], modified: [], deleted: [], rejected: [], failed: [{ scope: '', name: 'notes', reason: 'disk full' }] },
      ] });
      assert.deepEqual(rows, [
        { node: 'implementer', chips: [
          { kind: 'add', text: '+ project/lesson.md', scope: 'project', name: 'lesson' },
          { kind: 'mod', text: '~ global/testing.md', scope: 'global', name: 'testing' },
          { kind: 'rej', text: 'global/huge.md', title: 'over the 32768-byte cap', scope: 'global', name: 'huge' },
          { kind: 'fail', text: '⊘ project/trap.md', title: 'written into the read-only rules copy — Claude requested permissions to edit /x which is a sensitive file.', scope: 'project', name: 'trap' },
        ] },
        { node: 'resume', chips: [{ kind: 'del', text: '− project/old.md', scope: 'project', name: 'old' }] },
        { node: 'final', chips: [{ kind: 'fail', text: '⊘ notes.md', title: 'disk full', scope: '', name: 'notes' }] },
      ]);
      assert.deepEqual(memoryChangesRows(null), []);
      assert.deepEqual(memoryChangesRows({ changes: [] }), []);
      assert.deepEqual(memoryChangesRows({ changes: [{ nodeId: 'n', added: [], modified: [], deleted: [], rejected: [] }] }), [], 'an empty (pre-split) entry renders nothing');
    } },
  ]);
});

test('mergeFindings tags origin and never drops review checks', () => {
  const checks = [{ id: 'c1', severity: 'critical', title: 'review issue', origin: 'review' }];
  const findings = [{ severity: 'warn', file: 'a.ts', line: 2, title: 'agent issue', detail: 'd', newVsReview: true }];
  const merged = mergeFindings(checks, findings);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].origin, 'review');
  assert.equal(merged[1].origin, 'agent');
  assert.equal(merged[1].isNew, true);
});

// C8: the Memory tab's rows — one per note per execution, built from the same chips as memoryChangesRows.
const EVERY_KIND = { executionId: 'x:n_impl:1', nodeId: 'n_impl', agentKey: 'implementer',
  added: [{ scope: 'global', name: 'testing' }], modified: [{ scope: 'project', name: 'conv' }], deleted: [{ scope: 'global', name: 'old' }],
  rejected: [{ scope: 'global', name: 'huge', reason: 'over the 32768-byte cap' }],
  failed: [{ scope: 'project', name: 'trap', reason: 'disk full' }],
  proposed: [{ scope: 'project', name: 'idea', kind: 'delete' }] };
const OPTS = { storeKey: 'alpha-00000001', route: memoryRoute };

test('memoryNoteRows / memoryChanged / memoryHeadText (C8)', async () => {
  await checkRows([
    { name: 'one entry with one of each kind: six rows in order, each with its state, bad flag, title and link', run: () => {
      const rows = memoryNoteRows({ changes: [EVERY_KIND] }, OPTS);
      assert.deepEqual(rows, [
        { kind: 'add', key: '0 add global/testing.md', path: 'global/testing.md', agent: 'implementer', state: '', bad: false, title: '', href: '#settings/memory/testing' },
        { kind: 'mod', key: '0 mod project/conv.md', path: 'project/conv.md', agent: 'implementer', state: 'updated', bad: false, title: '', href: '#projects/alpha-00000001/memory/conv' },
        { kind: 'del', key: '0 del global/old.md', path: 'global/old.md', agent: 'implementer', state: 'removed', bad: false, title: '', href: '' },
        { kind: 'rej', key: '0 rej global/huge.md', path: 'global/huge.md', agent: 'implementer', state: 'refused', bad: true, title: 'over the 32768-byte cap', href: '#settings/memory/huge' },
        { kind: 'fail', key: '0 fail project/trap.md', path: 'project/trap.md', agent: 'implementer', state: 'failed', bad: true, title: 'disk full', href: '' },
        { kind: 'prop', key: '0 prop project/idea.md', path: 'project/idea.md', agent: 'implementer', state: 'waiting for approval', bad: false, title: 'proposed removal, waiting for approval', href: '#projects/alpha-00000001/memory' },
      ]);
      assert.equal(memoryChanged(rows), 4, 'added, updated, removed and waiting count; refused and failed do not');
      assert.equal(memoryNoteRows({ changes: [{ ...EVERY_KIND, proposed: [{ scope: 'global', name: 'n' }] }] }, OPTS).at(-1).title, 'proposed, waiting for approval');
    } },
    { name: 'links: a project note with no store key, an empty scope and a deleted note have none; a workspace scope passes through; no route, no link', run: () => {
      const rows = memoryNoteRows({ changes: [{ nodeId: 'n', agentKey: null,
        added: [{ scope: 'project', name: 'lesson' }, { scope: '', name: 'loose' }, { scope: 'projects/beta-00000002', name: 'shared' }] }] }, { route: memoryRoute });
      assert.deepEqual(rows.map((r) => [r.path, r.href]), [['project/lesson.md', ''], ['loose.md', ''], ['projects/beta-00000002/shared.md', '#projects/beta-00000002/memory/shared']]);
      assert.deepEqual(memoryNoteRows({ changes: [EVERY_KIND] }, { storeKey: 'alpha-00000001' }).map((r) => r.href), ['', '', '', '', '', ''], 'the route is passed in');
      assert.equal(memoryNoteRows({ changes: [{ added: [{ scope: 'global', name: 'a b/c' }] }] }, OPTS)[0].href, '#settings/memory/a%20b%2Fc', 'memoryRoute encodes the name');
    } },
    { name: 'keys: the ledger index makes two run-end entries on one file two rows; the agent falls back to the node, then "run"', run: () => {
      const end = { executionId: null, nodeId: 'final', agentKey: null, modified: [{ scope: 'global', name: 'style' }] };
      const rows = memoryNoteRows({ changes: [end, { ...end, nodeId: null }] }, OPTS);
      assert.deepEqual(rows.map((r) => [r.key, r.agent]), [['0 mod global/style.md', 'final'], ['1 mod global/style.md', 'run']]);
    } },
    { name: 'a forged ledger: entries that are not objects, kind lists that are not arrays and refs that are not objects are skipped, never thrown on', run: () => {
      const ref = { scope: 'global', name: 'kept' };
      const rows = memoryNoteRows({ changes: [null, 'x', { added: 'x' }, { added: [null, ref, 'y', ['z']] }, [ref]] }, OPTS);
      assert.deepEqual(rows.map((r) => r.key), ['3 add global/kept.md']);
      const evil = { toString: null };
      const odd = memoryNoteRows({ changes: [{ agentKey: evil, nodeId: evil, added: [{ scope: evil, name: evil }], rejected: [{ scope: 'global', name: 'r', reason: evil }] }] }, OPTS);
      assert.deepEqual(odd.map((r) => [r.path, r.agent, r.title]), [['.md', 'run', ''], ['global/r.md', 'run', '']]);
      for (const m of [null, undefined, 'x', 7, {}, { changes: 'x' }, { changes: {} }]) assert.deepEqual(memoryNoteRows(m, OPTS), []);
      assert.deepEqual(memoryNoteRows({ changes: [EVERY_KIND] }).length, 6, 'no options');
    } },
    { name: 'a forged name memoryRoute cannot encode (a lone surrogate, as JSON "\\ud800" gives): the row is kept, with no link', run: () => {
      const lone = JSON.parse('"\\ud800"');
      const rows = memoryNoteRows({ changes: [{ agentKey: 'a', added: [{ scope: 'global', name: lone }, { scope: 'global', name: 'fine' }],
        rejected: [{ scope: 'global', name: `x${lone}`, reason: 'r' }] }] }, OPTS);
      assert.deepEqual(rows.map((r) => [r.kind, r.path, r.href]),
        [['add', `global/${lone}.md`, ''], ['add', 'global/fine.md', '#settings/memory/fine'], ['rej', `global/x${lone}.md`, '']]);
      assert.equal(memoryChanged(rows), 2);
    } },
    { name: 'memoryChanged: 0 for a refused and a failed write alone', run: () => {
      assert.equal(memoryChanged(memoryNoteRows({ changes: [{ rejected: [{ scope: 'global', name: 'a', reason: 'r' }], failed: [{ scope: '', name: 'b', reason: 'r' }] }] }, OPTS)), 0);
      assert.equal(memoryChanged([]), 0);
    } },
    { name: 'memoryHeadText: each part only above 0, joined with " · "', run: () => {
      const adds = Array.from({ length: 6 }, (_, i) => ({ scope: 'global', name: `a${i}` }));
      const mods = Array.from({ length: 5 }, (_, i) => ({ scope: 'global', name: `m${i}` }));
      assert.equal(memoryHeadText(memoryNoteRows({ changes: [{ added: adds, modified: mods }] }, OPTS)), '11 notes written by this run');
      assert.equal(memoryHeadText(memoryNoteRows({ changes: [{ added: [adds[0]], deleted: [mods[0], mods[1]], rejected: [{ scope: 'global', name: 'h', reason: 'big' }] }] }, OPTS)),
        '1 note written by this run · 2 removed · 1 refused');
      assert.equal(memoryHeadText(memoryNoteRows({ changes: [{ proposed: [adds[0], adds[1], adds[2]] }] }, OPTS)), '3 waiting for approval');
      assert.equal(memoryHeadText(memoryNoteRows({ changes: [{ failed: [{ scope: '', name: 'f', reason: 'x' }] }] }, OPTS)), '1 failed');
      assert.equal(memoryHeadText([]), '');
    } },
  ]);
});
