// test/runs-layout-audit.test.mjs — the Runs list layout rules (runs redesign §3.3a; Known bugs 5, 8, 9) with injected rects
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { auditRunsLayout, auditGroupPageLayout } from '../tools/runs-layout-audit.mjs';

const html = `<div id="l">
  <div class="runs-item" data-state-word="Working"><a class="runs-row"><span class="runs-row-title">A</span><span class="runs-row-right" id="r1"></span><span class="runs-row-sub">Build</span><div class="runs-stage"><div class="run-prog-track" id="b1"></div><div class="run-prog-marks">Plan Build Review Ready</div></div></a></div>
  <div class="runs-item" data-state-word="Merged"><a class="runs-row"><span class="runs-row-title">B</span><span class="runs-row-right" id="r2"><span class="runs-count">2/3</span><span class="runs-pr"><span class="runs-pr-word">Merged</span></span></span><span class="runs-row-sub" id="s2">Fri</span></a></div>
</div><div class="wfv-menu" id="m"></div>`;

const R = (left, right, top = 0, bottom = 20) => ({ left, right, top, bottom, width: right - left, height: bottom - top });
const env = (rects) => ({ viewport: { width: 375, height: 800 }, rect: (n) => rects[n.id] || R(0, 0, 0, 0) });

test('passes when bars and right items end at one x, menus are on screen and each fact appears once', () => {
  const doc = new JSDOM(html).window.document;
  const ok = env({ r1: R(300, 340), b1: R(30, 340, 40, 44), r2: R(260, 340.5, 60, 80), m: R(100, 300, 10, 200) });
  assert.deepEqual(auditRunsLayout(doc.getElementById('l'), ok, doc), []);
});

test('fails on a right edge 6px off (Known bug 5), a menu off-screen (Known bug 8) and a fact said twice (Known bug 9)', () => {
  const doc = new JSDOM(html).window.document;
  doc.getElementById('s2').textContent = 'Merged · Fri';
  const bad = env({ r1: R(300, 334), b1: R(30, 340, 40, 44), r2: R(260, 340, 60, 80), m: R(250, 450, 10, 200) });
  assert.deepEqual(auditRunsLayout(doc.getElementById('l'), bad, doc).map((p) => p.rule).sort(), ['fact-twice', 'off-screen', 'right-edge']);
});

test('right-edge compares rows per tail shape: a member list with no ⌄ ends at its own x', () => {
  const item = (id, { expand = false } = {}) => `<div class="runs-item">
    <a class="runs-row"><span class="runs-row-right" id="${id}"></span></a>
    <span class="runs-row-tail">${expand ? '<button class="runs-expand"></button>' : ''}<button class="runs-more"></button></span></div>`;
  const doc = new JSDOM(`<!doctype html><body><div id="l">${item('t1', { expand: true })}
    <div class="runs-members">${item('m1')}${item('m2')}</div>
    <div class="runs-members">${item('p1')}${item('f1', { expand: true })}</div></div></body>`).window.document;
  const edges = (rects) => auditRunsLayout(doc.getElementById('l'), env(rects), doc).filter((p) => p.rule === 'right-edge').map((p) => p.got);
  const base = { t1: R(260, 300), m1: R(300, 320), m2: R(300, 320), p1: R(260, 300), f1: R(260, 300) };
  assert.deepEqual(edges(base), []);
  assert.deepEqual(edges({ ...base, m2: R(290, 310) }), ['310 vs 320']);
  assert.deepEqual(edges({ ...base, p1: R(240, 280) }), ['280 vs 300'], 'a plain row beside one that folds ends with it');
});

test('group page: title, card, tabs and table share edges; the row chevrons line up', () => {
  const doc = new JSDOM(`<!doctype html><body><div class="gpage"><header class="gpage-head"></header><section class="gcard"></section>
    <nav class="gpage-tabs"></nav><div class="gpage-panel"><ol class="gruns">
    <li class="gruns-row"><span class="gruns-go"><svg></svg></span></li><li class="gruns-row"><span class="gruns-go"><svg></svg></span></li></ol></div></div></body>`).window.document;
  const rects = new Map([['.gpage-head', R(20, 980, 0, 40)], ['.gcard', R(20, 980, 50, 200)], ['.gpage-tabs', R(20, 980, 210, 240)], ['.gruns', R(20, 980, 250, 330)]]);
  const opens = [R(920, 980, 260, 288), R(920, 980, 300, 328)];
  const openEls = [...doc.querySelectorAll('.gruns-go')];
  const env = { rect: (e) => (e.classList.contains('gruns-go') ? opens[openEls.indexOf(e)] : rects.get([...rects.keys()].find((k) => e.matches(k)))),
    viewport: { width: 1000, height: 800 } };
  assert.deepEqual(auditGroupPageLayout(doc.querySelector('.gpage'), env, doc), []);
  opens[1] = R(900, 960, 300, 328);
  rects.set('.gpage-tabs', R(20, 990, 210, 240));
  const problems = auditGroupPageLayout(doc.querySelector('.gpage'), env, doc);
  assert.ok(problems.some((p) => p.rule === 'edges' && p.selector === '.gpage-tabs'));
  assert.ok(problems.some((p) => p.rule === 'open-column'));
});

test('QA 2: a title squeezed under half the row, or a chip over the title, fails', () => {
  const doc = new JSDOM(`<!doctype html><body><div id="l"><div class="runs-item" data-state-word="In review"><a class="runs-row" id="row">
    <span class="runs-row-title" id="t">1 · Found</span><span class="runs-row-right" id="r"><span class="runs-pr" id="c">Checks failing</span></span>
    <span class="runs-row-sub" id="s">Fri</span></a></div></div></body>`).window.document;
  const squeezed = env({ row: R(0, 300), t: R(0, 80), r: R(88, 300), c: R(88, 300) });
  assert.deepEqual(auditRunsLayout(doc.getElementById('l'), squeezed, doc).map((p) => p.rule), ['title-share']);
  const over = env({ row: R(0, 300), t: R(0, 200), r: R(150, 300), c: R(150, 300) });
  assert.deepEqual(auditRunsLayout(doc.getElementById('l'), over, doc).map((p) => p.rule).sort(), ['overlap']);
  const wrapped = env({ row: R(0, 300, 0, 60), t: R(0, 300), r: R(180, 300, 22, 40), c: R(180, 300, 22, 40) });
  assert.deepEqual(auditRunsLayout(doc.getElementById('l'), wrapped, doc), [], 'dropped under the title: fine');
});

test('QA 8: group page rows: a chip over the cost fails; chip and cost beside the title pass', () => {
  const doc = new JSDOM(`<!doctype html><body><div class="gpage"><ol class="gruns"><li class="gruns-row">
    <span class="gruns-rail"></span><span class="gruns-num">1</span>
    <span class="gruns-main"><a class="gruns-title" id="t">Found the bug</a><span class="gruns-line">Needs you</span></span>
    <span class="gruns-pr"><a class="runs-pr is-failing" id="c"><span class="runs-pr-word">Checks failing</span></a></span>
    <span class="gruns-cost" id="k">$1.20</span><span class="gruns-go"></span></li></ol></div></body>`).window.document;
  const rules = (rects) => auditGroupPageLayout(doc.querySelector('.gpage'),
    { rect: (e) => rects[e.id] || R(0, 250, 0, 80), viewport: { width: 290, height: 800 } }, doc).map((p) => p.rule);
  assert.deepEqual(rules({ t: R(40, 140, 0, 40), c: R(150, 260), k: R(200, 260) }), ['overlap']);
  assert.deepEqual(rules({ t: R(40, 140, 0, 40), c: R(150, 200, 0, 40), k: R(205, 250, 0, 40) }), [], 'side by side');
});

test('QA 8: a group page row wider than its rail (a ~290px pane) fails as row-overflow', () => {
  const doc = new JSDOM(`<!doctype html><body><div class="gpage"><ol class="gruns" id="tbl"><li class="gruns-row" id="row">
    <a class="gruns-title" id="t">Billing: invoices</a></li></ol></div></body>`).window.document;
  const rules = (rects) => auditGroupPageLayout(doc.querySelector('.gpage'),
    { rect: (e) => rects[e.id] || R(0, 0), viewport: { width: 290, height: 800 } }, doc).map((p) => p.rule);
  assert.deepEqual(rules({ tbl: R(72, 218), row: R(72, 262), t: R(104, 202) }), ['row-overflow']);
  assert.deepEqual(rules({ tbl: R(72, 218), row: R(72, 218), t: R(92, 218) }), []);
});

test('the chip icon stays with its word in a rail row', () => {
  const doc = new JSDOM(`<!doctype html><body><div class="gpage"><ol class="gruns"><li class="gruns-row">
    <span class="gruns-pr"><a class="runs-pr is-failing" id="c"><span class="ic" id="i"></span><span class="runs-pr-word" id="w">Checks failing</span></a></span>
    </li></ol></div></body>`).window.document;
  const rules = (rects) => auditGroupPageLayout(doc.querySelector('.gpage'),
    { rect: (e) => rects[e.id] || R(0, 250, 0, 80), viewport: { width: 290, height: 800 } }, doc).map((p) => p.rule).sort();
  const ok = { c: R(48, 160, 44, 60), i: R(48, 62, 45, 59), w: R(66, 160, 44, 60) };
  assert.deepEqual(rules(ok), []);
  assert.deepEqual(rules({ ...ok, c: R(48, 120, 44, 80), i: R(48, 62, 44, 58), w: R(48, 120, 62, 78) }), ['chip-wrap'], 'the icon sits above its word');
});

test('#955 member-height: a row inside a group is 26px, 40px on a coarse pointer; no row is exempt', () => {
  const doc = new JSDOM(`<div id="l"><div class="runs-item" data-level="top" id="g"><a class="runs-row"><span class="runs-row-title">G</span><span class="runs-row-right"></span></a>
    <div class="runs-members">
      <div class="runs-item" data-level="member" id="m1"><a class="runs-row"><span class="runs-row-title">1 · A</span><span class="runs-row-right"></span><span class="runs-row-sub">Merged</span></a></div>
      <div class="runs-item" data-level="member" id="m2"><a class="runs-row"><span class="runs-row-title">2 · B</span><span class="runs-row-right"></span><span class="runs-row-sub">Build</span><span class="runs-row-prog"><i></i></span></a></div>
      <div class="runs-item" data-level="member" id="m3"><a class="runs-row"><span class="runs-row-title">3 · C</span><span class="runs-row-right"></span><span class="runs-row-sub">Refine Plan</span><div class="run-prog runs-stage"></div></a></div>
    </div></div></div>`).window.document;
  const root = doc.getElementById('l');
  // No row draws a bar under itself any more (the old 3px line and stage block): m2 and m3, taller, are flagged too.
  const run = (m1, coarse, tall = R(0, 340, 60, 86)) => auditRunsLayout(root, { coarse, viewport: { width: 375, height: 800 },
    rect: (n) => ({ g: R(0, 340, 0, 120), m1, m2: tall, m3: R(0, 340, 86, 112) })[n.id] || R(0, 0, 0, 0) }, doc).map((p) => p.rule);
  assert.deepEqual(run(R(0, 340, 34, 60), false), []);
  assert.deepEqual(run(R(0, 340, 34, 70), false), ['member-height']);
  assert.deepEqual(run(R(0, 340, 34, 60), false, R(0, 340, 60, 93)), ['member-height'], 'a row with a bar under it is too tall');
  assert.deepEqual(run(R(0, 340, 34, 74), true, R(0, 340, 74, 114)).filter((r) => r === 'member-height').length, 1, 'only the 26px m3 on a coarse pointer');
});

test('a nested run on the connector (.runs-members-tree) is 28px, 40px on a coarse pointer', () => {
  const doc = new JSDOM(`<div id="l"><div class="runs-item" data-level="top" id="g"><a class="runs-row"><span class="runs-row-title">G</span><span class="runs-row-right"></span></a>
    <div class="runs-members runs-members-tree"><div class="runs-item" data-level="member" id="m1"><a class="runs-row"><span class="runs-row-title">A</span></a></div></div></div></div>`).window.document;
  const run = (m1, coarse) => auditRunsLayout(doc.getElementById('l'), { coarse, viewport: { width: 375, height: 800 },
    rect: (n) => ({ g: R(0, 340, 0, 120), m1 })[n.id] || R(0, 0, 0, 0) }, doc).map((p) => p.rule);
  assert.deepEqual(run(R(0, 340, 34, 62), false), []);
  assert.deepEqual(run(R(0, 340, 34, 60), false), ['member-height']);
  assert.deepEqual(run(R(0, 340, 34, 74), true), []);
});
