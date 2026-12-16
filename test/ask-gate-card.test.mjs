// test/ask-gate-card.test.mjs — the neutral question-card chrome (ui/public/ask/card-chrome.mjs) and the cycle gate card
// (ui/public/ask/gate-card.mjs), moved out of ui/public/shape/ (plan 08, slice 08-2): the head, the one send with its
// failure rules, the focus target, and the gate's own Accept as is / Run another cycle. Cases cut from
// test/ui-shape-step-card.test.mjs and test/ui-shape-step-receipt.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { SEND_FAILED, cardHead, answerSender, questionFocusTarget } from '../ui/public/ask/card-chrome.mjs';
import { renderGateCard, gateTitle } from '../ui/public/ask/gate-card.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;
const flush = () => new Promise((r) => setTimeout(r, 0));

const GATE = { id: 'g1', kind: 'gate', issues: [{ severity: 'major', title: 'Flaky test', detail: 'retries', location: 'a.mjs:3' }] };

test('gateTitle: the step label names who needs the decision, else a plain title', () => {
  assert.equal(gateTitle(''), 'A decision is needed');
  assert.equal(gateTitle(), 'A decision is needed');
  assert.equal(gateTitle('Review'), 'Review needs a decision');
});

test('cardHead: the metrics card head, title + kind chip', () => {
  const head = cardHead(doc, 'Your turn: approve the plan', 'Plan');
  assert.ok(head.classList.contains('ask-mcard-head'));
  assert.equal(head.querySelector('.ask-mcard-title').textContent, 'Your turn: approve the plan');
  assert.equal(head.querySelector('.ask-mcard-kind').textContent, 'Plan');
});

function mount(render, pq, submit = async () => true) {
  const parent = doc.createElement('div');
  const panel = doc.createElement('div');
  panel.className = 'qpanel';
  parent.appendChild(panel);
  doc.body.appendChild(parent);
  const posts = [];
  const parentClicks = [];
  parent.addEventListener('click', () => parentClicks.push(1));
  render(panel, pq, { doc, title: 'Review needs a decision', chip: 'Gate', wireCopy: ' on A → B (w1)', tagLevel: (el, l) => { el.dataset.minLevel = l; },
    submit: (p) => { posts.push(p); return submit(p); } });
  return { panel, posts, parentClicks, $: (s) => panel.querySelector(s), $$: (s) => [...panel.querySelectorAll(s)] };
}

test('the gate card: head, intro twins, issues, and its own Accept as is / Run another cycle (A14)', async () => {
  const { $, $$, posts, parentClicks } = mount(renderGateCard, GATE);
  assert.equal($('.ask-mcard-kind').textContent, 'Gate');
  assert.equal($('.ask-mcard-title').textContent, 'Review needs a decision');
  assert.match($$('.gate-intro')[0].textContent, /reached its limit on A → B \(w1\) with open issues/);
  assert.equal($$('.gate-intro')[0].dataset.minLevel, 'advanced');
  assert.equal($$('.gate-intro')[1].dataset.maxLevel, 'simple');
  assert.equal($$('.issues .issue.sev-major').length, 1);
  assert.equal($('.issue-loc').textContent, 'a.mjs:3');
  assert.deepEqual($$('.qpanel-foot button').map((b) => b.textContent), ['Accept as is', 'Run another cycle']);
  assert.ok($('.gate-continue').classList.contains('btn-quiet'));
  assert.ok($('.gate-another').classList.contains('btn-primary'));
  assert.equal($$('.qpanel-foot').length, 1, 'the Simple-mode twin reads the same two buttons');
  assert.match($$('.gate-intro')[0].textContent, /Run another cycle to keep iterating, or accept the result as is\./);
  $('.gate-continue').click();
  await flush();
  $('.gate-another').click();
  await flush();
  assert.deepEqual(posts, [{ decision: 'continue' }, { decision: 'another' }]);
  assert.equal(parentClicks.length, 0, 'the click never reaches a host delegate');
});

test('a gate without stop draws the two dev buttons', () => {
  const { $$ } = mount(renderGateCard, GATE);
  assert.deepEqual($$('.qpanel-foot button').map((b) => b.textContent), ['Accept as is', 'Run another cycle']);
});

function sender(submit) {
  const err = doc.createElement('div');
  err.hidden = true;
  const btn = doc.createElement('button');
  doc.body.append(btn, err);
  return { err, btn, send: answerSender({ doc, submit }, err) };
}

test('answerSender: a reason string reads "Not sent: …"; false reads SEND_FAILED; true hides the line', async () => {
  const s = sender(async () => 'this question is no longer pending');
  assert.equal(await s.send({ decision: 'approve' }), false);
  assert.equal(s.err.hidden, false);
  assert.equal(s.err.textContent, 'Not sent: this question is no longer pending');

  const f = sender(async () => false);
  await f.send({});
  assert.equal(f.err.textContent, SEND_FAILED);

  const ok = sender(async () => true);
  assert.equal(await ok.send({}), true);
  assert.equal(ok.err.hidden, true);
});

test('answerSender: a synchronous throw shows SEND_FAILED and the next click is accepted', async () => {
  let n = 0;
  const s = sender(() => { n += 1; if (n === 1) throw new Error('boom'); return Promise.resolve(true); });
  assert.equal(await s.send({}), false);
  assert.equal(s.err.textContent, SEND_FAILED);
  assert.equal(await s.send({}), true);
  assert.equal(n, 2);
});

test('answerSender: a second click while busy posts nothing', async () => {
  let release;
  const calls = [];
  const s = sender((p) => { calls.push(p); return new Promise((r) => { release = r; }); });
  const first = s.send({ a: 1 });
  assert.equal(await s.send({ a: 2 }), false);
  release(true);
  assert.equal(await first, true);
  assert.deepEqual(calls, [{ a: 1 }]);
});

test('answerSender: a 422 that already painted the line keeps it', async () => {
  const s = sender(async () => { s.err.hidden = false; s.err.textContent = 'feedback: too short'; return false; });
  await s.send({});
  assert.equal(s.err.textContent, 'feedback: too short');
});

// Chromium blurs a focused button when it is disabled (focus-after-disable); jsdom does not, so mimic it.
function blurOnDisable(btn) {
  const proto = Object.getPrototypeOf(btn);
  const desc = Object.getOwnPropertyDescriptor(proto, 'disabled') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(proto), 'disabled');
  Object.defineProperty(btn, 'disabled', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(v) { desc.set.call(this, v); if (v) this.blur(); },
  });
}

test('after a failed send the pressed button has the focus again', async () => {
  const { $, panel } = mount(renderGateCard, GATE, async () => {
    for (const b of panel.querySelectorAll('button')) b.disabled = true;     // setPanelBusy(r, true)
    await flush();
    for (const b of panel.querySelectorAll('button')) b.disabled = false;    // the failure re-enables
    return 'the server answered 500';
  });
  const another = $('.gate-another');
  blurOnDisable(another);
  another.focus();
  another.click();
  await flush(); await flush();
  assert.equal($('.plan-err').textContent, 'Not sent: the server answered 500');
  assert.equal(doc.activeElement, another);
});

test('run 4 D4: a waiting card takes the focus on its primary, never on a row ⋯', () => {
  const { window: w } = new JSDOM(`<div id="h"><div class="qpanel"><ol><li><button class="outline-row-more" aria-haspopup="menu">⋯</button></li></ol>
    <div class="plan-actions"><button class="plan-ask-changes">Ask for changes</button><button class="btn-primary outline-approve">Approve 2 runs</button></div></div></div>
    <div id="c"><div class="qpanel"><button class="qopt">Postgres</button><button class="btn-go">Answer</button></div></div>`);
  const d = w.document;
  assert.equal(questionFocusTarget(d.getElementById('h')).textContent, 'Approve 2 runs');
  assert.equal(questionFocusTarget(d.getElementById('c')).textContent, 'Postgres', 'a Clarify card: its first option');
  assert.equal(questionFocusTarget(null), null);
  const m = new JSDOM('<div id="m"><div class="qpanel"><button aria-haspopup="menu" tabindex="0">⋯</button><div tabindex="0" id="t">row</div></div></div>').window.document;
  assert.equal(questionFocusTarget(m.getElementById('m')).id, 't', 'a menu trigger with a tabindex is skipped too');
});

// #990 slice 4: the Review loop's gate card lists the code roles through the ONE role-rows component (jsdom, in-process).
const codeRound = () => {
  const f = (id, severity, status) => ({ id, severity, title: id, section: 'src/a.mjs:4', fix: `fix ${id}`, status });
  const role = (key, label, findings) => ({ key, label, skipped: false, checklist: [], findings });
  return { pass: 1, round: 3, node: 'n_review', target: 'diff', plan: 'p', roles: [
    role('correctness', 'Correctness', [f('correctness-3-1', 'major', 'open')]),
    role('security', 'Security', []),
    role('fit', 'Project fit', [f('fit-3-1', 'minor', 'open')])] };
};
async function gateCard(pq) {
  const { JSDOM } = await import('jsdom');
  const { renderGateCard } = await import('../ui/public/ask/gate-card.mjs');
  const doc = new JSDOM('<!doctype html><body></body>').window.document;
  const panel = doc.createElement('div');
  renderGateCard(panel, pq, { doc, title: 'Review needs a decision', chip: 'Gate', wireCopy: '', tagLevel: () => {}, submit: async () => true });
  return panel;
}
const GATE_ISSUES = [{ severity: 'major', title: 'correctness-3-1: race', detail: 'lock it', location: 'src/a.mjs:4' }];

test('Review gate card lists the code role rows through the role fold, with no second issue list', async () => {
  const panel = await gateCard({ id: 'gate-n_review-3', kind: 'gate', nodeId: 'n_review', issues: GATE_ISSUES, roleReviews: { rounds: [codeRound()] } });
  const rows = [...panel.querySelectorAll('.plan-roles .plan-check-row')];
  assert.deepEqual(rows.map((r) => r.querySelector('.plan-check-label').textContent.split(' · ')[0]), ['Correctness', 'Security', 'Project fit']);
  assert.equal(panel.querySelectorAll('.plan-role-line').length, 1);
  assert.equal(panel.querySelector('.plan-role-line .plan-fold-text').textContent, 'Reviewed by 3 roles · 1 open');
  assert.equal(panel.querySelectorAll('ul.issues').length, 0, 'the rows\' Show already lists the findings');
  assert.equal(panel.querySelector('.plan-finding-section').textContent, 'src/a.mjs:4');
  assert.ok(panel.querySelector('.gate-another') && panel.querySelector('.gate-continue'), 'the buttons are unchanged');
  assert.match(panel.querySelector('.gate-intro').textContent, /with open issues/);
});

test('the gate card without roleReviews keeps its issue list', async () => {
  const panel = await gateCard({ id: 'gate-n_review-3', kind: 'gate', nodeId: 'n_review', issues: GATE_ISSUES });
  assert.equal(panel.querySelectorAll('ul.issues li').length, 1);
  assert.equal(panel.querySelectorAll('.plan-roles').length, 0);
});
