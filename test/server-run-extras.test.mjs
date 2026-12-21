// test/server-run-extras.test.mjs — every attached file reaches the run (#1484): same-name uploads keep their own bytes,
// an empty file arrives as 0 bytes, a write that fails refuses the start or the schedule and names the file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs, { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { getTicket, scheduleStageDir } from '../src/core/scheduler.mjs';
import { addedExtrasName, extrasUploadName } from '../src/shared/extras-names.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';

useTempHome(after, 'worca-server-run-extras-');
useSandboxHome(after);
const prevMock = process.env.WORCA_MOCK;
process.env.WORCA_MOCK = '1';
let mod; let runs; let dir; let n = 0;
const started = [];
before(async () => {
  mod = await import('../ui/server.mjs');
  await (await import('../src/core/settings.mjs')).setChatPrefs({ replyToRuns: false });
  ({ runs } = mod);
  dir = gitDir('server-run-extras');
});
after(async () => {
  await stopAndSettle(runs, (e) => started.includes(e.id));
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  if (prevMock === undefined) delete process.env.WORCA_MOCK; else process.env.WORCA_MOCK = prevMock;
});

const nextId = () => `0000${(++n).toString(16).padStart(4, '0')}-${Date.now().toString(16).slice(-4)}-4000-8000-000000000001`;
const b64 = (s) => Buffer.from(s).toString('base64');
const extrasDir = (runId) => join(tmpdir(), `orchestrator-extras-${runId}`);
async function send(body) {
  const runId = nextId();
  let out = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { out = { status: this.statusCode, body: b }; return this; } };
  await mod._testing.startRunHandler({ body: { projectDir: dir, workflowId: 'wf_auto', mock: true, prompt: 'x', ...body }, headers: {}, _startedBy: 'test', _runId: runId }, res);
  if (out.status === 200) started.push(out.body.runId || runId);
  return { ...out, runId };
}
/** Run `fn` while fs.promises.writeFile throws EACCES for a target whose basename is `name`. */
async function failingWrite(name, fn) {
  const real = fs.promises.writeFile;
  fs.promises.writeFile = async function (p, ...rest) {
    if (basename(String(p)) === name) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return real.call(this, p, ...rest);
  };
  syncBuiltinESMExports();
  try { return await fn(); } finally { fs.promises.writeFile = real; syncBuiltinESMExports(); }
}
const future = () => new Date(Date.now() + 3600e3).toISOString();
const body = (name, text) => ({ name, dataBase64: b64(text) });

test('two attachments named notes.md both reach the run with their own content', async () => {
  const r = await send({ extras: [body('notes.md', 'A'), body('notes.md', 'B')] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const paths = runs.get(r.runId).orch.opts.extras;
  assert.deepEqual(paths.map((p) => basename(p)), ['notes.md', 'notes-2.md']);
  assert.deepEqual(paths.map((p) => readFileSync(p, 'utf8')), ['A', 'B']);
});

test('a generated name skips a name another attachment already has', async () => {
  const r = await send({ extras: [body('notes.md', '1'), body('notes-2.md', '2'), body('notes.md', '3')] });
  const paths = runs.get(r.runId).orch.opts.extras;
  assert.deepEqual(paths.map((p) => basename(p)), ['notes.md', 'notes-2.md', 'notes-3.md']);
  assert.deepEqual(paths.map((p) => readFileSync(p, 'utf8')), ['1', '2', '3']);
  const later = await send({ extras: [body('notes.md', '1'), body('notes.md', '2'), body('notes-2.md', '3')] });
  assert.deepEqual(runs.get(later.runId).orch.opts.extras.map((p) => basename(p)), ['notes.md', 'notes-3.md', 'notes-2.md']);
});

test('names that differ only in case get their own files', async () => {
  const r = await send({ extras: [body('Notes.md', 'A'), body('notes.md', 'B')] });
  assert.deepEqual(runs.get(r.runId).orch.opts.extras.map((p) => basename(p)), ['Notes.md', 'notes-2.md']);
});

test('names without a dot, with a leading dot, or with two dots split at the last dot', async () => {
  const r = await send({ extras: [body('README', '1'), body('README', '2'), body('.env', '3'), body('.env', '4'), body('a.tar.gz', '5'), body('a.tar.gz', '6')] });
  assert.deepEqual(runs.get(r.runId).orch.opts.extras.map((p) => basename(p)), ['README', 'README-2', '.env', '.env-2', 'a.tar.gz', 'a.tar-2.gz']);
});

test('an empty attachment arrives as a 0-byte file; an item without data is ignored', async () => {
  const r = await send({ extras: [{ name: 'notes.md' }, null, body('notes.md', 'real'), body('empty.txt', '')] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const paths = runs.get(r.runId).orch.opts.extras;
  assert.deepEqual(paths.map((p) => basename(p)), ['notes.md', 'empty.txt']);
  assert.equal(readFileSync(paths[0], 'utf8'), 'real');
  assert.equal(statSync(paths[1]).size, 0);
});

test('an attachment whose name is over 255 bytes is written under its cut name and the run starts', async () => {
  const r = await send({ extras: [body(`${'あ'.repeat(85)}.md`, 'A')] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [p] = runs.get(r.runId).orch.opts.extras;
  const name = basename(p);
  assert.ok(Buffer.byteLength(name) <= 255 && name.endsWith('.md'), name);
  assert.equal(readFileSync(p, 'utf8'), 'A');
});

test('names of one overlong grapheme are written as the names the form shows', async () => {
  const big = Array(40).fill('\u{1F469}').join('\u200D');   // one grapheme, 277 bytes (macOS writes no name with 200 combining marks)
  const picked = [big, big, `.${big}`, `..${big}`];
  const shown = picked.reduce((held, name, i) => [...held, addedExtrasName(held, extrasUploadName(name, i))], []);   // as the form adds them
  for (const names of [picked, shown]) {
    const r = await send({ extras: names.map((name, i) => body(name, `f${i}`)) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const paths = runs.get(r.runId).orch.opts.extras;
    assert.deepEqual(paths.map((p) => basename(p)), shown);
    assert.deepEqual(paths.map((p) => readFileSync(p, 'utf8')), ['f0', 'f1', 'f2', 'f3']);
  }
});

test('a name with folders is reduced to its base name', async () => {
  const r = await send({ extras: [body('../../x.md', 'x')] });
  const [p] = runs.get(r.runId).orch.opts.extras;
  assert.equal(p, join(extrasDir(r.runId), 'x.md'));
});

test('a scheduled start stages same-name and empty attachments the same way', async () => {
  const r = await send({ scheduledFor: future(), extras: [body('notes.md', 'A'), body('notes.md', 'B'), body('empty.txt', '')] });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const t = getTicket(r.body.runId, { withRequest: true });
  const id = t.id;
  const paths = t.request.internal.extrasPaths;
  assert.deepEqual(paths.map((p) => basename(p)), ['notes.md', 'notes-2.md', 'empty.txt']);
  assert.deepEqual(paths.map((p) => readFileSync(p, 'utf8')), ['A', 'B', '']);
  assert.deepEqual(readdirSync(join(scheduleStageDir(id), 'extras')).sort(), ['empty.txt', 'notes-2.md', 'notes.md']);
});

test('NFC and NFD forms and a trailing-dot twin of one name get their own files', async () => {
  const r = await send({ extras: [body('cafe\u0301.md', '1'), body('caf\u00e9.md', '2'), body('caf\u00e9.md.', '3')] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const paths = runs.get(r.runId).orch.opts.extras;
  assert.deepEqual(paths.map((p) => basename(p)), ['cafe\u0301.md', 'caf\u00e9-2.md', 'caf\u00e9-3.md']);
  assert.deepEqual(paths.map((p) => readFileSync(p, 'utf8')), ['1', '2', '3']);
});

test('an existing file in the extras folder is never replaced; the start is refused and names it', async () => {
  const runId = nextId();
  const folder = extrasDir(runId);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(join(folder, 'a.md'), 'KEEP');
  let out = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { out = { status: this.statusCode, body: b }; return this; } };
  await mod._testing.startRunHandler({ body: { projectDir: dir, workflowId: 'wf_auto', mock: true, prompt: 'x', extras: [body('a.md', 'NEW')] }, headers: {}, _startedBy: 'test', _runId: runId }, res);
  assert.equal(out.status, 500);
  assert.equal(out.body.error, 'Could not save the attached file "a.md" (EEXIST).');
  assert.equal(readFileSync(join(folder, 'a.md'), 'utf8'), 'KEEP');
  assert.equal(runs.has(runId), false);
  rmSync(folder, { recursive: true, force: true });
});

test('a file that cannot be saved refuses the start and names it', async () => {
  const r = await failingWrite('b.md', () => send({ extras: [body('a.md', 'A'), body('b.md', 'B')] }));
  assert.equal(r.status, 500);
  assert.equal(r.body.error, 'Could not save the attached file "b.md" (EACCES).');
  assert.equal(runs.has(r.runId), false);
  assert.equal(existsSync(extrasDir(r.runId)), false);
});

test('a file that cannot be saved refuses the schedule and leaves no ticket or stage folder', async () => {
  const stages = () => (existsSync(join(scheduleStageDir('x'), '..')) ? readdirSync(join(scheduleStageDir('x'), '..')) : []);
  const before = stages();
  const r = await failingWrite('b.md', () => send({ scheduledFor: future(), extras: [body('a.md', 'A'), body('b.md', 'B')] }));
  assert.equal(r.status, 500);
  assert.equal(r.body.error, 'Could not save the attached file "b.md" (EACCES).');
  assert.deepEqual(stages(), before);
});
