// test/ui-chat-run-card-view.test.mjs — a followed run's card beside the chat (chat flow plan C12; the square card of the
// redesign, 2026-12-09): the painter alone, in its own JSDOM, over RunCards from src/shared/run-card.mjs (the run line's
// own fixtures) and hand-made ones. The top row (the run's name is the card's heading and its fold button), the state in
// the large type, six states, the one action at the card's foot in each of its forms, the folded card (its top row
// alone), the card with no facts yet and the repaint that writes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { runModel } from '../src/shared/run-model.mjs';
import { runLine } from '../src/shared/run-line.mjs';
import { lineEndFor, runCardOf } from '../src/shared/run-card.mjs';
import { moment } from './helpers/run-line-fixtures.mjs';
import { paintRunCard, clockWords, stateWords } from '../ui/public/chat/run-card-view.mjs';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const URL_PR = 'https://github.com/acme/app/pull/1852';

/** A moment of the run line's fixture as the column builds its card: the page's model and line. */
function cardOf(n) {
  const run = moment(n);
  const model = runModel(run, { now: NOW });
  const line = runLine({ run, model, end: lineEndFor({ run, model }) });
  return runCardOf({ run, model, line, now: NOW });
}
const BASE = { state: 'working', word: 'Building', sub: '', clock: { ms: 65000, since: null }, line: null, strip: null,
  wait: null, agents: [], agentCount: 0, more: '', file: null, result: null };
const card = (over = {}) => ({ ...BASE, ...over });

function mount() {
  const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
  const doc = dom.window.document;
  const host = doc.body.appendChild(doc.createElement('div'));
  const calls = [];
  const handlers = Object.fromEntries(['answer', 'resume', 'open', 'viewPr', 'createPr', 'openFile', 'fold']
    .map((k) => [k, (...a) => calls.push([k, ...a])]));
  return { dom, win: dom.window, doc, host, calls, handlers };
}
function paint(m, c, opts = {}, el = null) {
  const out = paintRunCard(m.doc, el, c, m.handlers, { now: NOW, width: 304, title: 'Fix the login', ...opts });
  if (!out.isConnected) m.host.append(out);
  return out;
}
const q = (el, sel) => el.querySelector(sel);
const shown = (el, sel) => { const n = q(el, sel); return !!n && !n.hidden; };
const click = (m, el) => el.dispatchEvent(new m.win.MouseEvent('click', { bubbles: true, cancelable: true }));
/** The three faces of the actions' row, as [Open, the main action, the link]: true where one shows. */
const acts = (el) => ['.chat-run-act-open', '.chat-run-act-main', '.chat-run-act-link'].map((sel) => shown(el, sel));
/** Everything a card holds under its top row. */
const UNDER_TOP = ['.chat-run-state', '.chat-run-line', '.chat-run-strip', '.chat-run-wait', '.chat-run-foot'];
/** What the square card dropped: the old head and its words, the avatars, an agent's own clock, the wait's button and
 *  the result's row. */
const GONE = ['.chat-run-head', '.chat-run-words', '.chat-run-ava', '.chat-run-agent-top', '.chat-run-agent-time',
  '.chat-run-wait-act', '.chat-run-result', '.chat-run-result-link', '.chat-run-result-act', '.chat-run-result-open',
  '.chat-run-result-text', '.chat-run-sum'];

test('clockWords: m:ss under an hour, then 1h 12m; a finished run 31m 02s', () => {
  assert.equal(clockWords({ ms: 65000, since: null }, { now: NOW }), '1:05');
  assert.equal(clockWords({ ms: 60000, since: NOW - 5000 }, { now: NOW }), '1:05', 'a ticking clock adds the time since');
  assert.equal(clockWords({ ms: 0, since: NOW - 4320000 }, { now: NOW }), '1h 12m');
  assert.equal(clockWords({ ms: 1862000, since: null }, { now: NOW, ended: true }), '31m 02s');
  assert.equal(clockWords({ ms: 42000, since: null }, { now: NOW, ended: true }), '42s');
  assert.equal(clockWords(null), '');
});

test('working, one agent: the top row (name and clock), one state line (the word in the large type, then its detail), the line, and at the foot the agent row and what waits; nothing else shows', () => {
  const m = mount();
  const el = paint(m, cardOf(3));
  assert.equal(el.tagName, 'SECTION');
  assert.equal(el.className, 'chat-run-card');
  assert.equal(el.getAttribute('aria-label'), 'Fix the login');
  assert.equal(el.dataset.state, 'working');
  assert.equal(el.hasAttribute('data-folded'), false);
  assert.equal(el.hasAttribute('data-empty'), false);
  assert.deepEqual([...el.children].map((n) => n.className),
    ['chat-run-top', 'chat-run-state', 'chat-run-change', 'chat-run-wait', 'chat-run-line', 'chat-run-strip', 'chat-run-foot'],
    'the card, top to foot: the wait stands above the line');
  // The top row: the run's name (the heading, the fold button) and the clock.
  assert.equal(q(el, '.chat-run-top > h3.chat-run-title .chat-run-name').textContent, 'Fix the login');
  assert.equal(q(el, '.chat-run-top > span.chat-run-time').textContent, '0:00');
  assert.equal(shown(el, '.chat-run-time'), true);
  // The state word and its detail are two spans of one line: the detail carries no " · " before it.
  const word = q(el, 'p.chat-run-state > span.chat-run-word');
  assert.equal(word.textContent, 'Building');
  assert.equal(word.hasAttribute('data-tone'), false, 'a working word is in --ink');
  assert.equal(word.hasAttribute('data-fit'), false, 'no fit: the word has one size');
  assert.equal(q(el, 'p.chat-run-state > span.chat-run-sub').textContent, 'task 3 of 8');
  assert.equal(shown(el, '.chat-run-sub'), true);
  assert.equal(shown(el, '.chat-run-state'), true);
  // The state's mark and short word are the folded card's: painted, not shown.
  assert.equal(q(el, '.chat-run-mark > .status-dot').dataset.state, 'working');
  assert.equal(shown(el, '.chat-run-mark'), false);
  assert.equal(shown(el, '.chat-run-short'), false);
  assert.ok(q(el, '.chat-run-line .rl'), 'the run page\'s own status line');
  assert.equal(shown(el, '.chat-run-line'), true);
  // The foot: who works on what, on one line (the doing carries its own space after the name).
  assert.equal(shown(el, '.chat-run-foot'), true);
  const rows = [...el.querySelectorAll('.chat-run-foot > .chat-run-agent')];
  assert.deepEqual(rows.map((r) => r.hidden), [false, true], 'one agent row');
  assert.equal(q(rows[0], 'b.chat-run-agent-name').textContent, 'Implementation');
  assert.equal(q(rows[0], '.chat-run-agent-doing').textContent, ' Working');
  assert.equal(q(rows[0], '.chat-run-agent-words').textContent, 'Implementation Working');
  assert.equal(q(rows[0], '.chat-run-agent-dot').getAttribute('aria-hidden'), 'true');
  assert.equal(q(el, '.chat-run-foot > .chat-run-more').textContent, '5 tasks wait');
  for (const sel of ['.chat-run-change', '.chat-run-wait', '.chat-run-acts', '.chat-run-file', '.chat-run-strip']) {
    assert.equal(shown(el, sel), false, `${sel} has nothing to show`);
  }
  for (const sel of GONE) assert.equal(el.querySelector(sel), null, `${sel} left with the square card`);
});

test('an agent row has no avatar and no clock of its own (both left with the square card): a family and a glyph handed in are never painted; idle is a class; every word is text', () => {
  const m = mount();
  const el = paint(m, card({ agents: [
    { key: 'a', name: '<img src=x>Odd', doing: '<i>x</i>', time: { ms: 5000, since: null }, fam: 'h-evil x', icon: '<script>1</script><path d="M1 1"/>', idle: true },
    { key: 'b', name: 'Review', doing: '', time: null, fam: 'blue', icon: '', idle: false },
    { key: 'c', name: 'Third', doing: 'never drawn', time: null, fam: 'blue', icon: '', idle: false }] }));
  const rows = [...el.querySelectorAll('.chat-run-agent')];
  assert.equal(rows.length, 2, 'two rows at most: the card counts the rest in its more line');
  assert.deepEqual(rows.map((r) => r.hidden), [false, false]);
  // The removed avatar: no family class, no glyph, nothing of the agent's `fam` and `icon` reaches the card.
  assert.equal(el.querySelector('.chat-run-ava'), null);
  for (const sel of ['script', 'img', 'i', '.chat-run-agent svg', '.chat-run-agent-time', '.chat-run-agent-top']) {
    assert.equal(el.querySelector(sel), null, sel);
  }
  assert.ok(!el.innerHTML.includes('h-evil'), 'the family is not a class anywhere');
  assert.deepEqual([...rows[0].children].map((n) => n.className), ['chat-run-agent-dot', 'chat-run-agent-words']);
  assert.equal(q(rows[0], '.chat-run-agent-name').textContent, '<img src=x>Odd', 'through textContent');
  assert.equal(q(rows[0], '.chat-run-agent-doing').textContent, ' <i>x</i>');
  assert.ok(!rows[0].textContent.includes('0:05'), 'no time of its own: the card\'s clock is the one clock');
  assert.equal(rows[0].classList.contains('is-idle'), true, 'idle is dimmed, with a still dot');
  assert.equal(rows[1].classList.contains('is-idle'), false);
  assert.equal(q(rows[1], '.chat-run-agent-doing').textContent, '', 'nothing done yet adds no space after the name');
  assert.ok(!el.textContent.includes('Third'));
  // An agent that left takes its row; one that woke loses the class.
  paint(m, card({ agents: [{ key: 'a', name: 'Odd', doing: 'x', time: null, fam: 'blue', icon: '', idle: false }] }), {}, el);
  assert.deepEqual(rows.map((r) => r.hidden), [false, true]);
  assert.equal(rows[0].classList.contains('is-idle'), false);
});

test('needs you: the wait block asks and holds no button now; Answer is the card\'s action at its foot, with its arrow, and calls answer; the word is the asking ink', () => {
  const m = mount();
  const el = paint(m, card({ state: 'needs-you', word: 'Waiting for your answer', sub: '1 question',
    wait: { kind: 'ask', title: 'Plan asks', text: 'Which database?', act: { id: 'answer', label: 'Answer' } } }));
  // The ask block says what is asked: the word is the state's short word, the sub the quiet detail.
  assert.equal(q(el, '.chat-run-word').textContent, 'Needs you');
  assert.equal(q(el, '.chat-run-word').dataset.tone, 'ask');
  assert.equal(q(el, '.chat-run-sub').textContent, '1 question');
  assert.equal(shown(el, '.chat-run-wait'), true);
  assert.equal(q(el, '.chat-run-wait-dot').dataset.kind, 'ask');
  assert.equal(q(el, '.chat-run-wait-dot').textContent, '?');
  assert.equal(q(el, '.chat-run-wait-dot').getAttribute('aria-hidden'), 'true');
  assert.equal(q(el, '.chat-run-wait-title').textContent, 'Plan asks');
  assert.equal(q(el, '.chat-run-wait-text').textContent, 'Which database?');
  // The wait's button left the block (.chat-run-wait-act): what it waits on has the card's one action, at the foot.
  assert.equal(el.querySelector('.chat-run-wait button, .chat-run-wait a, .chat-run-wait-act'), null);
  const row = q(el, '.chat-run-foot > .chat-run-acts');
  assert.equal(row.hidden, false);
  assert.equal(row.dataset.act, 'answer');
  assert.deepEqual(acts(el), [false, true, false], 'the main action alone');
  const btn = q(row, 'button.chat-run-act-main');
  assert.equal(btn.className, 'btn btn-primary btn-pill btn-accent chat-run-act chat-run-act-main');
  assert.equal(btn.type, 'button');
  assert.equal(q(btn, '.chat-run-act-label').textContent, 'Answer');
  assert.equal(btn.textContent, 'Answer', 'the arrow is a picture, not a word');
  assert.equal(btn.hasAttribute('data-min-level'), false, 'for every level');
  const go = q(btn, '.chat-run-act-go');
  assert.equal(go.hidden, false, 'Answer carries its arrow');
  assert.equal(go.getAttribute('aria-hidden'), 'true');
  assert.ok(go.querySelector('svg'));
  assert.equal(go.querySelector('.ic').style.width, '14px', 'a 14px arrow after the label, no disc');
  click(m, btn);
  assert.deepEqual(m.calls, [['answer']]);
});

test('sent back: the line draws the way back', () => {
  const m = mount();
  const c = cardOf(5);
  assert.ok(c.line.arrow, 'the fixture sends back');
  const el = paint(m, c);
  assert.equal(q(el, '.chat-run-word').textContent, 'Fixing');
  assert.equal(q(el, '.chat-run-line .rl-arrow').className, 'rl-arrow is-on');
});

test('paused: the pause icon, Resume at the foot calls resume and carries no arrow', () => {
  const m = mount();
  const el = paint(m, card({ state: 'paused', word: 'Paused',
    wait: { kind: 'pause', title: 'Paused by you', text: 'Nothing runs until you resume', act: { id: 'resume', label: 'Resume' } } }));
  assert.equal(q(el, '.chat-run-wait-dot').dataset.kind, 'pause');
  assert.ok(q(el, '.chat-run-wait-dot svg'), 'an icon, not a letter');
  assert.equal(q(el, '.chat-run-wait-dot').textContent, '');
  assert.equal(q(el, '.chat-run-acts').dataset.act, 'resume');
  assert.deepEqual(acts(el), [false, true, false]);
  const btn = q(el, '.chat-run-act-main');
  assert.equal(q(btn, '.chat-run-act-label').textContent, 'Resume');
  assert.equal(shown(btn, '.chat-run-act-go'), false, 'the arrow is Answer\'s alone');
  assert.equal(btn.hasAttribute('data-min-level'), false);
  click(m, btn);
  assert.deepEqual(m.calls, [['resume']]);
});

test('waiting for a slot: the clock icon, no action: the card has no actions row', () => {
  const m = mount();
  const el = paint(m, card({ wait: { kind: 'clock', title: 'Waiting for a free slot', text: '', act: null } }));
  assert.ok(q(el, '.chat-run-wait-dot svg'));
  assert.equal(q(el, '.chat-run-wait-title').textContent, 'Waiting for a free slot');
  assert.equal(shown(el, '.chat-run-acts'), false);
  assert.equal(shown(el, '.chat-run-wait-text'), false, 'no text, no line');
  // A wait that goes takes its block; one that gains an action gains the row.
  paint(m, card(), {}, el);
  assert.equal(shown(el, '.chat-run-wait'), false);
  paint(m, card({ state: 'paused', wait: { kind: 'pause', title: 'Paused', text: '', act: { id: 'resume', label: 'Resume' } } }), {}, el);
  assert.equal(shown(el, '.chat-run-wait'), true);
  assert.equal(shown(el, '.chat-run-acts'), true);
});

test('failed: "!" in the wait mark, the word names its tone (ink, not red: the card is grey scale), Open stands alone at the foot and calls open', () => {
  const m = mount();
  const el = paint(m, card({ state: 'failed', word: 'Failed', clock: { ms: 1862000, since: null },
    wait: { kind: 'failed', title: 'npm test exited 1', text: '', act: { id: 'open', label: 'Open' } } }));
  assert.equal(el.dataset.state, 'failed', 'the stylesheet draws a failed run\'s Open in ink by this');
  assert.equal(q(el, '.chat-run-word').dataset.tone, 'failed');
  assert.equal(q(el, '.chat-run-wait-dot').dataset.kind, 'failed');
  assert.equal(q(el, '.chat-run-wait-dot').textContent, '!');
  assert.equal(q(el, '.chat-run-time').textContent, '31m 02s', 'a failed run has ended');
  assert.equal(q(el, '.chat-run-acts').dataset.act, 'open');
  assert.deepEqual(acts(el), [true, false, false], 'Open alone');
  const open = q(el, 'button.chat-run-act-open');
  assert.equal(open.className, 'btn btn-pill btn-soft chat-run-act chat-run-act-open');
  assert.equal(open.type, 'button');
  assert.equal(open.textContent, 'Open');
  click(m, open);
  assert.deepEqual(m.calls, [['open']]);
});

test('done: the actions row links the pull request and holds nothing else; viewPr gets its address and the link does not navigate', () => {
  const m = mount();
  const el = paint(m, card({ state: 'in-review', word: 'In review', clock: { ms: 1862000, since: null },
    result: { text: 'Opened pull request 1852', act: { id: 'view-pr', label: 'View PR', href: URL_PR } } }));
  assert.equal(q(el, '.chat-run-word').dataset.tone, 'done');
  assert.equal(q(el, '.chat-run-time').textContent, '31m 02s');
  // The row holds its action and nothing else: no words beside it, whatever the result carries.
  const row = q(el, '.chat-run-foot > .chat-run-acts');
  assert.equal(row.hidden, false);
  assert.equal(row.dataset.act, 'view-pr');
  assert.equal(row.textContent, 'OpenView PR', 'the hidden Open, the hidden main action (no label), the link: no other text');
  assert.ok(!el.textContent.includes('Opened pull request'), 'the result\'s words are never painted');
  assert.deepEqual(acts(el), [false, false, true], 'the link alone: Open only beside an Advanced action');
  const a = q(row, 'a.chat-run-act-link');
  assert.equal(a.className, 'btn btn-pill btn-soft chat-run-act chat-run-act-link');
  assert.deepEqual([a.hidden, a.getAttribute('href'), a.target, a.rel, a.textContent],
    [false, URL_PR, '_blank', 'noopener noreferrer', 'View PR']);
  assert.equal(q(a, '.chat-run-act-label').textContent, 'View PR');
  assert.ok(q(a, '.chat-run-act-label + .ic svg'), 'the mark of a link that leaves the app, after its words');
  const ev = new m.win.MouseEvent('click', { bubbles: true, cancelable: true });
  a.dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, true);
  assert.deepEqual(m.calls, [['viewPr', URL_PR]]);
  // Without a viewPr handler the link opens the pull request itself.
  const m2 = mount();
  delete m2.handlers.viewPr;
  const el2 = paint(m2, card({ result: { act: { id: 'view-pr', label: 'View PR', href: URL_PR } } }));
  const ev2 = new m2.win.MouseEvent('click', { bubbles: true, cancelable: true });
  q(el2, '.chat-run-act-link').dispatchEvent(ev2);
  assert.equal(ev2.defaultPrevented, false);
  assert.deepEqual(m2.calls, []);
});

test('Create PR and Fix conflicts are Advanced, with Open beside them at every level; a plain Open stands alone', () => {
  const m = mount();
  const el = paint(m, card({ state: 'ready', word: 'Ready to ship',
    result: { act: { id: 'create-pr', label: 'Create PR' } } }));
  const row = q(el, '.chat-run-acts');
  const btn = q(el, '.chat-run-act-main');
  const open = q(el, '.chat-run-act-open');
  assert.equal(row.dataset.act, 'create-pr');
  assert.deepEqual([btn.hidden, q(btn, '.chat-run-act-label').textContent, btn.dataset.minLevel], [false, 'Create PR', 'advanced']);
  assert.equal(btn.className, 'btn btn-primary btn-pill btn-accent chat-run-act chat-run-act-main');
  assert.equal(shown(btn, '.chat-run-act-go'), false, 'no arrow: it is Answer\'s');
  // O6: at Simple the Advanced action is not drawn, so the row still ends in an action for every level.
  assert.equal(open.hidden, false);
  assert.equal(open.hasAttribute('data-min-level'), false);
  assert.deepEqual([...row.children], [open, btn, q(el, '.chat-run-act-link')], 'Open first, the main action at the right');
  assert.deepEqual(acts(el), [true, true, false]);
  click(m, btn);
  click(m, open);
  assert.deepEqual(m.calls, [['createPr'], ['open']]);
  m.calls.length = 0;
  paint(m, card({ state: 'needs-you', word: 'Conflicts', result: { act: { id: 'fix-conflicts', label: 'Fix conflicts' } } }), {}, el);
  assert.equal(row.dataset.act, 'fix-conflicts');
  assert.deepEqual([q(btn, '.chat-run-act-label').textContent, btn.dataset.minLevel], ['Fix conflicts', 'advanced']);
  assert.deepEqual(acts(el), [true, true, false]);
  click(m, btn);
  assert.deepEqual(m.calls, [['open']], 'Fix conflicts opens the run');
  m.calls.length = 0;
  // A plain Open is the Open button alone, for every level: the main action goes and loses its level.
  paint(m, card({ state: 'stopped', word: 'Stopped', result: { act: { id: 'open', label: 'Open' } } }), {}, el);
  assert.equal(row.dataset.act, 'open');
  assert.deepEqual(acts(el), [true, false, false]);
  assert.equal(btn.hasAttribute('data-min-level'), false, 'no Advanced mark left on the hidden button');
  assert.equal(open.hasAttribute('data-min-level'), false);
  click(m, open);
  assert.deepEqual(m.calls, [['open']]);
});

test('a result with words and no action shows no actions row: the row is for the action alone', () => {
  const m = mount();
  const el = paint(m, card({ state: 'stopped', word: 'Stopped', result: { text: 'You stopped it', act: null } }));
  assert.equal(shown(el, '.chat-run-acts'), false);
  paint(m, card({ state: 'stopped', word: 'Stopped', result: { text: 'You stopped it', act: { id: 'open', label: 'Open' } } }), {}, el);
  assert.equal(shown(el, '.chat-run-acts'), true);
  assert.deepEqual(acts(el), [true, false, false]);
  assert.equal(q(el, '.chat-run-act-open').textContent, 'Open');
  assert.ok(!el.textContent.includes('You stopped it'), 'the words are never painted');
});

test('one action per card: what the run waits on has it (Answer, Resume, a failed run\'s Open), else the result\'s', () => {
  const m = mount();
  const result = { act: { id: 'create-pr', label: 'Create PR' } };
  const el = paint(m, card({ state: 'needs-you', word: 'Needs you', result,
    wait: { kind: 'ask', title: 'Plan asks', text: '', act: { id: 'answer', label: 'Answer' } } }));
  const btn = q(el, '.chat-run-act-main');
  assert.equal(q(el, '.chat-run-acts').dataset.act, 'answer');
  assert.deepEqual(acts(el), [false, true, false], 'Answer alone: no Open beside it, no second action');
  assert.equal(q(btn, '.chat-run-act-label').textContent, 'Answer');
  assert.equal(btn.hasAttribute('data-min-level'), false, 'the result\'s Advanced mark is not on the wait\'s action');
  click(m, btn);
  assert.deepEqual(m.calls, [['answer']]);
  m.calls.length = 0;
  // A wait with no action of its own leaves the row to the result.
  paint(m, card({ state: 'ready', word: 'Ready to ship', result,
    wait: { kind: 'clock', title: 'Waiting for checks', text: '', act: null } }), {}, el);
  assert.equal(q(el, '.chat-run-acts').dataset.act, 'create-pr');
  assert.deepEqual(acts(el), [true, true, false]);
  assert.equal(shown(btn, '.chat-run-act-go'), false, 'the arrow left with Answer');
  click(m, btn);
  assert.deepEqual(m.calls, [['createPr']]);
  m.calls.length = 0;
  // A failed run's Open wins over a result's link.
  paint(m, card({ state: 'failed', word: 'Failed', result: { act: { id: 'view-pr', label: 'View PR', href: URL_PR } },
    wait: { kind: 'failed', title: 'npm test exited 1', text: '', act: { id: 'open', label: 'Open' } } }), {}, el);
  assert.deepEqual(acts(el), [true, false, false]);
  // No action anywhere: no row.
  paint(m, card(), {}, el);
  assert.equal(shown(el, '.chat-run-acts'), false);
});

test('the newest file: a quiet row at the foot with the file\'s bare name giving way in its middle, "Open {name}" as its label for a reader, "+{more}", and openFile gets its path', () => {
  const m = mount();
  const long = '10-12-26-tracker-runs-chat-outside-review.md';
  const el = paint(m, card({ file: { path: `docs/${long}`, name: long, more: 2 } }));
  const pill = q(el, '.chat-run-foot > button.chat-run-file');
  assert.equal(pill.className, 'row-btn chat-run-file');
  assert.equal(pill.type, 'button');
  assert.equal(pill.hidden, false);
  // The name alone is drawn, in two parts: the head gives way, the tail stays whole; "Open" is in the accessible name.
  const name = q(pill, '.chat-run-file-name');
  assert.deepEqual([...name.children].map((n) => [n.className, n.textContent]),
    [['chat-run-file-head', '10-12-26-tracker-runs-chat-outside'], ['chat-run-file-tail', '-review.md']]);
  assert.equal(name.textContent, long, 'the two parts are the whole name');
  assert.equal(name.getAttribute('title'), long);
  assert.equal(q(pill, '.chat-run-file-ic').style.width, '15px', 'a 15px glyph');
  assert.equal(pill.getAttribute('aria-label'), `Open ${long}`);
  assert.equal(q(pill, '.chat-run-file-more').textContent, '+2');
  assert.deepEqual([...pill.children].map((n) => n.className),
    ['ic chat-run-file-ic', 'chat-run-file-name', 'chat-run-file-more', 'ic chat-run-file-go'], 'the file icon, the name, the count, a chevron');
  assert.ok(q(pill, '.chat-run-file-ic svg') && q(pill, '.chat-run-file-go svg'));
  click(m, pill);
  assert.deepEqual(m.calls, [['openFile', `docs/${long}`]]);
  paint(m, card({ file: { path: 'a.md', name: 'a.md', more: 0 } }), {}, el);
  assert.equal(q(pill, '.chat-run-file-name').textContent, 'a.md');
  assert.equal(q(pill, '.chat-run-file-head').textContent, 'a.md', 'a short name is all head');
  assert.equal(q(pill, '.chat-run-file-tail').textContent, '');
  assert.equal(pill.getAttribute('aria-label'), 'Open a.md');
  assert.equal(shown(el, '.chat-run-file-more'), false);
  // No file, or one with no path: no pill.
  paint(m, card({ file: { path: '', name: 'ghost.md', more: 0 } }), {}, el);
  assert.equal(pill.hidden, true);
  paint(m, card(), {}, el);
  assert.equal(pill.hidden, true);
});

test('a card whose file has a list hands the list on with its path: the viewer walks the run\'s files', () => {
  const m = mount();
  const list = [{ relPath: 'plan-split.json', kind: 'split', nodeId: 'n_split', stepKey: 'x:n_split:1', cycle: 1 },
    { relPath: 'p1t1-plan.md', kind: 'plan', nodeId: 'n_plan', stepKey: 'x:n_plan:1:p1t1', cycle: 1 }];
  const el = paint(m, card({ file: { path: 'p1t1-plan.md', name: 'p1t1-plan.md', more: 1, list } }));
  click(m, q(el, '.chat-run-foot > button.chat-run-file'));
  assert.deepEqual(m.calls, [['openFile', 'p1t1-plan.md', list]]);
  // An empty list is no list: the path alone, as before.
  paint(m, card({ file: { path: 'a.md', name: 'a.md', more: 0, list: [] } }), {}, el);
  click(m, q(el, '.chat-run-foot > button.chat-run-file'));
  assert.deepEqual(m.calls[1], ['openFile', 'a.md']);
});

test('the checks strip: one cell per check, in its state; what the run waits on is the note under the cells, and the wait block is then not drawn', () => {
  const m = mount();
  const wait = { kind: 'clock', title: 'Waiting for checks', text: '2 of 4 passed', act: null };
  const el = paint(m, card({ state: 'in-review', strip: ['done', 'done', 'work', 'failed'], wait }));
  assert.equal(shown(el, '.chat-run-strip'), true);
  const cells = [...el.querySelectorAll('.chat-run-strip > .chat-cells > .chat-cell')];
  assert.deepEqual(cells.map((c) => c.dataset.state), ['done', 'done', 'work', 'failed']);
  assert.equal(q(el, '.chat-cells').getAttribute('aria-label'), '2 of 4 checks passed');
  assert.equal(q(el, '.chat-cells').getAttribute('role'), 'img');
  // The note: the wait's title · its text. The block that would say the same is hidden.
  assert.equal(q(el, '.chat-run-strip > .chat-run-strip-note').textContent, 'Waiting for checks · 2 of 4 passed');
  assert.equal(shown(el, '.chat-run-wait'), false);
  paint(m, card({ state: 'in-review', strip: ['done', 'work'], wait: { ...wait, text: '' } }), {}, el);
  assert.equal(q(el, '.chat-run-strip-note').textContent, 'Waiting for checks', 'no text, no dot');
  paint(m, card({ strip: ['done', 'done'] }), {}, el);
  assert.equal(el.querySelectorAll('.chat-cell').length, 2, 'cells go with the checks');
  assert.equal(q(el, '.chat-run-strip-note').textContent, '', 'nothing waits: an empty note (the stylesheet hides it)');
  // The wait's action is still the card's: the note takes the block's words, not its button.
  paint(m, card({ state: 'failed', strip: ['done', 'failed'],
    wait: { kind: 'failed', title: 'A check failed', text: '', act: { id: 'open', label: 'Open' } } }), {}, el);
  assert.equal(shown(el, '.chat-run-wait'), false);
  assert.deepEqual(acts(el), [true, false, false]);
  // No checks: no strip, and the wait block is drawn again.
  paint(m, card({ wait }), {}, el);
  assert.equal(shown(el, '.chat-run-strip'), false);
  assert.equal(shown(el, '.chat-run-wait'), true);
  assert.equal(q(el, '.chat-run-wait-title').textContent, 'Waiting for checks');
  paint(m, card({ strip: [], wait }), {}, el);
  assert.equal(shown(el, '.chat-run-strip'), false, 'an empty list is no strip');
  assert.equal(shown(el, '.chat-run-wait'), true);
});

test('the fold button: the run\'s name is the card\'s heading and its fold; it says Fold or Unfold with the name, a press calls fold, and it is one button across repaints', () => {
  const m = mount();
  const c = cardOf(3);
  const el = paint(m, c);
  const fold = q(el, '.chat-run-top > h3.chat-run-title > button.chat-run-fold');
  assert.ok(fold, 'the heading holds the button');
  assert.equal(fold.type, 'button');
  assert.deepEqual([...fold.children].map((n) => n.className),
    ['chat-run-mark', 'chat-run-name', 'chat-run-short', 'chat-run-hides', 'ic chat-run-chev'],
    'the mark, the name, the short word, the count of the cards it hides, the chevron');
  assert.equal(q(fold, '.chat-run-mark').getAttribute('aria-hidden'), 'true', 'the short word beside the mark names the state');
  assert.ok(q(fold, '.chat-run-chev svg'));
  assert.equal(q(fold, '.chat-run-name').textContent, 'Fix the login');
  assert.deepEqual([fold.getAttribute('aria-expanded'), fold.getAttribute('aria-label')], ['true', 'Fold Fix the login']);
  click(m, fold);
  assert.deepEqual(m.calls, [['fold']], 'the column folds the group: the card only says it was pressed');
  assert.equal(el.hasAttribute('data-folded'), false, 'a press alone folds nothing: the next paint says so');
  // Folded by the next paint: the same button, so the focus stays on it.
  fold.focus();
  paint(m, c, { folded: true }, el);
  assert.equal(q(el, '.chat-run-fold'), fold);
  assert.equal(m.doc.activeElement, fold);
  assert.deepEqual([fold.getAttribute('aria-expanded'), fold.getAttribute('aria-label')], ['false', 'Unfold Fix the login']);
  click(m, fold);
  assert.deepEqual(m.calls, [['fold'], ['fold']], 'one handler for both ways');
  // A new title renames the card, its heading and the button.
  paint(m, c, { title: 'Team invites' }, el);
  assert.equal(el.getAttribute('aria-label'), 'Team invites');
  assert.equal(q(fold, '.chat-run-name').textContent, 'Team invites');
  assert.equal(fold.getAttribute('aria-label'), 'Fold Team invites');
  // No title: the card is named by its word, the heading reads Run.
  paint(m, c, { title: '' }, el);
  assert.equal(el.getAttribute('aria-label'), 'Building');
  assert.equal(q(fold, '.chat-run-name').textContent, 'Run');
  assert.equal(fold.getAttribute('aria-label'), 'Fold run');
  // No fold handler: a press does nothing and throws nothing.
  const m2 = mount();
  delete m2.handlers.fold;
  click(m2, q(paint(m2, c), '.chat-run-fold'));
  assert.deepEqual(m2.calls, []);
});

// Chat widgets fixes C13: the fold says how many docked cards it hides now, or would hide; a folded card that hides
// cards shows +N before the arrow.
test('the fold names the cards it hides: none, 1 card, 2 cards; +N only on a folded card that hides some', () => {
  const m = mount();
  const c = cardOf(3);
  const el = paint(m, c);
  const fold = q(el, '.chat-run-fold');
  const hides = q(fold, '.chat-run-hides');
  assert.equal(hides.getAttribute('aria-hidden'), 'true', 'the button\'s name says it in words');
  const seen = (opts) => {
    paint(m, c, opts, el);
    return [fold.getAttribute('aria-label'), hides.hidden, hides.textContent];
  };
  assert.deepEqual(seen({ hides: 0 }), ['Fold Fix the login', true, '']);
  assert.deepEqual(seen({ hides: 1 }), ['Fold Fix the login and its 1 card', true, '+1'], 'open: the name says it, no count');
  assert.deepEqual(seen({ hides: 2 }), ['Fold Fix the login and its 2 cards', true, '+2']);
  assert.deepEqual(seen({ folded: true, hides: 2 }), ['Unfold Fix the login and its 2 cards', false, '+2']);
  assert.deepEqual(seen({ folded: true, hides: 1 }), ['Unfold Fix the login and its 1 card', false, '+1']);
  assert.deepEqual(seen({ folded: true, hides: 0 }), ['Unfold Fix the login', true, ''], 'folded, hiding nothing: no count');
  assert.deepEqual(seen({ folded: true }), ['Unfold Fix the login', true, ''], 'no hides: none');
  assert.deepEqual(seen({ folded: true, hides: -1 }), ['Unfold Fix the login', true, ''], 'not a count: none');
  assert.equal(hides.nextElementSibling, q(fold, '.chat-run-chev'), 'before the arrow');
});

test('folded: the top row alone (this replaces "the head, the line, the wait and the result stay"): the state\'s mark, the name and the state\'s short word; the clock and everything under the row go; no line names the widgets it hides', () => {
  const m = mount();
  const c = { ...cardOf(3), sub: 'task 3 of 8', wait: { kind: 'clock', title: 'Waiting for checks', text: '', act: null },
    file: { path: 'a.md', name: 'a.md', more: 0 }, result: { act: { id: 'open', label: 'Open' } } };
  const el = paint(m, c, { folded: true, sum: 'Plans 1 of 4 built · Tests 212 of 214 pass' });
  assert.equal(el.dataset.folded, 'true');
  assert.equal(el.hasAttribute('data-empty'), false);
  assert.equal(shown(el, '.chat-run-top'), true);
  assert.equal(q(el, '.chat-run-fold').getAttribute('aria-expanded'), 'false');
  // The row: the mark (the state's own dot), the name, the short word.
  assert.equal(shown(el, '.chat-run-mark'), true);
  assert.equal(q(el, '.chat-run-mark > .status-dot').dataset.state, 'working');
  assert.equal(q(el, '.chat-run-name').textContent, 'Fix the login');
  assert.equal(shown(el, '.chat-run-short'), true);
  assert.equal(q(el, '.chat-run-short').textContent, 'Working', 'the state\'s short word, not the card\'s large one (Building)');
  assert.equal(shown(el, '.chat-run-time'), false, 'no clock on a folded card');
  for (const sel of UNDER_TOP) assert.equal(shown(el, sel), false, `${sel} is hidden`);
  assert.equal(shown(paint(m, { ...c, prRef: 'PR #12', sub: 'PR #12', changes: { files: 2, added: 1, removed: 1 } }, { folded: true }), '.chat-run-change'),
    false, 'the facts line is under the row too');
  assert.equal(el.querySelector('.chat-run-sum'), null);
  assert.ok(!el.textContent.includes('Plans 1 of 4 built'), 'a sum handed in is not painted');
  // The strip is under the row too.
  const el2 = paint(m, { ...c, strip: ['done', 'work'] }, { folded: true });
  for (const sel of UNDER_TOP) assert.equal(shown(el2, sel), false, `${sel} is hidden`);
  // Unfolded again: the card comes back whole, and the mark and the short word go.
  paint(m, c, { folded: false }, el);
  assert.equal(el.hasAttribute('data-folded'), false);
  assert.equal(q(el, '.chat-run-fold').getAttribute('aria-expanded'), 'true');
  for (const sel of ['.chat-run-time', ...UNDER_TOP.filter((s) => s !== '.chat-run-strip'), '.chat-run-more', '.chat-run-file', '.chat-run-acts']) {
    assert.equal(shown(el, sel), true, `${sel} shows`);
  }
  assert.equal(shown(el, '.chat-run-mark'), false);
  assert.equal(shown(el, '.chat-run-short'), false);
});

test('the folded card\'s mark and short word, by state: the check for a run that ended well, else the state\'s own dot; Needs you in the asking tone; a state with no dot has no mark', () => {
  const m = mount();
  let el = null;
  const fold = (over) => { el = paint(m, card(over), { folded: true }, el); return el; };
  // [state, the short word, its tone, a check]
  const rows = [
    ['working', 'Working', undefined, false], ['paused', 'Paused', undefined, false], ['stopped', 'Stopped', undefined, false],
    ['needs-you', 'Needs you', 'ask', false], ['failed', 'Failed', 'failed', false],
    ['ready', 'Ready', 'done', true], ['in-review', 'In review', 'done', true], ['merged', 'Merged', 'done', true],
    ['done', 'Done', 'done', true],
  ];
  for (const [state, word, tone, check] of rows) {
    fold({ state, word: 'A longer word' });
    const dot = q(el, '.chat-run-mark > .status-dot');
    assert.equal(shown(el, '.chat-run-mark'), true, state);
    assert.equal(dot.dataset.state, state);
    assert.equal(dot.classList.contains('is-done-check'), check, `${state}: ${check ? 'the done check' : 'its own dot'}`);
    assert.equal(dot.dataset.symbol === 'check', check, state);
    assert.deepEqual([shown(el, '.chat-run-short'), q(el, '.chat-run-short').textContent, q(el, '.chat-run-short').dataset.tone],
      [true, word, tone], state);
  }
  assert.equal(q(el, '.chat-run-mark').getAttribute('aria-hidden'), 'true', 'the check is not read twice: Done stands beside it');
  // A state the app does not know: no dot, no word; the row is the name.
  fold({ state: 'odd', word: 'Odd' });
  assert.equal(shown(el, '.chat-run-mark'), false);
  assert.equal(shown(el, '.chat-run-short'), false);
  assert.equal(q(el, '.status-dot').className, 'status-dot');
  assert.equal(q(el, '.chat-run-short').hasAttribute('data-tone'), false);
});

// Chat widgets fixes C5: the folded card's word is the card's `short` (the model's word); the state's word only without one.
test('a folded Done card reads Done, not Ready: the card\'s short word wins over the state\'s', () => {
  const m = mount();
  const run = { ...moment(7), branch: { source: 'main', feature: 'f', branchDeleted: { reason: 'unchanged', at: 'x' } } };
  const model = runModel(run, { now: NOW });
  const c = runCardOf({ run, model, line: runLine({ run, model, end: lineEndFor({ run, model }) }), now: NOW });
  assert.equal(c.state, 'ready');
  const el = paint(m, c, { folded: true });
  assert.deepEqual([shown(el, '.chat-run-short'), q(el, '.chat-run-short').textContent, q(el, '.chat-run-short').dataset.tone],
    [true, 'Done', 'done']);
  paint(m, card({ state: 'ready', short: 'Finishing' }), { folded: true }, el);
  assert.equal(q(el, '.chat-run-short').textContent, 'Finishing');
  paint(m, card({ state: 'stopped', short: 'Deleted' }), { folded: true }, el);
  assert.equal(q(el, '.chat-run-short').textContent, 'Deleted', 'the gone card');
  paint(m, card({ state: 'ready' }), { folded: true }, el);
  assert.equal(q(el, '.chat-run-short').textContent, 'Ready', 'a card without one: the state\'s word');
});

test('no facts yet ({}): the card is its top row alone, the run\'s name and the fold; the facts fill the same card', () => {
  const m = mount();
  const el = paint(m, {});
  assert.equal(el.dataset.empty, 'true');
  assert.equal(el.dataset.state, '');
  assert.equal(el.hasAttribute('data-folded'), false);
  assert.equal(el.getAttribute('aria-label'), 'Fix the login');
  assert.equal(shown(el, '.chat-run-top'), true);
  assert.equal(q(el, '.chat-run-name').textContent, 'Fix the login');
  for (const sel of ['.chat-run-mark', '.chat-run-short', '.chat-run-time', '.chat-run-change', ...UNDER_TOP]) assert.equal(shown(el, sel), false, `${sel} is hidden`);
  assert.equal(q(el, '.status-dot').className, 'status-dot', 'no state, no dot');
  assert.equal(el.textContent, 'Fix the loginOpen', 'the name, and the hidden Open\'s fixed word: nothing else');
  click(m, q(el, '.chat-run-fold'));
  assert.deepEqual(m.calls, [['fold']], 'it folds before its facts come');
  // Folded with no facts: both marks, still the row alone.
  paint(m, {}, { folded: true }, el);
  assert.deepEqual([el.dataset.empty, el.dataset.folded], ['true', 'true']);
  assert.equal(shown(el, '.chat-run-mark'), false);
  // Not an object: the same card.
  const el2 = paint(m, null);
  assert.equal(el2.dataset.empty, 'true');
  // The facts come: the same element, no longer empty.
  assert.equal(paint(m, cardOf(3), {}, el), el);
  assert.equal(el.hasAttribute('data-empty'), false);
  assert.equal(el.dataset.state, 'working');
  for (const sel of ['.chat-run-time', '.chat-run-state', '.chat-run-word', '.chat-run-sub', '.chat-run-line', '.chat-run-foot']) {
    assert.equal(shown(el, sel), true, `${sel} shows`);
  }
});

test('the state is one line: the word, then the detail, which is hidden when empty', () => {
  const m = mount();
  const el = paint(m, card({ state: 'merged', word: 'Merged into feat/chat-flow', short: 'Merged', sub: '' }));
  const line = q(el, 'p.chat-run-state');
  assert.deepEqual([...line.children].map((n) => [n.tagName, n.className]), [['SPAN', 'chat-run-word'], ['SPAN', 'chat-run-sub']]);
  assert.equal(q(line, '.chat-run-word').textContent, 'Merged');
  assert.equal(q(line, '.chat-run-word').dataset.tone, 'done');
  assert.equal(q(line, '.chat-run-sub').textContent, 'into feat/chat-flow');
  assert.equal(shown(el, '.chat-run-sub'), true);
  paint(m, card({ state: 'done', word: 'Done', short: 'Done', sub: '' }), {}, el);
  assert.equal(q(line, '.chat-run-word').textContent, 'Done');
  assert.equal(shown(el, '.chat-run-sub'), false, 'no detail: hidden');
  assert.equal(shown(el, '.chat-run-state'), true);
  assert.equal(q(line, '.chat-run-word').hasAttribute('data-fit'), false);
  // Every part is text: a word or a detail with markup stays text.
  paint(m, card({ word: '<b>x</b>', sub: '<img src=x onerror=1>' }), {}, el);
  assert.equal(q(line, '.chat-run-word').textContent, '<b>x</b>');
  assert.equal(q(line, '.chat-run-sub').textContent, '<img src=x onerror=1>');
  assert.equal(el.querySelector('.chat-run-state b, .chat-run-state img'), null);
});

test('stateWords: the word, its detail and the facts', () => {
  const MERGED = { state: 'merged', word: 'Merged into feat/chat-flow', short: 'Merged', sub: 'PR #1913', prRef: 'PR #1913',
    changes: { files: 14, added: 684, removed: 20 } };
  const rows = [
    [MERGED, ['Merged', 'into feat/chat-flow', 'PR #1913 \u00b7 14 files \u00b7 +684 \u221220', 'PR #1913, 14 files changed, 684 lines added, 20 removed']],
    [{ state: 'done', word: 'Done', sub: 'all 3 steps passed', changes: null }, ['Done', 'all 3 steps passed', '', '']],
    [{ state: 'ready', word: 'Ready to ship', sub: 'all 3 steps passed', changes: { files: 9, added: 412, removed: 88 } },
      ['Ready to ship', 'all 3 steps passed', '9 files \u00b7 +412 \u221288', '9 files changed, 412 lines added, 88 removed']],
    [{ state: 'working', word: 'Building', short: 'Working', sub: 'task 3 of 5' }, ['Building', 'task 3 of 5', '', '']],
    [{ state: 'failed', word: 'Failed at Review', short: 'Failed', sub: 'task 3 of 5' }, ['Failed', 'at Review, task 3 of 5', '', '']],
    [{ state: 'needs-you', word: 'Waiting for your answer', sub: '1 question', wait: { kind: 'ask', title: 'Plan asks', text: '' } },
      ['Needs you', '1 question', '', '']],
    [{ state: 'needs-you', word: 'Checks failing', sub: 'PR #12', prRef: 'PR #12', wait: { kind: 'clock', title: 'x' } },
      ['Checks failing', '', 'PR #12', 'PR #12']],
    [{ state: 'in-review', word: 'Pull request open', sub: 'PR #12 \u00b7 checks passing', prRef: '' },
      ['Pull request open', 'PR #12 \u00b7 checks passing', '', '']],
    // A word that starts with the short word but goes on with another word is not split.
    [{ state: 'ready', word: 'Ready to ship', short: 'Ready', sub: '' }, ['Ready to ship', '', '', '']],
    [{ state: 'merged', word: 'Merged with main', short: 'Merged', sub: '' }, ['Merged', 'with main', '', '']],
    [{}, ['', '', '', '']],
    [null, ['', '', '', '']],
    ['odd', ['', '', '', '']],
  ];
  for (const [c, want] of rows) {
    const got = stateWords(c);
    assert.deepEqual([got.word, got.detail, got.facts, got.factsLabel], want, JSON.stringify(c));
    for (const v of Object.values(got)) assert.equal(typeof v, 'string');
  }
});

test('an external link\'s icon is 14px', () => {
  const m = mount();
  const el = paint(m, card({ state: 'merged', word: 'Merged', result: { act: { id: 'view-pr', label: 'View PR', href: URL_PR } } }));
  const link = q(el, '.chat-run-act-link');
  assert.equal(link.hidden, false);
  assert.equal(link.querySelector('.ic').style.width, '14px');
});

test('a file name with markup is text', () => {
  const m = mount();
  const evil = '<img src=x onerror=alert(1)>-and-a-long-tail.md';
  const el = paint(m, card({ file: { path: 'x.md', name: evil, more: 0 } }));
  const name = q(el, '.chat-run-file-name');
  assert.equal(name.textContent, evil);
  assert.equal(name.getAttribute('title'), evil);
  assert.equal(el.querySelector('.chat-run-file img'), null);
});

test('a repaint with nothing new writes nothing; a new now moves the clock alone', () => {
  const m = mount();
  const c = { ...cardOf(3), clock: { ms: 60000, since: NOW - 5000 }, file: { path: 'a.md', name: 'a.md', more: 1 },
    wait: { kind: 'pause', title: 'Paused', text: 't', act: { id: 'resume', label: 'Resume' } },
    strip: ['done', 'work'] };
  const ended = { ...c, state: 'ready', clock: { ms: 1862000, since: null }, result: { act: { id: 'create-pr', label: 'Create PR' } },
    changes: { files: 14, added: 1204, removed: 318 } };
  const asks = { ...cardOf(3), state: 'needs-you', word: 'Waiting for your answer',
    wait: { kind: 'ask', title: 'Plan asks', text: 'Which database?', act: { id: 'answer', label: 'Answer' } } };
  const el2 = paint(m, ended, { folded: true });
  const el3 = paint(m, {});
  const el4 = paint(m, asks);
  const el = paint(m, c);
  const mo = new m.win.MutationObserver(() => {});
  mo.observe(m.host, { subtree: true, childList: true, attributes: true, characterData: true });
  assert.equal(paint(m, c, {}, el), el, 'the same element');
  paint(m, { ...c }, {}, el);
  paint(m, { ...ended }, { folded: true }, el2);
  paint(m, {}, {}, el3);
  paint(m, { ...asks }, {}, el4);
  assert.deepEqual(mo.takeRecords(), [], 'an equal paint queues no record');
  paint(m, c, { now: NOW + 1000 }, el);
  const recs = mo.takeRecords();
  assert.ok(recs.length > 0);
  assert.ok(recs.every((r) => r.target === q(el, '.chat-run-time') || r.target.parentNode === q(el, '.chat-run-time')),
    'only the clock changed');
  assert.equal(q(el, '.chat-run-time').textContent, '1:06');
  // A folded card's clock is not shown, and a tick still writes nothing but its text.
  paint(m, { ...ended, clock: { ms: 60000, since: NOW - 5000 } }, { folded: true }, el2);
  mo.takeRecords();
  paint(m, { ...ended, clock: { ms: 60000, since: NOW - 5000 } }, { folded: true, now: NOW + 1000 }, el2);
  assert.ok(mo.takeRecords().every((r) => r.target === q(el2, '.chat-run-time') || r.target.parentNode === q(el2, '.chat-run-time')));
  assert.equal(shown(el2, '.chat-run-time'), false);
});

// Chat widgets fixes C5: an ended run says how big its change is, on one quiet line of its own.
test('the facts line: under the state line, "14 files · +1,204 −318", named in full for a reader; 1 file; hidden folded, without a change and with no facts', () => {
  const m = mount();
  const c = card({ state: 'ready', word: 'Ready to ship', sub: 'in main', clock: { ms: 1862000, since: null },
    changes: { files: 14, added: 1204, removed: 318 }, result: { act: { id: 'open', label: 'Open' } } });
  const el = paint(m, c);
  const line = q(el, 'p.chat-run-change');
  assert.equal(line.previousElementSibling, q(el, '.chat-run-state'), 'under the state line');
  assert.equal(line.nextElementSibling, q(el, '.chat-run-wait'), 'over the wait and the status line, a line of its own');
  assert.equal(line.textContent, '14 files \u00b7 +1,204 \u2212318');
  assert.equal(line.getAttribute('aria-label'), '14 files changed, 1,204 lines added, 318 removed');
  assert.equal(line.getAttribute('role'), 'img', 'the label stands for the words');
  assert.equal(shown(el, '.chat-run-change'), true);
  paint(m, { ...c, changes: { files: 1, added: 1, removed: 0 } }, {}, el);
  assert.equal(line.textContent, '1 file \u00b7 +1 \u22120');
  assert.equal(line.getAttribute('aria-label'), '1 file changed, 1 line added, 0 removed');
  paint(m, { ...c, changes: { files: 2, added: 12345, removed: 1 } }, {}, el);
  assert.equal(line.textContent, '2 files \u00b7 +12,345 \u22121');
  assert.equal(line.getAttribute('aria-label'), '2 files changed, 12,345 lines added, 1 removed');
  // Folded, the card is its top row alone; unfolded, the line is back.
  paint(m, c, { folded: true }, el);
  assert.equal(shown(el, '.chat-run-change'), false, 'hidden on a folded card');
  paint(m, c, {}, el);
  assert.equal(shown(el, '.chat-run-change'), true);
  assert.equal(q(el, 'p.chat-run-change'), line, 'the same line across repaints');
  paint(m, { ...c, changes: null }, {}, el);
  assert.equal(shown(el, '.chat-run-change'), false, 'no change: no line');
  paint(m, { ...c, changes: { files: 0, added: 5, removed: 1 } }, {}, el);
  assert.equal(shown(el, '.chat-run-change'), false, 'no file changed: no line');
  paint(m, {}, {}, el);
  assert.equal(shown(el, '.chat-run-change'), false, 'no facts yet');
  // A card from the run's own data: the results of an ended run.
  const done = paint(m, { ...cardOf(3), state: 'ready', changes: { files: 3, added: 40, removed: 2 } });
  assert.equal(q(done, '.chat-run-change').textContent, '3 files \u00b7 +40 \u22122');
  // The pull request's ref leads the line, and leaves the detail.
  paint(m, { ...c, state: 'merged', word: 'Merged into main', short: 'Merged', sub: 'PR #1913', prRef: 'PR #1913' }, {}, el);
  assert.equal(line.textContent, 'PR #1913 \u00b7 14 files \u00b7 +1,204 \u2212318');
  assert.equal(line.getAttribute('aria-label'), 'PR #1913, 14 files changed, 1,204 lines added, 318 removed');
  assert.equal(line.getAttribute('role'), 'img');
  assert.equal(q(el, '.chat-run-sub').textContent, 'into main', 'the ref is not said twice');
  // A ref alone.
  paint(m, { ...c, state: 'needs-you', word: 'Checks failing', sub: 'PR #12', prRef: 'PR #12', changes: null }, {}, el);
  assert.equal(line.textContent, 'PR #12');
  assert.equal(line.getAttribute('aria-label'), 'PR #12');
  assert.equal(shown(el, '.chat-run-change'), true);
  assert.equal(shown(el, '.chat-run-sub'), false);
  // Neither: hidden.
  paint(m, { ...c, prRef: '', changes: null }, {}, el);
  assert.equal(shown(el, '.chat-run-change'), false);
});

test('the size of the change: an equal paint writes nothing; a new count rewrites the line alone', () => {
  const m = mount();
  const c = card({ state: 'ready', word: 'Ready to ship', sub: 'in main', clock: { ms: 1862000, since: null },
    changes: { files: 14, added: 1204, removed: 318 }, result: { act: { id: 'open', label: 'Open' } } });
  const el = paint(m, c);
  const folded = paint(m, c, { folded: true });
  const mo = new m.win.MutationObserver(() => {});
  mo.observe(m.host, { subtree: true, childList: true, attributes: true, characterData: true });
  paint(m, { ...c, changes: { ...c.changes } }, {}, el);
  paint(m, { ...c, changes: { ...c.changes } }, { folded: true }, folded);
  assert.deepEqual(mo.takeRecords(), [], 'an equal paint queues no record');
  paint(m, { ...c, changes: { files: 15, added: 1204, removed: 318 } }, {}, el);
  const line = q(el, '.chat-run-change');
  const recs = mo.takeRecords();
  assert.ok(recs.length > 0);
  assert.ok(recs.every((r) => r.target === line || r.target.parentNode === line), 'only the change line changed');
});

test('a card with no state and no clock still paints: it is named by its word, with no clock and a bare dot', () => {
  const m = mount();
  const el = paint(m, { word: 'Run' }, { title: '' });
  assert.equal(el.getAttribute('aria-label'), 'Run');
  assert.equal(el.hasAttribute('data-empty'), false, 'a word is a fact');
  assert.equal(q(el, '.chat-run-word').textContent, 'Run');
  assert.equal(shown(el, '.chat-run-word'), true);
  assert.equal(shown(el, '.chat-run-time'), false);
  assert.equal(shown(el, '.chat-run-sub'), false);
  assert.equal(q(el, '.status-dot').className, 'status-dot');
});

test('a card with no line hides the line host, folded or not: the status line\'s painter hides a host it has no line for, and the card does not show it again', () => {
  // An empty host that shows would hold the line's own space between the sub-line and what follows.
  const m = mount();
  const el = paint(m, { word: 'Run' }, { title: '' });
  assert.equal(q(el, '.chat-run-line').children.length, 0, 'precondition: no line is drawn');
  assert.equal(shown(el, '.chat-run-line'), false, 'no line, no host');
  const el2 = paint(m, card({ line: null }));
  assert.equal(shown(el2, '.chat-run-line'), false, 'a working card whose line has not come');
  // Folded and unfolded again, it stays hidden; a line that comes shows it.
  paint(m, card({ line: null }), { folded: true }, el2);
  paint(m, card({ line: null }), { folded: false }, el2);
  assert.equal(shown(el2, '.chat-run-line'), false);
  paint(m, cardOf(3), {}, el2);
  assert.equal(shown(el2, '.chat-run-line'), true);
  paint(m, card({ line: null }), {}, el2);
  assert.equal(shown(el2, '.chat-run-line'), false, 'the line left: the host hides again');
});

test('the fold button is described by the short word, so a folded card\'s state is spoken though the button\'s name stands in for its content; every card has an id of its own', () => {
  const m = mount();
  const a = paint(m, card({ state: 'needs-you', word: 'Waiting for your answer' }), { folded: true });
  const b = paint(m, card({ state: 'ready', word: 'Ready to ship' }), { folded: true });
  for (const [el, word] of [[a, 'Needs you'], [b, 'Ready']]) {
    const fold = q(el, '.chat-run-fold');
    const short = q(el, '.chat-run-short');
    assert.equal(fold.getAttribute('aria-label'), 'Unfold Fix the login', 'the name replaces the content');
    assert.ok(short.id, 'the short word has an id');
    assert.equal(fold.getAttribute('aria-describedby'), short.id);
    assert.equal(short.textContent, word, 'what a screen reader says after the name');
  }
  assert.notEqual(q(a, '.chat-run-short').id, q(b, '.chat-run-short').id);
});

// Chat widgets fixes C12: the name and the file's name take two lines at most; the whole text is their title.
test('the run\'s name and the file\'s name carry their whole text as a title, written only when it changes', () => {
  const m = mount();
  const long = 'Tracker runs mark the chat as outside, and the follows line says so';
  const file = { path: 'docs/plans/tracker-runs-mark-the-chat.md', name: 'tracker-runs-mark-the-chat.md', more: 0 };
  const el = paint(m, card({ file }), { title: long });
  const name = q(el, '.chat-run-name');
  const fileName = q(el, '.chat-run-file-name');
  assert.equal(name.textContent, long);
  assert.equal(name.getAttribute('title'), long);
  assert.equal(fileName.getAttribute('title'), 'tracker-runs-mark-the-chat.md');
  // A card with no title says Run, and so does its title.
  const bare = paint(m, card(), { title: '' });
  assert.equal(q(bare, '.chat-run-name').getAttribute('title'), 'Run');
  // An equal paint writes nothing; a new name rewrites the title (and the text) alone.
  const mo = new m.win.MutationObserver(() => {});
  mo.observe(m.host, { subtree: true, childList: true, attributes: true, characterData: true });
  paint(m, card({ file: { ...file } }), { title: long }, el);
  assert.deepEqual(mo.takeRecords(), [], 'an equal paint queues no record');
  paint(m, card({ file: { ...file, name: 'b.md' } }), { title: 'Plan: tracker runs' }, el);
  const recs = mo.takeRecords();
  assert.ok(recs.some((r) => r.type === 'attributes' && r.attributeName === 'title' && r.target === name));
  assert.ok(recs.some((r) => r.type === 'attributes' && r.attributeName === 'title' && r.target === fileName));
  assert.equal(name.getAttribute('title'), 'Plan: tracker runs');
  assert.equal(fileName.getAttribute('title'), 'b.md');
  // Folded, the name is the same element with the same title.
  paint(m, card({ file: { ...file, name: 'b.md' } }), { title: 'Plan: tracker runs', folded: true }, el);
  assert.deepEqual(mo.takeRecords().filter((r) => r.target === name && r.attributeName === 'title'), []);
  assert.equal(name.getAttribute('title'), 'Plan: tracker runs');
});

test('the reviewer\'s stop: the wait text carries the whole reason as its tooltip; the next wait clears it', () => {
  const m = mount();
  const long = 'z'.repeat(1200);
  const el = paint(m, card({ state: 'stopped', wait: { kind: 'failed', title: 'Stopped by the reviewer', text: long.slice(0, 199) + '…', tip: long, act: { id: 'open', label: 'Open' } } }));
  assert.equal(q(el, '.chat-run-wait-text').title, long);
  paint(m, card({ state: 'stopped', wait: { kind: 'failed', title: 'Stopped', text: 'x', act: { id: 'open', label: 'Open' } } }), {}, el);
  assert.equal(q(el, '.chat-run-wait-text').hasAttribute('title'), false);
});
