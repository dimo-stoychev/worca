// test/ui-run-overview.test.mjs — the run page's Overview cards (run page restyle plan 2, run 05): the Progress card's
// numerals and headline (C2), the row that needs you's painter (C4), Now (C6) and Result (C7). The module alone, in its
// own JSDOM document, no app boot. Nothing on the page calls these painters yet (runs 6 to 8 mount them).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';

// Loaded per test, so a missing export fails each test by name instead of the whole file at once.
const load = () => import('../ui/public/run-overview.mjs');

const trackDom = useDomRelease(afterEach);
const newDom = () => trackDom(new JSDOM('<!doctype html><body></body>'));
const newDoc = () => newDom().window.document;

// app.js's formatters (fmtDuration, fmtUsd), which the page passes: '' for a non-finite figure.
const USD = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function fmtDuration(ms) {
  const v = Number(ms);
  if (!Number.isFinite(v) || v < 0) return '';
  const s = Math.round(v / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}
function fmtUsd(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '';
  if (v > 0 && v < 0.01) return '<$0.01';
  return `$${USD.format(v)}`;
}
const FMT = { duration: fmtDuration, usd: fmtUsd };

/** The Progress card as C1 draws it. */
function leadCard(doc) {
  const host = doc.body.appendChild(doc.createElement('div'));
  host.innerHTML = '<section class="rov-card rov-lead" aria-label="Progress"><div class="rov-head"><div class="rov-words">'
    + '<h2 class="rov-headline"></h2><span class="rov-sub"></span></div><dl class="rov-nums"></dl></div>'
    + '<div class="rov-line"><i class="probe"></i></div><div class="rov-need" hidden><span class="rov-need-ic"></span></div></section>';
  return host.firstElementChild;
}

// ── C2: numerals ──────────────────────────────────────────────────────────────────────────────────────────────────
test('numeralParts: digit runs are numbers (with , and . inside), the rest units without their spaces', async () => {
  const { numeralParts } = await load();
  assert.deepEqual(numeralParts('58m 13s'), [{ n: '58' }, { u: 'm' }, { n: '13' }, { u: 's' }]);
  assert.deepEqual(numeralParts('$1,204.50'), [{ u: '$' }, { n: '1,204.50' }]);
  assert.deepEqual(numeralParts('<$0.01'), [{ u: '<$' }, { n: '0.01' }]);
  assert.deepEqual(numeralParts('49h 5m'), [{ n: '49' }, { u: 'h' }, { n: '5' }, { u: 'm' }]);
  assert.deepEqual(numeralParts('23 files'), [{ n: '23' }, { u: 'files' }]);
  assert.deepEqual(numeralParts(''), []);
  assert.deepEqual(numeralParts(null), []);
});

test('progressNums: a live run gives Time and Cost, ticking; no file count', async () => {
  const { progressNums } = await load();
  assert.deepEqual(progressNums({ activeMs: 3493000, cost: 40.38, costNote: '', changes: null, ticking: true }, FMT), [
    { id: 'time', label: 'Time', text: '58m 13s', title: '', href: '', tick: true },
    { id: 'cost', label: 'Cost', text: '$40.38', title: '', href: '', tick: false },
  ]);
});

test('progressNums: a finished run adds Changes with its link; one file reads "1 file"', async () => {
  const { progressNums } = await load();
  const href = '#history/p/abc/details/diff';
  const nums = progressNums({ activeMs: 176700000, cost: 1204.5, changes: { files: 23, href }, ticking: false }, FMT);
  assert.deepEqual(nums.map((n) => [n.id, n.label, n.text, n.href, n.tick]), [['time', 'Time', '49h 5m', '', false],
    ['cost', 'Cost', '$1,204.50', '', false], ['changes', 'Changes', '23 files', href, false]]);
  assert.equal(progressNums({ changes: { files: 1, href } }, FMT)[0].text, '1 file');
});

test('progressNums: an unknown figure is left out; 0 and a NaN time read "0s"', async () => {
  const { progressNums } = await load();
  assert.deepEqual(progressNums({ activeMs: 60000, cost: null }, FMT).map((n) => n.id), ['time']);
  assert.deepEqual(progressNums({ activeMs: null, cost: 0.004 }, FMT).map((n) => [n.id, n.text]), [['cost', '<$0.01']]);
  assert.deepEqual(progressNums({}, FMT), []);
  assert.equal(progressNums({ activeMs: 0 }, FMT)[0].text, '0s');
  assert.equal(progressNums({ activeMs: NaN }, FMT)[0].text, '0s');
});

test('progressNums: no agent time, even when the summed time is larger; a cost note joins the label', async () => {
  const { progressNums } = await load();
  const nums = progressNums({ activeMs: 3493000, agentMs: 7200000, cost: 3, costNote: 'incl. $1.20 Away mode' }, FMT);
  assert.deepEqual(nums.map((n) => n.id), ['time', 'cost'], 'no numeral of its own');
  const [time, cost] = nums;
  assert.equal(time.text, '58m 13s');
  assert.equal(time.title, '', 'no tooltip');
  assert.equal(cost.label, 'Cost · incl. $1.20 Away mode');
  assert.equal(cost.title, '');
});

test('setNumeral: numbers and units as spans; the same text keeps the same nodes', async () => {
  const { setNumeral } = await load();
  const doc = newDoc();
  const dd = doc.body.appendChild(doc.createElement('dd'));
  setNumeral(dd, '58m 13s');
  assert.deepEqual([...dd.children].map((s) => [s.className, s.textContent]),
    [['rov-num-n', '58'], ['rov-num-u', 'm'], ['rov-num-n', '13'], ['rov-num-u', 's']]);
  const first = dd.firstElementChild;
  setNumeral(dd, '58m 13s');
  assert.equal(dd.firstElementChild, first, 'the same text writes nothing');
  setNumeral(dd, '58m 14s');
  assert.equal(dd.textContent, '58m14s');
  assert.equal(dd.querySelectorAll('.rov-num-u').length, 2);
});

test('setNumeral: every digit is its own cell, separators stay text', async () => {
  const { setNumeral } = await load();
  const doc = newDoc();
  const dd = doc.body.appendChild(doc.createElement('dd'));
  setNumeral(dd, '10m 41s');
  assert.deepEqual([...dd.querySelectorAll('.rov-num-n')].map((n) => [...n.children].map((d) => [d.className, d.textContent])),
    [[['rov-num-d', '1'], ['rov-num-d', '0']], [['rov-num-d', '4'], ['rov-num-d', '1']]]);
  setNumeral(dd, '$1,204.50');
  const n = dd.querySelector('.rov-num-n');
  assert.equal(n.textContent, '1,204.50');
  assert.equal(n.querySelectorAll('.rov-num-d').length, 6, 'one cell per digit, none for , and .');
});

// ── C2: the Progress card's painters ─────────────────────────────────────────────────────────────────────────────
test('paintRovHeadline: headline and sub, data-state and data-tone; the sub is a link only with an href', async () => {
  const { paintRovHeadline } = await load();
  const card = leadCard(newDoc());
  paintRovHeadline(card, { state: 'working', tone: 'running', headline: { title: 'Building', sub: 'task 3 of 8' } });
  assert.equal(card.dataset.state, 'working');
  assert.equal(card.dataset.tone, 'running');
  assert.equal(card.querySelector('.rov-headline').textContent, 'Building');
  let sub = card.querySelector('.rov-sub');
  assert.equal(sub.tagName, 'SPAN');
  assert.equal(sub.textContent, 'task 3 of 8');
  assert.equal(sub.hidden, false);
  const url = 'https://github.com/o/worca/pull/1712';
  paintRovHeadline(card, { state: 'in-review', tone: 'review', headline: { title: 'In review', sub: 'worca#1712', href: url } });
  sub = card.querySelector('.rov-sub');
  assert.equal(sub.tagName, 'A');
  assert.equal(sub.getAttribute('href'), url);
  assert.equal(sub.target, '_blank');
  assert.match(sub.rel, /\bnoopener\b/);
  assert.equal(sub.textContent, 'worca#1712');
  assert.equal(card.querySelectorAll('.rov-sub').length, 1);
  paintRovHeadline(card, { state: 'done', tone: 'done', headline: { title: 'Done', sub: '' } });
  sub = card.querySelector('.rov-sub');
  assert.equal(sub.tagName, 'SPAN', 'no href: a span again');
  assert.equal(sub.hidden, true, 'an empty sub hides');
  assert.equal(card.dataset.tone, 'done');
});

test('paintRovHeadline: words are set as text; an href that is not http(s) never becomes a link', async () => {
  const { paintRovHeadline } = await load();
  const card = leadCard(newDoc());
  paintRovHeadline(card, { headline: { title: '<b>x</b>', sub: '<i>y</i>', href: 'javascript:alert(1)' } });
  assert.equal(card.querySelector('.rov-headline').textContent, '<b>x</b>');
  assert.equal(card.querySelector('.rov-headline b'), null);
  assert.equal(card.querySelector('.rov-sub').tagName, 'SPAN');
});

test('paintRovHeadline: it leaves .rov-nums, .rov-line and .rov-need alone', async () => {
  const { paintRovHeadline } = await load();
  const dom = newDom();
  const card = leadCard(dom.window.document);
  const kept = ['.rov-nums', '.rov-line', '.rov-need'].map((s) => card.querySelector(s));
  const before = kept.map((el) => el.outerHTML);
  const mo = new dom.window.MutationObserver(() => {});
  mo.observe(card, { subtree: true, childList: true, attributes: true, characterData: true });
  paintRovHeadline(card, { state: 'working', tone: 'running', headline: { title: 'Building', sub: 'task 1 of 2', href: 'https://x.test/pull/1' } });
  const touched = mo.takeRecords().filter((r) => kept.some((el) => el.contains(r.target)));
  assert.deepEqual(touched, []);
  assert.deepEqual(kept.map((el) => el.outerHTML), before);
});

test('paintRovNums: dl > div > dt + dd; a second paint with the same list keeps every node and writes a changed value', async () => {
  const { paintRovNums, progressNums } = await load();
  const card = leadCard(newDoc());
  paintRovNums(card, progressNums({ activeMs: 3493000, cost: 40.38, ticking: true }, FMT));
  const dl = card.querySelector('.rov-nums');
  assert.equal(dl.hidden, false);
  assert.deepEqual([...dl.children].map((d) => [d.tagName, d.className, d.dataset.num, [...d.children].map((c) => c.tagName).join('+')]),
    [['DIV', 'rov-num', 'time', 'DT+DD'], ['DIV', 'rov-num', 'cost', 'DT+DD']]);
  assert.deepEqual([...dl.querySelectorAll('dt')].map((d) => d.textContent), ['Time', 'Cost']);
  const time = dl.querySelector('[data-num="time"] .rov-num-v');
  assert.ok(time.classList.contains('rov-time'), 'a ticking Time value is the ticker\'s');
  assert.equal(dl.querySelector('[data-num="cost"] .rov-num-v').classList.contains('rov-time'), false);
  const nodes = [...dl.querySelectorAll('*')];
  paintRovNums(card, progressNums({ activeMs: 3494000, cost: 40.38, ticking: true }, FMT));
  assert.equal(dl.querySelector('[data-num="time"] .rov-num-v'), time, 'the same list keeps its nodes');
  assert.ok(nodes.slice(0, 3).every((n) => n.isConnected));
  assert.equal(time.textContent, '58m14s');
  paintRovNums(card, progressNums({ activeMs: 3494000, cost: 40.38, ticking: false }, FMT));
  assert.equal(dl.querySelector('[data-num="time"] .rov-num-v'), time);
  assert.equal(time.classList.contains('rov-time'), false, 'a stopped clock is no longer the ticker\'s');
});

test('paintRovNums: a new numeral rebuilds the list; Changes is a link that keeps its value inside it; an empty list hides', async () => {
  const { paintRovNums, progressNums } = await load();
  const card = leadCard(newDoc());
  paintRovNums(card, progressNums({ activeMs: 60000, cost: 1 }, FMT));
  const dl = card.querySelector('.rov-nums');
  const before = dl.firstElementChild;
  const href = '#history/p/abc/details/diff';
  paintRovNums(card, progressNums({ activeMs: 60000, cost: 1, changes: { files: 23, href } }, FMT));
  assert.notEqual(dl.firstElementChild, before, 'a new numeral rebuilds the list');
  assert.deepEqual([...dl.children].map((d) => d.dataset.num), ['time', 'cost', 'changes']);
  const dd = dl.querySelector('[data-num="changes"] .rov-num-v');
  const a = dd.querySelector(':scope > a.rov-num-link');
  assert.ok(a, 'the Changes value is a link');
  assert.equal(a.getAttribute('href'), href);
  assert.equal(a.textContent, '23files');
  paintRovNums(card, progressNums({ activeMs: 60000, cost: 1, changes: { files: 24, href } }, FMT));
  assert.equal(dd.querySelector(':scope > a.rov-num-link'), a, 'the link stays');
  assert.deepEqual([...dd.children], [a], 'the value is painted into the link, never the dd');
  assert.equal(a.textContent, '24files');
  paintRovNums(card, [{ id: 'time', label: 'Time', text: '58m 13s', title: 'A note', href: '', tick: false }]);
  assert.equal(dl.querySelector('[data-num="time"]').title, 'A note', 'a numeral\'s title is its tooltip');
  paintRovNums(card, []);
  assert.equal(dl.hidden, true);
});

test('paintRovNums: a changed title or href alone repaints the numeral; an href that is not #… or http(s) is no link', async () => {
  const { paintRovNums, progressNums } = await load();
  const card = leadCard(newDoc());
  const dl = card.querySelector('.rov-nums');
  const time = () => dl.querySelector('[data-num="time"]');
  const timed = (title) => [{ id: 'time', label: 'Time', text: '58m 13s', title: title, href: '', tick: false }];
  paintRovNums(card, timed(''));
  assert.equal(time().hasAttribute('title'), false);
  paintRovNums(card, timed('A note'));
  assert.equal(time().title, 'A note', 'a new title shows');
  paintRovNums(card, timed(''));
  assert.equal(time().hasAttribute('title'), false, 'and goes');
  const link = () => dl.querySelector('[data-num="changes"] a.rov-num-link');
  paintRovNums(card, progressNums({ changes: { files: 2, href: '#history/p/a/details/diff' } }, FMT));
  paintRovNums(card, progressNums({ changes: { files: 2, href: '#history/p/b/details/diff' } }, FMT));
  assert.equal(link().getAttribute('href'), '#history/p/b/details/diff', 'a new href is followed');
  for (const href of ['javascript:alert(1)', 'data:text/html,x', '//evil.example/x']) {
    paintRovNums(card, progressNums({ changes: { files: 2, href } }, FMT));
    assert.equal(link(), null, `${href}: no link`);
    assert.equal(dl.querySelector('[data-num="changes"] .rov-num-v').textContent, '2files', `${href}: the value is the dd's`);
  }
});

// ── C4: the row that needs you ──────────────────────────────────────────────────────────────────────────────────
/** A Progress card's row host, in a document with a focusable outside button. */
function needHost() {
  const dom = newDom();
  const doc = dom.window.document;
  const host = doc.body.appendChild(doc.createElement('div'));
  host.className = 'rov-need';
  host.hidden = true;
  const outside = doc.body.appendChild(doc.createElement('button'));
  outside.className = 'outside';
  return { dom, win: dom.window, doc, host, outside };
}
const A = (id, kind, label, over = {}) => ({ id, kind, label, title: '', menuLabel: '', href: '', download: '', arg: '', checked: false,
  disabled: false, minLevel: '', menu: [], ...over });
const N = (id, icon, text, over = {}) => ({ id, icon, text, more: '', title: '', oneLine: false, actions: [], details: null, custom: '', ...over });
const KEPT = () => N('kept', 'warn', 'Implementation failed. The changes could not be committed.', { actions: [
  A('open-logs', 'chev', 'Open logs', { minLevel: 'advanced' }), A('patch', 'link', 'Download patch', { href: '/api/p/kept.patch', download: 'p.patch' }),
  A('discard-kept', 'button', 'Discard', { title: 'Discard the kept work' }), A('apply-kept', 'primary', 'Apply to branch', { title: 'Commit it' })] });
const CONFLICTS = () => N('conflicts', 'warn', 'This branch conflicts with dev.', { actions: [A('base-pipeline', 'split', 'Fix conflicts', {
  title: 'Merge the base branch into this branch in a fix run', minLevel: 'advanced', menuLabel: 'More ways to fix conflicts',
  menu: [{ id: 'base-terminal', label: 'Fix in terminal', icon: 'terminal', minLevel: 'advanced' }] })] });
const QUESTION = (over = {}) => N('question', 'ask', 'Implementation asks: "Keep <b>it</b>?"', { oneLine: true, more: '+1 more',
  actions: [A('answer', 'button', 'Answer')], ...over });
const handlers = (calls = []) => ({ onAct: (id, el, action, row) => calls.push({ id, el, action, row }), custom: () => {},
  scopeDetails: () => null, hrefOf: () => '' });

test('paintRovNeed: the same need twice keeps the same button node', async () => {
  const { paintRovNeed } = await load();
  const { host } = needHost();
  paintRovNeed(host, KEPT(), handlers());
  const apply = host.querySelector('[data-act="apply-kept"]');
  apply.disabled = true;   // busy: mid-request (I2)
  paintRovNeed(host, KEPT(), handlers());
  assert.equal(host.querySelector('[data-act="apply-kept"]'), apply, 'an unchanged need keeps every node');
  assert.equal(apply.disabled, true, 'a busy button stays busy');
});

test('paintRovNeed: null hides the row and keeps its children; a need shows it with C1\'s anatomy', async () => {
  const { paintRovNeed } = await load();
  const { host } = needHost();
  paintRovNeed(host, KEPT(), handlers());
  assert.equal(host.hidden, false);
  assert.equal(host.dataset.need, 'kept');
  assert.deepEqual([...host.children].map((c) => c.className), ['rov-need-ic', 'rov-need-tx', 'rov-need-acts', 'rov-need-details']);
  const tx = host.querySelector('.rov-need-tx');
  assert.equal(tx.getAttribute('role'), 'status');
  assert.deepEqual([...tx.children].map((c) => c.className), ['rov-need-text', 'rov-need-more']);
  assert.equal(tx.querySelector('.rov-need-text').textContent, 'Implementation failed. The changes could not be committed.');
  assert.equal(tx.querySelector('.rov-need-more').hidden, true, 'no more: hidden');
  assert.equal(host.querySelector('.rov-need-details').hidden, true);
  assert.equal(host.hasAttribute('data-min-level'), false, 'the row is never gated by a level (I12)');
  const kids = [...host.children];
  paintRovNeed(host, null, handlers());
  assert.equal(host.hidden, true);
  assert.equal('need' in host.dataset, false);
  assert.deepEqual([...host.children], kids, 'children kept');
});

test('paintRovNeed: each action kind is its element: link, chev, button, primary, split and switch', async () => {
  const { paintRovNeed } = await load();
  const { host } = needHost();
  paintRovNeed(host, KEPT(), handlers());
  const logs = host.querySelector('[data-act="open-logs"]');
  assert.equal(logs.tagName, 'BUTTON', 'no href: a text button');
  assert.deepEqual([...logs.classList].sort(), ['link-btn', 'rov-link']);
  assert.ok(logs.querySelector('svg'), 'chev carries the chevron');
  assert.equal(logs.querySelector('.ic').style.width, '14px');
  assert.equal(logs.dataset.minLevel, 'advanced');
  const patch = host.querySelector('[data-act="patch"]');
  assert.equal(patch.tagName, 'A');
  assert.equal(patch.className, 'rov-link');
  assert.equal(patch.getAttribute('href'), '/api/p/kept.patch');
  assert.equal(patch.getAttribute('download'), 'p.patch');
  assert.equal(patch.querySelector('svg'), null, 'a plain link has no chevron');
  const discard = host.querySelector('[data-act="discard-kept"]');
  assert.deepEqual([discard.className, discard.title, discard.type], ['btn', 'Discard the kept work', 'button']);
  assert.equal(host.querySelector('[data-act="apply-kept"]').className, 'btn btn-primary');
  // hrefOf turns a link the page can route into an anchor.
  paintRovNeed(host, N('cost', 'warn', 'Pipeline cost limit reached', { actions: [A('open-settings', 'link', 'Open Settings')] }),
    { ...handlers(), hrefOf: (a) => (a.id === 'open-settings' ? '#settings/runs' : '') });
  const settings = host.querySelector('[data-act="open-settings"]');
  assert.deepEqual([settings.tagName, settings.getAttribute('href')], ['A', '#settings/runs']);
  paintRovNeed(host, CONFLICTS(), handlers());
  const split = host.querySelector('.rov-need-acts > span.btn-split.mini');
  assert.ok(split, 'a split is the head\'s span.btn-split.mini');
  assert.equal(split.dataset.minLevel, 'advanced');
  const [main, caret] = split.children;
  assert.deepEqual([main.className, main.dataset.act, main.title, main.textContent], ['btn btn-primary', 'base-pipeline',
    'Merge the base branch into this branch in a fix run', 'Fix conflicts']);
  assert.equal(caret.className, 'btn btn-icon btn-primary');
  assert.equal(caret.dataset.act, 'base-pipeline-more');
  assert.equal(caret.getAttribute('aria-haspopup'), 'menu');
  assert.equal(caret.getAttribute('aria-expanded'), 'false');
  assert.equal(caret.getAttribute('aria-label'), 'More ways to fix conflicts');
  paintRovNeed(host, N('checks-failing', 'alert', 'Checks are failing on worca#1712. Watch is on.', { actions: [A('watch', 'switch', 'Watch', { checked: true })] }), handlers());
  const sw = host.querySelector('[data-act="watch"]');
  assert.deepEqual([sw.tagName, sw.className, sw.getAttribute('role'), sw.getAttribute('aria-checked'), sw.getAttribute('aria-label')],
    ['BUTTON', 'switch on', 'switch', 'true', 'Watch this pull request']);
  assert.equal(sw.closest('label.rov-watch').textContent, 'Watch');
  paintRovNeed(host, N('checks-failing', 'alert', 'x', { actions: [A('watch', 'switch', 'Watch', { checked: false })] }), handlers());
  assert.deepEqual([host.querySelector('[data-act="watch"]').className, host.querySelector('[data-act="watch"]').getAttribute('aria-checked')],
    ['switch', 'false']);
});

test('paintRovNeed: a link is an anchor only for #…, a path on this server or http(s); anything else is a text button', async () => {
  const { paintRovNeed } = await load();
  const { host } = needHost();
  const calls = [];
  const paint = (href, hrefOf = () => '') => {
    paintRovNeed(host, N('kept', 'warn', `x ${JSON.stringify(href)}`, { actions: [A('patch', 'link', 'Download patch', { href })] }),
      { ...handlers(calls), hrefOf });
    return host.querySelector('[data-act="patch"]');
  };
  for (const [href, want] of [['#settings/runs', '#settings/runs'], ['/api/p/kept.patch', '/api/p/kept.patch'],
    ['  /api/p/kept.patch\n', '/api/p/kept.patch'], ['https://github.com/o/worca/pull/1712', 'https://github.com/o/worca/pull/1712'],
    ['HTTP://x.test/a', 'HTTP://x.test/a']]) {
    const el = paint(href);
    assert.deepEqual([el.tagName, el.getAttribute('href')], ['A', want], JSON.stringify(href));
  }
  // A backslash or a tab/newline inside reads as "//": the browser goes to another host.
  for (const href of ['javascript:alert(1)', 'data:text/html,x', '//evil.example/x', '/\\evil.example/x', '/\t/evil.example/x',
    '/\n/evil.example/x', '/\\/evil.example/x', 'https://x.test/a\\b', '#a\u0000b', 'evil.example/x']) {
    const el = paint(href);
    assert.deepEqual([el.tagName, el.hasAttribute('href'), el.className], ['BUTTON', false, 'link-btn rov-link'], JSON.stringify(href));
  }
  assert.equal(paint('', () => '/\\evil.example/x').tagName, 'BUTTON', 'what hrefOf gives is held to the same rule');
  calls.length = 0;
  paint('javascript:alert(1)').click();
  assert.deepEqual(calls.map((c) => c.id), ['patch'], 'the text button runs the action');
});

test('paintRovNeed: a click calls onAct with the row; a menu pick calls onAct with the item\'s id; a disabled control does nothing', async () => {
  const { paintRovNeed } = await load();
  const { doc, host } = needHost();
  const calls = [];
  paintRovNeed(host, CONFLICTS(), handlers(calls));
  const main = host.querySelector('[data-act="base-pipeline"]');
  main.click();
  assert.deepEqual(calls.map((c) => [c.id, c.el, c.action.id, c.row.details]), [['base-pipeline', main, 'base-pipeline', host.querySelector('.rov-need-details')]]);
  host.querySelector('[data-act="base-pipeline-more"]').click();
  const menu = doc.body.querySelector(':scope > [role="menu"]');
  assert.ok(menu, 'the caret opens its menu fixed in <body>');
  assert.equal(menu.getAttribute('aria-label'), 'More ways to fix conflicts');
  const item = [...menu.querySelectorAll('button')].find((b) => b.textContent.includes('Fix in terminal'));
  item.click();
  assert.deepEqual(calls.slice(1).map((c) => [c.id, c.el, c.action.id]), [['base-terminal', main, 'base-terminal']]);
  assert.equal(doc.body.querySelector(':scope > [role="menu"]'), null, 'a pick closes the menu');
  paintRovNeed(host, N('checks-failing', 'alert', 'x', { actions: [A('watch', 'switch', 'Watch', { checked: true })] }), handlers(calls));
  const sw = host.querySelector('[data-act="watch"]');
  sw.click();
  assert.deepEqual(calls.slice(2).map((c) => [c.id, c.el, c.action.checked]), [['watch', sw, true]], 'the switch calls onAct with its action');
  calls.length = 0;
  paintRovNeed(host, N('watch-stopped', 'warn', 'Watch stopped.', { actions: [A('ask-changes', 'primary', 'Ask for changes', { disabled: true, title: 'No chat follows this run' })] }), handlers(calls));
  const ask = host.querySelector('[data-act="ask-changes"]');
  assert.deepEqual([ask.disabled, ask.title], [true, 'No chat follows this run']);
  ask.dispatchEvent(new doc.defaultView.Event('click'));
  assert.deepEqual(calls, [], 'a disabled control calls nothing');
  // Every kind, disabled: a split's two halves, the switch, a text button and Details.
  paintRovNeed(host, N('warnings', 'warn', 'x', { details: { kind: 'list', items: ['a'] }, actions: [
    A('base-pipeline', 'split', 'Fix conflicts', { disabled: true, menuLabel: 'More', menu: [{ id: 'base-terminal', label: 'Fix in terminal' }] }),
    A('watch', 'switch', 'Watch', { disabled: true }), A('open-logs', 'chev', 'Open logs', { disabled: true }),
    A('details', 'chev', 'Details', { disabled: true })] }), handlers(calls));
  const els = [...host.querySelectorAll('[data-act]')];
  assert.deepEqual(els.map((el) => [el.dataset.act, el.disabled]), [['base-pipeline', true], ['base-pipeline-more', true], ['watch', true],
    ['open-logs', true], ['details', true]]);
  for (const el of els) el.dispatchEvent(new doc.defaultView.Event('click'));
  assert.deepEqual(calls, [], 'none calls onAct');
  assert.equal(doc.body.querySelector(':scope > [role="menu"]'), null, 'the caret opens no menu');
  assert.equal(host.querySelector('.rov-need-details').hidden, true, 'Details opens nothing');
});

test('paintRovNeed: one primary action at most, and none on a question', async () => {
  const { paintRovNeed } = await load();
  const { host } = needHost();
  const primaries = () => [...host.querySelector('.rov-need-acts').children]
    .filter((c) => c.classList.contains('btn-primary') || !!c.querySelector(':scope > .btn-primary')).length;
  paintRovNeed(host, N('kept', 'warn', 'x', { actions: [A('a', 'primary', 'A'), A('b', 'split', 'B', { menuLabel: 'More', menu: [{ id: 'c', label: 'C' }] }),
    A('d', 'primary', 'D')] }), handlers());
  assert.equal(primaries(), 1);
  assert.equal(host.querySelector('[data-act="d"]').className, 'btn');
  paintRovNeed(host, QUESTION({ actions: [A('answer', 'primary', 'Answer')] }), handlers());
  assert.equal(primaries(), 0, 'the question card keeps the one primary (S12)');
  assert.equal(host.querySelector('[data-act="answer"]').className, 'btn');
});

test('paintRovNeed: icons: the status symbol for ask and alert, the peach dot for live, 16px glyphs for the rest', async () => {
  const { paintRovNeed } = await load();
  const { host } = needHost();
  const ic = () => host.querySelector('.rov-need-ic');
  paintRovNeed(host, QUESTION(), handlers());
  const dot = ic().querySelector(':scope > .status-dot');
  assert.ok(dot, 'the dot is its own span inside .rov-need-ic');
  assert.equal(dot.dataset.state, 'needs-you');
  assert.ok(dot.classList.contains('has-sym'));
  assert.equal(ic().className, 'rov-need-ic', 'the dot never takes the host\'s class');
  paintRovNeed(host, N('failed', 'alert', 'The run failed.'), handlers());
  assert.equal(ic().querySelector('.status-dot').dataset.state, 'failed');
  paintRovNeed(host, N('fixing', 'live', 'Fixing'), handlers());
  const live = ic().querySelector('.status-dot');
  assert.deepEqual([live.dataset.state, live.classList.contains('is-peach'), live.classList.contains('is-pulse')], ['working', true, true]);
  for (const [name, glyph] of [['warn', 'warning'], ['info', 'info'], ['pause', 'pause'], ['stop', 'stop-square']]) {
    paintRovNeed(host, N(`n-${name}`, name, 'x'), handlers());
    const { ICONS } = await import('../ui/public/icons.mjs');
    assert.equal(ic().dataset.icon, name);
    assert.equal(ic().querySelector('.ic').style.width, '16px', name);
    assert.ok(ic().querySelector('svg').innerHTML.includes(ICONS[glyph].slice(0, 30)), `${name} is ${glyph}`);
  }
});

test('paintRovNeed: a changed need puts the focus back on the same data-act and empties the details', async () => {
  const { paintRovNeed } = await load();
  const { doc, host, outside } = needHost();
  const warnings = (n) => N('warnings', 'warn', 'w1', { more: `+${n - 1} more`,
    actions: [A('away-answers', 'chev', 'See the answers'), A('details', 'chev', 'Details')],
    details: { kind: 'list', items: Array.from({ length: n }, (_, i) => `w${i + 1}`) } });
  paintRovNeed(host, warnings(3), handlers());
  host.querySelector('[data-act="details"]').click();
  assert.equal(host.querySelector('.rov-need-details').hidden, false);
  const before = host.querySelector('[data-act="details"]');
  before.focus();
  paintRovNeed(host, warnings(4), handlers());
  assert.notEqual(host.querySelector('[data-act="details"]'), before, 'rebuilt');
  assert.equal(doc.activeElement, host.querySelector('[data-act="details"]'), 'the focus is back on Details, the second control');
  assert.equal(host.querySelector('.rov-need-details').hidden, true, 'a rebuild closes the details');
  assert.equal(host.querySelector('.rov-need-details').childElementCount, 0, 'and empties them');
  assert.equal(host.querySelector('.rov-need-more').textContent, '+3 more');
  // No control with that data-act: the first control of the row takes the focus.
  paintRovNeed(host, KEPT(), handlers());
  assert.equal(doc.activeElement, host.querySelector('[data-act="open-logs"]'));
  // The same data-act back but disabled: the first enabled control takes it, never <body>.
  host.querySelector('[data-act="discard-kept"]').focus();
  const busy = KEPT();
  busy.actions = busy.actions.map((a) => (a.id === 'open-logs' || a.id === 'discard-kept' ? { ...a, disabled: true } : a));
  paintRovNeed(host, busy, handlers());
  assert.equal(host.querySelector('[data-act="discard-kept"]').disabled, true);
  assert.equal(doc.activeElement, host.querySelector('[data-act="patch"]'), 'the first enabled control');
  // The focus outside the row stays where it is.
  outside.focus();
  paintRovNeed(host, CONFLICTS(), handlers());
  assert.equal(doc.activeElement, outside);
});

test('paintRovNeed: Details toggles aria-expanded and stays open across a repaint; a list and a scope', async () => {
  const { paintRovNeed } = await load();
  const { scopeDetails } = await import('../ui/public/run-scope-line.mjs');
  const { doc, host } = needHost();
  const list = N('sandbox-review', 'warn', 'x', { actions: [A('details', 'chev', 'Details')],
    details: { kind: 'list', items: ['a: <b>w</b>', 'b: w'] } });
  paintRovNeed(host, list, handlers());
  const btn = host.querySelector('[data-act="details"]');
  const details = host.querySelector('.rov-need-details');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(btn.getAttribute('aria-controls'), details.id);
  btn.click();
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  assert.equal(details.hidden, false);
  assert.deepEqual([...details.querySelectorAll('ul > li')].map((li) => li.textContent), ['a: <b>w</b>', 'b: w']);
  assert.equal(details.querySelector('b'), null, 'set as text');
  paintRovNeed(host, list, handlers());
  assert.equal(details.hidden, false, 'open stays open across a repaint of the same need');
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  btn.click();
  assert.equal(details.hidden, true);
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  // A scope fills from h.scopeDetails: run-scope-line.mjs's list, byte for byte.
  const scope = { steps: 1, files: 2, cross: true, groups: [{ label: 'Implementation', count: 3, paths: [{ path: '/etc/hosts', tool: 'Bash', cross: true },
    { path: '/opt/x', tool: '' }] }] };
  paintRovNeed(host, N('scope', 'warn', 'x', { actions: [A('details', 'chev', 'Details')], details: { kind: 'scope', scope } }),
    { ...handlers(), scopeDetails: (s) => scopeDetails(doc, s) });
  host.querySelector('[data-act="details"]').click();
  assert.equal(details.innerHTML, '<div class="run-scope-step"><div class="run-scope-step-name">Implementation</div><ul class="run-scope-paths">'
    + '<li><code class="run-scope-path">/etc/hosts</code> <span class="run-scope-tool">Bash</span> <span class="run-scope-x">another run or session</span></li>'
    + '<li><code class="run-scope-path">/opt/x</code></li><li class="run-scope-more">and 1 more</li></ul></div>'
    + '<p class="run-scope-note">Each step\'s full list, with the paths it was expected to touch, is in executions.ndjson in the run\'s pipeline folder.</p>');
  assert.match(details.textContent, /\/etc\/hosts Bash another run or session/);
});

test('paintRovNeed: custom is called on every paint and the painter leaves its two hosts alone (and the focus on them)', async () => {
  const { paintRovNeed } = await load();
  const { doc, host } = needHost();
  const seen = [];
  const h = { ...handlers(), custom: (need, textEl, actsEl) => {
    seen.push([need.id, textEl.className, actsEl.className]);
    if (!textEl.firstChild) {
      textEl.textContent = 'Usage limit until 14:00';
      for (const className of ['limit-resume', 'limit-switch']) actsEl.append(Object.assign(doc.createElement('button'), { type: 'button', className }));
    }
  } };
  const limit = N('usage-limit', 'warn', 'Paused · usage limit', { custom: 'limit' });
  paintRovNeed(host, limit, h);
  const own = host.querySelector('.limit-resume');
  paintRovNeed(host, limit, h);
  assert.deepEqual(seen, [['usage-limit', 'rov-need-text', 'rov-need-acts'], ['usage-limit', 'rov-need-text', 'rov-need-acts']]);
  assert.equal(host.querySelector('.rov-need-text').textContent, 'Usage limit until 14:00', 'the painter wrote no text');
  assert.equal(host.querySelector('.limit-resume'), own);
  // I2: the focus is on the custom's second control; the custom keeps it through a rebuild, so the focus stays there.
  const second = host.querySelector('.limit-switch');
  second.focus();
  assert.equal(doc.activeElement, second);
  paintRovNeed(host, N('usage-limit', 'warn', 'Paused · usage limit until 15:00', { custom: 'limit' }), h);
  assert.equal(host.querySelector('.limit-resume'), own, 'a rebuild leaves the custom hosts alone too');
  assert.equal(doc.activeElement, second, 'a surviving focused control keeps the focus');
  assert.equal(seen.length, 3);
});

test('paintRovNeed: a plain need, then a custom one: the old words, title and controls are gone', async () => {
  const { paintRovNeed } = await load();
  const { doc, host } = needHost();
  const calls = [];
  const h = { ...handlers(calls), custom: (need, textEl, actsEl) => {
    if (!actsEl.firstChild) actsEl.append(Object.assign(doc.createElement('button'), { type: 'button', className: 'limit-resume' }));
  } };
  paintRovNeed(host, N('cost', 'warn', 'Pipeline cost limit reached', { title: 'This pipeline hit $25.13 of its $25.00 limit.',
    actions: [A('open-settings', 'link', 'Open Settings'), A('cost-override', 'button', 'Continue without cap')] }), h);
  host.querySelector('[data-act="cost-override"]').focus();
  paintRovNeed(host, N('usage-limit', 'warn', 'Paused · usage limit', { custom: 'limit' }), h);
  const text = host.querySelector('.rov-need-text');
  assert.equal(text.textContent, '', 'the cost words are gone');
  assert.equal(text.hasAttribute('title'), false, 'and their title');
  assert.deepEqual([...host.querySelector('.rov-need-acts').children].map((c) => c.className), ['limit-resume'], 'only the custom\'s controls');
  for (const el of host.querySelectorAll('button, a')) el.click();
  assert.deepEqual(calls, [], 'no old control is left to call onAct');
  assert.equal(doc.activeElement, host.querySelector('.limit-resume'), 'the focus goes to the custom\'s first control');
});

test('paintRovNeed: a one-line text\'s title is its whole text, another need\'s is need.title (none when empty); text is text', async () => {
  const { paintRovNeed } = await load();
  const { host } = needHost();
  const text = () => host.querySelector('.rov-need-text');
  paintRovNeed(host, QUESTION(), handlers());
  assert.equal(text().textContent, 'Implementation asks: "Keep <b>it</b>?"');
  assert.equal(text().querySelector('b'), null, 'markup in a question is shown as text');
  assert.equal(text().title, 'Implementation asks: "Keep <b>it</b>?"');
  assert.equal(host.hasAttribute('data-one-line'), true);
  assert.equal(host.querySelector('.rov-need-more').textContent, '+1 more');
  paintRovNeed(host, N('cost', 'warn', 'Pipeline cost limit reached', { title: 'This pipeline hit $25.13 of its $25.00 limit.' }), handlers());
  assert.equal(text().title, 'This pipeline hit $25.13 of its $25.00 limit.');
  assert.equal(host.hasAttribute('data-one-line'), false);
  paintRovNeed(host, N('failed', 'alert', 'The run failed.'), handlers());
  assert.equal(text().hasAttribute('title'), false, 'no title when it is empty');
});

// ── C6: Now ─────────────────────────────────────────────────────────────────────────────────────────────────────
const T0 = Date.UTC(2026, 10, 30, 12, 0, 0);
const NOW = T0 + 600000;
const iso = (t) => new Date(t).toISOString();
const STEPPER = { version: 2, graph: { wires: [], nodes: [
  { id: 'n_plan', kind: 'agent', key: 'planner', label: 'Plan' }, { id: 'n_dec', kind: 'agent', key: 'decomposer', label: 'Decompose' },
  { id: 'n_impl', kind: 'agent', key: 'implementer', label: 'Implementation' }, { id: 'n_rev', kind: 'agent', key: 'reviewer', label: 'Review Implementation' },
  { id: 'n_docs', kind: 'script', key: 'docs', label: 'Docs' }, { id: 'n_or', kind: 'or', label: 'OR' },
  { id: 'n_roles', kind: 'agent', key: 'role-review', label: 'Plan Review' }] } };
const MODELS = { n_plan: 'Opus 5.5', n_impl: 'Opus 5.5', n_rev: 'Sonnet 5.5', n_docs: 'Haiku 5.5' };
/** A ledger row (graph/orchestrator _execStep): `n` is the ordinal; a running row has a live clock from `since`. */
function row(nodeId, n, over = {}) {
  return { key: `x:${nodeId}:${n}`, executionId: `x:${nodeId}:${n}`, nodeId, kind: 'cycle', ordinal: n, cycle: n, phase: nodeId,
    status: 'done', activeMs: 30000, runningSince: null, startedAt: iso(T0), ...over };
}
/** A fan-out slice: phase `ph`, task `t`, its parent's ordinal `n`. */
function task(nodeId, n, ph, t, over = {}) {
  const id = `x:${nodeId}:${n}:p${ph}t${t}`;
  return row(nodeId, n, { key: id, executionId: id, kind: 'task', taskId: `t${t}`, title: `Task ${t}`, phaseOrdinal: ph,
    parentExecutionId: `x:${nodeId}:${n}`, ...over });
}
const running = (ago, over = {}) => ({ status: 'start', activeMs: 0, runningSince: NOW - ago, ...over });
const RUN = (steps, over = {}) => ({ stepper: STEPPER, status: 'running', active: [], pendingQuestion: null, steps, ...over });
const O = (over = {}) => ({ state: 'working', models: MODELS, now: NOW, roles: null, setup: { workMode: 'git', preflight: false, stage: '' }, ...over });
const marks = (m) => m.rows.map((r) => [r.title, r.mark, r.word]);
const BEFORE = [row('n_plan', 1), row('n_dec', 1)];

test('stepRunMs: three tasks of one phase in flight count once', async () => {
  const { stepRunMs } = await load();
  const steps = [...BEFORE, task('n_impl', 1, 1, 1, running(10000)), task('n_impl', 1, 1, 2, running(10000)), task('n_impl', 1, 1, 3, running(10000))];
  assert.equal(stepRunMs(steps, 'n_impl', NOW, true), 10000, '10 s on: 10 s, not 30 s');
});

test('stepRunMs: a fix round leaves round 1 out; two phases add; a phase-2 slice listed first still adds', async () => {
  const { stepRunMs } = await load();
  const round2 = [task('n_impl', 1, 1, 1, { activeMs: 50000 }), task('n_impl', 1, 1, 2, { activeMs: 40000 }), row('n_impl', 2, running(5000))];
  assert.equal(stepRunMs(round2, 'n_impl', NOW, true), 5000);
  const phases = [task('n_impl', 1, 1, 1, { activeMs: 20000 }), task('n_impl', 1, 1, 2, { activeMs: 30000 }), task('n_impl', 1, 2, 3, running(10000)),
    task('n_impl', 1, 2, 4, running(4000))];
  assert.equal(stepRunMs(phases, 'n_impl', NOW, true), 40000, 'phase 1 took 30 s, phase 2 10 s so far');
  const early = [task('n_impl', 1, 2, 3, { activeMs: 7000 }), task('n_impl', 1, 1, 1, { activeMs: 20000 }), task('n_impl', 1, 1, 2, { activeMs: 30000 })];
  assert.equal(stepRunMs(early, 'n_impl', NOW, true), 37000);
  assert.equal(stepRunMs([row('n_docs', 1, { activeMs: 1500 })], 'n_impl', NOW, true), 0, 'no row: 0');
});

test('stepRunMs: live false reads activeMs only, on an interrupted row (start, runningSince set)', async () => {
  const { stepRunMs } = await load();
  const steps = [row('n_impl', 1, { status: 'start', activeMs: 7000, runningSince: NOW - 90000 })];
  assert.equal(stepRunMs(steps, 'n_impl', NOW, false), 7000);
  assert.equal(stepRunMs(steps, 'n_impl', NOW, true), 97000);
});

test('nowModel: three of eight tasks running', async () => {
  const { nowModel, stepRunMs } = await load();
  const steps = [...BEFORE, ...[1, 2, 3, 4, 5].map((t) => task('n_impl', 1, 1, t)), ...[6, 7, 8].map((t) => task('n_impl', 1, 1, t, running(10000)))];
  const m = nowModel(RUN(steps), O());
  assert.equal(m.hidden, false);
  assert.equal(m.title, 'Now');
  assert.equal(m.countText, '3 agents');
  assert.equal(m.live, true);
  assert.deepEqual(m.step, { nodeId: 'n_impl', label: 'Implementation', model: 'Opus 5.5', ms: 30000 });
  assert.equal(m.step.ms, stepRunMs(steps, 'n_impl', NOW, true));
  assert.deepEqual(m.rows.map((r) => [r.key, r.nodeId, r.title, r.sub, r.ms, r.mark, r.word]),
    [6, 7, 8].map((t) => [`x:n_impl:1:p1t${t}`, 'n_impl', `Task ${t}`, '', null, 'run', '']));
  assert.equal(m.empty, '');
  assert.equal(m.roles, null);
});

test('nowModel: two tasks; one task (a step line and one row)', async () => {
  const { nowModel } = await load();
  const two = nowModel(RUN([...BEFORE, task('n_impl', 1, 1, 1, running(5000)), task('n_impl', 1, 1, 2, running(4000))]), O());
  assert.deepEqual([two.countText, two.rows.length, two.step.label], ['2 agents', 2, 'Implementation']);
  const one = nowModel(RUN([...BEFORE, task('n_impl', 1, 1, 1, running(5000)), task('n_impl', 1, 1, 2)]), O());
  assert.deepEqual([one.countText, one.rows.length, one.step.nodeId, one.rows[0].title], ['1 agent', 1, 'n_impl', 'Task 1']);
});

test('nowModel: no Decompose: no step line; the row is the step over its model, with its time', async () => {
  const { nowModel } = await load();
  const m = nowModel(RUN([row('n_plan', 1), row('n_impl', 1, running(65000))]), O());
  assert.equal(m.step, null);
  assert.deepEqual(m.rows.map((r) => [r.title, r.sub, r.ms, r.mark]), [['Implementation', 'Opus 5.5', 65000, 'run']]);
  assert.equal(m.countText, '1 agent');
});

test('nowModel: two steps in parallel: each row its step, the task and the model under it, its step\'s time', async () => {
  const { nowModel } = await load();
  const steps = [row('n_plan', 1), task('n_impl', 1, 1, 3, running(20000)), task('n_impl', 1, 1, 4, running(8000)), row('n_docs', 1, running(3000))];
  const m = nowModel(RUN(steps), O());
  assert.equal(m.step, null);
  assert.deepEqual(m.rows.map((r) => [r.title, r.sub, r.ms]), [['Implementation', 'Task 3 · Opus 5.5', 20000],
    ['Implementation', 'Task 4 · Opus 5.5', 20000], ['Docs', 'Haiku 5.5', 3000]]);
  assert.equal(m.countText, '3 agents');
});

test('nowModel: asking: the asking execution\'s row, else the node\'s rows; the clocks stop', async () => {
  const { nowModel } = await load();
  const steps = [...BEFORE, ...[1, 2, 3].map((t) => task('n_impl', 1, 1, t, running(10000)))];
  const one = nowModel(RUN(steps, { pendingQuestion: { nodeId: 'n_impl', executionId: 'x:n_impl:1:p1t2' } }), O({ state: 'needs-you' }));
  assert.deepEqual(marks(one), [['Task 1', 'run', ''], ['Task 2', 'ask', 'Asking'], ['Task 3', 'run', '']]);
  assert.equal(one.live, false, 'a waiting question stops the clock');
  assert.equal(one.countText, '3 agents');
  const node = nowModel(RUN(steps, { pendingQuestion: { nodeId: 'n_impl' } }), O({ state: 'needs-you' }));
  assert.deepEqual(node.rows.map((r) => r.mark), ['ask', 'ask', 'ask']);
  const none = nowModel(RUN([...BEFORE, row('n_impl', 1, running(1000)), row('n_docs', 1, running(1000))], { pendingQuestion: { kind: 'form' } }), O());
  assert.deepEqual(none.rows.map((r) => r.mark), ['ask', 'ask'], 'an ask that names no node marks every row');
});

test('nowModel: a held gate with nothing in flight is one row for its step, Asking, no count; a parked or failed run adds none', async () => {
  const { nowModel } = await load();
  const steps = [...BEFORE, row('n_impl', 1), row('n_rev', 1, { activeMs: 45000 })];
  const m = nowModel(RUN(steps, { pendingQuestion: { nodeId: 'n_rev', kind: 'gate' } }), O({ state: 'needs-you' }));
  assert.equal(m.step, null);
  assert.deepEqual(m.rows.map((r) => [r.key, r.title, r.sub, r.ms, r.mark, r.word]),
    [['ask:n_rev', 'Review Implementation', 'Sonnet 5.5', 45000, 'ask', 'Asking']]);
  assert.equal(m.countText, '', 'the added row is no agent');
  assert.equal(m.empty, '');
  const pq = { nodeId: 'n_rev', kind: 'gate' };
  const paused = nowModel(RUN([...steps, row('n_docs', 1, { status: 'paused' })], { status: 'paused', pendingQuestion: pq }), O({ state: 'paused' }));
  assert.deepEqual(marks(paused), [['Docs', 'paused', 'Paused']], 'parked: no ask row');
  const failed = nowModel(RUN([...steps, row('n_docs', 1, { status: 'error' })], { status: 'error', pendingQuestion: pq }), O({ state: 'failed' }));
  assert.deepEqual(marks(failed), [['Docs', 'failed', 'Failed']], 'failed: no ask row');
});

test('nowModel: a held gate while another step runs: that step keeps run, the gate\'s row is added and Asking', async () => {
  const { nowModel } = await load();
  const steps = [...BEFORE, row('n_rev', 1), row('n_docs', 1, running(9000))];
  const m = nowModel(RUN(steps, { pendingQuestion: { nodeId: 'n_rev' } }), O({ state: 'needs-you' }));
  assert.deepEqual(marks(m), [['Docs', 'run', ''], ['Review Implementation', 'ask', 'Asking']]);
  assert.equal(m.countText, '1 agent');
});

test('nowModel: paused: Paused here, paused marks, the count; a fan-out\'s earlier paused slices behind a done one', async () => {
  const { nowModel } = await load();
  const paused = { status: 'paused', runningSince: null, activeMs: 12000 };
  const m = nowModel(RUN([...BEFORE, ...[1, 2, 3].map((t) => task('n_impl', 1, 1, t, paused))], { status: 'paused' }), O({ state: 'paused' }));
  assert.equal(m.title, 'Paused here');
  assert.equal(m.countText, '3 agents');
  assert.deepEqual(m.rows.map((r) => [r.mark, r.word]), [['paused', 'Paused'], ['paused', 'Paused'], ['paused', 'Paused']]);
  assert.equal(m.live, false);
  const fan = nowModel(RUN([...BEFORE, task('n_impl', 1, 1, 1, paused), task('n_impl', 1, 1, 2, paused), task('n_impl', 1, 1, 3)],
    { status: 'paused' }), O({ state: 'paused' }));
  assert.deepEqual(fan.rows.map((r) => r.title), ['Task 1', 'Task 2'], 'both earlier slices listed though the last-started one is done');
  assert.equal(fan.countText, '2 agents');
  assert.equal(nowModel(RUN([...BEFORE, row('n_impl', 1)], { status: 'paused' }), O({ state: 'paused' })).hidden, true, 'no such row: hidden');
});

test('nowModel: failed: Where it stopped, the failed row first, the rest Stopped, no count', async () => {
  const { nowModel } = await load();
  const steps = [...BEFORE, task('n_impl', 1, 1, 1, { status: 'stopped' }), task('n_impl', 1, 1, 2, { status: 'error' }),
    task('n_impl', 1, 1, 3, { status: 'stopped' })];
  const m = nowModel(RUN(steps, { status: 'error' }), O({ state: 'failed' }));
  assert.equal(m.title, 'Where it stopped');
  assert.equal(m.countText, '');
  assert.deepEqual(marks(m), [['Task 2', 'failed', 'Failed'], ['Task 1', 'stopped', 'Stopped'], ['Task 3', 'stopped', 'Stopped']]);
});

test('nowModel: stopped: every row Stopped; an old error row of an earlier round is not listed', async () => {
  const { nowModel } = await load();
  const stopped = nowModel(RUN([...BEFORE, row('n_impl', 1, { status: 'stopped' })], { status: 'stopped' }), O({ state: 'stopped' }));
  assert.equal(stopped.title, 'Where it stopped');
  assert.deepEqual(stopped.rows.map((r) => [r.mark, r.word]), [['stopped', 'Stopped']]);
  assert.equal(stopped.countText, '');
  const old = nowModel(RUN([...BEFORE, row('n_impl', 1, { status: 'error' }), row('n_impl', 2), row('n_rev', 1, { status: 'error' })],
    { status: 'error' }), O({ state: 'failed' }));
  assert.deepEqual(old.rows.map((r) => r.key), ['x:n_rev:1']);
});

test('nowModel: a flow card\'s row and role-review slices are never rows, a node missing from the stepper is; role rows pass through', async () => {
  const { nowModel } = await load();
  const roles = { rows: [{ key: 'security', label: 'Security', state: 'reviewing', live: true }], refine: '' };
  const steps = [...BEFORE, row('n_or', 1, running(1000)),
    row('n_roles', 1, { ...running(2000), key: 'x:n_roles:1:r1', executionId: 'x:n_roles:1:r1', kind: 'task', taskId: 'role-security', title: 'Security' })];
  const m = nowModel(RUN(steps), O({ roles }));
  assert.deepEqual(m.rows, []);
  assert.equal(m.roles, roles);
  assert.equal(m.empty, '', 'roles shown: no empty line');
  assert.equal(nowModel(RUN(steps, { status: 'paused' }), O({ state: 'paused' })).hidden, true, 'no row parked: hidden');
  const gone = nowModel(RUN([...BEFORE, row('n_gone', 1, running(4000))]), O());
  assert.deepEqual(gone.rows.map((r) => [r.nodeId, r.title, r.ms]), [['n_gone', 'n_gone', 4000]], 'a node missing from the stepper counts as an agent');
  assert.equal(gone.countText, '1 agent');
});

test('nowModel: the five empty texts', async () => {
  const { nowModel } = await load();
  const empty = (status, setup, roles = null) => nowModel(RUN([], { status }), O({ setup: { workMode: 'git', preflight: false, stage: '', ...setup }, roles })).empty;
  assert.equal(empty('starting', {}), 'Setting up the worktree');
  assert.equal(empty('starting', { workMode: 'folder' }), 'Copying the folder');
  assert.equal(empty('starting', { workMode: 'none' }), '');
  assert.equal(empty('running', { preflight: true, stage: 'knowledge graph' }), 'Preflight · knowledge graph');
  assert.equal(empty('running', { preflight: true }), 'Preflight');
  assert.equal(empty('running', {}), 'Between steps');
  assert.equal(empty('running', {}, { rows: [], refine: '' }), 'Between steps', 'no role rows and no refine count as none');
  assert.equal(empty('running', {}, { rows: [], refine: 'Fixing 2 findings from Security' }), '');
});

test('nowModel: done is hidden, also with state needs-you; live is true while starting, false while a question waits', async () => {
  const { nowModel } = await load();
  assert.equal(nowModel(RUN([row('n_impl', 1)], { status: 'done' }), O({ state: 'ready' })).hidden, true);
  assert.equal(nowModel(RUN([row('n_impl', 1, running(1))], { status: 'done' }), O({ state: 'needs-you' })).hidden, true);
  assert.equal(nowModel(RUN([], { status: 'starting' }), O({ state: 'starting' })).live, true);
  assert.equal(nowModel(RUN([row('n_impl', 1, running(1000))], { pendingQuestion: { nodeId: 'n_impl' } }), O()).live, false);
});

test('nowModel: a pausing run\'s step time counts its rows\' live clocks; an interrupted run is parked and its do not', async () => {
  const { nowModel } = await load();
  const pausing = nowModel(RUN([...BEFORE, row('n_impl', 1, running(20000))], { status: 'pausing' }), O({ state: 'paused' }));
  assert.equal(pausing.title, 'Paused here');
  assert.equal(pausing.live, false);
  assert.equal(pausing.rows[0].ms, 20000, 'a draining run\'s rows still run on a live clock');
  const interrupted = nowModel(RUN([...BEFORE, row('n_impl', 1, { status: 'start', activeMs: 6000, runningSince: NOW - 90000 })],
    { status: 'interrupted' }), O({ state: 'paused' }));
  assert.equal(interrupted.title, 'Paused here', 'interrupted is parked (D10)');
  assert.deepEqual(marks(interrupted), [['Implementation', 'paused', 'Paused']]);
  assert.equal(interrupted.rows[0].ms, 6000, 'a stale runningSince is not counted');
  assert.equal(interrupted.countText, '1 agent');
});

test('nowModel: pure: the same input gives deep-equal output and the input is not changed', async () => {
  const { nowModel } = await load();
  const input = () => [RUN([...BEFORE, task('n_impl', 1, 1, 1, running(1000)), row('n_docs', 1, running(2000))],
    { pendingQuestion: { nodeId: 'n_rev' } }), O()];
  const [run, o] = input();
  const a = nowModel(run, o);
  assert.deepEqual(nowModel(run, o), a);
  assert.deepEqual([run, o], input());
});

/** The Now card's host as C1 draws it. */
function nowCard(doc) {
  const host = doc.body.appendChild(doc.createElement('div'));
  host.innerHTML = '<section class="rov-card rov-now"><header class="rov-card-head"><h2 class="rov-title"></h2><span class="rov-count"></span></header>'
    + '<div class="rov-step"><span class="rov-step-name"></span><span class="rov-step-model"></span><span class="rov-step-time"></span></div>'
    + '<ul class="rov-rows"></ul><p class="rov-empty"></p></section>';
  return host.firstElementChild;
}

test('paintRovNow: the head, the step line in form 1, rows as Row buttons into the workflow tab; a tick keeps them; data-step-time only while live', async () => {
  const { nowModel, paintRovNow } = await load();
  const doc = newDoc();
  const card = nowCard(doc);
  const steps = [...BEFORE, task('n_impl', 1, 1, 1, running(10000)), task('n_impl', 1, 1, 2, running(10000))];
  paintRovNow(card, nowModel(RUN(steps), O()), { duration: fmtDuration });
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector('.rov-title').textContent, 'Now');
  assert.equal(card.querySelector('.rov-count').textContent, '2 agents');
  const stepLine = card.querySelector('.rov-step');
  assert.equal(stepLine.hidden, false);
  assert.deepEqual([stepLine.querySelector('.rov-step-name').textContent, stepLine.querySelector('.rov-step-model').textContent,
    stepLine.querySelector('.rov-step-time').textContent], ['Implementation', 'Opus 5.5', '10s']);
  assert.equal(stepLine.querySelector('.rov-step-time').dataset.stepTime, 'n_impl');
  const btns = [...card.querySelectorAll('.rov-rows > li > button')];
  assert.equal(btns.length, 2);
  for (const b of btns) {
    assert.deepEqual([b.className, b.type, b.dataset.rdTab], ['row-btn rov-row', 'button', 'workflow']);
    assert.equal(b.querySelector('.rov-row-time'), null, 'form 1 rows carry no time');
    assert.ok(b.querySelector(':scope > .status-dot.is-peach.is-pulse'), 'a running row is the peach pulsing dot');
    assert.ok(b.querySelector('.rov-row-chev svg'));
  }
  assert.deepEqual(btns.map((b) => b.querySelector('.rov-row-title').textContent), ['Task 1', 'Task 2']);
  assert.equal(card.querySelector('.rov-empty').hidden, true);
  // A tick (only the step's time moves): the same rows, the focus stays, the new time is written.
  btns[1].focus();
  paintRovNow(card, nowModel(RUN([...BEFORE, task('n_impl', 1, 1, 1, running(11000)), task('n_impl', 1, 1, 2, running(11000))]), O()),
    { duration: fmtDuration });
  assert.deepEqual([...card.querySelectorAll('.rov-rows > li > button')], btns, 'a tick rebuilds no row');
  assert.equal(doc.activeElement, btns[1]);
  assert.equal(stepLine.querySelector('.rov-step-time').textContent, '11s');
  // Paused: no live clock, no ticker hook, no pulse.
  const paused = { status: 'paused', runningSince: null, activeMs: 12000 };
  paintRovNow(card, nowModel(RUN([...BEFORE, task('n_impl', 1, 1, 1, paused)], { status: 'paused' }), O({ state: 'paused' })), { duration: fmtDuration });
  assert.equal(card.querySelector('.rov-step-time').hasAttribute('data-step-time'), false);
  assert.equal(card.querySelector('.rov-title').textContent, 'Paused here');
  const dot = card.querySelector('.rov-row > .status-dot');
  assert.deepEqual([dot.classList.contains('is-grey-ring'), dot.classList.contains('is-pulse')], [true, false]);
  assert.equal(card.querySelector('.rov-row-word').textContent, 'Paused');
});

test('paintRovNow: form 2\'s row time has data-step-time only while live; a tick-only change rebuilds nothing and writes the time', async () => {
  const { nowModel, paintRovNow } = await load();
  const card = nowCard(newDoc());
  const run = (ago) => RUN([row('n_plan', 1), row('n_impl', 1, running(ago))]);
  paintRovNow(card, nowModel(run(65000), O()), { duration: fmtDuration });
  assert.equal(card.querySelector('.rov-step').hidden, true, 'no step line in form 2');
  const btn = card.querySelector('.rov-row');
  const time = btn.querySelector('.rov-row-time');
  assert.deepEqual([time.textContent, time.dataset.stepTime], ['1m 5s', 'n_impl']);
  assert.equal(btn.querySelector('.rov-row-sub').textContent, 'Opus 5.5');
  paintRovNow(card, nowModel(run(66000), O()), { duration: fmtDuration });
  assert.equal(card.querySelector('.rov-row'), btn, 'a tick-only change rebuilds nothing');
  assert.equal(time.textContent, '1m 6s', 'and writes the new time');
  const asked = nowModel(run(66000), O());
  paintRovNow(card, { ...asked, live: false }, { duration: fmtDuration });
  assert.equal(card.querySelector('.rov-row-time').hasAttribute('data-step-time'), false, 'not live: no ticker hook');
  paintRovNow(card, nowModel(RUN([row('n_impl', 1)], { status: 'done' }), O()), { duration: fmtDuration });
  assert.equal(card.hidden, true);
});

test('paintRovNow: while a question waits the other rows keep the peach dot, still: it pulses only while live', async () => {
  const { nowModel, paintRovNow } = await load();
  const card = nowCard(newDoc());
  const steps = [...BEFORE, ...[1, 2].map((t) => task('n_impl', 1, 1, t, running(10000)))];
  paintRovNow(card, nowModel(RUN(steps, { pendingQuestion: { nodeId: 'n_impl', executionId: 'x:n_impl:1:p1t2' } }), O()), { duration: fmtDuration });
  const [run, ask] = [...card.querySelectorAll('.rov-row > .status-dot')];
  assert.deepEqual([run.classList.contains('is-peach'), run.classList.contains('is-pulse')], [true, false]);
  assert.ok(ask.classList.contains('has-sym'));
  paintRovNow(card, nowModel(RUN(steps), O()), { duration: fmtDuration });
  assert.ok(card.querySelector('.rov-row > .status-dot').classList.contains('is-pulse'), 'live: it pulses');
});

test('paintRovNow: an ask row is the "?" symbol with Asking; role rows follow, not buttons; the empty line', async () => {
  const { nowModel, paintRovNow } = await load();
  const card = nowCard(newDoc());
  paintRovNow(card, nowModel(RUN([...BEFORE, row('n_rev', 1)], { pendingQuestion: { nodeId: 'n_rev' } }), O()), { duration: fmtDuration });
  const dot = card.querySelector('.rov-row > .status-dot');
  assert.ok(dot.classList.contains('has-sym'));
  assert.equal(card.querySelector('.rov-row-word').textContent, 'Asking');
  assert.equal(card.querySelector('.rov-count').hidden, true, 'no count');
  const roles = { rows: [{ key: 'security', label: 'Security', state: 'reviewing', live: true }, { key: 'ux', label: 'UX', state: 'reviewed', live: false }],
    refine: '' };
  paintRovNow(card, nowModel(RUN([]), O({ roles })), { duration: fmtDuration });
  const lis = [...card.querySelectorAll('.rov-rows > li.rov-role')];
  assert.deepEqual(lis.map((li) => [li.querySelector('.rov-role-label').textContent, li.querySelector('.rov-role-state').textContent]),
    [['Security', 'reviewing'], ['UX', 'reviewed']]);
  assert.equal(card.querySelector('.rov-rows button'), null, 'role rows are not buttons');
  assert.ok(lis[0].querySelector('.status-dot.is-pulse'));
  assert.equal(lis[1].querySelector('.status-dot.is-pulse'), null);
  paintRovNow(card, nowModel(RUN([]), O({ roles: { rows: [], refine: 'Fixing 2 findings from Security' } })), { duration: fmtDuration });
  assert.equal(card.querySelector('.rov-role').textContent, 'Fixing 2 findings from Security');
  paintRovNow(card, nowModel(RUN([]), O()), { duration: fmtDuration });
  assert.deepEqual([card.querySelector('.rov-empty').textContent, card.querySelector('.rov-empty').hidden], ['Between steps', false]);
  assert.equal(card.querySelectorAll('.rov-rows > li').length, 0);
});

// ── C7: Result ──────────────────────────────────────────────────────────────────────────────────────────────────
test('resultModel: the verdict, tasks, files, a Folder run\'s files and artifacts; hidden unless done', async () => {
  const { resultModel } = await load();
  const all = resultModel({ done: true, checks: 0, tasksDone: 8, files: { n: 23, added: 1204, removed: 318 }, artifacts: 3, artifactsLevel: 'advanced' });
  assert.equal(all.hidden, false);
  assert.deepEqual(all.rows.map((r) => [r.id, r.icon, r.tone, r.text, r.chip, r.chipTone, r.added, r.removed, r.tab, r.minLevel]), [
    ['verdict', 'shield', 'green', 'No blocking issues flagged', 'Clean', 'clean', '', '', '', ''],
    ['tasks', 'tasks', '', '8 tasks done', '', '', '', '', 'workflow', ''],
    ['files', 'file', '', '23 files changed', '', '', '+1,204', '−318', 'diff', ''],
    ['artifacts', 'cube', '', '3 artifacts', '', '', '', '', 'artifacts', 'advanced']]);
  const check = resultModel({ done: true, checks: 3 });
  assert.deepEqual(check.rows.map((r) => [r.icon, r.tone, r.text, r.chip, r.chipTone]), [['warning', 'amber', '3 things to check', '3', 'warn']]);
  assert.equal(resultModel({ done: true, checks: 1 }).rows[0].text, '1 thing to check');
  assert.deepEqual(resultModel({ done: true, checks: null, tasksDone: 1, files: { n: 1, added: 2, removed: 0 }, artifacts: 1 }).rows.map((r) => r.text),
    ['1 task done', '1 file changed', '1 artifact'], 'no results: no verdict row');
  const folder = resultModel({ done: true, folderFiles: 4 });
  assert.deepEqual(folder.rows.map((r) => [r.id, r.text, r.tab]), [['folder', '4 files changed', 'changes']]);
  assert.equal(resultModel({ done: true, folderFiles: 0 }).rows[0].text, '0 files changed');
  assert.equal(resultModel({ done: true, folderFiles: 1 }).rows[0].text, '1 file changed');
  assert.deepEqual(resultModel({ done: true, tasksDone: 0, artifacts: 0 }).rows, []);
  for (const checks of ['x', '0', -2, NaN, Infinity, true, {}]) {
    assert.deepEqual(resultModel({ done: true, checks }).rows, [], `checks ${String(checks)}: no verdict row`);
  }
  assert.equal(resultModel({ done: false, checks: 0, tasksDone: 8 }).hidden, true);
});

test('paintRovResult: title Result; the verdict is a div with the product chip, the rest Row buttons that open their tab', async () => {
  const { resultModel, paintRovResult } = await load();
  const doc = newDoc();
  const host = doc.body.appendChild(doc.createElement('div'));
  host.innerHTML = '<section class="rov-card rov-result" hidden><header class="rov-card-head"><h2 class="rov-title"></h2></header><ul class="rov-rows"></ul></section>';
  const card = host.firstElementChild;
  paintRovResult(card, resultModel({ done: true, checks: 0, tasksDone: 8, files: { n: 23, added: 1204, removed: 318 }, artifacts: 3, artifactsLevel: 'advanced' }));
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector('.rov-title').textContent, 'Result');
  const items = [...card.querySelectorAll('.rov-rows > li > .rov-row')];
  assert.deepEqual(items.map((el) => [el.tagName, el.dataset.rdTab || '']), [['DIV', ''], ['BUTTON', 'workflow'], ['BUTTON', 'diff'], ['BUTTON', 'artifacts']]);
  assert.deepEqual([items[0].querySelector('.hd-ov-chip').className, items[0].querySelector('.hd-ov-chip').textContent], ['hd-ov-chip clean', 'Clean']);
  assert.equal(items[0].querySelector('.rov-row-ic').dataset.tone, 'green');
  assert.equal(items[0].querySelector('.rov-row-title').textContent, 'No blocking issues flagged');
  assert.equal(items[1].className, 'row-btn rov-row');
  assert.deepEqual([items[2].querySelector('.rov-row-add').textContent, items[2].querySelector('.rov-row-del').textContent], ['+1,204', '−318']);
  assert.equal(items[3].dataset.minLevel, 'advanced');
  assert.equal(items[0].hasAttribute('data-min-level'), false);
  const first = items[1];
  paintRovResult(card, resultModel({ done: true, checks: 0, tasksDone: 8, files: { n: 23, added: 1204, removed: 318 }, artifacts: 3, artifactsLevel: 'advanced' }));
  assert.equal(card.querySelector('.rov-rows > li > button.rov-row'), first, 'the same model keeps its nodes');
  paintRovResult(card, resultModel({ done: true, checks: 3 }));
  const verdict = card.querySelector('.rov-row');
  assert.deepEqual([verdict.querySelector('.hd-ov-chip').className, verdict.querySelector('.hd-ov-chip').textContent], ['hd-ov-chip warn', '3']);
  assert.equal(verdict.querySelector('.rov-row-ic').dataset.tone, 'amber');
  paintRovResult(card, resultModel({ done: false }));
  assert.equal(card.hidden, true);
});

// ── the stylesheet ──
// ui/public/runs/run-overview.css read as rules (test/helpers/css-rules.mjs: comments blanked, an @container head is the
// rule's `media`). jsdom lays nothing out, so each row pins, by rule body, a declaration a headless Chrome probe of the
// assembled sheet showed the layout needs (review M1-M3, m7, m8 of run 05).
const NARROW = '@container rd (max-width: 759.98px)';
async function overviewSheet() {
  const { readFileSync } = await import('node:fs');
  const { cssRules } = await import('./helpers/css-rules.mjs');
  const rules = cssRules(readFileSync(new URL('../ui/public/runs/run-overview.css', import.meta.url), 'utf8'));
  const props = (r) => Object.fromEntries(r.body.split(';').map((d) => d.trim()).filter(Boolean)
    .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
  // The declarations of the one rule whose selector list is exactly `sel`, in `media` ('' for none).
  const rule = (sel, media = '') => {
    const hit = rules.filter((r) => r.sel === sel && r.media === media);
    assert.equal(hit.length, 1, `one rule "${sel}" ${media}`);
    return props(hit[0]);
  };
  return { rules, props, rule };
}

test('the stylesheet: the strip ground is --panel and each cell draws its hairlines (M3)', async () => {
  const { rule } = await overviewSheet();
  const strip = rule('.rd-kv.rov-strip');
  assert.equal(strip.background, 'var(--panel)', 'a part-filled last row shows the ground, never a --line block');
  assert.equal(strip.gap, '1px');
  assert.equal(strip.border, '1px solid var(--line)');
  assert.equal(strip.overflow, 'hidden', 'clips the outer cells\' outlines to the strip\'s own border');
  assert.equal(rule('.rov-strip > .rd-kv-row').outline, '1px solid var(--line)', 'the cell\'s line, over the 1px gap');
});

test('the stylesheet: a strip cell keeps the value under its label and the control clear of it (M2)', async () => {
  const { rule } = await overviewSheet();
  const dd = rule('.rov-strip .rd-kv-v');
  assert.equal(dd['padding-top'], '18px', 'one label line');
  assert.equal(dd['align-content'], 'flex-start', 'a cell its row stretches keeps its value lines at the top');
  assert.equal(dd.position, 'relative');
  // Group, Sandbox, Worktree: the control is the dd's own child, beside the value on one line.
  const own = rule('.rov-strip .rd-kv-v:has(> .rd-group-add),.rov-strip [data-fact="sandbox"] .rd-kv-v:has(> :is(a,.link-btn)),.rov-strip [data-fact="worktree"] .rd-kv-v:has(> :is(.copy-btn,.hint))');
  assert.equal(own['flex-wrap'], 'nowrap', 'the control never wraps under the value');
  assert.equal(own['align-items'], 'flex-start');
  assert.equal(own['column-gap'], '12px');
  // break-word does not lower a value's min-content: an unbreakable bare-text path would run over the next cells.
  assert.equal(own['overflow-wrap'], 'anywhere', 'beside a control that holds, the value takes the squeeze and stays in its cell');
  // Beside a control that narrows, the value keeps its words (a squeeze shared by width broke "kept" into "ke / pt").
  assert.equal(rule('.rov-strip [data-fact="worktree"] .rd-kv-v:has(> :is(.copy-btn:not(.btn-icon),.hint))')['overflow-wrap'], 'break-word');
  const ctl = rule('.rov-strip .rd-kv-v > .rd-group-add,.rov-strip [data-fact="sandbox"] .rd-kv-v > :is(a,.link-btn),.rov-strip [data-fact="worktree"] .rd-kv-v > :is(.copy-btn,.hint)');
  assert.equal(ctl['align-self'], 'center');
  assert.equal(ctl.margin, '-18px 0 0 auto', 'at the right, back up by the label line: centred on the whole cell');
  assert.equal(ctl['min-width'], undefined, 'only a control that cuts its own words narrows');
  assert.equal(ctl['flex-shrink'], undefined);
  // A control with fixed words holds its width on one line (Chrome: "Open" broke to "Ope / n", an icon copy button
  // fell to 2px); only a labelled copy button (its path cut with "…") and the note narrow.
  const held = rule('.rov-strip .rd-kv-v > .rd-group-add,.rov-strip [data-fact="sandbox"] .rd-kv-v > :is(a,.link-btn),.rov-strip [data-fact="worktree"] .rd-kv-v > .copy-btn.btn-icon');
  assert.deepEqual([held['flex-shrink'], held['white-space'], held['min-width']], ['0', 'nowrap', undefined]);
  const narrows = rule('.rov-strip [data-fact="worktree"] .rd-kv-v > :is(.copy-btn:not(.btn-icon),.hint)');
  assert.deepEqual([narrows['min-width'], narrows['flex-shrink'], narrows['white-space']], ['0', undefined, undefined]);
  // shape-it.css pulls a dd's first quiet button 11px left (0,4,0, later): the Group button always, a copy button after a
  // bare-text value.
  assert.equal(rule('.rov-strip > .rd-kv-row > .rd-kv-v > .rd-group-add.btn-quiet,.rov-strip > [data-fact="worktree"] > .rd-kv-v > .copy-btn.btn-quiet')['margin-inline-start'], 'auto');
});

test('the stylesheet: narrow details sit in the text column once, and the findings list keeps no spacing of its own (m7, m8)', async () => {
  const { rule } = await overviewSheet();
  assert.equal(rule('.rov-need-details', NARROW)['padding-left'], '0', 'the narrow grid already puts them under the text');
  const issues = rule('.rov-extra .issues');
  assert.deepEqual([issues.gap, issues.margin], ['0', '0'], 'divided rows, as the card\'s other rows');
});
