// test/gemini-quota.test.mjs — Antigravity (AGY) plan quota polling via `agy usage --json`.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { noteGeminiModel, quotaReading, fetchGeminiQuota, createGeminiQuotaPoller, _resetGeminiQuotaForTests } from '../src/core/gemini-quota.mjs';
import { createUsagePoller } from '../src/core/usage-limits.mjs';

const T0 = Date.parse('2026-12-12T08:00:00Z');
const SAMPLE = {
  conversation_id: '',
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.96, reset_time: '2026-12-14T11:31:05Z' },
            { id: 'gemini-5h', window: '5h', remaining_fraction: 0.97, reset_time: '2026-12-12T12:34:18Z' },
          ],
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-weekly', window: 'weekly', remaining_fraction: 1 },
            { id: '3p-5h', window: '5h', remaining_fraction: 1 },
          ],
        },
      ],
    },
  },
};

beforeEach(() => _resetGeminiQuotaForTests());

test('quotaReading parses 5h session and weekly buckets, avoids drifting fallback resetsAt, and surfaces tightest group', () => {
  const def = quotaReading(SAMPLE, { now: T0 });
  assert.deepEqual(def, {
    observedAt: T0,
    windows: [
      { kind: 'session', pct: 3, resetsAt: Date.parse('2026-12-12T12:34:18Z') },
      { kind: 'week', pct: 4, resetsAt: Date.parse('2026-12-14T11:31:05Z') },
    ],
  });

  // Untouched group without reset_time must not synthesize moving now+window resetsAt (which would rewrite disk every 60s);
  // it falls back to groups with real reset_time rather than returning drifting timestamps.
  noteGeminiModel('claude-opus-5-5-high');
  const t1 = quotaReading(SAMPLE, { now: T0 });
  const t2 = quotaReading(SAMPLE, { now: T0 + 60_000 });
  assert.deepEqual(t1.windows, t2.windows);

  // When 3P group is exhausted (100%) with a real reset_time while Gemini is low, 100% is never hidden.
  noteGeminiModel('gemini-4-neon-high');
  const mixed = structuredClone(SAMPLE);
  mixed.command.data.groups[1].buckets = [
    { id: '3p-5h', window: '5h', remaining_fraction: 0, reset_time: '2026-12-12T13:00:00Z' },
    { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.8, reset_time: '2026-12-15T00:00:00Z' },
  ];
  const r = quotaReading(mixed, { now: T0 });
  assert.equal(r.windows.find((w) => w.kind === 'session').pct, 100);
  assert.equal(quotaReading({ status: 'SUCCESS' }, { now: T0 }), null);
});

test('fetchGeminiQuota invokes agy usage --json and classifies binary / auth / bad-response failures', async () => {
  const ok = await fetchGeminiQuota({ now: T0, runCli: (cb) => cb(null, JSON.stringify(SAMPLE)) });
  assert.equal(ok.ok, true);
  assert.equal(ok.reading.windows[0].kind, 'session');

  const noBin = await fetchGeminiQuota({ runCli: (cb) => cb(Object.assign(new Error('not found'), { code: 'ENOENT' })) });
  assert.deepEqual(noBin, { ok: false, why: 'no-binary' });

  const noAuth = await fetchGeminiQuota({ runCli: (cb) => cb(new Error('not logged in; run agy login')) });
  assert.deepEqual(noAuth, { ok: false, why: 'no-sign-in' });

  const bad = await fetchGeminiQuota({ runCli: (cb) => cb(null, 'not-json') });
  assert.deepEqual(bad, { ok: false, why: 'bad-response' });

  // agy 1.5.30 signed out: `Error: Please sign in to view account usage.` on its output, exit 1.
  const signedOut = await fetchGeminiQuota({ runCli: (cb) => cb(Object.assign(new Error('Command failed: agy usage --json'), { code: 1 }), 'Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.\n') });
  assert.deepEqual(signedOut, { ok: false, why: 'no-sign-in' });

  // A WORCA_GEMINI_BIN left on the retired Gemini CLI is never run (it would read `usage` as a prompt).
  assert.deepEqual(await fetchGeminiQuota({ env: { WORCA_GEMINI_BIN: '/usr/local/bin/gemini' } }), { ok: false, why: 'retired-binary' });
});

test('createGeminiQuotaPoller records readings under gemini and keeps missing-binary / no-sign-in quiet', async () => {
  const recorded = [];
  const logs = [];
  let result = { ok: true, reading: { observedAt: T0, windows: [{ kind: 'session', pct: 5, resetsAt: T0 + 3600_000 }] } };
  let tickFn = null;
  const poller = createGeminiQuotaPoller({
    run: async () => result,
    record: (engine, r) => recorded.push([engine, r]),
    log: (m) => logs.push(m),
    intervalMs: 60000,
    now: () => T0,
    timers: { setInterval: (fn) => { tickFn = fn; return { unref() {} }; }, clearInterval: () => { tickFn = null; } },
  });
  poller.setPagePresent(true);
  await Promise.resolve();
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0][0], 'gemini');

  result = { ok: false, why: 'no-binary' };
  await tickFn();
  assert.equal(logs.length, 0);

  result = { ok: false, why: 'cli-error' };
  await tickFn();
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Antigravity quota/);
  poller.stop();
});

// Review of PR 1933, finding 4: the Codex rollout read is the same poller, under its own engine and label.
test('createUsagePoller: records under its own engine, logs with its own label, and a null run does nothing', async () => {
  let t = T0;
  let tickFn = null;
  let n = 0;
  const results = [{ ok: true, reading: { observedAt: T0, windows: [] } }, null, { ok: false, why: 'unreadable' }];
  const recorded = [];
  const lines = [];
  const p = createUsagePoller({
    engine: 'codex', label: 'Codex limits',
    run: async () => { n += 1; return results.shift() ?? null; },
    record: (e) => recorded.push(e),
    log: (l) => lines.push(l),
    now: () => t,
    timers: { setInterval: (fn) => { tickFn = fn; return { unref() {} }; }, clearInterval: () => { tickFn = null; } },
  });
  p.setPagePresent(true);
  await Promise.resolve();
  t += 60_000; await tickFn();
  t += 60_000; await tickFn();
  assert.equal(n, 3);
  assert.deepEqual(recorded, ['codex']);
  assert.deepEqual(lines, ['[usage] Codex limits: no reading (unreadable)']);
  p.stop();
});
