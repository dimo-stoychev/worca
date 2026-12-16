// test/ui-project-settings-view-source-branch.test.mjs — the project Settings row "Chat runs: source branch" with its
// Fixed branch select: hidden until Fixed branch, one line, and the PATCH carries the mode and the branch together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountProjectSettings } from '../ui/public/project-settings-view.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const ID = 'chat.sourceBranch'; const FIXED = 'chat.sourceBranchFixed';
const VIEW = { own: {}, effective: {}, layers: { [ID]: { default: 'current' } }, roles: [] };
const BRANCHES = { branches: ['main', 'release/x'], current: 'main', remote: { name: 'origin', branches: [] } };

async function harness(view = VIEW) {
  const { window } = new JSDOM('<!doctype html><div id="host"></div>');
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    calls.push({ url: String(url), method, body: opts.body ? JSON.parse(opts.body) : null });
    let body = { models: [] };
    if (String(url).startsWith('/api/branches')) body = BRANCHES;
    else if (String(url).includes('/settings')) body = method === 'PATCH' ? view : view;
    return { ok: true, status: 200, json: async () => body };
  };
  const host = window.document.getElementById('host');
  mountProjectSettings(host, { projectKey: 'proj-1', projectDir: '/repos/proj', fetchFn });
  for (let i = 0; i < 6; i++) await tick();
  return { window, host, calls };
}
const row = (host) => host.querySelector(`[data-setting="${ID}"]`);
const save = async (host) => { host.querySelector('.pd-settings-card[data-card="ask"] .pd-settings-save').click(); for (let i = 0; i < 4; i++) await tick(); };
const change = (window, el, value) => { el.value = value; el.dispatchEvent(new window.Event('change', { bubbles: true })); };

test('the branch select shares the mode select line and shows only while Fixed branch is picked', async () => {
  const { window, host } = await harness();
  const line = row(host).querySelector('.drow-control');
  assert.equal(row(host).querySelectorAll('.drow-control').length, 1, 'one line');
  const wrap = line.querySelector('select[aria-label="Fixed branch"]').closest('.select-wrap');
  assert.equal(wrap.hidden, true);
  change(window, line.querySelector('.inherit-input'), 'fixed');
  assert.equal(wrap.hidden, false);
  change(window, line.querySelector('.inherit-input'), 'decide');
  assert.equal(wrap.hidden, true);
});

test('picking Fixed branch and a branch PATCHes both ids in one request; Clear PATCHes null for the mode only', async () => {
  const { window, host, calls } = await harness();
  const mode = row(host).querySelector('.inherit-input');
  const branchCalls = () => calls.filter((c) => c.url.startsWith('/api/branches')).length;
  assert.equal(branchCalls(), 0, 'the branch list is not asked for while another mode is picked');
  change(window, mode, 'fixed');
  await tick(); await tick();
  assert.equal(branchCalls(), 1);
  await save(host);
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0, 'Fixed branch with no branch picked is not sent');
  assert.match(host.querySelector('.pd-settings-card[data-card="ask"]').textContent, /Pick a branch for Fixed branch\./);
  change(window, row(host).querySelector('select[aria-label="Fixed branch"]'), 'release/x');
  await save(host);
  assert.deepEqual(calls.filter((c) => c.method === 'PATCH').at(-1).body, { [ID]: 'fixed', [FIXED]: 'release/x' });
  row(host).querySelector('.inherit-clear').click();
  assert.equal(row(host).querySelector('select[aria-label="Fixed branch"]').closest('.select-wrap').hidden, true);
  await save(host);
  assert.deepEqual(calls.filter((c) => c.method === 'PATCH').at(-1).body, { [ID]: null });
});

test('a stored Fixed branch shows its branch; saving without Fixed picked sends no branch', async () => {
  const stored = { ...VIEW, own: { [ID]: 'fixed', [FIXED]: 'release/x' }, layers: { [ID]: { project: 'fixed', default: 'current' } } };
  const { window, host, calls } = await harness(stored);
  const pick = row(host).querySelector('select[aria-label="Fixed branch"]');
  assert.equal(pick.value, 'release/x');
  assert.equal(pick.closest('.select-wrap').hidden, false);
  change(window, row(host).querySelector('.inherit-input'), 'require');
  await save(host);
  assert.deepEqual(calls.filter((c) => c.method === 'PATCH').at(-1).body, { [ID]: 'require' });
});
