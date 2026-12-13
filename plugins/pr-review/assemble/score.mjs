// plugins/pr-review/assemble/score.mjs — the review's score (0 to 100) from the kept issues: a weight per lens,
// a penalty per minor and major issue, a cap on a lens with a major or critical issue, and a band. Pure.
export const SEVERITIES = ['critical', 'major', 'minor', 'suggestion'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const amount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function keys(o, allowed, where, errors) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${where}unknown key "${k}"`);
}

// `limits` maps each key of the object to its largest value.
function numbers(o, name, limits, errors) {
  if (!isObj(o)) return errors.push(`"${name}" is required`);
  keys(o, Object.keys(limits), `${name}: `, errors);
  for (const [k, max] of Object.entries(limits)) {
    if (!amount(o[k]) || o[k] > max) errors.push(`${name}: "${k}" must be a number from 0 to ${max}`);
  }
}

function band(b, name, errors) {
  if (!isObj(b) || !isStr(b.name) || !isStr(b.closing)) return errors.push(`${name}: "name" and "closing" are required`);
  keys(b, name.startsWith('band ') ? ['min', 'name', 'closing'] : ['name', 'closing'], `${name}: `, errors);
}

/** score.json (version 1). Unknown keys are refused, so a typo never silently keeps a default. */
export function validateScoreConfig(obj) {
  if (!isObj(obj)) return { ok: false, errors: ['score.json: must be a JSON object'] };
  const e = [];
  if (obj.version !== 1) e.push('"version" must be 1');
  keys(obj, ['version', 'weights', 'otherWeight', 'penalties', 'caps', 'bands', 'blockingBand', 'criticalBand'], '', e);
  if (!isObj(obj.weights)) e.push('"weights" is required');
  else for (const [k, v] of Object.entries(obj.weights)) if (!amount(v)) e.push(`weights: "${k}" must be a number, 0 or more`);
  if (!amount(obj.otherWeight)) e.push('"otherWeight" must be a number, 0 or more');
  numbers(obj.penalties, 'penalties', { minor: 1, major: 1 }, e);
  numbers(obj.caps, 'caps', { blockingLens: 1, criticalLens: 1, criticalScore: 100 }, e);
  if (!Array.isArray(obj.bands) || obj.bands.length === 0) e.push('"bands" must be a non-empty list');
  else {
    obj.bands.forEach((b, i) => band(b, `band ${i + 1}`, e));
    const mins = obj.bands.map((b) => (isObj(b) ? b.min : NaN));
    if (!mins.every((m) => amount(m) && m <= 100)) e.push('bands: every "min" must be a number from 0 to 100');
    else if (mins.some((m, i) => i > 0 && m >= mins[i - 1])) e.push('bands must be in descending "min" order');
    else if (mins.at(-1) !== 0) e.push('the last band\'s "min" must be 0');
  }
  band(obj.blockingBand, 'blockingBand', e);
  band(obj.criticalBand, 'criticalBand', e);
  return e.length ? { ok: false, errors: e.map((m) => `score.json: ${m}`) } : { ok: true, value: structuredClone(obj) };
}

/** The lens an issue is scored under: the first part before "+"; none counts as core. */
export function lensOf(issue) {
  return String(issue?.lens ?? '').split('+')[0].trim().toLowerCase() || 'core';
}

// The outcome of a review with no score (no lens applies, or every weight is 0): never one of the bands.
export const NOT_REVIEWED = { name: 'Not reviewed', closing: 'No area of this change was reviewed, so there is no score.' };

/** `issues` are the kept issues; `scan` is the gate's (its `reviewers[lens].needed` says whether a lens applies). */
export function scoreReview({ issues, scan, config }) {
  const lenses = {};
  const entry = (lens) => {
    lenses[lens] ??= { applies: false, weight: config.weights[lens] ?? config.otherWeight, percent: null, counts: { critical: 0, major: 0, minor: 0, suggestion: 0 } };
    return lenses[lens];
  };
  for (const lens of Object.keys(config.weights)) entry(lens).applies = scan?.reviewers?.[lens]?.needed !== false;
  for (const i of issues) {
    const l = entry(lensOf(i));
    l.applies = true;
    if (i.severity in l.counts) l.counts[i.severity] += 1;
  }
  let points = 0;
  let weight = 0;
  let critical = 0;
  let major = 0;
  for (const l of Object.values(lenses)) {
    if (!l.applies) continue;
    const c = l.counts;
    let p = Math.max(0, 1 - config.penalties.minor * c.minor - config.penalties.major * c.major);
    if (c.major) p = Math.min(p, config.caps.blockingLens);
    if (c.critical) p = Math.min(p, config.caps.criticalLens);
    l.percent = Math.round(p * 100);
    points += p * l.weight;
    weight += l.weight;
    critical += c.critical;
    major += c.major;
  }
  let score = weight > 0 ? Math.round((points / weight) * 100) : null;
  if (score !== null && critical) score = Math.min(score, config.caps.criticalScore);
  const b = critical ? config.criticalBand : major ? config.blockingBand : score === null ? NOT_REVIEWED : config.bands.find((x) => x.min <= score);
  return { score, band: b.name, closing: b.closing, blocking: critical + major > 0, critical, lenses };
}
