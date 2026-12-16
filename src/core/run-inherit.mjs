// src/core/run-inherit.mjs — what a run worca starts FROM an earlier run (a round, a follow-up, a Watch PR fix, a
// resolve) takes over from it: the files the person attached to that run and the run choices it recorded
// (pipelines.run_setup, its manifest). One reader, so a derived run never silently drops what the person gave the
// first one: a mockup attached to a run is the brief of its follow-up too.
//
// Files are never read from the origin's extras folder by a stored path: under agent isolation the origin's agent can
// write in its run folder, so a path there may by then be a link to any file worca can read. Each file is copied once,
// through openArtifactUnder (no link, a regular file still under the run folder, not hard-linked), into a folder worca
// owns; later runs read that copy.
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { findPipelineRowById, listArtifacts, openArtifactUnder, resolveIndexedArtifactFileForRow, runDirForRow } from './artifacts.mjs';
import { readRunSetup } from './run-presets-store.mjs';
import { scheduleStageDir } from './scheduler.mjs';
import { readWorkflow } from './workflows.mjs';

/** The recorded choices every derived run keeps: where and how it runs, never its task, target, branch or PR. */
export const INHERITED_SETUP_KEYS = Object.freeze(['engine', 'mock', 'nightMode', 'mcpOptOut', 'humanInLoop']);

/** The run's manifest (pipelines.stepper), or null. */
function manifestOf(pipelineId) {
  try {
    const raw = findPipelineRowById(pipelineId)?.stepper;
    const m = raw ? JSON.parse(raw) : null;
    return m && typeof m === 'object' && !Array.isArray(m) ? m : null;
  } catch { return null; }
}

/** The per-agent picks the person made for a run (its manifest's `runOverlay`), not run_setup's overlay: that one is
 *  the full snapshot of every agent's resolved model, which would pin the defaults of the day and fail once the
 *  workflow loses an agent or a model leaves the catalog. null when the run made none. */
function pickedOverlayOf(manifest) {
  const picked = manifest?.runOverlay;
  return picked && typeof picked === 'object' && !Array.isArray(picked) ? picked : null;
}

/**
 * The origin's recorded choices for a derived run, as POST /api/run body fields. `workflow: true` also takes its
 * workflow and the per-agent picks the person made (they name that workflow's nodes, so they never go without it).
 * A run with no recorded setup (before v62, a CLI start) gives {}. Never throws.
 * @returns {Record<string, unknown>}
 */
export function inheritedSetup(pipelineId, { workflow = false } = {}) {
  let setup = null;
  try { setup = readRunSetup(pipelineId)?.setup || null; } catch { setup = null; }
  if (!setup) return {};
  const out = {};
  for (const k of INHERITED_SETUP_KEYS) if (setup[k] !== undefined && setup[k] !== null) out[k] = structuredClone(setup[k]);
  if (workflow && typeof setup.workflowId === 'string' && setup.workflowId) {
    out.workflowId = setup.workflowId;
    const picked = pickedOverlayOf(manifestOf(pipelineId));
    if (picked) out.overlay = structuredClone(picked);
  }
  return out;
}

/**
 * Whether a derived run started as `body` keeps the origin's consent to run an engine that cannot enforce its
 * guardrails (the manifest's `allowUnguardedEngine`, recorded when the person gave it): only on the origin's own
 * engine and guardrail set, and only when `body` says nothing of its own. Never throws.
 */
function keepsEngineConsent(pipelineId, body) {
  if (body.allowUnguardedEngine !== undefined) return false;
  if (manifestOf(pipelineId)?.allowUnguardedEngine !== true) return false;
  let setup = null;
  try { setup = readRunSetup(pipelineId)?.setup || null; } catch { setup = null; }
  if (!setup) return false;
  const engineOf = (v) => (typeof v === 'string' && v ? v : 'claude');
  if (engineOf(body.engine) !== engineOf(setup.engine)) return false;
  return body.guardrailsId === undefined || body.guardrailsId === setup.guardrailsId;
}

/** The names of a run's attached files: the ones kept at the start (they survive Archive), else its `extra` artifacts. */
export async function runFileNames(row) {
  if (typeof row.extras_names === 'string') {
    try { const v = JSON.parse(row.extras_names); if (Array.isArray(v)) return v.filter((n) => typeof n === 'string' && n); } catch { /* fall through */ }
  }
  return (await listArtifacts(row.id)).filter((a) => a.kind === 'extra' && a.relPath.startsWith('extras/')).map((a) => a.relPath.slice('extras/'.length));
}

/**
 * Copy `<runDir>/extras/<name>` for each name into `destDir`, never following a link: each file is opened with
 * openArtifactUnder (no link anywhere below the run folder, a regular file) and refused when it has another hard link
 * (one the agent made to a file it could not read itself). A file that fails is left out. Never throws.
 * @returns {Promise<string[]>} the copies' paths
 */
export async function copyRunFiles(runDir, names, destDir) {
  const out = [];
  for (const name of Array.isArray(names) ? names : []) {
    if (typeof name !== 'string' || !name || name !== basename(name) || name === '.' || name === '..') continue;
    const fh = await openArtifactUnder(runDir, join('extras', name));
    if (!fh) continue;
    const dest = join(destDir, name);
    try {
      if ((await fh.stat()).nlink !== 1) continue;
      await mkdir(destDir, { recursive: true, mode: 0o700 });
      await pipeline(fh.createReadStream({ autoClose: false }), createWriteStream(dest, { mode: 0o600 }));
      out.push(dest);
    } catch { await rm(dest, { force: true }).catch(() => {}); }
    finally { await fh.close().catch(() => {}); }
  }
  return out;
}

/**
 * The named attached files of run `pipelineId`, copied into `destDir` (plan 03 C3, O12: the files that go with one
 * plan). The run folder is found from the row (runDirForRow); each copy goes through copyRunFiles (no link, a regular
 * file, one hard link only). A name that is not one of the run's files (runFileNames), or whose copy failed, is in
 * `missing`. Never throws.
 * @returns {Promise<{ paths: string[], missing: string[] }>}
 */
export async function stageRunFiles(pipelineId, names, destDir) {
  const asked = Array.isArray(names) ? names : [];
  const paths = [];
  const missing = [];
  let row = null;
  let known = new Set();
  let runDir = null;
  try {
    row = typeof pipelineId === 'string' && pipelineId ? findPipelineRowById(pipelineId) : null;
    if (row && !row.deleted_at) {
      known = new Set(await runFileNames(row));
      runDir = await runDirForRow(row);
    }
  } catch { runDir = null; }
  for (const name of asked) {
    let copied = [];
    if (runDir && typeof name === 'string' && known.has(name)) {
      try { copied = await copyRunFiles(runDir, [name], destDir); } catch { copied = []; }
    }
    if (copied.length) paths.push(copied[0]);
    else missing.push(name);
  }
  return { paths, missing };
}

/**
 * The origin run's attached files, copied into a folder worca owns for one derived start. `drop` removes that folder:
 * the caller calls it once the new run has its own copy (invokeStartRun's staging copies them before it returns;
 * startRunAs's `_dropOnceCopied` waits for the new run's createPipeline). Empty when the run has none, is gone, or
 * cannot be read. Never throws.
 * @returns {Promise<{ paths: string[], drop: () => Promise<void> }>}
 */
export async function stageInheritedFiles(pipelineId) {
  const none = { paths: [], drop: async () => {} };
  try {
    const row = typeof pipelineId === 'string' && pipelineId ? findPipelineRowById(pipelineId) : null;
    if (!row || row.deleted_at) return none;
    const names = await runFileNames(row);
    let runDir = null;
    for (const name of names) {
      const hit = await resolveIndexedArtifactFileForRow(row, `extras/${name}`);
      if (hit && typeof hit.file === 'string') { runDir = dirname(dirname(hit.file)); break; }
    }
    if (!runDir) return none;
    const dir = scheduleStageDir(`inherit-${randomUUID()}`);
    const drop = () => rm(dir, { recursive: true, force: true }).catch(() => {});
    const paths = await copyRunFiles(runDir, names, join(dir, 'extras'));
    if (!paths.length) { await drop(); return none; }
    return { paths, drop };
  } catch { return none; }
}

/**
 * `body` with the origin's recorded choices under it (the body's own fields win), its consent to an unguarded engine
 * where it still applies, and copies of its files. `workflow`: also its workflow and per-agent picks, only when `body`
 * names no workflow. The caller drops the copies (`drop`) once the new run has its own.
 * @returns {Promise<{ body: object, extrasPaths: string[], drop: () => Promise<void> }>}
 */
export async function inheritFromRun(body, pipelineId, { workflow = false } = {}) {
  if (!pipelineId) return { body, extrasPaths: [], drop: async () => {} };
  const setup = inheritedSetup(pipelineId, { workflow: workflow && !body.workflowId });
  // Plan 08 (08-12a): the origin's workflow and its picks go only while that workflow still exists, so a round of a run
  // on a workflow that is gone (an old Shaper one, a deleted one) starts on the default workflow.
  if (setup.workflowId && !(await workflowExists(setup.workflowId))) { delete setup.workflowId; delete setup.overlay; }
  const merged = { ...setup, ...body };
  if (keepsEngineConsent(pipelineId, merged)) merged.allowUnguardedEngine = true;
  const files = await stageInheritedFiles(pipelineId);
  return { body: merged, extrasPaths: files.paths, drop: files.drop };
}

/** Whether `id` still names a workflow (a built-in or a saved row). A read that fails counts as gone. */
async function workflowExists(id) {
  try { return !!(await readWorkflow(id)); } catch { return false; }
}

/** invokeStartRun's `extrasFiles` ([{ name, path }]) for staged paths. */
export const stagedFilesOf = (paths) => (Array.isArray(paths) ? paths : []).map((p) => ({ name: basename(p), path: p }));
