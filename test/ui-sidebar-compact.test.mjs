// test/ui-sidebar-compact.test.mjs — the compact sidebar (plan P1, docs/superpowers/plans/2026-10-08-compact-sidebar.md):
// three bands, the 224px column and the 60px rail, the row rhythm, the counts and the Nodes flyout, read
// straight from index.html and style.css. jsdom has no layout, so sizes are pinned in the stylesheet; the
// behaviour lives in ui-sidebar-collapse, ui-nodes-flyout, ui-mobile-nav and side-flyout tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const appJs = () => readFileSync(new URL('../ui/public/app.js', import.meta.url), 'utf8');
const html = readIndexHtml();
const css = readStyleCss();
const doc = new JSDOM(html).window.document;

/** The body of the FIRST rule written exactly as `selector {…}` (house rule: no comment inside a rule body). */
function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp('(?:^|[\\s,}])' + escaped + '\\s*\\{([^}]*)\\}'));
  return m ? m[1].replace(/\s+/g, ' ') : null;
}

test('the bands: the logo row, the quick strip and the foot stay put; the project block, the menu and the chats scroll between them', () => {
  const aside = doc.querySelector('aside.sidebar#side-rail');
  assert.deepEqual([...aside.children].slice(0, 4).map((el) => el.id || el.className), ['brand', 'side-quick', 'side-scroll', 'side-foot']);
  assert.equal(doc.querySelector('nav.nav').parentElement.id, 'side-scroll', 'the nav is in the scroll band');
  assert.deepEqual([...doc.querySelector('#side-scroll').children].map((el) => el.id || el.tagName.toLowerCase()), ['nav', 'side-chats'],
    '#side-scroll holds the nav, then the chats');
  const chats = doc.getElementById('side-chats');
  assert.ok(chats.matches('section.side-chats[data-side-chats][aria-label="Chats"][data-min-level="simple"]'));
  assert.equal(chats.children.length, 0, 'empty: the panel mounts the list');
  assert.ok(doc.querySelector('#side-scroll').classList.contains('side-scroll'));
  assert.ok(doc.querySelector('#side-foot').classList.contains('side-foot'));
  for (const id of ['side-actions', 'side-acct']) {
    assert.equal(doc.getElementById(id).parentElement.id, 'side-foot', `#${id} sits in the fixed foot`);
  }
});

test('the quick strip: a hidden toolbar of Chat, Runs, Schedules and Workflows with the menu\'s icons, levels and mirrored badges', () => {
  const strip = doc.getElementById('side-quick');
  assert.ok(strip.matches('div.side-quick[role="toolbar"][aria-label="Quick access"]'));
  assert.equal(strip.hidden, true, 'shown by app.js once the menu scrolled out');
  const btns = [...strip.querySelectorAll(':scope > button.side-quick-btn')];
  assert.deepEqual(btns.map((b) => [b.dataset.nav, b.dataset.minLevel, b.querySelector('.sr-only').textContent]),
    [['chat', 'simple', 'Chat'], ['runs', 'simple', 'Runs'], ['schedules', 'advanced', 'Schedules'], ['workflows', 'simple', 'Workflows']]);
  for (const b of btns) {
    const row = doc.querySelector(`.nav button[data-nav="${b.dataset.nav}"]`);
    assert.equal(b.querySelector('svg').innerHTML, row.querySelector('svg').innerHTML, `${b.dataset.nav}: the row's icon`);
    assert.equal(b.dataset.minLevel, row.dataset.minLevel);
  }
  assert.deepEqual([...strip.querySelectorAll('[data-mirror]')].map((n) => [n.dataset.mirror, n.getAttribute('aria-hidden'), n.hidden]),
    [['nav-chat-unread', 'true', true], ['nav-needs-count', 'true', true], ['nav-running-count', 'true', true],
      ['nav-schedules-count', 'true', true], ['nav-schedules-unread', 'true', true]]);
  for (const n of strip.querySelectorAll('[data-mirror]')) assert.ok(doc.getElementById(n.dataset.mirror), `#${n.dataset.mirror} exists`);
  assert.equal(strip.querySelectorAll('[id]').length, 0, 'no copied ids');
  assert.match(ruleBody('.side-quick'), /flex:none;display:flex;align-items:center;gap:4px;height:36px;/);
  assert.match(ruleBody('.side-quick'), /border-bottom:1px solid var\(--line\);/);
  assert.match(ruleBody('.side-quick-btn'), /width:40px;/, 'a 40px-wide strip button');
  assert.ok(btns.every((b) => b.classList.contains('btn') && b.classList.contains('btn-sm')), 'the library Button sets the 28px height');
});

test('the main menu is exactly chat, runs, schedules, workflows after the project block (projects, workspaces, a hairline); no group labels', () => {
  const nav = doc.querySelector('nav.nav');
  assert.deepEqual([...nav.children].map((n) => (n.tagName === 'BUTTON' ? n.dataset.nav : n.className)),
    ['projects', 'workspaces', 'nav-sep', 'chat', 'runs', 'schedules', 'workflows']);
  assert.equal(nav.querySelector('.nav-sep').getAttribute('aria-hidden'), 'true');
  assert.deepEqual([...nav.querySelectorAll(':scope > button')].map((b) => b.dataset.minLevel),
    ['simple', 'advanced', 'simple', 'simple', 'advanced', 'simple'], 'today\'s levels');
  assert.equal(doc.querySelector('.nav-sect'), null, 'no .nav-sect labels');
  assert.doesNotMatch(css, /\.nav-sect\b/, 'nor their rules');
});

const MOVED = [['stats', 'advanced', 'Statistics', 'Insights'], ['team-metrics', 'expert', 'Team metrics', 'Insights'],
  ['requirements', 'simple', 'Requirements', 'Build'], ['marketplace', 'advanced', 'Marketplace', 'Add-ons'],
  ['connectors', 'advanced', 'Connectors', 'Add-ons'], ['models', 'expert', 'Models', 'Add-ons'], ['team-policy', 'expert', 'Team policy', 'Manage']];

test('the 7 moved views have no .nav row and exactly one #acct-menu .mi-page row with today\'s data-min-level', () => {
  for (const [view, level, label] of MOVED) {
    assert.equal(doc.querySelectorAll(`.nav [data-nav="${view}"], .side-quick [data-nav="${view}"]`).length, 0, `${view}: no sidebar row`);
    const rows = doc.querySelectorAll(`#acct-menu .mi-page[data-nav="${view}"]`);
    assert.equal(rows.length, 1, view);
    assert.equal(rows[0].dataset.minLevel, level, `${view} keeps its level`);
    assert.equal(rows[0].querySelector('.mi-lbl').textContent, label);
    assert.ok(rows[0].querySelector('svg.mi-ic[aria-hidden="true"]'), `${view}: its icon`);
  }
  const req = doc.querySelector('#acct-menu .mi-page[data-nav="requirements"]');
  assert.equal(req.dataset.flag, 'requirements');
  assert.ok(req.hasAttribute('data-flag-chip'));
});

test('every moved row is role=menuitem inside role=group under a label; each group carries its lowest row\'s level', () => {
  const sect = doc.getElementById('acct-pages');
  assert.ok(sect.matches('div.msect.pages-sect'));
  const groups = [...sect.querySelectorAll(':scope > .msub')];
  assert.deepEqual(groups.map((g) => [doc.getElementById(g.getAttribute('aria-labelledby')).textContent, g.dataset.minLevel, g.dataset.flag || '']),
    [['Insights', 'advanced', ''], ['Build', 'simple', 'requirements'], ['Add-ons', 'advanced', ''], ['Manage', 'expert', '']]);
  for (const g of groups) {
    assert.equal(g.getAttribute('role'), 'group');
    assert.ok(g.firstElementChild.matches('div.mi-k'), 'the label leads the group');
    for (const b of g.querySelectorAll('button')) {
      assert.equal(b.getAttribute('role'), 'menuitem');
      assert.ok(b.matches('.mi.menu-item.mi-page'));
      assert.equal(MOVED.find(([v]) => v === b.dataset.nav)[3], doc.getElementById(g.getAttribute('aria-labelledby')).textContent);
    }
  }
  assert.equal(ruleBody('.acct-menu .pages-sect .mi-k'), 'padding:8px 9px 4px;color:var(--ink-2);font-size:var(--fs-meta);font-weight:600;line-height:1.2;');
});

test('the chats: a sticky 36px head, a sticky bulk bar, a faded bottom edge, a visible thin thumb', () => {
  assert.match(ruleBody('.side-chats .side-chats-head'), /^position:sticky;top:0;z-index:1;/);
  assert.match(ruleBody('.side-chats .side-chats-head'), /height:36px;/);
  assert.match(ruleBody('.side-chats .side-chats-head'), /background:var\(--side-bg\);/, 'opaque: rows scroll under it');
  assert.match(ruleBody('.side-chats-qrow'), /position:sticky;top:36px;/);
  assert.match(ruleBody('.side-chats .runs-bulk'), /position:sticky;bottom:0;/);
  assert.match(ruleBody('.sidebar.under-bottom .side-scroll'), /mask-image:linear-gradient\(to bottom, currentColor calc\(100% - 28px\), transparent\);/);
  assert.match(ruleBody('.side-scroll'), /scrollbar-width:thin;scrollbar-color:var\(--line-2\) transparent;/);
  assert.match(ruleBody('.runs-sec-head[aria-expanded="false"] .runs-sec-chev'), /transform:rotate\(-90deg\);/);
  assert.match(ruleBody('.chat-unread-dot'), /width:6px;height:6px;/);
});

test('the column is the person\'s width (224px by default) and never scrolls itself; #side-scroll is the one scroller; the rail is 60px', () => {
  const side = ruleBody('.sidebar');
  assert.match(side, /width:var\(--side-w,224px\);flex:0 0 var\(--side-w,224px\);/);
  assert.match(side, /position:relative;/, 'the resize handle is placed inside it');
  assert.match(side, /display:flex;flex-direction:column;/);
  assert.match(side, /overflow:hidden;/);
  assert.doesNotMatch(side, /overflow-y|padding/, 'the bands own the padding and the scrolling');
  assert.match(ruleBody('.brand'), /flex:none;/);
  assert.match(ruleBody('.brand'), /height:var\(--topnav-h\);padding:0 10px 0 20px;/, 'as tall as .topnav (--topnav-h, 48px, border-box) so the hairlines line up');
  assert.match(ruleBody('.brand .logo'), /height:32px;/);
  assert.match(ruleBody('.side-scroll'), /flex:1 1 auto;min-height:0;/);
  assert.match(ruleBody('.side-scroll'), /overflow-y:auto;/);
  assert.match(ruleBody('.side-scroll'), /padding:0 10px 10px;/, 'no top padding: the chats\' sticky head sits flush');
  assert.match(ruleBody('.nav'), /flex:none;padding-top:11px;/, 'the nav carries the band\'s top padding and no longer fills it');
  assert.match(ruleBody('.side-foot'), /flex:none;/);
  assert.match(ruleBody('.side-foot'), /padding:8px 10px 10px;/);
  assert.match(ruleBody('.sidebar.collapsed'), /width:60px;flex:0 0 60px;/);
  assert.match(ruleBody('.sidebar.collapsed .brand'), /gap:3px;padding:0;/, 'the rail keeps the 48px band');
  assert.doesNotMatch(ruleBody('.sidebar.collapsed .brand'), /height:/, 'it inherits the column\'s 48px');
  assert.match(ruleBody('.topnav'), /height:var\(--topnav-h\);/);
  assert.match(css, /:root\{[^}]*--topnav-h:48px;/);
  assert.match(ruleBody('.brand .logo-mark'), /width:26px;height:26px;/);
});

test('the resize handle: a 5px edge inside the column; no transition while dragging; no text selection under the drag', () => {
  assert.equal(ruleBody('.sidebar.is-resizing'), 'transition:none;');
  const h = ruleBody('.side-resize');
  for (const d of ['position:absolute;', 'right:0;', 'width:5px;', 'cursor:col-resize;', 'touch-action:none;']) assert.ok(h.includes(d), d);
  assert.match(ruleBody('body.side-resizing'), /cursor:col-resize;user-select:none;/);
});

test('the phone drawer follows the new widths; no 298 / 76px literal is left', () => {
  assert.match(css, /\.sidebar\{position:fixed;top:0;bottom:0;left:0;z-index:42;width:min\(224px,86vw\);/);
  const phone = css.match(/\.sidebar\{position:fixed;top:0;bottom:0;left:0;z-index:42;[^}]*\}/)[0];
  assert.doesNotMatch(phone, /--side-w/, 'the drawer never reads the chosen width');
  // The Ask threads popover's right:76px sits on the right edge: it is not the rail.
  const rest = css.replace('.ask-pop-threads{top:46px;right:76px;', '');
  assert.doesNotMatch(rest, /\b298\b|\b76px\b/);
});

test('hairlines: transparent at rest, --line while the pages run under an edge', () => {
  assert.match(ruleBody('.brand'), /border-bottom:1px solid transparent;/);
  assert.equal(ruleBody('.sidebar.under-top .brand'), 'border-bottom-color:var(--line);');
  assert.match(ruleBody('.side-foot'), /border-top:1px solid transparent;/);
  assert.equal(ruleBody('.sidebar.under-bottom .side-foot'), 'border-top-color:var(--line);');
});

test('row rhythm: 32px rows a 4px gap apart, 13px medium labels, 16px icons at stroke 2, 4px corners', () => {
  assert.match(ruleBody('.nav'), /gap:4px;/);
  const row = ruleBody('.nav button');
  for (const d of ['height:32px;', 'padding:0 8px 0 9px;', 'border-radius:var(--r-sm);', 'gap:10px;', 'font-size:var(--fs-body);', 'font-weight:500;', 'color:var(--side-ink);']) {
    assert.ok(row.includes(d), `.nav button has ${d}`);
  }
  assert.match(ruleBody('.nav button svg'), /width:16px;height:16px;margin:0 2px;flex:0 0 auto;stroke-width:2;/);
  assert.match(ruleBody('.nav button > span:not(.nav-count)'), /min-width:0;overflow:hidden;text-overflow:ellipsis;/);
  assert.equal(ruleBody('.nav-sep'), 'flex:none;height:1px;margin:4px 9px;background:var(--line);', 'the project block\'s hairline');
});

test('the open page is a soft grey fill and hover the lighter field grey; nothing paints a row black', () => {
  assert.equal(ruleBody('.nav button.active'), 'background:var(--side-sel-bg);color:var(--side-sel-ink);');
  assert.equal(ruleBody('.nav button:hover'), 'background:var(--field);color:var(--ink);');
  assert.equal(ruleBody('.nav button.active svg'), null, 'no --on-ink stroke: there is no dark fill to sit on');
  assert.equal(ruleBody('.nav button.active .nav-count'), null, 'no white-on-wash count: the fill is light now');
});

test('the quick strip\'s open page wears the menu\'s selection look, never the sidebar or field fill', () => {
  const lib = readFileSync(new URL('../ui/public/design-system/buttons-component.css', import.meta.url), 'utf8');
  const m = lib.match(/\.btn-quiet\[aria-current="page"\]\s*\{([^}]*)\}/);
  assert.ok(m, 'the library has the aria-current quiet rule');
  assert.equal(m[1].replace(/\s+/g, ''), 'background-color:var(--side-sel-bg);color:var(--side-sel-ink);');
  assert.doesNotMatch(m[1], /--side-bg|--field/);
});

test('Projects leads the nav, then Workspaces; Chat leads the main menu, then Runs; there is no Design row', () => {
  assert.equal(doc.querySelector('.nav').firstElementChild.dataset.nav, 'projects');
  assert.equal(doc.querySelector('.nav .nav-sep').nextElementSibling.dataset.nav, 'chat');
  assert.equal(doc.querySelector('.nav .nav-sep').nextElementSibling.nextElementSibling.dataset.nav, 'runs');
  assert.equal(doc.querySelector('.nav [data-nav="design"]'), null);
});

test('New run has no sidebar row (the top bar\'s button opens it): no "+" tile, no nav-new, no nav-cta anywhere', () => {
  assert.equal(doc.querySelector('.nav [data-nav="new"], .nav-new, .nav-tile'), null);
  const themeTool = readFileSync(new URL('../tools/verify-theme-cdp.mjs', import.meta.url), 'utf8');
  for (const [name, src] of [['index.html', html], ['style.css', css], ['app.js', appJs()], ['tools/verify-theme-cdp.mjs', themeTool]]) {
    assert.doesNotMatch(src, /\bnav-(?:cta|new|tile)\b/, `${name} still names the old row`);
  }
  assert.ok(themeTool.includes("'.topnav-new'"), 'verify:theme hovers New run in the top bar');
});

test('the Getting started pill keeps the 32px rhythm: a full blue outline and a count pill of its own', () => {
  const pill = ruleBody('.nav button.gs-pill');
  assert.match(pill, /border:1\.5px solid var\(--blue\);padding:0 6\.5px 0 7\.5px;/);
  assert.doesNotMatch(pill, /height|border-left/);
  assert.match(ruleBody('.nav button.gs-pill .gs-pill-count'), /height:18px;padding:0 6px;border-radius:var\(--r-xs\);/);
});

test('counts: a plain grey mono number, the amber needs-you count is the one pill, a zero ships hidden, no green', () => {
  const count = ruleBody('.nav-count');
  assert.match(count, /font-family:var\(--mono\);font-size:11px;font-weight:500;/);
  assert.match(count, /color:var\(--ink-2\);/, 'a count carries information: --ink-2 (--ink-3 is for labels)');
  assert.doesNotMatch(count, /background|border-radius/, 'a number, not a badge');
  assert.equal(ruleBody('.nav-count.n-grey'), 'background:none;color:var(--ink-2);', 'the .n-grey disc utility must not paint a disc here, nor its --ink-3');
  // Review A10: icon and number side by side, no tinted box; the number keeps the strong amber ink.
  assert.match(ruleBody('.nav-count.n-amber'), /display:inline-flex;align-items:center;gap:4px;min-width:0;height:auto;padding:0;background:none;color:var\(--amber-ink-strong\);/);
  assert.equal(ruleBody('.nav-count[hidden]'), 'display:none;');
  assert.match(ruleBody('.sidebar.collapsed .nav-count'), /position:absolute;top:3px;right:2px;margin:0;font-size:var\(--fs-caption\);/);
  // The needs-you count is the number alone now (no "?" icon), so it sits inside the square's top-right corner like
  // the other counts: no outer-gutter offset, no superscript nudge that only made sense beside the icon.
  assert.match(ruleBody('.sidebar.collapsed #nav-needs-count'), /min-width:0;height:auto;padding:0;background:none;/);
  assert.doesNotMatch(ruleBody('.sidebar.collapsed #nav-needs-count'), /right:-|top:1px/);
  assert.equal(ruleBody('.sidebar.collapsed #nav-needs-count .nav-count-n'), 'font-size:var(--fs-caption);line-height:1;');
  assert.equal(ruleBody('.sidebar.collapsed .nav-count.n-grey:has(~ .nav-count.n-amber:not([hidden]))'), 'display:none;',
    'on the rail the Schedules grey number steps aside for its unread pill (one corner, one badge)');
  for (const id of ['nav-needs-count', 'nav-running-count', 'nav-schedules-count', 'nav-schedules-unread']) {
    const el = doc.getElementById(id);
    assert.equal(el.hidden, true, `#${id} ships hidden (a zero)`);
    assert.equal(el.textContent, '0');
  }
  for (const [name, src] of [['index.html', html], ['style.css', css], ['app.js', appJs()]]) {
    assert.doesNotMatch(src, /\bn-run\b/, `${name} still names the green n-run`);
  }
});

test('the 60px rail: 40x32 squares (review A5: on the size scale) 3px apart, the separator a 1px hairline, no chats or quick strip, child-combinator row rules only', () => {
  assert.equal(ruleBody('.sidebar.collapsed .nav'), 'align-items:center;gap:3px;');
  assert.match(css, /\.sidebar\.collapsed \.nav > button,\.sidebar\.collapsed \.gs-pill-host > button\{flex:0 0 auto;width:40px;height:32px;padding:0;gap:0;justify-content:center;\}/);
  assert.equal(ruleBody('.sidebar.collapsed .nav-sep'), 'align-self:stretch;height:1px;margin:10px 6px;padding:0;background:var(--line);');
  assert.equal(ruleBody('.sidebar.collapsed .side-quick,.sidebar.collapsed .side-chats'), 'display:none;');
  assert.equal(ruleBody('.sidebar.collapsed .nav .gs-pill .gs-pill-count'), 'display:none;');
  // A descendant `.nav button` rule on the rail would square off the Nodes flyout's rows too.
  assert.doesNotMatch(css, /\.sidebar\.collapsed \.nav button/);
});

test('the MOCK pill sits in the logo row after the wordmark; on the rail it stacks under the mark (the collapse toggle lives in the top bar)', () => {
  const order = [...doc.querySelector('.brand').children].map((el) => el.id || el.className);
  assert.ok(order.indexOf('logo') < order.indexOf('side-mock-pill'), 'after the wordmark');
  assert.ok(order.indexOf('logo-mark') < order.indexOf('side-mock-pill'), 'the rail\'s mark first, the pill under it');
  assert.equal(order.indexOf('side-toggle'), -1, 'no toggle in the logo row');
  assert.equal(ruleBody('.brand .side-mock-pill'), 'margin-right:auto;padding:3px 7px;cursor:default;background:var(--amber-ink);color:var(--on-status);',
    'no comment inside the rule body (house rule)');
  assert.match(ruleBody('.sidebar.collapsed .brand'), /flex-direction:column;/);
  assert.equal(ruleBody('.sidebar.collapsed .logo-mark'), 'display:block;', 'the rail shows the mark at every width');
  assert.equal(ruleBody('.sidebar.collapsed .brand > .logo-mark'), null, 'nothing hides it on the desktop rail any more');
});

test('npm run verify:theme forces :hover on the new hover-only rules (the Running actions rows and their Stop)', () => {
  const tool = readFileSync(new URL('../tools/verify-theme-cdp.mjs', import.meta.url), 'utf8');
  const list = tool.slice(tool.indexOf('const HOVER_SELECTORS = ['), tool.indexOf('];', tool.indexOf('const HOVER_SELECTORS = [')));
  for (const sel of ['.act-srow', '.act-stop', '.topnav-new']) assert.ok(list.includes(`'${sel}'`), sel);
});

test('the needs-you pill reads at 4.5:1 or better in both themes (--amber-ink-strong on --amber-bg)', () => {
  const root = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/(?:^|[\s,}]):root\s*\{([^}]*)\}/)[1];
  const tok = (name) => /light-dark\((#[0-9a-fA-F]{6}),\s*(#[0-9a-fA-F]{6})\)/
    .exec(root.match(new RegExp(`${name}\\s*:\\s*([^;]+);`))[1]).slice(1);
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const [inkL, inkD] = tok('--amber-ink-strong');
  const [bgL, bgD] = tok('--amber-bg');
  assert.ok(ratio(inkL, bgL) >= 4.5, `light ${ratio(inkL, bgL).toFixed(2)}:1`);
  assert.ok(ratio(inkD, bgD) >= 4.5, `dark ${ratio(inkD, bgD).toFixed(2)}:1`);
  assert.match(ruleBody('.nav-count.n-amber'), /color:var\(--amber-ink-strong\);/);
});

/** The colour the top-level rules give `el` after the cascade (specificity, then source order), read from
 *  the CSSOM: jsdom has no layout and does not resolve var(). */
function cascadedColor(el) {
  const sheet = new JSDOM(`<style>${css}</style>`).window.document.styleSheets[0];
  const splitTop = (s) => {
    const out = []; let depth = 0, cur = '';
    for (const ch of s) {
      if (ch === '(' || ch === '[') depth++; else if (ch === ')' || ch === ']') depth--;
      if (depth === 0 && ch === ',') { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    return [...out, cur.trim()].filter(Boolean);
  };
  const cmp = (x, y) => { for (let j = 0; j < x.length; j++) if (x[j] !== y[j]) return x[j] - y[j]; return 0; };
  const spec = (sel) => {
    let a = 0, b = 0, c = 0;
    let s = sel.replace(/:(?:not|is|has)\(((?:[^()]|\([^()]*\))*)\)/g, (m, inner) => {
      const [x, y, z] = splitTop(inner).map(spec).sort(cmp).pop();
      a += x; b += y; c += z; return ' ';
    });
    s = s.replace(/#[\w-]+/g, () => { a++; return ' '; });
    s = s.replace(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g, () => { b++; return ' '; });
    for (const _ of s.matchAll(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g)) c++;
    return [a, b, c];
  };
  let win = null;
  [...sheet.cssRules].forEach((r, i) => {
    if (typeof r.selectorText !== 'string' || !r.style.color) return;
    for (const sel of splitTop(r.selectorText)) {
      let hit = false;
      try { hit = el.matches(sel); } catch { /* a selector jsdom cannot parse */ }
      const k = [...spec(sel), i];
      if (hit && (!win || cmp(k, win.k) > 0)) win = { k, color: r.style.color };
    }
  });
  return win && win.color;
}

test('a grey count paints --ink-2 after the cascade, in the column and on the rail (the later .n-grey utility never wins)', () => {
  for (const id of ['nav-running-count', 'nav-schedules-count']) {
    assert.equal(cascadedColor(doc.getElementById(id)), 'var(--ink-2)', `#${id} in the column`);
  }
  const aside = doc.querySelector('aside.sidebar');
  aside.classList.add('collapsed');
  try {
    assert.equal(cascadedColor(doc.getElementById('nav-schedules-count')), 'var(--ink-2)', 'on the rail');
  } finally { aside.classList.remove('collapsed'); }
  assert.equal(cascadedColor(doc.getElementById('nav-needs-count')), 'var(--amber-ink-strong)', 'the pill keeps its own amber ink');
});

test('Chat names the sidebar\'s Running actions as rows, not the old card', () => {
  for (const f of ['src/core/ask/tools.mjs', 'src/core/ask/prompt.mjs']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /Running actions card/, f);
    assert.match(src, /Running actions rows/, f);
  }
});

test('Running actions: the column shows four rows before they scroll inside the foot; the Stop square is --ink-2', () => {
  assert.equal(ruleBody('.side-actions-rows .act-rows'), 'max-height:107px;overflow-y:auto;scrollbar-width:thin');
  assert.match(ruleBody('.act-stop'), /color:var\(--ink-2\);/, 'a control\'s glyph needs 3:1; --ink-3 is 2.8:1');
});

test('Running actions rows keep 26px when they scroll and keep their focus ring inside; the rail card fits the window; labels keep their descenders', () => {
  assert.match(ruleBody('.act-srow'), /^display:flex;flex:none;/, 'never shrunk by the 107px cap (five rows were squashed to 22px)');
  assert.equal(ruleBody('.act-srow .act-stop:focus-visible,.act-srow .act-srow-name:focus-visible'), 'outline-offset:-2px',
    'the ring sits inside the control: the rows\' scroll box clips anything outside');
  assert.equal(ruleBody('.act-fly'), 'width:236px;max-height:calc(100vh - 16px);overflow-y:auto');
  assert.match(ruleBody('.nav button > span:not(.nav-count)'), /overflow:hidden;text-overflow:ellipsis;line-height:1\.4;/,
    'overflow:hidden at line-height:1 clipped g, p and y');
});
