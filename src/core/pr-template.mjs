// src/core/pr-template.mjs
// The repository's own pull request template, read from git (not from a worktree that may be gone).
// Locations follow what each host recognises; Bitbucket has no file convention, so it gets none.
// A PULL_REQUEST_TEMPLATE/ directory of several templates is deliberately ignored: which one applies
// is the author's choice on the host, so the default three-section draft is the honest fallback.
import { gitOutput } from './git-info.mjs';

/** The longest template handed to the model; a longer one is cut at a line break. */
export const PR_TEMPLATE_CAP = 8_000;

const NAME = 'pull_request_template.md';
const DIRS = {
  github: ['.github', '', 'docs'],
  azure: ['.azuredevops', '.vsts', 'docs', ''],
};

/** Directories ('' = repo root) searched for `forge`, in priority order; [] when the host has no convention. */
export function templateDirs(forge = 'github') {
  if (forge === 'azure') return DIRS.azure;
  if (forge === 'bitbucket' || forge === 'bitbucket-server') return [];
  return DIRS.github;
}

// git-info's guarded runner: no repository-local hook or config command runs (git-guard.mjs).
const defaultGit = (args, cwd) => gitOutput(cwd, args);

/** Cut `text` to PR_TEMPLATE_CAP at a line break (pure). */
export function capTemplate(text) {
  const t = String(text ?? '');
  if (t.length <= PR_TEMPLATE_CAP) return t;
  const cut = t.slice(0, PR_TEMPLATE_CAP);
  const nl = cut.lastIndexOf('\n');
  return (nl >= PR_TEMPLATE_CAP * 0.8 ? cut.slice(0, nl) : cut).trimEnd();
}

/**
 * The repo's PR template text for `forge`, or null. Reads at the first of `refs` that resolves (the base remote's
 * default branch, the PR's base, then the run's feature branch / HEAD): a resolving ref with no template is the
 * answer, so a template the run added on its own branch is never used while a base ref resolves. `git` is injectable for tests:
 * (args, cwd) -> stdout string, or null on failure.
 * @returns {Promise<string|null>}
 */
export async function findPrTemplate(projectDir, { forge = 'github', refs = ['HEAD'], git = defaultGit } = {}) {
  const dirs = templateDirs(forge);
  if (!projectDir || !dirs.length) return null;
  for (const ref of refs.filter(Boolean)) {
    let resolved = false;
    for (const dir of dirs) {
      const listing = await git(['ls-tree', '--full-tree', '--name-only', ref, ...(dir ? [`${dir}/`] : [])], projectDir);
      if (listing == null) break;   // this ref does not resolve: try the next one
      resolved = true;
      const path = listing.split('\n').map((l) => l.trim()).find((l) => (dir ? l.slice(dir.length + 1) : l).toLowerCase() === NAME
        && (!dir || l.toLowerCase().startsWith(`${dir.toLowerCase()}/`)));
      if (!path) continue;
      const text = await git(['show', `${ref}:${path}`], projectDir);
      if (text != null && text.trim()) return capTemplate(text.replace(/\r\n/g, '\n'));
    }
    if (resolved) return null;
  }
  return null;
}

// A template's bare `Closes #` placeholder: with nothing after the number sign it would reach the PR as a
// broken empty reference beside worca's own Closes/Refs line (added on create), so the empty line is dropped.
const EMPTY_ISSUE_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)(?:[ \t]*:[ \t]*#?|[ \t]*#)[ \t]*(?:<!--.*?-->)?[ \t]*$/i;

/** Drop lines that are only an empty issue reference, and the blank line that was left doubled (pure). */
export function dropEmptyIssueRefs(text) {
  const lines = String(text ?? '').split('\n');
  const kept = lines.filter((l) => !EMPTY_ISSUE_LINE.test(l));
  return kept.length === lines.length ? kept.join('\n') : kept.join('\n').replace(/\n{3,}/g, '\n\n');
}

const ISSUE_LEAD = /^([ \t]*(?:[-*][ \t]+)?)(close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)([ \t]*:)?/i;

/** The template with its first empty issue reference filled with `ref` (`#12` or `owner/repo#12`), keeping the
 *  keyword; unchanged when `ref` is empty or the template has none (pure). */
export function fillIssueRef(template, ref) {
  if (!ref) return template;
  const lines = String(template ?? '').split('\n');
  const i = lines.findIndex((l) => EMPTY_ISSUE_LINE.test(l));
  if (i < 0) return template;
  const [, lead, kw, colon] = ISSUE_LEAD.exec(lines[i]);
  lines[i] = `${lead}${kw}${colon || ''} ${ref}`;
  return lines.join('\n');
}

// ── Enforcing the template's fixed parts on the model's draft ──────────────────
// The prompt asks the model to keep the checklist and boilerplate; these pure helpers make sure of it.

const HEADING = /^#{1,6}[ \t]+(.+?)[ \t#]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const CHECK_ITEM = /^([ \t]*[-*][ \t]+)\[([ xX])\][ \t]+(.*)$/;
const WORD_MATCH = 0.6;   // share of a template text's words the draft must keep to count as the same text
const FIXED_MIN_WORDS = 12;   // shorter text is a placeholder or a hint the model replaces, not boilerplate

/** `text` as { pre: lines before the first heading, sections: [{ key, heading, body: lines }] }; a `#` line inside
 *  a code fence is not a heading. */
function splitSections(text) {
  const pre = [];
  const sections = [];
  let fence = null;
  for (const line of String(text ?? '').split('\n')) {
    const f = FENCE.exec(line);
    if (f) fence = fence ? (f[1][0] === fence[0] && f[1].length >= fence.length ? null : fence) : f[1];
    const h = !fence && !f ? HEADING.exec(line) : null;
    if (h) sections.push({ key: h[1].trim().toLowerCase(), heading: line, body: [] });
    else (sections.length ? sections[sections.length - 1].body : pre).push(line);
  }
  return { pre, sections };
}

const joinSections = ({ pre, sections }) => [...pre, ...sections.flatMap((s) => [s.heading, ...s.body])].join('\n');
const normItem = (t) => t.toLowerCase().replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim();
const words = (t) => new Set(String(t).toLowerCase().match(/[a-z0-9]{4,}/g) || []);
/** The share of `tpl`'s words that `text` keeps (0 when `tpl` has none). */
function kept(tpl, text) {
  const want = words(tpl);
  if (!want.size) return 0;
  const have = words(text);
  let n = 0;
  for (const w of want) if (have.has(w)) n++;
  return n / want.size;
}

/** Fixed text: a section of FIXED_MIN_WORDS words or more, with no placeholder, guidance comment, empty issue
 *  reference or checklist. */
function isFixed(body) {
  const t = body.join('\n');
  return words(t).size >= FIXED_MIN_WORDS && !t.includes('<!--')
    && !body.some((l) => CHECK_ITEM.test(l) || EMPTY_ISSUE_LINE.test(l) || /^[ \t]*[-*][ \t]*$/.test(l));
}

/** A template section's body as inserted when the draft dropped it: no guidance comments, no empty references. */
function insertedBody(body) {
  return dropEmptyIssueRefs(body.join('\n').replace(/<!--[\s\S]*?-->/g, '')).replace(/\n{3,}/g, '\n\n').split('\n');
}

/** `body` with its checklist replaced by the template's items, in the template's order, each keeping the draft's
 *  tick when the draft has it (by text, else by most words kept); invented items are dropped. */
function enforceChecklist(body, items) {
  const drafted = body.map((l, i) => ({ i, m: CHECK_ITEM.exec(l) })).filter((d) => d.m);
  const unused = new Set(drafted);
  const ticked = items.map((it) => {
    let hit = drafted.find((d) => unused.has(d) && normItem(d.m[3]) === normItem(it.text));
    if (!hit) {
      const best = [...unused].map((d) => ({ d, k: kept(it.text, d.m[3]) })).sort((a, b) => b.k - a.k)[0];
      if (best && best.k >= WORD_MATCH) hit = best.d;
    }
    if (hit) unused.delete(hit);
    return `${it.lead}[${hit && hit.m[2] !== ' ' ? 'x' : ' '}] ${it.text}`;
  });
  if (!drafted.length) {
    let end = body.length;
    while (end > 0 && !body[end - 1].trim()) end--;
    return [...body.slice(0, end), ...ticked, ...body.slice(end)];
  }
  const out = body.filter((_, i) => !drafted.some((d) => d.i === i));
  out.splice(drafted[0].i, 0, ...ticked);
  return out;
}

/**
 * The model's `text` held to `template` (pure): every template section is present (a dropped one comes back where
 * the template has it, without its guidance comments), each template checklist is exactly the template's items with
 * the draft's ticks, and fixed text the draft kept (contributor terms, say) is restored verbatim. A section the
 * model filled in with its own words is left alone. No template: `text` unchanged.
 */
export function enforceTemplate(text, template) {
  if (!template) return text;
  const tpl = splitSections(template);
  const out = splitSections(text);
  const byKey = new Map(out.sections.map((s) => [s.key, s]));
  let at = 0;   // where the next missing section goes: after the last template section found so far
  for (const t of tpl.sections) {
    let s = byKey.get(t.key);
    if (!s) {
      s = { key: t.key, heading: t.heading, body: insertedBody(t.body) };
      out.sections.splice(at, 0, s);
      byKey.set(t.key, s);
    }
    at = out.sections.indexOf(s) + 1;
    const items = t.body.map((l) => CHECK_ITEM.exec(l)).filter(Boolean).map((m) => ({ lead: m[1], text: m[3] }));
    if (items.length) s.body = enforceChecklist(s.body, items);
    else if (isFixed(t.body) && kept(t.body.join('\n'), s.body.join('\n')) >= WORD_MATCH) s.body = [...t.body];
  }
  return joinSections(out);
}
