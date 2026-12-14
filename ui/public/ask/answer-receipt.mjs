// ui/public/ask/answer-receipt.mjs — the receipt a question card leaves once answered: the decision, named ("Another cycle
// started", "Retried", "Requirements agreed"), never "Answered". Plain words plus a per-tab note keyed by run id AND
// question id (engine ids such as `gate-review-1` repeat across runs and resumes), written by app.js postAnswer BEFORE
// its POST (question-resolved can land before the 200). Moved out of ui/public/shape/step-receipt.mjs (plan 08, slice
// 08-2): that file names the Shaper's own steps through `words` and keeps using this one store.
import { askKindOf } from './registry.mjs';

/** The receipt of an agreed attached-requirements ask. */
export const AGREEMENT_RECEIPT = 'Requirements agreed';

const NAMED = new Map();          // `${runId}|${questionId}` → { text, answers }
const NAMED_MAX = 200;

/** The plain decision words for an answer to `pq`: a gate, a recovery, the agreement on attached requirements; null for
 *  anything else. */
export function receiptText(pq, payload) {
  if (!pq) return null;
  const d = (payload || {}).decision;
  const kind = askKindOf(pq);
  if (kind === 'gate') return d === 'another' ? 'Another cycle started' : 'Accepted as is';
  if (kind === 'recovery') return d === 'retry' ? 'Retried' : d === 'abort' ? 'Aborted' : 'Paused';
  if (kind === 'plan' && pq.plan && pq.plan.attached) {
    return d === 'approve' ? AGREEMENT_RECEIPT : d === 'stop' ? 'Stopped at the requirements' : null;
  }
  return null;
}

const keyOf = (runId, id) => `${runId || ''}|${id}`;

/** Remember what this tab is sending for run `runId`'s `pq` (called before the POST). `words(pq, payload)` names the
 *  decision in a caller's own words; without it (or when it gives null) the plain words above. */
export function noteAnswer(runId, pq, payload, { words } = {}) {
  if (!pq || !pq.id) return;
  const text = words?.(pq, payload) ?? receiptText(pq, payload);
  if (!text) return;
  const key = keyOf(runId, pq.id);
  NAMED.delete(key);
  NAMED.set(key, { text, answers: Array.isArray(payload && payload.answers) ? payload.answers : [] });
  if (NAMED.size > NAMED_MAX) NAMED.delete(NAMED.keys().next().value);
}
export const forgetAnswer = (runId, id) => { NAMED.delete(keyOf(runId, id)); };
export const namedAnswer = (runId, id) => (id ? NAMED.get(keyOf(runId, id)) || null : null);
