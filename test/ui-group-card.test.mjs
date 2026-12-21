// test/ui-group-card.test.mjs — the group page's card (ui/public/group-card.mjs): headline, help, stats, the line and
// the action row, for every board-4 state (jsdom, fixtures of test/fixtures/group-card-states.mjs).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { buildGroupCard, paintGroupCard } from '../ui/public/group-card.mjs';
import { groupCard, groupClock } from '../src/shared/run-group-words.mjs';
import { groupHead, renderHeadButtons } from '../ui/public/run-head.mjs';
import { groupPrList } from '../ui/public/group-page.mjs';
import { GROUP_CARD_STATES } from './fixtures/group-card-states.mjs';

const trackDom = useDomRelease(afterEach);
const at = (iso) => new Date(iso).toISOString().slice(11, 16);
const S = (key) => GROUP_CARD_STATES.find((s) => s.key === key);

function mount(key, { cost = '$14.90', facts = null } = {}) {
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const card = buildGroupCard(doc);
  doc.body.append(card);
  const s = { ...S(key) };
  if (facts) s.facts = { ...s.facts, ...facts };
  const calls = { model: [], head: [] };
  const paint = () => {
    const gc = groupCard(s.row, { now: s.now, clock: groupClock, at, facts: s.facts });
    const labels = gc.action ? gc.action.labels : {};
    const stop = s.row.stop;
    const head = groupHead({ state: s.row.model.state, prs: groupPrList(s.row), stop: stop || null,
      words: gc.action ? { cancel: labels['seq-cancel'], skip: labels['seq-skip'], retry: labels['seq-retry'], ...(stop && stop.waiting === 0 ? { endHere: labels['seq-skip'] } : {}) } : null });
    paintGroupCard(card, gc, { cost, onAction: (v) => calls.model.push(v), head,
      paintHead: (acts, slot, h) => {
        // app.js paintPrCta draws the slot's control; a stand-in with the same label and verb.
        const c = h.cta;
        slot.hidden = !c;
        if (c) {
          const verb = c.state === 'create' ? 'ship' : 'open-pr';
          const b = slot.firstChild || slot.appendChild(doc.createElement('button'));
          b.className = c.state === 'create' ? 'btn btn-primary' : 'btn';
          b.textContent = c.label || (c.state === 'create' ? 'Create PR' : 'View PR');
          b.onclick = () => calls.head.push(verb);
        }
        renderHeadButtons(acts, h, slot, { onHead: (id) => calls.head.push(id) });
      } });
    return gc;
  };
  const gc = paint();
  return { card, calls, paint, gc, doc };
}
const buttons = (card) => [...card.querySelectorAll('.gcard-act-btns .btn')].filter((b) => !b.hidden).map((b) => b.textContent.trim());
const primaries = (card) => [...card.querySelectorAll('.gcard-act-btns .btn-primary')].map((b) => b.textContent.trim());

test('first and later runs work: the headline, the stage word, time and cost, the line, no action row', () => {
  const { card } = mount('later-works');
  assert.equal(card.querySelector('.gcard-title').textContent, 'Run 3 of 5');
  assert.equal(card.querySelector('.gcard-sub').textContent, 'Clarify');
  assert.equal(card.querySelector('.gcard-help').hidden, true);
  assert.equal(card.querySelector('.gcard-stat[data-stat="time"] .gcard-stat-v').textContent, '1h 07m');
  assert.equal(card.querySelector('.gcard-stat[data-stat="cost"] .gcard-stat-v').textContent, '$14.90');
  assert.equal(card.querySelector('.gcard-act').hidden, true);
  assert.equal(card.querySelector('.gcard-line .rl-runs').dataset.tone, 'working');
  assert.equal(card.querySelectorAll('.gcard-line .rl-runs-dot').length, 5);
});

test('every board-4 state: headline, sub, help, action title and help, the buttons in order, the one primary', () => {
  const rows = [
    ['asks', 'Run 2 asks you', '', 'The runs after it wait until it is answered.', 'Should anchors keep their old ids?', 'Asked by run 2, in Clarify.', ['Answer'], ['Answer']],
    ['failed', 'Run 3 failed', '2 runs wait', 'Review Implementation still found 2 blocking issues after 3 rounds.', 'Runs 4 and 5 wait for your call',
      'Skip also leaves out run 4, which builds on run 3.', ['Cancel runs 4 and 5', 'Skip run 3', 'Retry run 3'], ['Retry run 3']],
    ['stopped', 'Run 3 was stopped', '2 runs wait', 'Stopped at 11:40, in Plan.', 'Runs 4 and 5 wait for your call', '', ['Cancel runs 4 and 5', 'Skip run 3', 'Retry run 3'], ['Retry run 3']],
    ['last-failed', 'Run 5 failed', 'the last run', 'Review Implementation still found 2 blocking issues after 3 rounds.', 'Run it again?',
      'Retry starts run 5 again from the branch of run 4.', ['End here', 'Retry run 5'], ['Retry run 5']],
    ['paused', 'Paused at run 3', '', 'The usage limit was reached. Run 3 goes on by itself at 13:40.', 'Goes on at 13:40', '', ['Resume now'], ['Resume now']],
    ['ready', 'Ready to ship', '5 runs done', '', 'No pull request yet', 'The work of all five runs is on the branch of run 5.', ['Create PR'], ['Create PR']],
    ['in-review', 'In review', '5 runs done', '', 'PR #1812 into dev', 'Checks passing · Watch is on', ['View PR'], []],
    ['merged', 'Merged', '5 runs done', '', 'PR #1812 merged into dev', '', ['View PR'], []],
    ['one-stopped', 'Run 1 was stopped', '', 'Stopped at 11:40. No run is queued after it.', 'Run it again?', 'Retry starts run 1 again from dev.', ['End here', 'Retry run 1'], ['Retry run 1']],
  ];
  for (const [key, headline, sub, help, title, ahelp, btns, primary] of rows) {
    const { card } = mount(key);
    const t = (sel) => card.querySelector(sel).textContent;
    assert.equal(t('.gcard-title'), headline, key);
    assert.equal(card.querySelector('.gcard-sub').hidden, !sub, key);
    if (sub) assert.equal(t('.gcard-sub'), sub, key);
    if (help) assert.equal(t('.gcard-help'), help, key); else assert.equal(card.querySelector('.gcard-help').hidden, true, key);
    assert.equal(card.querySelector('.gcard-act').hidden, false, key);
    assert.equal(t('.gcard-act-title'), title, key);
    if (ahelp) assert.equal(t('.gcard-act-help'), ahelp, key); else assert.equal(card.querySelector('.gcard-act-help').hidden, true, key);
    assert.deepEqual(buttons(card).filter((b) => b), btns, key);
    assert.deepEqual(primaries(card), primary, key);
  }
});

test('the buttons call the existing handlers with the existing verbs', () => {
  const click = (card, label) => [...card.querySelectorAll('.gcard-act-btns .btn')].find((b) => b.textContent.trim() === label).click();
  let m = mount('asks');
  click(m.card, 'Answer');
  assert.deepEqual(m.calls.model, ['answer']);
  m = mount('paused');
  click(m.card, 'Resume now');
  assert.deepEqual(m.calls.model, ['resume']);
  m = mount('failed');
  click(m.card, 'Cancel runs 4 and 5');
  click(m.card, 'Skip run 3');
  click(m.card, 'Retry run 3');
  assert.deepEqual(m.calls.head, ['seq-cancel', 'seq-skip', 'seq-retry']);
  m = mount('last-failed');
  click(m.card, 'End here');
  assert.deepEqual(m.calls.head, ['seq-skip'], 'End here is the sequence Skip');
  m = mount('ready');
  click(m.card, 'Create PR');
  assert.deepEqual(m.calls.head, ['ship']);
  m = mount('in-review');
  click(m.card, 'View PR');
  assert.deepEqual(m.calls.head, ['open-pr']);
});

test('kinds: a chain failed draws no seq-* button; a ready sequence draws Create PR once; the Create PR button keeps the ship slot', () => {
  const chain = mount('failed-chain');
  assert.ok(!chain.card.querySelector('[data-head^="seq-"]'));
  assert.deepEqual(buttons(chain.card).filter(Boolean), ['Retry run 3']);
  assert.equal(chain.card.querySelector('.gcard-act-model .btn').disabled, true, 'a chain\'s retry stays drawn disabled');
  const seq = mount('ready-sequence');
  assert.deepEqual(buttons(seq.card).filter(Boolean), ['Create PR']);
  assert.equal(seq.card.querySelector('.gcard-act-title').textContent, 'No pull request yet');
});

test('a ready sequence whose PR was not opened shows the reason on one line, as text, with the full text in the tooltip', () => {
  const long = `${'the host refused the push '.repeat(10)}<b>x</b><img src=x onerror=alert(1)>`;
  const { card, doc } = mount('ready-sequence', { facts: { pr: { notOpened: long } } });
  const why = card.querySelector('.gcard-act-why');
  assert.ok(long.length > 200);
  assert.equal(why.hidden, false);
  assert.equal(why.textContent, `Pull request not opened: ${long}`);
  assert.equal(why.title, why.textContent);
  assert.equal(why.children.length, 0, 'text only');
  assert.equal(card.querySelector('.gcard-act-title').textContent, 'No pull request yet');
  assert.equal(card.querySelector('.gcard-act-help').textContent, 'No run kept a branch to ship.', 'the help stays');
  assert.deepEqual(buttons(card).filter(Boolean), ['Create PR']);
  assert.ok(why.previousElementSibling.classList.contains('gcard-act-help'));
  assert.equal(doc.querySelectorAll('img').length, 0);
});

test('without a stored reason the line is hidden, and a repaint without it hides it again', () => {
  const plain = mount('ready-sequence');
  assert.equal(plain.card.querySelector('.gcard-act-why').hidden, true);
  const m = mount('ready-sequence', { facts: { pr: { notOpened: 'refused' } } });
  assert.equal(m.card.querySelector('.gcard-act-why').hidden, false);
  const gc = groupCard(S('ready-sequence').row, { now: S('ready-sequence').now, clock: groupClock, at });
  paintGroupCard(m.card, gc, { cost: '$1', onAction: () => {} });
  const why = m.card.querySelector('.gcard-act-why');
  assert.deepEqual([why.hidden, why.title, why.textContent], [true, '', '']);
});

test('the reason line is one ellipsised line, hidden when empty', () => {
  const css = readFileSync(new URL('../ui/public/runs/group-card.css', import.meta.url), 'utf8');
  const rule = css.split('\n').find((l) => l.startsWith('.gcard-act-why{'));
  for (const d of ['white-space:nowrap', 'text-overflow:ellipsis', 'overflow:hidden']) assert.ok(rule.includes(d), d);
  assert.match(css, /\.gcard-act-why\[hidden\]/);
});

test('a sequence landed by its last run\'s PR: Merged, the PR and its branch on the action row, View PR', () => {
  const { card } = mount('landed');
  assert.equal(card.querySelector('.gcard-title').textContent, 'Merged');
  assert.equal(card.querySelector('.gcard-sub').textContent, '2 runs done');
  assert.equal(card.dataset.tone, 'merged');
  assert.equal(card.querySelector('.gcard-act-title').textContent, 'PR #1899 merged into feat/chat-flow');
  assert.equal(card.querySelector('.gcard-act-help').textContent, 'It held the work of both runs.');
  assert.ok(card.querySelector('.gcard-act-icon .status-dot.is-violet'));
  assert.deepEqual(buttons(card).filter(Boolean), ['View PR']);
  assert.equal(card.querySelector('.gcard-line .rl-runs').dataset.tone, 'merged');
});

test('the action row\'s dot is a child of its slot: the 16x22 slot never sizes the round dot', () => {
  for (const key of ['ready', 'in-review', 'failed', 'asks']) {
    const { card, paint } = mount(key);
    const slot = card.querySelector('.gcard-act-icon');
    assert.equal(slot.className, 'gcard-act-icon', `${key}: the slot keeps its own class only`);
    assert.equal(slot.children.length, 1);
    assert.ok(slot.firstElementChild.classList.contains('status-dot'), `${key}: the dot is the slot's child`);
    assert.ok(!slot.firstElementChild.classList.contains('gcard-act-icon'));
    const dot = slot.firstElementChild;
    paint();
    assert.equal(slot.firstElementChild, dot, `${key}: a repaint keeps the dot`);
  }
});

test('the question slot sits inside the card after the action row; the slot keeps its class', () => {
  const { card } = mount('asks');
  const kids = [...card.children].map((c) => c.className);
  assert.deepEqual(kids, ['gcard-body', 'gcard-act', 'gpage-question']);
});

test('a repaint with the same card keeps its nodes (a live update never moves the card)', () => {
  const m = mount('failed');
  const before = [...m.card.querySelectorAll('*')];
  m.paint();
  assert.deepEqual([...m.card.querySelectorAll('*')].map((n, i) => n.isSameNode(before[i])), before.map(() => true));
  const first = m.card.querySelector('[data-head="seq-retry"]');
  first.focus();
  m.paint();
  assert.equal(m.card.querySelector('[data-head="seq-retry"]'), first);
  assert.equal(m.doc.activeElement, first);
});

test('a card with nothing to say about time or cost hides its stats', () => {
  const m = mount('later-works', { cost: '' });
  assert.equal(m.card.querySelector('.gcard-stat[data-stat="cost"]').hidden, true);
  assert.equal(m.card.querySelector('.gcard-stat[data-stat="time"]').hidden, false);
});

test('a reviewer stop: the reason is text in the help, never markup', () => {
  const { card } = mount('stopped');
  const s = S('stopped');
  const row = { ...s.row, stop: { ...s.row.stop, by: 'reviewer', reviewReason: '<img src=x onerror=1>' } };
  const gc = groupCard(row, { now: s.now, clock: groupClock, at, facts: s.facts });
  const head = groupHead({ state: row.model.state, prs: groupPrList(row), stop: row.stop, owned: true, words: null });
  paintGroupCard(card, gc, { cost: '', onAction() {}, head, paintHead() {} });
  const help = card.querySelector('.gcard-help');
  assert.equal(help.textContent, 'Stopped by the reviewer: <img src=x onerror=1>.');
  assert.equal(card.querySelector('img'), null);
});
