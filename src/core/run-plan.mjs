// src/core/run-plan.mjs — a run takes a plan (plan 03 C2, README S13): the request's `plan` checked, read once through
// safe readers only, and copied into a folder worca owns. In core, not the server: the bare CLI run builds its
// orchestrator in its own process, and CLI schedules write tickets without the run handler (D4).
//
// The readers never trust a path in an agent-writable folder:
//   - another run's file: only the exact indexed path (resolveIndexedArtifactFileForRow), opened with
//     openArtifactUnder (no link anywhere below the run folder, a regular file, the same inode it checked), and no
//     other hard link (one the agent made to a file it could not read itself);
//   - a project file: safeRelPath, a real path inside the project's real path, one link count, then openRegular with
//     the same device and inode (a `plans/` that is a link out of the project, or a hard link, is refused).
// The copy is never written under a folder named `plans`: archive reads any `plans/…` path as the store's.
import { createHash } from 'node:crypto';
import { lstat, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import {
  bareWorkspaceKey, findPipelineRowById, openArtifactUnder, resolveIndexedArtifactFileForRow, runDirForRow,
} from './artifacts.mjs';
import { openRegular, readAtMost, readRegularText, safeRelPath } from './folder-copy.mjs';
import { runFileNames, stageRunFiles } from './run-inherit.mjs';
import { readWorkspace } from './workspaces.mjs';
import { RERUN_ENDED } from '../shared/run-rerun.mjs';
import {
  RUN_PLAN_ERRORS, RUN_PLAN_FILES_MAX, RUN_PLAN_MAX_CHARS, RUN_PLAN_PATH_MAX, planCopyName,
} from '../shared/plan-input.mjs';

/** A refused plan: `code` is a key of RUN_PLAN_ERRORS, `message` its text. Status 400 at every door. */
export class RunPlanError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RunPlanError';
    this.code = code;
  }
}

const E = RUN_PLAN_ERRORS;
const RUN_ID_RE = /^[0-9a-f]{8}$/;
const FILE_NAME_MAX = 255;
/** A file over this many bytes holds more than RUN_PLAN_MAX_CHARS characters whatever its encoding: refused unread, and
 *  no read takes more than one byte past it (a file that grows after its stat is not read whole). */
export const RUN_PLAN_MAX_BYTES = 4 * RUN_PLAN_MAX_CHARS;
const MAX_BYTES = RUN_PLAN_MAX_BYTES;
const PLAN_KEYS = ['artifact', 'file', 'text'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const sha256Of = (buf) => createHash('sha256').update(buf).digest('hex');

/** A run-relative path as `plan.artifact.path`: 1 to 512 characters, not absolute, no `..`, no backslash, no NUL. */
function artifactPathOk(p) {
  if (typeof p !== 'string' || !p || p.length > RUN_PLAN_PATH_MAX) return false;
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.includes('\\') || p.includes('\0')) return false;
  return !p.split('/').includes('..');
}

/** A plain file name as one of `plan.files`. */
const plainName = (n) => typeof n === 'string' && !!n && n.length <= FILE_NAME_MAX && n !== '.' && n !== '..'
  && !n.includes('/') && !n.includes('\\') && !n.includes('\0');

const bad = (code) => ({ ok: false, code, error: E[code] });

/**
 * The request's `plan`, checked for its shape (C1). null or undefined is no plan. A refusal is
 * `{ ok: false, code, error }` with the C1 text; the reader refuses an empty or a too long plan.
 * @returns {{ ok: true, plan: object|null } | { ok: false, code: string, error: string }}
 */
export function normalizeRunPlan(raw) {
  if (raw === null || raw === undefined) return { ok: true, plan: null };
  if (!isObject(raw)) return bad('shape');
  const keys = Object.keys(raw);
  if (keys.some((k) => k !== 'files' && !PLAN_KEYS.includes(k))) return bad('shape');
  const given = PLAN_KEYS.filter((k) => keys.includes(k));
  if (given.length !== 1) return bad('shape');
  const [kind] = given;
  if ('files' in raw && kind !== 'artifact') return bad('filesShape');
  if (kind === 'text') return typeof raw.text === 'string' ? { ok: true, plan: { text: raw.text } } : bad('shape');
  if (kind === 'file') {
    const f = raw.file;
    return typeof f === 'string' && f.length <= RUN_PLAN_PATH_MAX && safeRelPath(f) ? { ok: true, plan: { file: f } } : bad('filePath');
  }
  const a = raw.artifact;
  if (!isObject(a) || Object.keys(a).some((k) => k !== 'run' && k !== 'path')) return bad('artifactShape');
  if (typeof a.run !== 'string' || !RUN_ID_RE.test(a.run) || !artifactPathOk(a.path)) return bad('artifactShape');
  const plan = { artifact: { run: a.run, path: a.path } };
  if ('files' in raw) {
    const files = raw.files;
    if (!Array.isArray(files) || files.length > RUN_PLAN_FILES_MAX) return bad('filesShape');
    if (!files.every(plainName) || new Set(files).size !== files.length) return bad('filesShape');
    if (files.length) plan.files = [...files];
  }
  return { ok: true, plan };
}

const refuse = (code, ...args) => {
  const t = E[code];
  return new RunPlanError(code, typeof t === 'function' ? t(...args) : t);
};

/**
 * Read an open handle's text, closing it: refused when it has another hard link, is far over the limit, is empty, or
 * holds more than RUN_PLAN_MAX_CHARS characters. `notThere` is the refusal for a handle that is no longer the file.
 */
async function readHandle(fh, notThere) {
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.nlink !== 1) throw notThere();
    if (st.size > MAX_BYTES) throw refuse('tooBig');
    const buf = await readAtMost(fh, MAX_BYTES + 1);
    if (buf.length > MAX_BYTES) throw refuse('tooBig');
    const text = buf.toString('utf8');
    if (!text.trim()) throw refuse('empty');
    if (text.length > RUN_PLAN_MAX_CHARS) throw refuse('tooLong', text.length);
    return { text, bytes: buf.length, sha256: sha256Of(buf) };
  } catch (err) {
    throw err instanceof RunPlanError ? err : notThere();
  } finally {
    await fh.close().catch(() => {});
  }
}

/** Another run's indexed file: an ended run of the same project or workspace, the exact path, no link (C2). */
async function readArtifact({ artifact, files = [] }, { projectKey, workspaceId }) {
  const { run, path } = artifact;
  const notThere = () => refuse('notThere', run, path);
  const row = findPipelineRowById(run);
  if (!row || row.id !== run || row.deleted_at || row.is_test) throw notThere();
  const isWorkspaceRun = row.target === 'workspace' || !!row.workspace_key;
  const sameTarget = workspaceId
    ? bareWorkspaceKey(row) === workspaceId
    : !!projectKey && row.project_key === projectKey && !isWorkspaceRun;
  if (!sameTarget) throw refuse('otherProject');
  if (row.archived_at) throw refuse('archived', run);
  if (!RERUN_ENDED.has(row.status)) throw refuse('notEnded', run);
  const hit = await resolveIndexedArtifactFileForRow(row, path);
  if (!hit || hit.rel !== path) throw notThere();
  const fh = await openArtifactUnder(hit.base, hit.rel);
  if (!fh) throw notThere();
  const got = await readHandle(fh, notThere);
  const out = { ...got, name: basename(path), from: 'run', run, path, files: [] };
  if (files.length) {
    const known = new Set(await runFileNames(row));
    const unknown = files.find((n) => !known.has(n));
    if (unknown !== undefined) throw refuse('noFile', run, unknown);
    const runDir = await runDirForRow(row);
    out.files = files.map((name) => ({ name, path: join(runDir, 'extras', name) }));
  }
  return out;
}

/** A file in the project's working copy (a workspace names its member: `<projectKey>:<path>`), read safely (C2). */
async function readProjectFile(value, { projectDir, workspaceId }) {
  let dir = projectDir;
  let rel = value;
  if (workspaceId) {
    const at = value.indexOf(':');
    if (at <= 0) throw refuse('filePath');
    const key = value.slice(0, at);
    rel = value.slice(at + 1);
    const ws = await readWorkspace(workspaceId);
    const i = ws && Array.isArray(ws.projectKeys) ? ws.projectKeys.indexOf(key) : -1;
    if (i < 0) throw refuse('notMember', key);
    dir = ws.projectPaths[i];
  }
  if (typeof rel !== 'string' || rel.length > RUN_PLAN_PATH_MAX || !safeRelPath(rel)) throw refuse('filePath');
  if (typeof dir !== 'string' || !dir) throw refuse('noProject');
  const notThere = () => refuse('fileNotThere', value);
  let root;
  let abs;
  let st;
  try {
    // The registered folder itself must be that folder (M1): on a hosted install an agent can rename a project folder
    // and put a link to a folder private to worca in its place, and its target would then be "the project". The
    // folder is a real directory, and the real path it resolves to is that same directory (device and inode). Only
    // its last component is checked: a link swapped in ABOVE it is followed. On Linux (the hosted agent isolation)
    // openRegular checks the opened handle against the root, which closes that; off Linux there is no agent isolation,
    // and the path walk is accepted.
    const base = await lstat(dir);
    if (base.isSymbolicLink() || !base.isDirectory()) throw notThere();
    root = await realpath(dir);
    const real = await stat(root);
    if (real.dev !== base.dev || real.ino !== base.ino) throw notThere();
    abs = join(root, rel);
    st = await lstat(abs);
  } catch { throw notThere(); }
  if (!st.isFile() || st.nlink !== 1) throw notThere();
  let real;
  try { real = await realpath(abs); } catch { throw notThere(); }
  if (!real.startsWith(root + sep)) throw notThere();
  let fh;
  try { fh = await openRegular(abs, st, { root }); } catch { fh = null; }
  if (!fh) throw notThere();
  const got = await readHandle(fh, notThere);
  return { ...got, name: basename(rel), from: 'file', path: value, files: [] };
}

/**
 * Read a plan once, safely (C2). `projectKey` is the key the run is stored under; `workspaceId` the bare `wks-…` of a
 * workspace run. With no target at all (a run with no project) only `{ text }` is taken.
 * @returns {Promise<{ text: string, name: string, bytes: number, sha256: string, from: 'run'|'file'|'text',
 *   run?: string, path?: string, files: Array<{ name: string, path: string }> }>} rejects with RunPlanError
 */
export async function readRunPlan(plan, { projectDir = null, projectKey = null, workspaceId = null } = {}) {
  const n = normalizeRunPlan(plan);
  if (!n.ok) throw new RunPlanError(n.code, n.error);
  if (!n.plan) throw refuse('shape');
  const p = n.plan;
  if ('text' in p) {
    const text = p.text.trim();
    if (!text) throw refuse('empty');
    if (text.length > RUN_PLAN_MAX_CHARS) throw refuse('tooLong', text.length);
    const buf = Buffer.from(text, 'utf8');
    return { text, name: 'plan.md', bytes: buf.length, sha256: sha256Of(buf), from: 'text', files: [] };
  }
  if (!projectDir && !projectKey && !workspaceId) throw refuse('noProject');
  if ('artifact' in p) return readArtifact(p, { projectKey, workspaceId });
  return readProjectFile(p.file, { projectDir, workspaceId });
}

/**
 * Copy a read plan into `dir`: `worca-plan-<first 8 of sha256>.md` (mode 0600), and the plan's files beside it under
 * their own names (stageRunFiles: the source run's attached files, opened again safely). A file that cannot be copied
 * refuses with `noFile` after removing what staging wrote (the whole folder when staging made it). An attached file
 * named like the copy is the copy already and is not staged over it.
 * @returns {Promise<{ planPath: string, filePaths: string[] }>}
 */
export async function stageRunPlan(read, dir) {
  const made = await mkdir(dir, { recursive: true, mode: 0o700 });
  const copyName = planCopyName(read.sha256);
  const planPath = join(dir, copyName);
  const written = [];
  const undo = async () => {
    if (made) await rm(made, { recursive: true, force: true }).catch(() => {});
    else for (const p of written) await rm(p, { force: true }).catch(() => {});
  };
  try {
    await writeFile(planPath, read.text, { mode: 0o600 });
    written.push(planPath);
    const names = (Array.isArray(read.files) ? read.files : []).map((f) => f.name).filter((name) => name !== copyName);
    if (!names.length) return { planPath, filePaths: [] };
    const { paths, missing } = await stageRunFiles(read.run, names, dir);
    written.push(...paths);
    if (missing.length) throw refuse('noFile', read.run, missing[0]);
    return { planPath, filePaths: paths };
  } catch (err) {
    await undo();
    throw err;
  }
}

/** The row's `plan_ref` (C1): `{ from, run?, path?, name, bytes, sha256 }`. */
export function planRefOf(read) {
  const { from, run, path, name, bytes, sha256 } = read;
  if (from === 'run') return { from, run, path, name, bytes, sha256 };
  if (from === 'file') return { from, path, name, bytes, sha256 };
  return { from, name, bytes, sha256 };
}

/**
 * The run's own copy of its plan (03-1b), found among the run's attached files (`_collectExtras`) by its name,
 * `planCopyName(planRef.sha256)`. Read with readRegularText: the run folder is agent-writable, so a link or a FIFO
 * planted at the copy's name is no copy. Read on every `_engineRun`, so a resumed run renders the same task document.
 * @param {{ planRef?: object|null }|null} pipeline
 * @param {Array<{ name: string, path: string }>} extras
 * @returns {Promise<{ text: string, name: string, path: string }|null>} null when the run was given no plan
 */
export async function readPlanCopy(pipeline, extras) {
  const ref = pipeline?.planRef;
  if (!ref) return null;
  const name = planCopyName(ref.sha256);
  const missing = () => new Error(`The copy of this run's plan is missing: extras/${name}.`);
  const copy = (Array.isArray(extras) ? extras : []).find((e) => e && e.name === name);
  if (!copy) throw missing();
  try {
    return { text: await readRegularText(copy.path, { maxBytes: MAX_BYTES }), name, path: copy.path };
  } catch {
    throw missing();
  }
}
