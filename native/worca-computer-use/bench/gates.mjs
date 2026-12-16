#!/usr/bin/env node
// bench/gates.mjs — the release gate check: pure summarisers plus a CLI. Unclear is fail: a metric that is missing, of
// the wrong type or out of range fails its gate, and an aggregate that cannot be trusted is left out so the gate sees
// it as missing. Thresholds live in gates.json, copied from the spike's verdict.mjs GATES.
//   node bench/gates.mjs [--dir out] [--gates bench/gates.json] [--waive GATE=OWNER:REASON ...]
// Reads <dir>/*.json ({candidate,suite,metrics}), writes <dir>/verdict.json, exits 0 only when every gate passes.
import { existsSync, readFileSync, readdirSync, writeFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { summarize } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PASS = { '<=': (a, t) => a <= t, '>=': (a, t) => a >= t, '==': (a, t) => a === t };
const show = (v) => (typeof v === 'object' ? JSON.stringify(v) : String(v));
/** A metric counts only when its type fits its gate: a finite number for <= / >=, the threshold's own type for ==. */
const usable = (v, op, threshold) => (op === '==' ? typeof v === typeof threshold && (typeof v !== 'number' || Number.isFinite(v)) : typeof v === 'number' && Number.isFinite(v));
const isCount = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const POOLED = { hitRate: ['hits', 'clicks'], caseAgreement: ['agreed', 'cases'] };

export function loadGates(path = join(HERE, 'gates.json')) {
  const g = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(g.gates) || !g.gates.length) throw new Error(`${path}: no gates`);
  return g;
}

/**
 * One number per metric, by the statistic its gate is decided on: p50/p99 where gates.json names one (else p95) for
 * timings, the sum for counts that must be 0, "any run true" for flags that must stay false (all runs for flags that
 * must be true), and the pooled ratio for rates. A metric with any bad sample is left out.
 */
export function aggregate(samples, gates = loadGates()) {
  const out = {};
  const counts = new Set(gates.counts ?? []);
  for (const [k, v] of Object.entries(samples)) {
    if (!Array.isArray(v) || !v.length || k in POOLED) continue;
    if (counts.has(k)) { if (v.every(isCount)) out[k] = v.reduce((a, b) => a + b, 0); continue; }
    if (v.every((x) => typeof x === 'boolean')) {
      const wantTrue = gates.gates.some((g) => g.metric === k && g.threshold === true);
      out[k] = wantTrue ? v.every(Boolean) : v.some(Boolean);
    } else if (v.every((x) => typeof x === 'number' && Number.isFinite(x))) out[k] = summarize(v)[gates.secondStat?.[k] ?? 'p95'];
  }
  for (const [k, [num, den]] of Object.entries(POOLED)) {
    const n = samples[num]; const d = samples[den];
    if (Array.isArray(n) && Array.isArray(d) && n.length > 0 && n.length === d.length && n.every(isCount) && d.every(isCount) && n.every((x, i) => x <= d[i])) {
      const dSum = d.reduce((a, b) => a + b, 0);
      if (dSum > 0) out[k] = n.reduce((a, b) => a + b, 0) / dSum;
    }
  }
  return out;
}

/** Evaluate every gate id: each of its metrics must be present, well typed and within its threshold. */
export function evaluate({ metrics, gates, waivers = {} }) {
  const hard = new Set(gates.hardMetrics ?? []);
  const fromFile = Object.fromEntries((gates.waivers ?? []).map((w) => [w.gate, w]));
  const all = { ...fromFile, ...waivers };
  const ids = [...new Set(gates.gates.map((g) => g.id))];
  const rows = ids.map((id) => {
    const parts = []; let ok = true; let hardFail = false;
    const entries = gates.gates.filter((g) => g.id === id);
    for (const e of entries) {
      const v = metrics?.[e.metric];
      if (!usable(v, e.op, e.threshold)) { ok = false; parts.push(`missing: ${e.metric}`); if (hard.has(e.metric)) hardFail = true; continue; }
      const p = PASS[e.op](v, e.threshold);
      if (!p) { ok = false; if (hard.has(e.metric)) hardFail = true; }
      parts.push(`${e.metric}=${show(v)}${p ? '' : ' FAIL'}`);
    }
    const row = { id, ok, status: ok ? 'pass' : 'fail', number: parts.join('; '), threshold: entries.map((e) => `${e.metric} ${e.op} ${e.threshold}`).join('; ') };
    const w = all[id];
    if (ok || !w || hardFail) return row;
    if (!w.owner || !w.reason) throw new Error(`waiver for ${id} needs an owner and a reason`);
    return { ...row, ok: true, status: 'waived', waived: { owner: w.owner, reason: w.reason }, number: `WAIVED by ${w.owner}: ${w.reason} (was: ${row.number})` };
  });
  return rows;
}

export const verdict = (rows) => ({ pass: rows.every((r) => r.ok), failing: rows.filter((r) => !r.ok).map((r) => r.id), rows });

export function parseWaivers(argv) {
  const out = {};
  argv.forEach((x, i) => {
    if (x !== '--waive') return;
    const m = /^(G\d-[a-z]+)=([^:]+):(.+)$/s.exec(argv[i + 1] ?? '');
    if (!m) throw new Error(`--waive needs GATE=OWNER:REASON, got "${argv[i + 1] ?? ''}"`);
    out[m[1]] = { owner: m[2].trim(), reason: m[3].trim() };
  });
  return out;
}

export function main(argv = process.argv.slice(2), { log = console.log } = {}) {
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const dir = resolve(arg('--dir') ?? 'out');
  let waivers;
  try { waivers = parseWaivers(argv); } catch (e) { log(e.message); return 2; }
  const gates = loadGates(arg('--gates') ? resolve(arg('--gates')) : undefined);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'verdict.json').sort() : [];
  const metrics = files.reduce((m, f) => ({ ...m, ...(JSON.parse(readFileSync(join(dir, f), 'utf8')).metrics ?? {}) }), {});
  const v = verdict(evaluate({ metrics, gates, waivers }));
  if (existsSync(dir)) writeFileSync(join(dir, 'verdict.json'), `${JSON.stringify(v, null, 2)}\n`);
  for (const r of v.rows) log(`${r.status.toUpperCase().padEnd(6)} ${r.id}: ${r.number}`);
  log(v.pass ? 'release gates: PASS' : `release gates: FAIL (${v.failing.join(', ')})`);
  return v.pass ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main();
