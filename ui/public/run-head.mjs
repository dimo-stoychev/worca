// ui/public/run-head.mjs — slice 3: the run page card's status head (the page's status words, the head buttons, the
// View PR ▾ items) and its read-only route of where the work is (s2), for both run pages. Pure: headModel / routeModel
// read the facts app.js builds (headFactsOf); renderHeadButtons / renderRoute draw over the host's ownerDocument, never
// fetch.
import { icon, runIcon, RUN_ICON } from './icons.mjs';
import { copyButton } from './copy-button.mjs';
import { CREATE_PR_LABEL, VIEW_PRS_LABEL, viewPrLabel } from './ship-words.mjs';
import { isSafeHref } from './actions-view.mjs';
import { PR_SEQUENCE_WAITING, prExemptText, prSourceText } from '../../src/shared/pr-auto.mjs';
import { isGrowStop, sequenceStopAlso } from '../../src/shared/run-sequence-words.mjs';
import { prWatchWaiting } from './chat/pr-watch-words.mjs';

// Watch PR (#619), moved from app.js: the route and the Overview's PR rows read one wording.
export const HD_PR_WATCH_ACTIVE = new Set(['starting', 'fixing', 'publishing']);
// Words only while the watch is doing something: the switch already says on or off.
export function hdPrWatchLabel(state) {
  if (HD_PR_WATCH_ACTIVE.has(state.status) && state.resolving) return 'Resolving conflicts';
  if (HD_PR_WATCH_ACTIVE.has(state.status) && state.mergingBase) return `Merging ${state.mergingBase} in`;
  if (!state.watching) return HD_PR_WATCH_ACTIVE.has(state.status) ? 'Disabled (finishing)' : '';
  if (HD_PR_WATCH_ACTIVE.has(state.status)) return 'Fixing';
  return state.status === 'needs-person' ? 'Needs a person' : '';
}

// Push (a run on its source branch): the label stays short (a long branch would widen the button past the card), the
// tooltip names the branch. `push` is the record's push state ({ state, remote }, refs only) or null.
export function pushLabel(push) { return push?.state === 'pushed' ? `Pushed to ${push.remote}` : 'Push'; }
export function pushTip(branch, push = null) {
  if (push?.state === 'pushed') return `${branch} is on ${push.remote}`;
  if (push?.state === 'diverged') return `${branch} and ${push.remote}/${branch} have diverged: pull or rebase ${branch}, then push`;
  return `Push to ${branch}`;
}

export const WATCH_HELP = 'Start a fix run when checks fail or a reviewer asks for changes';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const AMBER = Object.freeze({ state: 'needs-you', word: 'Needs you', dot: 'amber', symbol: null, pulse: false });
const GREEN = Object.freeze({ state: 'ready', word: 'Ready', dot: 'green', symbol: null, pulse: false });
const LIVE = new Set(['starting', 'working', 'paused', 'waiting']);
const btn = (id, label, extra = {}) => ({ id, label, ...extra });
const NONE = Object.freeze({ key: 'none', status: null, before: [], cta: null, after: [] });
const upper = (pr) => (pr ? String(pr.state || '').toUpperCase() : '');
const ADV = new Set(['advanced', 'expert']);
/** Today's Resolve rule, shared by the head and the ▾ menu: the watch answer is read, and no watch is fixing the
 *  conflict on its own (off, or waiting for a person). While the answer loads: false. */
export function canResolvePr(w) {
  // A fix run at work (a Resolve with Watch off runs one too) is not offered again.
  return !!w && !HD_PR_WATCH_ACTIVE.has(w.status) && (!w.watching || w.status === 'needs-person');
}
/** A live run, or a run asking a question (needs-you with no PR reason): no head, a working Changes node. Teardown has
 *  not run yet, so no kept work or folder copy can exist here. */
const isLive = (m) => LIVE.has(m.state) || (m.state === 'needs-you' && !m.prNeeds);
/** The model's Watch-stopped state (runModel gives it `ask-changes`): the row that needs you offers Ask for changes
 *  there (run page restyle run 07, case 9), never Fix conflicts. */
const watchStopped = (m) => (m.actions || []).includes('ask-changes');
/** The View PR ▾ menu's Fix conflicts rule (R-ux-4). The row that needs you offers the PR's Fix conflicts on its own
 *  rule (run-needs.mjs case 11); this one also holds on a failed or stopped run, whose row says the failure. */
export function showsFixConflicts(m, w) {
  return !!m && !watchStopped(m) && !!(m.pr && m.pr.id === 'conflicts') && canResolvePr(w);
}

// GitHub's verdicts that are not the checks line (git-info.mjs prMergeStatus): with one of them as the label, the checks
// line is the `detail`; otherwise the label IS the checks line.
const VERDICTS = new Set(['Draft', 'Merge conflicts', 'Changes requested', 'Review required', 'Out of date with the base branch',
  'Blocked by branch rules', 'Ready to merge']);

/** GitHub's verdict (GET /api/pr/checks `status.label`) as the In review detail: "Review required" reads as a wait. A
 *  label that is the checks line ("Checks running · 7 of 12 done") is the route's, never the head's: ''. */
export function verdictWords(status) {
  const label = status && typeof status.label === 'string' ? status.label : '';
  if (!VERDICTS.has(label)) return '';
  return label === 'Review required' ? 'waiting for a review' : label[0].toLowerCase() + label.slice(1);
}
/** "Build · failed · Implementation" (the model) → "Failed · Build · Implementation" (the request's page line). */
const failedLine = (line) => {
  const m = /^(.*?) · failed(?: · (.*))?$/.exec(String(line || ''));
  return m ? ['Failed', m[1], m[2]].filter(Boolean).join(' · ') : '';
};

// Try it (the head's local check-out): Check out, its setup, then the project's first service. The model is
// GET /api/runs/:id/actions (actions-view.mjs reads the same one); the checkout is History's row (`checkout.members[0]`),
// whose `setup` is the fresher source: ensureSetup writes it after the setup instance's last actions-changed frame.
const SERVICE_ON = new Set(['starting', 'running', 'ready']);
const TRY_TITLE = 'Check out the branch on this machine';

/** The checked-out member's first service (configured order) in the Actions model, and its live instance, else any
 *  live service of that member: what the head starts, opens and stops. Null without a checkout member or a model. */
export function tryServiceOf(checkout, model) {
  const co = checkout && Array.isArray(checkout.members) ? checkout.members[0] : null;
  if (!co || !model || !Array.isArray(model.members)) return null;
  const member = model.members.find((x) => x && x.projectKey === co.projectKey) || model.members.find((x) => x && x.branch) || null;
  if (!member) return null;
  const action = (Array.isArray(member.actions) ? member.actions : []).find((a) => a && a.kind === 'service') || null;
  const mine = (Array.isArray(model.instances) ? model.instances : [])
    .filter((s) => s && s.member === member.projectKey && s.kind === 'service' && SERVICE_ON.has(s.status));
  const live = (action && mine.find((s) => s.actionId === action.id)) || mine[0] || null;
  return { member, action, live };
}

/**
 * The head's Try it step: the `before` items of a run Check out would accept (`f.canTry`) or that is checked out
 * (`f.tryIt.checkout`). `f.tryIt`: { checkout: History's row checkout or null, actions: the Actions model or null while
 * it loads, busy: '' | 'checkout' | 'start' | 'stop' (a request in flight) }. Progress is a busy button (aria-disabled:
 * it keeps the focus); a failed setup is a note; the Actions tab link is Advanced only, like the tab.
 */
export function tryStep(f) {
  const t = f.tryIt || {};
  const co = t.checkout && Array.isArray(t.checkout.members) && t.checkout.members.length ? t.checkout.members[0] : null;
  const item = (id, label, extra = {}) => btn(id, label, { group: 'try', ...extra });
  const wait = (label, title = '') => item('try-wait', label, { busy: true, ...(title ? { title } : {}) });
  const note = (label, tone = '') => ({ id: 'try-note', label, note: true, ...(tone ? { tone } : {}) });
  if (!co) {
    if (t.busy === 'checkout') return [wait('Checking out…', TRY_TITLE)];
    return f.canTry ? [item('try', 'Try it', { title: TRY_TITLE })] : [];
  }
  const adv = ADV.has(f.level);
  const tab = (title) => (adv ? [item('try-actions', 'Actions', { title })] : []);
  const svc = tryServiceOf(t.checkout, t.actions);
  const setup = co.setup && typeof co.setup === 'object' ? co.setup : { status: 'none' };
  // `pending` alone is a kept checkout waiting for its first action; with the server's setup job in flight it runs.
  if (setup.status === 'running' || (setup.status === 'pending' && svc && svc.member.setupQueued)) {
    return [wait('Setting up…', svc && svc.member.setup ? `Running setup: ${svc.member.setup}` : 'Running the setup command')];
  }
  if (setup.status === 'failed' || setup.status === 'interrupted') {
    const why = setup.status === 'interrupted' ? 'Setup was interrupted' : `Setup failed${setup.exitCode != null ? ` (exit ${setup.exitCode})` : ''}`;
    return [note(why, 'bad'), ...tab("Open the run's Actions tab: the setup log and Run setup again")];
  }
  if (!t.actions) return [note('Checked out')];                    // the model is loading, or could not be read
  if (t.busy === 'stop') return [wait('Stopping…')];
  const live = svc && svc.live;
  if (live) {
    const name = live.label || (svc.action && svc.action.label) || 'the service';
    const stop = item('try-stop', 'Stop', { title: `Stop ${name} and free its port` });
    if (live.status !== 'ready' && !live.readyError) return [wait(`Starting ${name}…`), stop];
    const port = Object.values(live.ports || {})[0];
    const open = isSafeHref(live.url)
      ? [item('try-open', port != null ? `Open :${port}` : 'Open', { href: live.url, title: live.readyError || `Open ${name} in a new tab` })] : [];
    return [...open, stop];
  }
  const action = svc && svc.action;
  if (t.busy === 'start') return [wait(`Starting ${action ? action.label : 'the service'}…`)];
  if (action && t.actions.enabled !== false) {
    return [item('try-start', `Start ${action.label}`, { title: `Start ${action.label}. Open shows here once it is ready.` })];
  }
  return adv ? tab("Open the run's Actions tab") : [note('Checked out')];
}

/**
 * The card head for one run: `status` overrides the page model's dot / word / line (null keeps the model's),
 * `before` and `after` are head buttons around the PR control `cta` (paintPrCta's state, or null).
 * @param {object} f headFactsOf(…) in app.js
 */
export function headModel(f) {
  return withBranchActs(runHead(f), f);
}

/** Run page restyle 10 (C6, D6): one head as two. `bar` is the finished run's buttons, which sit in the header's group
 *  (`.rd-bar-result`): the Try it step (every `group: 'try'` item and its note), the pull request control, a workspace's
 *  Create PR (`ship`) and Report. `rest` is the branch's own buttons (`.rd-head-acts`, which ends the route's current
 *  row), never the control. Both keep the head's key and status and the items' order; the input is not changed. */
const BAR_AFTER = new Set(['ship', 'report']);
const inBarBefore = (b) => b.group === 'try' || b.id === 'try-note';
export function headSplit(head) {
  const { key, status } = head;
  return {
    bar: { key, status, before: head.before.filter(inBarBefore), cta: head.cta, after: head.after.filter((b) => BAR_AFTER.has(b.id)) },
    rest: { key, status, before: head.before.filter((b) => !inBarBefore(b)), cta: null, after: head.after.filter((b) => !BAR_AFTER.has(b.id)) },
  };
}

/** Issue 1692: the branch's own buttons join the head's group. `f.published` ({ state, remote } of the run's branch, or
 *  null) gives Publish / Push changes; `f.baseLine` (the stored base check, app.js baseLineOf) gives Update and
 *  Re-check. Fix conflicts is the row that needs you's (run 07, S16, case 11), with Fix in terminal in its menu; the head
 *  keeps Fix in terminal only where the row does not carry it. Advanced and up, as the buttons were under the title.
 *  Never on a live run, a workspace, a folder copy or kept work. */
const FIX_IN_TERMINAL = Object.freeze({ id: 'base-terminal', label: 'Fix in terminal', icon: 'terminal' });
// Unused since run 07 (S16), with onHeadMenu and renderHeadButtons' split; not in run 08's T21 list, so a later
// clean-up deletes them.
const FIX_TITLE = 'Merge the base branch into this branch in a fix run';
function withBranchActs(head, f) {
  const pub = f.published || null;
  const base = f.baseLine || null;
  if ((!pub && !base) || !f.gitChrome || f.workspace || f.kept || isLive(f.m || {}) || head.key === 'folder' || head.key === 'kept') return head;
  const adv = { minLevel: 'advanced' };
  const before = [...head.before];
  const after = [...head.after];
  if (pub && pub.state === 'unpublished') before.push(btn('publish', 'Publish', { ...adv, title: 'Push this branch to a remote, without a pull request' }));
  if (pub && pub.state === 'moved') before.push(btn('publish', 'Push changes', { ...adv, title: 'Push the new commits of this branch' }));
  if (base && base.canUpdate) before.push(btn('base-update', 'Update', { ...adv, title: 'Merge the base branch into this branch' }));
  if (base && base.recheck) before.push(btn('base-recheck', 'Re-check', { ...adv, title: 'Check this branch against its base again' }));
  if (base && base.canResolve) {
    if (!ADV.has(f.level)) return { ...head, before, after };   // Simple shows nothing of the fix: its head stays whole
    const terminal = btn('base-terminal', FIX_IN_TERMINAL.label, { ...adv, icon: FIX_IN_TERMINAL.icon });
    if (base.prOpen) {
      // The row's case 11 carries Fix in terminal in its menu exactly while it offers the pull request's fix run (a done
      // run whose head is `conflicts` has no higher case): everywhere else the head keeps the terminal.
      if (!(head.key === 'conflicts' && canResolvePr(f.prStatus && f.prStatus.watch))) after.push(terminal);
    } else if (head.key === 'failed' || head.key === 'stopped') {
      // The row says the failure (cases 7 and 8 outrank 11), and a single run hides the Overview's base-check buttons:
      // the terminal stays here. Fix conflicts in a fix run is then offered nowhere (S16 + D1).
      after.push(terminal);
    } else {
      // No pull request yet: the row's Fix conflicts is the way to a PR, so Create PR steps aside until it is done. Try it
      // stays: the branch holds all the work, and trying it never needs the base merged in.
      return { ...head, before, cta: head.cta && head.cta.state === 'create' ? null : head.cta, after };
    }
  }
  return { ...head, before, after };
}

function runHead(f) {
  const m = f.m || {};
  // Only a truly live run (or one asking a question) comes before the kept work: kept work and a pending folder copy
  // are recovery the glance has no other home for (the banners are gone), and teardown leaves them on a run whose
  // state is failed, stopped or done alike, so they are tested before the failed and stopped heads.
  if (isLive(m)) return { ...NONE, key: 'live' };
  const report = m.state === 'failed' ? [btn('report', 'Report', { title: 'Report this run' })] : [];
  const failed = m.state === 'failed' ? failedLine(m.line) : '';
  if (f.kept) {
    // A failed run keeps its failure line (the bigger news) and its Report; any other run reads the amber kept line.
    // Discard and Apply to branch are the row that needs you's (run 07, S16, case 2). 07-3 C18.11: a run whose steps do
    // not change the project left its files uncommitted on purpose.
    const keptLine = f.kept.notWritten ? 'Needs you · the changes were left uncommitted: this run\'s steps do not change the project'
      : 'Needs you · the changes could not be committed';
    const status = m.state === 'failed' ? (failed ? { line: failed } : null) : { ...AMBER, line: keptLine };
    return { ...NONE, key: 'kept', status, after: report };
  }
  if (f.folder && f.folder.state === 'pending') {
    // A pending copy is offered on a failed or stopped run too (the old .rd-apply-slot showed whenever applyBarModel did).
    return { key: 'folder', status: m.state === 'failed' ? (failed ? { line: failed } : null) : { ...GREEN, line: `Ready · ${plural(f.folder.total, 'file')} changed in a copy` }, cta: null,
      before: [btn('discard-folder', 'Discard')], after: [btn('apply-folder', 'Apply to folder', { primary: true }), ...report] };
  }
  if (m.state === 'failed') return { ...NONE, key: 'failed', status: failed ? { line: failed } : null, after: report };
  if (m.state === 'stopped') return { ...NONE, key: 'stopped' };
  if (!f.gitChrome) return NONE;
  if (f.workspace) return workspaceHead(f);
  // D2: the merged / ready / closed lines say where the work lands; conflicts are with the PR's real base.
  const base = landingOf(f) || 'the base branch';
  const prBase = f.base || base;
  const tryIt = tryStep(f);
  const pr = f.pr && f.pr.url ? f.pr : null;
  const s = upper(pr);
  // The base branch is the route's: the head says only the state.
  if (s === 'MERGED') return { ...NONE, key: 'merged', status: { line: 'Merged' }, cta: { state: 'merged', href: pr.url, menu: true } };
  if (s === 'OPEN') {
    // Run page restyle 10 (C6): the Try it step stays while the PR is open (the In review and Conflicts artboards); the
    // check-out reads the branch, never the PR's state.
    const cta = { state: 'view', href: pr.url, menu: true };
    if (watchStopped(m)) {
      // "Watch stopped" is the route's pull request row: the head says only Needs you, and the row that needs you offers
      // Ask for changes (run 07, case 9). The Runs list and the chat card keep the model's full line.
      return { ...NONE, key: 'watch-stopped', status: { line: 'Needs you' }, before: tryIt, cta };
    }
    // Fix conflicts is the row's (case 11); the head says the conflict.
    if (m.pr && m.pr.id === 'conflicts') return { ...NONE, key: 'conflicts', status: { ...AMBER, line: `Needs you · conflicts with ${prBase}` }, before: tryIt, cta };
    const words = verdictWords(f.prStatus && f.prStatus.status);
    return { ...NONE, key: 'in-review', status: m.state === 'in-review' ? { line: words ? `In review · ${words}` : 'In review' } : null, before: tryIt, cta };
  }
  if (f.notMergedBack) {
    return { ...NONE, key: 'not-merged-back', status: { ...AMBER, line: `Needs you · not merged back into ${f.source}` },
      before: [btn('how-to-merge', 'How to merge')], cta: f.canCreatePr ? { state: 'create' } : null };
  }
  // The tracker's Push labels ("In {source} here", "On the remote") say where the work is.
  if (f.push) return { ...NONE, key: 'push', status: m.prUnknown ? null : { line: 'Ready to ship' }, before: tryIt, cta: { state: 'push', label: pushLabel(f.pushState), title: pushTip(f.source, f.pushState),
    disabled: f.pushState?.state === 'pushed' || f.pushState?.state === 'diverged' } };
  if (m.state !== 'ready') return { ...NONE, key: m.state };             // merged into its base without a PR (inBase)
  // A mock run's change is a placeholder: it never reads as work that is ready. With the PR status unknown the model's
  // own line stands: nothing here knows that the work is not in its base.
  const readyStatus = f.mock ? { word: 'Mock run', line: 'Mock run · no model was called' } : f.m.prUnknown ? null : { line: `Ready to ship · not in ${base} yet` };
  // No remote: a PR has nowhere to go, so the head offers the way to get one and the way to land it without.
  if (f.noRemote && !pr) {
    return { ...NONE, key: 'no-remote', status: readyStatus,
      before: [...tryIt, btn('merge-local', 'How to merge')], after: [btn('link-remote', 'Link remote', { primary: true })] };
  }
  const cta = f.prInput === 'PENDING' ? { state: 'pending' } : f.canCreatePr ? { state: 'create' } : null;
  if (s === 'CLOSED') return { ...NONE, key: 'pr-closed', status: { line: 'Ready to ship · the PR was closed' }, before: tryIt, cta };
  return { ...NONE, key: 'ready', status: readyStatus, before: tryIt, cta };
}

function workspaceHead(f) {
  const prs = f.workspace.members.filter((x) => x.pr && x.pr.url);
  const ship = f.canCreatePr ? { state: 'create' } : null;
  if (!prs.length) return { ...NONE, key: 'workspace', cta: f.prInput === 'PENDING' ? { state: 'pending' } : ship };
  const merged = prs.filter((x) => upper(x.pr) === 'MERGED').length;
  const open = prs.some((x) => upper(x.pr) === 'OPEN');
  return { ...NONE, key: 'workspace', status: open && f.m.state === 'in-review' ? { line: `In review · ${merged} of ${prs.length} merged` } : null,
    cta: { state: 'view', label: VIEW_PRS_LABEL, menu: true, ws: true },
    after: f.canCreatePr ? [btn('ship', CREATE_PR_LABEL, { primary: true, icon: 'pr-create' })] : [] };
}

/** One ship flow (slice 2): a chain's or a user group's head, in workspaceHead's shape. `state`: groupModel's;
 *  `prs`: groupPrList(row). Create PR while no run has a PR; View PR ▾ for one PR, View PRs ▾ for several; while the
 *  group is still ready (a partly shipped chain) Create PR stays as a head button beside them.
 *  Plan 04 C10: `owned` (a run sequence, whose pull request the sequence opens) draws no Create PR; View PR still shows
 *  when a member has one. `stop` (the sequence's stop: { alsoSkips }) adds its three answers after the PR control:
 *  Cancel the rest (quiet), Skip (titled with what it also leaves out), Retry (the primary). `words` (optional
 *  { cancel, skip, retry, endHere }, the group card's board words) renames them; the verbs never change.
 *  Chat flow C15: `planning` (the stop is a growing sequence's planning run) draws no Skip: nothing waits after it yet. A
 *  growth stop (its four reasons) answers Cancel the rest, Plan again (a Retry of the planning run) and, for open plans,
 *  Build anyway (the primary there). */
export function groupHead({ state, prs, stop = null, owned = false, planning = false, words = null }) {
  const ready = state === 'ready' && !owned;
  const answers = !stop ? [] : stopAnswers(stop, planning, words);
  if (!prs.length) return { ...NONE, key: 'group', cta: ready ? { state: 'create' } : null, ...(answers.length ? { after: answers } : {}) };
  const cta = prs.length === 1
    ? { state: prs[0].merged ? 'merged' : 'view', href: prs[0].url, menu: true }
    : { state: 'view', label: VIEW_PRS_LABEL, menu: true, ws: true };
  return { ...NONE, key: 'group', cta, after: [...answers, ...(ready ? [btn('ship', CREATE_PR_LABEL, { primary: true, icon: 'pr-create' })] : [])] };
}

/** A stopped run sequence's answers in the head: see groupHead. */
function stopAnswers(stop, planning, words = null) {
  const w = words || {};
  const cancel = btn('seq-cancel', w.cancel || 'Cancel the rest', { quiet: true });
  if (isGrowStop(stop)) {
    const open = stop.reason === 'open-plans';
    return [cancel, btn('seq-retry', 'Plan again', open ? {} : { primary: true }), ...(open ? [btn('seq-build', 'Build anyway', { primary: true })] : [])];
  }
  if (planning) return [cancel, btn('seq-retry', 'Retry', { primary: true })];
  const also = sequenceStopAlso(stop.alsoSkips);
  // The group card's words (words.endHere): with nothing waiting the answers are End here (a Skip) and Retry run k.
  if (w.endHere && stop.waiting === 0) return [btn('seq-skip', w.endHere, { quiet: true }), btn('seq-retry', w.retry || 'Retry', { primary: true })];
  return [cancel, btn('seq-skip', w.skip || 'Skip', also ? { title: also } : {}), btn('seq-retry', w.retry || 'Retry', { primary: true })];
}

/** The route's Watch words (D16): status only; the ▾ menu edits Watch. */
export function trackerWatchWords(w, { idle = true } = {}) {
  if (!w) return null;
  if (w.status === 'needs-person') return { text: 'Watch stopped', tone: 'bad' };
  if (prWatchWaiting(w)) return { text: 'Watch waiting', tone: 'bad' };
  const doing = hdPrWatchLabel(w);
  if (doing) return { text: doing, tone: 'run' };
  return w.watching && idle ? { text: 'Watching', tone: '' } : null;   // idle words only where the switch lives (D16)
}

const CHECKS_TONE = Object.freeze({ failing: 'bad', pending: 'run', passing: 'ok' });
/** The route's Watch parts for one PR status: its words (a ▾ opener at Advanced and up), the fix run's link. */
function watchParts(s, adv) {
  if (!s) return [];
  const out = [];
  const ww = trackerWatchWords(s.watch, { idle: adv });
  if (ww) out.push(adv ? { kind: 'watch', ...ww } : { kind: 'text', text: ww.text, tone: ww.tone });
  if (s.watch && HD_PR_WATCH_ACTIVE.has(s.watch.status) && s.watch.activePipelineId) out.push({ kind: 'fix-run', text: 'View fix run', pid: s.watch.activePipelineId });
  return out;
}

const NODE_WORD = Object.freeze({ done: 'Done', working: 'In progress', paused: 'Paused', ready: 'Current', merged: 'Merged', problem: 'Needs you',
  review: 'With reviewers', failed: 'Failed', closed: 'Closed', future: 'Not yet' });

// "Where the work is" (s2): the places the run's work passes through, in order, each with its state and one quiet line.
const KIND_ICON = Object.freeze({ branch: 'git', pr: 'pull-request', target: 'merge', remote: 'remote', folder: 'folder' });
const SEP = Object.freeze({ kind: 'sep', text: ' · ' });
const txt = (text, tone = '') => [{ kind: 'text', text, ...(tone ? { tone } : {}) }];
const mono = (text) => [{ kind: 'mono', text }];
/** Part groups joined by " · "; a group whose first part starts its own line (`line`) takes no separator. */
const sep = (...groups) => groups.filter((g) => g && g.length).flatMap((g, i) => (i && !g[0].line ? [SEP, ...g] : g));
const row = (kind, state, place, second, extra = {}) => ({ kind, state, place, second, ...extra });
const DONEISH = new Set(['done', 'merged']);
const CURRENT = new Set(['working', 'problem', 'review', 'failed']);
const OWN = "This run's branch";
const repos = (n) => `${n} ${n === 1 ? 'repository' : 'repositories'}`;
/** Run page restyle run 08 (C8): a branch line is its parts joined by " · ", the first capitalised. */
const capFirst = (parts) => (parts.length && parts[0].kind === 'text' && parts[0].text
  ? [{ ...parts[0], text: parts[0].text[0].toUpperCase() + parts[0].text.slice(1) }, ...parts.slice(1)] : parts);

/** "owner/repo#N" from a GitHub pull request URL; "#N" for any other host. */
export function prRef(pr) {
  const url = String((pr && pr.url) || '');
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
  if (m) return `${m[1]}#${m[2]}`;
  // A PR opened in this session has no number yet (number: null until a reload); Azure DevOps (/pullrequest/N) and
  // Bitbucket (/pull-requests/N) URLs carry it.
  const n = (pr && pr.number) || (/\/pull(?:request|-requests)\/(\d+)(?:[/?#]|$)/.exec(url) || [])[1];
  return `#${n || ''}`;
}

/** Where the run's work lands (D2): a run that builds on the run before it lands in its feature's or chain's base
 *  (the first run's source), never in that run's branch; otherwise the group's base, else the PR's real base, else the
 *  source. '' when unknown, while builds-on is unknown (null), and while the group lists are still loading: f.base may
 *  then be the previous run's branch. */
export function landingOf(f) {
  const g = f && f.group;
  if (g && (g.buildsOn || g.buildsOn === null)) return g.root || '';
  if (!g && f && f.groupPending) return '';
  return (g && g.root) || (f && f.base) || '';
}

/**
 * The run's place in its chain or run sequence (D3), from app.js groupHomeOf(pid) and the History rows (`histOf`), or
 * null outside one (a user group's runs are independent). Pure.
 * @param {{ row:{groupKind:string,members:object[]}, member:object, position:number, total:number }|null} home
 */
export function routeGroupOf(home, { sourceBranch = '', histOf = () => null } = {}) {
  const grp = home && home.row;
  // A run sequence's member 2+ starts from the run before it, as a chain's stacked run does (plan 04).
  if (!grp || !home.member || !['chain', 'sequence'].includes(grp.groupKind)) return null;
  // Chat flow C15: a growing sequence's planning run is no run its build runs start from; they number among themselves.
  const members = grp.grow ? grp.members.filter((x) => !x.plans) : grp.members;
  const i = members.indexOf(home.member);
  const prev = i > 0 ? members[i - 1] : null;
  const ph = prev ? histOf(prev.pipelineId) : null;
  const prevBranch = (ph && ph.branch) || '';
  // Started from the previous run's branch: compare the branches when History knows them, else the chain's own flag;
  // null (unknown) when neither is there (an archived or not yet loaded previous row, a member with no flag).
  const flag = home.member.stacks;
  const buildsOn = !prev ? false : prevBranch ? prevBranch === sourceBranch : typeof flag === 'boolean' ? flag : null;
  const first = i > 0 ? histOf(members[0].pipelineId) : null;
  const root = i > 0 ? (first && first.sourceBranch) || '' : sourceBranch;
  const urlOf = (x) => { const h = histOf(x.pipelineId); return (h && h.pr && h.pr.url) || ''; };
  const own = urlOf(home.member);
  // D4: the one PR is stored on every member; a stacked PR is the member's own.
  const shipMode = !own ? null : members.filter((x) => urlOf(x) === own).length > 1 ? 'one' : 'stacked';
  return { kind: grp.groupKind, position: home.position, total: home.total,
    prev: prev ? { label: `Run ${grp.grow ? i : prev.position}`, href: prev.href || '' } : null,
    buildsOn, root, shipMode, prevPrMerged: !!(ph && ph.pr && upper(ph.pr) === 'MERGED') };
}

/** Issue 1692: where the branch is published, in the branch row's line ('' when not known). */
function publishedWords(f) {
  const p = f.published;
  if (!p) return [];
  return txt(p.state === 'unpublished' ? 'not published' : `published to ${p.remote || 'origin'}`);
}
/** Issue 1692: the stored base check as lines of the row that waits: the check, the last action's answer, the files. */
function baseLines(f) {
  const b = f.baseLine;
  if (!b) return [];
  // An up-to-date branch has no check line, only the last action's answer (and a waiting resolution its Re-check).
  return [...(b.label ? [{ kind: 'check', text: b.label, tone: b.tone, line: true, ...(b.when ? { title: b.when } : {}) }] : []),
    ...(b.msg ? [{ kind: 'text', text: b.msg.text, line: true, ...(b.msg.err ? { tone: 'bad' } : {}) }] : []),
    ...(b.files || []).map((x) => ({ kind: 'file', text: x, line: true })),
    ...(b.more ? [{ kind: 'file', text: `…and ${b.more} more`, line: true }] : [])];
}
/** The base check sits on the pull request row while one is open, else on the branch row. */
const baseOnPr = (f) => !!(f.baseLine && f.baseLine.prOpen);

/** The run's own branch row: where the agents work, then what is left on it. */
function branchRow(f) {
  const m = f.m || {};
  const g = f.group;
  const name = f.branch || '';
  const place = name ? mono(name) : txt(OWN);
  const copy = { copy: name || null };
  const builds = g && g.buildsOn && g.prev ? [{ kind: 'text', text: 'builds on ' }, { kind: 'run', text: g.prev.label, href: g.prev.href }] : [];
  const own = sep(name ? txt(OWN) : [], builds);
  if (isLive(m)) {
    if (!name) return row('branch', 'future', place, txt('Created when the agents start building'));
    // C8: a parked run (model state paused) is where its agents pick up; it never pulses.
    if (m.state === 'paused') return row('branch', 'paused', place, capFirst(sep(builds, txt('agents pick up here when it resumes'))), copy);
    return row('branch', 'working', place, capFirst(sep(builds, txt('agents are working here'))), { ...copy, pulse: !!m.pulse });
  }
  if (f.kept) {
    const patch = f.kept.recovery && f.kept.recovery.href
      ? [{ kind: 'patch', text: 'Download patch', href: f.kept.recovery.href, download: f.kept.recovery.download || '' }] : [];
    return row('branch', m.state === 'failed' ? 'failed' : 'problem', place,
      sep(txt('Changes not committed', 'bad'), patch, [{ kind: 'commit', text: 'Commit it yourself' }]), copy);
  }
  if (m.state === 'failed') return row('branch', 'failed', place, own.length ? own : txt('The run stopped here'), copy);
  const base = baseOnPr(f) ? [] : baseLines(f);
  const conflicts = base.length > 0 && !!f.baseLine.canResolve;
  return row('branch', conflicts ? 'problem' : 'done', place,
    [...capFirst(sep(builds.length ? builds : txt('changes done'), publishedWords(f))), ...base], copy);
}

/** The PR row's second line (today's prSecond): the checks line in its colour (GitHub's verdict stays in the status
 *  line), `note`, the Watch words (a ▾ opener at Advanced and up), View fix run, then a failed Resolve's error on its own
 *  line. A stopped watch's way on is the row that needs you's Ask for changes (run 07). */
function prSecond(f, st, note = [], tail = []) {
  const v = st.status;
  const text = v && v.label ? (v.detail || (VERDICTS.has(v.label) ? '' : v.label)) : '';
  const tone = CHECKS_TONE[st.checks && st.checks.state] || (v && ['bad', 'run', 'ok'].includes(v.tone) ? v.tone : '');
  return sep(text ? txt(text, tone) : [], note, ...watchParts(st, ADV.has(f.level)).map((p) => [p]), tail,
    st.resolveError ? [{ kind: 'text', text: st.resolveError, tone: 'bad', line: true }] : []);
}

/** C8: what the PR stop and the landing read: a live run, a run whose work goes no further (failed, stopped, kept
 *  work) and a merged one (never for a run that builds on another run's branch, nor while that is not known: D2). */
export function routeEnds(f) {
  const m = (f && f.m) || {};
  const g = f && f.group;
  const live = isLive(m);
  const ended = !live && (m.state === 'failed' || m.state === 'stopped' || !!f.kept);
  const pr = !live && f.pr && f.pr.url ? f.pr : null;
  const merged = upper(pr) === 'MERGED' || (!pr && m.state === 'merged' && !(g && g.buildsOn !== false) && !(!g && f.groupPending));
  return { live, ended, merged };
}

/** The PR stop's words before C8, for a run with no saved decision or an outcome with nothing to say. */
function todayStopWords(f, ends) {
  const g = f.group;
  return g ? `Opens from the ${g.kind}'s Ship card once all ${g.total} runs are done`
    : ends.live ? 'Opens when the changes are done'
      : f.prInput === 'PENDING' ? 'Opening' : f.prInput === 'UNKNOWN' ? 'PR status unknown' : f.noRemote ? 'Needs a git remote'
        : f.canCreatePr ? (f.baseLine && f.baseLine.canResolve ? 'Opens once the conflicts are resolved' : 'Not opened yet') : 'Not opened';
}
const OUTCOME_TONE = Object.freeze({ failed: 'bad', skipped: '', blocked: 'bad' });
/** A finished run's PR outcome in the stop's words, or null for an outcome they do not word. */
function outcomeWords(o) {
  if (!o) return null;
  if (Object.hasOwn(OUTCOME_TONE, o.status)) return { text: o.reason ? `Not opened: ${o.reason}` : 'Not opened', tone: OUTCOME_TONE[o.status] };
  if (o.status === 'held') return { text: 'Waiting for the requirements to be marked', tone: '' };
  // Only a run sequence member waits (pr-auto-finish): an old Shaper slice's stored reason names a feature that is gone.
  if (o.status === 'waiting') return o.reason === PR_SEQUENCE_WAITING ? { text: o.reason, tone: '' } : null;
  return null;
}

/**
 * C8: the PR stop's second line while the run has no pull request, `{ text, tone }` (tone '' or 'bad'). It reads the
 * run's saved PR policy `f.prAuto` (undefined: not read yet; null: no saved decision) and its outcome `f.prOutcome`
 * (pr-auto-view.mjs prAutoOutcome). `ends`: routeEnds(f). First match wins. Pure.
 */
export function prStopLine(f, ends) {
  const say = (text, tone = '') => ({ text, tone });
  if (ends.ended || ends.merged) return say('Not opened');
  // A run sequence opens its pull request(s) itself (plan 04 C11): its members never open one, and it has no Ship card.
  if (f.group && f.group.kind === 'sequence') return say('Opened by the run sequence');
  const a = f.prAuto;
  if (a === undefined) return say(ends.live ? '' : todayStopWords(f, ends));
  if (a === null) return say(todayStopWords(f, ends));
  if (a.exempt) return say(prExemptText(a.exempt));             // every exempt run is open: none
  const source = prSourceText(a.source && a.source.open);
  if (a.open === 'none') return say(`Not opened by this run · ${source}`);   // live and finished alike
  if (ends.live) return say(`${a.open === 'draft' ? 'Opens as a draft when the changes are done' : 'Opens when the changes are done'} · ${source}`);
  // The outcome before PENDING: a live run that just ended reads PENDING until its History row lands.
  return outcomeWords(f.prOutcome) || say(todayStopWords(f, ends));
}

function prRoute(f) {
  const m = f.m || {};
  const g = f.group;
  const ends = routeEnds(f);
  const { live, ended, merged } = ends;
  const pr = !live && f.pr && f.pr.url ? f.pr : null;
  const s = upper(pr);
  const landing = landingOf(f);
  // A run sequence opens its pull request(s) itself (plan 04 C11): no Ship card, and its name is two words.
  const seq = !!g && g.kind === 'sequence';
  const kindWord = seq ? 'run sequence' : g ? g.kind : '';
  const target = landing ? mono(landing) : txt(g ? `The ${kindWord}'s base branch` : 'The base branch');
  const stackedOn = !!pr && !!g && g.shipMode === 'stacked' && g.buildsOn && !!g.prev && !g.prevPrMerged;
  const rows = [branchRow(f)];
  if (pr) {
    const one = !!g && g.shipMode === 'one';
    const note = one ? txt(`carries all ${g.total} runs`) : stackedOn ? txt(`stacked on ${g.prev.label}'s pull request`) : [];
    const st = f.prStatus || {};
    // C8: the link alone (a group's one PR too). Open: then the checks line and the rest, then GitHub's verdict, or the
    // conflict with the PR's base in its place.
    const verdict = st.mergeable === 'CONFLICTING' ? txt(`conflicts with ${f.base || landingOf(f) || 'the base branch'}`, 'bad')
      : verdictWords(st.status) ? txt(verdictWords(st.status)) : [];
    const second = s === 'OPEN' ? [...sep(txt('Open'), prSecond(f, st, note, verdict)), ...(baseOnPr(f) ? baseLines(f) : [])]
      : sep(txt(s === 'MERGED' ? 'Merged' : 'Closed without merging'), note,
        st.resolveError ? [{ kind: 'text', text: st.resolveError, tone: 'bad', line: true }] : []);
    rows.push(row('pr', s === 'MERGED' ? 'merged' : s === 'CLOSED' ? 'closed' : m.prNeeds || watchStopped(m) ? 'problem' : 'review',
      [{ kind: 'link', text: prRef(pr), href: pr.url }], second));
  } else {
    const line = prStopLine(f, ends);
    rows.push(row('pr', 'future', txt('Pull request'), line.text ? txt(line.text, line.tone) : []));
  }
  const tLine = merged ? 'Merged here'
    : ended || s === 'CLOSED' ? 'Not merged'
      : seq && !pr ? "Lands here when the run sequence's pull request is merged"
        : g && !pr ? `Lands here when the ${g.kind} ships`
        : stackedOn ? `Lands here after ${g.prev.label}'s pull request merges`
          : pr ? 'Lands here when the pull request is merged' : 'Lands here when a pull request is merged';
  rows.push(row('target', merged ? 'merged' : 'future', target, txt(tLine)));
  const link = pr ? [{ kind: 'link', text: prRef(pr), href: pr.url }] : [];
  const fold = merged ? { state: 'merged', kind: 'target', parts: sep([{ kind: 'text', text: 'Merged into ' }, ...(landing ? mono(landing) : txt('the base branch'))], link) }
    : s === 'CLOSED' && !ended ? { state: 'closed', kind: 'pr', parts: [...link, { kind: 'text', text: ' closed without merging' }] }
      : null;
  return finish(rows, fold);
}

/** Why a merge back was refused, in words, for the route's "Not merged back: …" (`m`: a History mergeBack member,
 *  `holder`: the name of the run whose local copy holds the source branch, '' when no Worca checkout does). */
export function mergeBackWhy(m, { holder = '' } = {}) {
  if (!m) return '';
  const copy = holder ? `the local copy of “${holder}”` : '';   // quoted: a title may hold a colon
  switch (m.kind) {
    case 'in-use': return copy ? `${copy} has it checked out` : 'it is checked out in another folder';
    case 'dirty': return copy ? `${copy} has uncommitted changes` : 'it has uncommitted changes';
    case 'diverged': return 'it has new commits since the run started';
    case 'missing': return 'it no longer exists';
    case 'commit-failed': return "the run's last changes were not committed";
    case 'not-done': return 'the run did not finish';
    default: return 'the fast-forward failed';
  }
}

function pushRoute(f) {
  const src = f.source || '';
  const ps = (f.pushState && f.pushState.state) || '';
  const remote = (f.pushState && f.pushState.remote) || 'origin';
  const here = src ? mono(src) : txt('The source branch');
  const rows = f.notMergedBack
    ? [branchRow(f), row('branch', 'problem', here,
      txt(`${f.notMergedWhy ? `Not merged back: ${f.notMergedWhy}` : 'Not merged back yet'} · How to merge from the button above`))]
    : [row('branch', 'done', here, txt('Committed here on this machine'), { copy: src || null })];
  const there = src ? mono(`${remote}/${src}`) : txt(`On ${remote}`);
  rows.push(row('remote', ps === 'pushed' ? 'done' : ps === 'diverged' ? 'problem' : 'future', there,
    txt(ps === 'pushed' ? 'Pushed' : ps === 'diverged' ? pushTip(src, f.pushState)
      : f.notMergedBack ? 'Not pushed yet' : 'Not pushed yet · Push from the button above')));
  const fold = ps === 'pushed' && !f.notMergedBack ? { state: 'done', kind: 'remote', parts: [{ kind: 'text', text: 'Pushed to ' }, ...there] } : null;
  return finish(rows, fold);
}

function folderRoute(f) {
  const m = f.m || {};
  const live = isLive(m);
  const st = (f.folder && f.folder.state) || 'pending';
  const total = (f.folder && f.folder.total) || 0;
  const dir = (f.folder && f.folder.dir) || '';
  const copy = row('folder', live ? 'working' : m.state === 'failed' ? 'failed' : 'done', txt("The run's copy"),
    txt(live ? 'The agents are working here' : total ? `${plural(total, 'file')} changed` : 'No files changed'), live ? { pulse: !!m.pulse } : {});
  const target = row('folder', st === 'applied' && !live ? 'done' : st === 'discarded' && !live ? 'closed' : 'future', dir ? mono(dir) : txt('Your folder'),
    live ? txt('Apply or Discard once the run is done') : st === 'applied' ? txt('Applied')
      : st === 'discarded' ? txt('Discarded, your folder was not changed')
        : sep(txt('Ready to apply', 'ok'), txt('Apply or Discard from the button above')));
  const fold = live ? null : st === 'applied' ? { state: 'done', kind: 'folder', parts: [{ kind: 'text', text: 'Applied to ' }, ...(dir ? mono(dir) : txt('your folder'))] }
    : st === 'discarded' ? { state: 'closed', kind: 'folder', parts: txt('Discarded, your folder was not changed') } : null;
  return finish([copy, target], fold);
}

function memberRow(f, x, live) {
  const name = { kind: 'text', text: x.name, strong: true };
  if (live) return row('branch', 'working', [name, ...(x.branch ? mono(x.branch) : [])], txt('The agents are working here'));
  if (x.affected === false) return row('branch', 'future', [name], txt('No changes in this repository'));   // its branch was dropped
  const place = [name, ...(x.branch ? mono(x.target ? `${x.branch} → ${x.target}` : x.branch) : [])];
  const pr = x.pr && x.pr.url ? x.pr : null;
  if (!pr) return row('branch', 'done', place, txt('Changes done · pull request not opened'));
  const s = upper(pr);
  const st = x.prStatus || {};
  const conflicts = st.mergeable === 'CONFLICTING';
  const needs = conflicts || !!(st.watch && st.watch.status === 'needs-person');   // each member reads its OWN status
  const word = s === 'MERGED' ? txt('merged', 'merged') : s === 'CLOSED' ? txt('closed without merging')
    : conflicts ? txt(`conflicts with ${x.target || 'the base branch'}`, 'bad') : [];
  return row('pr', s === 'MERGED' ? 'merged' : s === 'CLOSED' ? 'closed' : needs ? 'problem' : 'review', place,
    sep([{ kind: 'text', text: 'Pull request ' }, { kind: 'link', text: prRef(pr), href: pr.url }], word,
      ...(s === 'OPEN' ? watchParts(st, ADV.has(f.level)).map((p) => [p]) : [])));
}

function workspaceRoute(f) {
  const live = isLive(f.m);
  const members = f.workspace.members;
  if (!members.length) return null;
  const changed = members.filter((x) => x.affected !== false);
  const merged = changed.filter((x) => upper(x.pr) === 'MERGED');
  const fold = !live && changed.length && merged.length === changed.length
    ? { state: 'merged', kind: 'target', parts: sep(txt(`Merged in ${repos(merged.length)}`), ...merged.map((x) => [{ kind: 'link', text: prRef(x.pr), href: x.pr.url }])) }
    : null;
  return finish(members.map((x) => memberRow(f, x, live)), fold);
}

/** D12: the current row is the first that is in progress, needs someone or failed, else the last that is not future. */
function finish(rows, fold = null) {
  let current = rows.findIndex((r) => CURRENT.has(r.state));
  if (current < 0) for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].state !== 'future') { current = i; break; }
  return { rows, fold, current };
}

/**
 * The route under the card head, or null when it does not show (a run that never started, a stopped run with no kept
 * work, a project without git or folder mode). `fold` is the one-line summary at an end state, else null.
 * @param {object} f headFactsOf(…) in app.js
 */
export function routeModel(f) {
  const st = f && f.m && f.m.state;
  if (!st || st === 'waiting' || (st === 'stopped' && !f.kept)) return null;
  if (f.mode === 'folder') return folderRoute(f);
  if (f.mode === 'none' || !f.gitChrome) return null;
  if (f.workspace) return workspaceRoute(f);
  if (f.push || f.notMergedBack) return pushRoute(f);
  return prRoute(f);
}

export const ROUTE_OPEN_KEY = 'worca-cc.run.showRoute';
let routeOpenMemo = null;
/** D14: Show route is remembered once for every run (app.js liveViewWanted's pattern); default folded. */
export function routeOpenWanted(store = globalThis.localStorage) {
  try { return store.getItem(ROUTE_OPEN_KEY) === '1'; } catch { return routeOpenMemo === '1'; }
}
export function setRouteOpen(on, store = globalThis.localStorage) {
  const v = on ? '1' : '0';
  // The memo is the private-mode fallback only: a working store never sets it, so it cannot leak between tests.
  try { store.setItem(ROUTE_OPEN_KEY, v); } catch { routeOpenMemo = v; }
}
let routeLabelIds = 0;
/** The route host's label id (`rd-route-label-N`), assigned once per host: both page templates carry a route. The run
 *  pages give it to their Where card's title (C8). */
export function routeLabelId(host) {
  if (!host.dataset.labelId) host.dataset.labelId = `rd-route-label-${(routeLabelIds += 1)}`;
  return host.dataset.labelId;
}

/**
 * Paint routeModel's route into `host` (.rd-route), idempotent through a signature. `h`: { onCopy(btn, name),
 * onWatch(anchor), onCommit(), fixRunHref(pid), onFixRun(event, pid), storage? }. A rebuild refocuses the control that
 * had focus (its `data-route` key). Run page restyle run 08 (C8), the run pages' options: `fold: false` draws no head
 * row and every stop whatever `model.fold` says; `labelEl` (the card's title, carrying routeLabelId(host)) names the
 * list in place of the route's own label; `iconSize` sizes the stop icons (icon() writes an inline size; default 11).
 */
export function renderRoute(host, model, h = {}) {
  if (!host) return;
  host.hidden = !model;
  const foldable = h.fold !== false && !!model && !!model.fold;
  const open = foldable && routeOpenWanted(h.storage);
  const size = h.iconSize || 11;
  const labelId = h.labelEl ? h.labelEl.id || routeLabelId(host) : routeLabelId(host);
  const sig = model ? JSON.stringify([model, open, foldable, size, labelId, !h.labelEl]) : '';
  if (host.dataset.sig === sig) { placeHeadActs(host, h); return; }
  host.dataset.sig = sig;
  if (!model) { placeHeadActs(host, h); host.replaceChildren(); return; }
  const doc = host.ownerDocument;
  const had = doc.activeElement && host.contains(doc.activeElement) ? doc.activeElement.dataset.route || '' : '';
  const head = doc.createElement('div');
  head.className = 'rd-route-head';
  if (!h.labelEl) {
    const label = doc.createElement('span');
    label.className = 'rd-route-label';
    label.id = labelId;   // the list is aria-labelledby it, kept across rebuilds
    label.textContent = 'Where the work is';
    head.append(label);
  }
  if (foldable) {
    const t = doc.createElement('button');
    t.type = 'button';
    t.className = 'btn btn-sm btn-quiet rd-route-toggle';
    t.dataset.route = 'toggle';
    t.setAttribute('aria-expanded', String(open));
    const tx = doc.createElement('span');
    tx.textContent = open ? 'Hide route' : 'Show route';
    t.append(tx, icon(doc, open ? 'chevron-up' : 'chevron-down', 12));
    t.addEventListener('click', () => { setRouteOpen(!open, h.storage); renderRoute(host, model, h); });
    head.append(t);
  }
  const acts = h.acts || null;
  const actsFocus = acts && doc.activeElement && acts.contains(doc.activeElement) ? doc.activeElement : null;
  host.replaceChildren(...(head.childNodes.length ? [head] : []),
    foldable && !open ? foldLine(doc, model.fold, h, size) : routeList(doc, model, h, labelId, size));
  placeHeadActs(host, h);
  if (actsFocus && actsFocus.isConnected) actsFocus.focus();   // the rebuild moved the group with its focused button
  if (had) { const back = host.querySelector(`[data-route="${had}"]`); if (back) back.focus(); }
}

/**
 * Issue 1692: the head's button group (`h.acts`, .rd-head-acts) ends the route's current row, or its folded line, so
 * every button of the branch sits in the box. With no route, no current row or no button it goes back to the card's
 * head (`h.actsHome`). The same node moves, so a focused button keeps its focus. On the run pages it holds the branch's
 * own buttons only (headSplit's `rest`): the PR control is the header group's (run page restyle 10).
 */
export function placeHeadActs(host, h = {}) {
  const acts = h.acts;
  if (!acts) return;
  const at = host.hidden || acts.hidden ? null
    : host.querySelector('.rd-route-row[aria-current="step"]') || host.querySelector('.rd-route-fold');
  for (const n of host.querySelectorAll('.has-acts')) if (n !== at) n.classList.remove('has-acts');
  const to = at || h.actsHome || null;
  if (at) at.classList.add('has-acts');
  if (to && acts.parentNode !== to) to.append(acts);
}

function routeDot(doc, kind, state, pulse = false, size = 11) {
  const dot = doc.createElement('span');
  dot.className = `rd-route-dot is-${state}${pulse ? ' is-pulse' : ''}`;
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', NODE_WORD[state]);
  dot.append(icon(doc, KIND_ICON[kind], size, 'ic rd-route-ic'));
  return dot;
}
function routeList(doc, model, h, labelId, size = 11) {
  const ol = doc.createElement('ol');
  ol.className = 'rd-route-list';
  ol.setAttribute('aria-labelledby', labelId);   // the visible "Where the work is": the route's label or the card's title
  model.rows.forEach((r, i) => {
    const li = doc.createElement('li');
    li.className = `rd-route-row is-${r.state}`;
    const next = model.rows[i + 1];
    if (next && DONEISH.has(r.state) && DONEISH.has(next.state)) li.classList.add('is-linked');   // D13
    if (i === model.current) li.setAttribute('aria-current', 'step');
    const main = doc.createElement('div');
    main.className = 'rd-route-main';
    const place = doc.createElement('div');
    place.className = 'rd-route-place';
    r.place.forEach((p, j) => { if (j) place.append(' '); place.append(routePart(doc, p, h)); });
    if (r.copy) place.append(routeCopyButton(doc, r.copy, h));
    const second = doc.createElement('div');
    second.className = 'rd-route-second';
    for (const p of r.second) second.append(routePart(doc, p, h, i));   // focus keys watch-N / commit-N
    main.append(place, second);
    li.append(routeDot(doc, r.kind, r.state, r.pulse, size), main);
    ol.append(li);
  });
  return ol;
}
function foldLine(doc, fold, h, size = 11) {
  const p = doc.createElement('p');
  p.className = `rd-route-fold is-${fold.state}`;
  const tx = doc.createElement('span');
  tx.className = 'rd-route-fold-tx';
  for (const x of fold.parts) tx.append(routePart(doc, x, h, 'fold'));
  p.append(routeDot(doc, fold.kind, fold.state, false, size), tx);
  return p;
}
/** D15: the one copy button (copy-button.mjs); the host's onCopy copies through copyFromButton (the tick, "Copied"). */
function routeCopyButton(doc, name, h) {
  const b = copyButton(doc, { name: `Copy branch name ${name}`, title: name, cls: 'rd-route-copy' });
  b.dataset.route = 'copy';
  b.addEventListener('click', () => { if (h.onCopy) h.onCopy(b, name); });
  return b;
}
/** One part: separators and words as text, a mono place (full text in title), links (a PR in a new tab, a run in the
 *  app), Download patch, View fix run, Watching ▾ and Commit it yourself. All text is set as text, never HTML.
 *  `at`: the row index, which makes a button's `data-route` focus key unique in the route. */
function routePart(doc, p, h, at = 0) {
  if (p.kind === 'sep') return doc.createTextNode(p.text);
  let el;
  if (p.kind === 'check' || p.kind === 'file') {
    // Issue 1692: the base check (the header's old pill, its tone dot) and its files, each on its own line.
    el = doc.createElement('span');
    el.className = p.kind === 'check' ? `rd-route-check hd-base-pill tone-${p.tone || 'grey'}` : 'rd-route-file mono';
    if (p.title) el.title = p.title;
  } else if (p.kind === 'mono') {
    el = doc.createElement('span');
    el.className = 'rd-route-name';
    el.title = p.text;
  } else if (p.kind === 'link' || p.kind === 'run' || p.kind === 'patch' || p.kind === 'fix-run') {
    el = doc.createElement('a');
    el.className = 'rd-fact-link';
    el.href = p.kind === 'fix-run' ? (h.fixRunHref ? h.fixRunHref(p.pid) : '#') : p.href || '#';
    if (p.kind === 'link') { el.target = '_blank'; el.rel = 'noopener'; }
    if (p.kind === 'patch' && p.download) el.setAttribute('download', p.download);
    if (p.kind === 'fix-run') el.addEventListener('click', (e) => h.onFixRun && h.onFixRun(e, p.pid));
  } else if (p.kind === 'watch' || p.kind === 'commit') {
    el = doc.createElement('button');
    el.type = 'button';
    el.className = `rd-fact-act${p.kind === 'watch' ? ' rd-fact-watch' : ''}${p.tone ? ` is-${p.tone}` : ''}`;
    el.dataset.route = `${p.kind}-${at}`;
    if (p.kind === 'watch' && !p.tone) el.prepend(icon(doc, 'eye', 12, 'ic'));
    el.addEventListener('click', () => (p.kind === 'watch' ? h.onWatch && h.onWatch(el) : h.onCommit && h.onCommit()));
  } else {
    el = doc.createElement('span');
    el.className = `rd-fact-tx${p.tone ? ` is-${p.tone}` : ''}${p.strong ? ' is-strong' : ''}`;
  }
  if (p.line) el.classList.add('is-line');
  el.append(p.text);
  return el;
}

/** Paint head.before, the PR slot (kept: paintPrCta owns it) and head.after into `host` (.rd-head-acts, or on the run pages
 *  the header's .rd-bar-result for headSplit's `bar`, with the slot). `h.onHead(id, button)`
 *  runs a button's flow. Rebuilt only when the buttons change; a rebuilt button that had focus gets it back, else the
 *  first item of its `group` (the Try it step changes id as it moves on), else the head's first control. Items: a button; `href` an http(s) link in a
 *  new tab (the model checked it); `busy` an aria-disabled button that keeps the focus and runs nothing; `note` text. */
let tipSeq = 0;
/** Shaper slice 7 (D8a): the styled tip of a locked control: `span.rd-tip[role=tooltip]` describes it. A disabled
 *  button takes no focus, so the tip shows on hover (running-detail-bar.css); the same fact is on the status line. With
 *  `host` (the PR slot) the tip is appended there beside the control; else both go in a `span.rd-tip-host`. */
export function withTip(el, text, host = null) {
  const doc = el.ownerDocument;
  const tip = doc.createElement('span');
  tip.className = 'rd-tip';
  tip.id = `rd-tip-${++tipSeq}`;
  tip.setAttribute('role', 'tooltip');
  tip.textContent = text;
  el.setAttribute('aria-describedby', tip.id);
  if (host) { host.append(tip); return el; }
  const wrap = doc.createElement('span');
  wrap.className = 'rd-tip-host';
  wrap.append(el, tip);
  return wrap;
}

export function renderHeadButtons(host, head, slot, h = {}) {
  if (!host) return;
  const doc = host.ownerDocument;
  const all = [...head.before, ...head.after];
  const sig = JSON.stringify(all);
  host.hidden = !all.length && !head.cta;
  if (host.dataset.sig === sig) return;
  host.dataset.sig = sig;
  const act = doc.activeElement && host.contains(doc.activeElement) ? doc.activeElement : null;
  const had = act ? act.dataset.head || '' : '';
  const hadGroup = act ? act.dataset.headGroup || '' : '';
  const make = (b) => {
    if (b.note) {
      const s = doc.createElement('span');
      s.className = `rd-head-note${b.tone ? ` is-${b.tone}` : ''}`;
      s.dataset.head = b.id;
      s.setAttribute('role', 'status');
      s.textContent = b.label;
      return s;
    }
    const el = doc.createElement(b.href ? 'a' : 'button');
    if (b.href) { el.href = b.href; el.target = '_blank'; el.rel = 'noopener noreferrer'; } else el.type = 'button';
    el.className = b.primary ? 'btn btn-primary rd-head-btn' : b.quiet ? 'btn btn-quiet rd-head-btn' : 'btn rd-head-btn';
    el.dataset.head = b.id;
    if (b.group) el.dataset.headGroup = b.group;
    if (b.icon) el.append(b.icon === RUN_ICON ? runIcon(doc) : icon(doc, b.icon, 16));
    const tx = doc.createElement('span');
    tx.textContent = b.label;
    el.append(tx);
    if (b.title) el.title = b.title;
    if (b.disabled) el.disabled = true;
    if (b.busy) el.setAttribute('aria-disabled', 'true');
    if (b.minLevel) el.dataset.minLevel = b.minLevel;
    if (!b.href) el.addEventListener('click', () => { if (!el.disabled && !b.busy && h.onHead) h.onHead(b.id, el); });
    if (b.menu && b.menu.length) {
      // Issue 1692: one split (the PR control's shape): the main half runs the button, the caret opens its other ways.
      const more = doc.createElement('button');
      more.type = 'button';
      more.className = `btn btn-icon rd-head-more${b.primary ? ' btn-primary' : ''}`;
      more.dataset.head = `${b.id}-more`;
      more.setAttribute('aria-haspopup', 'menu');
      more.setAttribute('aria-expanded', 'false');
      more.setAttribute('aria-label', `More ways: ${b.label}`);
      more.append(icon(doc, 'chevron-down', 16));
      more.addEventListener('click', () => { if (h.onHeadMenu) h.onHeadMenu(b, more, el); });
      const split = doc.createElement('span');
      split.className = 'btn-split mini rd-head-split';
      if (b.minLevel) split.dataset.minLevel = b.minLevel;
      split.append(el, more);
      return split;
    }
    return b.tip ? withTip(el, b.tip) : el;
  };
  if (slot && slot.parentNode === host) {
    // The slot stays in place (an open View PR ▾ menu inside it keeps its focus): only its siblings are swapped.
    for (const c of [...host.children]) if (c !== slot) c.remove();
    slot.before(...head.before.map(make));
    slot.after(...head.after.map(make));
  } else host.replaceChildren(...head.before.map(make), ...(slot ? [slot] : []), ...head.after.map(make));
  const back = (had && host.querySelector(`[data-head="${had}"]`)) || (hadGroup && host.querySelector(`[data-head-group="${hadGroup}"]`))
    || (act && !act.isConnected && host.querySelector('button, a[href]')) || null;   // a step that became a note
  if (back) back.focus();
}

/**
 * The View PR ▾ items (openMenu's shape). `prs`: [{ key, name, number, url, open, conflicts, watch, watchFailed }]
 * (watch: the PR's /api/pr/checks `watch`, or null; watchFailed: the read gave no answer at all); one PR has no name
 * and no Open item (the split's main half opens it). `onWatchAll(openPrs)` / `onCopyAll(prs)`: a group's Watch PRs and
 * Copy PR links after several PRs.
 */
export function prMenuItems(prs, { level, onWatch, onCopy, onOpen, onResolve, onWatchAll = null, onCopyAll = null }) {
  const adv = level === 'advanced' || level === 'expert';
  const many = prs.length > 1;
  const items = [];
  for (const p of prs) {
    if (items.length) items.push({ sep: true });
    items.push({ header: many ? `${p.name} · Pull request #${p.number}` : `Pull request #${p.number}` });
    if (many) items.push({ label: viewPrLabel(p.number), icon: 'external', onSelect: () => onOpen(p) });
    if (adv && p.open && p.watch) items.push({ switch: true, label: 'Watch', icon: 'eye', help: WATCH_HELP, checked: !!p.watch.watching, key: p.key, onToggle: (b) => onWatch(p, b) });
    // A read that failed outright (D9): say so instead of leaving Watch silently absent. Disabled items are skipped by
    // openMenu's arrow keys (its `enabled()` filter).
    else if (adv && p.open && p.watchFailed) items.push({ label: 'Watch unavailable', icon: 'eye', disabled: true, title: "Could not read this pull request's status" });
    items.push({ label: 'Copy PR link', icon: 'link', onSelect: () => onCopy(p) });
    if (p.conflicts) items.push({ label: 'Fix conflicts', icon: RUN_ICON, onSelect: () => onResolve(p) });
  }
  // A group's several PRs (D12): Watch every open one (Advanced and up) and copy every link. The workspace menu passes
  // neither, so it is unchanged.
  if (many && (onWatchAll || onCopyAll)) {
    items.push({ sep: true });
    const open = prs.filter((p) => p.open);
    if (adv && onWatchAll && open.length) items.push({ label: 'Watch PRs', icon: 'eye', onSelect: () => onWatchAll(open) });
    if (onCopyAll) items.push({ label: 'Copy PR links', icon: 'link', onSelect: () => onCopyAll(prs) });
  }
  return items;
}
