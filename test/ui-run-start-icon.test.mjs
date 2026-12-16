// test/ui-run-start-icon.test.mjs — issue #1706: every control that starts a run, or opens New run to start one,
// shows the same filled play triangle, from the one helper in ui/public/icons.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { ICONS, RUN_ICON, RUN_ICON_PX, iconSvg, runIcon, runIconHtml, setRunButton } from '../ui/public/icons.mjs';
import { assertRunIcon, RUN_PATH } from './helpers/run-icon.mjs';

const newDoc = () => new JSDOM('<body></body>').window.document;

// ---- T1: the helper ----

test('icons: run-start renders filled inside the stroke set', () => {
  assert.equal(RUN_ICON, 'run-start');
  assert.equal(ICONS[RUN_ICON], `<path d="${RUN_PATH}" fill="currentColor" stroke="none"></path>`);
  assert.equal(Object.values(ICONS).filter((v) => v === ICONS[RUN_ICON]).length, 1, 'a unique glyph');
});

test('icons: runIcon is the filled 14px triangle', () => {
  const doc = newDoc();
  const span = runIcon(doc);
  assert.equal(RUN_ICON_PX, 14);
  assert.equal(span.tagName, 'SPAN');
  assert.equal(span.className, 'ic run-ic');
  assert.equal(span.getAttribute('aria-hidden'), 'true');
  assert.equal(span.getAttribute('data-run-icon'), '');
  assert.equal(span.style.width, '14px');
  assert.equal(span.style.height, '14px');
  const holder = doc.createElement('div');
  holder.innerHTML = iconSvg(RUN_ICON, 14);
  assert.equal(span.innerHTML, holder.innerHTML);
  assert.equal(runIconHtml(), span.outerHTML, 'the static copy is the painted one');
});

test('icons: setRunButton replaces the old children and touches nothing else on the button', () => {
  const doc = newDoc();
  const btn = doc.createElement('button');
  btn.className = 'btn';
  btn.title = 'why';
  btn.disabled = true;
  btn.dataset.act = 'use';
  btn.innerHTML = '↗ <svg><path d="M0 0"></path></svg><span>old</span>';
  assert.equal(setRunButton(btn, 'Use'), btn);
  assertRunIcon(btn, 'Use');
  assert.equal(btn.childNodes.length, 2);
  assert.equal(btn.lastChild.className, 'run-label');
  assert.deepEqual([btn.className, btn.title, btn.disabled, btn.dataset.act], ['btn', 'why', true, 'use']);
});

test('icons: setRunButton is idempotent and keeps the icon on relabel', () => {
  const doc = newDoc();
  const btn = setRunButton(doc.createElement('button'), 'Start run');
  const [glyph, label] = btn.childNodes;
  setRunButton(btn, 'Checking…');
  assert.equal(btn.firstChild, glyph, 'the same icon node');
  assert.equal(btn.lastChild, label, 'the same label node');
  assertRunIcon(btn, 'Checking…');
  btn.append(' stray');
  setRunButton(btn, 'Start run');
  assert.equal(btn.childNodes.length, 2);
  assertRunIcon(btn, 'Start run');
});

test('icons: setRunButton recovers a button whose icon or label was wiped', () => {
  const doc = newDoc();
  const btn = setRunButton(doc.createElement('button'), 'Start');
  btn.textContent = 'Start';
  assertRunIcon(setRunButton(btn, 'Start 6 tries'), 'Start 6 tries');
  btn.lastChild.remove();
  assertRunIcon(setRunButton(btn, 'Start'), 'Start');
});

test('icons: run and play keep their stroked paths', () => {
  for (const name of ['run', 'play']) assert.equal(ICONS[name], '<path d="M8 5.5v13l10.5-6.5z"></path>', name);
});

// ---- T2: the static shells ----

const SHELLS = [
  ['new-run/new.html', '#start-btn', 'Start run', { allowHidden: true }],
  ['projects/projects.html', '.pd-new', 'New run'],
  ['runs/runs.html', '.rd-after', 'Run after'],
  ['runs/runs.html', '.hd-after', 'Run after'],
  ['workspace-map/workspaces.html', '.ws-rescan', 'Re-scan'],
  ['workspace-map/workspace-create.html', '#wiz-start-scan', 'Scan interconnections'],
];
const read = (path) => readFileSync(new URL(`../ui/public/${path}`, import.meta.url), 'utf8');
/** The first match in the document or in any of its templates, however deep. */
function find(root, sel) {
  const hit = root.querySelector(sel);
  if (hit) return hit;
  for (const t of root.querySelectorAll('template')) {
    const inner = find(t.content, sel);
    if (inner) return inner;
  }
  return null;
}
const painted = (el) => {
  const copy = el.cloneNode(true);
  copy.removeAttribute('id');
  return copy.outerHTML;
};

for (const [file, sel, label, opts] of SHELLS) {
  test(`shell ${file} ${sel} shows the run icon, as runIconHtml() writes it`, () => {
    const btn = find(new JSDOM(read(file)).window.document, sel);
    assertRunIcon(btn, label, opts);
    assert.equal(painted(btn.firstElementChild), runIconHtml());
  });
}

test('shell new-run/new.html: the Start glyph keeps its id, so schedule mode can still hide it', () => {
  const doc = new JSDOM(read('new-run/new.html')).window.document;
  const play = find(doc, '#start-btn-play');
  assert.ok(play && play.matches('[data-run-icon]'));
  assert.equal(play.parentElement.id, 'start-btn');
  assert.equal(find(doc, '#start-btn-clock').hasAttribute('hidden'), true);
});

test('shell new-run/new.html: the "Start run now" menu row leads with it; Schedule… has none', () => {
  const doc = new JSDOM(read('new-run/new.html')).window.document;
  const now = find(doc, '#start-menu-now');
  assert.equal(painted(now.firstElementChild), runIconHtml());
  assert.equal(now.children[1].tagName, 'B');
  assert.equal(now.children[1].textContent, 'Start run now');
  assert.equal(find(doc, '#start-menu-schedule').querySelector('[data-run-icon]'), null);
});

// jsdom lays nothing out, so the two rules that would break "the same size and place" are read from the CSS.
test('css: the Start run now row puts its icon beside the label, not above it', () => {
  const css = read('scheduled-runs/scheduled-runs.css');
  assert.match(css, /\.btn-split-menu \.menu-item:has\(> \.run-ic\)\{display:grid;grid-template-columns:auto minmax\(0,1fr\);/);
  assert.match(css, /\.btn-split-menu \.menu-item > \.run-ic ~ \*\{grid-column:2;\}/);
});

test('css: the controls that are not a .btn space the icon from the label', () => {
  assert.match(read('design-system/buttons-component.css'),
    /:is\(\.chat-home-preset,\.ask-card-open-np,\.rd-prs-link\) > \.run-ic\{margin-inline-end:6px;vertical-align:middle;\}/);
});

// ---- T3: the inventory ----

const PUBLIC = new URL('../ui/public/', import.meta.url);
const sources = readdirSync(PUBLIC, { recursive: true }).map((p) => String(p).replaceAll('\\', '/'))
  .filter((p) => /\.(mjs|js|html)$/.test(p) && !p.startsWith('vendor/'));

test('inventory: the filled play glyph is written in icons.mjs only', () => {
  // app.js playIcon() draws the clarify Submit and "Accept & run": both continue a run, so #1706 leaves them as they are.
  const allowed = { 'icons.mjs': 1, 'app.js': 1 };
  assert.ok(sources.includes('app.js') && sources.includes('new-run/new.html'), 'the scan reaches the sources');
  for (const file of sources) {
    let text = read(file);
    // A static shell cannot call the helper: its exact copy of runIconHtml() is the one other way to write it.
    if (file.endsWith('.html')) text = text.replaceAll(' id="start-btn-play"', '').replaceAll(runIconHtml(), '');
    assert.equal(text.split(RUN_PATH).length - 1, allowed[file] || 0, file);
  }
});

test('inventory: every site that paints a run button still calls the helper', () => {
  const SITES = [
    ['app.js', "b.replaceChildren(runIcon(document), 'New')"],
    ['app.js', "setRunButton(start, 'Start one')"],
    ['app.js', "label: 'Rerun', icon: RUN_ICON"],
    ['app.js', "setRunButton(pipelineFix, 'Resolve in a pipeline')"],
    ['app.js', "setRunButton(b, 'Resolve')"],
    ['run-presets-view.mjs', "setRunButton(b, 'Use')"],
    ['chat/home-presets.mjs', 'setRunButton(b, p.name)'],
    ['run-setup-overlay.mjs', 'setRunButton(go, GO_TEXT)'],
    ['run-setup-overlay.mjs', 'setRunButton(go, CHECKING_TEXT)'],
    ['run-setup-overlay.mjs', 'if (!closed) setRunButton(go, GO_TEXT)'],
    ['ask-panel.mjs', "setRunButton(apply, 'Run now')"],
    // Run page restyle run 07 (D21): Fix conflicts is the row that needs you's; the page gives it the run icon.
    ['app.js', "(el.dataset.act === 'fix-conflicts' || el.dataset.act === 'base-pipeline') && !el.querySelector(':scope > .run-ic')) el.prepend(runIcon(document))"],
    ['run-head.mjs', "label: 'Fix conflicts', icon: RUN_ICON"],
    ['run-head.mjs', 'b.icon === RUN_ICON ? runIcon(doc)'],
    ['schedules-view.mjs', "setRunButton(runNow, 'Run now')"],
    ['schedules-view.mjs', "setRunButton(b, 'Run now')"],
    ['workspace-map-view.mjs', "setRunButton(btn(doc, 'wm-rescan'), 'Re-scan')"],
    ['memory-view.mjs', "setRunButton(btn, 'Defragment')"],
    ['automations-view.mjs', "setRunButton(btn(doc, '', 'btn btn-sm', () => cb.onStartNow(e)), 'Start now')"],
    ['requirements-view.mjs', "runIcon(document), 'Start in Worca'"],
    ['requirements-view.mjs', 'runIcon(document), `Start again with v${nextVersion(f)}`'],
    ['workflows/test-dialogs.mjs', "setRunButton(dlg.okButton, 'Start')"],
    ['workflows/test-dialogs.mjs', 'setRunButton(dlg.okButton, noA || same || !e'],
    ['workflows/example-editor.mjs', "setRunButton(btn(doc, '', saving(() => tryBtn, actions.tryOnce), 'btn'), 'Try your draft once now')"],
    ['workflows/criteria-pages.mjs', "setRunButton(busyBtn(doc, '', () => actions.tryOnce(), 'btn btn-sm btn-primary'), 'Try your draft once now')"],
  ];
  for (const [file, needle] of SITES) assert.ok(read(file).includes(needle), `${file}: ${needle}`);
});
