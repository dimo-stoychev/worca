// ui/public/requirements-attach/agreement-card.mjs — the card a run shows when it asks for agreement on attached features
// (`plan.attached.features`): one row per feature, the agreed ones marked, and ONE Agree that answers for the rest. Only
// existing row and button classes are used. Moved out of ui/public/shape/attached-body.mjs and plan-body.mjs (plan 08,
// slice 08-2); the old files re-export or call it.
import { cardHead, answerSender, errLine } from '../ask/card-chrome.mjs';

/** The card's title and kind chip, as the step card names an attached ask. */
export const AGREEMENT_TITLE = 'Your turn: agree the requirements';
export const AGREEMENT_CHIP = 'Requirements';

const countText = (n) => `${n} requirement${n === 1 ? '' : 's'}`;

/** The features of an attached ask, ignoring anything that is not a feature row. */
const featuresOf = (plan) => {
  const list = plan && plan.attached && Array.isArray(plan.attached.features) ? plan.attached.features : [];
  return list.filter((f) => f && Number.isInteger(f.seq));
};

/** The seqs one Agree answers for: every feature not yet agreed, or all of them when none is pending. */
export function agreedSeqsFor(features) {
  const pending = features.filter((f) => !f.agreed).map((f) => f.seq);
  return pending.length ? pending : features.map((f) => f.seq);
}

/** The body element; `onAnswer({ decision: 'approve', agreedSeqs })` runs on Agree. */
export function renderAgreementBody(doc, plan, { onAnswer } = {}) {
  const features = featuresOf(plan);
  const h = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const body = h('div', 'plan-body plan-card shape-reqs shape-attached');
  const pending = features.filter((f) => !f.agreed).length;
  body.appendChild(h('div', 'plan-sub', pending === 1 ? '1 feature needs your agreement' : `${pending} features need your agreement`));

  const list = h('div', 'shape-attached-list');
  for (const f of features) {
    const row = h('div', 'attached-feature');
    row.dataset.seq = String(f.seq);
    row.append(h('span', 'attached-feature-title', String(f.title || f.id || `Feature ${f.seq}`)),
      h('span', 'attached-feature-count', ` · ${countText(Number(f.criteriaCount) || 0)}`));
    if (f.agreed) row.appendChild(h('span', 'attached-feature-agreed', ' · Agreed'));
    list.appendChild(row);
  }
  body.appendChild(list);

  const foot = h('div', 'qpanel-foot plan-actions');
  const agree = h('button', 'btn btn-sm btn-primary plan-approve attached-agree', 'Agree and plan');
  agree.type = 'button';
  agree.addEventListener('click', (e) => {
    e.stopPropagation();
    if (typeof onAnswer === 'function') onAnswer({ decision: 'approve', agreedSeqs: agreedSeqsFor(features) });
  });
  foot.appendChild(agree);
  body.appendChild(foot);
  return body;
}

/** The attached-features ask: the head, the card, and one send (the busy guard and error line every question card has).
 *  deps: { doc, title, chip, submit }. */
export function renderAgreementAsk(panel, pq, deps) {
  const { doc } = deps;
  const err = errLine(doc);
  const send = answerSender({ ...deps, submit: (payload) => {
    panel.dispatchEvent(new doc.defaultView.CustomEvent('plan-answer', { bubbles: true, detail: { ...payload } }));
    return deps.submit(payload);
  } }, err);
  const body = renderAgreementBody(doc, pq.plan, { onAnswer: send });
  body.insertBefore(err, body.querySelector('.plan-actions'));
  panel.append(cardHead(doc, deps.title, deps.chip), body);
  panel.dispatchEvent(new doc.defaultView.CustomEvent('step-primary', { bubbles: true }));
  panel.__plan = { setErrors: (errors) => {
    const list = Array.isArray(errors) ? errors : [];
    err.classList.remove('ok');
    err.textContent = list.map((e) => e.message || e.code || 'invalid').join(' · ');
    err.hidden = !list.length;
  } };
}
