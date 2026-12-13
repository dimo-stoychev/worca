// src/shared/review/checklist.mjs — the review checklist of a plan, in one file:
// - Perspective checklists inside a plan (spec D5/D7): `### Checklist` blocks of `- [ ] R-<prefix>-<n> statement` items.
//   Read by the shape check, the reviewer header and the PR writer.
// - Perspective checklists in review (spec D7): the reviewer's `checklist` field, the major issues an incomplete
//   checklist raises, the tally, and the Markdown the review file and the PR carry. The orchestrator, protocol.mjs,
//   results.mjs, the server and the UI all import it (slice 3, C1).
// Pure and browser-safe.
import { PERSPECTIVES, splitSections } from './perspectives.mjs';

export const CHECKLIST_ID_RE = /^R-([a-z]+)-([1-9]\d*)$/;
const ITEM_RE = /^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+(\S+)(?:[ \t]+(.*?))?[ \t]*$/;
const CHECKLIST_HEAD_RE = /^###[ \t]+checklist[ \t]*$/i;
const ANY_HEAD_RE = /^#{1,3}[ \t]/;
const PERSPECTIVE_BY_PREFIX = new Map(PERSPECTIVES.filter((p) => p.checklist).map((p) => [p.checklist, p.key]));

/**
 * Every item under a `### Checklist` heading (fenced code ignored).
 * @returns {{items:Array<{id:string, perspective:string, text:string, section:string|null}>,
 *            malformed:Array<{text:string, section:string|null, why:string}>}}
 */
export function scanChecklists(body) {
  const items = [];
  const malformed = [];
  const seen = new Set();
  for (const s of splitSections(body)) {
    let inList = false;
    for (const line of s.text.split('\n')) {
      if (CHECKLIST_HEAD_RE.test(line)) { inList = true; continue; }
      if (ANY_HEAD_RE.test(line)) { inList = false; continue; }
      if (!inList || !line.trim()) continue;
      const m = ITEM_RE.exec(line);
      if (!m) { malformed.push({ text: line.trim(), section: s.key, why: 'not a "- [ ] R-<perspective>-<n> statement" item' }); continue; }
      const id = /^R-/.test(m[1]) ? m[1] : null;
      const idm = id ? CHECKLIST_ID_RE.exec(id) : null;
      const perspective = idm ? PERSPECTIVE_BY_PREFIX.get(idm[1]) : null;
      if (!idm || !perspective) { malformed.push({ text: line.trim(), section: s.key, why: `bad id ${m[1]}` }); continue; }
      if (!m[2]) { malformed.push({ text: line.trim(), section: s.key, why: `${id} has no statement` }); continue; }
      if (seen.has(id)) { malformed.push({ text: line.trim(), section: s.key, why: `duplicate id ${id}` }); continue; }
      seen.add(id);
      items.push({ id, perspective, text: m[2], section: s.key });
    }
  }
  return { items, malformed };
}

/** `[{ id, perspective, text }]`. */
export function extractChecklist(markdown) {
  return scanChecklists(markdown).items.map(({ id, perspective, text }) => ({ id, perspective, text }));
}

export const CHECKLIST_STATUSES = Object.freeze(['met', 'unmet', 'na']);
/** A plan item the review did not report: a stored checklist row, never taken from a reviewer. */
export const CHECKLIST_MISSING = 'missing';
export const CHECKLIST_EVIDENCE_MAX = 500;
export const CHECKLIST_PR_MARKER = '<!-- worca:perspective-checklist -->';

const NA_ALIASES = new Set(['na', 'n/a', 'n.a.', 'not applicable', 'not-applicable']);
const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function normalizeStatus(v) {
  const s = oneLine(v).toLowerCase();
  if (s === 'met' || s === 'unmet') return s;
  if (NA_ALIASES.has(s)) return 'na';
  return 'unmet';   // an unknown status never passes silently (C2)
}

/** The reviewer's raw `checklist` → [{id, status, evidence}], or null when it is not an array (omitted). */
export function normalizeReviewChecklist(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    const id = oneLine(it.id);
    if (!CHECKLIST_ID_RE.test(id)) continue;
    out.push({ id, status: normalizeStatus(it.status), evidence: oneLine(it.evidence).slice(0, CHECKLIST_EVIDENCE_MAX) });
  }
  return out;
}

/** {met, unmet, na, missing, total} of a merged checklist. */
export function checklistTally(list) {
  const t = { met: 0, unmet: 0, na: 0, missing: 0, total: 0 };
  for (const c of Array.isArray(list) ? list : []) {
    t[CHECKLIST_STATUSES.includes(c?.status) ? c.status : CHECKLIST_MISSING] += 1;
    t.total += 1;
  }
  return t;
}

/** "Checklist: 3 met · 1 unmet · 1 n/a" (+ " · 2 not reported"). */
export function checklistTallyText(t, { prefix = 'Checklist: ' } = {}) {
  const n = (k) => Number(t?.[k]) || 0;
  return `${prefix}${n('met')} met · ${n('unmet')} unmet · ${n('na')} n/a` +
    (n('missing') ? ` · ${n('missing')} not reported` : '');
}

/** The newest review row (readPipelineExtras shape) that carries a checklist: {kind, cycle, checklist}, or null. */
export function latestChecklist(reviews) {
  let best = null;
  for (const r of Array.isArray(reviews) ? reviews : []) {
    if (!r || !Array.isArray(r.checklist) || !r.checklist.length) continue;
    if (!best || (Number(r.cycle) || 0) > (Number(best.cycle) || 0)) best = r;
  }
  return best ? { kind: best.kind, cycle: best.cycle, checklist: best.checklist } : null;
}

/** The PR description's closing section (C6), or '' for an empty list. */
export function checklistMarkdown(list) {
  const rows = (Array.isArray(list) ? list : []).map((c) => {
    const id = oneLine(c?.id);
    const text = oneLine(c?.text);
    const ev = oneLine(c?.evidence);
    if (c?.status === 'met') return `- [x] **${id}** ${text}${ev ? ` — ${ev}` : ''}`;
    if (c?.status === 'na') return `- [ ] ~~**${id}** ${text}~~ — Not applicable${ev ? `: ${ev}` : ''}`;
    if (c?.status === 'unmet') return `- [ ] **${id}** ${text} — Not met${ev ? `: ${ev}` : ''}`;
    return `- [ ] **${id}** ${text} — Not reported by the review`;
  });
  return rows.length ? `${CHECKLIST_PR_MARKER}\n## Perspective checklist\n\n${rows.join('\n')}\n` : '';
}
