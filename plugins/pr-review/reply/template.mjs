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

/** Model text is posted to a pull request: at-mentions are backticked (no pings), "<!--" is escaped (no forged markers). */
export function cleanText(text) {
  return String(text ?? '')
    .replace(/<!--/g, '&lt;!--')
    .replace(/(^|[^`\w@])@([A-Za-z0-9_][\w./-]*)/g, '$1`@$2`');
}
