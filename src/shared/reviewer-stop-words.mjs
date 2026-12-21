// src/shared/reviewer-stop-words.mjs — the one sentence for a run the reviewer stopped, shared by the run page, the Runs
// list, the run sequences, the chat's event and the chat's stop card. Pure. The reason is a model's text: callers set the result with
// textContent, title or as plain prompt text, never as markup.

export const REVIEWER_STOP_WORDS = 'Stopped by the reviewer';

/** The reviewer's reason without its own closing full stops and spaces; '' for a non-string. */
export function reviewReasonText(reason) {
  return typeof reason === 'string' ? reason.replace(/[.\s]+$/, '') : '';
}

/** Most characters of the reason a text place shows; the stored reason is longer (STOP_REASON_MAX) and tooltips show it all. */
export const REVIEW_REASON_SHOWN_MAX = 500;

/** The reason as plain text, cut to `max` characters with a closing "…" when longer (`max: Infinity` keeps it whole). */
export function reviewReasonShown(reason, { max = REVIEW_REASON_SHOWN_MAX } = {}) {
  const text = reviewReasonText(reason);
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text;
}

/** The text with one closing full stop; '' stays '' and a text that ends in "…" is left as it is (never "….") */
export function endSentence(text) {
  if (!text || text.endsWith('…')) return text;
  return `${text}.`;
}

/** The reason, cut as reviewReasonShown, closed as endSentence. */
export function reviewReasonSentence(reason, { max } = {}) {
  return endSentence(reviewReasonShown(reason, { max }));
}

/** "Stopped by the reviewer: {reason}." The reason is cut to `max` (default 500) characters with "…" when it is longer. */
export function reviewerStopSentence(reason, { max = REVIEW_REASON_SHOWN_MAX } = {}) {
  return `${REVIEWER_STOP_WORDS}: ${reviewReasonSentence(reason, { max })}`;
}

/** The reason as one line (every whitespace run one space), then as reviewReasonText; '' for a non-string. */
export function reviewReasonLine(reason) {
  return typeof reason === 'string' ? reviewReasonText(reason.replace(/\s+/g, ' ').trim()) : '';
}
