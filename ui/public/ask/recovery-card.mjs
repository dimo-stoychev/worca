// ui/public/ask/recovery-card.mjs — the recovery question card: the cause, the error, the network note while worca waits
// to retry by itself, and Retry beside one give-up button. Moved out of ui/public/shape/step-card.mjs (plan 08, slice
// 08-2); the old file re-exports renderRecoveryCard.
import { cardHead, answerSender, errLine, ownButton } from './card-chrome.mjs';

/** The recovery card's title; `who` is the step label (nodeLabel), '' when unknown. */
export function recoveryTitle(who = '') {
  return who ? `${who} failed` : 'A step failed';
}

/** Recovery's body: the cause, the error, and the network note while worca waits to retry by itself. */
function appendRecoveryBody(doc, panel, rec) {
  const intro = doc.createElement('div');
  intro.className = 'gate-intro';
  const hint = rec.cls === 'auth'
    ? 'Re-authenticate (e.g. run `claude setup-token` or `/login`), then Retry.'
    : 'Fix the problem (wait out a limit, restore connectivity, top up credit), then Retry.';
  intro.textContent = `This step could not reach the model. ${hint} Or pause the run and come back later. Only Stop ends it.`;
  panel.appendChild(intro);

  if (rec.message) {
    const msg = doc.createElement('div');
    msg.className = 'issue-detail';
    msg.textContent = rec.message;
    panel.appendChild(msg);
  }

  if (rec.network && typeof rec.network === 'object') {
    const note = doc.createElement('div');
    note.className = 'gate-intro recovery-network';
    const until = new Date(rec.network.until).toTimeString().slice(0, 5);
    note.textContent = `Waiting for network… ${rec.network.host} is unreachable. worca picks Retry by itself when it answers again (until ${until}). You can still Retry now or Pause.`;
    panel.appendChild(note);
  }
}

/** Recovery. deps: { doc, title, chip, submit }. One give-up button from the prompt's options (the engine maps any
 *  non-retry to the policy's give-up). */
export function renderRecoveryCard(panel, pq, deps) {
  const { doc } = deps;
  const rec = pq.recovery || {};
  panel.appendChild(cardHead(doc, deps.title, deps.chip));
  appendRecoveryBody(doc, panel, rec);
  // The give-up option comes from the failure policy's row (options ride the
  // prompt): 'pause' parks the run, 'abort' ends it. Older payloads carry none.
  const giveUp = (Array.isArray(rec.options) && rec.options.find((o) => o && o.id !== 'retry')) || { id: 'pause' };
  const abort = giveUp.id === 'abort';
  const err = errLine(doc);
  const send = answerSender(deps, err);
  const quit = ownButton(doc, abort ? 'recovery-abort' : 'recovery-pause', abort ? 'Abort' : 'Pause',
    () => send({ decision: abort ? 'abort' : 'pause' }));
  quit.title = abort ? 'End the run here with this error. The worktree is torn down.'
    : 'Park the run here with this error as the reason. Nothing is discarded. Resume retries the step later.';
  const foot = doc.createElement('div');
  foot.className = 'qpanel-foot gate-actions';
  foot.append(quit, ownButton(doc, 'btn-primary recovery-retry', 'Retry', () => send({ decision: 'retry' })));
  panel.append(err, foot);
}
