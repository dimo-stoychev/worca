// src/shared/plan-input.mjs — the `plan` input's shapes and words (plan 03 C1, README S13). Safe in the browser: the
// server's doors, the chat's proposal check, New run and the CLI read the same limits, titles and refusal texts.
//
//   Plan = { artifact: { run: RunId, path: string }, files?: string[] }   a file another run left
//        | { file: string }                                              a path inside the project's folder
//        | { text: string }                                              the plan itself
//
// PlanRef, the row's `plan_ref`: { from: 'run'|'file'|'text', run?, path?, name, bytes, sha256 }.
import { acceptsPlan } from './graph/takes-plan.mjs';

export const RUN_PLAN_MAX_CHARS = 524288;      // S13
export const RUN_PLAN_CARD_TEXT_MAX = 32000;   // S13, a text plan in a chat proposal
export const RUN_PLAN_FILES_MAX = 8;           // S13
export const RUN_PLAN_PATH_MAX = 512;
/** The agents' request when the run was given a plan and no request of its own (C5). */
export const PLAN_ONLY_REQUEST = 'Build the plan of record (your plan input) as written.';

const RUN_ID_RE = /^[0-9a-f]{8}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const TITLE_MAX = 80;
const FIRST_SENTENCE_MAX = 200;
const HEADING_RE = /^\s{0,3}#{1,6}(\s|$)/;

/** The run's copy of its plan, one of its attached files: `worca-plan-<first 8 of sha256>.md`. */
export function planCopyName(sha256) {
  return `worca-plan-${String(sha256).slice(0, 8)}.md`;
}

/**
 * A plan's title: the first line that is not blank, with leading '#' and spaces cut, at most 80 characters; else
 * `name` without its extension; else 'Plan'.
 */
export function planTitle(text, name) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const t = line.replace(/^[\s#]+/, '').trim();
    if (t) return t.slice(0, TITLE_MAX).trimEnd();
  }
  const bare = (typeof name === 'string' ? name : '').trim().replace(/\.[^.]*$/, '');
  return bare || 'Plan';
}

/**
 * The first sentence of the first paragraph that is not a heading, at most 200 characters ('' when there is none).
 * A paragraph's lines are joined with one space; a sentence ends at '.', '!' or '?' before a space or the end.
 */
export function planFirstSentence(text) {
  const para = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const blank = !line.trim();
    if (blank || HEADING_RE.test(line)) {
      if (para.length) break;
      continue;
    }
    para.push(line.trim());
  }
  const joined = para.join(' ').replace(/\s+/g, ' ');
  const m = /^.*?[.!?](?=\s|$)/.exec(joined);
  return (m ? m[0] : joined).slice(0, FIRST_SENTENCE_MAX).trimEnd();
}

/** The row's `plan_ref` (JSON text, or the parsed object) as a PlanRef; null for NULL, bad JSON or a bad shape. */
export function parsePlanRef(json) {
  let v = json;
  if (typeof json === 'string') {
    try { v = JSON.parse(json); } catch { return null; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { from, run, path, name, bytes, sha256 } = v;
  if (typeof name !== 'string' || !name) return null;
  if (!Number.isInteger(bytes) || bytes < 0) return null;
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) return null;
  const goodPath = typeof path === 'string' && !!path;
  if (from === 'run') {
    if (typeof run !== 'string' || !RUN_ID_RE.test(run) || !goodPath) return null;
    return { from, run, path, name, bytes, sha256 };
  }
  if (from === 'file') return goodPath ? { from, path, name, bytes, sha256 } : null;
  if (from === 'text') return { from, name, bytes, sha256 };
  return null;
}

/** The refusals, status 400, exact (C1). The ones with a value are functions. */
export const RUN_PLAN_ERRORS = Object.freeze({
  workflowPlans: (name) => `"${name}" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.`,
  notThere: (id, path) => `The plan is not there: run ${id} has no file "${path}".`,
  archived: (id) => `Run ${id} was archived and its files are gone.`,
  otherProject: 'A plan must come from a run of the same project.',
  notEnded: (id) => `Run ${id} is still working. Its plan can be built once it has ended.`,
  tooLong: (n) => `The plan is too long (${Number(n).toLocaleString('en-US')} characters; the limit is ${RUN_PLAN_MAX_CHARS.toLocaleString('en-US')}).`,
  tooBig: `The plan file is too large to read (the limit is ${RUN_PLAN_MAX_CHARS.toLocaleString('en-US')} characters).`,
  repeat: 'A plan is built once. It cannot repeat on a schedule.',
  tracker: 'A run takes a plan or a tracker task, not both.',
  shape: 'plan must be one of { artifact: { run, path } }, { file } or { text }.',
  artifactShape: 'plan.artifact needs run, an 8-character run id, and path, the file\'s path in that run.',
  filesShape: 'plan.files goes with plan.artifact only: at most 8 file names.',
  filePath: 'A plan file must be a path inside the project, such as plans/billing-page.md.',
  empty: 'The plan is empty.',
  fileNotThere: (path) => `The plan is not there: the project has no file "${path}".`,
  notMember: (key) => `${key} is not a project of this workspace.`,
  noFile: (id, name) => `Run ${id} has no attached file "${name}".`,
  noProject: 'A run with no project takes a plan as text only.',
  withSource: 'A plan goes with prompt or promptMarkdown, not with source.',
  copyGone: 'This scheduled run lost the copy of its plan. Schedule it again.',
  cardText: 'A plan as text is at most 32,000 characters in a proposal. Name a file instead.',
});

/** null when the workflow takes a plan (Auto, or its Task step seeds the plan store), else the sentence naming it. */
export function workflowPlanRefusal(template) {
  if (acceptsPlan(template)) return null;
  return RUN_PLAN_ERRORS.workflowPlans(template && typeof template.name === 'string' ? template.name : '');
}

/**
 * A stored card's `plan` (C9: `{ from: 'run'|'file'|'text', name, run?, runTitle?, path?, files, first?, text? }`) as
 * the request's Plan, the one form every start of the card sends (runBodyFromCard). A run's plan carries `files` only
 * when the card lists some.
 */
export function planInputOfCard(cardPlan) {
  const p = cardPlan && typeof cardPlan === 'object' ? cardPlan : {};
  if (p.from === 'run') {
    const files = Array.isArray(p.files) ? p.files : [];
    return { artifact: { run: p.run, path: p.path }, ...(files.length ? { files: [...files] } : {}) };
  }
  if (p.from === 'file') return { file: p.path };
  return { text: p.text };
}
