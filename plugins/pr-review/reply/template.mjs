// plugins/pr-review/reply/template.mjs — the reply template (reply.md): placeholders, validation,
// rendering, and the cleaning applied to model text before it is posted.
export const REPLY_PLACEHOLDERS = ['reply', 'disposition', 'title'];
export const DISPOSITION_LINES = {
  kept: 'This point still stands.',
  withdrawn: "I'm withdrawing this point. Thanks for explaining.",
  fixed: 'This is fixed in the current code. Thanks!',
};
const MAX_BYTES = 8 * 1024;
const MAX_CHARS = 8000;
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

export function validateReplyTemplate(text) {
  const s = String(text ?? '');
  if (Buffer.byteLength(s) > MAX_BYTES) return { ok: false, error: 'reply.md: larger than 8 KiB' };
  const names = [...s.matchAll(PLACEHOLDER)].map((m) => m[1]);
  const bad = names.find((n) => !REPLY_PLACEHOLDERS.includes(n));
  if (bad !== undefined) return { ok: false, error: `reply.md: unknown placeholder "{{${bad}}}"` };
  if (!names.includes('reply')) return { ok: false, error: 'reply.md: no {{reply}} placeholder' };
  return { ok: true };
}

export function renderReply(text, values) {
  const out = String(text).replace(PLACEHOLDER, (_, n) => String(values[n] ?? ''));
  return out.length > MAX_CHARS ? out.slice(0, MAX_CHARS) : out;
}

/** Model text is posted to a pull request. A zero-width space after the character that starts one keeps the text from
 *  being an at-mention, an HTML tag or comment, a link or image, a bare address, an issue reference or a character
 *  reference. No rule looks at the text around it, so a backtick or a second "@" in front changes nothing, and
 *  `path:line` references and inline code read as they were written. */
export function cleanText(text) {
  return String(text ?? '').replace(/@|<(?=[A-Za-z/!?])|\](?=[([:])|:(?=\/\/)|www(?=\.)|#(?=\d)|&(?=[#A-Za-z])/gi, '$&\u200b');
}
