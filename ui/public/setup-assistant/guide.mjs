// ui/public/setup-assistant/guide.mjs — the setup guide's shell (plans/setup-assistant-design.md D11, D18, D19).
// One JS-built dialog over the setup backend: GET /api/setup/detect, POST /api/setup/apply and the `setup-apply`
// WebSocket frames. Seven steps (Welcome · Network · Harness · Models · Roles · Preferences · Review), then the
// Applying and Ready screens. This module owns the dialog, its step nav, head and foot, the state, focus, and
// the load / apply / poll / frame / network-apply / Share / Claude-check / Auto-detect / proxy-test flows. Each step's
// body comes from its own painter module (step-*.mjs, screen-apply.mjs). The answers themselves (diff, gates, resets) are answers.mjs. Pure DOM; `doc`, `fetchJson` and
// `timers` are injected for jsdom.
import { layoutDialog } from '../dialog-layout.mjs';
import { guardModal, askDiscard } from '../modal-guard.mjs';
import { fetchJson as sharedFetchJson } from '../settings-network-proxy.mjs';
import { copilotBlockHost } from '../../../src/shared/ghe-host.mjs';
import { ROLE_LABELS } from '../../../src/shared/model-roles.mjs';
import {
  GUIDE_STEPS, stepId, TEST_PASS_MS, LOGIN_RETRY_STEPS, networkSavedLine, copilotHostOf, initialAnswers, buildApplyBody,
  nextGate, networkAnswered, stepDiffers, resetStep, syncImports, pendingCopilotModels, modelsTab,
  readyState, onlyRoleTestsFailed, proxyKey, stepOfField,
} from './answers.mjs';
import { el as make, button as makeButton } from './ui.mjs';
import { createCopilotFlow } from './copilot-flow.mjs';
import { paintWelcome } from './step-welcome.mjs';
import { paintNetwork } from './step-network.mjs';
import { paintHarness, runHarnessTag } from './step-harness.mjs';
import { paintModels } from './step-models.mjs';
import { paintRoles } from './step-roles.mjs';
import { paintPreferences } from './step-preferences.mjs';
import { paintReview } from './step-review.mjs';
import { paintApplying, paintReady } from './screen-apply.mjs';

export { teamNotice, TEAM_SEEN_KEY } from './answers.mjs';

// ── the step painters ──
// Each step's body is painted by `paint<Step>(ctx)` from its own module, imported statically: a module that fails to
// load fails the guide's own import, so no step is ever left without its body.
const PAINTERS = Object.freeze({ welcome: paintWelcome, network: paintNetwork, harness: paintHarness, models: paintModels, roles: paintRoles,
  prefs: paintPreferences, review: paintReview, apply: paintApplying, ready: paintReady });

// ── words ──
// One title per step: it says what to do. The nav above it shows the position, so no step has a subtitle or a count.
const TITLES = Object.freeze({
  welcome: ['Start with what’s on this machine'],
  network: ['Connect this machine to the internet'],
  harness: ['Choose the harnesses you want to use'],
  models: ['Add models from your providers'],
  roles: ['Choose preferred models for each job'],
  prefs: ['Set how you want to work'],
  review: ['Check your choices and apply them'],
  apply: ['Applying your setup', 'Your settings are saved first. Then each step runs in order.'],
});
/** Applying's title once the job ended without finishing (a failed step, or lost). */
const STOPPED_TITLE = 'Setup stopped';
// Only a team's notice: how the guide was opened (Settings, a fix-it link) is something the person just did.
const ENTRY_TAGS = Object.freeze({ team: 'Your team has a recommended setup' });
const UNREACHABLE = 'Worca could not be reached. Check that it is still running.';
const LOST = 'Worca lost track of this setup. Check the rows, then go back to review.';
const RETRY_PASSWORD = 'Type the proxy password again to retry';
const KEPT_LINE = 'What ran before the failed step stays saved.';
const REFUSED_LINE = 'A refused step is not an error: the rest is saved.';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]';
/** Steps whose second button (Skip step / Use saved values) shows: Network to Preferences. */
const SECOND_STEPS = Object.freeze(['network', 'harness', 'models', 'roles', 'prefs']);

/** The house fetchJson, plus request headers (an endpoint key rides in a header, never the URL). */
async function guideFetchJson(url, { method = 'GET', body, headers } = {}) {
  if (!headers) return sharedFetchJson(url, { method, body });
  const r = await fetch(url, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await r.json(); } catch { /* an empty body */ }
  return { ok: r.ok, status: r.status, data };
}
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** The Copilot account and tenant host answers a saved providers payload stands for. */
const savedCopilotAnswers = (pv) => ({ copilotAccount: pv?.copilot?.accountType || 'individual', copilotHost: pv?.copilot?.enterpriseHost || '' });
/** The GitHub host the Copilot answers name. */
const copilotAnswerHost = (a) => copilotHostOf(a.copilotAccount, a.copilotHost);
/** Whether `/api/providers` says Copilot is signed in: here, or on the credential broker's key page. */
const copilotConnectedIn = (pv) => !!pv?.copilot?.connected || pv?.broker?.providers?.copilot?.state === 'set';

/**
 * Open the guide. entry 'first' | 'rerun' | 'fix' | 'team'; `step` opens on that step (read through stepId, so the old
 * ids still land); `team` is the policy home a 'team' entry reviews, `teamLabel` the account-menu notice's words.
 * onClose(how, { applied, next, readyShown, finishing }): how is 'later' (Skip all / Cancel / Close / Discard / Escape)
 * or 'done' (Ready's Finish or Open Settings); `applied` is true when the guide saved something (an Apply, or the
 * network apply on Continue); `next` is '#chat' from a first start's Finish and '#settings' from Open Settings;
 * `readyShown` is true once finishSetup answered; `finishing` is true while it is still being asked.
 * deps.finishSetup(): marks Setup finished and answers the ready screen's facts (`{ missing }`), or null.
 * Returns { onFrame(msg), goTo(step), close() }; goTo is ignored on Applying and Ready, while applying and during a
 * login retype, and its 'models' (or 'access') switches Copilot on.
 */
export function openSetupAssistant({ doc = globalThis.document, fetchJson = guideFetchJson, entry = 'first', step = 'welcome', team: teamHome = null, teamLabel = null,
  onClose = () => {}, now = () => Date.now(), deps = {},
  timers = { setTimeout: (f, ms) => doc.defaultView.setTimeout(f, ms), clearTimeout: (t) => doc.defaultView.clearTimeout(t) } } = {}) {
  const finishSetup = typeof deps?.finishSetup === 'function' ? deps.finishSetup : async () => null;
  const el = (tag, cls, text) => make(doc, tag, cls, text);
  const btn = (text, cls, on) => makeButton(doc, text, cls, on);
  // A rejected fetch becomes an answer, so no await can leave the guide loading or busy (A18).
  const call = async (url, opts) => { try { return await fetchJson(url, opts); } catch { return { ok: false, status: 0, data: { error: UNREACHABLE } }; } };
  const S = { step: stepId(step), saved: null, detect: null, answers: null, opened: null, loadError: '', tested: null, testing: false, testResults: [],
    detecting: false, detectLine: '', expanded: false, more: false, posture: null, team: null, teamHomes: [], teamSets: null,
    applying: false, early: [], job: null, results: new Map(), body: null, done: null, error: '', errField: null, pollT: null, pollFails: 0, passT: null,
    hadLogin: false, retryLogin: null, note: '', sharing: false,
    // Models › Copilot (its flows are copilot-flow.mjs): cpFlow the device code on screen, cpT its poll timer, cpSeq a
    // generation counter that drops an overtaken answer, cpBusy a save or login start in flight, cpWriting a write that can
    // change the sign-in (the guide does not close meanwhile), cpSavedHost the host once a plan or host was saved ahead.
    cpFlow: null, cpT: null, cpSeq: 0, cpBusy: false, cpWriting: false, cpSavedHost: '', cpSwitch: false, cpChecking: false, cpChecked: '', provSeq: 0,
    copilotModels: [], copilotModelsAsked: false,
    // Models › OpenAI-compatible › Find models: the endpoint's rows ({ id, catalogId, name, inCatalog, importable, blocked }).
    // openaiKnown keeps every row an address ever listed here, so a pick keeps its name and its catalog id when a later Find
    // models fails or asks another address.
    openaiModels: [], openaiKnown: [], openaiFinding: false, openaiLine: '',
    // Network applies on Continue (a network-only apply): netJob while it runs; netRetry { fromStep, body, login } after
    // a failed step; netPending what a Retry would resend; netSaved the line once it is saved.
    netJob: false, netRetry: null, netPending: null, netSaved: '',
    // Models › Claude › Check again (and Welcome's): claudeChecking while the detect is out, claudeChecked its line.
    claudeChecking: false, claudeChecked: '',
    // View state of the steps: Harness' two folds; Models' search, open row (null = the one that needs an answer) and Add a
    // provider; Roles' pressed choice with what each choice held (step-roles.mjs); Preferences' limits fields.
    harnessFix: false, harnessMissing: false, modelQuery: '', openProvider: null, addProvider: false, rolesPick: null, rolesKept: null, limitsOpen: false,
    // networkSeen once Network was on screen: it keeps its place in the nav from then on.
    networkSeen: stepId(step) === 'network',
    // picturesSaved once Pictures were saved ahead of Apply; openRole the role whose picker opens on the next Roles paint
    // (Ready's Pick another).
    picturesSaved: false, openRole: null,
    // cpAsked: a fix-it link opened Models for Copilot (the entry, or the handle's goTo): Models shows Claude Code's rows.
    // claudeKept: Models added Claude Code (unpicked) for a gate: it stays while one of its providers is connected.
    cpAsked: entry === 'fix' && stepId(step) === 'models', claudeKept: false,
    // The end: readyWait while finishSetup is asked, ready its answer (null = a plain screen), readyShown once it
    // answered, readyHeld while a refused row keeps Applying up, applied what teardown reports as saved.
    readyWait: false, ready: null, readyShown: false, readyHeld: false, applied: false, viaApply: false };

  // ── the dialog ──
  const navButtons = GUIDE_STEPS.map((s) => {
    const b = btn(null, 'sg-nav-step', () => navTo(s.id)); b.dataset.step = s.id;
    const bar = el('span', 'sg-nav-bar'); bar.setAttribute('aria-hidden', 'true');
    b.append(bar, el('span', 'sg-nav-label', s.label));
    return b;
  });
  const nav = el('nav', 'sg-nav'); nav.setAttribute('aria-label', 'Setup steps'); nav.append(...navButtons);
  const title = el('h2', null); title.id = 'setup-title';
  const side = el('div', 'sg-title-side');   // Roles' harness, and what opened the guide
  const titleRow = el('div', 'sg-title-row'); titleRow.append(title, side);
  const sub = el('p', 'sg-sub');
  const head = el('div', 'card-head sg-head'); head.append(nav, titleRow, sub);
  const body = el('div', 'sg-body');
  const status = el('small', 'hint sg-status'); status.setAttribute('role', 'status');
  const end = el('div', 'sg-foot-end');
  const foot = el('div', 'confirm-actions sg-foot');
  const card = el('div', 'card setup-card sg-card'); card.append(head, body, foot);
  layoutDialog(card, { head: [head], foot: [foot] });
  const modal = el('div', 'viewer-modal confirm-modal setup-modal'); modal.id = 'setup-modal';
  modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'setup-title');
  modal.append(card);
  // Any input clears a shown error, so the status line returns to the gate reason (ux-1-5), and the field markField
  // tagged stops reading as invalid.
  card.addEventListener('input', () => { if (S.error || S.errField) { clearError(); paintFoot(); } });
  // Tab and Shift+Tab wrap inside the dialog (marketplace/layers.mjs trapTab).
  card.tabIndex = -1;
  const focusables = () => [...card.querySelectorAll(FOCUSABLE)].filter((n) => n.tabIndex >= 0 && n.checkVisibility?.() !== false);
  modal.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const list = focusables(); const active = doc.activeElement;
    if (!list.length) { e.preventDefault(); card.focus(); return; }
    if (!card.contains(active) || active === card) { e.preventDefault(); (e.shiftKey ? list[list.length - 1] : list[0]).focus(); }
    else if (e.shiftKey && active === list[0]) { e.preventDefault(); list[list.length - 1].focus(); }
    else if (!e.shiftKey && active === list[list.length - 1]) { e.preventDefault(); list[0].focus(); }
  });
  // A repaint that removed the focused control (a step change, a seg pick) moves focus into the new step, else to the
  // primary button. Focus held anywhere else (the Discard prompt) is left alone.
  function keepFocus() {
    if (closed || !modal.isConnected) return;
    const active = doc.activeElement;
    if (active && active !== doc.body && active.isConnected) return;
    const primary = foot.querySelector('.sg-primary:not([disabled])');
    // preventScroll: paintBody owns the body's scroll position (kept on a repaint, the top on a new step).
    // Never an ⓘ: a focused tip opens its bubble, which would greet every step it leads (Welcome's Harnesses).
    (focusables().find((n) => body.contains(n) && !n.classList.contains('info-tip')) || primary || focusables()[0] || card).focus({ preventScroll: true });
  }

  const opener = doc.activeElement; let closed = false;
  const win = doc.defaultView;
  // The key page is another tab: the Copilot flow reads the sign-in again when this window regains focus.
  const onFocus = () => { if (S.answers) copilotFlow().onFocus?.(); };
  function teardown(how, { applied = false, next } = {}) {
    if (closed) return; closed = true;
    timers.clearTimeout(S.pollT); timers.clearTimeout(S.cpT); timers.clearTimeout(S.passT);
    copilot?.dispose?.();
    win?.removeEventListener('focus', onFocus);
    guard.release(); modal.remove();
    if (opener?.isConnected) opener.focus?.();
    onClose(how, { applied, next, readyShown: S.readyShown, ...(S.readyWait ? { finishing: true } : {}) });
  }
  const onScreen = () => S.step === 'apply' || S.step === 'ready';
  // Applying and Ready (and a login Retry after an apply) are past the point of discarding: their writes are done.
  const isDirty = () => !onScreen() && !S.retryLogin && !!S.answers && !!S.opened && JSON.stringify(S.answers) !== S.opened;
  const guard = guardModal(modal, { kind: 'form', close: () => teardown('later'), busy: () => S.applying || S.netJob || S.cpWriting, isDirty });
  // Cancel / Skip all asks "Discard changes?" once an answer changed, like Escape; untouched it closes at once.
  async function cancel() {
    if (S.cpWriting) return;                                 // the write lands anyway: no "Discard changes?" over it
    if (isDirty() && !(await askDiscard(doc))) return;      // Keep editing
    if (!closed) guard.cancel();
  }

  // ── the Copilot flow (copilot-flow.mjs) ──
  let copilot = null;
  function copilotFlow() {
    copilot ||= createCopilotFlow({ doc, win, S, call, timers, isClosed: () => closed, paint, paintBody, paintFoot, load, rebase, followSavedCopilot,
      syncCopilotSignIn, cancelFlow: cancelCopilotFlow });
    return copilot;
  }
  // Drop the code on screen and make every Copilot request still in flight stale (its answer is ignored by the seq
  // check). The poll timer goes; a save or login start in flight keeps cpBusy until it answers. True when one was pending.
  function cancelCopilotFlow() {
    const pending = !!S.cpFlow || S.cpBusy;
    S.cpSeq++; timers.clearTimeout(S.cpT); S.cpT = null; S.cpFlow = null;
    return pending;
  }

  // ── navigation ──
  const idx = () => GUIDE_STEPS.findIndex((s) => s.id === S.step);
  // First start only: a re-run opened from Settings is there to change things.
  const skipsNetwork = () => entry === 'first' && networkAnswered(S.answers, S.detect);
  const nextStep = () => GUIDE_STEPS[Math.min(idx() + 1, GUIDE_STEPS.length - 1)].id;
  const stepAfter = () => (S.step === 'welcome' && skipsNetwork() ? 'harness' : nextStep());
  const stepBefore = () => (S.step === 'harness' && skipsNetwork() ? 'welcome' : GUIDE_STEPS[Math.max(idx() - 1, 0)].id);
  /** Plain navigation: no answer changes. */
  function goTo(id, { row = null } = {}) { if (row || stepId(id) !== S.step) S.openProvider = row; S.step = stepId(id); if (S.step === 'network') S.networkSeen = true; clearError(); S.cpChecked = ''; paint(); }
  // The nav: any step, any time, except while something is being written. From a finished setup it reloads first.
  const navLocked = () => S.applying || S.netJob || S.cpWriting || !!S.retryLogin || (S.step === 'apply' && (!S.done || S.readyWait));
  function navTo(id) {
    if (closed || navLocked()) return;
    if (S.step === 'ready' || (S.step === 'apply' && S.done?.ok)) { void backToGuide(id); return; }
    goTo(id);
  }
  // A second openSetup while the guide is up (A5): the same entry fix as initialAnswers, never while the nav is locked
  // (mid-apply, a network apply, a Copilot write, a login retype: architect-2-2).
  function focusStep(id) {
    if (closed || onScreen() || navLocked()) return;
    if (stepId(id) === 'models' && S.answers) { S.answers.access.copilot = true; S.cpAsked = true; }
    goTo(id, { row: stepId(id) === 'models' ? 'copilot' : null });
  }

  // ── painting ──
  function paint() { paintHead(); paintBody(); paintFoot(); keepFocus(); }
  // Network takes a place in the nav only when it needs an answer, or once the person is on it or has been there.
  const navHidden = (id) => id === 'network' && S.step !== 'network' && !S.networkSeen && !!S.answers && skipsNetwork();
  /** Models' harness rule options (answers.mjs modelsTab), the same for the shell and the painter. */
  const tabOpts = () => ({ saved: S.saved, copilotAsked: S.cpAsked, kept: S.claudeKept });
  const readyInfo = () => readyState({ job: { results: S.results }, testRoles: S.body?.models ? S.body.models.testRoles !== false : true, missing: S.ready?.missing || [] });
  function paintHead() {
    const at = idx();
    const shown = navButtons.filter((b) => !navHidden(b.dataset.step)).length;
    nav.style.setProperty('--sg-steps', String(shown));
    navButtons.forEach((b, i) => {
      b.hidden = navHidden(b.dataset.step);
      b.dataset.state = at < 0 || i < at ? 'done' : i === at ? 'current' : 'todo';
      if (i === at) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      b.disabled = navLocked();
    });
    const [t, s = ''] = S.step === 'ready' ? [readyInfo().title, readyInfo().sub]
      : S.step === 'apply' && S.done && !S.done.ok && !S.readyWait ? [STOPPED_TITLE, TITLES.apply[1]] : TITLES[S.step] || TITLES.welcome;
    title.textContent = t;
    sub.textContent = s; sub.hidden = !s;
    side.replaceChildren();
    if (at >= 0) {
      if (S.step === 'roles' && S.answers) side.append(runHarnessTag(ctx));
      const tag = entry === 'team' ? (teamLabel || ENTRY_TAGS.team) : ENTRY_TAGS[entry];
      if (tag) side.append(el('span', 'badge grey sg-entry-tag', tag));
    }
    side.hidden = !side.children.length;
  }

  // A repaint within the same step (Test, a seg pick, More) keeps the scroll position and the focused control: it
  // rebuilds every node, which otherwise snaps the body to the top and lets keepFocus jump to the first control.
  // The control is found again by focusKey; one that comes back disabled (Test while it runs) is retried next paint.
  const focusKey = (n) => n?.dataset?.saField ? `field:${n.dataset.saField}`
    : n?.classList ? `${n.tagName}:${[...n.classList].filter((c) => c.startsWith('sg-')).join('.')}:${n.dataset.value || n.dataset.step || ''}` : null;
  function paintBody() {
    const scroller = body.parentElement; const same = S.paintedStep === S.step; S.paintedStep = S.step;
    const top = same && scroller ? scroller.scrollTop : 0;
    const active = doc.activeElement;
    // Focus keepFocus parked while the control was disabled is not a new choice: the pending refocus stays.
    if (!same) S.refocus = null; else if (active && body.contains(active) && active !== S.parked) S.refocus = focusKey(active);
    S.parked = null;
    paintStep();
    if (S.refocus) {
      const again = [...body.querySelectorAll('button, input, select, textarea, a[href]')].find((n) => focusKey(n) === S.refocus);
      if (again && !again.disabled) { again.focus({ preventScroll: true }); S.refocus = null; }
    }
    const before = doc.activeElement; keepFocus();
    if (S.refocus && doc.activeElement !== before) S.parked = doc.activeElement;
    if (scroller) scroller.scrollTop = top;
  }
  function paintStep() {
    body.replaceChildren(); body.dataset.step = S.step;
    if (S.loadError) {
      const li = el('li', 'sg-row'); const mark = el('span', 'badge red', S.loadError);
      li.append(mark, btn('Try again', 'btn btn-sm sg-reload', () => { void load(); }));
      const list = el('ul', 'sg-rows sg-load'); list.append(li); body.append(list);
      return;
    }
    if (!S.answers) {
      const li = el('li', 'sg-row'); const spin = el('span', 'mk-phase-spin'); spin.setAttribute('aria-hidden', 'true');
      li.append(spin, el('span', null, 'Loading your setup…'));
      const list = el('ul', 'sg-rows sg-load'); list.append(li); body.append(list);
      return;
    }
    // The network saved on Continue: one line atop every later step.
    if (S.netSaved && idx() > GUIDE_STEPS.findIndex((s) => s.id === 'network')) body.append(el('p', 'hint sg-net-saved', S.netSaved));
    if (S.step === 'models' && modelsTab(S.answers, null, tabOpts()).added) S.claudeKept = true;
    const node = PAINTERS[S.step]?.(ctx);
    if (node) body.append(node);
    markField(S.errField);
  }
  function markField(field) {
    if (!field) return;
    // Compare the dataset instead of building a selector: jsdom has no CSS escape helper (security-2-4).
    const input = [...body.querySelectorAll('[data-sa-field]')].find((n) => n.dataset.saField === field);
    if (input) { input.setAttribute('aria-invalid', 'true'); input.focus?.(); }
  }
  function clearError() {
    for (const n of body.querySelectorAll('[aria-invalid]')) n.removeAttribute('aria-invalid');
    S.error = ''; S.errField = null;
  }

  const setStatus = (text, err = false) => { status.className = `hint sg-status${err ? ' err' : ''}`; status.textContent = text || ''; };
  function paintFoot() {
    foot.replaceChildren(); end.replaceChildren(status);
    if (S.step === 'apply' || S.step === 'ready') { paintScreenFoot(); return; }
    if (S.applying || S.netJob) { foot.append(end); setStatus('Working…'); return; }   // a request is out: no buttons
    if (S.netRetry && S.step === 'network') {             // a failed network apply: Retry from its step, no way out
      const needPw = S.netRetry.login && !String(S.answers.network.password || '').trim();
      end.append(btn('Skip step', 'btn sg-second', () => { void skip(true); }), btn('Back', 'btn sg-back', () => goTo(stepBefore())));
      const again = btn('Retry', 'btn btn-primary sg-primary', () => applyNetwork(S.netRetry.body, S.netRetry));
      again.disabled = needPw; end.append(again); foot.append(end);
      setStatus(S.error || (needPw ? RETRY_PASSWORD : ''), !!S.error);
      return;
    }
    if (S.retryLogin && S.step === 'network') {           // A24: Network in re-type mode after a failed Apply
      const pw = String(S.answers.network.password || '').trim();
      end.append(btn('Back', 'btn sg-back', () => { S.retryLogin = null; S.answers.network.password = ''; goTo('apply'); }));
      const again = btn('Retry', 'btn btn-primary sg-primary', () => startApply(S.retryLogin, { login: true }));
      again.disabled = !pw; end.append(again); foot.append(end);
      setStatus(S.error || RETRY_PASSWORD, !!S.error);
      return;
    }
    // The way out on the left; on the right one group: the status line, the second button, Back and the primary.
    foot.append(btn(entry === 'first' ? 'Skip all' : 'Cancel', 'btn sg-later', () => { void cancel(); }));
    const gate = S.answers ? nextGate(S.step, S.answers, gateCtx()) : { ok: false, reason: '' };
    const second = S.answers ? secondFor(gate) : null;
    if (second) {
      const b = btn(second, 'btn sg-second', () => { void skip(second === 'Skip step'); });
      b.disabled = copilotBusyOnModels();   // a reset would undo the answers a Copilot save or sign-in start is about to use
      end.append(b);
    }
    if (S.step !== 'welcome') end.append(btn('Back', 'btn sg-back', () => goTo(stepBefore())));
    const label = S.step === 'welcome' ? 'Start' : S.step === 'review' ? (gate.finish ? 'Finish' : 'Apply') : 'Continue';
    const onPrimary = () => (S.step === 'network' ? nextFromNetwork() : S.step !== 'review' ? goTo(stepAfter()) : gate.finish ? finishNothing() : startApply(null));
    const primary = btn(label, 'btn btn-primary sg-primary', onPrimary);
    primary.disabled = !S.answers || !gate.ok || S.testing;
    end.append(primary); foot.append(end);
    setStatus(S.error || gate.reason, !!S.error);
  }
  /** Applying's and Ready's foot. */
  function paintScreenFoot() {
    if (S.step === 'ready') {
      // Share: the first finished setup with a provider signed in has none (a Finish with nothing to apply neither);
      // a first start without it can open Settings instead. Other entries get no third button.
      const firstRun = entry === 'first' && !!S.ready && !(S.ready.missing || []).includes('provider');
      if (S.viaApply && !firstRun) {
        const share = btn('Share as team setup', 'btn sg-second sg-share', () => { void shareDraft(); });
        share.disabled = S.sharing;                              // one draft at a time (ux-1-5)
        end.append(share);
      } else if (entry === 'first') end.append(btn('Open Settings', 'btn sg-second sg-settings', () => openSettings()));
      end.append(btn('Back', 'btn sg-back', () => { void backToGuide('review'); }));
      end.append(btn('Finish', 'btn btn-primary sg-primary sg-finish', () => finishGuide()));
      foot.append(end);
      setStatus(S.error || S.note, !!S.error);
      return;
    }
    if (!S.done || S.readyWait) { foot.append(end); setStatus('Working…'); return; }   // running, or finishSetup is being asked
    if (S.readyHeld) {                                   // ok, with a refused row: its line stays up until Continue
      end.append(btn('Continue', 'btn btn-primary sg-primary sg-continue', () => { S.readyHeld = false; goTo('ready'); }));
      foot.append(end);
      setStatus(REFUSED_LINE);
      return;
    }
    foot.append(btn('Close', 'btn sg-close', () => teardown('later')));
    end.append(S.done.retry ? btn('Retry', 'btn btn-primary sg-primary sg-retry', () => retry(S.done.retry))
      : btn('Back to review', 'btn btn-primary sg-primary sg-back-review', () => goTo('review')));
    foot.append(end);
    setStatus(S.error || (S.done.retry ? KEPT_LINE : ''), !!S.error);
  }

  const pending = () => pendingCopilotModels(S.copilotModels);
  const gateCtx = () => ({ saved: S.saved, tested: S.tested, now: now(), detect: S.detect, entry, netSaved: savedAheadLine(),
    catalog: S.saved.catalog, copilotModels: S.copilotModels, openaiModels: S.openaiKnown });
  /** What the steps were saved as: the baseline "Use saved values" and "Skip step" put a step back to. */
  const savedBase = () => initialAnswers({ saved: S.saved, detect: S.detect, entry: 'rerun' });
  // The second button, Network to Preferences: "Skip step" while the primary is blocked, else "Use saved values" once
  // the step differs from what is saved. Both put the step back to its saved values; Skip step also goes on.
  function secondFor(gate) {
    if (!SECOND_STEPS.includes(S.step)) return null;
    if (!gate.ok) return 'Skip step';
    return stepDiffers(S.step, S.saved, S.answers, savedBase(), gateCtx()) ? 'Use saved values' : null;
  }
  // A Copilot save or login start in flight on Models carries on with the answers on screen: a reset waits for it.
  const copilotBusyOnModels = () => S.step === 'models' && S.cpBusy;
  async function skip(goOn) {
    if (copilotBusyOnModels()) return;
    if (S.netRetry && S.step === 'network') {            // a failed network apply may have saved some of it: re-read first
      S.netRetry = null; S.results = new Map(); S.answers.network.password = '';
      await load({ keepAnswers: true });
      if (closed) return;
    }
    const from = S.step;
    if (from === 'models') copilotFlow().cancel();      // a code on screen belonged to the answers being reset
    resetStep(from, S.answers, savedBase(), { pending: S.copilotModels.length ? pending() : undefined, openaiModels: S.openaiKnown });
    clearError();
    if (goOn) goTo(nextStep()); else paint();
  }

  // ── the context the step painters get ──
  /** Change the answers: `mutate(S.answers)`; `untest` drops a passing proxy Test; the imports follow; errors clear. */
  function edit(mutate, { untest = false, repaint = true } = {}) {
    if (!S.answers) return;
    mutate(S.answers);
    if (untest) { S.tested = null; timers.clearTimeout(S.passT); }
    syncImports(S.answers, S.copilotModels.length ? pending() : undefined);
    clearError();
    if (repaint) paint(); else paintFoot();
  }
  /** A painter's own view state on S (a fold, a tab, a role to open): set it and repaint. Never the answers. */
  function set(patch, { repaint = true } = {}) { Object.assign(S, patch); if (repaint) paint(); else paintFoot(); }
  /** What this guide saved ahead of Apply, per Review row ('' when nothing). */
  const savedAhead = () => ({ network: S.netSaved, models: cpSavedLine(), roles: S.picturesSaved ? 'Pictures saved.' : '' });
  const ctx = {
    doc, win, entry, S, fetchJson,
    // A painter's step change waits like the nav: never while something is being written (Review's Change during the
    // Apply POST would leave the 202 to pull the person off the step, or a refusal on the wrong one).
    edit, set, goTo: (id) => { if (!closed && !navLocked()) goTo(id); }, repaint: () => paint(), savedAhead, tabOpts,
    flows: {
      testProxy, autoDetect, recheck, findOpenaiModels, savePictures, testPictures,
      share: () => shareDraft(), retryRoleTest, back: (id) => (closed || navLocked() ? undefined : backToGuide(id)), openSettings: () => openSettings(), finish: () => finishGuide(),
      get copilot() { return copilotFlow(); },
    },
  };

  // ── the end ──
  /** What this guide already saved ahead of Apply, in words; '' when nothing. */
  const savedAheadLine = () => [S.netSaved, cpSavedLine()].filter(Boolean).join(' ');
  /** Finish with nothing to apply: the same ready screen, with no rows. */
  function finishNothing() {
    S.done = { ok: true, retry: null }; S.results = new Map(); S.step = 'apply'; clearError();
    void showReady(!!savedAheadLine(), false);
  }
  /** Setup is done (an Apply finished OK or with only role tests failed, or Finish with nothing to apply): finishSetup marks it, then Ready. */
  async function showReady(applied, viaApply) {
    S.applied = applied; S.viaApply = viaApply; S.readyWait = true; paint();
    let r = null;
    try { r = await finishSetup(); } catch { r = null; }      // a failed read is a plain ready screen, never a stuck guide
    if (closed) return;
    S.readyWait = false; S.ready = r && typeof r === 'object' ? r : null; S.readyShown = true;
    // A refused row (board 47) keeps Applying up with its line; Continue goes on to Ready.
    S.readyHeld = viaApply && !!S.done?.ok && [...S.results.values()].some((x) => x.state === 'refused');
    if (!S.readyHeld) S.step = 'ready';
    paint();
  }
  const finishGuide = () => teardown('done', { applied: S.applied, next: entry === 'first' ? '#chat' : undefined });
  const openSettings = () => teardown('done', { applied: S.applied, next: '#settings' });
  /** Back from a finished setup: the answers are read again from what is saved, then the step opens. */
  async function backToGuide(id) {
    S.done = null; S.job = null; S.results = new Map(); S.body = null; S.readyHeld = false; S.note = ''; S.retryLogin = null;
    S.step = stepId(id); if (S.step === 'network') S.networkSeen = true;
    const openRole = S.openRole; S.openRole = null;   // load's first paint shows the old answers: open the role after it
    await load();
    if (closed) return;
    S.openRole = openRole;
    goTo(id);
  }

  // D17: the saved settings as a team setup draft, downloaded. The server builds it (network and access never read).
  async function shareDraft() {
    if (S.sharing) return;
    S.sharing = true; S.error = ''; S.note = 'Preparing the team setup…'; paintFoot(); refocusShare();
    const r = await call('/api/setup/team/draft', { method: 'POST', body: {} });
    if (closed) return;
    S.sharing = false;
    if (!r.ok || typeof r.data?.text !== 'string') { S.note = ''; S.error = r.data?.error || "Couldn't prepare the team setup."; paintFoot(); refocusShare(); return; }
    const url = win.URL.createObjectURL(new win.Blob([r.data.text], { type: 'application/json' }));
    const a = el('a'); a.href = url; a.download = 'team-setup.json'; doc.body.append(a); a.click(); a.remove();
    win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);   // not 0: Firefox can cancel a download whose URL is revoked at once
    const left = (r.data.warnings || []).filter((w) => w.startsWith('models.roles.')).map((w) => {
      const [path, why] = w.split(': '); return `${ROLE_LABELS[path.split('.').at(-1)] || path} (${why.replace(/(?:;| —) left out$/, '')})`;
    });
    S.note = `Saved team-setup.json. It has no network settings, model sources or keys.${left.length ? ` Left out: ${left.join(', ')}.` : ''}`;
    paintFoot();
    refocusShare();
  }
  // paintFoot() rebuilds the foot, so the focused Share button is replaced; put focus back on the new one (ux-2-2).
  // The status line is the guide's small.hint.sg-status[role=status], so each note is announced.
  function refocusShare() { if (!closed) foot.querySelector('.sg-share')?.focus(); }

  // ── load ──
  // keepAnswers: a 409 SETTINGS_CHANGED reloads what is saved and keeps what the person typed (A20).
  async function load({ keepAnswers = false } = {}) {
    S.provSeq++;
    S.loadError = ''; if (!keepAnswers) S.error = ''; paint();   // a successful Try again leaves no stale error (ux-2-1)
    const [settings, proxy, providers, cfg, detect, teamRes, posture, flagsRes] = await Promise.all(['/api/settings', '/api/proxy/status', '/api/providers', '/api/config', '/api/setup/detect', '/api/setup/team', '/api/security/posture', '/api/flags'].map((u) => call(u)));
    if (closed) return;
    S.posture = posture.ok ? posture.data : null;   // Preferences › Where agents run: a box shows its posture instead of the choice
    const bad = [settings, proxy, providers].find((r) => !r.ok);
    if (bad) { S.loadError = "Couldn't load your settings."; S.error = `${S.loadError} ${bad.data?.error || `HTTP ${bad.status}`}`; paint(); return; }
    S.saved = { settings: settings.data, proxy: proxy.data, providers: providers.data, catalog: Array.isArray(cfg.data?.models) ? cfg.data.models : [],
      flags: flagsRes.ok && Array.isArray(flagsRes.data?.flags) ? flagsRes.data.flags : [] };
    S.detect = detect.ok ? detect.data : null;
    // 'team': the home the notice named (null when it is gone); any other entry: a valid team setup file.
    const t = teamRes.ok ? teamRes.data : null;
    S.team = entry === 'team' ? (t?.homes || []).find((x) => x.home === teamHome) || null : (t?.file?.ok ? t.file : null);
    S.teamHomes = (t?.homes || []).filter((x) => x?.home && Array.isArray(x.keys) && x.keys.length);   // Welcome's team item
    if (!keepAnswers || !S.answers) {
      const args = { saved: S.saved, detect: S.detect, entry, step, savedKeys: Array.isArray(t?.savedKeys) ? t.savedKeys : null };
      S.answers = initialAnswers({ ...args, team: S.team });
      // Welcome's Undo and Use it switch between the answers with and without the team record (teamSwitch).
      S.teamSets = entry === 'first' && S.team ? { on: initialAnswers({ ...args, team: S.team }), off: initialAnswers({ ...args, team: undefined }) } : null;
      S.opened = JSON.stringify(S.answers);
    } else { followSavedCopilot(); syncCopilotSignIn(); }
    paint();
    guard.markClean();
  }

  /**
   * The line for a Copilot plan or host this guide saved ahead of Apply. '' when it saved none, or when the saved
   * host is another one since (another tab or the CLI moved it): the line then names a host nothing is saved on.
   */
  const cpSavedLine = () => (S.cpSavedHost && copilotBlockHost(S.saved?.providers?.copilot) === S.cpSavedHost ? `GitHub Copilot is saved on ${S.cpSavedHost}.` : '');
  /** Move values of S.opened, the baseline "changed" compares with: for what is saved already. */
  function rebase(access) {
    const base = JSON.parse(S.opened); Object.assign(base.access, access); S.opened = JSON.stringify(base);
  }
  // A Copilot account and host the person left alone follow what a re-read finds saved (another tab may have moved them).
  function followSavedCopilot() {
    const base = JSON.parse(S.opened).access; const a = S.answers.access;
    if (a.copilotAccount !== base.copilotAccount || a.copilotHost !== base.copilotHost) return;
    const saved = savedCopilotAnswers(S.saved.providers);
    if (copilotAnswerHost(saved) !== copilotAnswerHost(a)) copilotFlow().cancel();   // a code on screen was for the host before
    Object.assign(a, saved); rebase(saved);
  }
  // The sign-in answers are what `/api/providers` says is saved, with or without the broker (another tab, the CLI or the
  // key page changes it), so they are never a change to discard. True when they changed.
  function syncCopilotSignIn() {
    const pv = S.saved?.providers;
    if (!S.answers || !pv) return false;
    const a = S.answers.access;
    const connected = copilotConnectedIn(pv); const login = pv.copilot?.login || '';
    const changed = a.copilotConnected !== connected || a.copilotLogin !== login;
    a.copilotConnected = connected; a.copilotLogin = login;
    if (changed) { S.copilotModels = []; S.copilotModelsAsked = false; }   // the Models step fetches the list again
    rebase({ copilotConnected: connected, copilotLogin: login });
    return changed;
  }

  // ── flows the painters call ──
  // Claude's (and Welcome's) Check again: detect once more, past its cache; S.detect is replaced. Every answer leaves a
  // line, so an unchanged answer still shows it was asked.
  // A failed request keeps the rows and says so. Resolves true when the check answered.
  async function recheck({ button = null } = {}) {
    if (S.claudeChecking) return false;
    S.claudeChecking = true;
    // In place, not a repaint: the pressed button keeps the focus while it is busy (paintBody puts it back after).
    if (button) { button.disabled = true; button.textContent = 'Checking…'; } else paint();
    const r = await call('/api/setup/detect?recheck=1');
    S.claudeChecking = false;
    if (closed) return false;
    if (!r.ok) S.claudeChecked = `Couldn't check just now: ${r.data?.error || `HTTP ${r.status}`}`;
    else {
      S.detect = r.data;
      const ok = (S.detect?.checks || []).find((c) => c.id === 'claude')?.state === 'ok';
      S.claudeChecked = ok ? 'Checked just now: signed in.' : 'Checked just now: still not signed in.';
    }
    paint();
    return r.ok;
  }

  // Network › Auto-detect: the proxy this machine's own settings pick (PAC, auto-discovery or manual, GET /api/proxy/detect).
  // Fills host and port (and, from a manual system setting, its usable bypass list); like any edit it needs a new Test.
  async function autoDetect() {
    const n = S.answers.network;
    S.detecting = true; S.detectLine = 'Looking at this machine\'s proxy settings…'; paint();
    const r = await call('/api/proxy/detect');
    if (closed) return;
    S.detecting = false;
    const d = r.ok ? r.data : null;
    if (d?.found) {
      S.tested = null; timers.clearTimeout(S.passT);
      n.host = d.host; n.port = String(d.port);
      if (Array.isArray(d.noProxy) && d.noProxy.length) n.noProxy = d.noProxy.join(', ');
    }
    S.detectLine = d?.line || "Couldn't read this machine's proxy settings.";
    paint();
  }

  /** The network part of an apply body for the answers on screen, as if nothing were saved: { networkProxy, login? }. */
  const networkOnScreen = () => buildApplyBody({ ...S.saved, proxy: null }, S.answers).network || {};
  // Network › Test: POST /api/proxy/test with the values on screen; a pass records { key, at } (A11).
  async function testProxy() {
    const n = S.answers.network; const key = proxyKey(n);
    S.testing = true; S.tested = null; S.error = ''; paint();
    const { networkProxy, login } = networkOnScreen();
    const r = await call('/api/proxy/test', { method: 'POST', body: { networkProxy, ...(login ? { login } : {}) } });
    if (closed) return;
    S.testing = false;
    S.testResults = r.ok ? (r.data.results || []) : [];
    if (r.ok && r.data.ok && proxyKey(S.answers.network) === key) {
      S.tested = { key, at: now() };
      // The pass ends on screen too: repaint the foot when it expires (ux-2-4).
      timers.clearTimeout(S.passT); S.passT = timers.setTimeout(() => { if (!closed) paintFoot(); }, TEST_PASS_MS);
    } else S.expanded = true;                            // a failed test opens the collapsed "Found" row (ux-2-4)
    // A failure the body lists host by host needs no second line in the foot: it keeps the gate's own reason. A test that
    // could not run, or failed with no rows, says so there.
    S.error = !r.ok ? (r.data.error || 'The test could not run') : r.data.ok || S.testResults.length ? '' : 'The test did not pass. Check the values and test again.';
    paint();
  }

  // Models › OpenAI-compatible › Find models: what the address on screen serves. A typed key rides in a header only.
  async function findOpenaiModels() {
    const a = S.answers.access;
    if (S.openaiFinding) return null;
    S.openaiFinding = true; S.openaiLine = ''; paint();
    const key = String(a.openaiKey || '').trim();
    const r = await call(`/api/providers/openai/models?baseUrl=${encodeURIComponent(String(a.openaiUrl || '').trim())}`,
      key ? { headers: { 'x-worca-endpoint-key': key } } : undefined);
    if (closed) return r;
    S.openaiFinding = false;
    if (r.ok && Array.isArray(r.data?.models)) { S.openaiModels = r.data.models; knowOpenai(r.data.models); }
    else { S.openaiModels = []; S.openaiLine = r.data?.error || `HTTP ${r.status}`; }
    paint();
    return r;
  }
  /**
   * Remember the rows an address listed. A model's catalog id holds its server's name, so the same model at another
   * address has another one: a role or Chat that names the old id follows to the new, or Apply would refuse it.
   */
  function knowOpenai(rows) {
    const listed = rows.filter((m) => m?.id);
    const moved = new Map();
    for (const m of listed) {
      const before = S.openaiKnown.find((x) => x.id === m.id);
      if (before && (S.answers.access.openaiImportModels || []).includes(m.id) && (before.catalogId || before.id) !== (m.catalogId || m.id)) moved.set(before.catalogId || before.id, m.catalogId || m.id);
    }
    S.openaiKnown = [...listed, ...S.openaiKnown.filter((x) => !listed.some((m) => m.id === x.id))];
    if (!moved.size) return;
    const m = S.answers.models;
    for (const v of [...Object.values(m.modelRoles || {}).flatMap((h) => Object.values(h || {})), m.askModel]) if (v?.model && moved.has(v.model)) v.model = moved.get(v.model);
  }
  // Ready › Pictures: saved at once (PATCH /api/providers/images answers the providers state), never by Apply.
  async function savePictures(patch) {
    const r = await call('/api/providers/images', { method: 'PATCH', body: patch });
    if (closed) return r;
    if (r.ok && isRecord(r.data)) { S.provSeq++; S.saved.providers = r.data; S.picturesSaved = true; }
    paint();
    return r;
  }
  function testPictures(patch) { return call('/api/images/test', { method: 'POST', body: patch }); }

  /**
   * Continue on Network: the network group takes effect now, so the later steps (the Copilot sign-in) already go
   * through the proxy. Values that match what is saved post nothing (D19); otherwise a network-only apply runs inline,
   * and the next step opens only once it succeeded.
   */
  function nextFromNetwork() {
    const net = buildApplyBody(S.saved, S.answers).network;
    if (!net) { goTo(nextStep()); return; }
    void applyNetwork({ network: net });
  }
  /** POST the network-only body (`retry` = a failed run's { fromStep, login }: the password is typed again). */
  async function applyNetwork(netBody, retry = null) {
    if (S.applying || closed) return;                        // one apply request at a time
    let post = retry ? { ...netBody, fromStep: retry.fromStep } : netBody;
    if (retry?.login) post = { ...post, network: { ...post.network, login: networkOnScreen().login || null } };
    S.applying = true; S.netJob = true; S.job = null; S.done = null; S.early = []; clearError(); S.pollFails = 0;
    S.results = new Map(); card.dataset.fbState = 'busy'; paint();
    const r = await call('/api/setup/apply', { method: 'POST', body: post });
    const hadLogin = !!post.network?.login;
    post = null;
    if (closed) return;
    S.applying = false;
    if (r.status === 202) {
      // Scrubbed as scrubSecrets() does: the password was saved by proxy-login, or is typed again on Retry.
      S.answers.network.password = '';
      const kept = { network: { ...netBody.network } }; delete kept.network.login;
      S.netRetry = null; S.netPending = { body: kept, login: hadLogin };
      attach(r.data.id, r.data.steps || []); return;
    }
    S.netJob = false; delete card.dataset.fbState; S.early = [];
    if (r.status === 400) {
      if (r.data.code === 'UNTESTED') S.tested = null;
      S.error = r.data.error || 'Check this value.'; S.errField = r.data.field || null;
      paint(); return;
    }
    if (r.status === 409 && r.data.code === 'SETTINGS_CHANGED') { await load({ keepAnswers: true }); if (closed) return; }
    S.error = r.data.error || `HTTP ${r.status}`; paint();
  }
  /** The network-only apply ended: reload what is saved, so the D19 diff (and the final Apply) has no network. */
  async function finishNetwork(done) {
    const failed = [...S.results.values()].find((x) => x.state === 'failed');
    const pend = S.netPending; S.netPending = null; S.job = null; S.done = null;
    if (done.ok) {
      S.results = new Map();
      await load({ keepAnswers: true });
      if (closed) return;
      S.netJob = false; S.netSaved = networkSavedLine(S.answers.network);
      goTo(nextStep());
      return;
    }
    // A failed step keeps its earlier writes (D20): Retry runs from it with the same body, as the final Apply's does.
    S.netJob = false;
    S.netRetry = done.retry ? { fromStep: done.retry, body: pend.body, login: pend.login && LOGIN_RETRY_STEPS.includes(done.retry) } : null;
    if (!S.netRetry) { S.results = new Map(); await load({ keepAnswers: true }); if (closed) return; }
    paint();
    S.error = failed?.line || S.error || 'The network settings were not applied.'; paintFoot();
  }

  /**
   * After a 202, drop every secret from the answers and the Retry body (A21). Keys are stored in the settings
   * commit; the password is saved only by the proxy-login step, so a retry at or before it re-types it (A24).
   */
  function scrubSecrets() {
    S.answers.network.password = ''; S.answers.access.openaiKey = ''; S.answers.access.anthropicKey = '';
    if (S.body?.network) { delete S.body.network.login; if (!Object.keys(S.body.network).length) delete S.body.network; }
    for (const name of ['openai', 'anthropic']) {
      const p = S.body?.access?.[name];
      if (p) { delete p.apiKey; if (!Object.keys(p).length) delete S.body.access[name]; }
    }
    if (S.body?.access && !Object.keys(S.body.access).length) delete S.body.access;
  }

  // Retry (A20, A24): a login retry first asks for the password again; any other step posts the kept body.
  function retry(fromStep) {
    if (S.hadLogin && LOGIN_RETRY_STEPS.includes(fromStep)) {
      S.retryLogin = fromStep; S.answers.network.password = ''; S.expanded = true; goTo('network'); return;
    }
    void startApply(fromStep);
  }

  // Ready's Try again: Applying opens at once with a fresh job (its foot shows only Working… until the job ends), so
  // no Ready button stays live while the request is out. A refused request goes back to Ready (the setup is done).
  function retryRoleTest(id) {
    if (S.applying || closed) return;
    const ready = { done: S.done, results: S.results };
    S.done = null; S.results = new Map(); S.readyHeld = false;
    goTo('apply');
    void startApply(id, { ready });
  }

  // Apply (A19, A20). fromStep = a failed step's id on Retry (or a role test's, from Ready); withLogin = a login retry;
  // ready = the finished job a role-test retry left (its done and results), put back when the request is refused.
  async function startApply(fromStep, { login: withLogin = false, ready = null } = {}) {
    if (S.applying || closed) return;                        // one apply request at a time
    if (!fromStep) { S.body = buildApplyBody(S.saved, S.answers); S.hadLogin = !!S.body.network?.login; }
    let post = fromStep ? { ...S.body, fromStep } : S.body;
    if (withLogin) {
      const n = S.answers.network;
      post = { ...post, network: { ...(S.body.network || {}), login: { domain: n.domain.trim(), user: n.user.trim(), password: n.password } } };
    }
    // A fresh job: no old id or result, so the foot shows only "Working…" and early frames buffer (architect-2-1, qa-2-1).
    S.applying = true; S.job = null; S.done = null; S.early = []; S.error = ''; S.pollFails = 0; S.readyHeld = false;
    card.dataset.fbState = 'busy'; paintHead(); paintFoot();
    const r = await call('/api/setup/apply', { method: 'POST', body: post });
    post = null;
    if (closed) return;
    S.applying = false;
    if (r.status === 202) { S.retryLogin = null; scrubSecrets(); attach(r.data.id, r.data.steps || []); return; }
    if (r.status === 409 && r.data.code === 'SETUP_RUNNING') { S.retryLogin = null; attach(r.data.id, [], { pollNow: true }); return; }
    delete card.dataset.fbState; S.early = [];
    if (r.status === 400) {
      if (r.data.code === 'UNTESTED') S.tested = null;
      // Refused for a sign-in made or moved elsewhere: read it, so the step shows who is signed in where.
      if (r.data.code === 'COPILOT_HOST_MOVE') { S.retryLogin = null; await load({ keepAnswers: true }); if (closed) return; }
      goTo(stepOfField(r.data.field));             // goTo clears S.error, so the error is set after it
      S.error = r.data.error || 'Check this value.'; S.errField = r.data.field || null;
      paintFoot(); markField(S.errField); return;
    }
    if (r.status === 409 && r.data.code === 'SETTINGS_CHANGED') {
      S.retryLogin = null; await load({ keepAnswers: true }); goTo('review');
      S.error = r.data.error || 'Your settings changed elsewhere. Check the rows again.'; paintFoot(); return;
    }
    // A Try again refused goes back to Ready with the server's line: the setup it retried a test of is done.
    if (ready && S.step === 'apply') { S.done = ready.done; S.results = ready.results; goTo('ready'); S.error = r.data.error || `HTTP ${r.status}`; paintFoot(); return; }
    // A Retry refused on Applying ends that attempt there: Close, and Retry for the same step.
    if (S.step === 'apply') S.done = { ok: false, retry: fromStep || null };
    paintHead();
    S.error = r.data.error || `HTTP ${r.status}`; paintFoot();
  }
  function attach(id, steps, { pollNow = false } = {}) {
    S.job = id; S.done = null; S.results = new Map(steps.map((s) => [s.id, { ...s, state: 'pending' }]));
    if (S.netJob) paint(); else goTo('apply');
    const early = S.early; S.early = [];
    for (const m of early) onFrame(m);                  // frames that beat the 202 (qa-1-2); other ids are dropped
    if (!S.done) schedulePoll(pollNow ? 0 : 2000);       // a 409 SETUP_RUNNING has no steps yet: poll at once (architect-2-3)
  }
  function paintResult(res) {
    if (!S.results.has(res.id)) S.results.set(res.id, res);
    else S.results.set(res.id, { ...S.results.get(res.id), ...res });
  }
  function finish(done) {
    S.done = { ok: done.ok === true, retry: done.retry || null }; delete card.dataset.fbState;
    timers.clearTimeout(S.pollT);
    if (S.netJob) { void finishNetwork(S.done); return; }
    // Setup is finished when the job ended ok, or when only role tests failed (Ready then reads "Almost ready").
    if (S.done.ok || onlyRoleTestsFailed(S.results)) void showReady(true, true); else paint();
  }
  function schedulePoll(ms = 2000) {
    timers.clearTimeout(S.pollT);
    S.pollT = timers.setTimeout(async () => {
      if (closed || S.done || !S.job) return;
      const job = S.job;
      const r = await call(`/api/setup/apply/${encodeURIComponent(job)}`);
      if (closed || S.done || S.job !== job) return;
      if (r.ok) { S.pollFails = 0; for (const res of r.data.results || []) paintResult(res); if (r.data.done) { finish(r.data); return; } paintBody(); }
      // Five misses in a row (a restarted server forgets its jobs): end with Close and Back to review (ux-2-3).
      else if (++S.pollFails >= 5) { S.error = LOST; finish({ ok: false, retry: null }); return; }
      schedulePoll();
    }, ms);
  }
  function onFrame(msg) {
    if (closed || !msg || msg.type !== 'setup-apply') return;
    if (!S.job) { if (S.applying && S.early.length < 200) S.early.push(msg); return; }
    if (msg.id !== S.job || S.done) return;
    if (msg.result) { paintResult(msg.result); paintBody(); }
    if (msg.done) finish(msg);
  }

  doc.body.append(modal);
  guard.opened();
  win?.addEventListener('focus', onFocus);
  void load();
  return { onFrame, goTo: focusStep, close: () => teardown('later'), _testing: { state: () => S } };
}

