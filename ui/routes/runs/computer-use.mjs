// ui/routes/runs/computer-use.mjs — feature "computer use" (docs/computer-use.md). The run UI's controls for a live
// computer-use session, the Stop all switch and the status read. Every route but /kill sits behind the computerUse flag.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { actorOf } from '../../../src/core/identity.mjs';
import { requireFlag, flagEnabled } from '../../../src/core/flags.mjs';
import { findPipelineRowById, listArtifacts, runDirForRow } from '../../../src/core/artifacts.mjs';
import { computerUseSettings } from '../../../src/core/settings.mjs';
import { haltAll, clearHalt, isHalted } from '../../../src/core/computer-use/halt.mjs';
import { liveSessions, killAllLive } from '../../../src/core/computer-use/registry.mjs';
import { installedRuntimeBin } from '../../../src/core/computer-use/install.mjs';
import { createWireRuntime } from '../../../src/core/computer-use/runtime-adapter.mjs';
import { CU_MESSAGES } from '../../../src/shared/computer-use/control.mjs';
import { cuTakeoverAllowed, CU_UNATTENDED_TAKEOVER_ERROR } from '../../../src/shared/computer-use/sandbox.mjs';
import { badRequest, liveRunEntry, runs } from '../../server.mjs';

const RECORDS_LIMIT = 200;
const STATUS_TTL_MS = 10_000;
const NOT_LIVE = { error: 'not-live', message: 'No computer-use session is running in this run.' };

const text = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);

/** The records an ended run kept: its `actions` artifact (never a frame or a screenshot), or []. */
async function endedRecords(runId) {
  const row = findPipelineRowById(runId);
  if (!row) return null;
  const found = (await listArtifacts(row.id)).filter((a) => /-cu-actions-[^/]*\.json$/.test(a.relPath)).pop();
  if (!found) return [];
  try {
    const dir = await runDirForRow(row);
    const doc = JSON.parse(await fsp.readFile(path.join(dir, found.relPath), 'utf8'));
    return Array.isArray(doc.records) ? doc.records : [];
  } catch { return []; }
}

let runtimeCache = null;   // { at, value }

/** The runtime's /healthz + /v1/info, probed only when it is installed and no session is live; else the last answer. */
async function runtimeStatus() {
  const bin = computerUseSettings().runtimeBin ?? (await installedRuntimeBin().catch(() => null));
  const cached = runtimeCache?.value ?? { installed: !!bin, version: null, apiVersion: null, permissions: null };
  if (!bin || liveSessions().size > 0) return { ...cached, installed: !!bin };
  if (runtimeCache && Date.now() - runtimeCache.at < STATUS_TTL_MS && runtimeCache.bin === bin) return runtimeCache.value;
  let value = { installed: true, version: null, apiVersion: null, permissions: null };
  let handle = null;
  try {
    handle = await createWireRuntime().launch({ binPath: bin, timeoutMs: 5000 });
    const health = await handle.health();
    value = { installed: true, version: handle.info.version ?? null, apiVersion: health.apiVersion ?? handle.info.apiVersion ?? null, permissions: handle.info.permissions ?? null };
  } catch { /* an unreachable runtime reports installed with nothing else */ } finally {
    try { await handle?.close(); } catch { /* already gone */ }
  }
  runtimeCache = { at: Date.now(), bin, value };
  return value;
}

export function register(app) {
const on = requireFlag('computerUse');

// The live controller of a run, or null (and the 409 already sent).
function liveController(req, res) {
  const entry = liveRunEntry(req.params.id);
  const ctrl = entry?.orch?.cuController?.(typeof req.body?.executionId === 'string' ? req.body.executionId : undefined) ?? null;
  if (!ctrl) res.status(409).json(NOT_LIVE);
  return ctrl;
}

// A sandboxed session has no screen to take over: the controller (and so the runtime) is never asked.
function takeoverController(req, res) {
  const ctrl = liveController(req, res);
  if (ctrl && !cuTakeoverAllowed(ctrl.snapshot())) { res.status(409).json(CU_UNATTENDED_TAKEOVER_ERROR); return null; }
  return ctrl;
}

app.get('/api/runs/:id/computer-use', on, async (req, res) => {
  const entry = liveRunEntry(req.params.id);
  const ctrl = entry?.orch?.cuController?.() ?? null;
  if (ctrl) return res.json({ snapshot: ctrl.snapshot(), records: ctrl.records().slice(-RECORDS_LIMIT) });
  const kept = await endedRecords(req.params.id);
  if (!entry && kept === null) return res.status(404).json({ error: 'not-found' });
  res.json({ snapshot: entry?.computerUse ?? entry?.orch?.state?.computerUse ?? null, records: (kept ?? []).slice(-RECORDS_LIMIT) });
});

app.post('/api/runs/:id/computer-use/review', on, (req, res) => {
  const { reviewId, decision } = req.body || {};
  if (typeof reviewId !== 'string' || !reviewId) return badRequest(res, 'reviewId is required');
  if (decision !== 'proceed' && decision !== 'cancel') return badRequest(res, "decision must be 'proceed' or 'cancel'");
  const ctrl = liveController(req, res);
  if (!ctrl) return;
  try { ctrl.reply(reviewId, decision, actorOf(req)); } catch (err) {
    if (err?.code === 'stale-review' || err?.code === 'no-review') return res.status(409).json({ error: 'stale-review', message: 'That review has already closed.' });
    if (err?.code === 'not-live') return res.status(409).json(NOT_LIVE);
    return res.status(500).json({ error: err?.message || String(err) });
  }
  res.json({ ok: true });
});

app.post('/api/runs/:id/computer-use/takeover', on, (req, res) => {
  const ctrl = takeoverController(req, res);
  if (!ctrl) return;
  try { ctrl.takeover(actorOf(req)); } catch (err) {
    return err?.code === 'not-live' ? res.status(409).json(NOT_LIVE) : res.status(500).json({ error: err?.message || String(err) });
  }
  res.status(202).json({ ok: true });
});

app.post('/api/runs/:id/computer-use/handback', on, (req, res) => {
  const note = (req.body || {}).note;
  if (note !== undefined && text(note, 500) === null) return badRequest(res, 'note must be a string of at most 500 characters');
  const ctrl = takeoverController(req, res);
  if (!ctrl) return;
  try { ctrl.handback(note || undefined, actorOf(req)); } catch (err) {
    return err?.code === 'not-live' ? res.status(409).json({ error: 'not-taken-over', message: 'The person does not have control.' }) : res.status(500).json({ error: err?.message || String(err) });
  }
  res.status(202).json({ ok: true });
});

app.post('/api/runs/:id/computer-use/steer', on, (req, res) => {
  const t = text((req.body || {}).text, 2000);
  if (!t || !t.trim()) return badRequest(res, 'text is required (at most 2000 characters)');
  const ctrl = liveController(req, res);
  if (!ctrl) return;
  try { ctrl.steer(t, actorOf(req)); } catch (err) {
    if (err?.code === 'goalSecret') return res.status(422).json({ error: 'goalSecret', message: err.message || CU_MESSAGES.goalSecret });
    return err?.code === 'not-live' ? res.status(409).json(NOT_LIVE) : res.status(500).json({ error: err?.message || String(err) });
  }
  res.status(202).json({ ok: true });
});

app.post('/api/runs/:id/computer-use/stop', on, (req, res) => {
  const reason = (req.body || {}).reason;
  if (reason !== undefined && text(reason, 200) === null) return badRequest(res, 'reason must be a string of at most 200 characters');
  const ctrl = liveController(req, res);
  if (!ctrl) return;
  ctrl.stop(reason, actorOf(req));
  res.status(202).json({ ok: true });
});

// Stop all: latch the halt for every process, then kill every live runtime. Never behind the flag: it must work when the feature is off.
app.post('/api/computer-use/kill', async (req, res) => {
  const by = actorOf(req);
  try {
    await haltAll({ by });
    const killed = await killAllLive({ by });
    res.json({ killed });
  } catch (err) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

app.post('/api/computer-use/clear-halt', on, async (req, res) => {
  try {
    await clearHalt({ by: actorOf(req) });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

app.get('/api/computer-use/status', on, async (_req, res) => {
  const s = computerUseSettings();
  const runIdOf = (sid) => [...runs.values()].find((r) => r.orch?.cuController?.()?.sid === sid)?.id ?? null;
  const live = [...liveSessions().values()].map((c) => ({ runId: runIdOf(c.sid), sid: c.sid, state: c.snapshot().state }));
  res.json({
    flag: flagEnabled('computerUse'), realDesktop: !!s.realDesktop, halted: isHalted(), haltedAt: s.haltedAt ?? null,
    live, runtime: await runtimeStatus(),
  });
});
}
