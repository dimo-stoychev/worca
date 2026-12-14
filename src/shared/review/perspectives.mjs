// src/shared/review/perspectives.mjs
// The ONE list of Shape it first perspectives and the plan sections they own (spec D4). Browser-safe: no imports.

/** Sections in their §3.1 order. `always` sections appear whatever perspectives are picked. */
export const SECTIONS = Object.freeze([
  Object.freeze({ key: 'problem', title: 'Problem and goal', always: true }),
  Object.freeze({ key: 'decisions', title: 'Decisions' }),
  Object.freeze({ key: 'screens', title: 'Screens and states' }),
  Object.freeze({ key: 'layout', title: 'Code layout' }),
  Object.freeze({ key: 'fit', title: 'Fit' }),                           // Project fit: reused vs new, each with a reason
  Object.freeze({ key: 'threats', title: 'Threats' }),
  Object.freeze({ key: 'infra', title: 'Infrastructure and CI/CD' }),
  Object.freeze({ key: 'testing', title: 'Testing', always: true }),      // QA writes it in full; else a short default
  Object.freeze({ key: 'rollout', title: 'Rollout and rollback' }),
  Object.freeze({ key: 'outOfScope', title: 'Out of scope', always: true }),
  Object.freeze({ key: 'openQuestions', title: 'Open questions', always: true }),
]);

/** The Project fit perspective (slice 3): its reviewer is the only agent that reads the house brief. */
export const FIT_KEY = 'fit';
/** R-fit-1..5, in this order: the Planner writes exactly these items, the fit reviewer judges them. */
export const FIT_RULES = Object.freeze([
  'No second component where one exists: every part the plan adds reuses the component the house brief lists for it.',
  'No new engine state unless an open spec names it.',
  'Wording matches the existing surfaces (labels, statuses, button text).',
  'No known bug from the house brief is repeated.',
  'No conflict with an open spec in plans/.',
]);

const perspective = (p) => Object.freeze({ ...p, sections: Object.freeze([...p.sections]), effect: Object.freeze({ stages: [], signals: [], ...p.effect }) });

/** `effect.stages` = workflow stages the perspective adds; `effect.signals` = classifier signals it adds (D5). */
export const PERSPECTIVES = Object.freeze([
  perspective({ key: 'product', label: 'Product', icon: 'P', locked: true, help: 'Problem, goal, users, success criteria, out of scope.', sections: ['problem', 'outOfScope'], effect: {} }),
  perspective({ key: 'architect', label: 'Architect', icon: 'A', help: 'Decisions table, code layout with real paths, data and API changes.', checklist: 'arch', checklistHint: 'decisions kept', sections: ['decisions', 'layout'], effect: {} }),
  perspective({ key: 'qa', label: 'QA', icon: 'Q', help: 'Acceptance criteria as testable checks, a test plan with file names.', checklist: 'qa', checklistHint: 'behaviours, each one testable', sections: ['testing'], effect: {} }),
  perspective({ key: 'ux', label: 'UX', icon: 'U', help: 'Screens, states (empty, loading, error), levels, accessibility.', checklist: 'ux', checklistHint: 'states shown', sections: ['screens'], effect: { stages: ['manualTestsChecklist', 'manualWebUiTesting'] } }),
  perspective({ key: 'security', label: 'Security', icon: 'S', help: 'Trust boundaries, inputs, secrets, permissions, abuse cases.', checklist: 'sec', checklistHint: 'threats handled', sections: ['threats'], effect: { signals: ['risky'] } }),
  perspective({ key: 'devops', label: 'DevOps and infrastructure', icon: 'D', help: 'Environments, CI/CD changes, infrastructure as code, monitoring and alerts. Adds no stage.', checklist: 'ops', checklistHint: 'CI and infra changes', sections: ['infra'], effect: {} }),
  perspective({ key: 'release', label: 'Release', icon: 'R', help: 'Migration, feature flag, rollout, rollback.', checklist: 'rel', checklistHint: 'flag wired, rollback works', sections: ['rollout'], effect: {} }),
  perspective({ key: FIT_KEY, label: 'Project fit', icon: 'F', help: 'What the plan reuses and what it adds, each with a reason, checked against the house brief.', checklist: 'fit', checklistHint: 'fits the house brief', sections: ['fit'], rules: FIT_RULES, effect: {} }),
  // A reviewer only: no section, no checklist, so the shape check asks nothing of the plan for it. `roleRule` replaces
  // the "no checklist" sentence of its role brief (role-review.mjs roleBriefBlock).
  perspective({ key: 'devil', label: "Devil's advocate", icon: 'V', help: "Argues the strongest case that the plan's core approach is wrong, and names the simpler alternative. Adds no plan section.", roleRule: "Your role has no checklist: challenge the plan's main decision and its riskiest assumption.", sections: [], effect: {} }),
]);

const PERSPECTIVE_KEYS = Object.freeze(PERSPECTIVES.map((p) => p.key));

/** Small runs D6: the Challenger is the existing devil's-advocate perspective, under its own label. */
export const CHALLENGER_KEY = 'devil';
export const CHALLENGER_LABEL = 'Challenger';

/** Compliance (small runs B3): a perspective a stored run may name, so it is not in PERSPECTIVES (its flag left with the
 *  old Shaper, 08-12a). It reviews plans as a role with a rule (no plan section, no checklist) and writes `R-comp` requirements. */
export const COMPLIANCE_KEY = 'compliance';
export const COMPLIANCE_PERSPECTIVE = perspective({ key: COMPLIANCE_KEY, label: 'Compliance', icon: 'C', help: 'Rules that apply (personal data, retention, audit) and the proof that must be kept.', roleRule: 'Your role has no checklist: judge whether the plan keeps the rules that apply (personal data, retention, audit) and the proof they need.', sections: [], effect: {} });
const WITH_COMPLIANCE = Object.freeze(PERSPECTIVES.flatMap((p) => (p.key === 'devops' ? [p, COMPLIANCE_PERSPECTIVE] : [p])));
const KEYS_WITH_COMPLIANCE = Object.freeze(WITH_COMPLIANCE.map((p) => p.key));

/** The perspectives a picker offers: PERSPECTIVES, plus Compliance after DevOps under small runs. */
export const perspectivesFor = ({ smallRuns = false } = {}) => (smallRuns === true ? WITH_COMPLIANCE : PERSPECTIVES);

const BY_KEY = new Map(WITH_COMPLIANCE.map((p) => [p.key, p]));
/** Every perspective by key, Compliance included, so a stored run keeps its labels with the flag off. */
export const perspectiveByKey = (key) => BY_KEY.get(key) || null;
/** A role key's label: the Challenger's, a perspective's, else the key itself. */
export const roleLabelOf = (key) => (key === CHALLENGER_KEY ? CHALLENGER_LABEL : perspectiveByKey(key)?.label || key);

const SECTION_BY_TITLE = new Map(SECTIONS.map((s) => [s.title.toLowerCase(), s.key]));
const H2_LINE_RE = /^##[ \t]+(?:\d+\.[ \t]*)?(.+?)[ \t]*$/;

/** The Markdown with every line inside a ``` / ~~~ fence blanked (line count kept), so headings, tables
 *  and paths quoted in code never count as the plan's own. */
export function blankFences(md) {
  let fence = null;
  return String(md || '').split('\n').map((line) => {
    const m = /^[ \t]*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      return '';
    }
    if (m) { fence = m[1]; return ''; }
    return line;
  }).join('\n');
}

/** The body split at its `## [n.] Title` headings. `key` is the SECTIONS key (null for an unknown title and for
 *  the preamble before the first heading); `text` excludes the heading line; `start` is its 0-based line. */
export function splitSections(body) {
  const out = [];
  let cur = { key: null, title: '', start: 0, lines: [] };
  blankFences(body).split('\n').forEach((line, i) => {
    const m = H2_LINE_RE.exec(line);
    if (!m) { cur.lines.push(line); return; }
    out.push(cur);
    cur = { key: SECTION_BY_TITLE.get(m[1].toLowerCase()) || null, title: m[1], start: i, lines: [] };
  });
  out.push(cur);
  return out.map((s) => ({ key: s.key, title: s.title, start: s.start, text: s.lines.join('\n') }));
}

/** Picked when a shaped run names none (spec D4 fallback: Architect and QA; Product is always on). */
export const DEFAULT_PERSPECTIVES = Object.freeze(['product', 'architect', 'qa']);

/**
 * Validate a request's perspective keys (POST /api/run `shape.perspectives`).
 * @returns {{ok:true, perspectives:string[]}|{ok:false, error:string}} keys in PERSPECTIVES order, Product first,
 *   duplicates collapsed. `smallRuns` admits Compliance (after DevOps); without it Compliance is refused as unknown.
 * @param {unknown} raw @param {{smallRuns?:boolean}} [opts]
 */
export function normalizePerspectives(raw, { smallRuns = false } = {}) {
  if (!Array.isArray(raw)) return { ok: false, error: 'shape.perspectives must be an array of perspective keys' };
  const keys = smallRuns === true ? KEYS_WITH_COMPLIANCE : PERSPECTIVE_KEYS;
  const unknown = raw.filter((k) => typeof k !== 'string' || !keys.includes(k));
  if (unknown.length) {
    return { ok: false, error: `unknown perspective(s): ${unknown.map(String).join(', ')}; known: ${keys.join(', ')}` };
  }
  const picked = new Set(['product', ...raw]);
  return { ok: true, perspectives: keys.filter((k) => picked.has(k)) };
}
