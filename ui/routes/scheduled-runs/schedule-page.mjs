// ui/routes/scheduled-runs/schedule-page.mjs — feature "scheduled-runs" (docs/scheduled-runs.md): the reads the Schedules
// page adds. Registered BEFORE schedules.mjs (index.mjs): `GET /api/schedules/:id` there would take every
// `GET /api/schedules/<word>` registered after it.
import { actorOf, resolveIdentity } from '../../../src/core/identity.mjs';
import { cancelWaitingMembers, startChainAnyway } from '../../../src/core/schedule-chains.mjs';
import { listScheduleStarts } from '../../../src/core/schedule-history.mjs';
import { parseScheduledFor } from '../../../src/shared/schedule/recurrence.mjs';
import { badRequest, emitChanged, liveProbe, releaseAskCard, scheduleVerb } from '../../server.mjs';

/** An ISO instant with an offset or Z, as ms; null when absent; undefined when bad (a repeated key is bad too). */
function instantParam(v) {
  if (v === undefined) return null;
  if (typeof v !== 'string') return undefined;
  const p = parseScheduledFor(v);
  return p.ok ? p.ms : undefined;
}

/** A chain's id as runChains builds it: `p:<pipelineId>` or `t:<ticketId>`. */
const CHAIN_ID_RE = /^[pt]:[A-Za-z0-9_-]{1,80}$/;
const CHAIN_BUSY = 'This row of runs is busy. Try again in a moment.';
/** Chains with a bulk action in flight: one at a time per chain, whichever action. */
const chainsBusy = new Set();
/** The two verbs, called through this object so a test can hold one (an ES module export cannot be replaced). */
export const chainVerbs = { cancelWaitingMembers, startChainAnyway };

/** The chain id of a `{ chainId, expect? }` body (`expect` only where `fields` names it: the count a confirm named),
 *  or an error to answer 400 with. */
function chainIdOf(body, fields = ['chainId']) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const extra = Object.keys(b).find((k) => !fields.includes(k));
  if (extra !== undefined) return { error: `unknown field "${extra}"` };
  if (!(typeof b.chainId === 'string' && CHAIN_ID_RE.test(b.chainId))) return { error: 'invalid chainId' };
  if (b.expect !== undefined && !(Number.isInteger(b.expect) && b.expect >= 1 && b.expect <= 10000)) return { error: 'invalid expect' };
  return { chainId: b.chainId, expect: b.expect === undefined ? null : b.expect };
}

/** Run one bulk action on a chain: 400 for a bad body, 409 while another runs on it; `act` answers { status, body }. */
async function chainAction(req, res, action, act, fields) {
  const v = chainIdOf(req.body, fields);
  if (v.error) return badRequest(res, v.error);
  if (chainsBusy.has(v.chainId)) return res.status(409).json({ error: CHAIN_BUSY });
  chainsBusy.add(v.chainId);
  try {
    const r = await act(v.chainId, v);
    if (r.status === 200) {
      emitChanged('schedules-changed', action);
      emitChanged('notifications-changed');
    }
    res.status(r.status).json(r.body);
  } catch (err) {
    res.status(500).json({ error: err && err.message ? err.message : String(err) });
  } finally { chainsBusy.delete(v.chainId); }
}

export function register(app) {

// GET /api/schedules/history?limit=&offset=&from=&to= -> { starts } — past starts, newest first, with their outcome
// (Done, the calendar's month). limit: a whole number from 1 (above 500 reads 500); offset: how many of the newest to
// skip (Done's Load more past 500); from/to: ISO instants, both inclusive.
app.get('/api/schedules/history', (req, res) => {
  const q = req.query || {};
  let limit;
  if (q.limit !== undefined) {
    if (typeof q.limit !== 'string' || !/^\d+$/.test(q.limit) || Number(q.limit) < 1) return badRequest(res, 'invalid limit');
    limit = Number(q.limit);
  }
  let offset;
  if (q.offset !== undefined) {
    if (typeof q.offset !== 'string' || !/^\d+$/.test(q.offset) || !Number.isSafeInteger(Number(q.offset))) return badRequest(res, 'invalid offset');
    offset = Number(q.offset);
  }
  const fromMs = instantParam(q.from);
  if (fromMs === undefined) return badRequest(res, 'invalid from');
  const toMs = instantParam(q.to);
  if (toMs === undefined) return badRequest(res, 'invalid to');
  try {
    res.json({ starts: listScheduleStarts({ ...(limit === undefined ? {} : { limit }), ...(offset === undefined ? {} : { offset }), fromMs, toMs }) });
  } catch (err) {
    res.status(500).json({ error: err && err.message ? err.message : String(err) });
  }
});

// POST /api/schedules/chains/cancel-waiting { chainId, expect? } -> { canceled } — a plain chain's "Cancel the N that
// wait". `expect` is the N the confirm named: 409 and nothing canceled when another count waits now. A Chat card that
// scheduled a canceled ticket goes back to `proposed`, as the single DELETE does.
app.post('/api/schedules/chains/cancel-waiting', (req, res) => chainAction(req, res, 'cancel-waiting', async (chainId, { expect }) => {
  const r = await chainVerbs.cancelWaitingMembers(chainId, { by: actorOf(req), isLive: liveProbe, expect });
  if (r.error) return { status: r.status, body: { error: r.error } };
  for (const t of r.tickets || []) releaseAskCard(t);
  return { status: 200, body: { canceled: r.canceled } };
}, ['chainId', 'expect']));

// POST /api/schedules/chains/start-anyway { chainId } -> what POST /api/schedules/:id/run-now answers for run N, the
// stopped chain's first missed member; once it started, the missed members after it wait for it again.
app.post('/api/schedules/chains/start-anyway', (req, res) => chainAction(req, res, 'start-anyway', (chainId) => {
  const by = actorOf(req);
  const bySource = resolveIdentity(req).source;
  return chainVerbs.startChainAnyway(chainId, { by, bySource, isLive: liveProbe, runNow: (id) => scheduleVerb('run-now', id, {}, { by, bySource }) });
}));

}
