// plugins/pr-review/assemble/merge.mjs — the issues that are posted: only what the challenge kept, minus what a
// code rule refuses (no title, no location, no consequence, duplicates). It never adds an issue. Pure.
import { createHash } from 'node:crypto';
import { SEVERITIES, lensOf } from './score.mjs';
import { cleanText } from '../reply/template.mjs';

// One cleaning for all model text the plugin posts: at-mentions are backticked, a comment opener is escaped.
export { cleanText };

const MAX_ISSUES = 50;
const MAX_TITLE = 300;
const MAX_DETAIL = 8000;
const AREAS = { security: 'Security', core: 'Core', tests: 'Tests and gates', design: 'Design' };

export const areaName = (lens) => AREAS[lens] ?? `${lens.charAt(0).toUpperCase()}${lens.slice(1)}`;

const text = (v, max) => cleanText(typeof v === 'string' ? v : '').trim().slice(0, max);
const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const CONSEQUENCE = /^Consequence:[ \t]*(\S.*)$/gim;
const LAST_LINE = /(?:^|\n)Consequence:[^\n]*$/i;

export function mergeIssues(challengeVerdict, { minSeverity } = {}) {
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const dropped = list(challengeVerdict?.dropped).map((d) => ({ title: text(d.title, MAX_TITLE), lens: text(d.lens, 80), location: text(d.location, 300), reason: text(d.reason, 300) }));
  const floor = SEVERITIES.includes(minSeverity) ? SEVERITIES.indexOf(minSeverity) : SEVERITIES.length - 1;
  const kept = [];
  for (const raw of list(challengeVerdict?.issues)) {
    const lens = String(raw.lens ?? '').toLowerCase().replace(/[^a-z0-9+_-]/g, '').slice(0, 80) || 'core';
    const area = areaName(lensOf({ lens }));
    const title = text(raw.title, MAX_TITLE - area.length - 3);
    const location = text(raw.location, 300);
    const severity = String(raw.severity ?? '').toLowerCase();
    const detail = text(raw.detail);
    const inDetail = [...detail.matchAll(CONSEQUENCE)].pop();
    const consequence = (text(raw.consequence) || (inDetail ? inDetail[1].trim() : '')).slice(0, 1000);
    const drop = (reason) => dropped.push({ title, lens, location, reason });
    if (!title) drop('no title');
    else if (!SEVERITIES.includes(severity)) drop('unknown severity');
    else if (!location) drop('no location');
    else if (!consequence) drop('no consequence');
    else if (SEVERITIES.indexOf(severity) > floor) drop('below minSeverity');
    else {
      const twin = kept.findIndex((k) => norm(k.location) === norm(location) && norm(k.plain) === norm(title));
      const mine = { severity, lens, plain: title, location, consequence, evidence: text(raw.evidence, 2000), body: detail.replace(LAST_LINE, '').trimEnd() };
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
      detail: `${k.body.slice(0, MAX_DETAIL - tail.length).trimEnd()}${tail}`.trimStart(),
      location: k.location, consequence: k.consequence, evidence: k.evidence,
    };
  });
  return { issues, dropped };
}
