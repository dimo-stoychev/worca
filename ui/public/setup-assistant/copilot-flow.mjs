// ui/public/setup-assistant/copilot-flow.mjs — the setup guide's GitHub Copilot flows on Models (boards 17, 35–38):
// the plan and host saved ahead of Apply (PATCH /api/providers/copilot), Sign in (the device flow and its poll), Use
// another account (sign out, then sign in), the host move (one save that signs out, then sign in), the re-reads after
// a 409 COPILOT_SIGN_IN_CHANGED, the credential broker's re-read (Check again, and the window's focus) and the models
// fetch. Moved from the old dialog with their behaviour: each request carries a generation (S.cpSeq) so an answer the
// person has moved on from is dropped, and S.cpBusy / S.cpWriting hold the guide while a write can change the sign-in.
// The shell (guide.mjs) owns the state and the painting; it hands this module its context.
import { GHE_COM_ACCOUNT_TYPE, normalizeGheHost, copilotBlockHost } from '../../../src/shared/ghe-host.mjs';
import { copilotHostOf, GHE_HOST_LINE } from './answers.mjs';

/** The apply field name the GHE.com host input carries (markField). */
export const HOST_FIELD = 'access.copilot.enterpriseHost';
/** The server's refusals of the host (settings.mjs) name the field; any other save refusal is not about the host. */
const HOST_REFUSAL = /enterpriseHost/;
/** The server's refusal of a Copilot write that would sign out another account than the one agreed to. */
const SIGN_IN_CHANGED = 'COPILOT_SIGN_IN_CHANGED';
const CHECK_FAILED = "Couldn't check the GitHub Copilot sign-in.";

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** The GitHub host the Copilot answers name. */
const copilotAnswerHost = (a) => copilotHostOf(a.copilotAccount, a.copilotHost);
/** The Copilot account and tenant host answers a saved providers payload stands for. */
const savedCopilotAnswers = (pv) => ({ copilotAccount: pv?.copilot?.accountType || 'individual', copilotHost: pv?.copilot?.enterpriseHost || '' });
/** The plan on screen as the PATCH /api/providers/copilot body: the host (normalized, null while invalid) only with GHE.com. */
function copilotPlanBody(a) {
  return { accountType: a.copilotAccount, ...(a.copilotAccount === GHE_COM_ACCOUNT_TYPE ? { enterpriseHost: normalizeGheHost(a.copilotHost) } : {}) };
}

/**
 * The Copilot flows over the shell's context: { doc, S, call, timers, isClosed, paint, paintBody, paintFoot, rebase,
 * followSavedCopilot, syncCopilotSignIn, cancelFlow }. `cancelFlow()` drops a code on screen and makes every request in
 * flight stale (true when one was pending).
 */
export function createCopilotFlow(shell) {
  const { doc, S, call, timers, isClosed, paint, paintBody, paintFoot, rebase, followSavedCopilot, syncCopilotSignIn, cancelFlow } = shell;
  const closed = () => isClosed();

  // No re-read while the guide is closed, still loading, failed to load, or past the point of changing answers.
  const refreshBlocked = () => closed() || !S.saved || !S.answers || !!S.loadError || S.applying || S.netJob
    || S.step === 'apply' || S.step === 'ready' || !!S.retryLogin;
  // Re-read /api/providers (the key page is another tab). One read at a time; an answer a newer load or an apply has
  // overtaken is dropped. `manual` = Check again: it shows its result, and its failure.
  async function refreshProviders({ manual = false } = {}) {
    if (refreshBlocked() || !S.saved.providers?.broker?.enabled || S.cpChecking) return;
    S.cpChecking = true; const seq = ++S.provSeq;
    if (manual) { S.error = ''; paintBody(); }
    const r = await call('/api/providers');
    S.cpChecking = false;
    if (closed()) return;
    if (refreshBlocked() || seq !== S.provSeq) { if (S.answers && S.step === 'models') paintBody(); return; }
    if (!r.ok) {
      if (manual) { S.error = r.data?.error || CHECK_FAILED; paintBody(); paintFoot(); }
      return;
    }
    let changed = JSON.stringify(S.saved.providers) !== JSON.stringify(r.data);
    S.saved.providers = r.data;
    changed = syncCopilotSignIn() || changed;
    if (manual) S.cpChecked = 'Checked again just now.';
    if (changed || manual) paint();
  }

  // Copilot connected, with the credential broker on or off: its models are fetched on Models, once per connection (a
  // sign-in here fetches them itself; a key-page sign-in found by a re-read starts the list over).
  async function loadModels() {
    S.copilotModelsAsked = true; const seq = S.cpSeq;
    const list = await call('/api/providers/copilot/models');
    if (closed()) return;
    // A plan or host change, a move or a new sign-in meanwhile: this list is not the connection's any more. Ask again.
    if (seq !== S.cpSeq) { if (!S.copilotModels.length) S.copilotModelsAsked = false; return; }
    if (list.ok && Array.isArray(list.data?.models)) { S.copilotModels = list.data.models; if (S.step === 'models') { paintBody(); paintFoot(); } }
  }

  // The server's rule refused the host on screen: say so on the field. Nothing is sent.
  function refuseHost() { S.error = GHE_HOST_LINE; S.errField = HOST_FIELD; paint(); }

  /**
   * Show the sign-in a re-read found (another tab or the CLI changed it): a pick on another host then asks about it.
   * `asked` false: the answer to a request the person has since moved on from, so the focus stays where they are.
   */
  function showSignIn(providers, { asked = true } = {}) {
    S.provSeq++; S.saved.providers = providers; S.cpSwitch = false;
    followSavedCopilot(); syncCopilotSignIn();
    paint();
    if (asked) doc.querySelector('.setup-card .sg-cp-move-cancel')?.focus();   // a question takes the focus, on its safe answer
  }

  /**
   * After a 409 COPILOT_SIGN_IN_CHANGED (the server changed nothing): read who is signed in now and show it. `seq` is
   * the caller's generation: what was read is the server's truth either way, but an overtaken request's refusal is not
   * shown and takes no focus.
   */
  async function rereadSignIn(refusal, seq) {
    const r = await call('/api/providers');
    if (closed() || !r.ok) return false;
    S.cpBusy = false;
    const asked = seq === S.cpSeq;   // read before showSignIn: following a moved host bumps cpSeq
    showSignIn(r.data, { asked });
    if (asked && !S.answers.access.copilotConnected) { S.error = refusal; paintFoot(); }   // nothing new to show: say why
    return true;
  }

  /**
   * PATCH the plan and host on screen, as Models › Providers saves them. `agreedSignOut`: the sign-in the person agreed
   * to drop ({ host, login }), or null for none; the server refuses to drop another. True once saved. `seq` is the
   * caller's generation: an overtaken refusal is not shown.
   */
  async function saveCopilotPlan(agreedSignOut, seq) {
    const a = S.answers.access;
    const tenant = a.copilotAccount === GHE_COM_ACCOUNT_TYPE; const host = copilotAnswerHost(a);
    S.cpWriting = true;
    const r = await call('/api/providers/copilot', { method: 'PATCH', body: { ...copilotPlanBody(a), agreedSignOut } });
    S.cpWriting = false;
    if (closed()) return false;
    if (r.data?.code === SIGN_IN_CHANGED && await rereadSignIn(r.data.error, seq)) return false;
    if (closed()) return false;
    if (!r.ok || !isRecord(r.data?.copilot)) {
      if (seq === S.cpSeq) { S.error = r.data?.error || "Couldn't save the GitHub Copilot plan"; S.errField = tenant && HOST_REFUSAL.test(r.data?.error || '') ? HOST_FIELD : null; }
      return false;
    }
    S.provSeq++; S.saved.providers = r.data;   // the server's truth, even when this save was overtaken meanwhile
    S.cpSavedHost = host;
    // Saved, so no longer a change to discard (a pick made while the save was out still is one).
    const live = S.answers.access;
    rebase(seq === S.cpSeq ? { copilotAccount: live.copilotAccount, copilotHost: live.copilotHost } : savedCopilotAnswers(r.data));
    return true;
  }

  // Sign in. The device flow reads the SAVED Copilot config, so a plan or host that differs is saved first, signing
  // nobody out. That config is read now, not at open: another tab or the CLI may have changed it.
  async function signIn() {
    const a = S.answers.access;
    if (S.saved.providers?.broker?.enabled || S.cpBusy) return;
    const to = copilotAnswerHost(a);
    if (!to) { refuseHost(); return; }
    const seq = ++S.cpSeq; S.cpBusy = true; S.error = ''; S.errField = null; paint();
    const read = await call('/api/providers');
    if (closed()) return;
    if (seq !== S.cpSeq) { S.cpBusy = false; paint(); return; }
    if (!read.ok) { S.cpBusy = false; S.error = read.data?.error || CHECK_FAILED; paint(); return; }
    const cp = read.data?.copilot || {}; const from = copilotBlockHost(cp);
    // A sign-in made elsewhere on another GitHub host: show it, and the move asks. Nothing is saved.
    if (from !== to && cp.connected) { S.cpBusy = false; showSignIn(read.data); return; }
    if (from === to && copilotBlockHost(S.saved.providers?.copilot) !== to) {
      // Moved to this host elsewhere: what the guide knew about the sign-in belonged to the old host.
      S.provSeq++; S.saved.providers = read.data; syncCopilotSignIn();
      // The pick is what is saved now, so it is nothing to discard.
      if (a.copilotAccount === savedCopilotAnswers(read.data).copilotAccount) rebase({ copilotAccount: a.copilotAccount, copilotHost: a.copilotHost });
      if (a.copilotConnected) { S.cpBusy = false; paint(); return; }   // signed in there already: no new code
    }
    const want = copilotPlanBody(a);
    if (want.accountType !== (cp.accountType || 'individual') || (want.enterpriseHost || null) !== (cp.enterpriseHost || null)) {
      const saved = await saveCopilotPlan(null, seq);
      if (closed()) return;
      if (!saved || seq !== S.cpSeq) { S.cpBusy = false; paint(); return; }
    }
    await startCopilotFlow(seq);
  }

  // Start the device flow on the saved config and poll it on the injected timers (A12). cpBusy is set by the caller and
  // freed here once the login start answers.
  async function startCopilotFlow(seq) {
    paint();
    const start = await call('/api/providers/copilot/login', { method: 'POST', body: {} });
    if (closed()) return;
    S.cpBusy = false;
    if (seq !== S.cpSeq) { paint(); return; }   // overtaken: the code is dropped and never polled
    if (!start.ok) { S.error = start.data?.error || 'Sign-in did not start'; paint(); return; }
    const flow = { ...start.data, status: `Waiting for approval on ${start.data.host || copilotAnswerHost(S.answers.access)}…` };
    S.cpFlow = flow; paint();
    const poll = async () => {
      if (closed() || S.cpFlow !== flow) return;
      const r = await call(`/api/providers/copilot/login/${encodeURIComponent(flow.deviceCode)}`, { method: 'POST', body: {} });
      if (closed() || S.cpFlow !== flow) return;
      if (r.data?.ok) {
        const live = S.answers.access;
        live.copilotConnected = true; live.copilotLogin = r.data.login || ''; S.cpFlow = null;
        const list = await call('/api/providers/copilot/models');
        if (closed() || seq !== S.cpSeq) return;   // a move or a plan change meanwhile: this is not that account's list
        S.copilotModels = list.ok && Array.isArray(list.data?.models) ? list.data.models : []; S.copilotModelsAsked = true;
        paint(); return;
      }
      if (r.status === 0) { S.cpT = timers.setTimeout(poll, Math.max(3, flow.interval || 5) * 1000); return; }   // unreachable for a moment (ux-2-5)
      if (r.data?.error || !r.ok) { S.cpFlow = { ...flow, error: r.data?.error || `HTTP ${r.status}` }; paint(); return; }
      S.cpT = timers.setTimeout(poll, Math.max(3, Number(r.data?.interval) || flow.interval || 5) * 1000);
    };
    S.cpT = timers.setTimeout(poll, Math.max(3, Number(flow.interval) || 5) * 1000);
  }

  // Use another account: sign out, then the device sign-in, as on a first connection. One at a time (cpBusy); a plan
  // pick meanwhile leaves the account signed out, as the server is, and starts no sign-in. It signs out only the account
  // and host the row names: another tab may have signed in another one since the row was drawn.
  async function signOut() {
    if (S.cpBusy) return;
    const a = S.answers.access;
    if (!copilotAnswerHost(a)) { refuseHost(); return; }   // sign out only when a sign-in can follow
    const named = { host: copilotBlockHost(S.saved.providers?.copilot), login: a.copilotLogin };
    cancelFlow(); const seq = S.cpSeq; S.cpBusy = true; paint();
    const now = await call('/api/providers');
    if (closed()) return;
    if (seq !== S.cpSeq || !S.cpSwitch) { S.cpBusy = false; paint(); return; }   // cancelled, or another pick, meanwhile
    if (!now.ok) { S.cpBusy = false; S.error = now.data?.error || CHECK_FAILED; paint(); return; }
    const cp = now.data?.copilot;
    if (cp?.connected && ((cp.login || '') !== named.login || copilotBlockHost(cp) !== named.host)) { S.cpBusy = false; showSignIn(now.data); return; }
    S.cpWriting = true;
    const r = await call('/api/providers/copilot/logout', { method: 'POST', body: { agreedSignOut: named } });
    S.cpWriting = false;
    if (closed()) return;
    if (r.data?.code === SIGN_IN_CHANGED && await rereadSignIn(r.data.error, seq)) return;
    if (closed()) return;
    S.cpBusy = false;
    if (!r.ok) { if (seq === S.cpSeq) S.error = r.data?.error || "Couldn't sign out of GitHub Copilot"; paint(); return; }
    S.cpSwitch = false; a.copilotConnected = false; a.copilotLogin = '';
    if (S.saved.providers?.copilot) S.saved.providers.copilot.connected = false;   // a Skip now keeps "signed out", the truth
    paint();
    if (seq === S.cpSeq) await signIn();
  }

  // Cancel on the move ask: the plan and host come back to what is saved. Nothing is sent (the button waits while a save is out).
  function cancelMove() {
    if (S.cpBusy) return;
    cancelFlow();
    Object.assign(S.answers.access, savedCopilotAnswers(S.saved.providers)); S.cpSwitch = false;
    S.error = ''; S.errField = null;
    paint();
  }
  // Switch and sign in: one save (the server signs the account out in that same write), then the device flow on the new
  // host. The save names the account and host the question named, so the server signs out no other.
  async function move() {
    if (S.saved.providers?.broker?.enabled || S.cpBusy) return;
    const a = S.answers.access;
    if (!copilotAnswerHost(a)) { refuseHost(); return; }
    const named = { host: copilotBlockHost(S.saved.providers?.copilot), login: a.copilotLogin };
    const seq = ++S.cpSeq; S.cpBusy = true; S.error = ''; S.errField = null; paint();
    const saved = await saveCopilotPlan(named, seq);
    if (closed()) return;
    if (!saved) { S.cpBusy = false; paint(); return; }
    syncCopilotSignIn();   // what the save answered, written to the answers on screen
    S.copilotModels = []; S.copilotModelsAsked = false; S.cpSwitch = false;   // the old account's list
    // A sign-in the server kept (a token from the shell env) is the truth: connected, nothing to sign in to.
    if (seq !== S.cpSeq || S.answers.access.copilotConnected) { S.cpBusy = false; paint(); return; }
    await startCopilotFlow(seq);
  }

  return {
    signIn, cancel: cancelFlow, signOut, move, cancelMove,
    recheck: () => refreshProviders({ manual: true }),
    loadModels,
    // The key page is another tab: a sign-in made there is read again when this window regains focus.
    onFocus: () => refreshProviders(),
    // The guide closed: no poll runs on, and every answer still on the wire is stale.
    dispose() { S.cpSeq++; timers.clearTimeout(S.cpT); S.cpT = null; },
  };
}
