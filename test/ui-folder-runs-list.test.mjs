// test/ui-folder-runs-list.test.mjs — Projects, any way (P1b): a Folder project's group in the Runs list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildRunsModel, renderRunsList } from '../ui/public/runs-list.mjs';

const NOW = new Date(2026, 9, 17, 15, 0).getTime();
const at = (h, m) => new Date(2026, 9, 17, h, m).toISOString();
const hist = (id, over = {}) => ({ id, projectKey: 'tax-papers-1a2b3c4d', title: id, status: 'done', pauseReason: null, startedAt: at(14, 10), mtime: 0,
  groupName: 'Tax papers 2026', groupKind: 'folder', by: '', pr: 'PENDING', checks: null, files: 14, changes: { state: 'pending' }, ...over });

// The list draws its row lines from the run model (runs redesign): a History row carries the run as `run` (app.js
// histRun), whose work mode and changes word a finished Folder run.
const frun = (state, n = 14) => ({ status: 'done', workMode: 'folder', changes: { state, counts: { added: n, modified: 0, deleted: 0 } } });

test('a Folder project group: the Folder chip on its head; its finished rows read Finished / Applied / Discarded (Finished when nothing changed)', () => {
  const m = buildRunsModel({ now: NOW, groupBy: 'project', history: [
    hist('h1', { run: frun('pending') }), hist('h2', { changes: { state: 'applied' }, run: frun('applied') }),
    hist('h3', { changes: { state: 'discarded' }, run: frun('discarded') }),
    hist('h4', { files: 0, changes: { state: 'discarded' }, run: frun('discarded', 0) }),
    { id: 'g1', projectKey: 'worca-cc-00000002', title: 'g1', status: 'done', startedAt: at(1, 42), mtime: 0, groupName: 'worca-cc', groupKind: 'git', by: '', pr: 'MERGED' },
    { id: 'u1', projectKey: 'scratch-00000003', title: 'u1', status: 'done', startedAt: at(1, 0), mtime: 0, groupName: 'scratch', by: '', pr: 'MERGED' },
  ] });
  const tax = m.sections.find((g) => g.id === 'project:tax-papers-1a2b3c4d');
  assert.equal(tax.kind, 'folder');
  assert.deepEqual(tax.rows.map((r) => r.word), ['Finished', 'Applied', 'Discarded', 'Finished'], 'the state word (Activity, ⌘K)');
  assert.deepEqual(tax.rows.map((r) => r.model.word), ['Finished', 'Applied', 'Discarded', 'Finished'], 'the list line');
  assert.ok(tax.rows.every((r) => !r.model.actions.includes('ship')), 'a Folder run never offers Ship it');
  const doc = new JSDOM('<!doctype html><div id="h"></div>').window.document;
  doc.getElementById('h').append(...renderRunsList(doc, m));
  const head = doc.querySelector('.runs-sec[data-section="project:tax-papers-1a2b3c4d"] .runs-sec-head');
  assert.deepEqual([...head.children].map((c) => c.getAttribute('class')), ['runs-sec-title', 'kind-chip kind-folder', 'runs-count']);
  assert.equal(head.querySelector('.kind-chip').textContent, 'Folder');
  assert.equal(head.querySelector('.runs-sec-title').textContent, 'Tax papers 2026', 'the name stays the name');
  assert.equal(doc.querySelector('.runs-sec[data-section="project:worca-cc-00000002"] .kind-chip').textContent, 'Git');
  assert.equal(doc.querySelector('.runs-sec[data-section="project:scratch-00000003"] .kind-chip'), null, 'no kind known, no chip');
  const byDate = buildRunsModel({ now: NOW, groupBy: 'date', history: [hist('h1')] });
  assert.ok(byDate.sections.length && byDate.sections.every((x) => x.kind === undefined), 'date sections carry no project kind');
  const late = buildRunsModel({ now: NOW, groupBy: 'project', history: [hist('x1', { groupKind: '' }), hist('x2')] });
  assert.equal(late.sections[0].kind, 'folder', 'the group takes the kind from the first row that knows it');
  const live = buildRunsModel({ now: NOW, groupBy: 'project', live: [{ runId: 'r1', pipelineId: 'p9', title: 'Sort statements', status: 'running', startedAt: at(14, 55),
    groupKey: 'tax-papers-1a2b3c4d', groupName: 'Tax papers 2026', groupKind: 'folder' }] });
  assert.equal(live.sections.find((x) => x.id.startsWith('project:')).kind, 'folder', 'a live run names its group kind too');
});

test('a section with icon/chev renders .runs-sec-ic and .runs-sec-chev; a section without them renders no new nodes', () => {
  const doc = new JSDOM('<!doctype html><div id="h"></div>').window.document;
  const row = { key: 'chat:a', id: 'a', kind: 'chat', title: 'A', href: '#chat/a', labels: [], model: { state: 'idle', dot: 'grey', line: '' } };
  const model = { now: NOW, spansProjects: false, view: { show: 'all' }, sections: [
    { id: 'project:p1', title: 'P1', rows: [row], count: 1, collapsed: false, icon: 'folder', chev: true },
    { id: 'project:p2', title: 'P2', rows: [], count: 3, collapsed: true, icon: 'workspace', chev: true },
    { id: 'project:p3', title: 'P3', rows: [], count: 2, collapsed: true },
  ] };
  doc.getElementById('h').append(...renderRunsList(doc, model));
  const head = (id) => doc.querySelector(`.runs-sec[data-section="${id}"] .runs-sec-head`);
  assert.deepEqual([...head('project:p1').children].map((c) => c.classList[0]), ['runs-sec-ic', 'runs-sec-title', 'runs-count', 'runs-sec-chev']);
  assert.ok(head('project:p1').querySelector('.runs-sec-ic svg'), 'the icon draws');
  assert.ok(head('project:p1').querySelector('.runs-sec-chev svg'), 'the chevron draws');
  assert.equal(head('project:p2').getAttribute('aria-expanded'), 'false', 'CSS turns the chevron on aria-expanded');
  assert.deepEqual([...head('project:p3').children].map((c) => c.getAttribute('class')), ['runs-sec-title', 'runs-count'],
    'the Runs list: no icon, no chevron, as before');
  // The Runs list's own model never carries them.
  const runs = buildRunsModel({ now: NOW, groupBy: 'project', history: [hist('h1')] });
  assert.ok(runs.sections.every((s) => s.icon === undefined && s.chev === undefined));
});
