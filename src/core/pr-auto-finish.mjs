// src/core/pr-auto-finish.mjs
// "Create a PR when a run finishes": the server-side step that runs once a run has settled (after teardown committed its
// work). It reads the decision the run saved at its start (pipelines.pr_auto, src/core/pr-auto.mjs) and opens the PR through
// the server's own PR paths, attributed to the person who started the run. A run sequence's member follows its sequence
// (plan 04 C11): `stacked` opens a PR per member, `one` opens one PR when the sequence ends. A growing sequence's planning
// run (chat flow C15, its member with `plans: true`) holds no work of the sequence's: it waits like every member until the
// sequence ends, then records a quiet `skipped`, and it is never in the one PR.
// Nothing here changes a run's status or throws into the caller: every problem becomes a recorded, logged outcome.

import { PR_OPEN_LABELS, PR_SEQUENCE_WAITING, prExemptText } from '../shared/pr-auto.mjs';
import { readRunPrAuto, setRunPrOutcome, logToRun } from './pr-auto.mjs';
import { readPrState, readMemberPrStates, readPipelineStateById } from './artifacts.mjs';
import { branchExists, commitsAhead } from './git-info.mjs';
import { addNotification } from './notifications.mjs';
import { withBillTo, normalizeBillTo } from './billing.mjs';
import { asPersonMode } from './github-credentials.mjs';
import { personGithubToken } from './broker-client.mjs';
import { forgeOf, parseRemoteUrl } from './forge.mjs';
import { workspaceMembers, liveFeature } from './workspace-prs.mjs';
import { readRunSequence, sequenceOfPipeline, sequenceOwner, setSequencePrUrl } from './run-sequences.mjs';
import { RETAIN_REASONS } from './run-manifest.mjs';
import { memberRunNumber } from '../shared/run-sequence-words.mjs';

const SETTLED = new Set(['done', 'error', 'stopped']);
const NOT_OPENED = 'Pull request not opened';
const SEQUENCE_CANCELED = 'the run sequence was canceled';
/** C15: the outcome a growing sequence's planning run records when its sequence ends. */
export const SEQUENCE_PLANNING_NO_PR = 'the planning run of a run sequence opens no pull request';
/** openSequencePr's answer when no finished member kept a branch (recorded as skipped, not failed). */
export const NO_WORK = 'the runs committed no work';

/**
 * Can the starter's own GitHub account push? Only asked when PRs must go out as a person (WORCA_GH_AS_PERSON) and a target
 * remote is on GitHub. It never falls back to worca's credential, even in `prefer` mode.
 * @returns {Promise<{ok:true}|{ok:false, reason:string}>}
 */
export async function accountCheck({ startedBy, repoUrls = [], env = process.env, personGithubToken: tokenFor = personGithubToken } = {}) {
  if (!asPersonMode(env)) return { ok: true };
  if (!repoUrls.some((url) => forgeOf(parseRemoteUrl(url)) === 'github')) return { ok: true };
  const person = normalizeBillTo(startedBy);
  const who = person && person !== 'local' ? person : null;
  if (!who) {
    return { ok: false, reason: `pull requests on this deployment go out as the person who started the run, and ${startedBy || 'nobody'} is not a signed-in person` };
  }
  try { await tokenFor(who); return { ok: true }; }
  catch (err) {
    return { ok: false, reason: `${who} has no usable GitHub account for pushes (${err?.message || err}). Connect one in Settings › My credentials, then use Create PR.` };
  }
}

let current = null;
export function setPrAutoFinisher(finisher) { current = finisher || null; }
export function prAutoFinisher() { return current; }

const DEFAULTS = {
  readRunPrAuto, setRunPrOutcome, logToRun,
  readPrState, readMemberPrStates, readState: readPipelineStateById, branchExists, commitsAhead, addNotification, withBillTo, accountCheck,
  readRunSequence, sequenceOfPipeline, sequenceOwner, setSequencePrUrl, noteSequenceStates: async () => {},
  now: () => new Date().toISOString(),
  pushRemoteUrls: async () => [], changed: () => {},
};

const urlsOf = (r) => (Array.isArray(r.prs) ? r.prs.filter((p) => p.url && !p.existed).map((p) => p.url) : [r.url]);
const stepOf = (c) => (c && c.step ? ` at git ${c.step}` : '');
const keptBranch = (st) => (st ? [st.branch, ...Object.values(st.branches || {})].find((b) => b && b.commitFailed) : null);
/** 07-3 C18.10 (Δ3): "PR when done" only — a record kept because the run's steps do not change the project failed no
 *  commit, so `gate` goes on to its "no commits ahead" arm. keptBranch stays as it is: a sequence's one PR still refuses
 *  such a member, whose branch holds none of its files. */
const commitFailedBranch = (st) => (st ? [st.branch, ...Object.values(st.branches || {})]
  .find((b) => b && b.commitFailed && b.commitFailed.code !== RETAIN_REASONS.NOT_WRITTEN) : null);

/** The gate's "commit failed" reason for a run (null when none). */
export function commitFailedReason(st) {
  const failed = commitFailedBranch(st);
  return failed ? `the run kept uncommitted work (commit failed${stepOf(failed.commitFailed)})` : null;
}

/** The gate's "no commits" reason for a run (null when its branch holds work, or the run is a workspace run). */
export async function noWorkReason(st, { branchExists: exists = branchExists, commitsAhead: ahead = commitsAhead } = {}) {
  if (st.target === 'workspace') return null;
  const feature = liveFeature(st.branch);   // 07-3 C14: a dropped name may be a newer run's branch
  if (!feature || !(await exists(st.projectDir, feature)) || !((await ahead(st.projectDir, st.branch.source, feature)) > 0)) {
    return `the run committed no work on ${feature || 'a branch'}`;
  }
  return null;
}

/** The first done, non-planning member whose run kept uncommitted work (a sequence's one PR refuses it), else null. */
export function uncommittedMember(members, readState) {
  return members.find((m) => m.state === 'done' && m.run && !m.plans && keptBranch(readState(m.run))) || null;
}

/**
 * @param {object} deps  the server's: openRunPrs(pipelineId, { draft, actor, onDraftFallback }), openMemberPr(pipelineId, {…}),
 *   openSequencePr(view, { actor, draft, onDraftFallback }), noteSequenceStates(), changed(kind),
 *   pushRemoteUrls(repoDirs) → Promise<string[]>; any core dep above can be replaced (tests).
 */
export function createPrAutoFinisher(deps = {}) {
  const d = { ...DEFAULTS, ...deps };
  const runsBusy = new Set();
  const sequencesBusy = new Set();
  const outcome = (status, final, extra = {}) => ({ status, final, ...extra, at: d.now() });
  // Run-log lines are appended in order, and each entry point waits for them before it settles.
  let logChain = Promise.resolve();
  const say = (pipelineId, level, text) => { if (pipelineId) logChain = logChain.then(() => d.logToRun(pipelineId, level, text)).catch(() => {}); };

  function notifyProblem({ pipelineId = null, projectDir = null, message }) {
    try {
      d.addNotification({ kind: 'pr_auto', severity: 'problem', pipelineId, projectDir, title: NOT_OPENED, message });
      d.changed('notifications-changed');
    } catch { /* a notification is a hint */ }
  }
  const draftFallbackLogger = (pipelineId) => ({ memberKey, name, error }) => say(pipelineId, 'warn',
    `Draft pull requests are not available for ${name || memberKey || 'this repository'} (${error}): opened it ready for review instead.`);

  /** A recorded outcome: `skipped` and `failed` are logged as "Pull request not opened: …" unless `quiet`. */
  function record(pipelineId, o, { quiet = false } = {}) {
    d.setRunPrOutcome(pipelineId, o);
    if (!quiet && (o.status === 'skipped' || o.status === 'failed')) say(pipelineId, o.status === 'failed' ? 'warn' : 'info', `${NOT_OPENED}: ${o.reason}`);
    return o;
  }

  const repoDirsOf = (st) => (st.target === 'workspace'
    ? workspaceMembers(st).filter((m) => m.workMode !== 'folder' && m.projectDir).map((m) => m.projectDir)
    : [st.projectDir].filter(Boolean));

  /** Steps 6-10 shared by a run and a stacked sequence member: null when the PR may be opened, else the outcome that stops it. */
  async function gate(st, final) {
    if (st.status !== 'done') return record(st.id, outcome('skipped', false, { reason: `the run ended with status ${st.status}` }));
    const failedReason = commitFailedReason(st);
    if (failedReason) return record(st.id, outcome('skipped', final, { reason: failedReason }));
    const had = d.readPrState(st.id);
    const memberPrs = Object.values(d.readMemberPrStates(st.id) || {});
    const live = [had, ...memberPrs].find((p) => p && p.url && p.state !== 'CLOSED');
    if (live) return record(st.id, outcome('skipped', final, { reason: `the run already has one (${live.url})` }));
    const noWork = await noWorkReason(st, d);
    if (noWork) return record(st.id, outcome('skipped', final, { reason: noWork }));
    const account = await d.accountCheck({ startedBy: st.startedBy, repoUrls: await d.pushRemoteUrls(repoDirsOf(st)) });
    if (!account.ok) {
      notifyProblem({ pipelineId: st.id, projectDir: st.projectDir, message: account.reason });
      return record(st.id, outcome('failed', final, { reason: account.reason }));
    }
    return null;
  }

  const openedLine = (draft, url) => `Opened ${draft ? 'a draft pull request' : 'a pull request ready for review'}: ${url}`;

  async function openRun(st, pa) {
    const stopped = await gate(st, true);
    if (stopped) return stopped;
    const wantDraft = pa.open === 'draft';
    const r = await d.withBillTo(st.startedBy, () => d.openRunPrs(st.id, { draft: wantDraft, actor: st.startedBy || 'worca', onDraftFallback: draftFallbackLogger(st.id) }));
    if (r.ok) {
      if (r.existed) return record(st.id, outcome('skipped', true, { reason: `the run already has one (${r.url})` }));
      const draft = !!r.newDraft;
      for (const url of urlsOf(r)) say(st.id, 'info', openedLine(draft, url));
      for (const p of r.prs || []) if (!p.url) say(st.id, 'warn', `${NOT_OPENED} for ${p.name}: ${p.error}`);
      d.changed('pipelines-changed');
      return record(st.id, outcome('opened', true, { urls: urlsOf(r), draft, fellBack: !!r.fellBack }));
    }
    if (r.error === 'the run changed no repository') return record(st.id, outcome('skipped', true, { reason: r.error }));
    notifyProblem({ pipelineId: st.id, projectDir: st.projectDir, message: r.error });
    return record(st.id, outcome('failed', true, { reason: r.error }));
  }

  /** A stacked sequence member's own PR, on its stacked base. */
  async function openOwnMemberPr(st, wantDraft, final) {
    const stopped = await gate(st, final);
    if (stopped) return stopped;
    const r = await d.withBillTo(st.startedBy, () => d.openMemberPr(st.id, { actor: st.startedBy || 'worca', draft: wantDraft, onDraftFallback: draftFallbackLogger(st.id) }));
    if (!r.ok) {
      notifyProblem({ pipelineId: st.id, projectDir: st.projectDir, message: r.error });
      return record(st.id, outcome('failed', final, { reason: r.error }));
    }
    if (r.existed || r.pr?.existed) return record(st.id, outcome('skipped', final, { reason: `the run already has one (${r.pr.url})` }));
    const draft = !!r.newDraft;
    say(st.id, 'info', openedLine(draft, r.pr.url));
    d.changed('pipelines-changed');
    return record(st.id, outcome('opened', final, { urls: [r.pr.url], draft, fellBack: !!r.fellBack }));
  }

  /** Plan 04 C11: a run sequence's member follows the sequence's setting, never its own; then the sequences' states are
   *  read (the last member has no dependents to nudge a tick). */
  async function settleSequenceMember(st, seq) {
    try { return await sequenceMemberOutcome(st, d.readRunSequence(seq.id)); }
    finally {
      try { await d.noteSequenceStates(); } catch { /* the next tick reads them */ }
    }
  }

  async function sequenceMemberOutcome(st, v) {
    if (st.status !== 'done') return record(st.id, outcome('skipped', false, { reason: `the run ended with status ${st.status}` }));
    if (!v) return null;
    if (v.pr.open === 'none') return record(st.id, outcome('skipped', true, { reason: `the run sequence's setting is ${PR_OPEN_LABELS.none}` }), { quiet: true });
    // C15: the planning run never opens its own (the door refuses plans first with stacked; an older row may still hold it).
    const planning = v.members.some((m) => m.plans && m.run === st.id);
    if (planning && v.pr.mode === 'stacked') return record(st.id, outcome('skipped', true, { reason: SEQUENCE_PLANNING_NO_PR }), { quiet: true });
    if (v.pr.mode === 'stacked') return openOwnMemberPr(st, v.pr.open === 'draft', true);   // canceled or not (D10)
    if (v.canceledAt) return record(st.id, outcome('skipped', true, { reason: SEQUENCE_CANCELED }), { quiet: true });
    const o = outcome('waiting', false, { reason: PR_SEQUENCE_WAITING });
    d.setRunPrOutcome(st.id, o);
    say(st.id, 'info', PR_SEQUENCE_WAITING);
    return o;
  }

  async function settle(settled) {
    if (!settled?.id || !SETTLED.has(settled.status)) return null;
    const pa = d.readRunPrAuto(settled.id);
    if (!pa || pa.outcome?.final) return null;
    // The settled state, with the starter the row holds when a resumed run's in-memory state has none.
    const st = settled.startedBy ? settled : { ...settled, startedBy: d.readState(settled.id)?.startedBy ?? null };
    const seq = d.sequenceOfPipeline(st.id);
    if (seq) return settleSequenceMember(st, seq);
    if (pa.exempt) return record(st.id, outcome('skipped', st.status === 'done', { reason: prExemptText(pa.exempt) }), { quiet: true });
    if (pa.open === 'none') return record(st.id, outcome('skipped', true, { reason: `the run's setting is ${PR_OPEN_LABELS.none}` }), { quiet: true });
    return openRun(st, pa);
  }

  async function afterSettled(st) {
    const id = st?.id;
    if (!id || runsBusy.has(id)) return null;
    runsBusy.add(id);
    try { return await settle(st); }
    catch (err) {
      const reason = `the pull request step failed: ${err?.message || err}`;
      try { return record(id, outcome('failed', st.status === 'done', { reason })); } catch { return null; }
    } finally { runsBusy.delete(id); await logChain; }
  }

  /**
   * Plan 04 C11: a sequence ended (its `ended` event) or was canceled (Cancel the rest). Under "one pull request at the end"
   * it opens the one PR from the last finished member, or gives every done member a final outcome saying why not (Δ3).
   * Never rejects: nothing awaits the event (Δ6).
   */
  async function onSequenceEnded(id) {
    if (!id || sequencesBusy.has(id)) return null;
    sequencesBusy.add(id);
    let done = [];
    let planning = null;
    const attempt = { tried: false, opened: false };   // an attempt that ended without a PR tells the group page (finally)
    try {
      const v = d.readRunSequence(id);
      if (!v || v.pr.mode !== 'one' || v.pr.open === 'none' || v.pr.url) return null;
      // C15: the planning run is never in the one PR; once the sequence ended (done or canceled) its wait ends too.
      if (v.canceledAt || v.state === 'done') planning = v.members.find((m) => m.plans && m.state === 'done' && m.run) || null;
      done = v.members.filter((m) => m.state === 'done' && m.run && !m.plans);
      return await endSequence(v, done, attempt);
    } catch (err) {
      console.error(`[worca] run sequence ${id}: the pull request step failed: ${err?.message || err}`);
      try { return settleMembers(done, outcome('failed', true, { reason: `the pull request step failed: ${err?.message || err}` })); } catch { return null; }
    } finally {
      if (planning) {
        try { record(planning.run, outcome('skipped', true, { reason: SEQUENCE_PLANNING_NO_PR }), { quiet: true }); } catch { /* a record is a hint */ }
      }
      sequencesBusy.delete(id);
      if (attempt.tried && !attempt.opened) { try { d.changed('run-groups-changed'); } catch { /* a broadcast is a hint */ } }
      await logChain;
    }
  }

  function settleMembers(members, o, opts) {
    for (const m of members) record(m.run, o, opts);
    return o;
  }

  async function endSequence(v, done, attempt) {
    if (v.canceledAt) return settleMembers(done, outcome('skipped', true, { reason: SEQUENCE_CANCELED }), { quiet: true });
    if (v.state !== 'done' || !done.length) return null;
    attempt.tried = true;
    const owner = d.sequenceOwner(v.id) || {};
    const logTo = done[done.length - 1].run;
    const kept = uncommittedMember(done, d.readState);
    if (kept) {
      const why = `run ${memberRunNumber(v, kept) ?? kept.position} kept uncommitted work, so the last branch does not hold every run's work. Create each run's PR from its page.`;
      const text = `One pull request for “${v.title}” was not opened: ${why}`;
      notifyProblem({ pipelineId: kept.run, projectDir: owner.projectDir || null, message: text });
      say(kept.run, 'warn', text);
      return settleMembers(done, outcome('skipped', true, { reason: why }), { quiet: true });
    }
    const starter = owner.createdBy || null;   // the one PR is pushed as the person who started the sequence
    const account = await d.accountCheck({ startedBy: starter, repoUrls: await d.pushRemoteUrls(owner.projectDir ? [owner.projectDir] : []) });
    if (!account.ok) {
      notifyProblem({ pipelineId: logTo, projectDir: owner.projectDir || null, message: `${NOT_OPENED} for “${v.title}”: ${account.reason}` });
      return settleMembers(done, outcome('failed', true, { reason: account.reason }));
    }
    let fellBack = false;
    const r = await d.withBillTo(starter, () => d.openSequencePr(v, { actor: starter || 'worca', draft: v.pr.open === 'draft',
      onDraftFallback: (e) => { fellBack = true; draftFallbackLogger(logTo)({ ...e, name: `“${v.title}”` }); } }));
    if (r && r.ok) {
      attempt.opened = true;
      d.setSequencePrUrl(v.id, r.url);
      const draft = !!r.newDraft;
      say(logTo, 'info', openedLine(draft, r.url));
      d.changed('pipelines-changed');
      d.changed('run-groups-changed');
      return settleMembers(done, outcome('opened', true, { urls: [r.url], draft, fellBack: fellBack || !!r.fellBack }), { quiet: true });
    }
    const reason = r?.error || 'the pull request could not be opened';
    if (reason === NO_WORK) return settleMembers(done, outcome('skipped', true, { reason }));
    notifyProblem({ pipelineId: logTo, projectDir: owner.projectDir || null, message: `${NOT_OPENED} for “${v.title}”: ${reason}` });
    return settleMembers(done, outcome('failed', true, { reason }));
  }

  /** True while onSequenceEnded(id) is still working: the sequence is about to open its own pull request. */
  const isOpeningSequence = (id) => sequencesBusy.has(id);
  const isSettlingRun = (id) => runsBusy.has(id);
  return { afterSettled, onSequenceEnded, isOpeningSequence, isSettlingRun };
}
