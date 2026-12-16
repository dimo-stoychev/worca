// test/computer-use-privacy.test.mjs — the computer-use privacy rules, proved as one suite on a full fake session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWireRuntime } from '../src/core/computer-use/runtime-adapter.mjs';
import { startComputerUse, CuControlError } from '../src/core/computer-use/controller.mjs';
import { compileStartPolicy, computerUsePolicyOf } from '../src/core/computer-use/policy.mjs';
import {
  CU_CREDENTIAL_APPS, CU_GUARDRAIL_DEFAULTS, isValidActionRecord, scrubRecordArgs,
} from '../src/shared/computer-use/control.mjs';
import { createRedactor } from '../src/core/redact.mjs';
import { startFakeCuRuntime } from './helpers/fake-cu-runtime.mjs';

const SECRET = 's'.repeat(32);
const KEY = 'g-secret-key-123456';
const MODEL = 'gemini-live-2.5-flash-native-audio';
const PRIVATE_APP = 'com.example.private';
const TYPED_PRIVATE = 'my-private-diary-entry-xyzzy';
const TYPED_SECURE = 'hunter2-secure-field-value';
const SK = 'sk-abcdefghijklmnopqrstuvwx';
const PERSON_WORDS = 'person-said-purple-elephants';
const QUERY = 'session=abc123&token=zzz';
const FRAGMENT = 'frag-section-9';
const F = (type, data) => ({ type, data });
const tgt = (app) => ({ app: app ? { id: app, name: app } : null, point: null, element: null });
const proposed = (id, kind, args, app) => F('action.proposed', { actionId: id, kind, source: 'model', args, target: tgt(app) });
const allow = (id) => F('action.decision', { actionId: id, verdict: 'allow', by: 'policy' });
const doneF = (id) => F('action.done', { actionId: id, ok: true, axCheck: 'match', durationMs: 5 });
const SCRIPT = [{ after: 'start', send: [
  F('phase', { phase: 'running' }),
  proposed('a1', 'type', { text: TYPED_SECURE, length: TYPED_SECURE.length }, 'com.example.other'),
  allow('a1'), doneF('a1'),
  proposed('a2', 'type', { text: TYPED_PRIVATE, length: TYPED_PRIVATE.length }, PRIVATE_APP),
  allow('a2'), doneF('a2'),
  proposed('a3', 'type', { text: `token ${SK}`, length: 9 + SK.length }, 'com.example.other'),
  allow('a3'), doneF('a3'),
  proposed('a4', 'open-url', { url: `https://example.com/page?${QUERY}#${FRAGMENT}` }, null),
  allow('a4'), doneF('a4'),
  F('log', { level: 'info', message: `using ${KEY}` }),
  F('say', { role: 'person', text: PERSON_WORDS }),
  F('say', { role: 'model', text: `model heard ${KEY}` }),
  F('error', { kind: 'internal', message: `boom ${KEY}`, fatal: false }),
  F('result', { status: 'done', summary: `finished ${KEY}`, actions: { proposed: 4, allowed: 4, confirmed: 0, denied: 0, done: 4, failed: 0 } }),
] }];

const magic = (buf) => (buf.length >= 4 && ((buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
  || (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG')
  || buf.toString('latin1', 0, 4) === 'OggS' || buf.toString('latin1', 0, 4) === 'RIFF'
  || (buf.length >= 8 && buf.toString('latin1', 4, 8) === 'ftyp')));
function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

async function session({ goal = 'open the notes app', script = SCRIPT, guardrail, step } = {}) {
  const rt = await startFakeCuRuntime({ secret: SECRET, script });
  const dir = mkdtempSync(join(tmpdir(), 'cu-priv-'));
  const calls = { launch: 0, attach: 0 };
  const wire = createWireRuntime();
  const runtime = { ...wire, launch: async (o) => { calls.launch += 1; return wire.launch(o); }, attach: async (o) => { calls.attach += 1; return wire.attach(o); } };
  const emitted = []; const logged = []; const audits = []; const booked = [];
  const opts = {
    goal, mode: 'attended', provider: 'gemini-live', model: MODEL, step: step ?? { budgetUsd: 1, app: PRIVATE_APP },
    guardrail: guardrail ?? computerUsePolicyOf({ computerUse: { realDesktop: true } }), setName: 'normal', runId: 'r1', nodeId: 'n1', executionId: 'e1',
    emit: (ev, p) => emitted.push({ ev, p }), log: (x) => logged.push(x), book: (d) => booked.push(d), pipelineDir: null,
    deps: {
      runtime, settings: { realDesktop: true, runtimeBin: null, keys: { 'gemini-live': '${GK}' } }, env: { GK: KEY },
      flagOn: () => true, teamEnabled: () => true, halt: { isHalted: () => false, onHalt: () => () => {} },
      resolveTarget: async () => ({ kind: 'attach', baseUrl: rt.baseUrl, secret: SECRET }), lockFile: join(dir, 'attended.lock'), killAfterMs: 150,
      audit: (line, o) => audits.push({ line, ...o }),
    },
  };
  return { rt, dir, calls, emitted, logged, audits, booked, opts, cleanup: async () => { await rt.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function scan(t, ctrl, out) {
  writeFileSync(join(t.dir, 'live-log.ndjson'), t.logged.map((x) => JSON.stringify(x)).join('\n'));
  writeFileSync(join(t.dir, 'run.json'), JSON.stringify({ computerUse: { snapshot: ctrl.snapshot(), endStatus: out.endStatus, usd: out.usd } }));
  writeFileSync(join(t.dir, 'actions.json'), JSON.stringify(out.records));
  writeFileSync(join(t.dir, 'result.json'), JSON.stringify(out));
  writeFileSync(join(t.dir, 'audit.md'), t.audits.map((a) => a.line).join('\n'));
  const everything = walk(t.dir).map((f) => readFileSync(f)).concat(Buffer.from(JSON.stringify(t.emitted)));
  for (const buf of everything) {
    const s = buf.toString('utf8');
    for (const bad of [KEY, TYPED_PRIVATE, PERSON_WORDS, QUERY, FRAGMENT, SK]) assert.ok(!s.includes(bad), `leaked ${bad}`);
    assert.ok(!/data:[a-z]+\/[a-z0-9.+-]+;base64|[A-Za-z0-9+/]{512,}/.test(s));
  }
  for (const f of walk(t.dir)) assert.equal(magic(readFileSync(f)), false, `${f} holds image or audio bytes`);
}

test('a full session leaks no key, typed private text, person speech, query string or media', async () => {
  const t = await session();
  try {
    const ctrl = await startComputerUse(t.opts);
    const out = await ctrl.done;
    assert.equal(out.endStatus, 'done', JSON.stringify(out.error));
    await scan(t, ctrl, out);
    const byId = Object.fromEntries(out.records.map((r) => [r.actionId, r]));
    assert.deepEqual(byId.a2.args, { length: TYPED_PRIVATE.length, redacted: true });
    assert.deepEqual(byId.a3.args, { length: 9 + SK.length, redacted: true });
    assert.equal(byId.a4.args.url, 'https://example.com/page');
    for (const r of out.records) assert.ok(isValidActionRecord(r));
    const spec = t.rt.rest.find((r) => r.path === '/v1/sessions').body;
    assert.equal(spec.provider.auth.token, KEY);
    assert.equal(spec.judge.auth.token, KEY);
    const specNoAuth = JSON.stringify({ ...spec, provider: { ...spec.provider, auth: null }, judge: { ...spec.judge, auth: null } });
    assert.ok(!specNoAuth.includes(KEY));
    assert.deepEqual(spec.policy.privateApp, { id: PRIVATE_APP });
  } finally { await t.cleanup(); }
});

test('a log frame holding an sk- string fails the session and nothing leaks', async () => {
  const t = await session({ script: [{ after: 'start', send: [F('phase', { phase: 'running' }), F('log', { level: 'info', message: `using ${SK}` }), F('result', { status: 'done', summary: '', actions: { proposed: 0, allowed: 0, confirmed: 0, denied: 0, done: 0, failed: 0 } })] }] });
  try {
    const ctrl = await startComputerUse(t.opts);
    const out = await ctrl.done;
    assert.equal(out.endStatus, 'failed');
    await scan(t, ctrl, out);
  } finally { await t.cleanup(); }
});

test('the redactor over the key applies to every emitted string', () => {
  const r = createRedactor([KEY]);
  assert.equal(r.text(`a ${KEY} b`), 'a [redacted] b');
  assert.deepEqual(r.deep({ nested: [`x${KEY}`] }), { nested: ['x[redacted]'] });
});

test('secure-field type arrives redacted:true and is stored as length only', () => {
  assert.deepEqual(scrubRecordArgs('type', { length: 8, redacted: true }), { length: 8, redacted: true });
  const redact = (t) => (/sk-/.test(t) ? '[x]' : t);
  assert.deepEqual(scrubRecordArgs('type', { text: SK, length: SK.length }, { redact }), { length: SK.length, redacted: true });
  assert.deepEqual(scrubRecordArgs('type', { text: 'hi', length: 2 }, { privateAppId: 'p', appId: 'p' }), { length: 2, redacted: true });
});

test('isValidActionRecord rejects data-URI and base64 strings', () => {
  const base = {
    v: 1, sid: 's', actionId: 'a', n: 0, kind: 'click', source: 'model', app: null, element: null, point: null, args: {},
    verdict: null, decidedBy: null, rule: null, reason: null, review: null, outcome: 'done', axCheck: null, durationMs: null, error: null,
    proposedAt: '2026-01-01T00:00:00Z', endedAt: null,
  };
  assert.ok(isValidActionRecord(base));
  assert.ok(!isValidActionRecord({ ...base, args: { img: 'data:image/png;base64,AAAA' } }));
  assert.ok(!isValidActionRecord({ ...base, args: { img: 'A'.repeat(600) } }));
});

test('every credential app is in the default denyApps and in a compiled policy', () => {
  for (const id of CU_CREDENTIAL_APPS) assert.ok(CU_GUARDRAIL_DEFAULTS.denyApps.includes(id));
  const c = compileStartPolicy({ guardrail: computerUsePolicyOf(null), step: {}, setName: 'normal' });
  for (const id of CU_CREDENTIAL_APPS) assert.ok(c.policy.denyApps.includes(id));
  assert.equal(c.policy.redactSecureFields, true);
});

test('privateAppRequired makes step.app mandatory; step.app becomes policy.privateApp', () => {
  const g = computerUsePolicyOf({ computerUse: { privateAppRequired: true } });
  const no = compileStartPolicy({ guardrail: g, step: {}, setName: 'strict' });
  assert.equal(no.ok, false); assert.equal(no.code, 'privateRequired');
  const yes = compileStartPolicy({ guardrail: g, step: { app: PRIVATE_APP }, setName: 'strict' });
  assert.deepEqual(yes.policy.privateApp, { id: PRIVATE_APP });
});

test('redactSecureFields:true is sent in the start spec', async () => {
  const t = await session({ script: [{ after: 'start', send: [F('result', { status: 'done', summary: '', actions: { proposed: 0, allowed: 0, confirmed: 0, denied: 0, done: 0, failed: 0 } })] }] });
  try {
    const ctrl = await startComputerUse(t.opts);
    await ctrl.done;
    const spec = t.rt.rest.find((r) => r.path === '/v1/sessions').body;
    assert.equal(spec.policy.redactSecureFields, true);
  } finally { await t.cleanup(); }
});

test('a token-shaped goal is refused before launch; a token-shaped steer is refused', async () => {
  const t = await session({ goal: `log in with ${SK}` });
  try {
    await assert.rejects(startComputerUse(t.opts), (e) => e instanceof CuControlError && e.code === 'goalSecret');
    assert.equal(t.calls.launch + t.calls.attach, 0);
    assert.equal(t.rt.rest.filter((r) => r.path === '/v1/sessions').length, 0);
  } finally { await t.cleanup(); }
  const s = await session({ script: [{ after: 'start', send: [F('phase', { phase: 'running' })] }] });
  try {
    const ctrl = await startComputerUse(s.opts);
    assert.throws(() => ctrl.steer(`use ${SK}`, 'me'), (e) => e.code === 'goalSecret');
    await ctrl.stop('test', 'me');
    await ctrl.done;
  } finally { await s.cleanup(); }
});
