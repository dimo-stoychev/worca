// src/shared/tag-groups.mjs — the pure model behind the tag line, the tag picker and the Runs tag filter.
// Browser-safe, no DOM and no fetch: grouping by key, the typed query, the one-of choice and filter matching.
import { parseTag, formatTag } from './run-tags.mjs';
import { labelHue, normaliseLabel, MAX_LABELS } from './run-labels.mjs';

export const keyHue = (key) => labelHue(key);

const byKeyAZ = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const parsed = (tags) => (tags || []).map((t) => parseTag(t)).filter((r) => !r.error).map((r) => r.tag);
const uniq = (list) => [...new Set(list)];

/** Groups for the picker: Settings keys first (their order), then other keys A–Z. */
export function tagGroups({ dims = [], vocab = null, runTags = [] } = {}) {
  const mine = new Map(parsed(runTags).map((t) => [t.key, t.value]));
  const used = new Set([...(vocab?.keys || []).map((k) => k.key), ...mine.keys()]);
  const dimKeys = new Set(dims.map((d) => d.key));
  const mk = (key, dim) => {
    const has = mine.has(key);
    const value = has ? mine.get(key) : null;
    const listed = !!dim && dim.values.length > 0;
    const inUse = (vocab?.values?.[key] || []).map((v) => v.value);
    const values = listed
      ? uniq([...dim.values, ...(value ? [value] : [])])
      : uniq([...inUse, ...(value ? [value] : [])]);
    const current = has && value ? value : null;
    const required = !!dim?.required;
    return {
      key, label: dim?.label ?? key, required, listed, values, current, bare: has && !value,
      open: current != null || (has && !value) || (required && !has),
      source: dim ? 'settings' : 'used',
    };
  };
  return [
    ...dims.map((d) => mk(d.key, d)),
    ...[...used].filter((k) => !dimKeys.has(k)).sort(byKeyAZ).map((k) => mk(k, null)),
  ];
}

/** What the tag line paints. keyOrder = the group order; other keys follow A–Z. */
export function tagLineModel({ tags = [], labels = [], required = [], labelsOn = false, keyOrder = [] } = {}) {
  const items = parsed(tags);
  const rank = (k) => { const i = keyOrder.indexOf(k); return i < 0 ? Infinity : i; };
  const keyed = items.map(({ key, value }) => ({ key, value }))
    .sort((a, b) => (rank(a.key) - rank(b.key) || 0) || byKeyAZ(a.key, b.key));
  const have = new Set(items.map((t) => t.key));
  const missing = (required || []).filter((k) => !have.has(k));
  const free = labelsOn ? [...(labels || [])] : [];
  return { keyed, missing, free, empty: !keyed.length && !missing.length && !free.length, divider: keyed.length + missing.length > 0 && free.length > 0 };
}

/** Choose a value for a key (one per key): the current value or null removes; else set. next = the run's tags after. */
export function chooseValue(runTags, key, value) {
  const rest = (runTags || []).filter((t) => parseTag(t).tag?.key !== key);
  const current = parsed(runTags).find((t) => t.key === key)?.value ?? null;
  if (value === null || value === current) return { change: { remove: key }, next: rest };
  const tag = formatTag({ key, value });
  return { change: { set: tag }, next: [...rest, tag] };
}

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

/** One unambiguous known key: within edit distance 2 and at most half the typed length, or the typed prefix of exactly one key. */
export function nearKey(word, keys) {
  const w = String(word || '').toLowerCase();
  if (!w) return null;
  const known = uniq(keys || []);
  const close = known.filter((k) => { const n = editDistance(w, k); return n > 0 && n <= 2 && n <= w.length / 2; });
  if (close.length === 1) return close[0];
  if (close.length > 1) return null;
  const pre = known.filter((k) => k.startsWith(w) && k !== w);
  return pre.length === 1 ? pre[0] : null;
}

/** What the picker's search text means. */
export function parseTagQuery(text, { groups = [], labels = [], labelsOn = false } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw) return { kind: 'empty' };
  const i = raw.indexOf(':');
  if (i < 0) {
    const r = normaliseLabel(raw);
    if (r.error) return { kind: 'word', word: raw.toLowerCase(), create: false, problem: r.error };
    return { kind: 'word', word: r.label, create: labelsOn && !labels.includes(r.label) && labels.length < MAX_LABELS };
  }
  const key = raw.slice(0, i).trim().toLowerCase().replace(/ /g, '-');
  const value = raw.slice(i + 1).trim().toLowerCase();
  const g = groups.find((x) => x.key === key);
  if (!g) return { kind: 'unknownKey', key, near: nearKey(key, groups.map((x) => x.key)) };
  let offer = 'none';
  if (value && !g.values.includes(value)) {
    if (g.listed) offer = 'notListed';
    else if (!parseTag(`${key}:${value}`, { strict: true }).error) offer = 'add';
  }
  return { kind: 'key', key, value, offer };
}

/** The Runs filter: every key needs a match; a bare key = any value, else one of the chosen values. */
export function matchesTagFilter(runTags, chosen) {
  if (!chosen || !chosen.length) return true;
  const mine = parsed(runTags);
  const want = new Map();
  for (const c of chosen) {
    const r = parseTag(c);
    if (r.error) continue;
    if (!want.has(r.tag.key)) want.set(r.tag.key, new Set());
    want.get(r.tag.key).add(c.includes(':') ? r.tag.value : null);
  }
  for (const [key, vals] of want) {
    const has = mine.filter((t) => t.key === key);
    if (!has.length) return false;
    if (!vals.has(null) && !has.some((t) => vals.has(t.value))) return false;
  }
  return true;
}

/** Groups for the Runs filter: Settings keys plus the keys and values seen on rows and in the chosen entries. */
export function filterGroups({ dims = [], rows = [], chosen = [] } = {}) {
  const seen = new Map();
  const add = (key, value) => { if (!seen.has(key)) seen.set(key, []); if (value) seen.get(key).push(value); };
  for (const r of rows) for (const t of parsed(r.tags)) add(t.key, t.value);
  const pick = new Set();
  for (const c of chosen) { const r = parseTag(c); if (!r.error) { add(r.tag.key, r.tag.value); pick.add(r.tag.key); } }
  const dimKeys = new Set(dims.map((d) => d.key));
  const mk = (key, dim) => {
    const listed = !!dim && dim.values.length > 0;
    return {
      key, label: dim?.label ?? key, required: !!dim?.required, listed,
      values: uniq([...(dim?.values || []), ...(seen.get(key) || [])]),
      current: null, bare: false, open: pick.has(key), source: dim ? 'settings' : 'used',
    };
  };
  return [...dims.map((d) => mk(d.key, d)), ...[...seen.keys()].filter((k) => !dimKeys.has(k)).sort(byKeyAZ).map((k) => mk(k, null))];
}
