// test/ui-functional-css.test.mjs — the `hidden` ATTRIBUTE must beat every author `display:`
// on elements app.js hides with it (shipped symptom: Pause/Stop visible on a finished run).
// Replaces the per-feature CSS greps (suite reduction 2026-10-04, review/UI.jsonl).
// jsdom's getComputedStyle cannot prove this cascade, so the guard reads the RULES through
// jsdom's CSSOM and replays the cascade for `display`: importance, then specificity, then order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { checkRows } from './helpers/rows.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const css = readStyleCss();
const { document } = new JSDOM(`<style>${css}</style>`).window;
// Every style rule in document order. jsdom gives a CSSStyleRule an EMPTY `cssRules` (nesting
// support), so "recurse if r.cssRules, else collect" collects nothing: collect, then recurse.
const flat = [];
(function walk(list) {
  for (const r of list) {
    if (typeof r.selectorText === 'string') flat.push(r);
    if (r.cssRules?.length) walk(r.cssRules);              // @media, @container, @supports
  }
})(document.styleSheets[0].cssRules);

// Split at top-level separators only (never inside (), [] or quotes).
function splitTop(s, seps) {
  const out = []; let depth = 0, quote = null, cur = '';
  for (const ch of s) {
    if (quote) { if (ch === quote) quote = null; cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[') depth++; else if (ch === ')' || ch === ']') depth--;
    if (depth === 0 && seps.includes(ch)) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}
const sels = (r) => splitTop(r.selectorText, ',');
// The subject compound: what the selector styles (after its last combinator).
const subject = (s) => splitTop(s.replace(/\s*([>+~])\s*/g, '$1'), ' >+~').pop();
const cmp = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
function specificity(sel) {
  let a = 0, b = 0, c = 0, s = sel;
  s = s.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, ' ');
  s = s.replace(/:(?:not|is|has|matches)\(((?:[^()]|\([^()]*\))*)\)/g, (m, inner) => {
    const [x, y, z] = splitTop(inner, ',').map(specificity).sort(cmp).pop() ?? [0, 0, 0];
    a += x; b += y; c += z; return ' ';
  });
  s = s.replace(/\[[^\]]*\]/g, () => { b++; return ' '; });
  s = s.replace(/::?(?:before|after|first-line|first-letter)\b|::[\w-]+(?:\([^)]*\))?/g, () => { c++; return ' '; });
  s = s.replace(/:[\w-]+(?:\([^)]*\))?/g, () => { b++; return ' '; });
  s = s.replace(/#[\w-]+/g, () => { a++; return ' '; });
  s = s.replace(/\.[\w-]+/g, () => { b++; return ' '; });
  for (const _ of s.matchAll(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g)) c++;
  return [a, b, c];
}
const important = (r) => r.style.getPropertyPriority('display') === 'important';
const topLevel = (r) => !r.parentRule;                     // not scoped to a @media / @container
// (b) the D3 product rule: `[hidden]:not([hidden="until-found"]) { display: none !important }`
const isGlobalHidden = (s) => /^\[hidden\](?::not\(\[hidden=(["']?)until-found\1\]\))?$/.test(s);
// Every rule that hides `sel` when it carries the attribute: its own `${sel}[hidden]` or the global one.
const hideRules = (sel) => flat.map((r, i) => ({ r, i }))
  .filter(({ r }) => topLevel(r) && r.style.display === 'none')
  .flatMap(({ r, i }) => sels(r).filter((s) => s === `${sel}[hidden]` || (isGlobalHidden(s) && important(r))).map((s) => ({ r, i, s })));
const token = (sel) => new RegExp(`${sel.replace(/[.#[\]()]/g, '\\$&')}(?![\\w-])`);
// Drop `:has(…)` / `:not(…)` groups: what they name is not the element itself.
const strip = (s, fns) => s.replace(new RegExp(`:(?:${fns})\\((?:[^()]|\\([^()]*\\))*\\)`, 'g'), '');
// Every `display:` other than none, one entry per selector of the rule's list, whose subject is `sel`.
const displays = (sel) => flat.map((r, i) => ({ r, i }))
  .filter(({ r }) => r.style.display && r.style.display !== 'none')
  .flatMap(({ r, i }) => sels(r).map((s) => ({ r, i, s })))
  .filter(({ s }) => token(sel).test(strip(subject(s), 'has|not')));
// ...of those, the ones a hidden `sel` still matches (no `[hidden]` / `:not([hidden])` on the subject).
const authorDisplays = (sel) => displays(sel).filter(({ s }) => !/\[hidden\]/.test(strip(subject(s), 'has')));
const beats = (h, a) => (important(h.r) !== important(a.r) ? important(h.r)
  : (cmp(specificity(h.s), specificity(a.s)) || (h.i - a.i)) > 0);
function assertHiddenWins(sel) {
  const hides = hideRules(sel);
  assert.ok(hides.length, `no top-level ${sel}[hidden] { display: none } (and no global [hidden] !important rule)`);
  const losing = authorDisplays(sel).filter((a) => !hides.some((h) => beats(h, a)));
  assert.deepEqual(losing.map(({ r, s }) => `${s} { display: ${r.style.display} } outranks ${sel}[hidden]`), []);
}

// [selector app.js hides with the `hidden` attribute, the dropped test it replaces].
const ROWS = [
  ['.rd-pause', 'ui-running-pause-fixes (f)'], ['.rd-stop', 'ui-running-pause-fixes (f)'],
  ['.rd-night-wrap', 'ui-night-mode: a hidden night switch really is hidden'],
  ['.artifact-list', 'ui-run-artifacts: restates display:none for a hidden .artifact-list'],
  ['.sched-after', 'ui-schedule-sheet-after'],
  // (.sched-kind is never hidden by attribute: schedule-sheet.mjs mounts it or not.)
  // The New schedule dialog (scheduled-runs/schedule-dialog.mjs) shows one When block at a time by attribute.
  ...['.sx-ns-repeat', '.sx-ns-once', '.sx-ns-after', '.sx-ns-days', '.sx-ns-next', '.sx-ns-rules', '.sx-ns-sub']
    .map((sel) => [sel, 'ui-schedule-dialog: one When block at a time, the rules panel shut']),
  ['.hd-after', 'ui-schedules-after-card: run-chain entry points'], ['.rd-after', 'ui-schedules-after-card: run-chain entry points'],
  ['.cost-pop', 'ui-cost-breakdown: the panel has a [hidden] rule'],
  ...['.sync-row', '.sync-pill', '.sync-note', '.sync-commits', '.sync-go', '.rd-sync', '#shipit-base-warn', '.proj-sync', '.sync-checked']
    .map((sel) => [sel, 'ui-branch-sync-model: §6.3 explicit [hidden]']),
  ['.rd-glance', 'ui-running-detail: Details must replace the glance'],
  ['.hd-report', 'the ⋯ carrier keeps its [hidden] rule'],
  // More dropped tests that asserted a [hidden] rule:
  ['.rd-night-sec', 'ui-night-mode: the answers sit under the run card'],
  ...['.hd-resume', '.hd-pause', '.hd-stop', '.hd-resume-split', '.rd-route', '.rd-pr-slot']
    .map((sel) => [sel, 'ui-history-detail-tabs: the saved run bar shares the run page bar\'s rules']),
  ['.rd-bar-result', 'run page restyle 10: the finished run\'s group hides with nothing in it'],
  ['.hd-sec', 'ui-projects-view: the projects shell is a twin of the History track'], ['.pd-sec', 'ui-projects-view: the projects shell is a twin of the History track'],
  ['.rd-questions', 'ui-running-detail: the question panel rises in'],
  // Run page restyle 12: the Live workflow card (no graph manifest) and its body (switched off). Guards: the global
  // [hidden] rule holds both.
  ...['.rwf', '.rwf-body'].map((sel) => [sel, 'run page restyle 12: the Live workflow card hides with no graph, its body when off']),
  ['.wm-add-msg', 'workspace-map-css: hidden lines stay hidden'],
  // The account corner's popups and cards (side-flyout.mjs and app.js toggle `hidden`).
  ...['.acct-menu', '.lvl-menu', '.acct-spend', '.id-card'].map((sel) => [sel, 'ui-account-corner: a closed menu, an empty card']),
  // The Usage section and submenu (usage-view.mjs): no reading, no row, no hairline, no space.
  ...['.usage-menu', '.usage-sect'].map((sel) => [sel, 'usage rings: a hidden Usage section takes no space']),
  // The top bar's Activity popover and its badge (side-flyout.mjs and activity-menu.mjs toggle `hidden`).
  ...['.activity-pop', '.topnav-badge'].map((sel) => [sel, 'ui-activity-topnav: a closed popover, a zero badge']),
  ['.tsearch-pop', 'ui-topnav-search: the top bar search\'s closed listbox'],
  // The run status line (run-line.mjs): its task strip, round chip and footer go by the `hidden` attribute.
  ...['.rl-cells', '.rl-rc', '.rl-foot'].map((sel) => [sel, 'run status line: the painter hides by attribute']),
  // (.log-filters .log-f-exec and the checkbox/radio inputs are type/descendant selectors: the
  //  Step 3 row "every element index.html ships with `hidden` stays hidden" covers them.)
];

test('[hidden] beats the author display rule on every element app.js hides by attribute', async () => {
  assert.ok(flat.length > 1000, `jsdom parsed style.css (${flat.length} style rules)`);
  await checkRows([
    ...ROWS.map(([sel, from]) => ({ name: `${sel} (${from})`, run: () => assertHiddenWins(sel) })),
    { name: 'every element index.html ships with `hidden` stays hidden (the cascade over every display rule that matches it)', run: () => {
      const page = new JSDOM(readIndexHtml()).window.document;
      const els = [page, ...[...page.querySelectorAll('template')].map((t) => t.content)].flatMap((r) => [...r.querySelectorAll('[hidden]')]);
      assert.ok(els.length > 100, `${els.length} hidden elements in index.html`);
      const rules = flat.map((r, i) => ({ r, i })).filter(({ r }) => r.style.display)
        .flatMap(({ r, i }) => sels(r).map((s) => ({ r, i, s })))
        .filter(({ s }) => !/::|:(?:hover|focus|focus-visible|focus-within|active)\b/.test(s));   // states a static page never has
      const matches = (el, s) => { try { return el.matches(s); } catch { return false; } };
      const shown = [];
      for (const el of els) {
        const win = rules.filter(({ s }) => matches(el, s))
          .sort((x, y) => (important(x.r) - important(y.r)) || cmp(specificity(x.s), specificity(y.s)) || (x.i - y.i)).at(-1);
        if (win && win.r.style.display !== 'none') shown.push(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList].map((c) => `.${c}`).join('')}: ${win.s} { display: ${win.r.style.display} }`);
      }
      assert.deepEqual(shown, []);
    } },
  ]);
});

// The tag field sits on the grey field ground, where the house placeholder grey (ink-3) is 2.58:1 in light — under 4.5:1
// (CI theme proof). Like the search fields, its "Tags" placeholder uses ink-2.
test('the tag input placeholder is readable on the grey field (ink-2)', () => {
  const r = flat.find((x) => sels(x).includes('.tag-input-text::placeholder'));
  assert.ok(r, 'a .tag-input-text::placeholder rule exists');
  assert.equal(r.style.getPropertyValue('color').replace(/\s+/g, ''), 'var(--ink-2)');
});

// Run 3 (D8): the Group row is the facts block's first row. Each fact row is a grid that [hidden] really hides, and an
// empty facts block takes no room.
test('the facts block\'s rows (the Group row among them) are grids that [hidden] really hides', () => {
  const row = flat.find((x) => sels(x).includes('.rd-kv-row'));
  assert.ok(row, 'a .rd-kv-row rule exists');
  assert.equal(row.style.getPropertyValue('display'), 'grid');
  const hid = flat.find((x) => sels(x).includes('.rd-kv-row[hidden]'));
  assert.ok(hid, 'a .rd-kv-row[hidden] rule exists');
  assert.equal(hid.style.getPropertyValue('display'), 'none');
  assert.match(css, /\.rd-kv\{container:rd-kv \/ inline-size;/);
});

// Run 4 D14: one border level per chat card. The chat's large run card (and its divided sections, its footer row) left
// in chat flow plan C18; the in-card override is still the stylesheet's last rule.
test('run 4 D14: the in-card override stays last, and no rule is left for the large run card\'s sections or footer', () => {
  assert.match(flat.at(-1).selectorText, /^:is\(\.ask-card,\.chat-rc\) :is\(\.qpanel,/, 'the in-card override is the last rule');
  assert.equal(flat.some((r) => /chat-rc-(actions|foot|well)\b|ask-rc-stats/.test(r.selectorText)), false, 'the large card\'s rules went with it');
});

test('one-level run page: beside the Runs list the run pages drop Back (the list is right there); the group page and the slide layout keep it', () => {
  document.body.innerHTML = `<div class="runs-shell" data-layout="split"><div class="runs-pane">
    <div class="run-shell detail-open"><div class="rd"><div class="rd-bar"><button class="btn btn-sm btn-quiet btn-icon rd-back"></button></div></div></div>
    <div class="hist-shell detail-open"><div class="hd"><div class="hd-bar"><button class="btn btn-sm btn-quiet btn-icon hd-back"></button></div></div></div>
    <div class="group-shell detail-open"><div class="gpage"><div class="gpage-bar rd-bar"><a class="btn btn-sm btn-quiet btn-icon gpage-back"></a></div></div></div>
  </div></div>`;
  const winner = (cls) => {
    const el = document.querySelector(`.${cls}`);
    // Every top-level rule (no @media / @container arm) that sets display on this element; the cascade's winner.
    const hits = flat.map((r, i) => ({ r, i })).filter(({ r }) => topLevel(r) && r.style.getPropertyValue('display'))
      .flatMap(({ r, i }) => sels(r).filter((s) => { try { return el.matches(s); } catch { return false; } })
        .map((s) => ({ r, i, imp: important(r), spec: specificity(s) })));
    hits.sort((x, y) => (x.imp - y.imp) || cmp(x.spec, y.spec) || (x.i - y.i));
    return hits.at(-1);
  };
  const display = (cls) => { const w = winner(cls); assert.ok(w, `${cls}: some rule gives it a display`); return w.r.style.getPropertyValue('display'); };
  for (const cls of ['rd-back', 'hd-back']) assert.equal(display(cls), 'none', `${cls} is hidden beside the Runs list`);
  assert.notEqual(display('gpage-back'), 'none', 'the group page keeps its Back');
  document.querySelector('.runs-shell').dataset.layout = 'slide';
  for (const cls of ['rd-back', 'hd-back', 'gpage-back']) assert.notEqual(display(cls), 'none', `${cls} shows in the slide layout`);
  document.body.innerHTML = '';
});

test('slice 2: a disabled danger ⋯ item (the gated Archive) reads disabled, not red', () => {
  document.body.innerHTML = '<div class="menu wfv-menu"><button class="menu-item wfv-menu-item is-danger" disabled></button></div>';
  const el = document.querySelector('.is-danger');
  const hits = flat.map((r, i) => ({ r, i })).filter(({ r }) => topLevel(r) && r.style.getPropertyValue('color'))
    .flatMap(({ r, i }) => sels(r).filter((s) => { try { return el.matches(s); } catch { return false; } })
      .map((s) => ({ r, i, imp: important(r), spec: specificity(s) })));
  hits.sort((x, y) => (x.imp - y.imp) || cmp(x.spec, y.spec) || (x.i - y.i));
  assert.equal(hits.at(-1)?.r.style.getPropertyValue('color'), 'var(--ink-3)', `won by "${hits.at(-1)?.r.selectorText}"`);
  document.body.innerHTML = '';
});

// The top-level rule that wins `prop` on `el` (importance, specificity, order), and its value.
function winning(el, prop) {
  const hits = flat.map((r, i) => ({ r, i })).filter(({ r }) => topLevel(r) && r.style.getPropertyValue(prop))
    .flatMap(({ r, i }) => sels(r).filter((s) => { try { return el.matches(s); } catch { return false; } })
      .map((s) => ({ r, i, imp: r.style.getPropertyPriority(prop) === 'important', spec: specificity(s) })));
  hits.sort((x, y) => (x.imp - y.imp) || cmp(x.spec, y.spec) || (x.i - y.i));
  return { value: hits.at(-1)?.r.style.getPropertyValue(prop), by: hits.at(-1)?.r.selectorText };
}

test('run page bar: every .rd-bar-end button is one height, font size and padding on both bars (weight: the primary 600, the rest 500); ⋯ is a bordered square', () => {
  // Run page restyle 09 (C1, C3): the tool group leads the row (the tool panel's strip: Overview, a hidden Design,
  // Terminal, Browser, Files), and Stop is a plain .btn with a red glyph.
  const icon = (kind, extra = '') => `<button class="btn btn-sm btn-quiet btn-icon tool-icon${kind ? '' : ' tool-icon-overview'}"${kind ? ` data-tool-kind="${kind}"` : ''}${extra}></button>`;
  const end = (bar) => `<div class="${bar}"><span class="rd-bar-end">
    <span class="tool-icons" data-tool-icons role="group">${icon('')}${icon('design', ' hidden')}${icon('terminal')}${icon('browser')}${icon('files')}</span>
    <button class="btn ${bar === 'rd-bar' ? 'rd' : 'hd'}-after"></button>
    <span class="rd-actions"><button class="btn btn-sm btn-primary" data-k="primary"></button><button class="btn btn-sm" data-k="made"></button></span>
    <div class="btn-split mini"><button class="btn" data-k="split"></button><button class="btn btn-icon btn-split-more"></button></div>
    <button class="btn ${bar === 'rd-bar' ? 'rd' : 'hd'}-stop" data-k="stop"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"></svg></button>
    <button class="btn btn-quiet btn-icon ${bar === 'rd-bar' ? 'rd' : 'hd'}-bar-more"></button>
  </span></div>`;
  // The run page roots (.rd / .hd) hold the bar: the button rules are scoped to them, wherever the end group sits.
  document.body.innerHTML = `<div class="rd">${end('rd-bar')}</div><div class="hd">${end('hd-bar')}</div>`;
  for (const bar of ['rd-bar', 'hd-bar']) {
    const q = (s) => document.querySelector(`.${bar} ${s}`);
    const labelled = ['.rd-after,.hd-after', '[data-k="primary"]', '[data-k="made"]', '[data-k="split"]', '[data-k="stop"]'].map(q);
    const icons = ['.btn-split-more', '.rd-bar-more,.hd-bar-more'].map(q);
    for (const el of [...labelled, ...icons]) {
      const tag = `${bar} ${el.className}`;
      assert.equal(winning(el, 'height').value, '32px', `${tag}: height (by "${winning(el, 'height').by}")`);
      assert.equal(winning(el, 'font-size').value, 'var(--fs-body)', `${tag}: font-size (by "${winning(el, 'font-size').by}")`);
      assert.equal(winning(el, 'font-weight').value, el.classList.contains('btn-primary') ? '600' : '500',`${tag}: font-weight (by "${winning(el, 'font-weight').by}")`);
      // The Resume split's halves join (square inner corners); every standalone button has the .btn radius.
      if (!el.closest('.btn-split')) assert.equal(winning(el, 'border-radius').value, 'var(--r-sm)', `${tag}: radius`);
    }
    for (const el of labelled) assert.equal(winning(el, 'padding-left').value, '12px', `${bar} ${el.className}: padding (by "${winning(el, 'padding-left').by}")`);
    for (const el of icons) {
      assert.equal(winning(el, 'width').value, '32px', `${bar} ${el.className}: width`);
      assert.equal(winning(el, 'padding-left').value, '0px', `${bar} ${el.className}: icon padding (by "${winning(el, 'padding-left').by}")`);
    }
    const more = icons[1];
    assert.equal(winning(more, 'border-color').value, 'var(--line-2)', `${bar} ⋯ border (by "${winning(more, 'border-color').by}")`);
    assert.equal(winning(more, 'background').value, 'var(--panel)', `${bar} ⋯ background (by "${winning(more, 'background').by}")`);
    // C3: the three tools as one joined group, drawn by the icons themselves (single-value properties, read by name; the
    // source writes a square corner as 0, which jsdom reads back as 0px).
    const kind = (k) => q(`.tool-icons > .tool-icon[data-tool-kind="${k}"]`);
    const w = (el, p) => winning(el, p).value;
    for (const k of ['terminal', 'browser', 'files']) {
      const el = kind(k);
      assert.equal(w(el, 'height'), '32px', `${bar} ${k}: height`);
      assert.equal(w(el, 'width'), '32px', `${bar} ${k}: width`);
      assert.equal(w(el, 'border-color'), 'var(--line-2)', `${bar} ${k}: border (by "${winning(el, 'border-color').by}")`);
      assert.equal(w(el, 'background'), 'var(--panel)', `${bar} ${k}: background (by "${winning(el, 'background').by}")`);
      assert.equal(w(el, 'color'), 'var(--ink)', `${bar} ${k}: colour`);
    }
    assert.equal(w(kind('terminal'), 'border-top-left-radius'), 'var(--r-sm)', `${bar} Terminal: the group's left corners`);
    assert.equal(w(kind('terminal'), 'border-bottom-left-radius'), 'var(--r-sm)');
    assert.notEqual(w(kind('terminal'), 'margin-left'), '-1px', `${bar} Terminal: the first visible icon does not overlap`);
    assert.equal(w(kind('terminal'), 'border-top-right-radius'), '0px', `${bar} Terminal: square on the inside`);
    assert.equal(w(kind('browser'), 'margin-left'), '-1px', `${bar} Browser: overlaps its neighbour by the 1px edge`);
    assert.equal(w(kind('browser'), 'border-left-color'), 'var(--line)', `${bar} Browser: one divider`);
    assert.equal(w(kind('browser'), 'border-top-left-radius'), '0px');
    assert.equal(w(kind('browser'), 'border-bottom-left-radius'), '0px');
    assert.equal(w(kind('browser'), 'border-top-right-radius'), '0px');
    assert.equal(w(kind('files'), 'border-top-right-radius'), 'var(--r-sm)', `${bar} Files: the group's right corners`);
    assert.equal(w(kind('files'), 'border-bottom-right-radius'), 'var(--r-sm)');
    assert.equal(w(kind('files'), 'border-top-left-radius'), '0px');
    assert.equal(w(q('.tool-icons'), 'gap'), '0px', `${bar}: the group has no gap`);
    assert.equal(w(q('.tool-icons > .tool-icon-overview'), 'display'), 'none', `${bar}: no Overview icon on a run screen (D2)`);
    const pressed = kind('browser');
    pressed.setAttribute('aria-pressed', 'true');
    assert.equal(w(pressed, 'background'), 'var(--hover)', `${bar}: a pressed tool keeps its look (by "${winning(pressed, 'background').by}")`);
    pressed.removeAttribute('aria-pressed');
    // D5: Stop keeps .btn's fill and wears a red glyph.
    const stop = q('[data-k="stop"]');
    assert.equal(winning(stop, 'background').by, '.btn', `${bar} Stop: .btn's fill`);
    assert.equal(w(stop.querySelector('svg'), 'color'), 'var(--red-ink)', `${bar} Stop: a red glyph`);
    assert.equal(w(stop, 'flex'), '0 0 auto', `${bar} Stop keeps its size (flex:none)`);
    assert.match(winning(stop, 'flex').by, /\.rd-stop,\.hd-stop/, `${bar} Stop's flex:none is by class, not by btn-danger`);
  }
  document.body.innerHTML = '';
});

// Run page restyle 10 (C6 Look): the finished run's group in the header row (.rd-bar-end > .rd-bar-result). It shrinks
// with "…" (the row never wraps, C13); its buttons have the bar's metrics.
const barResult = (menu = '') => `<span class="rd-bar-result">
    <button class="btn rd-head-btn" data-head="try" data-head-group="try"><span>Try it</span></button>
    <button class="btn rd-head-btn" data-head="try-wait" data-head-group="try" aria-disabled="true"><span>Checking out…</span></button>
    <div class="rd-pr-slot"><span class="btn-split mini rd-pr-split"><a class="btn" data-rd-cta><span class="ic"></span><span>View PR</span></a><button class="btn btn-icon rd-pr-more"></button>${menu}</span></div>
  </span>`;
test('run page restyle 10 (C6): the header group: one row that gives way with "…", the bar\'s button metrics, Try it\'s busy look', () => {
  document.body.innerHTML = `<div class="rd"><div class="rd-bar"><span class="rd-bar-end"><button class="btn rd-stop"></button>${barResult()}<button class="btn btn-quiet btn-icon rd-bar-more"></button></span></div></div>`;
  // An icon button of the group's own keeps the bar's square.
  document.querySelector('.rd-bar-result').insertAdjacentHTML('beforeend', '<button class="btn btn-icon rd-head-btn" data-k="icon"></button>');
  const q = (sel) => document.querySelector(sel);
  const w = (el, p) => winning(el, p).value;
  const group = q('.rd-bar-result');
  assert.equal(w(group, 'display'), 'flex', `display (by "${winning(group, 'display').by}")`);
  assert.equal(w(group, 'flex'), '0 1 auto', `the group shrinks (by "${winning(group, 'flex').by}"), never .rd-bar-end > *'s flex:none`);
  assert.equal(winning(group, 'flex').by, '.rd-bar-end > .rd-bar-result');
  assert.equal(w(group, 'min-width'), '0px');
  assert.equal(w(group, 'gap'), '8px');
  assert.notEqual(w(group, 'flex-wrap'), 'wrap', 'one row on the full page');
  assert.equal(w(group, 'margin-top'), undefined, 'no margin of its own');
  assert.equal(w(group, 'position'), undefined);
  const slot = q('.rd-pr-slot');
  const split = q('.rd-pr-split');
  const cta = q('[data-rd-cta]');
  for (const [el, name] of [[slot, 'slot'], [split, 'split'], [cta, 'the control'], [q('[data-head="try"]'), 'Try it']]) {
    assert.equal(w(el, 'min-width'), '0px', `${name}: the shrink chain (by "${winning(el, 'min-width').by}")`);
  }
  assert.equal(w(split, 'max-width'), '100%', `the split is capped by the slot (by "${winning(split, 'max-width').by}")`);
  for (const label of [q('[data-head="try"] > span'), cta.querySelector('span:not(.ic)')]) {
    assert.equal(w(label, 'text-overflow'), 'ellipsis', `a worded button cuts with "…" (by "${winning(label, 'text-overflow').by}")`);
    assert.equal(w(label, 'overflow'), 'hidden');
    assert.equal(w(label, 'min-width'), '0px');
  }
  const caret = q('.rd-pr-more');
  assert.equal(w(caret, 'flex'), '0 0 auto', 'the caret never shrinks');
  const busy = q('[data-head="try-wait"]');
  assert.equal(w(busy, 'opacity'), '0.6', `Try it's busy look (by "${winning(busy, 'opacity').by}")`);
  assert.equal(w(busy, 'cursor'), 'progress');
  for (const b of [q('[data-head="try"]'), busy]) {
    assert.equal(w(b, 'height'), '32px', 'the bar\'s 32px');
    assert.equal(w(b, 'font-size'), 'var(--fs-body)', `the bar's body size (by "${winning(b, 'font-size').by}")`);
    assert.equal(w(b, 'padding-left'), '12px');
  }
  assert.equal(w(caret, 'width'), '32px');
  const square = q('[data-k="icon"]');
  assert.equal(w(square, 'width'), '32px');
  assert.equal(w(square, 'padding-left'), '0px', `an icon button keeps its square (by "${winning(square, 'padding-left').by}")`);
  document.body.innerHTML = '';
});

test('run page header: the tool group shows at every width (no container or viewport hide)', () => {
  // The group never hides by width: when the title row has no room the controls wrap under the title instead.
  const hide = flat.filter((r) => r.parentRule && r.style.getPropertyValue('display') === 'none' && sels(r).some((s) => /\.rd-bar-end > \.tool-icons$/.test(s)));
  assert.deepEqual(hide.map((r) => r.selectorText), [], 'no width rule hides the run page\'s tool group');
  // In the header's title row the controls wrap (right-aligned) when even their own row is too narrow: no button cut.
  for (const k of ['rd', 'hd']) {
    document.body.innerHTML = `<div class="${k}"><header class="${k}-header"><div class="${k}-row1"><h1 class="${k}-title"></h1>`
      + '<span class="rd-bar-end"><span class="tool-icons" data-tool-icons></span></span></div></header></div>';
    const end = document.querySelector('.rd-bar-end');
    assert.equal(winning(end, 'flex-wrap').value, 'wrap', `${k}: the title row's controls wrap (by "${winning(end, 'flex-wrap').by}")`);
    assert.equal(winning(end, 'justify-content').value, 'flex-end', `${k}: right-aligned`);
  }
  document.body.innerHTML = '';
});

// Run page restyle 09 (D7, Q6): on the Overview the state line reads as drawn (mark, word, project, time): one rule hides
// the step and the reason while the open tab is Overview; every other tab keeps them. jsdom matches :has().
test('run page restyle 09 (D7): the state line hides its step and reason on the Overview only; the facts stay', () => {
  for (const [root, tab] of [['rd', 'rd-tab'], ['hd', 'hd-tab']]) {
    document.body.innerHTML = `<div class="${root}"><header class="${root}-header"><div class="run-state-line"><span class="run-state-word"></span>`
      + `<span class="run-state-step"></span><span class="run-state-facts"></span></div></header><div class="${root}-tabs">`
      + `<button class="${tab} tab active" data-sec="overview"></button><button class="${tab} tab" data-sec="task"></button></div></div>`;
    const step = document.querySelector('.run-state-step');
    const facts = document.querySelector('.run-state-facts');
    assert.equal(winning(step, 'display').value, 'none', `${root}: the Overview hides the step (by "${winning(step, 'display').by}")`);
    assert.notEqual(winning(facts, 'display').value, 'none', `${root}: the facts stay`);
    document.querySelector('[data-sec="overview"]').classList.remove('active');
    document.querySelector('[data-sec="task"]').classList.add('active');
    assert.notEqual(winning(step, 'display').value, 'none', `${root}: Task keeps the step`);
  }
  const rules = flat.filter((r) => /\.run-state-step/.test(r.selectorText) && /:has\(/.test(r.selectorText));
  assert.equal(rules.length, 1, rules.map((r) => r.selectorText).join(' | '));
  assert.deepEqual(Array.from({ length: rules[0].style.length }, (_, i) => rules[0].style[i]), ['display'], 'the rule declares nothing else');
  document.body.innerHTML = '';
});

test('usage rings (account-corner.css): the 24px avatar under an inner ring, theme-free rules, the -strong inks are light-dark pairs', () => {
  const css = readFileSync(new URL('../ui/public/shell/account-corner.css', import.meta.url), 'utf8');
  assert.match(css, /\.acct\[data-usage-l\]:not\(\[data-usage-l="none"\]\) \.acct-ava\{width:24px;height:24px;/);
  const usage = css.split('\n').filter((l) => /usage|uw-|ring-s|ring-l|data-tone="(?:ok|warn|over)"\] > \.mini-ring/.test(l));
  assert.ok(usage.length >= 10, usage.join('\n'));
  assert.deepEqual(usage.filter((l) => /\[data-theme|prefers-color-scheme/.test(l)), []);
  assert.equal(/data-spend[^\n]*acct-ring|\.acct\[data-spend/.test(css), false, 'the avatar has no spend ring rules');
  const tokens = readFileSync(new URL('../ui/public/shell/self-hosted.css', import.meta.url), 'utf8');
  assert.match(tokens, /--red-ink-strong:light-dark\(/);
  assert.match(tokens, /--amber-ink-strong:light-dark\(/);
});

// Run page restyle 11 (C9): the Memory card. Neither CDP proof renders a `.rmem` row, so its layout and the refused
// state's ink (the reason the `--red-ink-strong` / `--hover` pair is checked) are pinned here.
test('run page restyle 11 (C9): the Memory list is two columns of whole rows when they fit, a row spans the card padding, a refused or failed state reads in the strong red', () => {
  document.body.innerHTML = '<div class="rd"><section class="rd-sec"><div class="rov-card rmem"><header class="rov-card-head"><h2 class="rov-title"></h2>'
    + '<span class="rov-count"></span></header><ul class="rmem-list"><li><a class="row-btn rmem-row" href="#x"><span class="rmem-path"></span>'
    + '<span class="rmem-state is-bad"></span><span class="rmem-agent"></span></a></li></ul></div></section></div>';
  for (const [sel, prop, value, by] of [
    ['.rmem-list', 'columns', '420px 2', '.rmem-list'],
    ['.rmem-list > li', 'break-inside', 'avoid', '.rmem-list > li'],
    ['.rmem-row', 'width', 'calc(100% + 16px)', '.rmem-row'],
    ['.rmem-state', 'color', 'var(--red-ink-strong)', '.rmem-state.is-bad'],
  ]) {
    const got = winning(document.querySelector(sel), prop);
    assert.deepEqual([got.value, got.by], [value, by], `${sel} ${prop}`);
  }
  document.body.innerHTML = '';
});
