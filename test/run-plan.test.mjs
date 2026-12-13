// A run takes a plan (plan 03 C2, README S13): the request's `plan` is checked, read once through safe readers only
// (another run's indexed file, a file inside the project, or text), and copied into a folder worca owns. An agent of
// the planning run may have planted a link or a hard link where its plan was; a project's `plans/` may be a link out
// of the project. Each is refused before a byte of the target is read.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { link, mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { seedWorkspacePipeline } from './helpers/db-seed.mjs';
import { createPipeline, recordArtifact } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { projectKey } from '../src/core/store.mjs';
import { createWorkspace } from '../src/core/workspaces.mjs';
import { normalizeRunPlan, readRunPlan, stageRunPlan, planRefOf, RunPlanError, RUN_PLAN_MAX_BYTES } from '../src/core/run-plan.mjs';
import { RUN_PLAN_ERRORS as E, RUN_PLAN_MAX_CHARS, planCopyName } from '../src/shared/plan-input.mjs';

useTempHome(after, 'worca-run-plan-');

const dirs = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 10 }); });

const PLAN = '# Billing page\n\nAdd a billing page to settings. It lists invoices.\n';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const scratch = async (tag) => { const d = await mkdtemp(join(tmpdir(), `worca-run-plan-${tag}-`)); dirs.push(d); return d; };
const setRow = (id, sql, ...args) => getDb().prepare(`UPDATE pipelines SET ${sql} WHERE id = ?`).run(...args, id);

/** A refusal: a RunPlanError with this code and exactly this text. */
const refused = (code, message) => (e) => {
  assert.ok(e instanceof RunPlanError, `a RunPlanError, got ${e}`);
  assert.equal(e.code, code);
  assert.equal(e.message, message);
  return true;
};

/** An ended planning run of a project, with `p1t1-plan.md` in its run folder, indexed, and three attached files. */
async function planningRun({ projectDir = null, text = PLAN, status = 'done' } = {}) {
  const dir = projectDir || gitDir('run-plan');
  if (!projectDir) dirs.push(dir);
  const files = await scratch('extras');
  const extras = [];
  for (const [name, body] of [['team-accounts.fig', 'fig\n'], ['notes.md', '# notes\n'], ['shot.png', 'png\n']]) {
    await writeFile(join(files, name), body);
    extras.push(join(files, name));
  }
  const p = await createPipeline(dir, { prompt: 'Plan the billing page', title: 'Planning run', extras });
  setRow(p.id, 'status = ?', status);
  await writeFile(join(p.dir, 'p1t1-plan.md'), text);
  recordArtifact(p.id, 'plan', 'p1t1-plan.md');
  return { ...p, projectDir: dir, key: projectKey(dir) };
}

/** A file outside every project and run folder that no agent could read. */
async function secretFile(body = 'not for the agent\n') {
  const d = await scratch('secret');
  const f = join(d, 'secret.md');
  await writeFile(f, body);
  return f;
}

test('normalizeRunPlan: nothing is no plan', () => {
  assert.deepEqual(normalizeRunPlan(undefined), { ok: true, plan: null });
  assert.deepEqual(normalizeRunPlan(null), { ok: true, plan: null });
});

test('normalizeRunPlan: exactly one of artifact, file, text; files only with artifact, at most 8', () => {
  const art = { run: '3f9a1c2e', path: 'p1t1-plan.md' };
  const bad = (raw, code) => assert.deepEqual(normalizeRunPlan(raw), { ok: false, code, error: E[code] }, JSON.stringify(raw));
  bad({ text: 'x', file: 'a.md' }, 'shape');
  bad({ artifact: art, text: 'x' }, 'shape');
  bad({ files: ['a'] }, 'shape');
  bad({}, 'shape');
  bad({ text: 'x', more: 1 }, 'shape');
  bad('x', 'shape');
  bad([], 'shape');
  bad({ text: 7 }, 'shape');
  bad({ artifact: art, files: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] }, 'filesShape');
  bad({ text: 'x', files: ['a'] }, 'filesShape');
  bad({ file: 'plans/x.md', files: [] }, 'filesShape');
  bad({ artifact: art, files: 'a' }, 'filesShape');
  for (const name of ['a/b', 'a\\b', '.', '..', '', 'x'.repeat(256), 7, 'a\0b']) bad({ artifact: art, files: [name] }, 'filesShape');
  bad({ artifact: art, files: ['a', 'a'] }, 'filesShape');
  for (const a of [null, 'x', [], { run: 'XYZ', path: 'a.md' }, { run: '3F9A1C2E', path: 'a.md' }, { path: 'a.md' },
    { run: '3f9a1c2e' }, { run: '3f9a1c2e', path: '' }, { run: '3f9a1c2e', path: '/abs.md' }, { run: '3f9a1c2e', path: 'a/../b.md' },
    { run: '3f9a1c2e', path: '..' }, { run: '3f9a1c2e', path: 'a\\b.md' }, { run: '3f9a1c2e', path: 'a\0b' },
    { run: '3f9a1c2e', path: 'C:/x.md' }, { run: '3f9a1c2e', path: 'x'.repeat(513) }, { run: '3f9a1c2e', path: 'a.md', more: 1 }]) {
    bad({ artifact: a }, 'artifactShape');
  }
  assert.deepEqual(normalizeRunPlan({ artifact: art, files: ['team-accounts.fig'] }),
    { ok: true, plan: { artifact: art, files: ['team-accounts.fig'] } });
  assert.deepEqual(normalizeRunPlan({ artifact: { ...art, path: 'x'.repeat(512) } }),
    { ok: true, plan: { artifact: { ...art, path: 'x'.repeat(512) } } });
  assert.deepEqual(normalizeRunPlan({ artifact: art, files: [] }), { ok: true, plan: { artifact: art } }, 'an empty list is no list');
  assert.deepEqual(normalizeRunPlan({ text: '  ' }), { ok: true, plan: { text: '  ' } }, 'blank text is refused by the reader');
});

test('normalizeRunPlan: a file plan is a path inside the project', () => {
  for (const file of ['/etc/passwd', '../x.md', 'plans/../../x.md', 'a\0b', '', 'plans//x.md', 'x'.repeat(513), 7, null]) {
    assert.deepEqual(normalizeRunPlan({ file }), { ok: false, code: 'filePath', error: E.filePath }, String(file));
  }
  assert.deepEqual(normalizeRunPlan({ file: 'plans/billing-page.md' }), { ok: true, plan: { file: 'plans/billing-page.md' } });
  assert.deepEqual(normalizeRunPlan({ file: 'wskey:plans/x.md' }), { ok: true, plan: { file: 'wskey:plans/x.md' } });
});

test('readRunPlan text: trimmed; 524,288 characters pass and 524,289 are refused', async () => {
  const got = await readRunPlan({ text: `\n  ${PLAN}  \n` }, { projectDir: '/nowhere', projectKey: 'proj-00000001' });
  const t = PLAN.trim();
  assert.deepEqual(got, { text: t, name: 'plan.md', bytes: Buffer.byteLength(t), sha256: sha(t), from: 'text', files: [] });
  assert.deepEqual(planRefOf(got), { from: 'text', name: 'plan.md', bytes: Buffer.byteLength(t), sha256: sha(t) });
  const max = 'é'.repeat(RUN_PLAN_MAX_CHARS);
  const ok = await readRunPlan({ text: max });
  assert.equal(ok.text.length, RUN_PLAN_MAX_CHARS);
  assert.equal(ok.bytes, 2 * RUN_PLAN_MAX_CHARS, 'bytes count the UTF-8 bytes');
  await assert.rejects(readRunPlan({ text: `${max}x` }), refused('tooLong', E.tooLong(524289)));
  await assert.rejects(readRunPlan({ text: ' \n\t ' }), refused('empty', E.empty));
  await assert.rejects(readRunPlan({ text: 'x', file: 'a.md' }), refused('shape', E.shape), 'the reader checks the shape too');
  await assert.rejects(readRunPlan(null), refused('shape', E.shape));
});

test('readRunPlan artifact: reads the indexed file of an ended run of the same project', async () => {
  const src = await planningRun();
  for (const status of ['done', 'stopped', 'error']) {
    setRow(src.id, 'status = ?', status);
    const got = await readRunPlan({ artifact: { run: src.id, path: 'p1t1-plan.md' } }, { projectDir: src.projectDir, projectKey: src.key });
    assert.deepEqual(got, {
      text: PLAN, name: 'p1t1-plan.md', bytes: Buffer.byteLength(PLAN), sha256: sha(PLAN), from: 'run', run: src.id,
      path: 'p1t1-plan.md', files: [],
    });
    assert.deepEqual(planRefOf(got), { from: 'run', run: src.id, path: 'p1t1-plan.md', name: 'p1t1-plan.md', bytes: Buffer.byteLength(PLAN), sha256: sha(PLAN) });
  }
  // A plan in a subfolder of the run keeps its path; the name is the basename.
  await mkdir(join(src.dir, 'out'));
  await writeFile(join(src.dir, 'out', 'p2-plan.md'), 'two\n');
  recordArtifact(src.id, 'plan', 'out/p2-plan.md');
  const sub = await readRunPlan({ artifact: { run: src.id, path: 'out/p2-plan.md' } }, { projectKey: src.key });
  assert.equal(sub.name, 'p2-plan.md');
  assert.equal(sub.path, 'out/p2-plan.md');
});

test('readRunPlan artifact: refusals', async () => {
  const src = await planningRun();
  const plan = { artifact: { run: src.id, path: 'p1t1-plan.md' } };
  const at = { projectDir: src.projectDir, projectKey: src.key };
  await assert.rejects(readRunPlan({ artifact: { run: 'ffffffff', path: 'p1t1-plan.md' } }, at),
    refused('notThere', E.notThere('ffffffff', 'p1t1-plan.md')), 'no row');
  setRow(src.id, 'is_test = 1');
  await assert.rejects(readRunPlan(plan, at), refused('notThere', E.notThere(src.id, 'p1t1-plan.md')), 'a test try');
  setRow(src.id, 'is_test = NULL, deleted_at = ?', new Date().toISOString());
  await assert.rejects(readRunPlan(plan, at), refused('notThere', E.notThere(src.id, 'p1t1-plan.md')), 'a deleted row');
  setRow(src.id, 'deleted_at = NULL, archived_at = ?', new Date().toISOString());
  await assert.rejects(readRunPlan(plan, at), refused('archived', E.archived(src.id)));
  setRow(src.id, 'archived_at = NULL');
  await assert.rejects(readRunPlan(plan, { projectKey: 'proj-0badbeef' }), refused('otherProject', E.otherProject));
  await assert.rejects(readRunPlan(plan, { projectDir: src.projectDir }), refused('otherProject', E.otherProject), 'no key: no match');
  await assert.rejects(readRunPlan(plan, { workspaceId: 'wks-00000000' }), refused('otherProject', E.otherProject));
  for (const status of ['running', 'paused', 'created']) {
    setRow(src.id, 'status = ?', status);
    await assert.rejects(readRunPlan(plan, at), refused('notEnded', E.notEnded(src.id)), status);
  }
  setRow(src.id, 'status = ?', 'done');
  // A workspace run is not a run of its primary member's project; read under its workspace it is.
  const wsDirs = [gitDir('run-plan-ws-a'), gitDir('run-plan-ws-b')];
  dirs.push(...wsDirs);
  const ws = await createWorkspace({ name: 'plan ws', projectPaths: wsDirs });
  const wsRun = await seedWorkspacePipeline(wsDirs[0], ws.id, { status: 'done' });
  await writeFile(join(wsRun.dir, 'p1t1-plan.md'), PLAN);
  recordArtifact(wsRun.id, 'plan', 'p1t1-plan.md');
  const wsPlan = { artifact: { run: wsRun.id, path: 'p1t1-plan.md' } };
  await assert.rejects(readRunPlan(wsPlan, { projectDir: wsDirs[0], projectKey: projectKey(wsDirs[0]) }), refused('otherProject', E.otherProject));
  assert.equal((await readRunPlan(wsPlan, { workspaceId: ws.id })).sha256, sha(PLAN));
  await assert.rejects(readRunPlan(plan, { workspaceId: ws.id }), refused('otherProject', E.otherProject), 'a project run under a workspace');
  // M3: a run of workspace B is never read under workspace A.
  const otherDirs = [gitDir('run-plan-ws-c'), gitDir('run-plan-ws-d')];
  dirs.push(...otherDirs);
  const wsA = await createWorkspace({ name: 'other plan ws', projectPaths: otherDirs });
  await assert.rejects(readRunPlan(wsPlan, { workspaceId: wsA.id }), refused('otherProject', E.otherProject), "another workspace's run");
  // Too long: counted in characters once read; a file far over the limit is refused without reading it.
  await writeFile(join(src.dir, 'p1t1-plan.md'), 'a'.repeat(RUN_PLAN_MAX_CHARS + 1));
  await assert.rejects(readRunPlan(plan, at), refused('tooLong', E.tooLong(524289)));
  await writeFile(join(src.dir, 'p1t1-plan.md'), 'a'.repeat(4 * RUN_PLAN_MAX_CHARS + 1));
  await assert.rejects(readRunPlan(plan, at), refused('tooBig', E.tooBig), 'refused by its size, with no character count');
  await writeFile(join(src.dir, 'p1t1-plan.md'), '');
  await assert.rejects(readRunPlan(plan, at), refused('empty', E.empty));
});

test('readRunPlan artifact: only the exact indexed path', async () => {
  const src = await planningRun();
  const at = { projectKey: src.key };
  await assert.rejects(readRunPlan({ artifact: { run: src.id, path: 'x/p1t1-plan.md' } }, at),
    refused('notThere', E.notThere(src.id, 'x/p1t1-plan.md')), 'a suffix match is not the file');
  await writeFile(join(src.dir, 'unindexed.md'), 'not indexed\n');
  await assert.rejects(readRunPlan({ artifact: { run: src.id, path: 'unindexed.md' } }, at),
    refused('notThere', E.notThere(src.id, 'unindexed.md')), 'a file on disk that is not indexed');
  await unlink(join(src.dir, 'p1t1-plan.md'));
  await assert.rejects(readRunPlan({ artifact: { run: src.id, path: 'p1t1-plan.md' } }, at),
    refused('notThere', E.notThere(src.id, 'p1t1-plan.md')), 'indexed but gone');
});

test('readRunPlan artifact: a link, a hard link or a FIFO in the source run folder is refused', async () => {
  const src = await planningRun();
  const plan = { artifact: { run: src.id, path: 'p1t1-plan.md' } };
  const at = { projectKey: src.key };
  const no = refused('notThere', E.notThere(src.id, 'p1t1-plan.md'));
  const file = join(src.dir, 'p1t1-plan.md');
  const secret = await secretFile();
  await unlink(file);
  await symlink(secret, file);
  await assert.rejects(readRunPlan(plan, at), no, 'a link');
  await unlink(file);
  await link(secret, file);
  await assert.rejects(readRunPlan(plan, at), no, 'a hard link');
  await unlink(file);
  execFileSync('mkfifo', [file]);
  await assert.rejects(readRunPlan(plan, at), no, 'a FIFO, refused at once');
  await unlink(file);
  // A link above the file: the plan's folder in the run is a link out of it.
  const outside = await scratch('outside');
  await writeFile(join(outside, 'p2-plan.md'), 'outside\n');
  await symlink(outside, join(src.dir, 'out'));
  recordArtifact(src.id, 'plan', 'out/p2-plan.md');
  await assert.rejects(readRunPlan({ artifact: { run: src.id, path: 'out/p2-plan.md' } }, at),
    refused('notThere', E.notThere(src.id, 'out/p2-plan.md')));
});

test('readRunPlan file: reads plans/x.md from the working copy; a link to a folder outside the project and a hard link are refused', async () => {
  const dir = gitDir('run-plan-file');
  dirs.push(dir);
  const at = { projectDir: dir, projectKey: projectKey(dir) };
  await mkdir(join(dir, 'plans'));
  await writeFile(join(dir, 'plans', 'x.md'), PLAN);
  const got = await readRunPlan({ file: 'plans/x.md' }, at);
  assert.deepEqual(got, { text: PLAN, name: 'x.md', bytes: Buffer.byteLength(PLAN), sha256: sha(PLAN), from: 'file', path: 'plans/x.md', files: [] });
  assert.deepEqual(planRefOf(got), { from: 'file', path: 'plans/x.md', name: 'x.md', bytes: Buffer.byteLength(PLAN), sha256: sha(PLAN) });
  const no = refused('fileNotThere', E.fileNotThere('plans/x.md'));
  // A hard link to a file outside the project.
  const secret = await secretFile();
  await unlink(join(dir, 'plans', 'x.md'));
  await link(secret, join(dir, 'plans', 'x.md'));
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), no, 'a hard link');
  // The file itself a link.
  await unlink(join(dir, 'plans', 'x.md'));
  await symlink(secret, join(dir, 'plans', 'x.md'));
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), no, 'a link');
  // `plans` a link to a folder outside the project.
  await rm(join(dir, 'plans'), { recursive: true });
  const outside = await scratch('outside');
  await writeFile(join(outside, 'x.md'), 'outside\n');
  await symlink(outside, join(dir, 'plans'));
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), no, 'a folder link out of the project');
  await unlink(join(dir, 'plans'));
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), no, 'no file');
  await mkdir(join(dir, 'plans'));
  execFileSync('mkfifo', [join(dir, 'plans', 'x.md')]);
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), no, 'a FIFO');
  await unlink(join(dir, 'plans', 'x.md'));
  await writeFile(join(dir, 'plans', 'x.md'), '');
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), refused('empty', E.empty));
  await writeFile(join(dir, 'plans', 'x.md'), 'b'.repeat(RUN_PLAN_MAX_CHARS + 1));
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), refused('tooLong', E.tooLong(524289)));
  await assert.rejects(readRunPlan({ file: '../x.md' }, at), refused('filePath', E.filePath));
});

test('readRunPlan file: a project folder replaced by a link to another folder is refused (M1)', async () => {
  const dir = gitDir('run-plan-swap');
  dirs.push(dir);
  const at = { projectDir: dir, projectKey: projectKey(dir) };
  await mkdir(join(dir, 'plans'));
  await writeFile(join(dir, 'plans', 'x.md'), PLAN);
  assert.equal((await readRunPlan({ file: 'plans/x.md' }, at)).text, PLAN);
  // An agent renames the registered folder and puts a link to a private folder in its place.
  const secret = await scratch('private');
  await mkdir(join(secret, 'plans'));
  await writeFile(join(secret, 'plans', 'x.md'), 'SECRET-TOKEN\n');
  await writeFile(join(secret, 'settings.json'), '{"token":"SECRET-TOKEN"}\n');
  const moved = `${dir}-moved`;
  dirs.push(moved);
  await rename(dir, moved);
  await symlink(secret, dir);
  try {
    for (const file of ['plans/x.md', 'settings.json']) {
      await assert.rejects(readRunPlan({ file }, at), refused('fileNotThere', E.fileNotThere(file)), file);
    }
  } finally { await unlink(dir); await rename(moved, dir); }
  assert.equal((await readRunPlan({ file: 'plans/x.md' }, at)).text, PLAN, 'the real folder reads again');
});

test('readRunPlan: no read takes more than one byte past the byte limit, even when the file grew after its stat (M3)', async () => {
  const dir = gitDir('run-plan-grow');
  dirs.push(dir);
  const at = { projectDir: dir, projectKey: projectKey(dir) };
  await mkdir(join(dir, 'plans'));
  const file = join(dir, 'plans', 'x.md');
  await writeFile(file, 'a'.repeat(RUN_PLAN_MAX_BYTES + 4096));
  // The stat says the file is small (it grew after it), and every read is counted.
  const fh = await open(file, 'r');
  const FH = Object.getPrototypeOf(fh);
  await fh.close();
  const realStat = FH.stat; const realRead = FH.read; const realReadFile = FH.readFile;
  let lied = false; let bytes = 0; let whole = 0;
  FH.stat = async function (...a) {
    const st = await realStat.apply(this, a);
    if (st.size > RUN_PLAN_MAX_BYTES) { lied = true; return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { size: typeof st.size === 'bigint' ? 10n : 10 }); }
    return st;
  };
  FH.read = async function (...a) { const r = await realRead.apply(this, a); bytes += r.bytesRead; return r; };
  FH.readFile = async function (...a) { whole += 1; return realReadFile.apply(this, a); };
  try {
    await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), refused('tooBig', E.tooBig));
  } finally { FH.stat = realStat; FH.read = realRead; FH.readFile = realReadFile; }
  assert.equal(lied, true, 'the stat was asked');
  assert.equal(whole, 0, 'never read whole');
  assert.ok(bytes <= RUN_PLAN_MAX_BYTES + 1, `read ${bytes} bytes`);
  // A stat that tells the truth refuses before a byte is read.
  bytes = 0;
  FH.read = async function (...a) { const r = await realRead.apply(this, a); bytes += r.bytesRead; return r; };
  try {
    await assert.rejects(readRunPlan({ file: 'plans/x.md' }, at), refused('tooBig', E.tooBig));
  } finally { FH.read = realRead; }
  assert.equal(bytes, 0, 'refused unread');
});

test('readRunPlan file: a workspace path names its member', async () => {
  const members = [gitDir('run-plan-wsf-a'), gitDir('run-plan-wsf-b')];
  dirs.push(...members);
  const ws = await createWorkspace({ name: 'plan file ws', projectPaths: members });
  const keyB = projectKey(members[1]);
  await mkdir(join(members[1], 'plans'));
  await writeFile(join(members[1], 'plans', 'x.md'), PLAN);
  const got = await readRunPlan({ file: `${keyB}:plans/x.md` }, { projectDir: members[0], workspaceId: ws.id });
  assert.equal(got.text, PLAN);
  assert.equal(got.path, `${keyB}:plans/x.md`, 'the path keeps its member prefix');
  assert.equal(got.name, 'x.md');
  assert.equal(planRefOf(got).path, `${keyB}:plans/x.md`);
  await assert.rejects(readRunPlan({ file: 'proj-0badbeef:plans/x.md' }, { workspaceId: ws.id }),
    refused('notMember', E.notMember('proj-0badbeef')));
  await assert.rejects(readRunPlan({ file: `${keyB}:plans/missing.md` }, { workspaceId: ws.id }),
    refused('fileNotThere', E.fileNotThere(`${keyB}:plans/missing.md`)));
  await assert.rejects(readRunPlan({ file: `${keyB}:../x.md` }, { workspaceId: ws.id }), refused('filePath', E.filePath));
});

test("readRunPlan files: names of the source run's attached files; an unknown name is refused", async () => {
  const src = await planningRun();
  const at = { projectKey: src.key };
  const got = await readRunPlan({ artifact: { run: src.id, path: 'p1t1-plan.md' }, files: ['team-accounts.fig', 'notes.md'] }, at);
  assert.deepEqual(got.files, [
    { name: 'team-accounts.fig', path: join(src.dir, 'extras', 'team-accounts.fig') },
    { name: 'notes.md', path: join(src.dir, 'extras', 'notes.md') },
  ]);
  assert.equal('files' in planRefOf(got), false, 'the files are not part of plan_ref');
  await assert.rejects(readRunPlan({ artifact: { run: src.id, path: 'p1t1-plan.md' }, files: ['team-accounts.fig', 'z.md'] }, at),
    refused('noFile', E.noFile(src.id, 'z.md')));
});

test('readRunPlan with no target takes text only', async () => {
  const src = await planningRun();
  await assert.rejects(readRunPlan({ artifact: { run: src.id, path: 'p1t1-plan.md' } }), refused('noProject', E.noProject));
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, {}), refused('noProject', E.noProject));
  await assert.rejects(readRunPlan({ file: 'plans/x.md' }, { projectDir: null, projectKey: null, workspaceId: null }), refused('noProject', E.noProject));
  assert.equal((await readRunPlan({ text: 'Do it.' }, {})).text, 'Do it.');
});

test('stageRunPlan: writes worca-plan-<sha8>.md and the files, mode 0600; nothing under a folder named plans; a missing file leaves no folder', async () => {
  const src = await planningRun();
  const at = { projectKey: src.key };
  const read = await readRunPlan({ artifact: { run: src.id, path: 'p1t1-plan.md' }, files: ['team-accounts.fig', 'notes.md'] }, at);
  const base = await scratch('stage');
  const dir = join(base, 'stage-1', 'extras');
  const got = await stageRunPlan(read, dir);
  assert.deepEqual(got, {
    planPath: join(dir, planCopyName(sha(PLAN))),
    filePaths: [join(dir, 'team-accounts.fig'), join(dir, 'notes.md')],
  });
  assert.equal(await readFile(got.planPath, 'utf8'), PLAN);
  assert.equal(await readFile(got.filePaths[0], 'utf8'), 'fig\n');
  assert.equal((await stat(got.planPath)).mode & 0o777, 0o600);
  for (const p of got.filePaths) assert.equal((await stat(p)).mode & 0o777, 0o600);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  for (const p of [got.planPath, ...got.filePaths]) {
    assert.equal(relative(base, p).split(sep).includes('plans'), false, `${p} is under no folder named plans`);
  }
  assert.deepEqual((await readdir(dir)).sort(), ['notes.md', 'team-accounts.fig', planCopyName(sha(PLAN))].sort());
  // Archiving the source changes nothing: the copies are worca's.
  await rm(src.dir, { recursive: true, force: true });
  assert.equal(await readFile(got.planPath, 'utf8'), PLAN);

  // A text plan has no files.
  const textRead = await readRunPlan({ text: 'Just do it.' });
  const textDir = join(base, 'stage-text');
  assert.deepEqual(await stageRunPlan(textRead, textDir), { planPath: join(textDir, planCopyName(sha('Just do it.'))), filePaths: [] });

  // A file that went missing since the read: refused, and the folder it made is gone.
  const src2 = await planningRun();
  const read2 = await readRunPlan({ artifact: { run: src2.id, path: 'p1t1-plan.md' }, files: ['notes.md', 'shot.png'] }, { projectKey: src2.key });
  await unlink(join(src2.dir, 'extras', 'shot.png'));
  const gone = join(base, 'stage-2');
  await assert.rejects(stageRunPlan(read2, join(gone, 'extras')), refused('noFile', E.noFile(src2.id, 'shot.png')));
  assert.equal(existsSync(gone), false, 'no folder is left');
  // A folder that was there before keeps what it held; only what staging wrote is removed.
  const kept = join(base, 'stage-3');
  await mkdir(kept);
  await writeFile(join(kept, 'upload.txt'), 'mine\n');
  await assert.rejects(stageRunPlan(read2, kept), refused('noFile', E.noFile(src2.id, 'shot.png')));
  assert.deepEqual(await readdir(kept), ['upload.txt']);
});

test("stageRunPlan: an attached file named like the plan's copy never replaces it", async () => {
  const src = await planningRun();
  const copy = planCopyName(sha(PLAN));
  await writeFile(join(src.dir, 'extras', copy), 'an older plan\n');
  setRow(src.id, 'extras_names = ?', JSON.stringify(['notes.md', copy]));
  const read = await readRunPlan({ artifact: { run: src.id, path: 'p1t1-plan.md' }, files: [copy, 'notes.md'] }, { projectKey: src.key });
  const dir = join(await scratch('stage-same'), 'extras');
  const got = await stageRunPlan(read, dir);
  assert.deepEqual(got.filePaths, [join(dir, 'notes.md')]);
  assert.equal(await readFile(got.planPath, 'utf8'), PLAN);
});
