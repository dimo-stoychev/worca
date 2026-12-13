// plugins/pr-review/assemble/merge.mjs — the issues that are posted: only what the challenge kept, minus what a
// code rule refuses (no title, no location, no consequence, duplicates). It never adds an issue. Pure.
import { createHash } from 'node:crypto';
import { SEVERITIES, lensOf } from './score.mjs';
import { cleanText } from '../reply/template.mjs';

// One cleaning for all model text the plugin posts (reply/template.mjs).
export { cleanText };

const MAX_ISSUES = 50;
const MAX_TITLE = 300;
// Below the 8000 the review post accepts: a point needs less, and less of anything a reviewer was talked into quoting fits.
const MAX_DETAIL = 3000;
const MAX_EVIDENCE = 500;
const AREAS = { security: 'Security', core: 'Core', tests: 'Tests and gates', design: 'Design' };

export const areaName = (lens) => AREAS[lens] ?? `${lens.charAt(0).toUpperCase()}${lens.slice(1)}`;

// A field that is one line in the comment and in the review file: a line break in it would start a section of its own.
const line = (v, max) => cleanText(typeof v === 'string' ? v.replace(/\s+/g, ' ') : '').trim().slice(0, max);
const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const CONSEQUENCE = /^Consequence:[ \t]*(\S.*)$/gim;
const LAST_LINE = /(?:^|\n)Consequence:[^\n]*$/i;
// A fence line, the way a Markdown renderer reads it: up to three spaces, the marker, the rest of the line.
const FENCE = /^ {0,3}(`{3,}|~{3,})([^]*)$/;
const opens = (m) => m[1][0] === '~' || !m[2].includes('`');
// Only the same marker, at least as long, with nothing but spaces and tabs after it, closes a block.
const closes = (m, open) => m[1][0] === open[0] && m[1].length >= open.length && /^[ \t]*$/.test(m[2]);

/** The fence that closes a code block `s` leaves open, or ''. Without it the lines the code adds after the detail
 *  (the consequence and the issue marker) would be read as code. */
function openFence(s) {
  let open = '';
  for (const l of s.split('\n')) {
    const m = FENCE.exec(l);
    if (!m) continue;
    if (!open) { if (opens(m)) open = m[1]; }
    else if (closes(m, open)) open = '';
  }
  return open;
}

/**
 * The detail as it is posted: cleaned like any posted text, except inside a fenced code block, where suggested code is
 * left as written so it can be copied (only a comment opener is broken there, so no issue marker can be written in it).
 * The fences are made to read the same wherever the review builder puts the detail: as a comment of its own, or in the
 * review body, where it follows the title on one line and every blank line is joined into that line. So a fence starts
 * in the first column, the detail never begins with one, no blank line touches a fence, and a blank line inside a
 * block holds one space.
 */
function cleanDetail(detail) {
  const out = [];
  let open = '';
  let closed = false;
  for (const l of detail.replace(/\r\n?/g, '\n').trim().split('\n')) {
    const m = FENCE.exec(l);
    if (open) {
      if (m && closes(m, open)) { out.push(m[1]); open = ''; closed = true; } else out.push(l === '' ? ' ' : l.replace(/<!--/g, '<\u200b!--'));
    } else if (m && opens(m)) {
      while (out.at(-1) === '') out.pop();
      if (!out.length) out.push('\u200b');
      out.push(`${m[1]}${cleanText(m[2])}`);
      open = m[1];
    } else if (l !== '' || !closed) { out.push(cleanText(l)); closed = false; }
  }
  return out.join('\n');
}

/** `s` cut to `room` characters, with an open code block closed inside that room. */
function fitDetail(s, room) {
  const longest = Math.max(0, ...(s.match(/`{3,}|~{3,}/g) || []).map((r) => r.length + 1));
  const cut = s.slice(0, Math.max(0, room - longest)).trimEnd();
  const fence = openFence(cut);
  return fence ? `${cut}\n${fence}` : cut;
}

// The first `path:line` (or `path:from-to`) of a location; a column after it, and whatever follows, is left out.
const AT_LINE = /^(.+?):(\d+)(?:-(\d+))?(?::\d+)*(?=$|[\s,;.)])/;
// Absolute, a home path, a drive letter, a backslash; a backtick (it would end the code span the location is posted
// in) or a control character.
const UNSAFE = /^[/~]|^[A-Za-z]:|[\\`\u0000-\u001f\u007f]/;
/**
 * The location other code reads (`path`, `path:line` or `path:from-to`, exactly as the repository names the file),
 * or '' when it is not a relative path inside the repository (`inRepo(path)` says whether the repository or the
 * change has that file). It is never cleaned: the review builder and the measurement match the path as it is.
 */
function repoLocation(value, inRepo) {
  const s = value.replace(/\s+/g, ' ').trim().slice(0, 300).replace(/^`+|`+$/g, '');
  const m = AT_LINE.exec(s);
  const path = (m ? m[1] : s.split(/[,;]/)[0]).trim();
  if (!path || UNSAFE.test(path) || path.split('/').includes('..') || (inRepo && !inRepo(path))) return '';
  return m ? `${path}:${m[2]}${m[3] ? `-${m[3]}` : ''}` : path;
}

/** `inRepo(path)`: whether the repository or the change has that file; without it only the form of a location is checked. */
export function mergeIssues(challengeVerdict, { minSeverity, inRepo } = {}) {
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const dropped = list(challengeVerdict?.dropped).map((d) => ({ title: line(d.title, MAX_TITLE), lens: line(d.lens, 80), location: line(d.location, 300), reason: line(d.reason, 300) }));
  const floor = SEVERITIES.includes(minSeverity) ? SEVERITIES.indexOf(minSeverity) : SEVERITIES.length - 1;
  const kept = [];
  for (const raw of list(challengeVerdict?.issues)) {
    const lens = String(raw.lens ?? '').toLowerCase().replace(/[^a-z0-9+_-]/g, '').slice(0, 80) || 'core';
    const area = areaName(lensOf({ lens }));
    const title = line(raw.title, MAX_TITLE - area.length - 3);
    const given = line(raw.location, 300);
    const severity = String(raw.severity ?? '').toLowerCase();
    const detail = typeof raw.detail === 'string' ? raw.detail.replace(/\r\n?/g, '\n').trim() : '';
    const inDetail = [...detail.matchAll(CONSEQUENCE)].pop();
    const consequence = (line(raw.consequence) || (inDetail ? line(inDetail[1]) : '')).slice(0, 1000);
    const drop = (reason) => dropped.push({ title, lens, location: given, reason });
    if (!title) drop('no title');
    else if (!SEVERITIES.includes(severity)) drop('unknown severity');
    else if (!given) drop('no location');
    else if (!consequence) drop('no consequence');
    else if (SEVERITIES.indexOf(severity) > floor) drop('below minSeverity');
    else {
      // A location that is unsafe or names no file never drops the issue: it is kept without one, and is posted in the review body.
      const location = repoLocation(raw.location, inRepo);
      const twin = kept.findIndex((k) => norm(k.location) === norm(location) && norm(k.plain) === norm(title));
      const mine = { severity, lens, plain: title, location, consequence, evidence: line(raw.evidence, MAX_EVIDENCE), body: cleanDetail(detail.replace(LAST_LINE, '')) };
      if (twin < 0) kept.push(mine);
      else if (SEVERITIES.indexOf(severity) < SEVERITIES.indexOf(kept[twin].severity)) {
        dropped.push({ title: kept[twin].plain, lens: kept[twin].lens, location: cleanText(kept[twin].location), reason: `duplicate of ${title}` });
        kept[twin] = mine;
      } else drop(`duplicate of ${kept[twin].plain}`);
    }
  }
  kept.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || (a.location < b.location ? -1 : a.location > b.location ? 1 : 0));
  for (const k of kept.splice(MAX_ISSUES)) dropped.push({ title: k.plain, lens: k.lens, location: cleanText(k.location), reason: 'over the limit' });
  const issues = kept.map((k) => {
    const id = createHash('sha256').update(`${k.lens}|${k.location}|${k.plain}`).digest('hex').slice(0, 12);
    // The detail ends with the consequence, then the hidden marker a reply finds the posted issue by.
    const tail = `\n\nConsequence: ${k.consequence}\n\n<!-- pr-review:issue ${id} -->`;
    const body = fitDetail(k.body, MAX_DETAIL - tail.length);
    const last = FENCE.exec(body.slice(body.lastIndexOf('\n') + 1));
    return {
      id, severity: k.severity, lens: k.lens, title: `${areaName(lensOf(k))} · ${k.plain}`,
      // No blank line after a closing fence (see cleanDetail).
      detail: `${body}${last && /^[ \t]*$/.test(last[2]) ? tail.slice(1) : tail}`.trimStart(),
      location: k.location, consequence: k.consequence, evidence: k.evidence,
    };
  });
  return { issues, dropped };
}
