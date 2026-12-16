// src/shared/review/coverage.mjs — keyed acceptance criteria (`R-po-1`, `R-sec-2`, …) as data: the list a requirements
// file holds. Deterministic: a line either names an id or it does not; no model is ever asked. The old Shaper's
// criteria check and plan coverage left in plan 08 (08-12a). Pure and browser-safe.

const CRITERION_ID_RE = /^R-[a-z]{1,8}-[1-9]\d*$/;
/** Criteria one perspective may hold: its plan checklist takes them plus the planner's own, under the cap of 8. */
export const CRITERIA_MAX_PER_PREFIX = 6;

const ITEM_RE = /^\s*-\s+(?:\*\*(R-[a-z]{1,8}-\d+)\*\*|\[[ xX]\]\s+(R-[a-z]{1,8}-\d+))\s*(.*)$/;
const FENCE_RE = /^\s*(```|~~~)/;
const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** The non-fenced lines of a markdown text, each with the heading stack it sits under. */
function* walk(markdown) {
  let fenced = false;
  for (const line of String(markdown ?? '').split('\n')) {
    if (FENCE_RE.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    yield line;
  }
}

/** `- **R-x-n** text` and `- [ ] R-x-n text` lines, in source order; the first of two duplicate ids wins. */
export function criteriaList(markdown) {
  const out = [];
  const seen = new Set();
  for (const line of walk(markdown)) {
    const m = ITEM_RE.exec(line);
    const id = m && (m[1] || m[2]);
    if (!id || !CRITERION_ID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, text: oneLine(m[3]) });
  }
  return out;
}

export const criterionIds = (markdown) => criteriaList(markdown).map((c) => c.id);
