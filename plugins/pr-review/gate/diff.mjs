const MAX_LINE = 2000;
const HEADER = /^diff --git a\/(.+)$/;
const HEADER_QUOTED = /^diff --git "a\/(?:[^"\\]|\\.)*" "b\/((?:[^"\\]|\\.)*)"$/;
const ESCAPES = { t: '\t', n: '\n', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', '"': '"', '\\': '\\' };

// Undo git's C-style quoting of a path (a name with a quote, backslash, tab or newline).
function unquote(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') {
      bytes.push(...Buffer.from(s[i]));
      continue;
    }
    const oct = /^[0-3][0-7]{2}/.exec(s.slice(i + 1, i + 4));
    if (oct) {
      bytes.push(parseInt(oct[0], 8));
      i += 3;
    } else {
      bytes.push(...Buffer.from(ESCAPES[s[i + 1]] ?? s[i + 1]));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

// Path of an unquoted header, or null when it is ambiguous (a name holding " b/", renamed or copied).
// "a/P b/P" splits at its exact middle; a header with a single " b/" is unambiguous.
function plainPath(rest) {
  const mid = (rest.length - 3) / 2;
  if (Number.isInteger(mid) && rest.slice(mid, mid + 3) === ' b/' && rest.slice(0, mid) === rest.slice(mid + 3)) {
    return rest.slice(0, mid);
  }
  const parts = rest.split(' b/');
  return parts.length === 2 ? parts[1] : null;
}

// A header is never merged into the previous file: a form that is not understood becomes its own
// file, keyed by the raw header text (until a rename/+++ line names it), so its lines are still
// scanned (and counted as code).
function headerPath(line) {
  const q = HEADER_QUOTED.exec(line);
  if (q) return { key: unquote(q[1]), ambiguous: false };
  const h = HEADER.exec(line);
  if (h && !h[1].includes('"')) {
    const p = plainPath(h[1]);
    if (p !== null) return { key: p, ambiguous: false };
  }
  return { key: line.slice('diff --git '.length), ambiguous: true };
}
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)/;

/** The new path of every changed file, in diff order, from `git diff --name-status -z` output: NUL-separated, so
 *  no path text can be read as anything else. A rename or copy lists its old path first; the new one is taken.
 *  One entry per section of the diff: a type change (T) is printed as a deletion and a creation, so its path is listed twice. */
export function parseNameStatus(text) {
  const parts = String(text).split('\0');
  const paths = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const typeChange = parts[i].startsWith('T');
    if (/^[RC]/.test(parts[i])) i += 1;
    paths.push(parts[i + 1]);
    if (typeChange) paths.push(parts[i + 1]);
  }
  return paths;
}

// Parse a unified diff into per-file added/removed lines, keyed by the new path. With `paths` (parseNameStatus),
// the i-th file is keyed by paths[i] and the header text is not read for it; every given path is in the result.
export function parseUnifiedDiff(text, paths = null) {
  const entries = [];
  let cur = null;
  let n = 0;
  let sections = 0;
  let merged = false;
  let inHunk = false;
  for (const raw of String(text).split('\n')) {
    const line = raw.length > MAX_LINE + 1 ? raw.slice(0, MAX_LINE + 1) : raw;
    if (line.startsWith('diff --git ')) {
      // More files than given paths: that file keeps its raw header as the key, which matches no docs or skip path.
      const h = paths ? { key: paths[sections] ?? line.slice('diff --git '.length), ambiguous: false } : headerPath(line);
      sections += 1;
      inHunk = false;
      // A type change is two sections of one path (a deletion, then a creation): both land in one file.
      const twin = paths && sections > 1 && paths[sections - 2] === h.key ? entries[entries.length - 1] : null;
      merged = !!twin;
      if (twin) {
        cur = twin.file;
        cur.status = 'M';
        continue;
      }
      cur = { status: 'M', added: [], removed: [] };
      entries.push({ key: h.key, ambiguous: h.ambiguous, file: cur });
      continue;
    }
    if (!cur) continue;
    const hunk = HUNK.exec(line);
    if (hunk) {
      n = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      const entry = entries[entries.length - 1];
      // A rename or copy line names the new path outright; the header of a rename can read as another path.
      const moved = paths ? null : /^(?:rename to |copy to )(.+)$/.exec(line);
      const named = moved || /^\+\+\+ b\/(.+)$/.exec(line);
      if (named && (moved || entry.ambiguous)) {
        entry.key = named[1];
        entry.ambiguous = false;
      }
      if (merged) continue;
      if (line.startsWith('new file mode')) cur.status = 'A';
      else if (line.startsWith('deleted file mode')) cur.status = 'D';
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      cur.added.push({ n, text: line.slice(1) });
      n += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      cur.removed.push(line.slice(1));
    } else if (line.startsWith(' ')) {
      n += 1;
    }
  }
  for (const p of (paths || []).slice(sections)) entries.push({ key: p, file: { status: 'M', added: [], removed: [] } });
  return new Map(entries.map((e) => [e.key, e.file]));
}
