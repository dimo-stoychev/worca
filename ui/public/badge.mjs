// ui/public/badge.mjs — the one chip builder (docs/design-system.md › Chips and badges). BADGE_OPTIONS equals the registry's
// tones (test/ui-builders.test.mjs requires it); `hook` takes layout classes only. Pure DOM: `doc` first, textContent only.

const TONES = Object.freeze(['green', 'done', 'peach', 'running', 'red', 'error', 'stopped', 'waiting', 'amber', 'paused', 'violet', 'grey', 'slate', 'blue']);

/** What each option accepts: the registry's badge tones. */
export const BADGE_OPTIONS = Object.freeze({ tone: TONES });

/** The classes the badge owns; a `hook` may not name one. */
export const BADGE_CLASSES = Object.freeze(new Set(['badge', 'flag-chip', 'issue-sev', 'kind-chip', 'chip', 'beta-badge', 'is-strong', ...TONES]));

/**
 * @param {Document} doc
 * @param {object} o
 * @param {string|number} o.label
 * @param {string} [o.tone]     one of BADGE_OPTIONS.tone; none is the plain chip
 * @param {boolean} [o.strong]  the -ink-strong text shade, for small text
 * @param {string} [o.title]
 * @param {string|string[]} [o.hook]  layout classes; a library class throws
 * @returns {HTMLSpanElement}
 */
export function makeBadge(doc, { label, tone, strong = false, title, hook } = {}) {
  if (label == null) throw new RangeError('badge: needs a label');
  if (tone != null && !TONES.includes(tone)) throw new RangeError(`badge: unknown tone "${tone}" (${TONES.join(', ')})`);
  const extra = (Array.isArray(hook) ? hook : String(hook ?? '').split(/\s+/)).filter(Boolean);
  for (const c of extra) if (BADGE_CLASSES.has(c)) throw new RangeError(`badge: hook "${c}" is a library class; use an option instead`);
  const b = doc.createElement('span');
  b.className = ['badge', tone, strong && 'is-strong', ...extra].filter(Boolean).join(' ');
  b.textContent = String(label);
  if (title) b.title = title;
  return b;
}
