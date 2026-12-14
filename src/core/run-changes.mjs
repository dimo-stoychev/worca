// src/core/run-changes.mjs — Ask for changes on a plain run (plan 08, C5): the Changes card of a finished run, its
// start (a round on the same branch, or a follow-up from the base once merged), the rule of the tool propose_changes
// and the facts of the run a chat follows. Nothing here knows a feature; the Shaper's half stays in
// src/core/shape/changes.mjs and calls these. Pure over injected deps where it starts runs (startRun(body, extra),
// nextRound, inherit), so the rules are tested without Express.
import { readStoreMeta, projectDirOfRow } from './artifacts.mjs';
import { roundsOf, roundOrigin } from './run-rounds.mjs';
import { runLanding, changesCardVerb } from '../shared/run-landing.mjs';

export { runLanding, changesCardVerb };

export const CHANGES_TEXT_MAX = 4000;
const clip = (t) => String(t || '').trim().slice(0, CHANGES_TEXT_MAX);
const firstLine = (t) => clip(t).split('\n')[0].slice(0, 80);
const startError = (r) => ({ ok: false, status: r.status, error: (r.body && r.body.error) || 'could not start' });

// ---- the facts runLanding reads, from the DB. `deps` = the server's readers: { findPipelineRowById, readPrState,
// readRunTags, readRunLabels }.
const FINISHED = new Set(['done', 'stopped', 'error']);
const LIVE_ROUND = new Set(['running', 'starting', 'paused']);
const parse = (t) => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
const tagsOf = (deps, pid) => { try { return (pid && deps.readRunTags(pid)) || []; } catch { return []; } };
const labelsOf = (deps, pid) => { try { return (pid && deps.readRunLabels && deps.readRunLabels(pid)) || []; } catch { return []; } };

/** The landing facts of a plain run (round 1's, for a round). A workspace run or no row: null. */
export function runLandingFacts(pipelineId, deps) {
  if (!pipelineId) return null;
  const origin = roundOrigin(pipelineId);
  const row = deps.findPipelineRowById(origin);
  if (!row || row.target === 'workspace') return null;
  const rounds = roundsOf([row.id]).get(row.id) || [];
  return { feature: null, run: { pipelineId: row.id, title: row.title || 'this run', status: row.status, projectDir: row.is_test ? projectDirOfRow(row) : readStoreMeta(row.project_key)?.path ?? null,
    finished: FINISHED.has(row.status) && !rounds.some((r) => LIVE_ROUND.has(r.status)),
    branch: parse(row.branch), pr: deps.readPrState(row.id), rounds: 1 + rounds.length, tags: tagsOf(deps, row.id), labels: labelsOf(deps, row.id),
    guardrailsId: row.guardrails_id || null } };
}

/** The `changes` card (state 'proposed') of a plain run. `run` is the start body: a round on the same branch, or a
 *  follow-up from the base (D3, D18), with the origin's tags (D19), labels and guardrail set. → null with no landing. */
export function runChangesCard({ text, run }) {
  const landing = runLanding(run);
  if (!landing) return null;
  const req = clip(text);
  const projectDir = run.projectDir || null;
  const tags = run.tags || [];
  const labels = run.labels || [];
  // The set of the run it changes, never the install default. A run with none stored sends none; the start then
  // guards a card start against a Permissive default (ui/server.mjs).
  const guardrailsId = run.guardrailsId || null;
  const withTags = (b) => ({ ...b, ...(guardrailsId ? { guardrailsId } : {}), ...(tags.length ? { tags } : {}), ...(labels.length ? { labels } : {}) });
  const body = landing.kind === 'round'
    ? withTags({ prompt: req, projectDir, sourceBranch: landing.target.sourceBranch, sameAsSource: true, syncBeforeStart: false })
    : withTags({ prompt: req, projectDir, ...(landing.target.sourceBranch ? { sourceBranch: landing.target.sourceBranch } : {}) });
  return { type: 'changes', text: req, landing, run: body, featureId: null, pipelineId: run.pipelineId || null };
}

/** A card's run started from the run it changes (`originId`): that run's engine (with the person's OK to run it
 *  unguarded, where it still applies), mock, night mode, MCP opt-outs, workflow, per-agent picks and attached files go
 *  with it (src/core/run-inherit.mjs; the card's own fields win), so a round of a Codex or mock run is not a Claude or
 *  real one, and a mockup attached to the run reaches its changes too. The files are copies in a folder worca owns,
 *  dropped once the new run has its own (`_dropOnceCopied`, startRunAs) or at once when it did not start.
 *  `deps.inherit` absent (a caller without the reader): the card's body as it is. */
export async function startFrom(deps, body, originId, extra = {}) {
  const got = deps.inherit && originId ? await deps.inherit(body, originId, { workflow: true }) : { body, extrasPaths: [], drop: null };
  const files = got.extrasPaths.length ? { _extrasPaths: got.extrasPaths, _dropOnceCopied: got.drop } : {};
  let r;
  try { r = await deps.startRun(got.body, { ...extra, ...files }); } catch (err) { await got.drop?.(); throw err; }
  if (!(r?.status >= 200 && r.status <= 299)) await got.drop?.();
  return r;
}

/** Start on a changes card: a round (a plain run's, or a feature's round card), or a plain run's follow-up from its
 *  base. deps = { startRun, nextRound?, inherit? }.
 *  @returns {Promise<{ok: true, result: object}|{ok: false, status: number, error: string}>} */
export async function applyRunChanges(card, deps) {
  const { kind, target } = card.landing;
  if (kind === 'round') {
    // The number is taken now, not when the card was posted: a Watch PR fix round may have run in between (D20).
    const round = deps.nextRound ? deps.nextRound(target.roundOf) : target.round;
    const _roundOf = { pipelineId: target.roundOf, round, request: firstLine(card.text) };
    const r = await startFrom(deps, card.run, target.roundOf, { _roundOf });
    return r.status < 300 ? { ok: true, result: { runId: r.body.runId, round, pr: (target.pr && target.pr.number) || null } } : startError(r);
  }
  const r = await startFrom(deps, card.run, card.pipelineId);         // a plain run's follow-up from its base
  return r.status < 300 ? { ok: true, result: { runId: r.body.runId } } : startError(r);
}

/** The rule of propose_changes on a plain run. `run` = the run the chat follows (its landing facts' run), `facts` =
 *  those landing facts. → { ok: true, card } | { ok: false, error } — the error is what the model reads. */
export function runChangesFit(input, run, facts) {
  const no = (error) => ({ ok: false, error });
  const raw = String((input && input.request) || '').trim();
  if (!raw) return no('request is required');
  if (raw.length > CHANGES_TEXT_MAX) return no(`request must be at most ${CHANGES_TEXT_MAX} characters`);
  if (!run) return no('this run has no single branch to change');
  if (run.finished === false) return no('the run is still going');
  const card = runChangesCard({ text: raw, run: (facts && facts.run) || run });
  return card ? { ok: true, card } : no('this run has no single branch to change');
}

/** The links of one plain run's work: the same round origin. `links` = ask_run_links rows, newest first. */
function runLinksOf(links, pipelineId) {
  const origin = roundOrigin(pipelineId);
  return links.filter((l) => l.pipelineId && roundOrigin(l.pipelineId) === origin);
}

/** From the chat's links to the verdict on input { pipelineId, request }: the asked run (or a round of it) must be one
 *  the chat follows. deps = { findPipelineRowById, readPrState, readRunTags, readRunLabels }. */
export function runChangesCheck(input, links, deps) {
  const pid = String((input && input.pipelineId) || '');
  const mine = pid ? runLinksOf(links || [], pid) : [];
  if (!mine.length) return { ok: false, error: `this chat does not follow run ${pid || '(none)'}` };
  const facts = runLandingFacts(mine[0].pipelineId, deps);
  return runChangesFit(input, (facts && facts.run) || null, facts);
}

/** The read-only facts of the run a chat follows (the turn context), or null. */
export function runThreadFacts(run) {
  const prOf = (pr) => (pr && pr.url ? { number: pr.number ?? null, state: String(pr.state || 'open').toLowerCase() } : null);
  return run ? { run: { id: run.pipelineId, title: run.title, status: run.status || '', finished: run.finished !== false, pr: prOf(run.pr), rounds: run.rounds || 1 } } : null;
}
