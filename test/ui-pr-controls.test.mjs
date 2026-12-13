// test/ui-pr-controls.test.mjs — one look for every pull request control (docs/design-system.md, "PR controls"): Create PR
// and Push are primary, View PR is secondary, every one is a .btn led by an icons.mjs glyph, none is full width, and the
// run page's button sits in the header's group (run page restyle 10); the group page's in its card's action row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { ICONS } from '../ui/public/icons.mjs';
import { syncActions } from '../ui/public/run-status-card.mjs';
import { buildGroupPage } from '../ui/public/group-page.mjs';
import { HEAD_ACTIONS, MENU_ACTIONS } from '../src/shared/run-model.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const read = (p) => readFileSync(new URL(`../ui/public/${p}`, import.meta.url), 'utf8');
const html = readIndexHtml();
const css = readStyleCss().replace(/\/\*[\s\S]*?\*\//g, '');
/** Every declaration block whose selector list names `sel` exactly, joined. */
const decls = (sel) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1].split(',').map((s) => s.trim()).includes(sel)).map((m) => m[2]).join(';');
/** The icons.mjs glyph a control leads with (its first child, an .ic span); '' when none. */
function glyphOf(el) {
  const svg = el && el.firstElementChild && el.firstElementChild.matches('.ic') ? el.firstElementChild.querySelector('svg') : null;
  return svg ? Object.keys(ICONS).find((k) => ICONS[k] === svg.innerHTML) || '' : '';
}
const doc = () => new JSDOM('<!doctype html><body></body>').window.document;

test('run page restyle 10: the one PR slot is in the header group; the card head keeps an empty .rd-head-acts, then the route; no PR bar, in both templates', () => {
  const page = new JSDOM(html).window.document;
  for (const id of ['run-detail-tpl', 'hist-detail-tpl']) {
    const tpl = page.getElementById(id).content;
    assert.equal(tpl.querySelectorAll('.rd-pr-slot').length, 1, `${id}: one slot`);
    const slot = tpl.querySelector('.rd-bar-end > .rd-bar-result > .rd-pr-slot');
    assert.ok(slot, `${id}: the slot is in the header's group (C1 row 9)`);
    assert.ok(slot.hasAttribute('data-needs-git'), `${id}: the slot hides with git off`);
    assert.ok(slot.hidden && slot.parentElement.hidden, `${id}: the slot and its group start hidden`);
    const acts = tpl.querySelectorAll('.rd-sheet-head > .rd-head-acts');
    assert.equal(acts.length, 1, `${id}: one head host in .rd-sheet-head`);
    assert.equal(acts[0].children.length, 0, `${id}: the branch's buttons' host starts empty`);
    assert.ok(acts[0].hidden, `${id}: and hidden`);
    assert.ok(tpl.querySelector('.rd-sheet-head > .rd-pr-feed[hidden]'), `${id}: the hidden PR status feed`);
    const head = tpl.querySelector('.rd-sheet-head');
    assert.ok(head.nextElementSibling.matches('.rd-route'), `${id}: the route follows the head`);
    assert.equal(tpl.querySelectorAll('.rd-route').length, 1, `${id}: one route`);
    assert.equal(tpl.querySelector('.rd-pr-box'), null, `${id}: no PR bar`);
    assert.equal(tpl.querySelector('.run-status'), null, `${id}: no status block (run page restyle run 08, D6)`);
    assert.ok(tpl.querySelector('.rov-where > .rd-sheet-main > .rd-sheet-head > .rd-head-acts:first-child'),
      `${id}: with no route the head buttons are the Where card head's first child`);
  }
  const live = page.getElementById('run-detail-tpl').content.querySelector('.rd-sheet-head > .rd-head-acts');
  assert.ok(live.nextElementSibling.matches('.rd-pr-feed[hidden]'), 'the live head: the buttons, then the hidden feed');
  const saved = page.getElementById('hist-detail-tpl').content.querySelector('.rd-sheet-head > .rd-head-acts');
  assert.ok(saved.nextElementSibling.matches('.hd-publish[hidden]'), 'Publish branch sits beside the head buttons');
  assert.equal(page.querySelectorAll('.hd-header .hd-publish').length, 0, 'never in the Details header');
});

test('one ship flow: the group card action row has exactly one PR slot', () => {
  const root = buildGroupPage(doc());
  assert.equal(root.querySelectorAll('.rd-pr-slot').length, 1);
  const slot = root.querySelector('.gpage-card .gcard-act-btns > .gcard-act-head > .rd-pr-slot');
  assert.ok(slot, 'the slot is in the card head');
  assert.ok(slot.hasAttribute('data-needs-git'), 'the slot hides with git off');
});

test('the head lays the buttons out after the live row, and under the status in a narrow card', () => {
  assert.match(decls('.rd-sheet-head'), /grid-template-columns:minmax\(0,1fr\) auto auto auto/);
  assert.match(decls('.rd-sheet-head > .rd-head-acts'), /grid-area:1 \/ 3/);
  assert.match(css, /@container rd-head \(max-width:420px\)\{[^@]*\.rd-sheet-head > \.rd-head-acts\{grid-area:2 \/ 1 \/ 3 \/ -1;justify-self:start;/);
  assert.match(decls('.rd-pr-slot'), /width:fit-content/);
  // Safety net: no label (a long branch, "Push failed: …") can grow the button past the card and squeeze the status.
  assert.match(decls('.rd-pr-slot'), /max-width:/);
  assert.match(decls('.rd-pr-slot > [data-rd-cta]'), /max-width:100%/);
  const label = decls('.rd-pr-slot > [data-rd-cta] > span:not(.ic)');
  for (const d of [/overflow:hidden/, /text-overflow:ellipsis/, /white-space:nowrap/, /min-width:0/]) assert.match(label, d);
  assert.match(decls('.ic'), /flex:none/, 'the icon stays visible while the label truncates');
  assert.match(css, /@container rd-head \(max-width:420px\)\{[^@]*\.rd-sheet-head > \.rd-head-acts\{[^}]*max-width:100%;\}\s*\.rd-head-acts > \.rd-pr-slot\{max-width:100%/,
    'a narrow card lets the wrapped button take the full row');
  assert.doesNotMatch(decls('.rd-pr-wait'), /width:100%/, 'the placeholder takes the button\'s natural size');
  assert.doesNotMatch(css, /rd-pr-fold/, 'the no-button exit fades in place');
  assert.doesNotMatch(css, /\[data-rd-cta\]\{border-radius/, 'the dead PR-box corner rule is gone');
  assert.doesNotMatch(css, /\.rd-pr-box/, 'no PR bar rules');
});

test('no PR control is full width, and the CTA glyphs come from icons.mjs', () => {
  for (const f of ['app.js', 'chat/run-line-row.mjs', 'run-status-card.mjs']) assert.doesNotMatch(read(f), /btn-block/, f);
  assert.doesNotMatch(read('app.js'), /CTA_ICONS|rd-cta-ico/);
  assert.ok(Object.hasOwn(ICONS, 'pr-create'));
  assert.doesNotMatch(read('app.js'), /Push the source branch/, 'Push says the header\'s "Push" (its tooltip names the branch)');
});

test('facts: a quiet button that opens a value sits on the value column (.btn-sm padding + border)', () => {
  const sm = decls('.btn-sm');
  const pad = Number(/padding:\d+(?:px)? (\d+)px/.exec(sm)[1]);
  assert.equal(pad, 10, '.btn-sm horizontal padding');
  assert.match(decls('.rd-kv-v > .btn-sm.btn-quiet:first-child'), new RegExp(`margin-inline-start:-${pad + 1}px`));
});

test('History Details header: View PR is a secondary .btn, the old pill is gone', () => {
  const page = new JSDOM(html).window.document;
  const tpl = page.getElementById('hist-detail-tpl').content;
  const link = tpl.querySelector('a.hd-pr-link');
  assert.ok(link.classList.contains('btn') && !link.classList.contains('btn-primary'));
  for (const sel of ['.hd-pr', '.hd-push']) assert.ok(tpl.querySelector(`button${sel}.btn.btn-primary`), sel);
  assert.doesNotMatch(decls('.hd-pr-link'), /padding|border|background|font/);
  assert.equal(decls('.hd-pr-link.merged'), '');
  assert.equal(decls('.hd-pr-link:focus-visible'), '', '.btn has the focus ring');
});

test('bar buttons: Create PR is primary with pr-create, View PR secondary with pull-request, both 14px', () => {
  const d = doc();
  for (const [id, glyph, primary] of [['ship', 'pr-create', true], ['open-pr', 'pull-request', false]]) {
    const host = d.createElement('div');
    syncActions(host, { actions: [id] });
    const b = host.querySelector(`[data-model-action="${id}"]`);
    assert.ok(b.classList.contains('btn') && b.classList.contains('btn-sm'), id);
    assert.equal(b.classList.contains('btn-primary'), primary, id);
    assert.equal(glyphOf(b), glyph, id);
    assert.equal(b.firstElementChild.style.width, '14px', id);
    syncActions(host, { actions: [id] });
    assert.equal(b.querySelectorAll('.ic').length, 1, `${id}: a repaint keeps one glyph`);
  }
});

test('slice 3: the run page bar skips the head actions, so it makes no Create PR or View PR', () => {
  const d = doc();
  for (const actions of [['ship'], ['open-pr'], ['retry', 'report'], ['open-pr', 'ask-changes']]) {
    const host = d.createElement('div');
    syncActions(host, { actions }, { skip: [...MENU_ACTIONS, ...HEAD_ACTIONS] });
    assert.equal(host.querySelectorAll('[data-model-action]').length, 0, actions.join());
  }
});

test('PR text links are --blue-ink-strong at weight 600', () => {
  for (const sel of ['.rd-prs-link', '.ask-prcard-link', '.hd-pr-repo-link']) {
    const d = decls(sel);
    assert.match(d, /color:var\(--blue-ink-strong\)/, sel);
    assert.match(d, /font-weight:600/, sel);
    assert.doesNotMatch(d, /font-weight:400|--green-ink/, sel);
  }
  assert.equal(decls('.hd-pr-repo-link.merged'), '', 'a merged repo link is not greyed');
  // Chat flow C18: the large chat run card is gone (a run in the chat is one line), and its watch and fix lines with it.
  for (const sel of ['.chat-rc-watch-pr', '.chat-rc-watch', '.chat-rc-fix', '.chat-rc-fix-pr', '.chat-rc-changes[hidden]', '.chat-rc-labels']) {
    assert.equal(decls(sel), '', `${sel} has no rule: nothing draws it`);
  }
});

test('Create PR dialog, Try it first: a secondary 32px .btn on the footer left', () => {
  const page = new JSDOM(html).window.document;
  const b = page.querySelector('#shipit-modal .shipit-actions > .shipit-try-btn');
  assert.equal(b.className, 'btn shipit-try-btn');
  assert.equal(b.textContent, 'Try it first');
  assert.equal(b.getAttribute('data-min-level'), 'advanced');
  assert.equal(b.parentElement.firstElementChild, b, 'it leads the footer');
  assert.match(decls('.shipit-try-btn'), /margin-right:auto/);
  assert.match(decls('.shipit-actions'), /justify-content:flex-end/);
  assert.match(decls('.shipit-actions'), /border-top:1px solid var\(--line\)/);
  assert.match(decls('.shipit-ok'), /flex:none/);
});
