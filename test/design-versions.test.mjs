// test/design-versions.test.mjs
// Design P5 Task 10: versions as plain copies of work/ (dot entries and symlinks skipped, the last 20 kept), restore
// that brings the source back, clears stale questions, keeps the kit and is itself a new version, and the restore
// route on the receipt: 400 on a bad n or round, 409 while a build is live, a system notice row, a frame, no AI turn.
// One in-process server on the mock engine (test/helpers/design-chat-boot.mjs); its temp home serves the store rows.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { bootDesignChat } from './helpers/design-chat-boot.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const { call, openWs, waitFrame, mod } = await bootDesignChat(after);
// After the boot, so these open the boot's WORCA_HOME.
const { createDesign, getDesign } = await import('../src/core/design/store.mjs');
const { designDir, designWorkDir, distDir } = await import('../src/core/design/paths.mjs');
const { copyLatestVersionInto, listVersions, restoreVersion, snapshotVersion } = await import('../src/core/design/versions.mjs');
const seed = (over) => { const d = createDesign({ kind: 'web', title: 'V' }, { by: 'local' }); const w = designWorkDir(d.id);
  mkdirSync(join(w, 'sections/hero'), { recursive: true }); mkdirSync(join(w, '.kit'), { recursive: true }); mkdirSync(join(w, '.asks'), { recursive: true });
  writeFileSync(join(w, 'plan.json'), JSON.stringify({ v: 1, kind: 'web', title: 'T', canvas: { w: 1440 }, notes: '', sections: [{ id: 'hero', job: 'Hero', brief: 'b', parts: ['html'], estHeight: 600 }] }));
  writeFileSync(join(w, 'shell.html'), '<!doctype html><html><head><!--worca:head--></head><body><!--worca:sections--><!--worca:foot--></body></html>');
  writeFileSync(join(w, 'sections/hero/index.html'), '<div data-section="hero">one</div>');
  writeFileSync(join(w, '.kit/CONTRACT.md'), 'kit'); writeFileSync(join(w, '.crew.json'), '[]'); writeFileSync(join(w, '.asks/a_00000000.json'), '{}');
  return { d, w }; };

test('a snapshot copies the source, skips dot entries and bumps the version', async () => {
  const { d } = seed();
  assert.equal(await snapshotVersion({ designId: d.id }), 1);
  assert.equal(getDesign(d.id).version, 1);
  const v = join(designDir(d.id), 'versions/1');
  assert.equal(readFileSync(join(v, 'sections/hero/index.html'), 'utf8'), '<div data-section="hero">one</div>');
  for (const hidden of ['.kit', '.crew.json', '.asks']) assert.equal(existsSync(join(v, hidden)), false, hidden);
});
test('P8: a snapshot skips dot entries at every depth: a builder read bundle, its questions, an engine folder', async () => {
  const { d, w } = seed();
  for (const dot of ['.ctx', '.asks', '.gemini']) {
    mkdirSync(join(w, 'sections/hero', dot), { recursive: true });
    writeFileSync(join(w, 'sections/hero', dot, 'x.json'), '{}');
  }
  const v = join(designDir(d.id), `versions/${await snapshotVersion({ designId: d.id })}`);
  assert.equal(readFileSync(join(v, 'sections/hero/index.html'), 'utf8'), '<div data-section="hero">one</div>');
  for (const dot of ['.ctx', '.asks', '.gemini']) assert.equal(existsSync(join(v, 'sections/hero', dot)), false, dot);
});
test('only the last 20 are kept', async () => {
  const { d } = seed();
  for (let i = 0; i < 22; i += 1) await snapshotVersion({ designId: d.id });
  assert.deepEqual(listVersions(d.id).map((x) => x.n), Array.from({ length: 20 }, (_, i) => i + 3));
});
test('restore brings the source back, clears stale questions, keeps the kit, and is itself a new version', async () => {
  const { d, w } = seed();
  await snapshotVersion({ designId: d.id });
  writeFileSync(join(w, 'sections/hero/index.html'), '<div data-section="hero">two</div>');
  mkdirSync(join(w, 'sections/faq')); writeFileSync(join(w, 'sections/faq/index.html'), 'faq');
  await snapshotVersion({ designId: d.id });
  assert.deepEqual(await restoreVersion({ designId: d.id, n: 1 }), { version: 3, restoredFrom: 1 });
  assert.equal(readFileSync(join(w, 'sections/hero/index.html'), 'utf8'), '<div data-section="hero">one</div>');
  assert.equal(existsSync(join(w, 'sections/faq')), false);
  assert.equal(readFileSync(join(w, '.kit/CONTRACT.md'), 'utf8'), 'kit');
  assert.equal(existsSync(join(w, '.asks/a_00000000.json')), false);
  assert.equal(existsSync(join(w, '.crew.json')), false);
  assert.equal(getDesign(d.id).version, 3);
  assert.equal(getDesign(d.id).status, 'done');
  assert.match(readFileSync(join(distDir(d.id), 'index.html'), 'utf8'), /data-section="hero">one</, 'dist follows the restored source');
});
// P6 Task 5: `done` (which lets the page export) follows only a rebuilt dist/; a new design starts `empty`.
test('restore with an invalid plan leaves the status alone', async () => {
  const { d, w } = seed();
  writeFileSync(join(w, 'plan.json'), '{');
  await snapshotVersion({ designId: d.id });
  await restoreVersion({ designId: d.id, n: 1 });
  assert.equal(getDesign(d.id).status, 'empty');
});
test('restore whose assembly throws leaves the status alone', async () => {
  const { d, w } = seed();
  writeFileSync(join(w, 'shell.html'), '<p>no markers');
  await snapshotVersion({ designId: d.id });
  await restoreVersion({ designId: d.id, n: 1 });
  assert.equal(getDesign(d.id).status, 'empty');
});
test('a pruned or unknown version is a 404; a symlink is not copied', async () => {
  const { d, w } = seed();
  await assert.rejects(() => restoreVersion({ designId: d.id, n: 9 }), (e) => e.status === 404);
  try { symlinkSync(join(w, 'plan.json'), join(w, 'link.json')); } catch { return; }   // Windows without the privilege
  await snapshotVersion({ designId: d.id });
  assert.equal(existsSync(join(designDir(d.id), 'versions/1/link.json')), false);
});

/** A design made through POST /api/design (so it has its chat), its work/ seeded as `seed` seeds one, and two
 *  snapshots: versions 1 and 2. */
async function builtOnce() {
  const r = await call('POST', '/api/design', { kind: 'web', title: 'V' });
  assert.equal(r.status, 201);
  const d = r.body.design;
  cpSync(seed().w, designWorkDir(d.id), { recursive: true });
  assert.equal(await snapshotVersion({ designId: d.id }), 1);
  assert.equal(await snapshotVersion({ designId: d.id }), 2);
  return d;
}

test('restore route: 409 while a build runs, 400 on a bad n or round, notice row, frame', async () => {
  const frames = []; const ws = await openWs((f) => frames.push(f));
  const d = await builtOnce();
  assert.equal((await call('POST', `/api/design/${d.id}/versions/abc/restore`, {})).status, 400);
  assert.equal((await call('POST', `/api/design/${d.id}/versions/1/restore`, { round: 0 })).status, 400);
  assert.equal((await call('POST', `/api/design/${d.id}/versions/99/restore`, {})).status, 404);
  mod.designBuilds.live = () => [{ designId: d.id }];   // an own property over the prototype method; deleted below
  assert.deepEqual((await call('POST', `/api/design/${d.id}/versions/1/restore`, {})).status, 409);
  delete mod.designBuilds.live;
  const r = await call('POST', `/api/design/${d.id}/versions/1/restore`, { round: 2 });
  assert.deepEqual([r.status, r.body], [200, { ok: true, version: 3, restoredFrom: 1 }]);
  await waitFrame(frames, (f) => f.type === 'design-restored' && f.designId === d.id);   // before close: the frame may land after the response
  ws.close();
  const snap = (await call('GET', `/api/ask/threads/${d.threadId}`)).body;
  assert.equal(snap.messages.at(-1).text, 'Back to before round 2');
  assert.equal(snap.messages.at(-1).role, 'system');
  assert.equal(snap.inFlight, null, 'no AI turn');
});

// Beyond the plan's rows: each kills a guard the rows above leave unpinned (the mutation check).
test('a stale .tmp and a leftover folder never reach a version, only numbered folders are listed, a link in a version is not restored', async () => {
  const { d, w } = seed();
  const vs = join(designDir(d.id), 'versions');
  mkdirSync(join(vs, '1.tmp')); writeFileSync(join(vs, '1.tmp/stale.txt'), 'x');
  mkdirSync(join(vs, '1')); writeFileSync(join(vs, '1/old.txt'), 'x');
  assert.equal(await snapshotVersion({ designId: d.id }), 1);
  for (const gone of ['1.tmp', '1/stale.txt', '1/old.txt']) assert.equal(existsSync(join(vs, gone)), false, gone);
  assert.equal(existsSync(join(vs, '1/plan.json')), true);
  mkdirSync(join(vs, 'notes'));
  assert.deepEqual(listVersions(d.id).map((x) => x.n), [1], 'only numbered folders are versions');
  try { symlinkSync(join(w, 'shell.html'), join(vs, '1/link.html')); } catch { return; }   // Windows without the privilege
  await restoreVersion({ designId: d.id, n: 1 });
  assert.equal(existsSync(join(w, 'link.html')), false);
});
test('restore route with no round: the notice names an earlier version; a fractional round is a 400; GET lists the versions', async () => {
  const d = await builtOnce();
  assert.equal((await call('POST', `/api/design/${d.id}/versions/1/restore`, { round: 1.5 })).status, 400);
  const r = await call('POST', `/api/design/${d.id}/versions/2/restore`, {});
  assert.deepEqual([r.status, r.body], [200, { ok: true, version: 3, restoredFrom: 2 }]);
  const last = (await call('GET', `/api/ask/threads/${d.threadId}`)).body.messages.at(-1);
  assert.deepEqual([last.role, last.text], ['system', 'Back to an earlier version']);
  assert.deepEqual((await call('GET', `/api/design/${d.id}`)).body.versions.map((v) => v.n), [1, 2, 3]);
});
test('M3 in the real app: a held restore refuses another restore and a hand-off; two real restores never race', async () => {
  const d = await builtOnce();
  let release; const held = mod.designBuilds.whileRestoring(d.id, () => new Promise((res) => { release = res; }));
  const text = 'A restore is running: try again in a moment';
  assert.deepEqual(await call('POST', `/api/design/${d.id}/versions/1/restore`, {}), { status: 409, body: { error: text } });
  assert.deepEqual(await mod.designChatActions.apply({ kind: 'design-start', brief: 'x' }, { threadId: d.threadId, by: 'local' }), { ok: false, notice: text });
  release(); await held;
  const both = await Promise.allSettled([1, 2].map((n) => call('POST', `/api/design/${d.id}/versions/${n}/restore`, {})));
  assert.deepEqual(both.map((x) => x.value.status).sort(), [200, 409]);
  assert.equal(getDesign(d.id).version, 3, 'one restore, one new version');
});
test('a finished round on the real server takes a version', async () => {
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'Round' })).body.design;
  const r = await mod.designChatActions.apply({ kind: 'design-start', brief: 'A landing page' }, { threadId: d.threadId, by: 'local' });
  assert.equal(r.ok, true, JSON.stringify(r));
  await mod.designBuilds.settled();
  r.posted(false);
  assert.equal(getDesign(d.id).version, 1, 'the server hands snapshotVersion to the engine');
  assert.deepEqual(listVersions(d.id).map((x) => x.n), [1]);
});

// Several designs per chat: a new design made from an earlier one gets that design's newest kept version, copied
// synchronously into its work/.from/ (copyLatestVersionInto): only plain files and folders inside the real version,
// within a budget of files and bytes.
const BIG = { files: 500, bytes: 64 * 1024 * 1024 };
test('copyLatestVersionInto copies the newest kept version into another design\'s work/.from/', async () => {
  const { d: src, w } = seed();
  mkdirSync(join(w, 'assets/made'), { recursive: true });
  writeFileSync(join(w, 'index.html'), '<p>old</p>');
  await snapshotVersion({ designId: src.id });
  writeFileSync(join(w, 'index.html'), '<p>page</p>');
  writeFileSync(join(w, 'assets/made/hero.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]));
  await snapshotVersion({ designId: src.id });
  const dst = createDesign({ kind: 'video', title: 'Film' }, { by: 'local' });
  const out = copyLatestVersionInto({ sourceId: src.id, targetId: dst.id, parts: ['.from'], limits: BIG });
  assert.deepEqual(out.entries, ['assets/', 'index.html', 'plan.json', 'sections/', 'shell.html']);
  assert.deepEqual([out.files, out.skipped], [5, 0]);
  assert.ok(out.bytes > 0);
  const to = join(designWorkDir(dst.id), '.from');
  assert.equal(readFileSync(join(to, 'index.html'), 'utf8'), '<p>page</p>', 'the newest version');
  assert.deepEqual(readFileSync(join(to, 'assets/made/hero.png')), readFileSync(join(w, 'assets/made/hero.png')), 'byte-equal');
  assert.equal(readFileSync(join(to, 'sections/hero/index.html'), 'utf8'), '<div data-section="hero">one</div>');
  for (const dot of ['.kit', '.asks', '.crew.json']) assert.equal(existsSync(join(to, dot)), false, dot);
  assert.equal(readFileSync(join(w, 'index.html'), 'utf8'), '<p>page</p>', 'the source is untouched');
});
test('copyLatestVersionInto: null with no kept version; a link in the version is not followed', async () => {
  const { d: src, w } = seed();
  const dst = createDesign({ kind: 'video', title: 'Film' }, { by: 'local' });
  assert.equal(copyLatestVersionInto({ sourceId: src.id, targetId: dst.id, parts: ['.from'], limits: BIG }), null);
  const n = await snapshotVersion({ designId: src.id });
  const outside = tmpDir('worca-from-outside-');
  writeFileSync(join(outside, 'secret.txt'), 'secret');
  try {
    symlinkSync(outside, join(designDir(src.id), `versions/${n}/linked`));
    symlinkSync(join(outside, 'secret.txt'), join(designDir(src.id), `versions/${n}/sections/secret.txt`));
  } catch { return; }   // Windows without the privilege
  const out = copyLatestVersionInto({ sourceId: src.id, targetId: dst.id, parts: ['.from'], limits: BIG });
  assert.equal(out.entries.includes('linked/'), false);
  assert.equal(out.entries.includes('linked'), false);
  const to = join(designWorkDir(dst.id), '.from');
  assert.equal(existsSync(join(to, 'linked')), false);
  assert.equal(existsSync(join(to, 'sections/secret.txt')), false);
  assert.equal(existsSync(join(w, 'plan.json')), true);
});
test('copyLatestVersionInto: the budget counts files only, and a file past either cap is skipped and counted', async () => {
  const { d: src } = seed();
  await snapshotVersion({ designId: src.id });   // plan.json, shell.html, sections/hero/index.html
  const one = copyLatestVersionInto({ sourceId: src.id, targetId: createDesign({ kind: 'video', title: 'A' }, { by: 'local' }).id, parts: ['.from'], limits: { files: 1, bytes: BIG.bytes } });
  assert.deepEqual([one.files, one.skipped], [1, 2], 'readdir order is unsorted: counts only');
  const none = copyLatestVersionInto({ sourceId: src.id, targetId: createDesign({ kind: 'video', title: 'B' }, { by: 'local' }).id, parts: ['.from'], limits: { files: 500, bytes: 1 } });
  assert.deepEqual([none.files, none.bytes, none.skipped], [0, 0, 3]);
  assert.ok(none.entries.includes('sections/'), 'a folder always passes');
  assert.deepEqual(none.entries.filter((e) => !e.endsWith('/')), [], 'the files past the cap are left out');
});
test('copyLatestVersionInto: a folder of the version swapped for a link while it is copied throws ELOOP', async () => {
  const { d: src } = seed();
  const n = await snapshotVersion({ designId: src.id });
  const sections = join(designDir(src.id), `versions/${n}/sections`);
  const outside = tmpDir('worca-from-swap-');
  const fs = createRequire(import.meta.url)('node:fs');
  const orig = fs.readdirSync;
  fs.readdirSync = (p, ...a) => {
    if (p === sections) {
      fs.readdirSync = orig; syncBuiltinESMExports();
      renameSync(sections, join(outside, 'sections'));
      symlinkSync(join(outside, 'sections'), sections);
    }
    return orig(p, ...a);
  };
  syncBuiltinESMExports();
  try {
    assert.throws(() => copyLatestVersionInto({ sourceId: src.id, targetId: createDesign({ kind: 'video', title: 'S' }, { by: 'local' }).id, parts: ['.from'], limits: BIG }),
      (e) => e.code === 'ELOOP');
  } finally { fs.readdirSync = orig; syncBuiltinESMExports(); }
});
