// test/ui-design-gate-card.test.mjs — the design-gate card (ui/public/design/gate-card.mjs): one line and Review…, which
// opens a new design's consent dialog (engine-gate-dialog.mjs) in place; Allow and Use Claude post to the cards route, Cancel posts nothing,
// Not now posts cancel. jsdom, a fake ctx.postCard.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { buildDesignGateCard, DESIGN_GATE_OFF_LINE } from '../ui/public/design/gate-card.mjs';

const trackDom = useDomRelease(afterEach);
const flush = () => new Promise((r) => setImmediate(r));

function rig({ engine = 'codex', overridable = true, post = async () => ({}), enabled, card: extra = {} } = {}) {
  const dom = trackDom(new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' }));
  const doc = dom.window.document;
  const posts = [];
  const said = [];
  const ctx = { doc, postCard: async (b, body) => { posts.push(body); return post(body, posts.length); }, announce: (t) => said.push(t), ...(enabled ? { enabled } : {}) };
  const block = { id: 'card_00000001', state: 'gated', card: { type: 'design-gate', kind: 'pitch', engine, label: engine === 'claude' ? 'Claude Code' : 'OpenAI Codex', overridable,
    reasons: ['Codex cannot honour the guardrails.'], notes: ['A note.'], ...extra } };
  const built = buildDesignGateCard(block, ctx);
  doc.body.append(built.el);
  const q = (sel) => doc.querySelector(sel);
  const modal = () => doc.querySelector('.dz-gate-modal');
  const btn = (text) => [...doc.querySelectorAll('.dz-gate-modal button')].find((b) => b.textContent === text);
  return { doc, built, block, posts, said, q, modal, btn, win: dom.window };
}

test('gated: the line names the engine and the kind; Review… opens the dialog with the label, reasons and notes', () => {
  const { q, modal, doc } = rig();
  assert.equal(q('.ask-card-note').textContent, 'OpenAI Codex needs your OK to build this pitch deck');
  q('[data-ds-gate-review]').click();
  assert.ok(modal());
  assert.equal(modal().querySelector('h2').textContent, 'Build on OpenAI Codex?');
  assert.deepEqual([...modal().querySelectorAll('p')].map((p) => p.textContent), ['Codex cannot honour the guardrails.', 'A note.']);
  assert.ok(doc.body.contains(modal()));
});

test('Allow posts {decision: allow, engine}; Use Claude posts claude; each only once', async () => {
  const a = rig();
  a.q('[data-ds-gate-review]').click();
  a.btn('Allow unguarded').click();
  await flush();
  assert.deepEqual(a.posts, [{ decision: 'allow', engine: 'codex' }]);
  const b = rig();
  b.q('[data-ds-gate-review]').click();
  b.btn('Use Claude').click();
  await flush();
  assert.deepEqual(b.posts, [{ decision: 'claude' }]);
});

test('Use Claude is absent on a claude card; a card that cannot be allowed offers no Allow', () => {
  const c = rig({ engine: 'claude' });
  c.q('[data-ds-gate-review]').click();
  assert.equal(c.btn('Use Claude'), undefined);
  const n = rig({ overridable: false });
  n.q('[data-ds-gate-review]').click();
  assert.equal(n.btn('Allow unguarded'), undefined);
});

test('a 409 gate reopens the dialog with that body; another error lands in the card\'s error line and is announced', async () => {
  const gate = { code: 'engine-refused', engine: 'codex', label: 'OpenAI Codex', overridable: false, reasons: ['Refused now.'], notes: [] };
  const r = rig({ post: async (body, n) => { if (n === 1) { const e = new Error('gate'); e.status = 409; e.body = gate; throw e; } const e = new Error('Nothing was changed.'); e.status = 500; e.body = null; throw e; } });
  r.q('[data-ds-gate-review]').click();
  r.btn('Allow unguarded').click();
  await flush();
  assert.equal(r.modal().querySelector('h2').textContent, 'OpenAI Codex cannot build designs');
  assert.deepEqual([...r.modal().querySelectorAll('p')].map((p) => p.textContent), ['Refused now.']);
  const r2 = rig({ post: async () => { const e = new Error('Nothing was changed.'); e.status = 500; throw e; } });
  r2.q('[data-ds-gate-review]').click();
  r2.btn('Allow unguarded').click();
  await flush();
  assert.equal(r2.q('.ask-card-err').textContent, 'Nothing was changed.');
  assert.deepEqual(r2.said, ['Nothing was changed.']);
  assert.equal(r2.modal(), null);
  assert.equal(r2.q('[data-ds-gate-review]').disabled, false, 'the card can be pressed again');
});

test('Cancel in the dialog posts nothing and keeps the card; Not now posts cancel', async () => {
  const r = rig();
  r.q('[data-ds-gate-review]').click();
  r.btn('Cancel').click();
  await flush();
  assert.deepEqual(r.posts, []);
  assert.ok(r.q('[data-ds-gate-review]'));
  assert.equal(r.modal(), null);
  r.q('[data-ds-gate-not-now]').click();
  await flush();
  assert.deepEqual(r.posts, [{ decision: 'cancel' }]);
});

test('a double press posts once while the first is out', async () => {
  let release;
  const held = new Promise((res) => { release = res; });
  const r = rig({ post: () => held });
  const notNow = r.q('[data-ds-gate-not-now]');
  notNow.dispatchEvent(new r.win.Event('click'));
  notNow.dispatchEvent(new r.win.Event('click'));
  r.q('[data-ds-gate-review]').dispatchEvent(new r.win.Event('click'));
  assert.equal(r.posts.length, 1);
  assert.equal(r.modal(), null, 'Review… does nothing while a post is out');
  release({});
  await flush();
});

test('blockChanged to started, canceled or replaced shows its receipt and closes an open dialog; the flag off reads a line', () => {
  const r = rig();
  r.q('[data-ds-gate-review]').click();
  assert.ok(r.modal());
  r.built.handle.blockChanged({ ...r.block, state: 'started', card: { ...r.block.card, designId: 'd_1' } });
  assert.equal(r.q('.chat-rc-receipt').textContent, 'Design started');
  assert.equal(r.modal(), null);
  r.built.handle.blockChanged({ ...r.block, state: 'canceled' });
  assert.equal(r.q('.chat-rc-receipt').textContent, 'Not started');
  r.built.handle.blockChanged({ ...r.block, state: 'replaced' });
  assert.equal(r.q('.chat-rc-receipt').textContent, 'Replaced by a newer request');
  const off = rig({ enabled: () => false });
  assert.equal(off.q('.chat-rc-receipt').textContent, DESIGN_GATE_OFF_LINE);
});

test('a 409 that is not a gate (ENGINE_CHANGED, one build per chat) shows its text in the error line and opens no dialog', async () => {
  const r = rig({ post: async () => { const e = new Error('The engine changed: look at the card again.'); e.status = 409; e.body = { error: 'The engine changed: look at the card again.', code: 'ENGINE_CHANGED' }; throw e; } });
  r.q('[data-ds-gate-review]').click();
  r.btn('Allow unguarded').click();
  await flush();
  assert.equal(r.modal(), null, 'no dialog');
  assert.equal(r.q('.ask-card-err').textContent, 'The engine changed: look at the card again.');
});

test('the label, reasons, notes and error text are text, never markup', async () => {
  const bad = '<img src=x onerror=alert(1)>';
  const r = rig({ card: { label: bad, reasons: [bad], notes: [bad] }, post: async () => { throw new Error(bad); } });
  r.q('[data-ds-gate-review]').click();
  assert.equal(r.doc.querySelector('img'), null, 'the card and the dialog hold no img');
  r.btn('Allow unguarded').click();
  await flush();
  assert.equal(r.q('.ask-card-err').textContent, bad);
  assert.equal(r.doc.querySelector('img'), null);
  assert.equal(r.q('.ask-card-note').textContent.includes(bad), true);
});
