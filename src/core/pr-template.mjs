// src/core/pr-template.mjs
// The repository's own pull request template, read from git (not from a worktree that may be gone).
// Locations follow what each host recognises; Bitbucket has no file convention, so it gets none.
// A PULL_REQUEST_TEMPLATE/ directory of several templates is deliberately ignored: which one applies
// is the author's choice on the host, so the default three-section draft is the honest fallback.
import { gitOutput } from './git-info.mjs';
import { readBlob as gitSyncReadBlob } from './git-sync.mjs';

/** The longest template handed to the model; a longer one is cut at a line break. */
export const PR_TEMPLATE_CAP = 8_000;

const NAMES = {
  github: ['pull_request_template.md'],
  azure: ['pull_request_template.md', 'pull_request_template.txt'],
};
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

/**
 * The refs the template is read at (pure). Base refs, in order: the base remote's default branch (where GitHub and
 * Azure DevOps read it), the base on that remote, on origin, then the local base. Fallback refs: the run's branch,
 * then HEAD. A remote appears only inside a full ref name, which never starts with `-`; `base` and `feature` stay
 * short names (a run's source can be `origin/dev`, which only git's own lookup finds). Entries built from an empty
 * name, duplicates and anything starting with `-` are left out.
 * @returns {{ baseRefs: string[], fallbackRefs: string[] }}
 */
export function templateRefs({ remote = 'origin', base = '', feature = '' } = {}) {
  const r = remote || 'origin';
  const clean = (list) => [...new Set(list.filter((ref) => ref && !ref.startsWith('-')))];
  return {
    baseRefs: clean([`refs/remotes/${r}/HEAD`, base && `refs/remotes/${r}/${base}`, base && `refs/remotes/origin/${base}`, base]),
    fallbackRefs: clean([feature, 'HEAD']),
  };
}

// git-info's guarded runner: no repository-local hook or config command runs (git-guard.mjs).
const defaultGit = (args, cwd) => gitOutput(cwd, args);

/** Cut `text` to PR_TEMPLATE_CAP at a line break (pure). A cut that lands inside a comment or a code fence moves
 *  back to just before the block, so the template never ends inside one. */
export function capTemplate(text) {
  const t = String(text ?? '');
  if (t.length <= PR_TEMPLATE_CAP) return t;
  const head = t.slice(0, PR_TEMPLATE_CAP);
  const nl = head.lastIndexOf('\n');
  const cut = nl >= PR_TEMPLATE_CAP * 0.8 ? head.slice(0, nl) : head;
  const lines = cut.split('\n');
  const s = scan(lines);
  if (!s.open) return cut.trimEnd();
  const at = lines.slice(0, s.openLine).reduce((n, l) => n + l.length + 1, 0) + (s.open === 'comment' ? s.openCol : 0);
  return cut.slice(0, at).trimEnd();
}

/** One `ls-tree -z` entry, `<mode> <type> <oid>\t<path>`, or null. */
function treeEntry(line) {
  const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(line);
  return m ? { mode: m[1], type: m[2], oid: m[3], path: m[4] } : null;
}

/** The template among one folder's entries for `name`: a regular file only (no link, folder or submodule). */
function templateEntry(listing, dir, name) {
  const prefix = dir ? `${dir.toLowerCase()}/` : '';
  return listing.split('\0').map(treeEntry).find((e) => e && (e.mode === '100644' || e.mode === '100755') && e.type === 'blob'
    && e.path.toLowerCase().startsWith(prefix) && e.path.slice(prefix.length).toLowerCase() === name) || null;
}

/**
 * The repo's PR template text for `forge`, or null. Never throws. The base refs (templateRefs) are read in order: the
 * first that holds a template gives it; one that resolves with none hands on to the next. When any base ref resolved
 * and none held one there is no template, so a template the run added on its own branch is never used while a base
 * ref resolves. Only when no base ref resolves are the fallback refs read, and there the first that resolves decides.
 * Only a regular file is a template; one leading UTF-8 mark is dropped; a text with a NUL (not UTF-8: UTF-16, say)
 * or that is blank, also after the cut, is not one. The blob is read by its id through git-sync's network runner with
 * `remote`'s read credential (a blobless clone fetches it lazily); a read that fails ends the lookup with null.
 * `git` and `readBlob` are injectable for tests: (args, cwd) -> stdout string, or null on failure; readBlob as git-sync's.
 * @returns {Promise<string|null>}
 */
export async function findPrTemplate(projectDir, { forge = 'github', baseRefs = [], fallbackRefs = ['HEAD'], remote = 'origin',
  git = defaultGit, readBlob = gitSyncReadBlob } = {}) {
  const dirs = templateDirs(forge);
  const names = NAMES[forge] || NAMES.github;
  if (!projectDir || !dirs.length) return null;
  const failed = Symbol('failed');
  // → the template, null (none here), `failed` (a read failed: the lookup ends), or undefined (the ref does not resolve).
  const atRef = async (ref) => {
    for (const dir of dirs) {
      const listing = await git(['ls-tree', '--full-tree', '-z', ref, ...(dir ? [`${dir}/`] : [])], projectDir);
      if (listing == null) return undefined;
      for (const name of names) {
        const entry = templateEntry(listing, dir, name);
        if (!entry) continue;
        const blob = await readBlob(projectDir, entry.oid, { remote });
        if (!blob.ok) {
          console.warn(`[worca] PR template ${entry.path} at ${ref} could not be read (${blob.kind}); the draft keeps the default sections`);
          return failed;
        }
        const text = String(blob.text ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
        if (text.includes('\0') || !text.trim()) continue;
        const capped = capTemplate(text);
        if (capped.trim()) return capped;
      }
    }
    return null;
  };
  let resolved = false;
  for (const ref of baseRefs.filter(Boolean)) {
    const found = await atRef(ref);
    if (found === failed) return null;
    if (found) return found;
    if (found === null) resolved = true;
  }
  if (resolved) return null;
  for (const ref of fallbackRefs.filter(Boolean)) {
    const found = await atRef(ref);
    if (found === undefined) continue;
    return found === failed ? null : found;
  }
  return null;
}

// A template's bare `Closes #` placeholder: with nothing after the number sign it would reach the PR as a
// broken empty reference beside worca's own Closes/Refs line (added on create), so the empty line is dropped.
const EMPTY_ISSUE_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)(?:[ \t]*:[ \t]*(?:#[ \t]*)?|[ \t]*#[ \t]*)(?:<!--.*?-->[ \t]*)?$/i;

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
  const { states } = scanBlocks(lines);
  const i = lines.findIndex((l, k) => states[k] === 'text' && EMPTY_ISSUE_LINE.test(l));
  if (i < 0) return template;
  const [, lead, kw, colon] = ISSUE_LEAD.exec(lines[i]);
  lines[i] = `${lead}${kw}${colon || ''} ${ref}`;
  return lines.join('\n');
}

// ── Enforcing the template's fixed parts on the model's draft ──────────────────
// The prompt asks the model to keep the checklist and boilerplate; these pure helpers make sure of it.

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t#]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const CHECK_ITEM = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\][ \t]+(.*)$/;
const LIST_LINE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const WORD_MATCH = 0.6;   // share of a template text's words the draft must keep to count as the same text
const FIXED_MIN_WORDS = 12;   // shorter text is a placeholder or a hint the model replaces, not boilerplate

/** scanBlocks with where the block still open at the end began: its line, and the column of its `<!--`. */
function scan(lines) {
  const states = [];
  let fence = null;
  let comment = false;
  let openLine = -1;
  let openCol = -1;
  lines.forEach((line, i) => {
    if (fence) {
      states.push('code');
      const c = FENCE_CLOSE.exec(line);
      if (c && c[1][0] === fence[0] && c[1].length >= fence.length) fence = null;
      return;
    }
    if (!comment) {
      const f = FENCE.exec(line);
      if (f) { states.push('code'); fence = f[1]; openLine = i; return; }
    }
    states.push(comment ? 'comment' : 'text');
    for (let pos = 0; ;) {
      if (comment) {
        const end = line.indexOf('-->', pos);
        if (end < 0) break;
        comment = false;
        pos = end + 3;
      } else {
        const begin = line.indexOf('<!--', pos);
        if (begin < 0) break;
        comment = true;
        openLine = i;
        openCol = begin;
        pos = begin + 4;
      }
    }
  });
  return { states, open: fence ? 'code' : comment ? 'comment' : null, fence, openLine, openCol };
}

/**
 * Each line of `input` (text or lines) as 'text', 'code' (a fence line or inside a fence) or 'comment' (a line that
 * begins inside an HTML comment); `open` is the block still open at the end ('code', 'comment' or null), `fence` its
 * marker when it is a fence. The block that opened first wins: a fence marker inside a comment is comment, a `<!--`
 * inside a fence is code (pure).
 */
export function scanBlocks(input) {
  const { states, open, fence } = scan(Array.isArray(input) ? input : String(input ?? '').split('\n'));
  return { states, open, fence };
}

/** `text` with an HTML comment or code fence still open at its end closed, so what follows it shows (pure). */
export function closeOpenBlocks(text) {
  const { open, fence } = scanBlocks(text);
  if (open === 'comment') return `${text}\n-->`;
  if (open === 'code') return `${text}\n${fence}`;
  return text;
}

/** `line` without its comments: closed ones, and a `<!--` left open to the end of the line. */
const stripComments = (line) => line.replace(/<!--[\s\S]*?-->/g, '').replace(/<!--[\s\S]*$/, '');

/** A heading's key: without comments, lowercased, each run of characters that are not letters or digits (any
 *  script) one space; the trimmed lowercase text when that leaves nothing. */
function headingKey(text) {
  return stripComments(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || text.trim().toLowerCase();
}

/** `text` as { pre: { lines, states } before the first heading, sections: [{ key, path, heading, lines, states }] }.
 *  Only a `text` line is a heading; `path` is the keys of the enclosing headings and its own. */
function splitSections(text) {
  const lines = String(text ?? '').split('\n');
  const { states } = scanBlocks(lines);
  const pre = { lines: [], states: [] };
  const sections = [];
  const stack = [];
  lines.forEach((line, i) => {
    const h = states[i] === 'text' ? HEADING.exec(line) : null;
    if (h) {
      const key = headingKey(h[2]);
      while (stack.length && stack[stack.length - 1].level >= h[1].length) stack.pop();
      stack.push({ level: h[1].length, key });
      sections.push({ key, path: stack.map((x) => x.key), heading: line, lines: [], states: [] });
      return;
    }
    const at = sections.length ? sections[sections.length - 1] : pre;
    at.lines.push(line);
    at.states.push(states[i]);
  });
  return { pre, sections };
}

const joinSections = ({ pre, sections }) => [...pre.lines, ...sections.flatMap((s) => [s.heading, ...s.lines])].join('\n');
const samePath = (a, b) => a.length === b.length && a.every((k, i) => k === b[i]);

/** The draft section each template section holds (or null), in three passes: a key the template has once takes the
 *  first unclaimed draft section with it; a key it repeats matches by path, then by order among the rest. */
function matchSections(tplSections, draftSections) {
  const count = new Map();
  for (const t of tplSections) count.set(t.key, (count.get(t.key) || 0) + 1);
  const claimed = new Set();
  const match = tplSections.map(() => null);
  const take = (k, ok) => {
    const d = draftSections.find((x) => !claimed.has(x) && x.key === tplSections[k].key && ok(x));
    if (d) { claimed.add(d); match[k] = d; }
  };
  tplSections.forEach((t, k) => { if (count.get(t.key) === 1) take(k, () => true); });
  tplSections.forEach((t, k) => { if (count.get(t.key) > 1) take(k, (d) => samePath(d.path, t.path)); });
  tplSections.forEach((t, k) => { if (!match[k]) take(k, () => true); });
  return match;
}

const normItem = (t) => t.toLowerCase().replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim();
const words = (t) => new Set(String(t).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);
/** The share of the template's words (`want`, a words() set) that `have` keeps (0 when `want` is empty). */
function kept(want, have) {
  if (!want.size) return 0;
  let n = 0;
  for (const w of want) if (have.has(w)) n++;
  return n / want.size;
}

/** A template section as inserted when the draft dropped it: no comments (a line that held only one goes), no empty
 *  references, code kept as it is. */
function insertedSection(t) {
  const body = [];
  t.lines.forEach((l, i) => {
    if (t.states[i] === 'comment') return;
    if (t.states[i] === 'code') { body.push(l); return; }
    const bare = stripComments(l);
    if (bare === l) body.push(l);
    else if (bare.trim()) body.push(bare.trimEnd());
  });
  return { key: t.key, path: t.path, heading: stripComments(t.heading).trimEnd(),
    lines: dropEmptyIssueRefs(body.join('\n')).replace(/\n{3,}/g, '\n\n').split('\n') };
}

const normTail = (t) => normItem(t).replace(/[\s.,;:!?]+$/, '');
const PLACEHOLDER_TAIL = /(:)[ \t]*(?:\.{3}|…)[ \t]*$/;
/** A template item's fixed text: without a `...` / `…` placeholder after a final colon. */
const fixedText = (t) => t.replace(PLACEHOLDER_TAIL, '$1').trim();
const indentOf = (l) => /^[ \t]*/.exec(l)[0].length;
const WORD_CHAR = /[\p{L}\p{N}]/u;

/** A section body with its comments removed as an inserted section drops them (code kept). */
function withoutComments({ lines, states }) {
  const out = { lines: [], states: [] };
  lines.forEach((l, i) => {
    if (states[i] === 'comment') return;
    const bare = states[i] === 'text' ? stripComments(l) : l;
    if (bare !== l && !bare.trim()) return;
    out.lines.push(bare === l ? l : bare.trimEnd());
    out.states.push(states[i]);
  });
  return out;
}

/** The checklist units of a body: an item line and the lines that continue it (text, not blank, indented deeper than
 *  its marker, not a list line). `segs`: the item's text and each continuation, trimmed; `text`: them joined. */
function checklistUnits({ lines, states }) {
  const units = [];
  for (let i = 0; i < lines.length; i++) {
    const m = states[i] === 'text' ? CHECK_ITEM.exec(lines[i]) : null;
    if (!m) continue;
    let end = i;
    while (end + 1 < lines.length && states[end + 1] === 'text' && lines[end + 1].trim()
      && indentOf(lines[end + 1]) > indentOf(lines[i]) && !LIST_LINE.test(lines[end + 1])) end++;
    const segs = [m[3].trim(), ...lines.slice(i + 1, end + 1).map((l) => l.trim())];
    units.push({ start: i, end, lead: m[1], box: m[2], segs, text: segs.join(' ') });
    i = end;
  }
  return units;
}

/** `segs` normalized as normItem does, with the segment and index each normalized character came from. */
function normalizedWithOrigin(segs) {
  let s = '';
  const at = [];
  const push = (c, si, i) => { s += c; at.push([si, i]); };
  segs.forEach((seg, si) => {
    for (let i = 0; i < seg.length; i++) {
      const c = seg[i];
      if (c === '`' || c === '*' || c === '_') continue;
      if (/\s/.test(c)) { if (s && !s.endsWith(' ')) push(' ', si, i); continue; }
      for (const lc of c.toLowerCase()) push(lc, si, i);
    }
    if (si < segs.length - 1 && s && !s.endsWith(' ')) push(' ', si, seg.length);
  });
  return { s, at };
}

/** Where a draft unit begins with a template item's fixed text at a word boundary: the segment the match ends in and
 *  what follows it there (leading `` ` * _ `` dropped; '' when only punctuation follows); null when it does not.
 *  `forms`: the fixed text's normalized forms; the last argument: the unit's normalizedWithOrigin. */
function prefixMatch(forms, d, { s, at }) {
  for (const nf of forms) {
    if (!nf || !s.startsWith(nf)) continue;
    if (WORD_CHAR.test(nf[nf.length - 1]) && WORD_CHAR.test(s[nf.length] || '')) continue;   // `*_ are already gone from `s`
    const [si, i] = at[nf.length - 1];
    const rest = d.segs[si].slice(i + 1).replace(/^[`*_]+/, '').trimEnd();
    return { seg: si, rest: /^[\s.,;:!?]*$/.test(rest) ? '' : rest };
  }
  return null;
}

/** The draft unit each template unit takes (or null): an exact text match, then a template text the draft begins with
 *  (longer texts first), then most words kept (60% or more, best pairs first; a draft unit whose best score two
 *  template units share takes none). Each draft unit is used once. */
function matchUnits(tplUnits, draftUnits) {
  const hits = tplUnits.map(() => null);
  const used = new Set();
  const claim = (k, d, prefix = null) => { hits[k] = { d, prefix }; used.add(d); };
  // Each unit's normalized text and word set, computed once for the pair loops.
  const tNorm = tplUnits.map((t) => normTail(t.text));
  const tForms = tplUnits.map((t) => { const f = fixedText(t.text); return [...new Set([normItem(f), normTail(f)])]; });
  const tWords = tplUnits.map((t) => words(t.text));
  const dNorm = new Map(draftUnits.map((d) => [d, normTail(d.text)]));
  const dOrigin = new Map(draftUnits.map((d) => [d, normalizedWithOrigin(d.segs)]));
  const dWords = new Map(draftUnits.map((d) => [d, words(d.text)]));
  tplUnits.forEach((t, k) => {
    const d = draftUnits.find((x) => !used.has(x) && dNorm.get(x) === tNorm[k]);
    if (d) claim(k, d);
  });
  const fixedLength = tplUnits.map((t) => normTail(fixedText(t.text)).length);
  const byLength = tplUnits.map((t, k) => k).filter((k) => !hits[k]).sort((a, b) => fixedLength[b] - fixedLength[a]);
  for (const k of byLength) {
    for (const d of draftUnits) {
      if (used.has(d)) continue;
      const p = prefixMatch(tForms[k], d, dOrigin.get(d));
      if (p) { claim(k, d, p); break; }
    }
  }
  const pairs = [];
  draftUnits.forEach((d) => {
    if (used.has(d)) return;
    tplUnits.forEach((t, k) => {
      if (hits[k]) return;
      const score = kept(tWords[k], dWords.get(d));
      if (score >= WORD_MATCH) pairs.push({ d, k, score });
    });
  });
  pairs.sort((a, b) => b.score - a.score);
  const shared = new Set();
  for (const { d, k, score } of pairs) {
    if (used.has(d) || hits[k] || shared.has(d)) continue;
    const ties = tplUnits.filter((t, j) => !hits[j] && kept(tWords[j], dWords.get(d)) === score).length;
    if (ties > 1) shared.add(d);
    else claim(k, d);
  }
  return hits;
}

/**
 * A section body's checklist held to the template's (pure; `draft`, `tpl`: { lines, states }): the draft's stretch
 * from its first item to its last (with the template's labels around it) becomes the template's, in its order and
 * under its labels, each item with the tick of the draft item it matched. A matched item keeps the text the draft
 * wrote after the template's; the model's other lines in the stretch stay after the item they followed; an invented
 * item is dropped. No draft item: the template's block, unticked, after the body's last line of text.
 */
function holdChecklist(draft, tpl) {
  const t = withoutComments(tpl);
  const tUnits = checklistUnits(t);
  if (!tUnits.length) return draft;
  const tFirst = tUnits[0].start;
  const tLast = tUnits[tUnits.length - 1].end;
  const unitAt = new Map(tUnits.map((u) => [u.start, u]));
  const inUnit = new Set(tUnits.flatMap((u) => Array.from({ length: u.end - u.start + 1 }, (_, j) => u.start + j)));
  const glue = new Set();
  for (let i = tFirst; i <= tLast; i++) if (!inUnit.has(i) && t.lines[i].trim()) glue.add(normItem(t.lines[i]));
  const isGlue = (l) => l.trim() && glue.has(normItem(l));
  const box = (line, u, tick) => `${u.lead}[${tick}]${line.slice(u.lead.length + 3)}`;
  const isEmptyIssue = (i) => !inUnit.has(i) && EMPTY_ISSUE_LINE.test(t.lines[i]);   // dropped from the draft too

  const dUnits = checklistUnits(draft);
  if (!dUnits.length) {
    const at = Array.from({ length: tLast - tFirst + 1 }, (_, j) => tFirst + j).filter((i) => !isEmptyIssue(i));
    const block = at.map((i) => (unitAt.has(i) ? box(t.lines[i], unitAt.get(i), ' ') : t.lines[i]));
    let end = draft.lines.length;
    while (end > 0 && !draft.lines[end - 1].trim()) end--;
    return { lines: [...draft.lines.slice(0, end), ...block, ...draft.lines.slice(end)],
      states: [...draft.states.slice(0, end), ...at.map((i) => t.states[i]), ...draft.states.slice(end)] };
  }

  let lo = dUnits[0].start;
  let hi = dUnits[dUnits.length - 1].end;
  for (let i = lo - 1; i >= 0 && (!draft.lines[i].trim() || isGlue(draft.lines[i])); i--) if (draft.lines[i].trim()) lo = i;
  for (let i = hi + 1; i < draft.lines.length && (!draft.lines[i].trim() || isGlue(draft.lines[i])); i++) if (draft.lines[i].trim()) hi = i;

  const hits = matchUnits(tUnits, dUnits);
  const matched = new Set(hits.filter(Boolean).map((h) => h.d));
  const carried = new Map();   // draft unit (or null: before the block) -> the lines it carries
  const dInUnit = new Set(dUnits.flatMap((u) => Array.from({ length: u.end - u.start + 1 }, (_, j) => u.start + j)));
  for (let i = lo; i <= hi; i++) {
    if (dInUnit.has(i) || !draft.lines[i].trim() || isGlue(draft.lines[i])) continue;
    const owner = [...dUnits].reverse().find((u) => u.end < i && matched.has(u)) || null;
    if (!carried.has(owner)) carried.set(owner, []);
    carried.get(owner).push(i);
  }

  const out = { lines: [], states: [] };
  const emit = (line, state) => {
    if (!line.trim() && out.lines.length && !out.lines[out.lines.length - 1].trim()) return;
    out.lines.push(line);
    out.states.push(state);
  };
  const emitDraft = (i) => emit(draft.lines[i], draft.states[i]);
  (carried.get(null) || []).forEach(emitDraft);
  for (let i = tFirst; i <= tLast; i++) {
    const u = unitAt.get(i);
    if (!u) { if (!inUnit.has(i) && !isEmptyIssue(i)) emit(t.lines[i], t.states[i]); continue; }
    const k = tUnits.indexOf(u);
    const hit = hits[k];
    const lines = t.lines.slice(u.start, u.end + 1);
    lines[0] = box(lines[0], u, hit && hit.d.box !== ' ' ? 'x' : ' ');
    if (hit?.prefix?.rest) lines[lines.length - 1] = `${lines[lines.length - 1].replace(PLACEHOLDER_TAIL, '$1').trimEnd()}${hit.prefix.rest}`;
    lines.forEach((l) => emit(l, 'text'));
    if (hit?.prefix) for (let j = hit.d.start + hit.prefix.seg + 1; j <= hit.d.end; j++) emitDraft(j);
    if (hit) (carried.get(hit.d) || []).forEach(emitDraft);
  }
  return { lines: [...draft.lines.slice(0, lo), ...out.lines, ...draft.lines.slice(hi + 1)],
    states: [...draft.states.slice(0, lo), ...out.states, ...draft.states.slice(hi + 1)] };
}

const TABLE_ROW = /^[ \t]*\|/;

/** The paragraphs of a body: runs of text lines that are not blank, a list line, a table row or a comment's start or
 *  end; a line `skip` names is none. */
function paragraphs({ lines, states }, skip = () => false) {
  const out = [];
  let cur = null;
  lines.forEach((l, i) => {
    const prose = states[i] === 'text' && l.trim() && !LIST_LINE.test(l) && !TABLE_ROW.test(l)
      && !l.includes('<!--') && !l.includes('-->') && !skip(i);
    if (!prose) { cur = null; return; }
    if (cur) cur.end = i;
    else out.push(cur = { start: i, end: i });
  });
  return out.map((p) => ({ ...p, text: lines.slice(p.start, p.end + 1).join('\n') }));
}

/**
 * A section body's fixed text held to the template's (pure; `draft`, `tpl`: { lines, states }). A template paragraph
 * of FIXED_MIN_WORDS words or more, outside its checklist and without an empty issue reference, is fixed. The draft
 * paragraph that keeps most of its words (60% or more) takes its exact lines, but only when every word of the draft
 * paragraph is one of the template paragraph's: a paragraph the model added words to stays as written.
 */
function holdFixedText(draft, tpl) {
  const units = checklistUnits(tpl);
  const inBlock = (i) => units.length > 0 && i >= units[0].start && i <= units[units.length - 1].end;
  // Each paragraph's word set, computed once for the pair loop.
  const fixed = paragraphs(tpl, inBlock).map((p) => ({ ...p, words: words(p.text) })).filter((p) => p.words.size >= FIXED_MIN_WORDS
    && !tpl.lines.slice(p.start, p.end + 1).some((l) => EMPTY_ISSUE_LINE.test(l)));
  if (!fixed.length) return draft;
  const own = paragraphs(draft).map((p) => ({ ...p, words: words(p.text) }));
  const used = new Set();
  const restore = [];
  for (const f of fixed) {
    let best = null;
    let score = WORD_MATCH;
    for (const p of own) {
      if (used.has(p)) continue;
      const k = kept(f.words, p.words);
      if (k >= score && (!best || k > score)) { best = p; score = k; }
    }
    if (!best) continue;
    used.add(best);
    if ([...best.words].every((w) => f.words.has(w))) restore.push({ p: best, f });
  }
  const out = { lines: [...draft.lines], states: [...draft.states] };
  for (const { p, f } of restore.sort((a, b) => b.p.start - a.p.start)) {
    const n = f.end - f.start + 1;
    out.lines.splice(p.start, p.end - p.start + 1, ...tpl.lines.slice(f.start, f.end + 1));
    out.states.splice(p.start, p.end - p.start + 1, ...Array(n).fill('text'));
  }
  return out;
}

/**
 * The model's `text` held to `template` (pure): every template section is present (a dropped one comes back where
 * the template has it, without its comments), fixed text the draft kept without adding words (contributor terms,
 * say) is restored verbatim (holdFixedText), then each template checklist is the template's items with the draft's
 * ticks (holdChecklist). A section the model filled in with its own words is left alone. Nothing inside a comment or
 * a code fence counts as structure. A block left open is not closed here (closeOpenBlocks). No template: `text`
 * unchanged.
 */
export function enforceTemplate(text, template) {
  if (!template) return text;
  const tpl = splitSections(template);
  const out = splitSections(text);
  const match = matchSections(tpl.sections, out.sections);
  let at = 0;   // where the next missing section goes: after the last template section found so far
  tpl.sections.forEach((t, k) => {
    const s = match[k];
    if (!s) {
      out.sections.splice(at, 0, insertedSection(t));
      at++;
      return;
    }
    at = out.sections.indexOf(s) + 1;
    Object.assign(s, holdChecklist(holdFixedText(s, t), t));
  });
  return joinSections(out);
}
