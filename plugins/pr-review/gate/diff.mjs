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

// Parse a unified diff into per-file added/removed lines, keyed by the new path.
export function parseUnifiedDiff(text) {
  const entries = [];
  let cur = null;
  let n = 0;
  let inHunk = false;
  for (const raw of String(text).split('\n')) {
    const line = raw.length > MAX_LINE + 1 ? raw.slice(0, MAX_LINE + 1) : raw;
    if (line.startsWith('diff --git ')) {
      const h = headerPath(line);
      cur = { status: 'M', added: [], removed: [] };
      entries.push({ key: h.key, ambiguous: h.ambiguous, file: cur });
      inHunk = false;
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
      const named = /^(?:rename to |copy to |\+\+\+ b\/)(.+)$/.exec(line);
      if (named && entry.ambiguous) {
        entry.key = named[1];
        entry.ambiguous = false;
      }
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
  return new Map(entries.map((e) => [e.key, e.file]));
}
