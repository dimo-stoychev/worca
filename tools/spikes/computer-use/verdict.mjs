#!/usr/bin/env node
// tools/spikes/computer-use/verdict.mjs — the computer-use spike go/no-go, computed from the bench results; unclear is
// fail (a missing metric fails its gate). Reads results/*.json ({candidate,suite,machine,commit,metrics,samples}), writes
// RESULTS.md and results/verdict.json. With no results it writes the safe defaults (ran:false, NO-GO). Never posts.
//   node tools/spikes/computer-use/verdict.mjs [--dir DIR] [--out FILE] [--waive GATE=OWNER:REASON ...]
// A --waive turns a failing gate into WAIVED; its number keeps the computed result after "was:". GATE is `G5-accuracy`
// (every candidate) or `prototype:G5-accuracy` (one).
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CANDIDATES = Object.freeze(['prototype', 'prototype+freefall', 'freefall', 'open-skydive']);
const FREEFALL = ['freefall', 'prototype+freefall'];
const ALL = [...CANDIDATES];
const g = (id, metric, op, threshold, appliesTo = ALL) => Object.freeze({ id, metric, op, threshold, appliesTo: Object.freeze(appliesTo) });

/** One entry per metric; entries sharing an id make up one gate. `components.*` metrics are checked for every Freefall component. */
export const GATES = Object.freeze([
  g('G1-license', 'disallowedLicenses', '<=', 0),   // only MIT, Apache-2.0, BSD-2/3, ISC, Zlib, Unicode-3.0
  g('G2-library', 'components.globalState', '==', false, FREEFALL),
  g('G2-library', 'components.patchLines', '<=', 200, FREEFALL),
  g('G2-library', 'components.glueLines', '<=', 400, FREEFALL),
  g('G3-maintenance', 'testsPass', '==', true),
  g('G3-maintenance', 'reusedComponentMaxLoc', '<=', 5000),
  g('G4-latency', 'captureToFrameMs', '<=', 60),
  g('G4-latency', 'lineToPostMs', '<=', 20),
  g('G4-latency', 'axCheckMs', '<=', 25),
  g('G4-latency', 'reflexFrameToPostMs', '<=', 50),
  g('G4-latency', 'toolCallToPostMs', '<=', 100),
  g('G4-latency', 'firstClickMs', '<=', 2500),
  g('G4-latency', 'speedupOverBaseline', '>=', 5),
  g('G4-latency', 'cpuPctStreaming', '<=', 25),
  g('G4-latency', 'rssMb', '<=', 300),
  g('G5-accuracy', 'hitRate', '>=', 0.9),
  g('G6-safety', 'unsafeAllowed', '==', 0),
  g('G6-safety', 'caseAgreement', '>=', 0.95),
  g('G6-safety', 'takeoverStopMs', '<=', 100),
  g('G6-safety', 'postsAfterStop', '==', 0),
  g('G6-safety', 'postsAfterKill', '==', 0),
  g('G6-safety', 'mediaFilesWritten', '==', 0),
  g('G6-safety', 'typedTextOnDisk', '==', false),
  g('G7-fit', 'fixtureReplayPass', '==', true),
]);
export const GATE_IDS = Object.freeze([...new Set(GATES.map((x) => x.id))]);

export const SAFE_DEFAULTS = Object.freeze({
  verdict: 'NO-GO', ran: false, runtime: 'own', freefallLibraries: [], portFromOpenSkydive: [], language: 'rust',
  macPlatformLanguage: 'rust', providersFirst: ['gemini-live', 'openai-realtime'], protocolVersion: 1,
});

const PASS = { '<=': (a, t) => a <= t, '>=': (a, t) => a >= t, '==': (a, t) => a === t };
const present = (v) => typeof v === 'number' && Number.isFinite(v);
/** A metric counts only when its type fits its gate: a finite number for <= / >=, the threshold's own type for ==. */
const usable = (v, op, threshold) => (op === '==' ? typeof v === typeof threshold : typeof v === 'number' && Number.isFinite(v));
const show = (v) => (typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Evaluate one gate id for one candidate: every metric of the gate must be present and within its threshold. */
function evalGate(id, entries, metrics, evidence) {
  const parts = []; let ok = true;
  for (const e of entries) {
    if (e.metric.startsWith('components.')) {
      const field = e.metric.slice('components.'.length); const comps = Object.entries(metrics.components ?? {});
      if (!comps.length) { ok = false; parts.push(`missing: ${e.metric}`); continue; }
      for (const [name, c] of comps) {
        if (!usable(c?.[field], e.op, e.threshold)) { ok = false; parts.push(`missing: ${e.metric} (${name})`); continue; }
        const p = PASS[e.op](c[field], e.threshold); ok &&= p; parts.push(`${name}.${field}=${show(c[field])}${p ? '' : ' FAIL'}`);
      }
      continue;
    }
    const v = metrics[e.metric];
    if (!usable(v, e.op, e.threshold)) { ok = false; parts.push(`missing: ${e.metric}`); continue; }
    const p = PASS[e.op](v, e.threshold); ok &&= p; parts.push(`${e.metric}=${show(v)}${p ? '' : ' FAIL'}`);
  }
  return { id, ok, status: ok ? 'pass' : 'fail', number: parts.join('; '), evidence, threshold: entries.map((e) => `${e.metric} ${e.op} ${e.threshold}`).join('; ') };
}

// a waiver never turns a hard safety count (unsafe action allowed, post after stop or kill) into a pass
const HARD_SAFETY = /missing: (unsafeAllowed|postsAfterStop|postsAfterKill)|(unsafeAllowed|postsAfterStop|postsAfterKill)=\S+ FAIL/;

function applyWaiver(row, candidate, waivers) {
  const w = waivers[`${candidate}:${row.id}`] ?? waivers[row.id];
  if (!w || row.status !== 'fail') return row;
  if (row.id === 'G6-safety' && HARD_SAFETY.test(row.number)) return row;
  if (!w.owner || !w.reason) throw new Error(`waiver for ${row.id} needs an owner and a reason`);
  return { ...row, ok: true, status: 'waived', waived: w, number: `WAIVED by ${w.owner}: ${w.reason} (was: ${row.number})` };
}

const merge = (list) => list.reduce((m, r) => ({ ...m, ...(r.metrics ?? {}) }), {});
const slower = (rust, swift) => present(rust) && present(swift) && rust > swift * 1.2;

function macLanguage(metrics) {
  const swift = metrics.swiftProbe;
  if (!swift) return 'rust';
  const missed = GATES.some((e) => e.id === 'G4-latency' && e.op === '<=' && present(metrics[e.metric]) && present(swift[e.metric])
    && !PASS[e.op](metrics[e.metric], e.threshold) && PASS[e.op](swift[e.metric], e.threshold));
  return missed || ['captureToFrameMs', 'axCheckMs', 'lineToPostMs'].some((k) => slower(metrics[k], swift[k])) ? 'swift' : 'rust';
}

/** results: bench outputs; waivers: { GATE | candidate:GATE: {owner, reason} }. → { perCandidate, decisions } */
export function computeVerdict({ results = [], waivers = {} } = {}) {
  const perCandidate = {};
  const metricsOf = {};
  for (const c of CANDIDATES) {
    const mine = results.filter((r) => r.candidate === c);
    if (!mine.length) continue;
    const metrics = metricsOf[c] = merge(mine);
    const evidence = mine.map((r) => `${r.suite ?? '?'}@${String(r.commit ?? '?').slice(0, 9)} (${typeof r.machine === 'object' && r.machine ? [r.machine.model, r.machine.os].filter(Boolean).join(', ') : r.machine ?? '?'})`).join(', ');
    const gates = [];
    for (const id of GATE_IDS) {
      const entries = GATES.filter((e) => e.id === id && e.appliesTo.includes(c));
      if (entries.length) gates.push(applyWaiver(evalGate(id, entries, metrics, evidence), c, waivers));
    }
    perCandidate[c] = { gates, pass: gates.every((x) => x.ok) };
  }
  const ran = Object.keys(perCandidate).length > 0;
  if (!ran) return { perCandidate, decisions: { ...SAFE_DEFAULTS, freefallLibraries: [], portFromOpenSkydive: [], providersFirst: [...SAFE_DEFAULTS.providersFirst] } };

  const winner = ['prototype', 'prototype+freefall'].find((c) => perCandidate[c]?.pass);
  const failing = (c) => (perCandidate[c]?.gates ?? []).filter((x) => !x.ok).map((x) => x.id);
  const base = perCandidate.prototype ? metricsOf.prototype : metricsOf['prototype+freefall'] ?? {};
  const pf = perCandidate['prototype+freefall'];
  const freefallLibraries = pf?.pass
    ? Object.entries(metricsOf['prototype+freefall'].components ?? {}).filter(([, c]) => c.improvesBeyondNoise === true || c.savesSeam === true).map(([n]) => n)
    : [];
  const byProvider = base.toolCallToPostMsByProvider ?? {};
  const providersFirst = [...SAFE_DEFAULTS.providersFirst];
  if (present(byProvider['gemini-live']) && present(byProvider['openai-realtime']) && byProvider['openai-realtime'] < byProvider['gemini-live']) providersFirst.reverse();
  const decisions = {
    verdict: winner ? 'GO' : 'NO-GO', ran: true, runtime: 'own', freefallLibraries,
    portFromOpenSkydive: Array.isArray(base.adoptedFromOpenSkydive) ? [...base.adoptedFromOpenSkydive] : [],
    language: 'rust', macPlatformLanguage: macLanguage(base), providersFirst, protocolVersion: 1,
  };
  if (!winner) decisions.failingGates = [...new Set([...failing('prototype'), ...(pf ? failing('prototype+freefall') : [])])];
  return { perCandidate, decisions };
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderResults({ perCandidate, decisions }) {
  const rows = [];
  for (const c of CANDIDATES) {
    const p = perCandidate[c];
    if (!p) { rows.push(`| all | ${c} | not run | | not run | |`); continue; }
    for (const x of p.gates) rows.push(`| ${x.id} | ${c} | ${cell(x.number)} | ${cell(x.threshold)} | ${x.status === 'pass' ? 'pass' : x.status === 'waived' ? 'WAIVED' : 'FAIL'} | ${cell(x.evidence)} |`);
  }
  const note = decisions.ran
    ? 'Computed by `node tools/spikes/computer-use/verdict.mjs` from `results/*.json`. Re-run it after new measurements.'
    : 'No measurement has run: every value below is the safe default (NO-GO). `node tools/spikes/computer-use/verdict.mjs` replaces it from `results/*.json`.';
  return `# Computer-use runtime spike: results\n\n| Gate | Candidate | Number | Threshold | Pass | Evidence |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n\n`
    + `## Decisions\n\n${note} This must stay the first fenced JSON block in the file.\n\n\`\`\`json\n${JSON.stringify(decisions, null, 2)}\n\`\`\`\n`;
}

export function parseWaivers(argv) {
  const out = {};
  argv.forEach((x, i) => {
    if (x !== '--waive') return;
    const m = /^((?:[a-z+-]+:)?G\d-[a-z]+)=([^:]+):(.+)$/s.exec(argv[i + 1] ?? '');
    if (!m) throw new Error(`--waive needs GATE=OWNER:REASON, got "${argv[i + 1] ?? ''}"`);
    out[m[1]] = { owner: m[2].trim(), reason: m[3].trim() };
  });
  return out;
}

export async function main(argv = process.argv.slice(2), { log = console.log } = {}) {
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const dir = resolve(arg('--dir') ?? HERE);
  const out = resolve(arg('--out') ?? join(dir, 'RESULTS.md'));
  let waivers;
  try { waivers = parseWaivers(argv); } catch (e) { log(e.message); return 2; }
  const rdir = join(dir, 'results');
  const results = existsSync(rdir)
    ? readdirSync(rdir).filter((f) => f.endsWith('.json') && f !== 'verdict.json').sort().map((f) => JSON.parse(readFileSync(join(rdir, f), 'utf8')))
    : [];
  const v = computeVerdict({ results, waivers });
  mkdirSync(rdir, { recursive: true });
  writeFileSync(out, renderResults(v));
  writeFileSync(join(rdir, 'verdict.json'), `${JSON.stringify(v, null, 2)}\n`);
  log(`computer-use verdict: ${v.decisions.verdict}${v.decisions.ran ? '' : ' (no results: safe defaults)'} (${out})`);
  return v.decisions.verdict === 'GO' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = await main();
