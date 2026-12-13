import { matchesAny } from './glob.mjs';

const MAX_HITS = 200;
const MAX_TEXT = 110;
const COMMENT = /^\s*(?:\/\/|\/\*|\*|#|<!--|--\s)/;
const NO_HASH_COMMENT = /\.(?:js|mjs|cjs|ts|tsx|jsx|css|scss|html|vue|svelte)$/i;

// A line that only comments: '#' does not start a comment in web-language files.
export function isCommentLine(path, text) {
  if (!COMMENT.test(text)) return false;
  return !(NO_HASH_COMMENT.test(path) && /^\s*#/.test(text));
}

const anyMatch = (path, globs) => Boolean(globs) && globs.length > 0 && matchesAny(path, globs);

function areaOf(path, areas) {
  for (const a of areas) if (anyMatch(path, a.paths)) return a.id;
  return 'code';
}

function tripwireHits(files, tripwires) {
  const hits = [];
  for (const [path, f] of files) {
    if (f.status === 'D') continue;
    for (const t of tripwires) {
      if (t.paths && !anyMatch(path, t.paths)) continue;
      if (anyMatch(path, t.skipPaths)) continue;
      const re = t.re ?? new RegExp(t.pattern, t.flags || '');
      const ignoreRe = t.ignoreRe ?? (t.ignore ? new RegExp(t.ignore, t.flags || '') : null);
      const found = [];
      for (const { n, text } of f.added) {
        if (!t.inComments && isCommentLine(path, text)) continue;
        if (!re.test(text) || (ignoreRe && ignoreRe.test(text))) continue;
        found.push({ n, text });
      }
      if (found.length === 0) continue;
      const base = { id: t.id, lens: t.lens, severity: t.severity, path, rule: t.rule };
      if (t.perFile && found.length > 1) {
        const first = found[0].n;
        const last = found[found.length - 1].n;
        hits.push({ ...base, line: first, text: `${found.length} added lines, ${first}-${last}`, count: found.length });
      } else {
        for (const h of found) hits.push({ ...base, line: h.n, text: h.text.trim().slice(0, MAX_TEXT) });
      }
    }
  }
  const rank = (h) => (h.severity === 'strong' ? 0 : 1);
  hits.sort((a, b) => rank(a) - rank(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || a.line - b.line);
  return hits;
}

function reviewerNeed(role, paths) {
  if (role.always) return { needed: true, why: 'always reviewed' };
  const hit = paths.find((p) => anyMatch(p, role.paths));
  return hit ? { needed: true, why: `${hit} changed` } : { needed: false, why: 'no matching path changed' };
}

// Whatever a project's areas say, a file is skipped as documentation only when it is prose (.md, .rst) in a known
// prose place: under a docs/ folder, or a README, CHANGELOG, CONTRIBUTING, LICENSE, CODE_OF_CONDUCT or SECURITY file.
// Everything else is reviewed, and so is a file an agent may read as instructions, wherever it is: its words steer
// what runs. Names are read in any case. When in doubt, review.
const PROSE = /\.(?:md|rst)$/i;
const PROSE_FILE = /^(?:README|CHANGELOG|CONTRIBUTING|LICENSE|CODE_OF_CONDUCT|SECURITY)\.(?:md|rst)$/i;
const NEVER_DOCS_DIR = /^(?:\..*|agents|skills|commands|prompts|rules)$/i;
const NEVER_DOCS_FILE = /^(?:\..*|(?:SKILL|CLAUDE|AGENTS|GEMINI)\.md)$/i;
function isProse(path) {
  const dirs = path.split('/');
  const file = dirs.pop();
  if (!PROSE.test(file) || NEVER_DOCS_FILE.test(file) || dirs.some((d) => NEVER_DOCS_DIR.test(d))) return false;
  return PROSE_FILE.test(file) || dirs.some((d) => d.toLowerCase() === 'docs');
}

function skipRule(paths, changed, gate, areaIds) {
  if (paths.length === 0) return { rule: 'empty', reason: 'No changes against the base branch.' };
  if (gate.skip.docsOnly && areaIds.every((a) => a === 'docs') && paths.every(isProse)) return { rule: 'docsOnly', reason: 'Only documentation changed.' };
  if (gate.skip.paths.length > 0 && paths.every((p) => anyMatch(p, gate.skip.paths))) {
    return { rule: 'paths', reason: 'Only paths the criteria skip changed.' };
  }
  if (gate.skip.maxChangedLines > 0 && changed > gate.skip.maxChangedLines) {
    return { rule: 'maxChangedLines', reason: `The change is too large to review (${changed} changed lines; the limit is ${gate.skip.maxChangedLines}).` };
  }
  return null;
}

// Pure: a parsed diff plus loaded criteria in, a plain summary out. No git, no I/O.
export function scanDiff(files, criteria) {
  const { gate, areas, tripwires } = criteria;
  const paths = [...files.keys()];
  let addedLines = 0;
  let removedLines = 0;
  const areaCounts = {};
  const areaIds = [];
  const sensitive = [];
  let codeAdded = 0;
  let ignoredFiles = 0;
  for (const [path, f] of files) {
    addedLines += f.added.length;
    removedLines += f.removed.length;
    const area = areaOf(path, areas.areas);
    areaIds.push(area);
    areaCounts[area] = (areaCounts[area] || 0) + 1;
    const s = areas.sensitive.find((x) => anyMatch(path, x.paths));
    if (s) sensitive.push({ path, why: s.why });
    if (area === 'docs' || area === 'tests' || anyMatch(path, gate.size.ignore)) ignoredFiles += 1;
    else codeAdded += f.added.length;
  }

  const all = tripwireHits(files, tripwires.tripwires);
  const hits = all.slice(0, MAX_HITS);

  const questions = gate.questions
    .map((q) => ({ q, on: paths.filter((p) => anyMatch(p, q.when)) }))
    .filter(({ q, on }) => on.length > 0 && !paths.some((p) => anyMatch(p, q.unless)))
    .map(({ q, on }) => ({ id: q.id, lens: q.lens, text: q.text, paths: on }));

  const band = gate.size.bands.find((b) => b.max === undefined || codeAdded <= b.max).name;

  const live = paths.filter((p) => anyMatch(p, gate.liveCheck.paths) && !anyMatch(p, gate.liveCheck.ignore));
  const liveCheck = {
    required: live.length > 0,
    why: live.length > 0 ? `${live.slice(0, 2).join(', ')} changed` : `only ${[...new Set(areaIds)].join(', ')} changed`,
    paths: live,
  };

  const reviewers = {};
  for (const role of ['security', 'core', 'tests', 'design']) reviewers[role] = reviewerNeed(gate.reviewers[role] || {}, paths);

  const result = {
    files: files.size,
    addedLines,
    removedLines,
    areas: areaCounts,
    sensitive,
    hits,
    questions,
    size: { codeAdded, band, ignoredFiles },
    liveCheck,
    reviewers,
    skip: skipRule(paths, addedLines + removedLines, gate, areaIds),
  };
  if (all.length > MAX_HITS) result.hitsCapped = true;
  return result;
}
