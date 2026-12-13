// test/ui-pr-auto-view.test.mjs — ui/public/pr-auto-view.mjs: the New run form's PR fields (only a changed value is sent),
// the run's saved policy the run page's route reads (run page restyle run 08, C8), the Workspace page's setting and the
// Schedules row text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { prFormState, prBodyOf, mountWorkspacePrSetting, createRunPrFields, prRowText, knownPrExempt, loadRunPrAuto, knownPrAuto, prAutoOutcome } from '../ui/public/pr-auto-view.mjs';
import * as PR_AUTO from '../src/shared/pr-auto.mjs';

// The server still answers `slices` until plan 08, 08-8b; the form reads `open` only.
const PROJECT = { pr: { scope: 'project', open: { value: 'draft', source: 'project' }, slices: { value: 'each', source: 'default' } } };
const WORKSPACE = { pr: { scope: 'workspace', open: { value: 'none', source: 'team' }, slices: null } };
const tick = () => new Promise((r) => setTimeout(r, 0));
const dom = (html = '') => new JSDOM(`<!doctype html><body>${html}</body>`).window;

test('prFormState: a preset value has source run; the form has no slices (08-7b)', () => {
  assert.deepEqual(prFormState(PROJECT), { open: { value: 'draft', source: 'project' } });
  assert.deepEqual(prFormState(PROJECT, { open: 'ready', slices: 'one' }), { open: { value: 'ready', source: 'run' } });
  assert.deepEqual(prFormState(WORKSPACE, { open: 'ready' }), { open: { value: 'ready', source: 'run' } });
  assert.deepEqual(prFormState(null), { open: { value: 'none', source: 'default' } });
});

test('prBodyOf sends only a changed open, never slices', () => {
  assert.equal(prBodyOf({ open: 'draft' }, PROJECT), undefined);
  assert.deepEqual(prBodyOf({ open: 'ready' }, PROJECT), { open: 'ready' });
  assert.equal(prBodyOf({ open: 'draft', slices: 'one' }, PROJECT), undefined, '08-7b: slices is never sent');
  assert.equal(prBodyOf({ open: 'ready' }, null), undefined, 'no defaults read: nothing is sent');
});

const flat = (n) => (n.nodeType === 3 ? n.data : [...n.childNodes].map(flat).join(n.tagName === 'A' || n.tagName === 'SPAN' ? '' : ' '));
const text = (el) => flat(el).replace(/\s+/g, ' ').trim();

// ---- A stored outcome keeps its old reason; only the display says it in the new words (R-arch-6) ----
const OLD_REASON = 'small runs ship a PR per run';

test('a member\'s saved decision reads From the run sequence, and its waiting outcome keeps the sequence\'s words', () => {
  const seq = { id: 'seq_0123456789ab', title: 'Team accounts', position: 2, total: 4 };
  assert.equal(PR_AUTO.prSourceText('sequence'), 'From the run sequence');
  const waiting = { open: 'draft', slices: null, source: { open: 'sequence' }, readOnly: true, sequence: seq,
    outcome: { status: 'waiting', final: false, reason: PR_AUTO.PR_SEQUENCE_WAITING } };
  assert.deepEqual(prAutoOutcome(waiting), { status: 'waiting', reason: PR_AUTO.PR_SEQUENCE_WAITING });
  // 08-7b: a stored Shaper slice's feature outcome is not read: its own outcome is the one shown.
  const slice = { open: 'draft', slices: 'one', source: { open: 'team' }, feature: { id: 'f1', source: { open: 'team' }, outcome: { status: 'opened', urls: ['u'] } }, outcome: { status: 'waiting' } };
  assert.deepEqual(prAutoOutcome(slice), { status: 'waiting', reason: '' });
  const opened = { open: 'ready', source: { open: 'sequence' }, sequence: seq, outcome: { status: 'opened', final: true, urls: ['https://github.com/o/r/pull/9'] } };
  assert.deepEqual(prAutoOutcome(opened), { status: 'opened', reason: '' });
});

test('a stored skipped outcome keeps its stored reason (08-7b; the old Shaper\'s flag left in 08-12a), and the record is not rewritten', () => {
  for (const status of ['skipped', 'failed', 'blocked']) {
    const prAuto = { open: 'ready', slices: 'each', source: { open: 'run' }, outcome: { status, reason: OLD_REASON, final: true } };
    const stored = Object.freeze(structuredClone(prAuto));
    assert.deepEqual(prAutoOutcome(prAuto), { status, reason: OLD_REASON }, status);
    assert.deepEqual(prAuto, stored, 'the record is not rewritten');
  }
});

test('prAutoOutcome: the outcome the route shows is the run\'s own; null with none', () => {
  assert.equal(prAutoOutcome(null), null);
  assert.equal(prAutoOutcome(undefined), null);
  assert.equal(prAutoOutcome({ open: 'ready', source: { open: 'run' } }), null, 'no outcome yet');
  assert.deepEqual(prAutoOutcome({ open: 'ready', outcome: { status: 'failed', reason: 'gh failed', final: true } }), { status: 'failed', reason: 'gh failed' });
  assert.deepEqual(prAutoOutcome({ open: 'draft', outcome: { status: 'waiting' } }), { status: 'waiting', reason: '' }, 'no stored reason: none');
  // 08-7b: a stored one-PR Shaper slice's feature outcome is never read: its own outcome is the one shown.
  const slice = { open: 'draft', slices: 'one', feature: { source: { open: 'team' }, outcome: { status: 'blocked', reason: 'two left' } }, outcome: { status: 'waiting' } };
  assert.deepEqual(prAutoOutcome(slice), { status: 'waiting', reason: '' });
});

/** GET /api/pipelines/:id/pr-auto: `box.answer`, after `box.hold` when set; `box.fail` answers a failed read. */
const prAutoFetch = (box) => async (url) => {
  box.calls.push(url);
  if (box.hold) await box.hold;
  if (box.fail) return { ok: false };
  return { ok: true, json: async () => ({ prAuto: box.answer }) };
};

test('loadRunPrAuto fetches once, shares one fetch between two calls in flight and keeps a final answer', async () => {
  const final = { open: 'draft', slices: null, source: { open: 'project' }, outcome: { status: 'opened', urls: ['u'], final: true } };
  let release;
  const box = { calls: [], answer: final, hold: new Promise((r) => { release = r; }) };
  const opts = { fetchFn: prAutoFetch(box), now: () => 1000 };
  const a = loadRunPrAuto('lra00001', 'done', opts);
  const b = loadRunPrAuto('lra00001', 'done', opts);
  assert.equal(b, a, 'a second call while one is out gets the same promise');
  release();
  assert.deepEqual(await a, final);
  assert.deepEqual(box.calls, ['/api/pipelines/lra00001/pr-auto']);
  assert.deepEqual(await loadRunPrAuto('lra00001', 'done', { ...opts, now: () => 10_000_000 }), final, 'a final answer is kept');
  assert.equal(box.calls.length, 1);
  assert.equal(await loadRunPrAuto('', 'done', opts), undefined, 'no id: nothing to ask');
});

test('loadRunPrAuto re-asks a non-final answer after 4 s; a failed fetch resolves undefined and the cache keeps its answer', async () => {
  const waiting = { open: 'draft', slices: 'one', source: { open: 'feature' }, feature: { id: 'f1', source: { open: 'team' } }, outcome: { status: 'waiting', final: true } };
  const box = { calls: [], answer: waiting };
  let clock = 1000;
  const opts = { fetchFn: prAutoFetch(box), now: () => clock };
  assert.deepEqual(await loadRunPrAuto('lra00002', 'done', opts), waiting);
  clock += 1000;
  assert.deepEqual(await loadRunPrAuto('lra00002', 'done', opts), waiting);
  assert.equal(box.calls.length, 1, 'inside 4 s the answer is reused');
  clock += 4000;
  box.fail = true;
  assert.equal(await loadRunPrAuto('lra00002', 'done', opts), undefined, 'a failed read');
  assert.equal(box.calls.length, 2, 'past 4 s a waiting answer is asked again');
  assert.deepEqual(knownPrAuto('lra00002'), waiting, 'the cache keeps what it had');
  box.fail = false;
  box.answer = null;
  assert.equal(await loadRunPrAuto('lra00002', 'done', opts), null, 'no saved decision (a run from before v86)');
  assert.equal(knownPrAuto('lra00002'), null);
  assert.equal(await loadRunPrAuto('lra00003', 'done', { fetchFn: async () => { throw new Error('offline'); } }), undefined, 'a thrown fetch');
  assert.equal(knownPrAuto('lra00003'), undefined);
});

test('knownPrAuto: undefined before any answer, then the newest answer of the run whatever its status', async () => {
  assert.equal(knownPrAuto('kpa00001'), undefined);
  let clock = 1000;
  const ask = (status, answer) => loadRunPrAuto('kpa00001', status, { fetchFn: async () => ({ ok: true, json: async () => ({ prAuto: answer }) }), now: () => clock });
  const live = { open: 'ready', source: { open: 'default' } };
  await ask('running', live);
  assert.deepEqual(knownPrAuto('kpa00001'), live);
  const done = { ...live, outcome: { status: 'failed', reason: 'gh failed', final: false } };
  clock += 10;
  await ask('done', done);
  assert.deepEqual(knownPrAuto('kpa00001'), done, 'the later status\'s answer');
  // The running key is asked again: a re-set keeps its first place in the Map, and its answer was asked last.
  const again = { ...live, open: 'draft' };
  clock += 5000;
  await ask('running', again);
  assert.deepEqual(knownPrAuto('kpa00001'), again, 'the answer asked last, never by the Map\'s order');
  assert.equal(knownPrAuto('kpa0000'), undefined, 'another id never matches by prefix');
  assert.equal(knownPrAuto(''), undefined);
});

test('knownPrAuto: an older read that lands after a newer one never replaces it, and the newer terminal answer is kept', async () => {
  const live = { open: 'ready', source: { open: 'default' } };
  const done = { ...live, outcome: { status: 'opened', urls: ['u'], final: true } };
  let releaseRunning;
  let releaseDone;
  const running = { calls: [], answer: live, hold: new Promise((r) => { releaseRunning = r; }) };
  const finished = { calls: [], answer: done, hold: new Promise((r) => { releaseDone = r; }) };
  let clock = 1000;
  const a = loadRunPrAuto('kpa00002', 'running', { fetchFn: prAutoFetch(running), now: () => clock });
  const b = loadRunPrAuto('kpa00002', 'done', { fetchFn: prAutoFetch(finished), now: () => clock });
  clock += 10;
  releaseDone();
  assert.deepEqual(await b, done);
  assert.deepEqual(knownPrAuto('kpa00002'), done);
  clock += 10;
  releaseRunning();
  assert.deepEqual(await a, live, 'the older read still resolves its own answer');
  assert.deepEqual(knownPrAuto('kpa00002'), done, 'the answer asked last stays the run\'s answer');
  clock += 60_000;
  assert.deepEqual(await loadRunPrAuto('kpa00002', 'done', { fetchFn: prAutoFetch(finished), now: () => clock }), done);
  assert.equal(finished.calls.length, 1, 'the terminal answer is kept, never asked again');
  assert.deepEqual(knownPrAuto('kpa00002'), done);
});

test('loadRunPrAuto: the run\'s own outcome decides when an answer is terminal; a stored slice\'s feature outcome is never read', async () => {
  const waiting = { open: 'draft', source: { open: 'run' }, outcome: { status: 'waiting', final: true } };
  const opened = { ...waiting, outcome: { status: 'opened', final: true, urls: ['https://github.com/o/r/pull/9'] } };
  const notFinal = { ...waiting, outcome: { status: 'failed', reason: 'gh failed', final: false } };
  const box = { calls: [], answer: waiting };
  let clock = 1000;
  const opts = { fetchFn: prAutoFetch(box), now: () => clock };
  assert.deepEqual(await loadRunPrAuto('lra00010', 'done', opts), waiting);
  clock += 1000;
  await loadRunPrAuto('lra00010', 'done', opts);
  assert.equal(box.calls.length, 1, 'inside 4 s the answer is reused');
  box.answer = opened;
  clock += 5000;
  assert.deepEqual(await loadRunPrAuto('lra00010', 'done', opts), opened, 'a waiting run is asked again');
  assert.equal(box.calls.length, 2);
  clock += 60_000;
  assert.deepEqual(await loadRunPrAuto('lra00010', 'done', opts), opened);
  assert.equal(box.calls.length, 2, 'an opened outcome is terminal');
  box.answer = notFinal;
  assert.deepEqual(await loadRunPrAuto('lra00011', 'done', opts), notFinal);
  box.answer = opened;
  clock += 5000;
  assert.deepEqual(await loadRunPrAuto('lra00011', 'done', opts), opened, 'a failure that is not final is asked again');
  assert.equal(box.calls.length, 4);
  // 08-7b: a stored one-PR Shaper slice whose feature opened is not terminal on that: its own waiting outcome is asked again.
  const slice = { open: 'draft', slices: 'one', source: { open: 'feature' }, feature: { id: 'f1', source: { open: 'team' }, outcome: { status: 'opened', urls: ['u'] } }, outcome: { status: 'waiting', final: true } };
  box.answer = slice;
  assert.deepEqual(await loadRunPrAuto('lra00012', 'done', opts), slice);
  clock += 5000;
  await loadRunPrAuto('lra00012', 'done', opts);
  assert.equal(box.calls.length, 6, 'not terminal');
});

test('knownPrExempt: a fetched exempt answer is known for the run whatever its status', async () => {
  assert.equal(knownPrExempt('ver00001'), null);
  await loadRunPrAuto('ver00001', 'running', { fetchFn: async () => ({ ok: true, json: async () => ({ prAuto: { exempt: 'verify' } }) }) });
  assert.equal(knownPrExempt('ver00001'), 'verify');
  assert.equal(knownPrExempt('ver0000'), null, 'another id never matches by prefix');
  assert.equal(knownPrExempt('lra00001'), null, 'an answer without an exemption');
});

test('mountWorkspacePrSetting: shows the source; PATCH and clear', async () => {
  const w = dom('<section id="h"></section>');
  const host = w.document.getElementById('h');
  const calls = [];
  let own = {};
  const view = () => ({ own, effective: { 'pr.open': own['pr.open'] ? { value: own['pr.open'], source: 'workspace' } : { value: 'draft', source: 'team' } }, team: { 'pr.open': 'draft' } });
  const fetchFn = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    if (opts.method === 'PATCH') {
      const b = JSON.parse(opts.body);
      if (b['pr.open'] === 'bogus') return { ok: false, status: 400, json: async () => ({ error: 'pr.open must be one of none | draft | ready' }) };
      if (b['pr.open']) own = { 'pr.open': b['pr.open'] }; else own = {};
    }
    return { ok: true, status: 200, json: async () => view() };
  };
  await mountWorkspacePrSetting(host, { workspaceId: 'wks-a-00000001', fetchFn });
  assert.equal(calls[0].url, '/api/workspaces/wks-a-00000001/settings');
  assert.equal(text(host.querySelector('.hint')), 'Now: Create a draft PR (Team default)');
  const select = host.querySelector('select');
  assert.deepEqual([...select.options].map((o) => [o.value, o.textContent]), [['', 'Use team policy / Worca default'], ['none', "Don't create a PR"], ['draft', 'Create a draft PR'], ['ready', 'Create a PR ready for review']]);
  assert.equal(select.value, '');
  select.value = 'ready';
  host.querySelector('button').click();
  await tick(); await tick();
  assert.deepEqual(calls.at(-1), { url: '/api/workspaces/wks-a-00000001/settings', method: 'PATCH', body: { 'pr.open': 'ready' } });
  assert.equal(text(host.querySelector('.hint')), 'Now: Create a PR ready for review (Workspace setting)');
  assert.equal(host.querySelector('select').value, 'ready');
  host.querySelector('select').value = '';
  host.querySelector('button').click();
  await tick(); await tick();
  assert.deepEqual(calls.at(-1).body, { 'pr.open': null }, 'the empty choice clears it');
  assert.equal(text(host.querySelector('.hint')), 'Now: Create a draft PR (Team default)');
});

test('mountWorkspacePrSetting: a refusal is a card alert and keeps the pick', async () => {
  const w = dom('<section id="h"></section>');
  const host = w.document.getElementById('h');
  const fetchFn = async (url, opts = {}) => (opts.method === 'PATCH'
    ? { ok: false, status: 400, json: async () => ({ error: 'pr.open must be one of none | draft | ready' }) }
    : { ok: true, status: 200, json: async () => ({ own: {}, effective: { 'pr.open': { value: 'none', source: 'default' } }, team: { 'pr.open': null } }) });
  await mountWorkspacePrSetting(host, { workspaceId: 'wks-a-00000001', fetchFn });
  host.querySelector('select').value = 'draft';
  host.querySelector('button').click();
  await tick(); await tick();
  assert.match(text(host.querySelector('.card-alert')), /Not saved.*pr\.open must be one of none \| draft \| ready/);
  assert.equal(host.querySelector('select').value, 'draft');
});

const FORM = '<div id="pr-open-row" hidden><select id="prOpen"></select><small id="prOpenSource"></small></div>';

test('createRunPrFields: prefilled from the scope with its source; only a change is sent', async () => {
  const w = dom(FORM);
  const d = w.document;
  let target = { kind: 'project', projectDir: '/p', workspaceId: '' };
  const urls = [];
  const fetchFn = async (url) => { urls.push(url); return { ok: true, json: async () => (url.includes('workspaceId') ? WORKSPACE : PROJECT) }; };
  let changed = 0;
  const f = createRunPrFields({ doc: d, getTarget: () => target, fetchFn, onChange: () => { changed++; } });
  await f.refresh();
  assert.equal(urls[0], '/api/run-defaults?projectDir=%2Fp');
  assert.deepEqual([d.getElementById('prOpen').value, d.getElementById('prOpenSource').textContent], ['draft', 'Project setting']);
  assert.equal(d.getElementById('pr-open-row').hidden, false);
  assert.equal(f.body(), undefined, 'untouched: nothing is sent');
  const open = d.getElementById('prOpen');
  open.value = 'ready';
  open.dispatchEvent(new w.Event('change'));
  assert.equal(changed, 1);
  assert.equal(d.getElementById('prOpenSource').textContent, 'This run only');
  assert.deepEqual(f.body(), { open: 'ready' });
  open.value = 'draft';
  open.dispatchEvent(new w.Event('change'));
  assert.equal(d.getElementById('prOpenSource').textContent, 'Project setting', 'back to the setting: nothing is sent');
  assert.equal(f.body(), undefined);
  target = { kind: 'workspace', projectDir: '', workspaceId: 'wks-a-00000001' };
  await f.refresh();
  assert.equal(urls[1], '/api/run-defaults?workspaceId=wks-a-00000001');
  assert.deepEqual([d.getElementById('prOpen').value, d.getElementById('prOpenSource').textContent], ['none', 'Team default'], 'a new target drops the old picks');
  assert.equal(f.body(), undefined);
  target = { kind: 'none', projectDir: '', workspaceId: '' };
  await f.refresh();
  assert.equal(d.getElementById('pr-open-row').hidden, true);
  assert.equal(f.body(), undefined);
});

test('createRunPrFields: a preset lays its values over the scope (source run) and they are sent; leaving it restores the scope', async () => {
  const w = dom(FORM);
  const d = w.document;
  const f = createRunPrFields({ doc: d, getTarget: () => ({ kind: 'project', projectDir: '/p', workspaceId: '' }), fetchFn: async () => ({ ok: true, json: async () => PROJECT }) });
  f.apply({ open: 'ready', slices: 'one' });
  await f.refresh();
  assert.deepEqual([d.getElementById('prOpen').value, d.getElementById('prOpenSource').textContent], ['ready', 'This run']);
  assert.deepEqual(f.body(), { open: 'ready' }, '08-7b: never slices');
  f.apply(null);
  assert.deepEqual([d.getElementById('prOpen').value, f.body()], ['draft', undefined]);
});

test('createRunPrFields: a stale answer is dropped; a failed read hides the fields and sends nothing', async () => {
  const w = dom(FORM);
  const d = w.document;
  let release;
  const slow = new Promise((r) => { release = r; });
  let n = 0;
  const fetchFn = async () => { n++; if (n === 1) await slow; return n === 1 ? { ok: true, json: async () => PROJECT } : { ok: false, json: async () => null }; };
  const f = createRunPrFields({ doc: d, getTarget: () => ({ kind: 'project', projectDir: '/p', workspaceId: '' }), fetchFn });
  const first = f.refresh();
  await f.refresh();
  release();
  await first;
  assert.equal(d.getElementById('pr-open-row').hidden, true, 'the later (failed) read wins');
  assert.equal(f.body(), undefined);
});

test('createRunPrFields: a workspace target with no id yet reads nothing, and the restored id refreshes the row', async () => {
  const w = dom(FORM);
  const d = w.document;
  let target = { kind: 'workspace', projectDir: '', workspaceId: '' };
  const urls = [];
  const f = createRunPrFields({ doc: d, getTarget: () => target, fetchFn: async (url) => { urls.push(url); return { ok: true, json: async () => ({ pr: { scope: 'workspace', open: { value: 'draft', source: 'workspace' }, slices: null } }) }; } });
  await f.refresh();
  assert.deepEqual(urls, [], 'no request without a workspace id');
  assert.equal(d.getElementById('pr-open-row').hidden, true);
  assert.equal(f.body(), undefined);
  target = { kind: 'workspace', projectDir: '', workspaceId: 'wks-a-00000001' };
  await f.refresh();
  assert.deepEqual(urls, ['/api/run-defaults?workspaceId=wks-a-00000001']);
  assert.equal(d.getElementById('pr-open-row').hidden, false);
  assert.equal(d.getElementById('prOpen').value, 'draft');
});

test('createRunPrFields: a preset\'s values are still sent when the scope read failed', async () => {
  const w = dom(FORM);
  const f = createRunPrFields({ doc: w.document, getTarget: () => ({ kind: 'project', projectDir: '/p', workspaceId: '' }), fetchFn: async () => ({ ok: false }) });
  f.apply({ open: 'ready', slices: 'one', junk: 1 });
  await f.refresh();
  assert.deepEqual(f.body(), { open: 'ready' });
});

test('prRowText for the Schedules details: the open value alone (08-7b)', () => {
  assert.equal(prRowText({ open: 'draft', slices: 'one' }), 'Create a draft PR');
  assert.equal(prRowText({ open: null, slices: 'each' }), '');
  assert.equal(prRowText(undefined), '');
});
