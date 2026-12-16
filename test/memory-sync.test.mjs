import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, writeFile } from 'node:fs/promises';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { mountDirs, mountMemory, baselineKey, validateMemoryScope, MEMORY_SCOPES } from '../src/core/memory-sync.mjs';
import { MEMORY_DEFRAG_WORKFLOW_ID } from '../src/core/graph/builtin-workflows.mjs';
import { writeMemory, GLOBAL_SCOPE, projectScope, hashText, listMemoryDir } from '../src/core/memory-store.mjs';
import { checkRows } from './helpers/rows.mjs';

const CAPS = { softBytesPerFile: 8192, hardBytesPerFile: 32768, maxFilesPerScope: 50, hookMaxChars: 160 };
const NOW = '2026-09-09T10:00:00.000Z';
const dirs = [];
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));
async function tmp(p = 'worca-mem-sync-') { const d = tmpDir(p); dirs.push(d); return d; }
const MEMBERS = [{ projectKey: 'beta-2222bbbb', projectName: 'Beta' }, { projectKey: 'alpha-1111aaaa', projectName: 'Alpha' }];

test('mountDirs: single run = global + project; workspace = global + one per member (sorted); memoryScope filters', () => {
  assert.deepEqual(mountDirs({ members: [MEMBERS[0]], isWorkspace: false }), [
    { scope: GLOBAL_SCOPE, rel: 'global', label: 'Global' },
    { scope: projectScope('beta-2222bbbb'), rel: 'project', label: 'Project Beta' },
  ]);
  assert.deepEqual(mountDirs({ members: MEMBERS, isWorkspace: true }).map((d) => d.rel), ['global', 'projects/alpha-1111aaaa', 'projects/beta-2222bbbb']);
  assert.deepEqual(mountDirs({ members: [MEMBERS[0]], isWorkspace: false, memoryScope: 'global' }).map((d) => d.rel), ['global']);
  assert.deepEqual(mountDirs({ members: [MEMBERS[0]], isWorkspace: false, memoryScope: 'project' }).map((d) => d.rel), ['project']);
  assert.throws(() => mountDirs({ members: MEMBERS, isWorkspace: true, memoryScope: 'project' }), /single-project/);
});

test('mountMemory: copies scope files with a hash baseline, a remount clears stale files; an empty/missing store still creates every dir', async () => {
  await checkRows([
    { name: 'mountMemory: copies every scope file, creates empty dirs, returns a hash baseline; a remount clears stale files', run: async () => {
      const root = await tmp('worca-mem-root-');
      const mount = join(await tmp(), 'memory');
      await writeMemory(root, GLOBAL_SCOPE, 'testing', 'T', { source: 'user', now: NOW, caps: CAPS });
      await writeMemory(root, projectScope('beta-2222bbbb'), 'conv', 'C', { source: 'user', now: NOW, caps: CAPS });
      const d = mountDirs({ members: [MEMBERS[0]], isWorkspace: false });
      const m = await mountMemory({ root, mount, dirs: d });
      assert.equal(m.files, 2);
      const tText = await readFile(join(mount, 'global', 'testing.md'), 'utf8');
      assert.equal(tText, await readFile(join(root, 'global', 'testing.md'), 'utf8'));
      assert.deepEqual(Object.keys(m.baseline).sort(), ['global/testing.md', 'project/conv.md']);
      assert.equal(m.baseline[baselineKey('global', 'testing')], hashText(tText));
      // A stale file in the mount (from a previous segment) is gone after a remount.
      await writeFile(join(mount, 'project', 'stale.md'), 'x');
      const m2 = await mountMemory({ root, mount, dirs: d });
      assert.equal(existsSync(join(mount, 'project', 'stale.md')), false);
      assert.equal(m2.files, 2);
    } },
    { name: 'mountMemory: an empty / missing store still creates every mount dir with no files', run: async () => {
      const root = join(await tmp(), 'never-created');
      const mount = join(await tmp(), 'memory');
      const m = await mountMemory({ root, mount, dirs: mountDirs({ members: MEMBERS, isWorkspace: true }) });
      assert.equal(m.files, 0);
      assert.deepEqual(m.baseline, {});
      for (const rel of ['global', 'projects/alpha-1111aaaa', 'projects/beta-2222bbbb']) assert.ok(existsSync(join(mount, rel)), rel);
      assert.deepEqual(await listMemoryDir(join(mount, 'global')), []);
    } },
  ]);
});

import { mkdir } from 'node:fs/promises';
import { syncBack, memoryTotals } from '../src/core/memory-sync.mjs';
import { readMemory, listMemory, listSnapshots, readScopeState } from '../src/core/memory-store.mjs';

async function fixture() {
  const root = await tmp('worca-mem-root-');
  const mount = join(await tmp(), 'memory');
  await writeMemory(root, GLOBAL_SCOPE, 'testing', 'T1', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(root, projectScope('beta-2222bbbb'), 'conv', 'C1', { source: 'user', now: NOW, caps: CAPS });
  const d = mountDirs({ members: [MEMBERS[0]], isWorkspace: false });
  const m = await mountMemory({ root, mount, dirs: d });
  const warns = [];
  const sync = (over = {}) => syncBack({ root, mount, dirs: d, baseline: m.baseline, source: 'run:p1', now: '2026-09-09T11:00:00.000Z', caps: CAPS, onWarn: (w) => warns.push(w), ...over });
  return { root, mount, d, m, warns, sync };
}
const refs = (list) => list.map((r) => `${r.scope}/${r.name}`);

test('syncBack: nothing changed ⇒ empty result, same baseline, no store write', async () => {
  const { root, m, sync } = await fixture();
  const before = await readScopeState(root, GLOBAL_SCOPE);
  const r = await sync();
  assert.equal(r.total, 0);
  assert.deepEqual(r.baseline, m.baseline);
  assert.deepEqual(await readScopeState(root, GLOBAL_SCOPE), before);
  assert.deepEqual(await listSnapshots(root, GLOBAL_SCOPE), [], 'no snapshot when nothing is written');
});

test('syncBack: a new file without frontmatter lands repaired in the store; the mount keeps the run\'s bytes and the baseline remembers both hashes', async () => {
  const { root, mount, warns, sync } = await fixture();
  await writeFile(join(mount, 'project', 'traps.md'), 'The build needs npm ci.\n');
  await writeFile(join(mount, 'project', 'notes.md'), '---\nname: other\ndescription: d\n---\nb\n');
  const r = await sync();
  assert.deepEqual(refs(r.added), ['project/notes', 'project/traps']);
  assert.equal(r.total, 2);
  const stored = await readMemory(root, projectScope('beta-2222bbbb'), 'traps');
  assert.equal(stored.meta.source, 'run:p1');
  assert.equal(stored.meta.description, 'The build needs npm ci.');
  assert.equal(await readFile(join(mount, 'project', 'traps.md'), 'utf8'), 'The build needs npm ci.\n', 'nothing is written into the mount');
  assert.equal(r.baseline['project/traps.md'], `stored:${hashText('The build needs npm ci.\n')}:${hashText(stored.text)}`);
  assert.equal((await readMemory(root, projectScope('beta-2222bbbb'), 'notes')).meta.name, 'notes', 'the declared name is repaired to the stem');
  assert.equal(warns.filter((w) => /project\/notes\.md declares name "other"; repaired to the filename stem "notes"/.test(w)).length, 1, warns.join('\n'));
  assert.equal((await readScopeState(root, projectScope('beta-2222bbbb'))).writesSinceDefrag, 3);
  const snaps = await listSnapshots(root, projectScope('beta-2222bbbb'));
  assert.equal(snaps.length, 1, 'ONE snapshot per scope per sync');
  assert.deepEqual(snaps[0].files, ['conv.md'], 'it holds the PRE-sync scope');
});

test('syncBack: modified + deleted (store unchanged) are mirrored; a second sync is a no-op', async () => {
  const { root, mount, sync } = await fixture();
  const cur = await readFile(join(mount, 'global', 'testing.md'), 'utf8');
  await writeFile(join(mount, 'global', 'testing.md'), cur.replace(/T1\n$/, 'T2\n'));
  await rm(join(mount, 'project', 'conv.md'));
  const r = await sync();
  assert.deepEqual(refs(r.modified), ['global/testing']);
  assert.deepEqual(refs(r.deleted), ['project/conv']);
  assert.match((await readMemory(root, GLOBAL_SCOPE, 'testing')).body, /T2/);
  assert.equal(await readMemory(root, projectScope('beta-2222bbbb'), 'conv'), null);
  assert.equal((await listSnapshots(root, projectScope('beta-2222bbbb'))).length, 1, 'the deletion was snapshotted');
  const r2 = await syncBack({ root, mount, dirs: mountDirs({ members: [MEMBERS[0]], isWorkspace: false }), baseline: r.baseline, source: 'run:p1', now: NOW, caps: CAPS });
  assert.equal(r2.total, 0);
});

test('syncBack: store changed since mount ⇒ run wins on a modified file (warned), a mount deletion is NOT mirrored (warned)', async () => {
  const { root, mount, warns, sync } = await fixture();
  await writeMemory(root, GLOBAL_SCOPE, 'testing', 'T-from-ask', { source: 'ask:t9', now: NOW, caps: CAPS });
  await writeMemory(root, projectScope('beta-2222bbbb'), 'conv', 'C-from-ask', { source: 'ask:t9', now: NOW, caps: CAPS });
  const cur = await readFile(join(mount, 'global', 'testing.md'), 'utf8');
  await writeFile(join(mount, 'global', 'testing.md'), cur.replace(/T1\n$/, 'T-from-run\n'));
  await rm(join(mount, 'project', 'conv.md'));
  const r = await sync();
  assert.match((await readMemory(root, GLOBAL_SCOPE, 'testing')).body, /T-from-run/, 'run wins');
  assert.match((await readMemory(root, projectScope('beta-2222bbbb'), 'conv')).body, /C-from-ask/, 'kept');
  assert.deepEqual(refs(r.deleted), []);
  assert.equal(warns.length, 2, warns.join('\n'));
  assert.match(warns[0], /global\/testing\.md.*changed in the store since this run mounted it.*run's version wins/);
  assert.match(warns[1], /project\/conv\.md.*deleted by the run but changed in the store.*kept/);
  assert.equal('project/conv.md' in r.baseline, false, 'dropped from the baseline so it is not re-reported');
});

test('syncBack: rejections — invalid name, over the hard cap, case twin, scope full — never touch the store', async () => {
  const { root, mount, sync } = await fixture();
  await writeFile(join(mount, 'global', 'bad name.md'), 'x');
  await writeFile(join(mount, 'global', 'huge.md'), 'h'.repeat(CAPS.hardBytesPerFile + 1));
  // A case twin can NOT be built inside one directory on a case-insensitive FS
  // (macOS/APFS and Windows fold a capitalised twin into the existing lower-case
  // file and overwrite it). Build it the way it really happens instead: the run
  // creates `traps` in the mount while an Ask write lands `Traps` in the store.
  await writeFile(join(mount, 'project', 'traps.md'), 'The build needs npm ci.\n');
  await writeMemory(root, projectScope('beta-2222bbbb'), 'Traps', 'T', { source: 'ask:t9', now: NOW, caps: CAPS });
  const r = await sync();
  const rej = Object.fromEntries(r.rejected.map((x) => [`${x.scope}/${x.name}`, x.reason]));
  assert.match(rej['global/bad name'], /invalid name/);
  assert.match(rej['global/huge'], /over the 32768-byte cap/);
  assert.match(rej['project/traps'], /differ only by case/);
  assert.deepEqual((await listMemory(root, GLOBAL_SCOPE)).map((e) => e.name), ['testing']);
  assert.deepEqual((await listMemory(root, projectScope('beta-2222bbbb'))).map((e) => e.name), ['Traps', 'conv']);
  assert.equal(r.total, 0);
  assert.ok(r.baseline['global/huge.md'], 'a rejected file is baselined so it is reported once, not on every sync');
  // scope full
  const small = { ...CAPS, maxFilesPerScope: 2 };
  await writeFile(join(mount, 'global', 'one.md'), '1');
  await writeFile(join(mount, 'global', 'two.md'), '2');
  const r2 = await sync({ baseline: r.baseline, caps: small });
  assert.deepEqual(refs(r2.added), ['global/one']);
  assert.match(r2.rejected.find((x) => x.name === 'two').reason, /scope is full \(2 files\)/);
  assert.deepEqual(r2.rejected.map((x) => x.name), ['two'], 'junk and the still-too-big file are reported once, not on every sync');
});

test('syncBack: a rejected file is retried when its text or the cap changes, and lands as ADDED', async () => {
  const { mount, sync } = await fixture();
  await writeFile(join(mount, 'global', 'huge.md'), 'h'.repeat(CAPS.hardBytesPerFile + 1));
  const r1 = await sync();
  assert.deepEqual(r1.rejected.map((x) => x.name), ['huge']);
  const r2 = await sync({ baseline: r1.baseline, caps: { ...CAPS, hardBytesPerFile: CAPS.hardBytesPerFile * 4 } });
  assert.deepEqual(refs(r2.added), ['global/huge'], 'a raised cap retries the same text');
  assert.deepEqual(r2.rejected, []);
  await writeFile(join(mount, 'global', 'big2.md'), 'b'.repeat(CAPS.hardBytesPerFile + 1));
  const r3 = await sync({ baseline: r2.baseline });
  assert.deepEqual(r3.rejected.map((x) => x.name), ['big2']);
  await writeFile(join(mount, 'global', 'big2.md'), 'Now it fits.\n');
  const r4 = await sync({ baseline: r3.baseline });
  assert.deepEqual(refs(r4.added), ['global/big2'], 'the store never took it, so it is ADDED, not modified');
  assert.deepEqual(r4.rejected, []);
});

test('syncBack: a store-side write failure rejects that file only; the rest of the sync proceeds', async () => {
  const { root, mount, sync } = await fixture();
  await mkdir(join(root, 'global', 'blocked.md'), { recursive: true });   // the store path is a DIRECTORY: every write to it fails
  await writeFile(join(mount, 'global', 'blocked.md'), 'Blocked.\n');
  await writeFile(join(mount, 'global', 'zlater.md'), 'Later.\n');
  const r = await sync();
  assert.match(r.rejected.find((x) => x.name === 'blocked').reason, /could not write to the store \(E[A-Z]+\)/);
  assert.deepEqual(refs(r.added), ['global/zlater'], 'one file failing never aborts the sync');
  assert.ok(String(r.baseline['global/blocked.md']).startsWith('rejected:'), 'reported once, retried when the text changes');
});

test('withStoreLock: two syncs on one root run one after the other, never interleaved', async () => {
  const { root, mount, sync } = await fixture();
  await writeFile(join(mount, 'global', 'race.md'), 'Race.\n');
  const [a, b] = await Promise.all([sync(), sync()]);
  assert.deepEqual((await listMemory(root, GLOBAL_SCOPE)).map((e) => e.name), ['race', 'testing'], 'one race file in the store');
  assert.deepEqual([...refs(a.added), ...refs(b.added)], ['global/race'], 'the second sync sees the first one in the store: added ONCE');
  assert.deepEqual([...refs(a.modified), ...refs(b.modified)], ['global/race'], 'the serialised second sync re-writes it as a modification');
  assert.deepEqual(memoryTotals([
    { added: [1], modified: [], deleted: [1, 2], rejected: [] },
    { added: [], modified: [1], deleted: [], rejected: [1], failed: [1, 2, 3] },
    { added: [], modified: [], deleted: [], rejected: [], failed: [], proposed: [{ scope: 'global', name: 'a', kind: 'write' }, { scope: 'global', name: 'b', kind: 'delete' }] },
  ]), { added: 1, modified: 1, deleted: 2, rejected: 1, failed: 3, proposed: 2 }, 'a pre-split record without `failed` counts as 0; a record without `proposed` (a defrag run) counts 0 proposals');
});

test('syncBack: a mount dir that no longer exists is skipped — never read as "every file deleted"', async () => {
  const { root, mount, m, warns, sync } = await fixture();
  await rm(join(mount, 'global'), { recursive: true, force: true });
  const r = await sync();
  assert.deepEqual(r.deleted, []);
  assert.deepEqual((await listMemory(root, GLOBAL_SCOPE)).map((e) => e.name), ['testing'], 'the store is untouched');
  assert.equal(r.baseline['global/testing.md'], m.baseline['global/testing.md'], 'the baseline is kept for the next sync');
  assert.equal(warns.filter((w) => /mount dir global is missing/.test(w)).length, 1, warns.join('\n'));
});

test('syncBack: junk in the STORE scope never blocks an agent write; the snapshot covers the files the scope serves', async () => {
  const { root, mount, warns, sync } = await fixture();
  // A user-dropped file whose name is not a memory name. It is not a memory file, so it
  // is neither served nor snapshotted — and it must not make the scope unwritable.
  await writeFile(join(root, 'global', 'my notes.md'), 'Dropped in by hand.\n');
  await writeFile(join(mount, 'global', 'lesson.md'), 'Run npm ci first.\n');
  const r = await sync();
  assert.deepEqual(r.rejected, [], JSON.stringify(r.rejected));
  assert.deepEqual(refs(r.added), ['global/lesson']);
  assert.match((await readMemory(root, GLOBAL_SCOPE, 'lesson')).body, /npm ci/);
  const snaps = await listSnapshots(root, GLOBAL_SCOPE);
  assert.equal(snaps.length, 1, 'ONE snapshot per scope per sync');
  assert.deepEqual(snaps[0].files, ['testing.md'], 'the junk file is not a memory file: not snapshotted');
  assert.deepEqual(warns, [], warns.join('\n'));
  assert.equal(existsSync(join(root, 'global', 'my notes.md')), true, 'and it is left where the user put it');
});

test('validateMemoryScope: the §7.3 matrix, one reason per refusal', () => {
  assert.deepEqual([...MEMORY_SCOPES], ['global', 'project']);
  const D = MEMORY_DEFRAG_WORKFLOW_ID;
  assert.equal(validateMemoryScope({ workflowId: 'wf_default' }), null);
  assert.equal(validateMemoryScope({ workflowId: 'wf_default', memoryScope: undefined, isWorkspace: true }), null);
  assert.equal(validateMemoryScope({ workflowId: D, memoryScope: 'global' }), null);
  assert.equal(validateMemoryScope({ workflowId: D, memoryScope: 'project' }), null);
  assert.equal(validateMemoryScope({ workflowId: D, memoryScope: 'both' }), 'memoryScope must be "global" or "project"');
  assert.equal(validateMemoryScope({ workflowId: D, memoryScope: 42 }), 'memoryScope must be "global" or "project"');
  assert.equal(validateMemoryScope({ workflowId: 'wf_default', memoryScope: 'global' }), `memoryScope is only valid with the Memory defragment workflow (${D})`);
  assert.equal(validateMemoryScope({ workflowId: D }), 'the Memory defragment workflow needs memoryScope ("global" or "project")');
  assert.equal(validateMemoryScope({ workflowId: D, memoryScope: '' }), 'the Memory defragment workflow needs memoryScope ("global" or "project")');
  assert.equal(validateMemoryScope({ workflowId: D, memoryScope: 'global', isWorkspace: true }), 'a memory defragment run targets one project, not a workspace');
  assert.equal(validateMemoryScope({ workflowId: D, memoryScope: 'project', isWorkspace: true }), 'a memory defragment run targets one project, not a workspace');
  assert.equal(validateMemoryScope({}), null, 'no workflow, no scope: nothing to say (the caller defaults the workflow)');
});

test('marker: a rejected overwrite remembers the STORE hash, so a later mount deletion still mirrors (spec §5 step 5)', async () => {
  const root = await tmp('worca-mem-root-'); const mount = await tmp('worca-mem-mount-');
  const dirs = mountDirs({ members: [] });                                  // global only
  await writeMemory(root, GLOBAL_SCOPE, 'a', 'Rule A.\n', { source: 'user', now: NOW, caps: CAPS });
  const storeHash = (await listMemory(root, GLOBAL_SCOPE))[0].hash;
  const { baseline } = await mountMemory({ root, mount, dirs });
  const big = `---\nname: a\n---\n${'x'.repeat(CAPS.hardBytesPerFile + 1)}\n`;
  await writeFile(join(mount, 'global', 'a.md'), big);
  const s1 = await syncBack({ root, mount, dirs, baseline, source: 'run:p1', now: NOW, caps: CAPS });
  assert.equal(s1.rejected.length, 1);
  assert.match(s1.baseline['global/a.md'], /^rejected:[0-9a-f]{40}:[0-9a-f]{40}$/, 'mount hash AND store hash');
  assert.ok(s1.baseline['global/a.md'].endsWith(`:${storeHash}`));
  const s1b = await syncBack({ root, mount, dirs, baseline: s1.baseline, source: 'run:p1', now: NOW, caps: CAPS });
  assert.equal(s1b.rejected.length, 0, 'the same text is not reported twice');
  assert.equal(s1b.baseline['global/a.md'], s1.baseline['global/a.md'], 'and the marker is stable');
  await rm(join(mount, 'global', 'a.md'));
  const warnings = [];
  const s2 = await syncBack({ root, mount, dirs, baseline: s1b.baseline, source: 'run:p1', now: NOW, caps: CAPS, onWarn: (w) => warnings.push(w) });
  assert.deepEqual(s2.deleted, [{ scope: 'global', name: 'a' }], 'the store was unchanged since the mount, so the deletion mirrors');
  assert.equal(await readMemory(root, GLOBAL_SCOPE, 'a'), null);
  assert.deepEqual(warnings.filter((w) => /kept/.test(w)), []);
});

test('marker: the store changed between the rejection and the deletion ⇒ kept + warned; a legacy two-part marker keeps P1 behaviour', async () => {
  const root = await tmp('worca-mem-root-'); const mount = await tmp('worca-mem-mount-');
  const dirs = mountDirs({ members: [] });
  await writeMemory(root, GLOBAL_SCOPE, 'a', 'Rule A.\n', { source: 'user', now: NOW, caps: CAPS });
  const { baseline } = await mountMemory({ root, mount, dirs });
  await writeFile(join(mount, 'global', 'a.md'), `---\nname: a\n---\n${'x'.repeat(CAPS.hardBytesPerFile + 1)}\n`);
  const s1 = await syncBack({ root, mount, dirs, baseline, source: 'run:p1', now: NOW, caps: CAPS });
  await writeMemory(root, GLOBAL_SCOPE, 'a', 'Rule A, edited by the user.\n', { source: 'user', now: NOW, caps: CAPS });
  await rm(join(mount, 'global', 'a.md'));
  const warnings = [];
  const s2 = await syncBack({ root, mount, dirs, baseline: s1.baseline, source: 'run:p1', now: NOW, caps: CAPS, onWarn: (w) => warnings.push(w) });
  assert.deepEqual(s2.deleted, []);
  assert.ok(await readMemory(root, GLOBAL_SCOPE, 'a'), 'the user edit survives');
  assert.ok(warnings.some((w) => /changed in the store since this run mounted it; kept/.test(w)), warnings.join('\n'));
  // Legacy: a P1 ledger marker without the store hash — the store never vouched for anything.
  const legacy = { 'global/a.md': 'rejected:deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' };
  const w3 = [];
  const s3 = await syncBack({ root, mount, dirs, baseline: legacy, source: 'run:p1', now: NOW, caps: CAPS, onWarn: (w) => w3.push(w) });
  assert.deepEqual(s3.deleted, []);
  assert.ok(w3.some((w) => /deleted by the run after a rejected write; the store's version is kept/.test(w)), w3.join('\n'));
  assert.ok(await readMemory(root, GLOBAL_SCOPE, 'a'));
});

test('B19: an EMPTIED mount file is a deletion (store unchanged ⇒ removed; store changed ⇒ kept + warned); a new empty file is ignored', async () => {
  const root = await tmp('worca-mem-root-'); const mount = await tmp('worca-mem-mount-');
  const mdirs = mountDirs({ members: [] });
  await writeMemory(root, GLOBAL_SCOPE, 'gone', 'Rule.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(root, GLOBAL_SCOPE, 'kept', 'Rule.\n', { source: 'user', now: NOW, caps: CAPS });
  const { baseline } = await mountMemory({ root, mount, dirs: mdirs });
  await writeFile(join(mount, 'global', 'gone.md'), '');
  await writeFile(join(mount, 'global', 'kept.md'), '\n');
  await writeFile(join(mount, 'global', 'new.md'), '');
  await writeMemory(root, GLOBAL_SCOPE, 'kept', 'Rule, edited.\n', { source: 'user', now: NOW, caps: CAPS });
  const warnings = [];
  const s = await syncBack({ root, mount, dirs: mdirs, baseline, source: 'run:p1', now: NOW, caps: CAPS, onWarn: (w) => warnings.push(w) });
  assert.deepEqual(s.deleted, [{ scope: 'global', name: 'gone' }]);
  assert.deepEqual(s.added, []); assert.deepEqual(s.modified, []); assert.deepEqual(s.rejected, []);
  assert.equal(await readMemory(root, GLOBAL_SCOPE, 'gone'), null);
  assert.ok(await readMemory(root, GLOBAL_SCOPE, 'kept'), 'the user edit survives');
  assert.ok(warnings.some((w) => /global\/kept\.md was deleted by the run but changed in the store/.test(w)), warnings.join('\n'));
  assert.equal(Object.keys(s.baseline).includes('global/new.md'), false, 'a new empty file never enters the baseline');
  const s2 = await syncBack({ root, mount, dirs: mdirs, baseline: s.baseline, source: 'run:p1', now: NOW, caps: CAPS, onWarn: (w) => warnings.push(w) });
  assert.equal(s2.total + s2.rejected.length, 0, 'stable: the empty files are not re-reported');
});

test('B19 runs BEFORE the scope-full pre-check: a new EMPTY mount file in a full scope is ignored, not rejected', async () => {
  // The pre-check must not see a file the run emptied: reading comes first, then B19, then the cap.
  const root = await tmp('worca-mem-root-'); const mount = await tmp('worca-mem-mount-');
  const mdirs = mountDirs({ members: [] });
  const small = { ...CAPS, maxFilesPerScope: 2 };
  await writeMemory(root, GLOBAL_SCOPE, 'one', 'Rule one.\n', { source: 'user', now: NOW, caps: small });
  await writeMemory(root, GLOBAL_SCOPE, 'two', 'Rule two.\n', { source: 'user', now: NOW, caps: small });
  const { baseline } = await mountMemory({ root, mount, dirs: mdirs });
  await writeFile(join(mount, 'global', 'new.md'), '');
  const warnings = [];
  const s = await syncBack({ root, mount, dirs: mdirs, baseline, source: 'run:p1', now: NOW, caps: small, onWarn: (w) => warnings.push(w) });
  assert.deepEqual(s.rejected, [], 'an emptied new file is never reported as "scope is full"');
  assert.deepEqual(s.added, []); assert.deepEqual(s.modified, []); assert.deepEqual(s.deleted, []);
  assert.equal(Object.keys(s.baseline).includes('global/new.md'), false, 'a new empty file never enters the baseline');
  assert.deepEqual((await listMemory(root, GLOBAL_SCOPE)).map((e) => e.name), ['one', 'two']);
});

test('a file rejected, then accepted after a store edit, still warns that the run\'s version wins', async () => {
  // The conflict warning compares the STORE hash the baseline vouches for — not the raw baseline
  // value — so it still fires for a key whose last sync was a rejection (spec §5 step 5).
  const root = await tmp('worca-mem-root-'); const mount = await tmp('worca-mem-mount-');
  const mdirs = mountDirs({ members: [] });
  await writeMemory(root, GLOBAL_SCOPE, 'a', 'Rule A.\n', { source: 'user', now: NOW, caps: CAPS });
  const { baseline } = await mountMemory({ root, mount, dirs: mdirs });
  await writeFile(join(mount, 'global', 'a.md'), `---\nname: a\n---\n${'x'.repeat(CAPS.hardBytesPerFile + 1)}\n`);
  const s1 = await syncBack({ root, mount, dirs: mdirs, baseline, source: 'run:p1', now: NOW, caps: CAPS });
  assert.equal(s1.rejected.length, 1);
  await writeMemory(root, GLOBAL_SCOPE, 'a', 'Rule A, edited by the user.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeFile(join(mount, 'global', 'a.md'), '---\nname: a\n---\nRule A, trimmed by the run.\n');
  const warnings = [];
  const s2 = await syncBack({ root, mount, dirs: mdirs, baseline: s1.baseline, source: 'run:p1', now: NOW, caps: CAPS, onWarn: (w) => warnings.push(w) });
  assert.deepEqual(s2.modified, [{ scope: 'global', name: 'a' }]);
  assert.ok(warnings.some((w) => /global\/a\.md changed in the store since this run mounted it; the run's version wins/.test(w)), warnings.join('\n'));
  assert.match((await readMemory(root, GLOBAL_SCOPE, 'a')).body, /trimmed by the run/);
});

import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { memoryRulesPath, refreshMount } from '../src/core/memory-sync.mjs';

test('mountMemory at <wt>/.claude/rules/worca: a remount clears only the worca subtree, the gitIgnore sentinel hides the mount from git, and a sync over the fresh mount reports nothing', async () => {
  const root = await tmp('worca-mem-root-');
  const wt = await tmp('worca-mem-wt-');
  spawnSync('git', ['-C', wt, 'init', '-q', '-b', 'main']);
  await writeFile(join(wt, 'README.md'), 'repo\n');
  spawnSync('git', ['-C', wt, 'add', '-A']);
  spawnSync('git', ['-C', wt, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']);
  await writeMemory(root, GLOBAL_SCOPE, 'testing', 'T', { source: 'user', now: NOW, caps: CAPS });
  await mkdir(join(wt, '.claude', 'rules'), { recursive: true });
  await writeFile(join(wt, '.claude', 'rules', 'own.md'), 'the project\'s committed rule\n');
  const mount = memoryRulesPath(wt);
  const d = mountDirs({ members: [MEMBERS[0]], isWorkspace: false });
  await mountMemory({ root, mount, dirs: d, gitIgnore: true });
  await writeFile(join(mount, 'project', 'stale.md'), 'x');
  const m2 = await mountMemory({ root, mount, dirs: d, gitIgnore: true });
  assert.equal(m2.files, 1);
  assert.equal(existsSync(join(mount, 'project', 'stale.md')), false);
  assert.equal(await readFile(join(wt, '.claude', 'rules', 'own.md'), 'utf8'), 'the project\'s committed rule\n', 'the sibling is untouched');
  assert.equal(await readFile(join(mount, 'global', 'testing.md'), 'utf8'), await readFile(join(root, 'global', 'testing.md'), 'utf8'), 'byte-identical copy (no path rewrite)');
  // The sentinel: an agent's own `git add -A`, a staging hook and the reviewer's `git status`
  // all skip the mount. `.claude/rules/own.md` is the project's own untracked file, so stage it
  // away first — what must be empty is everything UNDER the mount.
  assert.equal(await readFile(join(mount, '.gitignore'), 'utf8'), '*\n');
  spawnSync('git', ['-C', wt, 'add', join('.claude', 'rules', 'own.md')]);
  spawnSync('git', ['-C', wt, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'own rule']);
  const porcelain = spawnSync('git', ['-C', wt, 'status', '--porcelain']).stdout.toString();
  assert.equal(porcelain, '', `the mount is invisible to git: ${JSON.stringify(porcelain)}`);
  assert.equal(spawnSync('git', ['-C', wt, 'add', '-A']).status, 0);
  assert.equal(spawnSync('git', ['-C', wt, 'diff', '--cached', '--name-only']).stdout.toString(), '', 'git add -A stages nothing from the mount');
  // The sentinel is not a memory file: listMemoryDir lists *.md only, so a sync over the fresh
  // mount reports no change and never a rejection.
  const warns = [];
  const r = await syncBack({ root, mount, dirs: d, baseline: m2.baseline, source: 'run:p1', now: NOW, caps: CAPS, onWarn: (w) => warns.push(w) });
  assert.deepEqual({ added: r.added, modified: r.modified, deleted: r.deleted, rejected: r.rejected }, { added: [], modified: [], deleted: [], rejected: [] });
  assert.deepEqual(warns, []);
});

test('refreshMount: the non-destructive twin — files written by name, stale ones unlinked, dirs / foreign files / in-flight temps kept', async () => {
  const root = await tmp('worca-mem-root-');
  const mount = join(await tmp(), '.claude', 'rules', 'worca');
  await writeMemory(root, GLOBAL_SCOPE, 'testing', 'T', { source: 'user', now: NOW, caps: CAPS });
  const d = mountDirs({ members: [], isWorkspace: false });
  assert.deepEqual(await refreshMount({ root, mount, dirs: d }), { files: 1, failed: [] });
  assert.equal(await readFile(join(mount, 'global', 'testing.md'), 'utf8'), await readFile(join(root, 'global', 'testing.md'), 'utf8'));
  await writeFile(join(mount, 'global', 'stale.md'), 'x');
  await writeFile(join(mount, 'sentinel.txt'), 'a foreign file outside the scope dirs');
  await writeFile(join(mount, 'global', 'other.md.tmp-1-2'), 'another writer in flight');
  assert.deepEqual(await refreshMount({ root, mount, dirs: d }), { files: 1, failed: [] });
  assert.equal(existsSync(join(mount, 'global', 'stale.md')), false, 'stale file unlinked');
  assert.equal(existsSync(join(mount, 'sentinel.txt')), true, 'never an rm of the mount');
  assert.equal(existsSync(join(mount, 'global', 'other.md.tmp-1-2')), true, 'an in-flight temp is not ours');
  assert.equal(existsSync(join(mount, '.gitignore')), false, 'the Ask mount is not in a checkout — no sentinel');
  // A store entry that vanishes BETWEEN the listing and the read is NOT kept: its stale mount copy
  // is swept on THIS call. (`d.scope` is read once by the listing and once per entry read, so
  // deleting the store file as the first entry is read reproduces that race deterministically.)
  await writeMemory(root, GLOBAL_SCOPE, 'gone', 'G', { source: 'user', now: NOW, caps: CAPS });
  await writeFile(join(mount, 'global', 'gone.md'), 'the stale mount copy of a file that vanishes');
  let hits = 0;
  const racing = [{ rel: 'global', label: 'Global', get scope() {
    if (hits++ === 1) rmSync(join(root, 'global', 'gone.md'));
    return GLOBAL_SCOPE;
  } }];
  assert.deepEqual(await refreshMount({ root, mount, dirs: racing }), { files: 1, failed: [] });
  assert.equal(existsSync(join(mount, 'global', 'gone.md')), false, 'the vanished entry is swept, never kept');
  await rm(join(root, 'global'), { recursive: true, force: true });
  assert.deepEqual(await refreshMount({ root, mount, dirs: d }), { files: 0, failed: [] });
  assert.equal(existsSync(join(mount, 'global', 'testing.md')), false, 'an emptied store empties the mount');
  assert.equal(existsSync(join(mount, 'global')), true, 'the dir stays');
});

test('refreshMount: one unwritable target fails alone — the previous copy is kept, the rest is refreshed, no temp left behind', async () => {
  const root = await tmp('worca-mem-root-');
  const mount = join(await tmp(), '.claude', 'rules', 'worca');
  await writeMemory(root, GLOBAL_SCOPE, 'a', 'A', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(root, GLOBAL_SCOPE, 'b', 'B', { source: 'user', now: NOW, caps: CAPS });
  const d = mountDirs({ members: [], isWorkspace: false });
  assert.deepEqual(await refreshMount({ root, mount, dirs: d }), { files: 2, failed: [] });
  // b.md becomes a DIRECTORY: the rename onto it fails (EISDIR/ENOTDIR on POSIX, EPERM on Windows).
  await rm(join(mount, 'global', 'b.md'));
  await mkdir(join(mount, 'global', 'b.md'));
  await writeMemory(root, GLOBAL_SCOPE, 'a', 'A refreshed', { source: 'user', now: NOW, caps: CAPS });
  const seen = [];
  assert.deepEqual(await refreshMount({ root, mount, dirs: d, onError: (p, err) => seen.push([p, !!err]) }), { files: 2, failed: ['b'] });
  assert.match(await readFile(join(mount, 'global', 'a.md'), 'utf8'), /A refreshed/, 'the healthy file was refreshed');
  assert.equal(seen.length, 1, 'onError fired once, for the failing target');
  assert.equal(seen[0][0], join(mount, 'global', 'b.md'));
  assert.ok(!(await readdir(join(mount, 'global'))).some((f) => f.includes('.tmp-')), 'the temp was unlinked');
});

test('mountMemory writes the .gitignore sentinel FIRST: a mount that dies half way leaves the ignore, never bare files', async () => {
  const root = await tmp('worca-mem-root-');
  const wt = await tmp('worca-mem-wt-');
  await writeMemory(root, GLOBAL_SCOPE, 'testing', 'T', { source: 'user', now: NOW, caps: CAPS });
  const mount = memoryRulesPath(wt);
  // The second dir's mkdir lands UNDER the file the first dir just copied (ENOTDIR on POSIX,
  // EEXIST/ENOTDIR on Windows): a mount that fails after some files were already written.
  const d = [
    { scope: GLOBAL_SCOPE, rel: 'global', label: 'Global' },
    { scope: GLOBAL_SCOPE, rel: join('global', 'testing.md', 'nested'), label: 'Broken' },
  ];
  await assert.rejects(mountMemory({ root, mount, dirs: d, gitIgnore: true }));
  assert.equal(existsSync(join(mount, 'global', 'testing.md')), true, 'files landed before the failure');
  assert.equal(await readFile(join(mount, '.gitignore'), 'utf8'), '*\n', 'the sentinel is already there: git never sees a half mount');
});

test('a hook already longer than the cap (a teammate\'s, kept by a team follow) is never clipped by a write that leaves it as it is; syncBack\'s baseline is the store\'s bytes', async (t) => {
  const root = await tmp('worca-mem-root-');
  const mount = join(await tmp(), 'memory');
  const scope = projectScope('beta-2222bbbb');
  // The kept-hook rule is an opted-in project's only (D1: off is the behaviour before team memory — the next test).
  const { writeProjectSettings } = await import('../src/core/settings-cascade.mjs');
  writeProjectSettings({ projectKey: 'beta-2222bbbb' }, { 'memory.team': true });
  t.after(() => writeProjectSettings({ projectKey: 'beta-2222bbbb' }, { 'memory.team': null }));
  const hook = `Read first: ${'a long teammate hook, '.repeat(10)}end.`;
  assert.ok(hook.length > CAPS.hookMaxChars);
  await writeMemory(root, scope, 'conv', `---\nname: conv\ndescription: ${hook}\n---\nBody.\n`, { source: 'team', now: NOW, caps: { ...CAPS, hookMaxChars: 300 } });
  await writeMemory(root, scope, 'conv', (await readMemory(root, scope, 'conv')).text, { source: 'user', now: NOW, caps: CAPS });   // a Save without an edit
  assert.equal((await readMemory(root, scope, 'conv')).meta.description, hook, 'kept whole');
  const d = mountDirs({ members: [MEMBERS[0]], isWorkspace: false });
  const m = await mountMemory({ root, mount, dirs: d });
  const p = join(mount, 'project', 'conv.md');
  await writeFile(p, (await readFile(p, 'utf8')).replace('Body.', 'Body, edited by the run.'));   // the agent keeps the hook
  const warns = [];
  const sync = (baseline) => syncBack({ root, mount, dirs: d, baseline, source: 'run:p1', now: '2026-09-09T11:00:00.000Z', caps: CAPS, onWarn: (w) => warns.push(w) });
  const r1 = await sync(m.baseline);
  assert.deepEqual(refs(r1.modified), ['project/conv']);
  assert.equal((await readMemory(root, scope, 'conv')).meta.description, hook);
  assert.equal(r1.baseline[baselineKey('project', 'conv')], `stored:${hashText(await readFile(p, 'utf8'))}:${hashText((await readMemory(root, scope, 'conv')).text)}`,
    'the baseline remembers the run\'s bytes and what the store holds');
  await rm(p);                                                                     // the run then deletes it
  assert.deepEqual(refs((await sync(r1.baseline)).deleted), ['project/conv'], 'the store copy is the one it synced: the deletion goes through');
  assert.deepEqual(warns, []);
});

test('off (D1): a write that leaves an over-cap hook as it is still clips it, as before team memory — the store and a sync-back alike', async () => {
  const root = await tmp('worca-mem-root-');
  const mount = join(await tmp(), 'memory');
  const scope = projectScope('beta-2222bbbb');                       // never opted in
  const hook = `Read first: ${'a long hand-edited hook, '.repeat(10)}end.`;
  await writeMemory(root, scope, 'conv', `---\nname: conv\ndescription: ${hook}\n---\nBody.\n`, { source: 'user', now: NOW, caps: { ...CAPS, hookMaxChars: 300 } });
  const d = mountDirs({ members: [MEMBERS[0]], isWorkspace: false });
  const m = await mountMemory({ root, mount, dirs: d });
  const p = join(mount, 'project', 'conv.md');
  await writeFile(p, (await readFile(p, 'utf8')).replace('Body.', 'Body, edited by the run.'));
  await syncBack({ root, mount, dirs: d, baseline: m.baseline, source: 'run:p1', now: '2026-09-09T11:00:00.000Z', caps: CAPS });
  assert.equal((await readMemory(root, scope, 'conv')).meta.description.length, CAPS.hookMaxChars, 'clipped, as at HEAD');
  await writeMemory(root, scope, 'conv', (await readMemory(root, scope, 'conv')).text, { source: 'user', now: NOW, caps: { ...CAPS, hookMaxChars: 100 } });
  assert.equal((await readMemory(root, scope, 'conv')).meta.description.length, 100, 'a lowered cap applies on the next write');
});

import { syncHash } from '../src/core/memory-sync.mjs';
import { setMemoryExtra } from '../src/core/memory-store.mjs';

test('team memory\'s `team:` line is no change to a run\'s sync (worca writes it after a push): the run\'s later deletion of the note mirrors, its later edit lands without a warning; a note without the line hashes as its bytes', async () => {
  const root = await tmp('worca-mem-root-');
  const mount = join(await tmp(), 'memory');
  const scope = projectScope('beta-2222bbbb');
  for (const name of ['shared', 'edited']) await writeMemory(root, scope, name, `---\nname: ${name}\ndescription: About ${name}\n---\nBody.\n`, { source: 'user', now: NOW, caps: CAPS });
  const d = mountDirs({ members: [MEMBERS[0]], isWorkspace: false });
  const m = await mountMemory({ root, mount, dirs: d });
  for (const name of ['shared', 'edited']) assert.equal(await setMemoryExtra(root, scope, name, 'team', 'a'.repeat(40)), true);   // a push lands under the run
  await writeFile(join(mount, 'project', 'shared.md'), '');                                                    // the run deletes one (B19)…
  const p = join(mount, 'project', 'edited.md');
  await writeFile(p, (await readFile(p, 'utf8')).replace('Body.', 'Body, edited by the run.'));                // …and edits the other
  const warns = [];
  const r = await syncBack({ root, mount, dirs: d, baseline: m.baseline, source: 'run:p1', now: '2026-09-09T11:00:00.000Z', caps: CAPS, onWarn: (w) => warns.push(w) });
  assert.deepEqual([refs(r.deleted), refs(r.modified)], [['project/shared'], ['project/edited']], 'the deletion mirrors: the store copy is the one the run synced');
  assert.deepEqual(warns, [], 'no "changed in the store since this run mounted it"');
  const plain = '---\nname: a\ndescription: d\n---\nB.\n';
  assert.equal(syncHash(plain), hashText(plain), 'without the line: the bytes, exactly as before team memory');
  assert.equal(syncHash(plain.replace('description: d\n', `description: d\nteam: ${'b'.repeat(40)}\n`)), hashText(plain));
  assert.notEqual(syncHash(plain.replace('description: d\n', 'description: d\nteam: payments\n')), hashText(plain), 'a user\'s own `team:` key is content');
});

import { symlink, lstat } from 'node:fs/promises';

test('syncBack: a mount scope folder swapped for a link is skipped like a missing one: nothing imported, nothing deleted', async () => {
  if (process.platform === 'win32') return;                               // a symlink needs a privilege there
  const { root, mount, m, warns, sync } = await fixture();
  const elsewhere = await tmp('worca-mem-elsewhere-');
  await writeFile(join(elsewhere, 'x.md'), 'Planted outside the mount.\n');
  await rm(join(mount, 'project'), { recursive: true, force: true });
  await symlink(elsewhere, join(mount, 'project'));
  const r = await sync();
  assert.deepEqual([r.added, r.modified, r.deleted, r.rejected], [[], [], [], []]);
  assert.equal(await readMemory(root, projectScope('beta-2222bbbb'), 'x'), null, 'nothing imported through the link');
  assert.ok(await readMemory(root, projectScope('beta-2222bbbb'), 'conv'), 'nothing deleted');
  assert.equal(r.baseline['project/conv.md'], m.baseline['project/conv.md'], 'the baseline is kept for the next sync');
  assert.deepEqual(warns, ['memory: mount dir project is missing; skipped this sync (nothing deleted)']);
});

const C7 = (key) => `memory: ${key} is already in the store and was not mounted by this run; the run's version wins (the store's version is kept in .history)`;

test('C7: a changed file whose name the store holds while the baseline vouches for no store hash: the run wins, reported modified, warned by name, the store\'s text in the snapshot', async () => {
  const scope = projectScope('beta-2222bbbb');
  await checkRows([
    { name: 'C7 (a): a store note the run never mounted', run: async () => {
      const { root, mount, m, warns, sync } = await fixture();
      await writeMemory(root, scope, 'fresh', 'Written in Chat mid-run.\n', { source: 'ask:t9', now: NOW, caps: CAPS });
      const chat = (await readMemory(root, scope, 'fresh')).text;
      assert.equal('project/fresh.md' in m.baseline, false, 'the baseline has no key for it');
      await writeFile(join(mount, 'project', 'fresh.md'), 'Written by the run.\n');
      const before = (await listSnapshots(root, scope)).map((s) => s.id);   // the Chat write took its own
      const r = await sync();
      assert.deepEqual([refs(r.added), refs(r.modified)], [[], ['project/fresh']]);
      assert.match((await readMemory(root, scope, 'fresh')).body, /Written by the run\./, 'the run\'s version wins');
      const snaps = (await listSnapshots(root, scope)).filter((s) => !before.includes(s.id));
      assert.equal(snaps.length, 1, 'the sync took one snapshot');
      assert.equal(await readFile(join(snaps[0].dir, 'fresh.md'), 'utf8'), chat, 'the store\'s version is kept in .history');
      assert.deepEqual(warns, [C7('project/fresh.md')]);
    } },
    { name: 'C7 (a2): a new file first refused (no store hash in its marker), then the store gains that name, then the run\'s fixed text lands', run: async () => {
      const { root, mount, warns, sync } = await fixture();
      await writeFile(join(mount, 'project', 'fresh.md'), 'h'.repeat(CAPS.hardBytesPerFile + 1));
      const r1 = await sync();
      assert.match(r1.baseline['project/fresh.md'], /^rejected:[0-9a-f]{40}$/, 'the store never vouched for it');
      await writeMemory(root, scope, 'fresh', 'Written in Chat mid-run.\n', { source: 'ask:t9', now: NOW, caps: CAPS });
      await writeFile(join(mount, 'project', 'fresh.md'), 'Now it fits.\n');
      const r2 = await sync({ baseline: r1.baseline });
      assert.deepEqual(refs(r2.modified), ['project/fresh']);
      assert.deepEqual(warns, [C7('project/fresh.md')]);
    } },
    { name: 'C7 (b): the store changed since the mount gives only its own warning', run: async () => {
      const { root, mount, warns, sync } = await fixture();
      await writeMemory(root, GLOBAL_SCOPE, 'testing', 'T-from-ask', { source: 'ask:t9', now: NOW, caps: CAPS });
      const cur = await readFile(join(mount, 'global', 'testing.md'), 'utf8');
      await writeFile(join(mount, 'global', 'testing.md'), cur.replace(/T1\n$/, 'T-from-run\n'));
      const r = await sync();
      assert.deepEqual(refs(r.modified), ['global/testing']);
      assert.deepEqual(warns, ['memory: global/testing.md changed in the store since this run mounted it; the run\'s version wins (the store\'s version is kept in .history)']);
    } },
    { name: 'C7 (c): an edit of a note the baseline vouches for (the store unchanged) warns nothing', run: async () => {
      const { root, mount, warns, sync } = await fixture();
      const cur = await readFile(join(mount, 'global', 'testing.md'), 'utf8');
      await writeFile(join(mount, 'global', 'testing.md'), cur.replace(/T1\n$/, 'T2\n'));
      const r = await sync();
      assert.deepEqual(refs(r.modified), ['global/testing']);
      assert.match((await readMemory(root, GLOBAL_SCOPE, 'testing')).body, /T2/);
      assert.deepEqual(warns, []);
    } },
    { name: 'an edit lands in a full scope: a new note is refused, the edit of a stored note in the same sync is not', run: async () => {
      const { root, mount, warns, sync } = await fixture();
      const full = { ...CAPS, maxFilesPerScope: 1 };                     // the project scope holds exactly its one note, conv
      await writeFile(join(mount, 'project', 'new.md'), 'A new note.\n');
      const p = join(mount, 'project', 'conv.md');
      await writeFile(p, (await readFile(p, 'utf8')).replace(/C1\n$/, 'C2\n'));
      const r = await sync({ caps: full });
      assert.deepEqual(r.rejected.map((x) => `${x.scope}/${x.name}: ${x.reason}`), ['project/new: scope is full (1 files)']);
      assert.deepEqual(refs(r.modified), ['project/conv']);
      assert.match((await readMemory(root, scope, 'conv')).body, /C2/);
      assert.equal(await readMemory(root, scope, 'new'), null);
      assert.deepEqual(warns, []);
    } },
  ]);
});

import { readFrozenSet, writeFrozenCopies, restoreRulesCopy } from '../src/core/memory-sync.mjs';

/** A frozen set with an always-on note, a role note, a paths note, a second project note and a team note. */
async function frozenEntries() {
  const dir = join(await tmp('worca-mem-frozen-'), 'memory-loaded');
  const put = async (rel, text) => { await mkdir(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true }); await writeFile(join(dir, ...rel.split('/')), text); };
  await put('global/a.md', '---\nname: a\ndescription: Always on\n---\nRule A.\n');
  await put('global/r.md', '---\nname: r\ndescription: For reviewers\nroles: reviewer\n---\nCheck the migration order.\n');
  await put('project/p.md', '---\nname: p\ndescription: Scoped\npaths: src/**\n---\nRule P.\n');
  await put('project/q.md', '---\nname: q\ndescription: Q\n---\nRule Q.\n');
  await put('team/t.md', '---\nname: t\ndescription: Team\n---\nTeam rule.\n');
  return readFrozenSet(dir);
}
const RULE_DIRS = mountDirs({ members: [MEMBERS[0]], isWorkspace: false });
async function rulesCopy(entries) {
  const rules = join(await tmp('worca-mem-cwd-'), '.claude', 'rules', 'worca');
  await writeFrozenCopies({ entries, mount: null, rules, dirs: RULE_DIRS });
  return rules;
}
/** Every non-folder entry below `dir` (a link or other entry by its kind, never followed) and every folder. */
async function treeOf(dir) {
  const files = {}; const folders = [];
  const walk = async (rel) => {
    for (const e of await readdir(rel ? join(dir, ...rel.split('/')) : dir, { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { folders.push(p); await walk(p); }
      else files[p] = e.isFile() ? await readFile(join(dir, ...p.split('/')), 'utf8') : `<${e.isSymbolicLink() ? 'link' : 'other'}>`;
    }
  };
  await walk('');
  return { files, folders: folders.sort() };
}
const putBack = (list) => list.map((x) => `${x.rel}|${x.name}|${x.kind}`).sort();
/** The cwd a rules copy `<cwd>/.claude/rules/worca` belongs to. */
const cwdOf = (rules) => dirname(dirname(dirname(rules)));
/** Linux: memory-sync acts through `/proc/self/fd/<fd>` (Folder), elsewhere through the path (the path walk). */
const VIA_FD = process.platform === 'linux';
/** Whether an fs call's path `p` names `target`: the same string, or (Linux) a `/proc/self/fd` path to the same entry. */
const resolvesTo = (p, target) => {
  const t = String(p);
  if (t === target) return true;
  if (!t.startsWith('/proc/self/fd/')) return false;
  try { return realpathSync(t) === realpathSync(target); } catch { return false; }
};

test('restoreRulesCopy: a changed, a missing and an added note are put back and named; the copy equals a fresh render again; folders stay; the role note stays out; the .gitignore comes back unlisted', async () => {
  const entries = await frozenEntries();
  const rules = await rulesCopy(entries);
  const fresh = await rulesCopy(entries);
  const text = (path) => entries.find((e) => e.path === path).text;
  await writeFile(join(rules, 'global', 'a.md'), text('global/a.md').replace('\nRule A.', '\nRule A, edited by an engine.'));
  await rm(join(rules, 'project', 'p.md'));
  await writeFile(join(rules, 'project', 'stray.md'), 'Not in the frozen set.\n');
  await mkdir(join(rules, 'extra'));
  await writeFile(join(rules, 'extra', 'notes.md'), 'In a folder of its own.\n');
  await rm(join(rules, '.gitignore'));
  assert.deepEqual(putBack(await restoreRulesCopy({ entries, cwd: cwdOf(rules) })),
    ['extra|notes|added', 'global|a|changed', 'project|p|missing', 'project|stray|added']);
  const after = await treeOf(rules);
  assert.deepEqual(after.files, (await treeOf(fresh)).files, 'byte-equal to a fresh render');
  assert.deepEqual(after.folders, ['extra', 'global', 'project', 'team'], 'a folder is never removed');
  assert.deepEqual(await readdir(join(rules, 'extra')), [], 'but the file in it is');
  assert.equal(existsSync(join(rules, 'global', 'r.md')), false, 'the role note stays out');
  assert.equal(await readFile(join(rules, '.gitignore'), 'utf8'), '*\n');
  assert.deepEqual(await restoreRulesCopy({ entries, cwd: cwdOf(rules) }), [], 'a second call has nothing to put back');
  // A changed .gitignore comes back too, never listed (it is no note).
  await writeFile(join(rules, '.gitignore'), '!*\n');
  assert.deepEqual(await restoreRulesCopy({ entries, cwd: cwdOf(rules) }), []);
  assert.equal(await readFile(join(rules, '.gitignore'), 'utf8'), '*\n');
});

test('restoreRulesCopy: an untouched copy answers [] and writes nothing; each folder is listed once', async () => {
  const entries = await frozenEntries();
  const rules = await rulesCopy(entries);
  const inode = async (rel) => (await lstat(join(rules, ...rel.split('/')))).ino;
  const before = await Promise.all(['.gitignore', 'global/a.md', 'project/p.md', 'team/t.md'].map(inode));
  let listings = 0;
  assert.deepEqual(await withFsHook('readdir', (real) => async function (...a) { listings++; return real.call(this, ...a); },
    () => restoreRulesCopy({ entries, cwd: cwdOf(rules) })), []);
  assert.equal(listings, 4, 'the copy, global, project and team: one listing each');
  assert.deepEqual(await Promise.all(['.gitignore', 'global/a.md', 'project/p.md', 'team/t.md'].map(inode)), before, 'no file was replaced');
});

test('restoreRulesCopy: a link where a note belongs becomes a regular file (changed); a link elsewhere, a folder swapped for a link, are unlinked; nothing outside the copy is touched', async () => {
  if (process.platform === 'win32') return;                               // a symlink needs a privilege there
  const entries = await frozenEntries();
  const rules = await rulesCopy(entries);
  const fresh = await rulesCopy(entries);
  const outside = await tmp('worca-mem-outside-');
  const aText = entries.find((e) => e.path === 'global/a.md').text;
  await writeFile(join(outside, 'a.md'), aText);                           // the same bytes: a link is still a change
  await rm(join(rules, 'global', 'a.md'));
  await symlink(join(outside, 'a.md'), join(rules, 'global', 'a.md'));
  await writeFile(join(outside, 'loot.md'), 'Outside.\n');
  await symlink(join(outside, 'loot.md'), join(rules, 'project', 'loot.md'));
  await mkdir(join(outside, 'team'));
  await writeFile(join(outside, 'team', 't.md'), 'Not the team rule.\n');
  await rm(join(rules, 'team'), { recursive: true });
  await symlink(join(outside, 'team'), join(rules, 'team'));
  assert.deepEqual(putBack(await restoreRulesCopy({ entries, cwd: cwdOf(rules) })),
    ['global|a|changed', 'project|loot|added', 'team|t|missing', '|team|added']);
  assert.equal((await lstat(join(rules, 'global', 'a.md'))).isFile(), true, 'a regular file, not the link');
  assert.equal((await lstat(join(rules, 'team'))).isDirectory(), true, 'a real folder again');
  assert.deepEqual((await treeOf(rules)).files, (await treeOf(fresh)).files);
  assert.deepEqual((await treeOf(outside)).files, { 'a.md': aText, 'loot.md': 'Outside.\n', 'team/t.md': 'Not the team rule.\n' }, 'nothing outside the copy changed');
});

test('restoreRulesCopy: a folder from the cwd down to the copy that is no real folder (the copy a file; .claude/rules or .claude a link) throws and touches nothing, the link target included', async () => {
  const entries = await frozenEntries();
  const fileCase = await tmp('worca-mem-cwd-');
  await mkdir(join(fileCase, '.claude', 'rules'), { recursive: true });
  await writeFile(join(fileCase, '.claude', 'rules', 'worca'), 'x');
  await assert.rejects(restoreRulesCopy({ entries, cwd: fileCase }), { code: 'ENOTDIR' });
  assert.equal(await readFile(join(fileCase, '.claude', 'rules', 'worca'), 'utf8'), 'x');
  if (noLinks) return;
  for (const linked of [['.claude', 'rules'], ['.claude']]) {
    const cwd = await tmp('worca-mem-cwd-');
    const target = await tmp('worca-mem-victim-');
    const copy = join(target, ...['.claude', 'rules', 'worca'].slice(linked.length));   // where the link makes the copy
    await mkdir(join(copy, 'global'), { recursive: true });
    await writeFile(join(copy, 'keep.md'), 'A server-only file.\n');
    await writeFile(join(copy, 'settings.json'), '{}\n');
    await writeFile(join(copy, 'global', 'a.md'), 'Not the frozen text.\n');
    const before = await treeOf(target);
    await mkdir(join(cwd, ...linked.slice(0, -1)), { recursive: true });
    await symlink(target, join(cwd, ...linked));
    await assert.rejects(restoreRulesCopy({ entries, cwd }), { code: 'ENOTDIR' }, linked.join('/'));
    assert.deepEqual(await treeOf(target), before, `${linked.join('/')} a link: nothing under its target is unlinked or written`);
  }
});

test('restoreRulesCopy: two calls on one copy run one after the other: the first puts back, the second finds nothing', async () => {
  const entries = await frozenEntries();
  const rules = await rulesCopy(entries);
  const fresh = await rulesCopy(entries);
  await writeFile(join(rules, 'global', 'a.md'), 'Edited by an engine.\n');
  await writeFile(join(rules, 'project', 'stray.md'), 'Not in the frozen set.\n');
  await rm(join(rules, 'team', 't.md'));
  const [first, second] = await Promise.all([restoreRulesCopy({ entries, cwd: cwdOf(rules) }), restoreRulesCopy({ entries, cwd: cwdOf(rules) })]);
  assert.deepEqual(putBack(first), ['global|a|changed', 'project|stray|added', 'team|t|missing']);
  assert.deepEqual(second, [], 'the second call saw the copy the first one put back');
  assert.deepEqual((await treeOf(rules)).files, (await treeOf(fresh)).files);
});

// ── links, a refused write-back and a failed deletion (review of cycle 1) ───
import fs, { readFileSync, realpathSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { rename, chmod } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import { tmpDir } from './helpers/tmp.mjs';

/** Run `fn` with `fs.promises[name]` replaced by `wrap(real)`: the modules' named imports of node:fs/promises follow the
 *  CommonJS object after syncBuiltinESMExports. Put back in every case. */
async function withFsHook(name, wrap, fn) {
  const real = fs.promises[name];
  fs.promises[name] = wrap(real);
  syncBuiltinESMExports();
  try { return await fn(); } finally { fs.promises[name] = real; syncBuiltinESMExports(); }
}
const noLinks = process.platform === 'win32';                                // a symlink needs a privilege there
const noModes = process.platform === 'win32' || process.getuid?.() === 0;    // root and Windows ignore a folder's mode
const missingDir = (rel) => `memory: mount dir ${rel} is missing; skipped this sync (nothing deleted)`;

test('syncBack C8: the writable copy, or a folder above a scope folder, swapped for a link is skipped: nothing imported through it, nothing deleted, the link target untouched', async () => {
  if (noLinks) return;
  await checkRows([
    { name: 'the writable copy itself is a link', run: async () => {
      const { root, mount, m, warns, sync } = await fixture();
      const elsewhere = await tmp('worca-mem-elsewhere-');
      await rename(mount, join(elsewhere, 'memory'));                         // the real copy, moved: its folders are real
      await writeFile(join(elsewhere, 'memory', 'global', 'planted.md'), 'Another folder\'s note.\n');
      await rm(join(elsewhere, 'memory', 'project', 'conv.md'));
      await symlink(join(elsewhere, 'memory'), mount);
      const before = await treeOf(elsewhere);
      const r = await sync();
      assert.deepEqual([r.added, r.modified, r.deleted, r.rejected], [[], [], [], []]);
      assert.equal(await readMemory(root, GLOBAL_SCOPE, 'planted'), null, 'nothing imported through the link');
      assert.ok(await readMemory(root, projectScope('beta-2222bbbb'), 'conv'), 'nothing deleted');
      assert.deepEqual(r.baseline, m.baseline, 'the baseline is kept for the next sync');
      assert.deepEqual(await treeOf(elsewhere), before, 'the link target is never written');
      assert.deepEqual(warns, [missingDir('global'), missingDir('project')]);
    } },
    { name: 'a workspace run\'s projects/ folder is a link', run: async () => {
      const root = await tmp('worca-mem-root-');
      const mount = join(await tmp(), 'memory');
      const d = mountDirs({ members: MEMBERS, isWorkspace: true });
      const m = await mountMemory({ root, mount, dirs: d });
      const elsewhere = await tmp('worca-mem-elsewhere-');
      await rename(join(mount, 'projects'), join(elsewhere, 'projects'));
      await writeFile(join(elsewhere, 'projects', 'alpha-1111aaaa', 'planted.md'), 'Another folder\'s note.\n');
      await symlink(join(elsewhere, 'projects'), join(mount, 'projects'));
      const warns = [];
      const r = await syncBack({ root, mount, dirs: d, baseline: m.baseline, source: 'run:p1', now: NOW, caps: CAPS, onWarn: (w) => warns.push(w) });
      assert.deepEqual(r.added, []);
      assert.equal(await readMemory(root, projectScope('alpha-1111aaaa'), 'planted'), null, 'nothing imported through the link');
      assert.deepEqual(warns, [missingDir('projects/alpha-1111aaaa'), missingDir('projects/beta-2222bbbb')]);
    } },
  ]);
});

test('syncBack: a writable copy the server cannot look into is skipped like a missing scope folder: no throw, nothing deleted', async () => {
  if (noModes) return;
  const { root, mount, m, warns, sync } = await fixture();
  await chmod(mount, 0o000);
  let r;
  try { r = await sync(); } finally { await chmod(mount, 0o755); }
  assert.deepEqual([r.added, r.modified, r.deleted, r.rejected], [[], [], [], []]);
  assert.ok(await readMemory(root, projectScope('beta-2222bbbb'), 'conv'), 'nothing deleted');
  assert.deepEqual(r.baseline, m.baseline);
  assert.deepEqual(warns, [missingDir('global'), missingDir('project')]);
});

test('syncBack C8: a note swapped for a link or a FIFO after the listing is never read through (a FIFO with a writer never holds the sync); a note rewritten after the listing waits for the next sync', async () => {
  if (noLinks) return;
  await checkRows([
    { name: 'swapped for a link', run: async () => {
      const { root, mount, warns, sync } = await fixture();
      const canary = join(await tmp('worca-mem-canary-'), 'secret.md');
      await writeFile(canary, 'A server-only file.\n');
      const p = join(mount, 'global', 'swap.md');
      await writeFile(p, 'The agent\'s note.\n');
      let once = true;
      const r = await withFsHook('readFile', (real) => async function (file, ...a) {
        const out = await real.call(this, file, ...a);
        if (once && resolvesTo(file, p)) { once = false; await rm(p); await symlink(canary, p); }
        return out;
      }, () => sync());
      assert.ok(!once, 'precondition: the listing read the note');
      assert.deepEqual([r.added, r.modified, r.rejected], [[], [], []]);
      assert.equal(await readMemory(root, GLOBAL_SCOPE, 'swap'), null, 'the link target never reaches the store');
      assert.equal(await readFile(canary, 'utf8'), 'A server-only file.\n', 'and is never written');
      assert.equal(warns.length, 1, warns.join('\n'));
      assert.match(warns[0], /global\/swap\.md/);
    } },
    { name: 'swapped for a FIFO with a writer held open', run: async () => {
      const { root, mount, warns, sync } = await fixture();
      const p = join(mount, 'global', 'pipe.md');
      await writeFile(p, 'The agent\'s note.\n');
      let fd = null;
      let settled = false;
      const run = withFsHook('readFile', (real) => async function (file, ...a) {
        const out = await real.call(this, file, ...a);
        if (fd === null && resolvesTo(file, p)) {
          await rm(p);
          assert.equal(spawnSync('mkfifo', [p]).status, 0, 'mkfifo');
          fd = fs.openSync(p, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);   // a writer: a plain read of it would wait
        }
        return out;
      }, () => sync()).finally(() => { settled = true; });
      try {
        for (let i = 0; i < 60 && !settled; i++) await new Promise((res) => setTimeout(res, 50));
        assert.ok(fd !== null, 'precondition: the listing read the note');
        assert.ok(settled, 'the sync never waits on the FIFO (it holds the store lock)');
        const r = await run;
        assert.deepEqual([r.added, r.modified, r.rejected], [[], [], []]);
        assert.equal(await readMemory(root, GLOBAL_SCOPE, 'pipe'), null);
        assert.deepEqual(warns, ['memory: cannot read global/pipe.md: EINVAL; skipped this sync']);
      } finally { if (fd !== null) fs.closeSync(fd); await run.catch(() => {}); }
    } },
    { name: 'rewritten after the listing', run: async () => {
      const { root, mount, warns, sync } = await fixture();
      const p = join(mount, 'global', 'late.md');
      await writeFile(p, 'First text.\n');
      let once = true;
      const r1 = await withFsHook('readFile', (real) => async function (file, ...a) {
        const out = await real.call(this, file, ...a);
        if (once && resolvesTo(file, p)) { once = false; await writeFile(p, 'Second text.\n'); }
        return out;
      }, () => sync());
      assert.ok(!once, 'precondition: the listing read the note');
      assert.deepEqual(r1.added, []);
      assert.equal(await readMemory(root, GLOBAL_SCOPE, 'late'), null, 'not stored this sync');
      assert.equal('global/late.md' in r1.baseline, false);
      assert.deepEqual(warns, ['memory: global/late.md changed while it was synced; skipped this sync']);
      const r2 = await sync({ baseline: r1.baseline });
      assert.deepEqual(refs(r2.added), ['global/late']);
      assert.match((await readMemory(root, GLOBAL_SCOPE, 'late')).body, /Second text\./);
    } },
  ]);
});

test('syncBack C8: a scope folder swapped for a link mid-sync — just before its listing, or right after the store took a note — is never imported from, reported, written into or read as deleted; the next scope still syncs', async () => {
  if (noLinks) return;
  const swappedDir = (rel) => `memory: mount dir ${rel} changed while it was synced; the rest of it waits for the next sync (nothing deleted)`;
  /** Move `<mount>/<rel>` to a new folder and put a link to `victim` in its place; answers the moved folder. */
  const swap = async (mount, rel, victim) => {
    const away = join(await tmp('worca-mem-away-'), rel);
    await rename(join(mount, rel), away);
    await symlink(victim, join(mount, rel));
    return away;
  };
  await checkRows([
    { name: 'just before its listing', run: async () => {
      const { root, mount, m, warns, sync } = await fixture();
      const victim = await tmp('worca-mem-victim-');
      await writeFile(join(victim, 'planted.md'), 'Another folder\'s note.\n');
      await writeFile(join(victim, 'bad name.md'), 'Another folder\'s file.\n');
      const before = await treeOf(victim);
      let armed = true;
      const r = await withFsHook('readdir', (real) => async function (p, ...a) {
        if (armed && resolvesTo(p, join(mount, 'project'))) { armed = false; await swap(mount, 'project', victim); }
        return real.call(this, p, ...a);
      }, () => sync());
      assert.ok(!armed, 'precondition: the listing ran');
      assert.deepEqual([r.added, r.modified, r.deleted, r.rejected], [[], [], [], []], 'nothing imported, refused or deleted');
      assert.ok(await readMemory(root, projectScope('beta-2222bbbb'), 'conv'), 'the project note stays in the store');
      assert.equal(await readMemory(root, projectScope('beta-2222bbbb'), 'planted'), null);
      assert.equal(r.baseline['project/conv.md'], m.baseline['project/conv.md']);
      assert.deepEqual(await treeOf(victim), before);
      assert.deepEqual(warns, [swappedDir('project')]);
    } },
    { name: 'right after the store took a note (the write-back the review of cycle 2 probed)', run: async () => {
      const { root, mount, warns, sync } = await fixture();
      const victim = await tmp('worca-mem-victim-');
      await writeFile(join(victim, 'CLAUDE.md'), 'The server user\'s own instructions.\n');
      await writeFile(join(mount, 'global', 'CLAUDE.md'), 'No frontmatter: the store repairs it.\n');
      await writeFile(join(mount, 'project', 'after.md'), 'In the next scope.\n');
      const before = await treeOf(victim);
      let away = null;
      const r1 = await withFsHook('rename', (real) => async function (src, dest, ...a) {
        const out = await real.call(this, src, dest, ...a);
        if (!away && String(dest) === join(root, 'global', 'CLAUDE.md')) away = await swap(mount, 'global', victim);
        return out;
      }, () => sync());
      assert.ok(away, 'precondition: the store took the note');
      assert.deepEqual([refs(r1.added), r1.deleted], [['global/CLAUDE', 'project/after'], []], 'stored and reported; the next scope synced; nothing read as deleted');
      assert.ok(await readMemory(root, GLOBAL_SCOPE, 'testing'), 'the note after it in the swapped folder stays in the store');
      assert.deepEqual(await treeOf(victim), before, 'nothing written into the link target');
      assert.deepEqual(warns, []);
      await rm(join(mount, 'global'));                                       // the link; the real folder comes back
      await rename(away, join(mount, 'global'));
      const stored = (await readMemory(root, GLOBAL_SCOPE, 'CLAUDE')).text;
      const r2 = await sync({ baseline: r1.baseline, now: '2026-09-09T12:00:00.000Z' });
      assert.deepEqual([r2.added, r2.modified, r2.deleted], [[], [], []], 'the next sync writes the stored note no more');
      assert.equal((await readMemory(root, GLOBAL_SCOPE, 'CLAUDE')).text, stored);
    } },
    { name: 'linked for the listing and the reads, real only while its chain is checked (Linux: read through the handle)', run: async () => {
      if (!VIA_FD) return;                                                 // the path walk is accepted off Linux (no agent isolation there)
      const { root, mount, m, warns, sync } = await fixture();
      const victim = await tmp('worca-mem-victim-');
      await writeFile(join(victim, 'planted.md'), 'Another folder\'s note.\n');
      const dir = join(mount, 'project');
      const away = join(await tmp('worca-mem-away-'), 'project');
      // Sync fs calls: the hooks below wrap fs.promises only, so the swaps never re-enter them.
      const toLink = async () => { fs.renameSync(dir, away); fs.symlinkSync(victim, dir); };
      const toReal = async () => { fs.unlinkSync(dir); fs.renameSync(away, dir); };
      let linked = false;
      const r = await withFsHook('readdir', (realDir) => async function (p, ...a) {
        if (!linked && resolvesTo(p, dir)) { linked = true; await toLink(); }
        return realDir.call(this, p, ...a);
      }, () => withFsHook('lstat', (realLstat) => async function (p, ...a) {
        if (!linked || String(p) !== dir) return realLstat.call(this, p, ...a);
        await toReal();                                                    // the chain check sees the real folder
        try { return await realLstat.call(this, p, ...a); } finally { await toLink(); }
      }, () => sync()));
      if (linked) await toReal();
      assert.ok(linked, 'precondition: the listing ran');
      assert.deepEqual([r.added, r.modified, r.deleted, r.rejected], [[], [], [], []], 'nothing imported or deleted');
      assert.equal(await readMemory(root, projectScope('beta-2222bbbb'), 'planted'), null);
      assert.equal(r.baseline['project/conv.md'], m.baseline['project/conv.md']);
      assert.deepEqual(warns, []);
    } },
  ]);
});

test('syncBack never writes into the writable copy: a note the store repaired keeps the run\'s bytes there, baselined stored:<mountHash>:<storeHash>; a later sync writes nothing; a later edit lands unwarned; an emptied note mirrors', async () => {
  const { root, mount, warns, sync } = await fixture();
  const p = join(mount, 'global', 'plain.md');
  await writeFile(p, 'Written by the agent.\n');                           // no frontmatter: the store repairs it
  const ino = (await lstat(p)).ino;
  const r1 = await sync();
  assert.deepEqual([refs(r1.added), r1.rejected], [['global/plain'], []]);
  const stored = await readMemory(root, GLOBAL_SCOPE, 'plain');
  assert.notEqual(stored.text, 'Written by the agent.\n', 'precondition: the store repaired the note');
  assert.equal(await readFile(p, 'utf8'), 'Written by the agent.\n', 'the writable copy keeps the run\'s bytes');
  assert.equal((await lstat(p)).ino, ino, 'its file is never replaced');
  assert.equal(r1.baseline['global/plain.md'], `stored:${hashText('Written by the agent.\n')}:${syncHash(stored.text)}`);
  const state = await readScopeState(root, GLOBAL_SCOPE);
  const snaps = (await listSnapshots(root, GLOBAL_SCOPE)).length;
  const r2 = await sync({ baseline: r1.baseline, now: '2026-09-09T12:00:00.000Z' });
  assert.deepEqual([r2.added, r2.modified, r2.deleted, r2.rejected], [[], [], [], []], 'a later sync writes nothing');
  assert.equal((await readMemory(root, GLOBAL_SCOPE, 'plain')).text, stored.text, 'no new updated stamp');
  assert.deepEqual(await readScopeState(root, GLOBAL_SCOPE), state, 'no write counted');
  assert.equal((await listSnapshots(root, GLOBAL_SCOPE)).length, snaps, 'no snapshot');
  await writeFile(p, 'Edited by the agent.\n');
  const r3 = await sync({ baseline: r2.baseline, now: '2026-09-09T13:00:00.000Z' });
  assert.deepEqual(refs(r3.modified), ['global/plain']);
  assert.match((await readMemory(root, GLOBAL_SCOPE, 'plain')).body, /Edited by the agent\./);
  assert.deepEqual(warns, [], 'the marker vouches for the store\'s copy: no "changed in the store" warning');
  await writeFile(p, '');                                                  // emptied: a deletion (B19)
  const r4 = await sync({ baseline: r3.baseline, now: '2026-09-09T14:00:00.000Z' });
  assert.deepEqual(refs(r4.deleted), ['global/plain'], 'the store holds what the run wrote: its deletion mirrors');
});

test('syncBack: a store deletion that fails is warned and tried again by the next sync; the rest of the sync goes on, and a later deletion in that scope still takes its snapshot first', async () => {
  const root = await tmp('worca-mem-root-');
  const mount = join(await tmp(), 'memory');
  for (const n of ['a', 'b']) await writeMemory(root, GLOBAL_SCOPE, n, `Note ${n}.\n`, { source: 'user', now: NOW, caps: CAPS });
  const d = mountDirs({ members: [MEMBERS[0]], isWorkspace: false });
  const m = await mountMemory({ root, mount, dirs: d });
  for (const n of ['a', 'b']) await writeFile(join(mount, 'global', `${n}.md`), '');   // both emptied: two deletions (B19)
  await writeFile(join(mount, 'project', 'new.md'), 'Added in the same execution.\n');
  const textB = (await readMemory(root, GLOBAL_SCOPE, 'b')).text;
  const warns = [];
  const sync = (baseline) => syncBack({ root, mount, dirs: d, baseline, source: 'run:p1', now: '2026-09-09T11:00:00.000Z', caps: CAPS, onWarn: (w) => warns.push(w) });
  let failOnce = true;
  const r1 = await withFsHook('cp', (real) => async function (src, dest, ...a) {
    if (failOnce && String(dest).includes(`${sep}.history${sep}`)) { failOnce = false; throw Object.assign(new Error('ENOSPC: injected'), { code: 'ENOSPC' }); }
    return real.call(this, src, dest, ...a);
  }, () => sync(m.baseline));
  assert.ok(!failOnce, 'precondition: the first snapshot failed');
  assert.deepEqual([refs(r1.deleted), refs(r1.added)], [['global/b'], ['project/new']], 'a kept, b deleted, the next scope synced');
  assert.ok(await readMemory(root, GLOBAL_SCOPE, 'a'), 'a stays in the store');
  assert.equal(r1.baseline['global/a.md'], m.baseline['global/a.md'], 'its key is kept: the next sync tries again');
  assert.equal(warns.length, 1, warns.join('\n'));
  assert.match(warns[0], /^memory: global\/a\.md was deleted by the run, but the store could not remove it \(ENOSPC\)/);
  const held = (await listSnapshots(root, GLOBAL_SCOPE)).filter((s) => s.files.includes('b.md'));
  assert.ok(held.some((s) => readFileSync(join(s.dir, 'b.md'), 'utf8') === textB), 'b left the store only after a snapshot held it');
  const r2 = await sync(r1.baseline);
  assert.deepEqual(refs(r2.deleted), ['global/a']);
  assert.equal(await readMemory(root, GLOBAL_SCOPE, 'a'), null);
});

test('restoreRulesCopy: a folder swapped for a link during the walk: nothing under the link target is unlinked or written; the next call puts the copy back', async () => {
  if (noLinks) return;
  /** Swap the copy's `project` folder for a link to a victim folder right after `listed` is listed. */
  const swapRow = (listedRel, expectErrors) => async () => {
    const entries = await frozenEntries();
    const rules = await rulesCopy(entries);
    const fresh = await rulesCopy(entries);
    await writeFile(join(rules, 'project', 'stray.md'), 'Added in the read-only copy.\n');
    const victim = await tmp('worca-mem-victim-');
    await writeFile(join(victim, 'q.md'), 'The victim\'s own q.\n');
    await writeFile(join(victim, 'stray.md'), 'A server-only file.\n');
    await writeFile(join(victim, 'keep.md'), 'Another server-only file.\n');
    const before = await treeOf(victim);
    const away = await tmp('worca-mem-away-');
    const listed = listedRel ? join(rules, listedRel) : rules;
    let armed = true;
    const errors = [];
    const first = await withFsHook('readdir', (real) => async function (p, ...a) {
      const out = await real.call(this, p, ...a);
      if (armed && resolvesTo(p, listed)) {
        armed = false;
        await rename(join(rules, 'project'), join(away, 'project'));
        await symlink(victim, join(rules, 'project'));
      }
      return out;
    }, () => restoreRulesCopy({ entries, cwd: cwdOf(rules), onError: (p) => errors.push(p) }));
    assert.ok(!armed, 'precondition: the walk listed the folder');
    assert.deepEqual(await treeOf(victim), before, 'nothing in the link target was unlinked or written');
    assert.deepEqual(first, [], 'nothing could be put back under the link');
    assert.deepEqual(errors.sort(), expectErrors(rules).sort(), 'each skipped entry is reported');
    assert.deepEqual(putBack(await restoreRulesCopy({ entries, cwd: cwdOf(rules) })), ['project|p|missing', 'project|q|missing', '|project|added']);
    assert.deepEqual((await treeOf(rules)).files, (await treeOf(fresh)).files);
    assert.deepEqual(await treeOf(victim), before);
  };
  await checkRows([
    { name: 'swapped after the copy\'s root is listed: the folder is never entered', run: swapRow('', (rules) => [join(rules, 'project')]) },
    // Linux reads the notes through the folder's own handle (still intact), elsewhere through the path (the victim's).
    { name: 'swapped after the folder itself is listed: nothing is unlinked or written through it', run: swapRow('project', (rules) => [join(rules, 'project', 'stray.md'),
      ...(VIA_FD ? [] : [join(rules, 'project', 'p.md'), join(rules, 'project', 'q.md')])]) },
  ]);
});

test('restoreRulesCopy: .claude/rules swapped for a link after the copy was reached, or a folder swapped while a folder in a note\'s place is removed, while a missing folder is made, or a link planted at a temp name: nothing outside the copy is unlinked, made or written', async () => {
  if (noLinks) return;
  /** A target that looks like a copy, to be put where `.claude/rules` was: a stray, server files, a changed note. */
  const victimRules = async () => {
    const v = await tmp('worca-mem-victim-');
    await mkdir(join(v, 'worca', '.worca-cc'), { recursive: true });
    await mkdir(join(v, 'worca', 'global'));
    await writeFile(join(v, 'worca', '.worca-cc', 'worca-cc.db'), 'The server\'s database.\n');
    await writeFile(join(v, 'worca', 'keep.md'), 'A server-only file.\n');
    await writeFile(join(v, 'worca', 'settings.json'), '{}\n');
    await writeFile(join(v, 'worca', 'global', 'a.md'), 'Not the frozen text.\n');
    return v;
  };
  /** Move `<cwd>/.claude/rules` aside and link `victim` in its place; answers the function that puts it back. */
  const linkRules = (rules, victim, away) => {
    const at = dirname(rules);
    fs.renameSync(at, away); fs.symlinkSync(victim, at);
    return () => { fs.unlinkSync(at); fs.renameSync(away, at); };
  };
  await checkRows([
    { name: '.claude/rules swapped right after the copy was reached', run: async () => {
      const entries = await frozenEntries();
      const rules = await rulesCopy(entries);
      await writeFile(join(rules, 'project', 'stray.md'), 'Added in the read-only copy.\n');
      const victim = await victimRules();
      const before = await treeOf(victim);
      const away = join(await tmp('worca-mem-away-'), 'rules');
      let back = null;
      const errors = [];
      const first = await withFsHook('readdir', (real) => async function (p, ...a) {
        if (!back && resolvesTo(p, rules)) back = linkRules(rules, victim, away);
        return real.call(this, p, ...a);
      }, () => restoreRulesCopy({ entries, cwd: cwdOf(rules), onError: (p) => errors.push(p) }));
      assert.ok(back, 'precondition: the copy was listed');
      back();
      assert.deepEqual(await treeOf(victim), before, 'nothing under the link target was unlinked, made or written');
      assert.deepEqual(first, [], 'nothing was put back');
      assert.ok(errors.length > 0, 'each entry it could not put back is reported');
      assert.deepEqual(putBack(await restoreRulesCopy({ entries, cwd: cwdOf(rules) })), ['project|stray|added'], 'the next call puts the copy back');
    } },
    { name: '.claude/rules linked for the listing and each unlink, real only while its chain is checked (Linux: the handle)', run: async () => {
      if (!VIA_FD) return;                                                 // the path walk is accepted off Linux (no agent isolation there)
      const entries = await frozenEntries();
      const rules = await rulesCopy(entries);
      await writeFile(join(rules, 'project', 'stray.md'), 'Added in the read-only copy.\n');
      const victim = await victimRules();
      const before = await treeOf(victim);
      const away = join(await tmp('worca-mem-away-'), 'rules');
      let listed = false;
      const out = await withFsHook('readdir', (realDir) => async function (p, ...a) {
        if (listed || !resolvesTo(p, rules)) return realDir.call(this, p, ...a);
        listed = true;
        const back = linkRules(rules, victim, away);
        try { return await realDir.call(this, p, ...a); } finally { back(); }
      }, () => withFsHook('unlink', (realUnlink) => async function (p, ...a) {
        if (!listed) return realUnlink.call(this, p, ...a);
        const back = linkRules(rules, victim, away);
        try { return await realUnlink.call(this, p, ...a); } finally { back(); }
      }, () => restoreRulesCopy({ entries, cwd: cwdOf(rules) })));
      assert.ok(listed, 'precondition: the copy was listed');
      assert.deepEqual(await treeOf(victim), before, 'nothing under the link target was unlinked');
      assert.deepEqual(putBack(out), ['project|stray|added'], 'the copy\'s own stray goes');
    } },
    ...[['with a file in it', true], ['empty', false]].map(([kind, withFile]) => ({ name: `global swapped while a folder in a note's place (${kind}) is removed`, run: async () => {
      const entries = await frozenEntries();
      const rules = await rulesCopy(entries);
      await rm(join(rules, 'global', 'a.md'));
      await mkdir(join(rules, 'global', 'a.md'));
      if (withFile) await writeFile(join(rules, 'global', 'a.md', 'x.md'), 'Inside the folder.\n');
      const victim = await tmp('worca-mem-victim-');                        // what the link makes `global`
      await mkdir(join(victim, 'a.md'));
      if (withFile) await writeFile(join(victim, 'a.md', 'x.md'), 'A server-only file.\n');
      const before = await treeOf(victim);
      const away = join(await tmp('worca-mem-away-'), 'global');
      let swapped = false;
      const errors = [];
      const first = await withFsHook('readdir', (real) => async function (p, ...a) {
        const res = await real.call(this, p, ...a);
        if (!swapped && resolvesTo(p, join(rules, 'global', 'a.md'))) {
          swapped = true;
          fs.renameSync(join(rules, 'global'), away); fs.symlinkSync(victim, join(rules, 'global'));
        }
        return res;
      }, () => restoreRulesCopy({ entries, cwd: cwdOf(rules), onError: (p, err) => errors.push(`${p}: ${err.code}`) }));
      assert.ok(swapped, 'precondition: the folder in the note\'s place was listed');
      assert.deepEqual(await treeOf(victim), before, 'nothing under the link target was unlinked or removed');
      assert.deepEqual(first, []);
      assert.deepEqual(errors, [`${join(rules, 'global', 'a.md')}: ENOTDIR`]);
    } })),
    { name: '.claude/rules swapped while a missing folder is made (the path walk)', run: async () => {
      if (VIA_FD) return;                                                  // Linux makes a folder through its parent's handle
      const entries = await frozenEntries();
      const rules = await rulesCopy(entries);
      await rm(join(rules, 'team'), { recursive: true });
      const victim = await victimRules();
      const before = await treeOf(victim);
      const away = join(await tmp('worca-mem-away-'), 'rules');
      let back = null;
      const errors = [];
      await withFsHook('lstat', (real) => async function (p, ...a) {
        if (!back && String(p) === join(rules, 'team')) back = linkRules(rules, victim, away);
        return real.call(this, p, ...a);
      }, () => restoreRulesCopy({ entries, cwd: cwdOf(rules), onError: (p, err) => errors.push(`${p}: ${err.code}`) }));
      assert.ok(back, 'precondition: the missing folder was looked up');
      back();
      assert.deepEqual(await treeOf(victim), before, 'no folder made under the link target');
      assert.deepEqual(errors, [`${join(rules, 'team')}: ENOTDIR`]);
    } },
    { name: 'a link planted at a note\'s temp name', run: async () => {
      const entries = await frozenEntries();
      const rules = await rulesCopy(entries);
      await writeFile(join(rules, 'global', 'a.md'), 'Edited by an engine.\n');
      const canary = join(await tmp('worca-mem-canary-'), 'secret.md');
      await writeFile(canary, 'A server-only file.\n');
      let planted = false;
      const errors = [];
      const first = await withFsHook('writeFile', (real) => async function (p, ...a) {
        if (!planted && /a\.md\.tmp-/.test(String(p))) { planted = true; fs.symlinkSync(canary, String(p)); }
        return real.call(this, p, ...a);
      }, () => restoreRulesCopy({ entries, cwd: cwdOf(rules), onError: (p, err) => errors.push(`${p}: ${err.code}`) }));
      assert.ok(planted, 'precondition: the put-back wrote a temp file');
      assert.equal(await readFile(canary, 'utf8'), 'A server-only file.\n', 'never written through the link');
      assert.deepEqual(first, []);
      assert.deepEqual(errors, [`${join(rules, 'global', 'a.md')}: EEXIST`]);
      assert.deepEqual(await readdir(join(rules, 'global')), ['a.md'], 'the planted temp is gone');
      assert.deepEqual(putBack(await restoreRulesCopy({ entries, cwd: cwdOf(rules) })), ['global|a|changed'], 'the next call puts it back');
    } },
  ]);
});

test('restoreRulesCopy: a folder where a frozen note belongs is replaced by the note, and every note after it is still checked; a copy that is gone is made again', async () => {
  await checkRows([
    { name: 'a folder in a note\'s place', run: async () => {
      const entries = await frozenEntries();
      const rules = await rulesCopy(entries);
      const fresh = await rulesCopy(entries);
      await rm(join(rules, 'global', 'a.md'));
      await mkdir(join(rules, 'global', 'a.md', 'deeper'), { recursive: true });
      await writeFile(join(rules, 'global', 'a.md', 'deeper', 'x.md'), 'Inside the folder.\n');
      await writeFile(join(rules, 'project', 'q.md'), 'Edited by an engine.\n');
      assert.deepEqual(putBack(await restoreRulesCopy({ entries, cwd: cwdOf(rules) })), ['global|a|changed', 'project|q|changed']);
      assert.deepEqual(await treeOf(rules), await treeOf(fresh), 'files and folders as a fresh render');
    } },
    { name: 'a copy that is gone (an agent\'s git clean -fdx)', run: async () => {
      const entries = await frozenEntries();
      const rules = await rulesCopy(entries);
      const fresh = await rulesCopy(entries);
      await rm(dirname(dirname(rules)), { recursive: true });                // the whole .claude folder
      assert.deepEqual(putBack(await restoreRulesCopy({ entries, cwd: cwdOf(rules) })), ['global|a|missing', 'project|p|missing', 'project|q|missing', 'team|t|missing']);
      assert.deepEqual(await treeOf(rules), await treeOf(fresh));
    } },
  ]);
});
