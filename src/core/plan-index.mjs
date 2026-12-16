// src/core/plan-index.mjs — a run's plan index (plan 03 C10, README S14): `plans.json` at the top of the run's folder,
// the plans a run left, in build order, with the plans its Sweep left open (design-spec WF25, WF26). A file format, not a
// Shaper thing: any workflow may leave one, and nothing here asks which workflow or step wrote it (WF27).
//
// The run folder is agent-writable, so the file is found only by its exact path in the run's file index and opened
// with openArtifactUnder (no link anywhere below the run folder, a regular file, the inode it checked), with no other
// hard link, and read no further than its cap.
import {
  findPipelineRowById, listArtifacts, openArtifactUnder, resolveIndexedArtifactFileForRow,
} from './artifacts.mjs';
import { RUN_PLAN_ERRORS, RUN_PLAN_FILES_MAX } from '../shared/plan-input.mjs';

export const PLAN_INDEX_FILE = 'plans.json';
export const PLAN_INDEX_MAX_BYTES = 262144;

const RUN_ID_RE = /^[0-9a-f]{8}$/;
const PLAN_ID_RE = /^[a-z0-9-]{1,32}$/;
const TITLE_MAX = 200;

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const noIndex = (id) => ({ ok: false, error: `Run ${id} left no plan index (${PLAN_INDEX_FILE}).` });
const cannot = (id, why) => ({ ok: false, error: `The plan index of run ${id} cannot be read: ${why}.` });
const notInOrder = (id) => ({ ok: false, error: `The plan index of run ${id} is not in a valid build order.` });

/** A sweep note list (`sweep.changed`, `sweep.open`): `{ plan: string|null, what: string }`, the rest dropped. */
function notesOf(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((n) => isObject(n) && typeof n.what === 'string')
    .map((n) => ({ plan: typeof n.plan === 'string' ? n.plan : null, what: n.what }));
}

/**
 * The index's text, or a refusal: no such row, a deleted row, a test try, no file indexed at exactly `plans.json`,
 * or a link or a hard link there → no index; an archived row → its files are gone; over 256 KB → cannot be read.
 */
async function readIndexText(runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) return { refusal: noIndex(runId) };
  const row = findPipelineRowById(runId);
  if (!row || row.id !== runId || row.deleted_at || row.is_test) return { refusal: noIndex(runId) };
  if (row.archived_at) return { refusal: { ok: false, error: RUN_PLAN_ERRORS.archived(runId) } };
  const indexed = await listArtifacts(runId);
  if (!indexed.some((a) => a.relPath === PLAN_INDEX_FILE)) return { refusal: noIndex(runId) };
  const hit = await resolveIndexedArtifactFileForRow(row, PLAN_INDEX_FILE);
  if (!hit || hit.rel !== PLAN_INDEX_FILE) return { refusal: noIndex(runId) };
  const fh = await openArtifactUnder(hit.base, hit.rel);
  if (!fh) return { refusal: noIndex(runId) };
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.nlink !== 1) return { refusal: noIndex(runId) };
    // One bounded read: never more than the cap and one byte, however large the file is or grows.
    const buf = Buffer.alloc(PLAN_INDEX_MAX_BYTES + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await fh.read(buf, n, buf.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (n > PLAN_INDEX_MAX_BYTES) return { refusal: cannot(runId, 'it is larger than 256 KB') };
    return { row, text: buf.subarray(0, n).toString('utf8'), files: new Set(indexed.map((a) => a.relPath)) };
  } catch {
    return { refusal: noIndex(runId) };
  } finally {
    await fh.close().catch(() => {});
  }
}

/**
 * Read a run's plan index (C10).
 * @param {string} runId
 * @returns {Promise<{ ok: true, runId: string, runTitle: string, task: string, plans: Array<{ id: string, order: number,
 *   title: string, file: string, dependsOn: string[], status: 'ready'|'open', attachments: string[] }>,
 *   sweep: { changed: Array<{ plan: string|null, what: string }>, open: Array<{ plan: string|null, what: string }> } }
 *   | { ok: false, error: string }>} the plans by `order`
 */
export async function readPlanIndex(runId) {
  const got = await readIndexText(runId);
  if (got.refusal) return got.refusal;
  let doc;
  try { doc = JSON.parse(got.text); } catch { return cannot(runId, 'it is not valid JSON'); }
  if (!isObject(doc) || !Array.isArray(doc.plans)) return cannot(runId, 'it has no plans list');
  if (!doc.plans.length) return { ok: false, error: `The plan index of run ${runId} lists no plans.` };

  const plans = [];
  for (const [i, p] of doc.plans.entries()) {
    const q = isObject(p) ? p : {};
    if (typeof q.id !== 'string' || !PLAN_ID_RE.test(q.id)) return cannot(runId, `plan ${i + 1} has no id`);
    const { id } = q;
    if (typeof q.title !== 'string' || !q.title.trim() || q.title.length > TITLE_MAX) return cannot(runId, `plan ${id} has no title`);
    if (typeof q.file !== 'string' || !q.file) return cannot(runId, `plan ${id} has no file`);
    if (!got.files.has(q.file)) return cannot(runId, `plan ${id} names a file the run does not have ("${q.file}")`);
    const attachments = Array.isArray(q.attachments) ? q.attachments.filter((a) => typeof a === 'string') : [];
    if (attachments.length > RUN_PLAN_FILES_MAX) return cannot(runId, `plan ${id} has more than ${RUN_PLAN_FILES_MAX} attachments`);
    const dependsOn = q.dependsOn === undefined || q.dependsOn === null ? [] : q.dependsOn;
    if (!Array.isArray(dependsOn) || !dependsOn.every((d) => typeof d === 'string')) return notInOrder(runId);
    plans.push({ id, order: q.order, title: q.title, file: q.file, dependsOn: [...dependsOn],
      status: q.status === 'open' ? 'open' : 'ready', attachments });
  }

  // A valid build order: `order` is 1..n with no gap or repeat, every id once, and a plan comes after all it builds on.
  const byId = new Map();
  const orders = new Set();
  for (const p of plans) {
    if (byId.has(p.id)) return notInOrder(runId);
    byId.set(p.id, p);
    if (!Number.isInteger(p.order) || p.order < 1 || p.order > plans.length || orders.has(p.order)) return notInOrder(runId);
    orders.add(p.order);
  }
  for (const p of plans) {
    for (const d of p.dependsOn) {
      const dep = byId.get(d);
      if (!dep || dep.order >= p.order) return notInOrder(runId);
    }
  }
  plans.sort((a, b) => a.order - b.order);

  const sweep = isObject(doc.sweep) ? doc.sweep : {};
  return {
    ok: true,
    runId,
    runTitle: typeof got.row.title === 'string' ? got.row.title : '',
    task: typeof doc.task === 'string' ? doc.task : '',
    plans,
    sweep: { changed: notesOf(sweep.changed), open: notesOf(sweep.open) },
  };
}

/**
 * The index as a sequence's members (plan 04): one per plan, in `order`, each a Plan of this run's file with its
 * attachments, and `dependsOn` as positions from 1.
 */
export function membersFromIndex(index) {
  const plans = [...index.plans].sort((a, b) => a.order - b.order);
  const position = new Map(plans.map((p, i) => [p.id, i + 1]));
  return plans.map((p) => ({
    title: p.title,
    plan: { artifact: { run: index.runId, path: p.file }, files: [...p.attachments] },
    dependsOn: p.dependsOn.map((d) => position.get(d)),
  }));
}

/** The plans Sweep left open (`status: 'open'`), in `order` (WF23): `[{ id, title }]`. */
export function openPlansOf(index) {
  return [...index.plans].sort((a, b) => a.order - b.order)
    .filter((p) => p.status === 'open')
    .map((p) => ({ id: p.id, title: p.title }));
}
