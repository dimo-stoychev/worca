// plugins/pr-review/assemble/template.mjs — the review comment's summary, rendered from comment.md: placeholders
// only, no logic. The points themselves are not in it: the review builder posts each one once. Pure.
import { areaName, cleanText } from './merge.mjs';

export const TEMPLATE_PLACEHOLDERS = ['score', 'band', 'areas', 'counts', 'closing', 'dropped', 'liveCheck', 'base', 'head'];
const MAX_BYTES = 16 * 1024;
const MAX_CHARS = 20000;
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;
const ORDER = ['security', 'core', 'tests', 'design'];

export function validateTemplate(text) {
  const s = String(text ?? '');
  if (Buffer.byteLength(s) > MAX_BYTES) return { ok: false, errors: ['comment.md: larger than 16 KiB'] };
  const names = [...s.matchAll(PLACEHOLDER)].map((m) => m[1]);
  const errors = [...new Set(names.filter((n) => !TEMPLATE_PLACEHOLDERS.includes(n)))].map((n) => `comment.md: unknown placeholder "{{${n}}}"`);
  if (!errors.length && !names.includes('areas')) errors.push('comment.md: no {{areas}} placeholder');
  return errors.length ? { ok: false, errors } : { ok: true };
}

/** Every placeholder is replaced by its value (a null score reads "–"); values are cleaned like any posted text. */
export function renderComment(text, values) {
  const out = String(text).replace(PLACEHOLDER, (_, n) => (n === 'areas' ? String(values.areas ?? '') : cleanText(values[n] ?? (n === 'score' ? '–' : ''))));
  return out.length > MAX_CHARS ? out.slice(0, MAX_CHARS) : out;
}

/** "1 to pause on, 2 before we merge, 3 ideas" from severity counts; '' with none. */
export function countPhrase(c) {
  const ideas = c.minor + c.suggestion;
  return [
    c.critical ? `${c.critical} to pause on` : '',
    c.major ? `${c.major} before we merge` : '',
    ideas ? `${ideas} idea${ideas === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(', ');
}

/** One line per lens that applies (scoreReview's `lenses`): security, core, tests, design, then a project's own by name. */
export function renderAreas(lenses) {
  const own = Object.keys(lenses).filter((l) => !ORDER.includes(l)).sort();
  return [...ORDER.filter((l) => lenses[l]), ...own].filter((l) => lenses[l].applies).map((l) => {
    const c = lenses[l].counts;
    const mark = c.critical || c.major ? 'fix' : c.minor || c.suggestion ? '!' : 'ok';
    const phrase = countPhrase(c);
    return `- **[${mark}] ${areaName(l)}**${phrase ? ` · ${phrase}` : ''}`;
  }).join('\n');
}
