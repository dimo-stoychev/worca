// Names for the files attached to a run, shared by the server, the New run form, the CLI and createPipeline so they
// all reach the same names. Browser-safe: no imports.

const MAX_BYTES = 255;
const utf8 = new TextEncoder();
const byteLen = (s) => utf8.encode(s).length;
const isFolderName = (name) => !name || name === '.' || name === '..';

/** The comparison key: NFC, lower-case, trailing dots and spaces dropped. Only the key changes, never the name. */
export function extrasNameKey(name) {
  return String(name).normalize('NFC').toLowerCase().replace(/[. ]+$/, '');
}

/**
 * The server's upload clean-up: trim, basename on both `/` and `\` (as path.win32 does, so a name cannot leave the
 * folder on a Windows server; on POSIX a backslash in a real file name is a separator too), and `extra-N` for an
 * empty, `.` or `..` name.
 */
export function extrasUploadName(raw, idx) {
  const name = String(raw || '').trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  return isFolderName(name) ? `extra-${idx + 1}` : name;
}

function graphemes(s) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    return Array.from(new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(s), (x) => x.segment);
  }
  return Array.from(s);
}

/** The leading `parts` that fit in `room` bytes. */
function leading(parts, room) {
  let out = '';
  let used = 0;
  for (const p of parts) {
    used += byteLen(p);
    if (used > room) break;
    out += p;
  }
  return out;
}

/** `stem` cut from its end until `stem + tail` fits in 255 bytes: whole graphemes, or code points when that leaves
 *  nothing but dots (one grapheme can be longer than a whole name). */
function fit(stem, tail) {
  const room = MAX_BYTES - byteLen(tail);
  const whole = leading(graphemes(stem), room);
  return (extrasNameKey(whole) ? whole : leading(Array.from(stem), room)) + tail;
}

function suffixed(name, i) {
  const core = name.replace(/[. ]+$/, '') || name;
  const dot = core.lastIndexOf('.');
  const stem = dot > 0 ? core.slice(0, dot) : core;
  const ext = dot > 0 ? core.slice(dot) : '';
  const tail = `-${i}${ext}`;
  if (byteLen(tail) <= MAX_BYTES) return fit(stem, tail);
  return fit(core, `-${i}`);
}

/** `name` cut to at most 255 bytes: the extension stays and the stem is cut from its end; with no extension, or none that
 *  leaves room for a stem, the whole name is cut from its end. `extra-N` when that leaves no name. */
function fitName(name, idx) {
  let cut = name;
  if (byteLen(name) > MAX_BYTES) {
    const core = name.replace(/[. ]+$/, '') || name;
    const dot = core.lastIndexOf('.');
    const ext = dot > 0 ? core.slice(dot) : '';
    cut = fit(core.slice(0, core.length - ext.length), ext);
    if (cut === ext) cut = fit(core, '');
    if (!extrasNameKey(cut)) cut = '';
  }
  return isFolderName(cut) ? `extra-${idx + 1}` : cut;
}

/**
 * Distinct names for same-name attachments: the first claim of a name keeps it, later ones get -2, -3, … before the
 * last dot, and every name is cut to 255 bytes first. `reserved` names reach the same folder too: a name is renamed, never replaced by them.
 */
export function uniqueExtrasNames(names, reserved = []) {
  const cut = names.map(fitName);
  const real = new Set([...cut, ...reserved].map(extrasNameKey));
  const taken = new Set(reserved.map(extrasNameKey));
  return cut.map((name) => {
    let pick = name;
    if (taken.has(extrasNameKey(pick))) {
      for (let i = 2; ; i += 1) {
        pick = suffixed(name, i);
        const key = extrasNameKey(pick);
        if (!taken.has(key) && !real.has(key)) break;
      }
    }
    taken.add(extrasNameKey(pick));
    return pick;
  });
}

/** The name a newly added file gets beside `heldNames` (already unique). Held names never change; a freed name can be given again. */
export function addedExtrasName(heldNames, name) {
  return uniqueExtrasNames([...heldNames, name]).at(-1);
}
