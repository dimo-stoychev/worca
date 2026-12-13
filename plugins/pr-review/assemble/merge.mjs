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

const text = (v, max) => cleanText(typeof v === 'string' ? v : '').trim().slice(0, max);
// A field that is one line in the comment and in the review file: a line break in it would start a section of its own.
const line = (v, max) => text(typeof v === 'string' ? v.replace(/\s+/g, ' ') : '', max);
const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const CONSEQUENCE = /^Consequence:[ \t]*(\S.*)$/gim;
const LAST_LINE = /(?:^|\n)Consequence:[^\n]*$/i;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** The fence that closes a code block `s` leaves open, or ''. Without it the lines the code adds after the detail
 *  (the consequence and the issue marker) would be read as code. */
function openFence(s) {
  let open = '';
  for (const l of s.split('\n')) {
    const m = FENCE.exec(l);
    if (!m) continue;
    if (!open) { if (m[1][0] === '~' || !m[2].includes('`')) open = m[1]; }
    else if (m[1][0] === open[0] && m[1].length >= open.length && !m[2].trim()) open = '';
  }
  return open;
}

/** `s` cut to `room` characters, with an open code block closed inside that room. */
function fitDetail(s, room) {
  const longest = Math.max(0, ...(s.match(/`{3,}|~{3,}/g) || []).map((r) => r.length + 1));
  const cut = s.slice(0, Math.max(0, room - longest)).trimEnd();
  const fence = openFence(cut);
  return fence ? `${cut}\n${fence}` : cut;
}

const LINE_REF = /:\d+(?:-\d+)?$/;
/** The path of a location when it is a relative path inside the repository (`inRepo(path)` says whether the repository
 *  or the change has that file); null for an absolute path, a home path, a ".." step or a file that is not there. */
function repoPath(location, inRepo) {
  const p = location.replace(LINE_REF, '');
  if (!p || /^[/~\\]|^[A-Za-z]:|\\/.test(p) || p.split('/').includes('..')) return null;
  return !inRepo || inRepo(p) ? p : null;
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
    const location = line(raw.location, 300);
    const severity = String(raw.severity ?? '').toLowerCase();
    const detail = text(raw.detail);
    const inDetail = [...detail.matchAll(CONSEQUENCE)].pop();
    const consequence = (line(raw.consequence) || (inDetail ? inDetail[1].trim() : '')).slice(0, 1000);
    const drop = (reason) => dropped.push({ title, lens, location, reason });
    if (!title) drop('no title');
    else if (!SEVERITIES.includes(severity)) drop('unknown severity');
    else if (!location) drop('no location');
    else if (!consequence) drop('no consequence');
    else if (!repoPath(typeof raw.location === 'string' ? raw.location.replace(/\s+/g, ' ').trim() : '', inRepo)) drop('location is not a file in the repository');
    else if (SEVERITIES.indexOf(severity) > floor) drop('below minSeverity');
    else {
      const twin = kept.findIndex((k) => norm(k.location) === norm(location) && norm(k.plain) === norm(title));
      const mine = { severity, lens, plain: title, location, consequence, evidence: line(raw.evidence, MAX_EVIDENCE), body: detail.replace(LAST_LINE, '').trimEnd() };
      if (twin < 0) kept.push(mine);
      else if (SEVERITIES.indexOf(severity) < SEVERITIES.indexOf(kept[twin].severity)) {
        dropped.push({ title: kept[twin].plain, lens: kept[twin].lens, location: kept[twin].location, reason: `duplicate of ${title}` });
        kept[twin] = mine;
      } else drop(`duplicate of ${kept[twin].plain}`);
    }
  }
  kept.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || (a.location < b.location ? -1 : a.location > b.location ? 1 : 0));
  for (const k of kept.splice(MAX_ISSUES)) dropped.push({ title: k.plain, lens: k.lens, location: k.location, reason: 'over the limit' });
  const issues = kept.map((k) => {
    const id = createHash('sha256').update(`${k.lens}|${k.location}|${k.plain}`).digest('hex').slice(0, 12);
    // The detail ends with the consequence, then the hidden marker a reply finds the posted issue by.
    const tail = `\n\nConsequence: ${k.consequence}\n\n<!-- pr-review:issue ${id} -->`;
    return {
      id, severity: k.severity, lens: k.lens, title: `${areaName(lensOf(k))} · ${k.plain}`,
      detail: `${fitDetail(k.body, MAX_DETAIL - tail.length)}${tail}`.trimStart(),
      location: k.location, consequence: k.consequence, evidence: k.evidence,
    };
  });
  return { issues, dropped };
}
