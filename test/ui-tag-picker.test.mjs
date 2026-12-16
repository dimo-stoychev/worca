import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { openTagPicker, openTagFilter } from '../ui/public/tag-picker.mjs';
import { tagGroups, filterGroups } from '../src/shared/tag-groups.mjs';

const dims = [{ key: 'team', label: 'Team', values: ['web', 'api'], required: true }, { key: 'client', label: 'Client', values: [], required: false }];
const vocab = { keys: [{ key: 'client' }], values: { client: [{ value: 'acme' }, { value: 'globex' }] } };

function setup({ runTags = ['client:acme'], labels = { known: ['hot', 'cold'], chosen: ['hot'] }, setKey, setLabel, focusKey } = {}) {
  const { window } = new JSDOM('<!doctype html><button id="a" aria-haspopup="dialog">T</button><p id="o">x</p>');
  const doc = window.document;
  const calls = { key: [], label: [] };
  const p = openTagPicker({
    doc, anchor: doc.getElementById('a'), groups: tagGroups({ dims, vocab, runTags }), labels, focusKey,
    onSetKey: setKey || ((c) => { calls.key.push(c); return Promise.resolve(); }),
    onToggleLabel: setLabel || ((l, on) => { calls.label.push([l, on]); return Promise.resolve(); }),
  });
  const type = (t) => { const q = p.el.querySelector('.lp-search'); q.value = t; q.dispatchEvent(new window.Event('input')); };
  const key = (target, k) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true }));
  return { window, doc, p, calls, type, key, q: (s) => p.el.querySelector(s), qa: (s) => [...p.el.querySelectorAll(s)] };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('groups: open and closed, current value at a closed head; radios', () => {
  const f = setup({ runTags: ['client:acme'] });
  const heads = f.qa('.tg-head');
  assert.deepEqual(heads.map((h) => h.dataset.key), ['team', 'client']);
  assert.deepEqual(heads.map((h) => h.getAttribute('aria-expanded')), ['true', 'true']);   // team required+missing, client has value
  assert.ok(f.q('.tg-head[data-key=team] .tag-dim-req'));
  assert.deepEqual(f.qa('.tg-val[data-key=team]').map((r) => r.getAttribute('role')), ['radio', 'radio']);
  assert.equal(f.q('.tg-val[data-key=client][data-value=acme]').getAttribute('aria-checked'), 'true');
  f.q('.tg-head[data-key=client]').click();
  assert.equal(f.q('.tg-head[data-key=client]').getAttribute('aria-expanded'), 'false');
  assert.equal(f.q('.tg-head[data-key=client] .tg-current').textContent, 'acme');
});

test('choosing a value sends set; the current one sends remove', async () => {
  const f = setup();
  f.q('.tg-val[data-key=team][data-value=web]').click();
  await tick();
  f.q('.tg-val[data-key=client][data-value=acme]').click();
  await tick();
  assert.deepEqual(f.calls.key, [{ set: 'team:web' }, { remove: 'client' }]);
});

test('free tags under the divider; no counts anywhere', async () => {
  const f = setup();
  assert.ok(f.q('.tg-sep'));
  assert.equal(f.qa('.runs-count').length, 0);
  f.qa('.lp-row[data-label=cold] .lp-check')[0].click();
  await tick();
  assert.deepEqual(f.calls.label, [['cold', true]]);
});

test('labels null: no divider, no create word', () => {
  const f = setup({ labels: null });
  assert.equal(f.q('.tg-sep'), null);
  f.type('zzz');
  assert.equal(f.q('.lp-create'), null);
});

test('a failed change puts the row back', async () => {
  const f = setup({ setKey: () => Promise.reject(new Error('no')), setLabel: () => Promise.reject(new Error('no')) });
  f.q('.tg-val[data-key=client][data-value=acme]').click();
  assert.equal(f.q('.tg-val[data-key=client][data-value=acme]').getAttribute('aria-checked'), 'false', 'optimistic');
  await tick(); await tick();
  assert.equal(f.q('.tg-val[data-key=client][data-value=acme]').getAttribute('aria-checked'), 'true', 'restored');
  f.qa('.lp-row[data-label=hot] .lp-check')[0].click();
  await tick(); await tick();
  assert.equal(f.qa('.lp-row[data-label=hot] .lp-check')[0].checked, true);
});

test('two quick picks apply in order', async () => {
  const order = [];
  const f = setup({ setKey: (c) => new Promise((r) => setTimeout(() => { order.push(c.set); r(); }, order.length ? 0 : 10)) });
  f.q('.tg-val[data-key=team][data-value=web]').click();
  f.q('.tg-val[data-key=team][data-value=api]').click();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(order, ['team:web', 'team:api']);
});

test('typing: word creates, key filters, add, not listed, unknown key with a near match', async () => {
  const f = setup();
  f.type('newword');
  assert.equal(f.q('.lp-create').textContent, 'Create "newword"');
  f.type('client:');
  assert.deepEqual(f.qa('.tg-head').map((h) => h.dataset.key), ['client']);
  f.type('client:initech');
  assert.equal(f.q('.lp-create').textContent, 'Add "initech" to client');
  f.q('.lp-create').click();
  await tick();
  assert.deepEqual(f.calls.key, [{ set: 'client:initech' }]);
  f.type('team:zz');
  assert.match(f.q('.tg-note').textContent, /"zz" is not a value of team\./);
  assert.equal(f.q('.lp-create'), null);
  f.type('clent:x');
  assert.match(f.q('.tg-note').textContent, /No key "clent"\. Keys are added in Settings, Tags\./);
  f.q('.tg-near').click();
  assert.equal(f.q('.lp-search').value, 'client:x');
  assert.equal(f.q('.tg-note'), null);
});

test('keyboard: arrows, Right/Left on heads, Space chooses, Esc closes with focus back', async () => {
  const f = setup({ runTags: [] });
  const search = f.q('.lp-search');
  f.key(search, 'ArrowDown');
  assert.equal(f.doc.activeElement, f.q('.tg-head[data-key=team]'));
  f.key(f.doc.activeElement, 'ArrowLeft');
  assert.equal(f.q('.tg-head[data-key=team]').getAttribute('aria-expanded'), 'false');
  f.key(f.q('.tg-head[data-key=team]'), 'ArrowRight');
  assert.equal(f.q('.tg-head[data-key=team]').getAttribute('aria-expanded'), 'true');
  f.key(f.doc.activeElement, 'ArrowRight');
  assert.equal(f.doc.activeElement.classList.contains('tg-val'), true);
  f.key(f.doc.activeElement, ' ');
  await tick();
  assert.deepEqual(f.calls.key, [{ set: 'team:web' }]);
  f.key(f.doc.activeElement, 'Escape');
  assert.equal(f.q('.tag-picker'), null);
  assert.equal(f.doc.activeElement, f.doc.getElementById('a'));
});

test('focusKey opens that group and focuses its head; close: second press, outside press', () => {
  const f = setup({ runTags: ['client:acme'], focusKey: 'client' });
  assert.equal(f.doc.activeElement, f.q('.tg-head[data-key=client]'));
  f.doc.getElementById('o').dispatchEvent(new f.window.Event('pointerdown', { bubbles: true }));
  assert.equal(f.q('.tag-picker'), null);
  assert.equal(f.doc.activeElement, f.doc.getElementById('a'));
  const g = setup();
  g.doc.getElementById('a').dispatchEvent(new g.window.Event('pointerdown', { bubbles: true }));
  assert.equal(g.q('.tag-picker'), null);
});

test('bare key: a ticked no-value row removes it', async () => {
  const f = setup({ runTags: ['legacy'] });
  const row = f.q('.tg-val[data-key=legacy]');
  assert.equal(row.getAttribute('aria-checked'), 'true');
  row.click();
  await tick();
  assert.deepEqual(f.calls.key, [{ remove: 'legacy' }]);
});

test('openTagFilter: key tick, value tick, free tag tick, no search field', () => {
  const { window } = new JSDOM('<!doctype html><button id="a">V</button>');
  const doc = window.document;
  const got = [];
  const groups = filterGroups({ dims, rows: [{ tags: ['client:acme'] }], chosen: [] });
  const f = openTagFilter({ doc, anchor: doc.getElementById('a'), groups, labels: { known: ['hot'], chosen: [] }, chosen: [], onChange: (v) => got.push(v) });
  assert.equal(f.el.querySelector('.lp-search'), null);
  assert.equal(f.el.querySelectorAll('.runs-count').length, 0);
  f.el.querySelector('.tg-head[data-key=client] .lp-check').click();
  assert.deepEqual(got.at(-1), { tags: ['client'], labels: [] });
  f.el.querySelector('.tg-val[data-value=acme] .lp-check').click();
  assert.deepEqual(got.at(-1).tags.sort(), ['client', 'client:acme']);
  f.el.querySelector('.lp-row[data-label=hot] .lp-check').click();
  assert.deepEqual(got.at(-1).labels, ['hot']);
});

test('a refused pick drops the change queued behind it and shows the server value', async () => {
  const sent = [];
  const f = setup({ setKey: (c) => { sent.push(c); return Promise.reject(new Error('no')); } });
  f.q('.tg-val[data-key=client][data-value=globex]').click();
  f.q('.tg-val[data-key=client][data-value=globex]').click();   // optimistic: now a remove, queued behind the set
  await tick(); await tick(); await tick();
  assert.deepEqual(sent, [{ set: 'client:globex' }]);
  assert.equal(f.q('.tg-val[data-key=client][data-value=acme]').getAttribute('aria-checked'), 'true');
});

test('filter keyboard: heads are in the arrow order; Right and Left open and close; Enter ticks a free tag', () => {
  const { window } = new JSDOM('<!doctype html><button id="a">V</button>');
  const doc = window.document;
  const got = [];
  const groups = filterGroups({ dims, rows: [{ tags: ['client:acme'] }], chosen: [] });
  const f = openTagFilter({ doc, anchor: doc.getElementById('a'), groups, labels: { known: ['hot'], chosen: [] }, chosen: [], onChange: (v) => got.push(v) });
  const key = (t, k) => t.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true }));
  const head = () => f.el.querySelector('.tg-head[data-key=client]');
  assert.equal(head().getAttribute('aria-expanded'), 'false');
  head().focus();
  key(head(), 'ArrowRight');
  assert.equal(head().getAttribute('aria-expanded'), 'true');
  assert.equal(doc.activeElement, head());
  assert.ok(f.el.querySelector('.tg-val[data-value=acme]'));
  key(head(), 'ArrowDown');   // the head's own "any value" box, then the value's
  key(doc.activeElement, 'ArrowDown');
  assert.equal(doc.activeElement, f.el.querySelector('.tg-val[data-value=acme] .lp-check'));
  key(head(), 'ArrowLeft');
  assert.equal(head().getAttribute('aria-expanded'), 'false');
  const hot = f.el.querySelector('.lp-row[data-label=hot] .lp-check');
  hot.focus();
  key(hot, 'Enter');
  assert.deepEqual(got.at(-1).labels, ['hot']);
  const anyBox = () => head().querySelector('.lp-check');
  anyBox().focus();
  key(anyBox(), 'Enter');
  assert.deepEqual(got.at(-1).tags, ['client']);
  assert.equal(doc.activeElement, anyBox());
});
