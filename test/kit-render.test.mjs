// test/kit-render.test.mjs — the /kit page pieces that need no server: renderKit (one section per registry component, a
// labelled cell per option, escaping), the specimens that replace the old theme fixture, the pane's pseudo-state mirror,
// the page's iframe sizing and name filter, and kit.css (only .kit-* selectors). Plan Step 3a.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { COMPONENTS } from '../tools/kit/registry.mjs';
import { SPECIMENS } from '../tools/kit/specimens.mjs';
import { renderKit, paneDocument, pageDocument, label, kitTabs, KIT_GROUPS } from '../tools/kit/render.mjs';
import { PSEUDO, mirrorSelector, mirrorRules, startPane } from '../tools/kit/pane.mjs';
import { matchesFilter, applyFilter, fitFrames, startPage, showOnly } from '../tools/kit/page.mjs';
import { cssRules } from '../tools/kit/css-rules.mjs';

const KIT_CSS = fileURLToPath(new URL('../tools/kit/kit.css', import.meta.url));
const parse = (html) => new JSDOM(`<body>${html}</body>`).window.document;
const GROUPS = [['variants', 'variant'], ['sizes', 'size'], ['shapes', 'shape'], ['tones', 'tone'], ['states', 'state']];
const html = renderKit({ components: COMPONENTS, specimens: SPECIMENS, pseudo: PSEUDO });
const doc = parse(html);
const sectionOf = (id) => doc.querySelector(`section[data-kit-component="${id}"]`);
const opts = (cell) => (cell.getAttribute('data-kit-opts') ?? '').split(' ');

// The 238 classes of test/fixtures/theme-kitchen-sink.html, captured before the fixture moved here (plan D11).
const FIXTURE_CLASSES = `
  agent-chip agent-origin agent-type-pill any ask-answer ask-answer-plain ask-cmd-pill ask-md ask-orb
  ask-rc-pill ask-thinking ask-thinking-label ask-thinking-meter badge btn btn-danger btn-icon btn-primary
  btn-quiet btn-sm btn-split-menu card card-head chart-tip chat-convo cons diff-add diff-del dot dot-orb drow
  drow-control drow-help drow-label drows empty-line err export-choice export-choices export-create export-tag
  export-update export-warn field filter-chip gate gdot graphify-pill gv-world h-blue h-flow h-green h-peach
  has-sym hd-diff hd-diff-body hd-diff-counts hd-diff-list hd-diff-list-head hd-diff-none hd-diff-note
  hd-diff-pane hd-diff-pane-head hd-diff-path hd-diff-rows hd-diff-trunc hd-dl-add hd-dl-code hd-dl-del
  hd-dl-hunk hd-dl-more hd-dl-more-btn hd-dl-n hd-dl-n-new hd-dl-n-old hd-dl-row hint hljs-comment hljs-keyword
  hljs-literal hljs-string hljs-title hljs-type ic ico-check ico-copy info-bubble info-tip input is-amber
  is-danger is-done is-future is-mcp is-merged is-needs is-ok is-review issue issue-detail issue-head issue-loc
  issue-origin issue-sev issue-title issues label-row log log-f log-filters log-line log-msg log-search log-src
  log-ts ltile lvl-artifact lvl-error lvl-phase lvl-system lvl-warn mdl-col mdl-col-h mdl-col-list mdl-cols
  mdl-cols-add mdl-cols-empty mdl-cols-hint mdl-cols-inherit mdl-cols-inherit-t mdl-cols-name mdl-cols-note
  mdl-cols-pop mdl-cols-prov mdl-cols-row mdl-cols-two mdl-st menu menu-item menu-sep n n-amber n-grey nav-count
  nbody need nlabel node nrun num ok on origin-review origin-user pn prod prow ps-pill qanswered qblock qfree qn
  qopen qopt qopts qpanel qpanel-foot qpanel-head qtext rc-sic rc-status-word rd-fact-link rd-fact-tx rd-ov-chip
  rd-route rd-route-copy rd-route-dot rd-route-fold rd-route-fold-tx rd-route-head rd-route-label rd-route-list
  rd-route-main rd-route-name rd-route-place rd-route-row rd-route-second results-chip results-chips
  results-clean results-narrative results-trunc run-warn runs-check runs-count runs-item runs-pick runs-row
  runs-row-right runs-row-sub runs-row-tail runs-row-title runs-sec-head seg sel select sev-critical sev-major
  sev-minor sev-suggestion skill-pill slate st-amber st-blue st-green st-peach st-red st-violet status-dot
  status-sym sub-agent sw-input switch switch-label switch-row switch-why table table-main table-wrap tag-chip
  tag-missing tag-x tp-tab-badge tt txt viewer void wired
`.trim();

test('renderKit: one section per component with its name, purpose, owner files and builder, and at least one cell', () => {
  for (const c of COMPONENTS) {
    const s = sectionOf(c.id);
    assert.ok(s, `no section for ${c.id}`);
    assert.equal(s.querySelector('.kit-name').textContent, c.name);
    assert.equal(s.querySelector('.kit-purpose').textContent, c.purpose);
    const meta = s.querySelector('.kit-meta').textContent;
    for (const f of c.css) assert.ok(meta.includes(f), `${c.id}: owner file ${f}`);
    assert.ok(meta.includes(c.builder ? `${c.builder.file}` : 'none'), `${c.id}: builder`);
    assert.ok(s.querySelectorAll('.kit-cell').length > 0, `${c.id} has no cell`);
  }
  assert.equal(doc.querySelectorAll('section[data-kit-component]').length, COMPONENTS.length);
});

test('renderKit: every variant, size, shape, tone and state of a component with a template has a cell that carries its class', () => {
  for (const c of COMPONENTS.filter((x) => x.example)) {
    const cells = [...sectionOf(c.id).querySelectorAll('.kit-cell')];
    for (const [key, one] of GROUPS) {
      for (const e of c[key] ?? []) {
        const hit = cells.filter((cell) => opts(cell).includes(`${one}=${e.name}`));
        assert.ok(hit.length, `${c.id}: no cell for ${one} ${e.name}`);
        if (e.class) assert.ok(hit.some((cell) => [...cell.querySelectorAll('.kit-body *')].some((el) => el.classList.contains(e.class))), `${c.id}: ${one} ${e.name} lacks .${e.class}`);
        for (const a of e.attrs ?? []) assert.ok(hit.some((cell) => cell.querySelector(`[${a}]`)), `${c.id}: ${e.name} lacks [${a}]`);
      }
    }
  }
});

test('renderKit: the button draws variant x size, and each fixed example of a component appears by name', () => {
  const cells = [...sectionOf('button').querySelectorAll('.kit-cell')];
  const btn = COMPONENTS.find((c) => c.id === 'button');
  for (const v of btn.variants) for (const s of btn.sizes) assert.ok(cells.some((c) => opts(c).includes(`variant=${v.name}`) && opts(c).includes(`size=${s.name}`)), `${v.name} ${s.name}`);
  for (const c of COMPONENTS) for (const ex of c.examples) {
    const cell = [...sectionOf(c.id).querySelectorAll('.kit-cell')].find((x) => opts(x).includes(`example=${label(ex.name).replace(/ /g, '_')}`));
    assert.ok(cell, `${c.id}: example ${ex.name}`);
    const first = parse(ex.html).body.firstElementChild;
    assert.ok(cell.querySelector(first.tagName.toLowerCase()), `${c.id}: example ${ex.name} markup`);
  }
});

test('renderKit: a primary button never shares a parent with another, and every label has at most three words', () => {
  for (const p of doc.querySelectorAll('.btn-primary')) {
    assert.equal([...p.parentElement.children].filter((e) => e.classList.contains('btn-primary')).length, 1, 'two primaries in one parent');
  }
  for (const l of doc.querySelectorAll('.kit-label')) assert.ok(l.textContent.trim().split(/\s+/).length <= 3, `label "${l.textContent}"`);
  assert.equal(label('pressed, with a count'), 'pressed with a');
  assert.equal(label('primary', 'small'), 'primary small');
});

test('renderKit: text from a registry entry is escaped, markup of a specimen is not', () => {
  const evil = [{ id: 'x', name: '<img src=x onerror=1>', kind: 'control', purpose: '"><script>1</script>', css: ['a&b.css'], base: ['btn'], elements: [],
    variants: [{ name: '<b>', class: '' }], sizes: [], shapes: [], tones: [], states: [], parts: [], guests: [], hooks: [],
    example: '<button class="{class}">{label}</button>', examples: [{ name: '<i>x</i>', html: '<em>ok</em>' }], builder: { file: '<f>.mjs', export: 'g' }, audit: { controls: [], stray: [] } }];
  const d = parse(renderKit({ components: evil, specimens: [{ id: 's', name: 'S <b>', note: 'n', html: '<p class="raw">raw</p>' }], pseudo: [] }));
  assert.equal(d.querySelector('img'), null);
  assert.equal(d.querySelector('script'), null);
  assert.equal(d.querySelector('.kit-name').textContent, '<img src=x onerror=1>');
  assert.equal(d.querySelector('section[data-kit-component] button').textContent, '<b>');
  assert.ok(d.querySelector('.kit-specimen .raw'));
  assert.equal(d.querySelector('.kit-specimen .kit-name').textContent, 'S <b>');
});

test('renderKit: pseudo states are drawn with the mirrored classes, and none when the list is empty', () => {
  const cells = [...sectionOf('button').querySelectorAll('.kit-cell')];
  for (const p of PSEUDO) assert.ok(cells.some((c) => opts(c).includes(`pseudo=${p.name}`) && c.querySelector(`.btn.${p.class}`)), p.name);
  assert.equal(parse(renderKit({ components: COMPONENTS, specimens: [], pseudo: [] })).querySelectorAll('[class*="kit-hover"]').length, 0);
});

test('renderKit: a literal tone in a template gives way to the tone a cell shows', () => {
  const dot = sectionOf('status-dot');
  const red = [...dot.querySelectorAll('.kit-cell')].find((c) => opts(c).includes('tone=red'));
  assert.ok(red.querySelector('.is-red'));
  assert.equal(red.querySelector('.is-green'), null);
  const dflt = [...dot.querySelectorAll('.kit-cell')].find((c) => opts(c).includes('variant=dot') && !opts(c).some((o) => o.startsWith('tone=')));
  assert.ok(dflt.querySelector('.is-green'));
});

test('renderKit: every class of the old theme fixture is on the kit page', () => {
  const have = new Set([...doc.querySelectorAll('[class]')].flatMap((e) => [...e.classList]));
  const classes = FIXTURE_CLASSES.split(/\s+/);
  assert.equal(classes.length, 238);
  assert.deepEqual(classes.filter((c) => !have.has(c)), []);
});

test('specimens: ids are unique, each has a name, a note and markup', () => {
  assert.equal(new Set(SPECIMENS.map((s) => s.id)).size, SPECIMENS.length);
  for (const s of SPECIMENS) for (const k of ['id', 'name', 'note', 'html']) assert.ok(typeof s[k] === 'string' && s[k].trim(), `${s.id}.${k}`);
  assert.equal(doc.querySelectorAll('section.kit-specimen').length, SPECIMENS.length);
  const ids = [...doc.querySelectorAll('[id]')].map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'a duplicate id on the page');
});

test('paneDocument: one theme per document, an unknown theme means light, the body is placed whole', () => {
  const light = new JSDOM(paneDocument({ theme: 'light', body: '<p id="in">in</p>' })).window.document;
  assert.equal(light.documentElement.getAttribute('data-theme'), 'light');
  assert.ok(light.querySelector('#in'));
  assert.equal(new JSDOM(paneDocument({ theme: 'dark', body: '' })).window.document.documentElement.getAttribute('data-theme'), 'dark');
  for (const bad of ['sepia', '', undefined, null, ['dark'], '"><x>']) {
    assert.equal(new JSDOM(paneDocument({ theme: bad, body: '' })).window.document.documentElement.getAttribute('data-theme'), 'light', String(bad));
  }
  const hrefs = [...light.querySelectorAll('link[rel=stylesheet]')].map((l) => l.getAttribute('href'));
  assert.deepEqual(hrefs, ['/style.css', '/kit/kit.css']);
  assert.equal(light.querySelector('script[type=module]').getAttribute('src'), '/kit/pane.mjs');
  assert.equal(light.querySelector('script:not([src])'), null, 'the shell CSP allows no inline script');
});

test('pageDocument: two same-origin iframes, one per theme, and the filter', () => {
  const d = new JSDOM(pageDocument()).window.document;
  assert.deepEqual([...d.querySelectorAll('iframe')].map((f) => f.getAttribute('src')), ['/kit/pane?theme=light', '/kit/pane?theme=dark']);
  assert.ok(d.querySelector('input#kit-filter'));
  assert.equal(d.querySelector('script:not([src])'), null);
  assert.equal(d.querySelector('script[type=module]').getAttribute('src'), '/kit/page.mjs');
});

test('mirrorSelector: :hover, :focus, :focus-visible and :active become classes of the same specificity; other selectors are left', () => {
  assert.equal(mirrorSelector('.btn:hover'), '.btn.kit-hover');
  assert.equal(mirrorSelector('.btn:focus-visible'), '.btn.kit-focus');
  assert.equal(mirrorSelector('.btn:focus'), '.btn.kit-focus');
  assert.equal(mirrorSelector('.btn:active:not(:disabled)'), '.btn.kit-active:not(:disabled)');
  assert.equal(mirrorSelector('.btn:hover svg, .x'), '.btn.kit-hover svg');
  assert.equal(mirrorSelector('.a:hover, .b:is(.c, .d):active'), '.a.kit-hover, .b:is(.c, .d).kit-active');
  assert.equal(mirrorSelector('.btn:not(:hover)'), '.btn:not(.kit-hover)');
  for (const none of ['.btn', '.btn:disabled', '.x:focus-within', '.x::placeholder', '.x:hovered', '.x:has(> a)']) assert.equal(mirrorSelector(none), null, none);
});

test('mirrorRules: the mirror goes right after the original, inside @media and @container groups too', () => {
  const log = [];
  const group = (rules) => ({ cssRules: rules, insertRule(text, i) { log.push(text); this.cssRules.splice(i, 0, { selectorText: text.slice(0, text.indexOf('{')), style: { cssText: '' } }); return i; } });
  const style = (selectorText, cssText) => ({ selectorText, style: { cssText } });
  const media = group([style('.m:hover', 'color: red;')]);
  const container = group([style('.c:active', 'color: blue;'), style('.c', 'x: 1;')]);
  const top = group([style('.a:hover', 'color: green;'), style('.b', 'y: 2;'), Object.assign(media, { conditionText: '(hover: hover)' }), Object.assign(container, { conditionText: '(min-width: 1px)' })]);
  assert.equal(mirrorRules(top), 3);
  assert.deepEqual(log.sort(), ['.a.kit-hover{color: green;}', '.c.kit-active{color: blue;}', '.m.kit-hover{color: red;}']);
  assert.equal(top.cssRules[1].selectorText, '.a.kit-hover', 'right after the original');
  assert.equal(container.cssRules[1].selectorText, '.c.kit-active');
  assert.equal(container.cssRules[2].selectorText, '.c');
});

test('mirrorRules: a rule the browser refuses stays unmirrored and the walk goes on', () => {
  const style = (s) => ({ selectorText: s, style: { cssText: 'a: b;' } });
  const g = { cssRules: [style('.a:hover'), style('.b:hover')], insertRule(text) { if (text.startsWith('.b')) throw new Error('no'); this.cssRules.push({}); } };
  assert.equal(mirrorRules(g), 1);
});

test('startPane: a real stylesheet gets its :hover rule mirrored, and the count is recorded', () => {
  const dom = new JSDOM('<style>.btn{color:red}.btn:hover{color:blue}@media (min-width:1px){.btn:active{color:green}}</style><button class="btn kit-hover">x</button>');
  const n = startPane(dom.window.document);
  assert.equal(n, 2);
  assert.equal(dom.window.document.documentElement.dataset.kitMirrored, '2');
  assert.equal(dom.window.getComputedStyle(dom.window.document.querySelector('.btn')).color, 'rgb(0, 0, 255)');
});

test('page filter: every word must match the name, case-insensitively; an empty query matches all', () => {
  assert.ok(matchesFilter('button btn', ''));
  assert.ok(matchesFilter('split button btn-split', 'SPLIT bu'));
  assert.ok(!matchesFilter('card', 'button'));
  assert.ok(!matchesFilter('split button', 'split card'));
});

test('applyFilter: sections that do not match are hidden in the document it is given', () => {
  const d = parse('<section class="kit-section" data-kit-name="button btn"></section><section class="kit-section" data-kit-name="card"></section>');
  assert.equal(applyFilter(d, 'but'), 1);
  assert.deepEqual([...d.querySelectorAll('section')].map((s) => s.hidden), [false, true]);
  assert.equal(applyFilter(d, ''), 2);
  assert.deepEqual([...d.querySelectorAll('section')].map((s) => s.hidden), [false, false]);
});

test('fitFrames: both frames get the taller height, measured after a reset', () => {
  const frame = (h) => { const f = { style: { height: '' }, contentDocument: { documentElement: { get scrollHeight() { return f.style.height === '0px' ? h : 9999; } } } }; return f; };
  const frames = [frame(1200), frame(1500)];
  fitFrames(frames);
  assert.deepEqual(frames.map((f) => f.style.height), ['1500px', '1500px']);
  fitFrames([{ style: { height: 'x' }, contentDocument: null }]);
});

test('startPage: typing in the filter filters both frames and refits them', () => {
  const page = new JSDOM('<input id="kit-filter"><iframe></iframe><iframe></iframe>');
  const d = page.window.document;
  const inner = [0, 1].map(() => parse('<section data-kit-name="button"></section><section data-kit-name="card"></section>'));
  const frames = inner.map((contentDocument) => ({ contentDocument, style: { height: '' }, addEventListener() {} }));
  startPage(d, frames);
  const input = d.querySelector('#kit-filter');
  input.value = 'card';
  input.dispatchEvent(new page.window.Event('input'));
  for (const i of inner) assert.deepEqual([...i.querySelectorAll('section')].map((s) => s.hidden), [true, false]);
});

test('kitTabs: a group per kind in a fixed order, then the feature surfaces; every tab names a section the panes draw', () => {
  const groups = kitTabs({ components: COMPONENTS, specimens: SPECIMENS });
  const order = KIT_GROUPS.map((g) => g.id);
  assert.deepEqual(groups.map((g) => g.id), order.filter((id) => groups.some((g) => g.id === id)), 'the fixed order');
  assert.equal(groups.at(-1).id, 'specimen');
  assert.equal(groups.flatMap((g) => g.tabs).length, COMPONENTS.length + SPECIMENS.length, 'one tab per component and per surface');
  const pane = parse(renderKit({ components: COMPONENTS, specimens: SPECIMENS }));
  for (const tab of groups.flatMap((g) => g.tabs)) assert.ok(pane.getElementById(tab.id)?.hasAttribute('data-kit-name'), `${tab.id} is a section`);
  assert.deepEqual(kitTabs({ components: [{ id: 'x', kind: 'odd', name: 'X' }] }), [{ id: 'odd', name: 'odd', tabs: [{ id: 'kit-x', name: 'X' }] }], 'an unknown kind goes last under its own name');
  assert.deepEqual(kitTabs(), []);
});

test('pageDocument: a row of group tabs, one row of item tabs per group, only the first shown and selected', () => {
  const d = new JSDOM(pageDocument({ components: COMPONENTS, specimens: SPECIMENS })).window.document;
  const groups = [...d.querySelectorAll('[data-kit-group-tab]')];
  assert.ok(groups.length >= 5);
  assert.deepEqual(groups.map((g) => g.getAttribute('aria-selected')), groups.map((_, i) => String(i === 0)));
  const rows = [...d.querySelectorAll('[data-kit-items]')];
  assert.equal(rows.length, groups.length);
  assert.deepEqual(rows.map((r) => r.hidden), rows.map((_, i) => i !== 0));
  assert.equal(d.querySelectorAll('[data-kit-tab][aria-selected="true"]').length, 1);
  assert.equal(new JSDOM(pageDocument()).window.document.querySelector('.kit-tabs'), null, 'no lists, no tab bar');
});

test('showOnly: one section shows in a pane, the divider hides', () => {
  const d = parse('<section id="kit-a" data-kit-name="a"></section><h2 class="kit-divider">F</h2><section id="kit-b" data-kit-name="b"></section>');
  assert.equal(showOnly(d, 'kit-b'), 1);
  assert.deepEqual([...d.querySelectorAll('section')].map((s) => s.hidden), [true, false]);
  assert.equal(d.querySelector('.kit-divider').hidden, true);
});

test('startPage with tabs: one section in both frames, a group tab opens its first item, the hash opens a tab, the filter searches all', () => {
  const page = new JSDOM(pageDocument({ components: [{ id: 'a', kind: 'control', name: 'A' }, { id: 'b', kind: 'control', name: 'B' }, { id: 'c', kind: 'surface', name: 'C' }] }),
    { url: 'http://x/kit/#kit-b' });
  const d = page.window.document;
  const inner = [0, 1].map(() => parse('<section id="kit-a" data-kit-name="a alpha"></section><section id="kit-b" data-kit-name="b beta"></section><section id="kit-c" data-kit-name="c gamma"></section>'));
  const frames = inner.map((contentDocument) => ({ contentDocument, style: { height: '' }, addEventListener() {} }));
  startPage(d, frames, page.window);
  const shown = () => inner.map((i) => [...i.querySelectorAll('section')].filter((s) => !s.hidden).map((s) => s.id).join(','));
  assert.deepEqual(shown(), ['kit-b', 'kit-b'], 'the hash opens its tab');
  d.querySelector('[data-kit-group-tab="surface"]').click();
  assert.deepEqual(shown(), ['kit-c', 'kit-c']);
  assert.equal(page.window.location.hash, '#kit-c');
  assert.equal(d.querySelector('[data-kit-items="control"]').hidden, true);
  assert.equal(d.querySelector('[data-kit-items="surface"]').hidden, false);
  const input = d.querySelector('#kit-filter');
  input.value = 'alpha';
  input.dispatchEvent(new page.window.Event('input'));
  assert.deepEqual(shown(), ['kit-a', 'kit-a'], 'the filter searches every tab');
  assert.ok(d.querySelector('.kit-tabs').hasAttribute('data-filtering'));
  d.querySelector('[data-kit-tab="kit-b"]').click();
  assert.equal(input.value, '', 'a tab clears the filter');
  assert.deepEqual(shown(), ['kit-b', 'kit-b']);
  assert.ok(!d.querySelector('.kit-tabs').hasAttribute('data-filtering'));
});

test('kit.css: every selector holds a .kit-* class, and it undoes the app\'s html,body height and overflow', () => {
  const css = readFileSync(KIT_CSS, 'utf8');
  const rules = cssRules(css, { strict: true, file: 'kit.css' });
  assert.ok(rules.length > 10);
  for (const r of rules) for (const sel of r.sel.split(',').map((s) => s.trim())) assert.match(sel, /\.kit-[\w-]+/, `selector without a .kit- class: ${sel}`);
  const reset = rules.filter((r) => /^html\.kit-root|^body\.kit-/.test(r.sel)).map((r) => r.body).join(';');
  assert.match(reset, /height:\s*auto/);
  assert.match(reset, /overflow:\s*visible/);
  assert.match(css, /\.kit-section\[hidden\]/);
});
