// src/core/gemini-quota.mjs — Antigravity (AGY) plan quota for the profile's usage rings.
// Polls `agy usage --json` (5-hour session and weekly buckets per model group) and records the
// reading under the `gemini` engine key in usage-limits.json.
import { execCli } from './engines/exec-cli.mjs';
import { GEMINI_CLI, agyBinOf, isRetiredGeminiBin } from './engines/cli-specs.mjs';
import { toUsagePct, toResetMs, recordUsageReading } from './usage-limits.mjs';

let lastModel = null; // the model the last Antigravity `session` event reported in this process


const WINDOW_KIND = Object.freeze({ '5h': 'session', weekly: 'week', daily: 'day' });

/** Remembers the model an Antigravity session runs (selects Gemini vs Claude/GPT quota group). */
export function noteGeminiModel(model) {
  if (typeof model === 'string' && model) lastModel = model;
}

/** Extract valid windows (real provider reset_time required — never synthesize a drifting clock) from one group. */
function groupWindows(group) {
  const byKind = new Map();
  for (const b of Array.isArray(group?.buckets) ? group.buckets : []) {
    if (!b || typeof b !== 'object') continue;
    const kind = WINDOW_KIND[String(b.window || '').toLowerCase()];
    if (!kind) continue;
    const pct = toUsagePct(b.remaining_fraction, 'fraction-left');
    const resetsAt = toResetMs(b.reset_time);
    if (pct === null || resetsAt === null) continue;
    if (!byKind.has(kind) || byKind.get(kind).pct < pct) byKind.set(kind, { kind, pct, resetsAt });
  }
  return byKind;
}

/** Parse an `agy usage --json` response body into a usage-limits store reading, or null.
 *  Combines all quota groups by keeping the highest usage pct per window kind (so an exhausted 3P Claude/GPT
 *  group is never hidden behind a lightly-used Gemini group, and untouched 0% buckets without reset_time never
 *  synthesize drifting timestamps). When two groups tie on pct for a window, the last-used model's group wins. */
export function quotaReading(body, { model = lastModel, now = Date.now() } = {}) {
  const groups = (Array.isArray(body?.command?.data?.groups) ? body.command.data.groups : []).filter((g) => g && typeof g === 'object');
  if (!groups.length) return null;
  const preferredRe = typeof model === 'string' && model
    ? (/^(claude-|gpt-)/i.test(model) ? /claude|gpt/i : /gemini/i)
    : null;
  const byKind = new Map();
  for (const g of groups) {
    const preferred = !!(preferredRe && preferredRe.test(String(g.name || '')));
    for (const [kind, w] of groupWindows(g)) {
      const cur = byKind.get(kind);
      if (!cur || w.pct > cur.pct || (w.pct === cur.pct && preferred && !cur.preferred)) {
        byKind.set(kind, { ...w, preferred });
      }
    }
  }
  const windows = ['session', 'week', 'day']
    .filter((k) => byKind.has(k))
    .map((k) => { const { kind, pct, resetsAt } = byKind.get(k); return { kind, pct, resetsAt }; });
  return windows.length ? { observedAt: now, windows } : null;
}

/** One quota call via `agy usage --json`. Never rejects: `{ ok: true, reading }` or `{ ok: false, why }`. */
export function fetchGeminiQuota({ env = process.env, bin = agyBinOf(env), now = Date.now(), timeoutMs = 15000, runCli = null } = {}) {
  const invoke = runCli || ((cb) => execCli(GEMINI_CLI, bin, ['usage', '--json'], { timeout: timeoutMs, env: { ...process.env, ...env } }, cb));
  if (!runCli && isRetiredGeminiBin(bin)) return Promise.resolve({ ok: false, why: 'retired-binary' });
  return new Promise((resolve) => {
    invoke((err, stdout) => {
      if (err) {
        if (/^(ENOENT|EACCES|EINVAL)$/.test(String(err.code))) { resolve({ ok: false, why: 'no-binary' }); return; }
        const msg = `${String(err.message || '')}\n${String(stdout || '')}`;
        if (/not (?:logged|signed) in|unauthenticated|agy login|please sign in/i.test(msg)) { resolve({ ok: false, why: 'no-sign-in' }); return; }
        resolve({ ok: false, why: 'cli-error' });
        return;
      }
      let body;
      try { body = JSON.parse(String(stdout || '').trim()); } catch { resolve({ ok: false, why: 'bad-response' }); return; }
      const reading = quotaReading(body, { now });
      resolve(reading ? { ok: true, reading } : { ok: false, why: 'bad-response' });
    });
  });
}

/**
 * The server's one Antigravity (AGY) quota poller: every `intervalMs` while a Worca page is open, one call in flight;
 * a page opening calls at once only when the last call is `intervalMs` old. A failure records nothing and logs once
 * per change of `why`; missing binary or no sign-in stays quiet.
 */
export function createGeminiQuotaPoller({ run = fetchGeminiQuota, record = recordUsageReading, log = () => {}, intervalMs = 60000,
  now = Date.now, timers = globalThis } = {}) {
  let present = false;
  let timer = null;
  let inFlight = false;
  let lastCallAt = -Infinity;
  let lastWhy = null;
  async function tick() {
    if (!present || inFlight) return;
    inFlight = true;
    lastCallAt = now();
    try {
      const r = await run();
      if (r?.ok) { lastWhy = null; record('gemini', r.reading); }
      else if (r?.why && r.why !== lastWhy) {
        lastWhy = r.why;
        if (r.why !== 'no-sign-in' && r.why !== 'no-binary') log(`[usage] Antigravity quota: no reading (${r.why})`);
      }
    } catch { /* a display figure: never into the server */ }
    finally { inFlight = false; }
  }
  return {
    setPagePresent(on) {
      if (on && !present) {
        present = true;
        if (now() - lastCallAt >= intervalMs) tick();
        timer = timers.setInterval(tick, intervalMs);
        timer?.unref?.();
      } else if (!on && present) {
        present = false;
        if (timer !== null) timers.clearInterval(timer);
        timer = null;
      }
    },
    stop() { this.setPagePresent(false); },
  };
}

export function _resetGeminiQuotaForTests() { lastModel = null; }
