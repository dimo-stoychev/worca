import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { keyCapChip, renderTagLine } from '../ui/public/tag-line.mjs';
import { tagLineModel } from '../src/shared/tag-groups.mjs';

const mk = () => { const { window } = new JSDOM('<!doctype html><div class="tag-line"></div>'); return { window, doc: window.document, host: window.document.querySelector('.tag-line') }; };
const model = (o = {}) => tagLineModel({ tags: [], labels: [], required: [], labelsOn: true, keyOrder: [], ...o });

test('keyCapChip: cap, value, title, bare key, remove ×', () => {
  const { doc } = mk();
  const c = keyCapChip(doc, 'client', 'acme');
  assert.equal(c.title, 'client:acme');
  assert.equal(c.querySelector('.tag-kv-key').textContent, 'client');
  assert.equal(c.querySelector('.label-chip-t').textContent, 'acme');
  assert.match(c.querySelector('.label-dot').className, /hue-/);
  const bare = keyCapChip(doc, 'legacy', '');
  assert.equal(bare.title, 'legacy');
  assert.equal(bare.querySelector('.label-chip-t'), null);
  let removed = null;
  const r = keyCapChip(doc, 'client', 'acme', { onRemove: (k, v) => { removed = [k, v]; } });
  r.querySelector('.label-x').click();
  assert.deepEqual(removed, ['client', 'acme']);
});

test('empty reads Add tags; with tags the button is icon only, Edit tags; no remove ×', () => {
  const { doc, host } = mk();
  renderTagLine(doc, host, model(), { onOpen() {} });
  const b = host.querySelector('.tag-line-btn');
  assert.equal(b.textContent, 'Add tags');
  assert.equal(b.hasAttribute('aria-label'), false);
  renderTagLine(doc, host, model({ tags: ['client:acme'] }), { onOpen() {} });
  assert.equal(host.querySelector('.tag-line-btn'), b, 'the same button is kept');
  assert.equal(b.textContent, '');
  assert.equal(b.getAttribute('aria-label'), 'Edit tags');
  assert.equal(host.querySelector('.label-x'), null);
});

test('order: button, keyed, missing, divider, free; a missing slot click opens at that key', () => {
  const { doc, host } = mk();
  const opens = [];
  renderTagLine(doc, host, model({ tags: ['client:acme'], required: ['team'], labels: ['hot'], keyOrder: ['client'] }), { onOpen: (o) => opens.push(o) });
  const cls = [...host.children].map((c) => (c.classList.contains('tag-line-btn') ? 'btn' : c.classList.contains('tag-kv') ? 'kv'
    : c.classList.contains('tag-missing') ? 'miss' : c.classList.contains('tag-line-sep') ? 'sep' : 'free'));
  assert.deepEqual(cls, ['btn', 'kv', 'miss', 'sep', 'free']);
  host.querySelector('.tag-missing').click();
  host.querySelector('.tag-line-btn').click();
  assert.deepEqual(opens, [{ focusKey: 'team' }, {}]);
});

test('the sig gate: an unchanged model leaves the DOM alone; a disabled button carries its title', () => {
  const { doc, host } = mk();
  const m = model({ tags: ['a:b'] });
  renderTagLine(doc, host, m, { onOpen() {} });
  const first = host.querySelector('.tag-kv');
  renderTagLine(doc, host, m, { onOpen() {} });
  assert.equal(host.querySelector('.tag-kv'), first);
  renderTagLine(doc, host, m, { onOpen() {}, disabled: { title: 'Tags can be set once the run has started.' } });
  assert.equal(host.querySelector('.tag-line-btn').disabled, true);
  assert.equal(host.querySelectorAll('.tag-line-btn').length, 1);
});
