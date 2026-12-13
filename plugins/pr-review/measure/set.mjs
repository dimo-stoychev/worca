// plugins/pr-review/measure/set.mjs — the measurement set, the judgements file and the bar file, read as untrusted
// JSON with strict keys and limits. Pure; no I/O.

export const SET_VERSION = 1;
export const MAX_CASES = 50;
const MAX_BYTES = 1024 * 1024;
const MAX_EXPECT = 20;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SAFE_REF = /^[A-Za-z0-9._/-]{1,200}$/;   // the rule of ci/review-task.mjs
const HEAD = /^[0-9a-f]{7,40}$/i;
const ISSUE_ID = /^[0-9a-f]{12}$/;
const WORKFLOW = /^[A-Za-z0-9_-]{1,100}$/;
const MIN_SEVERITIES = ['minor', 'major', 'critical'];
const LENSES = ['security', 'core', 'tests', 'design'];
const SET_KEYS = ['version', 'workflow', 'note', 'cases'];
const CASE_KEYS = ['id', 'kind', 'repo', 'base', 'head', 'title', 'body', 'pr', 'expect'];
const EXPECT_KEYS = ['id', 'path', 'lines', 'minSeverity', 'lens'];
const BAR_LIMITS = {
  minCatchRate: [(n) => n >= 0 && n <= 1, 'a number from 0 to 1'],
  maxUnexpectedPerReview: [(n) => n >= 0, 'a number of 0 or more'],
  minValidShare: [(n) => n >= 0 && n <= 1, 'a number from 0 to 1'],
  maxCostPerReviewUsd: [(n) => n > 0, 'a number above 0'],
  maxOutages: [(n) => n >= 0, 'a number of 0 or more'],
};

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max) => typeof v === 'string' && v.length <= max;

/** Text → { obj } | { error }: a JSON object of version 1, at most 1 MiB. `what` names the file in the error. */
function readObject(text, what) {
  const raw = String(text ?? '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_BYTES) return { error: `the ${what} is larger than 1 MiB` };
  let obj;
  try { obj = JSON.parse(raw); } catch { return { error: `the ${what} is not valid JSON` }; }
  if (!isObject(obj)) return { error: `the ${what} must be a JSON object` };
  if (obj.version !== SET_VERSION) return { error: `the ${what} version is not 1` };
  return { obj };
}

function expectError(e, i, seen) {
  const at = `expect[${i}]`;
  if (!isObject(e)) return `${at} must be an object`;
  const extra = Object.keys(e).find((k) => !EXPECT_KEYS.includes(k));
  if (extra !== undefined) return `${at} has an unknown key: ${extra.slice(0, 40)}`;
  if (typeof e.id !== 'string' || !ID.test(e.id)) return `${at}.id must match ${ID}`;
  if (seen.has(e.id)) return `${at}.id is used twice`;
  if (!isText(e.path, 500) || !e.path || e.path.startsWith('/')) return `${at}.path must be a path inside the repository`;
  const [from, to] = Array.isArray(e.lines) ? e.lines : [];
  if (e.lines?.length !== 2 || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > to) return `${at}.lines must be [from, to] with from ≤ to`;
  if (!MIN_SEVERITIES.includes(e.minSeverity)) return `${at}.minSeverity must be minor, major or critical`;
  if (e.lens !== undefined && !LENSES.includes(e.lens)) return `${at}.lens must be security, core, tests or design`;
  return null;
}

function caseError(c) {
  const extra = Object.keys(c).find((k) => !CASE_KEYS.includes(k));
  if (extra !== undefined) return `unknown key: ${extra.slice(0, 40)}`;
  if (c.kind !== 'planted' && c.kind !== 'real') return 'kind must be planted or real';
  if (!isText(c.repo, 1000) || !c.repo || c.repo.startsWith('-') || (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/|^[^/]*@/.test(c.repo) && !c.repo.startsWith('https://'))) {
    return 'repo must be a local path or an https:// git URL';
  }
  if (typeof c.base !== 'string' || !SAFE_REF.test(c.base) || c.base.startsWith('-')) return 'base is not a safe branch name';
  if (typeof c.head !== 'string' || !HEAD.test(c.head)) return 'head must be a commit SHA of 7 to 40 hex characters';
  if (!isText(c.title, 300)) return 'title must be text of at most 300 characters';
  if (c.body !== undefined && !isText(c.body, 20000)) return 'body must be text of at most 20000 characters';
  if (c.pr !== undefined && (!isText(c.pr, 500) || !c.pr.startsWith('https://'))) return 'pr must be an https:// URL';
  if (c.kind === 'real') return c.expect === undefined ? null : 'a real case has no expect';
  if (!Array.isArray(c.expect) || !c.expect.length) return 'a planted case needs a non-empty expect list';
  if (c.expect.length > MAX_EXPECT) return `expect lists more than ${MAX_EXPECT} defects`;
  const seen = new Set();
  for (let i = 0; i < c.expect.length; i++) {
    const err = expectError(c.expect[i], i, seen);
    if (err) return err;
    seen.add(c.expect[i].id);
  }
  return null;
}

/** Set text (untrusted) → { ok: true, set } | { ok: false, error }. A set may list no case: the command refuses to run none. */
export function parseSetText(text) {
  const { obj, error } = readObject(text, 'set');
  if (error) return { ok: false, error };
  const extra = Object.keys(obj).find((k) => !SET_KEYS.includes(k));
  if (extra !== undefined) return { ok: false, error: `the set has an unknown key: ${extra.slice(0, 40)}` };
  if (obj.workflow !== undefined && (typeof obj.workflow !== 'string' || !WORKFLOW.test(obj.workflow))) return { ok: false, error: 'the set workflow is not a workflow id' };
  if (obj.note !== undefined && !isText(obj.note, 2000)) return { ok: false, error: 'the set note must be text of at most 2000 characters' };
  if (!Array.isArray(obj.cases)) return { ok: false, error: 'the set needs a cases list' };
  if (obj.cases.length > MAX_CASES) return { ok: false, error: `the set has more than ${MAX_CASES} cases` };
  const ids = new Set();
  const cases = [];
  for (let i = 0; i < obj.cases.length; i++) {
    const c = obj.cases[i];
    if (!isObject(c)) return { ok: false, error: `case ${i + 1}: must be an object` };
    if (typeof c.id !== 'string' || !ID.test(c.id)) return { ok: false, error: `case ${i + 1}: id must match ${ID}` };
    const err = ids.has(c.id) ? 'the id is used twice' : caseError(c);
    if (err) return { ok: false, error: `case "${c.id}": ${err}` };
    ids.add(c.id);
    cases.push({ ...c, body: c.body ?? '' });
  }
  const set = { version: SET_VERSION, cases };
  if (obj.workflow !== undefined) set.workflow = obj.workflow;
  if (obj.note !== undefined) set.note = obj.note;
  return { ok: true, set };
}

/** Judgements text (untrusted) → { ok: true, judgements } | { ok: false, error }. Keys are case ids, then issue marker ids. */
export function parseJudgementsText(text) {
  const { obj, error } = readObject(text, 'judgements file');
  if (error) return { ok: false, error };
  const extra = Object.keys(obj).find((k) => k !== 'version' && k !== 'cases');
  if (extra !== undefined) return { ok: false, error: `the judgements file has an unknown key: ${extra.slice(0, 40)}` };
  if (!isObject(obj.cases)) return { ok: false, error: 'the judgements file needs a cases object' };
  const cases = {};
  for (const [caseId, marks] of Object.entries(obj.cases)) {
    if (!ID.test(caseId)) return { ok: false, error: `${caseId.slice(0, 64)} is not a case id` };
    if (!isObject(marks)) return { ok: false, error: `case "${caseId}": must be an object of issue id to valid or invalid` };
    for (const [issueId, mark] of Object.entries(marks)) {
      if (!ISSUE_ID.test(issueId)) return { ok: false, error: `case "${caseId}": ${issueId.slice(0, 40)} is not an issue id` };
      if (mark !== 'valid' && mark !== 'invalid') return { ok: false, error: `case "${caseId}": issue ${issueId} must be valid or invalid` };
    }
    cases[caseId] = { ...marks };
  }
  return { ok: true, judgements: { version: SET_VERSION, cases } };
}

/** Bar text (untrusted) → { ok: true, bar } | { ok: false, error }. At least one limit; a limit left out is not decided. */
export function parseBarText(text) {
  const { obj, error } = readObject(text, 'bar');
  if (error) return { ok: false, error };
  const bar = { version: SET_VERSION };
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'version') continue;
    if (key === 'note') {
      if (!isText(value, 2000)) return { ok: false, error: 'the bar note must be text of at most 2000 characters' };
      bar.note = value;
      continue;
    }
    const rule = BAR_LIMITS[key];
    if (!rule) return { ok: false, error: `the bar has an unknown key: ${key.slice(0, 40)}` };
    if (typeof value !== 'number' || !Number.isFinite(value) || !rule[0](value)) return { ok: false, error: `${key} must be ${rule[1]}` };
    bar[key] = value;
  }
  if (!Object.keys(BAR_LIMITS).some((k) => bar[k] !== undefined)) return { ok: false, error: 'the bar needs at least one limit' };
  return { ok: true, bar };
}
