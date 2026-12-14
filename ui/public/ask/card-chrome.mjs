// ui/public/ask/card-chrome.mjs — the one chrome of a question card (shaper-cards spec §2.2): head = title + kind chip
// (.ask-mcard-*), one error line, buttons that bind their own click and stop propagation (so no host delegate is needed
// and none double-posts), and the one `send` with its busy guard. Moved out of ui/public/shape/step-card.mjs (plan 08,
// slice 08-2); the old file wraps it.
import { askKindOf } from './registry.mjs';

export const SEND_FAILED = 'Could not send your answer. Try again.';

/** The card's head: the title, then the kind chip when there is one. */
export function cardHead(doc, title, chip) {
  const head = doc.createElement('div');
  head.className = 'ask-mcard-head step-head';
  const t = doc.createElement('b'); t.className = 'ask-mcard-title'; t.textContent = title;
  const c = doc.createElement('span'); c.className = 'ask-mcard-kind'; c.textContent = chip;
  head.append(t, ...(chip ? [c] : []));
  return head;
}

/** The one `send` every card uses: one post at a time; a failure says why, keeps the input and the focus. */
export function answerSender(deps, err, { after = () => {} } = {}) {
  let busy = false;
  const doc = deps.doc;
  const show = (msg) => { err.classList.remove('ok'); err.textContent = msg; err.hidden = false; };
  return (payload) => {
    if (busy) return Promise.resolve(false);
    busy = true; err.hidden = true;
    // Chromium blurs a focused button when setPanelBusy disables it: remember it BEFORE the submit (focus-after-disable).
    const pressed = doc && doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null;
    const refocus = () => { if (pressed && pressed.isConnected && (!doc.activeElement || doc.activeElement === doc.body)) pressed.focus(); };
    // new Promise(...) so a submit that throws synchronously cannot leave `busy` stuck on
    return new Promise((resolve) => resolve(deps.submit(payload)))
      .then((out) => {
        // a 422 has already painted its field errors through setErrors (err is showing): keep them
        if (out !== true && err.hidden) show(typeof out === 'string' && out ? `Not sent: ${out}` : SEND_FAILED);
        if (out !== true) refocus();
        return out === true;
      }, () => { if (err.hidden) show(SEND_FAILED); refocus(); return false; })
      .finally(() => { busy = false; after(); });
  };
}

export const errLine = (doc) => {
  const err = doc.createElement('div'); err.className = 'plan-err'; err.hidden = true; err.setAttribute('role', 'alert');
  return err;
};
export const ownButton = (doc, cls, text, onClick) => {
  const b = doc.createElement('button'); b.type = 'button'; b.className = `btn ${cls}`; b.textContent = text;
  b.addEventListener('click', (e) => { e.stopPropagation(); if (!b.disabled) onClick(); });
  return b;
};

/** Run 4 (D4): the control a waiting question takes the focus on — the card's own primary (Approve 2 runs, Approve and
 *  build) when it has an enabled one in a foot that shows, else its open Ask for changes field, else its first control
 *  that is not a menu trigger (a run row's ⋯). */
export function questionFocusTarget(root) {
  if (!root) return null;
  return root.querySelector('.qpanel:not(.hidden) .plan-actions:not([hidden]) .btn-primary:not([disabled])')
    || root.querySelector('.qpanel:not(.hidden) .plan-typed:not([hidden]) textarea')
    || root.querySelector('.qpanel:not(.hidden) :is(button, input, textarea, [tabindex]):not([disabled]):not([aria-haspopup])');
}

/** The waiting card has hidden its foot for its open Ask for changes field (the Requirements card): the field's Send
 *  changes is the only primary, so the host's bar must not draw Answer as one. A refused Split (small runs B4) has no
 *  primary at all and marks its foot `data-no-primary`: the bar draws none either. */
export const answerFieldOpen = (root) => !!root && !!root.querySelector('.qpanel:not(.hidden) .plan-actions[hidden], .qpanel:not(.hidden) .plan-actions[data-no-primary]');

/** A run waiting on any question of its own: the host's bar draws Answer for it (plan 08, slice 08-6: the plain twin of
 *  the old step-card test, with no Shaper arm). */
export const plainAsk = (r) => !!r && !!r.pendingQuestion;

/** The run's waiting question has drawn its form in `root` (a shown host with a shown question panel). */
export const plainFormDrawn = (root, r) => plainAsk(r) && !!root && !root.hidden && !!root.querySelector('.qpanel:not(.hidden)');

/** The asks whose card carries its own head (title + chip), so the host's heading stays empty: the requirements
 *  agreement (a plan ask), the gate and the recovery. */
export const ownHead = (pq) => ['plan', 'gate', 'recovery'].includes(askKindOf(pq));
