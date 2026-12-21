// test/kit-inspect.test.mjs — the jig's inspector (tools/kit/inspect.mjs, jig.mjs) in jsdom: what it says about an
// element (component lookup, "not in the library", the outside rules that match), and its events: swallowed and
// default-prevented only while armed, disarmed by Shift up, another key, blur, visibilitychange, a pointer event
// without Shift, or the pointer over the focused text field. Plan Step 5b.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { COMPONENTS } from '../tools/kit/registry.mjs';
import { describe } from '../tools/kit/describe.mjs';
import { createInspector, lookup, componentHost, measures, matchingRules, isTextField, overFocusedField, STOPPED, PREVENTED } from '../tools/kit/inspect.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const KIT = fileURLToPath(new URL('../tools/kit/', import.meta.url));
const RULES = [
  { file: 'ui/public/runs/a.css', line: 12, selector: '.row .btn', media: '', props: { height: '36px' } },
  { file: 'ui/public/runs/b.css', line: 3, selector: '.btn-primary', media: '@media (max-width:600px)', props: { background: 'red' } },
  { file: 'ui/public/runs/c.css', line: 9, selector: '.row .btn', media: '@container (min-width: 400px)', props: { padding: '2px' } },
  { file: 'ui/public/runs/d.css', line: 1, selector: '.btn:::bad', media: '', props: { color: 'blue' } },
  { file: 'ui/public/runs/e.css', line: 1, selector: '.btn::before', media: '', props: { color: 'blue' } },
  { file: 'ui/public/runs/f.css', line: 5, selector: '.nope', media: '', props: { color: 'blue' } },
];
const tick = () => new Promise((r) => setImmediate(r));

function page({ rules = RULES, loadRules } = {}) {
  const dom = new JSDOM(`<body><div class="row"><button class="btn btn-primary btn-sm" id="b"><span id="lbl" class="lbl">Save</span></button><a href="#x" id="a">link</a>
    <input id="in" type="text"><input id="cb" type="checkbox"><span id="plain" class="mine">x</span></div></body>`, { pretendToBeVisual: true });
  const win = dom.window;
  win.matchMedia = (q) => ({ matches: q.includes('max-width:600px') ? false : true });
  const insp = createInspector({ win, describe, components: COMPONENTS, loadRules: loadRules ?? (async () => rules) });
  const $ = (id) => win.document.getElementById(id);
  const fire = (target, type, init = {}) => {
    const e = new win.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init });
    target.dispatchEvent(e);
    return e;
  };
  const key = (type, k, init = {}) => win.document.body.dispatchEvent(new win.KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init }));
  // What the app sees: a document-capture listener, as the real app has.
  const seen = [];
  for (const t of STOPPED) win.document.addEventListener(t, (e) => seen.push(e.type), true);
  const arm = (target = $('b')) => fire(target, 'pointermove', { shiftKey: true });
  const tip = () => insp.host.shadowRoot.querySelector('.tip');
  return { win, insp, $, fire, key, seen, arm, tip };
}

test('lookup names the component, its options and its owner file, or null outside the library', () => {
  const { $ } = page();
  const info = lookup($('b'), describe, COMPONENTS);
  assert.equal(info.component, 'button');
  assert.equal(info.variant, 'primary');
  assert.equal(info.size, 'small');
  assert.match(info.owner, /^ui\/public\/design-system\/.+\.css$/);
  assert.equal(lookup($('plain'), describe, COMPONENTS), null);
});

test('componentHost: the pointer on a label names the button around it; outside the library it is null', () => {
  const { $ } = page();
  const host = componentHost($('lbl'), describe, COMPONENTS);
  assert.equal(host.el, $('b'));
  assert.equal(host.info.component, 'button');
  assert.equal(componentHost($('b'), describe, COMPONENTS).el, $('b'));
  assert.equal(componentHost($('plain'), describe, COMPONENTS), null);
});

test('the panel on a label: outlines the button, names it, says where the pointer is, and what it measures', async () => {
  const { arm, tip, $, insp } = page();
  arm($('lbl'));
  await tick(); await tick();
  const s = tip().textContent;
  assert.match(s, /button/);
  assert.match(s, /variant: primary/);
  assert.match(s, /pointer on: span\.lbl/);
  assert.match(s, /text \S+/);
  assert.match(s, /\.row \.btn/, 'the outside rules of the button, though the pointer is on the label');
  assert.equal(measures({ getBoundingClientRect: () => ({ height: 31.6 }) }, { getComputedStyle: () => ({ fontSize: '13px', fontWeight: '600', fontFamily: '"Poppins", sans-serif', borderTopLeftRadius: '8px' }) }), 'text 13px · 600 · Poppins   box 32px · corner 8px');
  insp.destroy();
});

test('outside the library the panel leads with an orange warning sign', async () => {
  const { arm, tip, $, insp } = page();
  arm($('plain'));
  await tick();
  const line = tip().querySelector('.off-lib');
  assert.equal(line.textContent, '\u26A0 not in the library');
  assert.equal(line.querySelector('.warn').getAttribute('aria-hidden'), 'true');
  assert.match(insp.host.shadowRoot.querySelector('style').textContent, /\.warn \{ color: #f5a524/);
  arm($('b')); await tick();
  assert.equal(tip().querySelector('.off-lib'), null);
  insp.destroy();
});

test('matchingRules: selector must match, @media is evaluated, @container comes back as text, bad selectors are skipped', () => {
  const { $, win } = page();
  const hits = matchingRules($('b'), RULES, win);
  assert.deepEqual(hits.map((h) => h.rule.file), ['ui/public/runs/a.css', 'ui/public/runs/c.css']);   // b.css: media false; d/e: unparsable / pseudo-element; f: no match
  assert.deepEqual(hits[0].conditions, []);
  assert.deepEqual(hits[1].conditions, ['@container (min-width: 400px)']);
  assert.deepEqual(matchingRules($('plain'), RULES, win), []);
  const wide = { matchMedia: () => ({ matches: true }) };
  assert.ok(matchingRules($('b'), RULES, wide).some((h) => h.rule.file === 'ui/public/runs/b.css'));
});

test('isTextField / overFocusedField: text-like inputs and contenteditable count, a checkbox does not', () => {
  const { $, win } = page();
  assert.equal(isTextField($('in')), true);
  assert.equal(isTextField($('cb')), false);
  assert.equal(isTextField($('b')), false);
  const ce = win.document.createElement('div'); ce.setAttribute('contenteditable', ''); ce.innerHTML = '<b id="in-ce">x</b>';
  win.document.body.append(ce);
  assert.equal(isTextField(win.document.getElementById('in-ce')), true);
  assert.equal(overFocusedField($('in'), win.document), false);   // nothing focused
  $('in').focus();
  assert.equal(overFocusedField($('in'), win.document), true);
  assert.equal(overFocusedField($('b'), win.document), false);
});

test('events pass untouched until armed; while armed they are stopped, and the four are default-prevented', () => {
  const { fire, seen, arm, $ } = page();
  const before = fire($('b'), 'click', { shiftKey: true });                // not armed yet: a click with Shift is not a move
  assert.equal(before.defaultPrevented, false);
  assert.deepEqual(seen, ['click']);
  seen.length = 0;
  arm();
  assert.deepEqual(seen, []);                                              // the arming move itself is swallowed
  for (const type of STOPPED) {
    const e = fire($('a'), type, { shiftKey: true });
    assert.equal(e.defaultPrevented, PREVENTED.includes(type), type);
  }
  assert.deepEqual(seen, []);
});

test('dblclick is stopped and default-prevented while armed; a pointer move with a button down does not arm, so a drag ends normally', () => {
  const { insp, fire, seen, arm, $ } = page();
  assert.ok(STOPPED.includes('dblclick') && PREVENTED.includes('dblclick'));
  arm();
  seen.length = 0;
  assert.equal(fire($('a'), 'dblclick', { shiftKey: true }).defaultPrevented, true);
  assert.deepEqual(seen, []);
  insp.disarm();
  fire($('b'), 'pointermove', { shiftKey: true, buttons: 1 });             // a drag in progress: Shift does not arm it
  assert.equal(insp.isArmed(), false);
  seen.length = 0;
  fire($('b'), 'pointerup', { shiftKey: true });
  assert.deepEqual(seen, ['pointerup']);
});

test('Shift up, another key, blur, visibilitychange and a pointer event without Shift each disarm; the next click is not swallowed', () => {
  const { insp, fire, key, seen, arm, win, $ } = page();
  const disarmers = {
    'shift up': () => key('keyup', 'Shift'),
    'another key': () => key('keydown', 'a'),
    blur: () => win.dispatchEvent(new win.Event('blur')),
    visibilitychange: () => win.document.dispatchEvent(new win.Event('visibilitychange')),
    'no shift': () => fire($('a'), 'pointermove', { shiftKey: false }),
  };
  for (const [name, off] of Object.entries(disarmers)) {
    arm();
    assert.equal(insp.isArmed(), true, name);
    off();
    assert.equal(insp.isArmed(), false, name);
    seen.length = 0;
    const e = fire($('a'), 'click');
    assert.deepEqual(seen, ['click'], name);
    assert.equal(e.defaultPrevented, false, name);
  }
  arm();
  key('keydown', 'Shift', { shiftKey: true });                              // Shift itself keeps it armed
  assert.equal(insp.isArmed(), true);
  win.document.body.dispatchEvent(new win.FocusEvent('blur'));              // an element's blur is not the window's
  assert.equal(insp.isArmed(), true);
});

test('it does not arm over the text field that has the focus, and disarms when the pointer moves onto it', () => {
  const { insp, fire, seen, arm, $ } = page();
  arm($('in'));                                                             // not focused: arms
  assert.equal(insp.isArmed(), true);
  insp.disarm();
  $('in').focus();
  seen.length = 0;
  const e = fire($('in'), 'pointermove', { shiftKey: true });
  assert.equal(insp.isArmed(), false);
  assert.deepEqual(seen, ['pointermove']);
  assert.equal(e.defaultPrevented, false);
  arm($('b'));                                                              // the focus is in a field, the pointer is elsewhere: arms
  assert.equal(insp.isArmed(), true);
  fire($('in'), 'pointermove', { shiftKey: true });
  assert.equal(insp.isArmed(), false);
});

test('the host is one fixed, click-through element on <html> with a shadow root', () => {
  const { insp, win } = page();
  assert.equal(insp.host.parentNode, win.document.documentElement);
  assert.equal(win.document.querySelectorAll('[data-kit-jig]').length, 1);
  assert.ok(insp.host.shadowRoot);
  const css = insp.host.shadowRoot.querySelector('style').textContent;
  assert.match(css, /:host\s*\{[^}]*position:\s*fixed[^}]*pointer-events:\s*none/);
  insp.destroy();
  assert.equal(win.document.querySelectorAll('[data-kit-jig]').length, 0);
});

test('the tip names the component and the matching outside rules as "set by", with file and line', async () => {
  const { arm, tip, $ } = page();
  arm();
  assert.match(tip().textContent, /loading feature rules/);
  await tick();
  arm();
  const t = tip().textContent;
  assert.match(t, /button/);
  assert.match(t, /variant: primary/);
  assert.match(t, /size: small/);
  assert.match(t, /owner: ui\/public\/design-system\//);
  assert.match(t, /look set by 2 feature rules/);
  assert.match(t, /\.row \.btn\s+ui\/public\/runs\/a\.css:12/);
  assert.match(t, /height: 36px/);
  assert.match(t, /@container \(min-width: 400px\)\s+ui\/public\/runs\/c\.css:9/);
  assert.doesNotMatch(t, /b\.css/);
  assert.doesNotMatch(t, /wins/);
  arm($('plain'));
  assert.match(tip().textContent, /not in the library/);
  assert.match(tip().textContent, /no feature rule sets a look on it/);
});

test('a failed rule load is shown and retried on the next arming; the tip is plain text, not markup', async () => {
  let calls = 0;
  const { arm, tip, insp, win } = page({ loadRules: async () => { calls += 1; if (calls === 1) throw new Error('HTTP 500'); return [{ file: 'f.css', line: 1, selector: '.mine', media: '', props: { color: '<b>x</b>' } }]; } });
  win.document.getElementById('plain').className = 'mine';
  arm();
  await tick();
  arm(win.document.getElementById('plain'));
  assert.match(tip().textContent, /feature rules unavailable: HTTP 500/);
  insp.disarm();
  arm(win.document.getElementById('plain'));
  await tick();
  arm(win.document.getElementById('plain'));
  assert.equal(calls, 2);
  assert.match(tip().textContent, /color: <b>x<\/b>/);
  assert.equal(tip().querySelector('b'), null);
});

test('jig.mjs registers synchronously: no top-level await, the other kit files by absolute URL, and importing it installs the inspector', async () => {
  const src = readFileSync(join(KIT, 'jig.mjs'), 'utf8');
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /^\s*(?:const\s+\w+\s*=\s*)?await\b/m);
  const imports = [...src.matchAll(/^import .* from '([^']+)';/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['/kit/describe.mjs', '/kit/registry.mjs', '/kit/inspect.mjs', '/kit/dock.mjs']);
  const dir = tmpDir('worca-cc-jig-');
  const copy = join(dir, 'jig.mjs');
  writeFileSync(copy, src.replaceAll("'/kit/", `'${pathToFileURL(KIT).href}`));
  const dom = new JSDOM('<body><button class="btn">x</button></body>');
  const prev = { window: globalThis.window, fetch: globalThis.fetch };
  globalThis.window = dom.window;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ rules: [] }) });
  try {
    await import(pathToFileURL(copy).href);
    assert.equal(dom.window.document.querySelectorAll('[data-kit-jig]').length, 1);
    assert.equal(dom.window.document.querySelectorAll('[data-kit-dock]').length, 1);
    const seen = [];
    dom.window.document.addEventListener('click', () => seen.push('click'), true);
    dom.window.document.querySelector('button').dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, shiftKey: true }));
    dom.window.document.querySelector('button').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
    assert.deepEqual(seen, []);
  } finally {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  }
});
