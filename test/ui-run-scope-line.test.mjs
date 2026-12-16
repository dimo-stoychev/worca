// test/ui-run-scope-line.test.mjs — E9 on the run page: every scope notice of a run folds into one list grouped by step,
// the Details of the row that needs you (run-needs.mjs; run page restyle run 08: the old scope line is gone); a path in
// another run's folder or another session's scratch is marked; a legacy warning string folds in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { scopeDetails } from '../ui/public/run-scope-line.mjs';
import { decorFromState } from '../ui/public/graph/run-decor.mjs';
import { checkRows } from './helpers/rows.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;
const MANIFEST = {
  version: 2, template: { id: 'wf_t', name: 'T' },
  graph: { nodes: [
    { id: 'n_impl', kind: 'agent', key: 'implementer', x: 0, y: 0, label: 'Implementer', color: 'violet', ports: { inputs: [], outputs: [], await: true } },
    { id: 'n_rev', kind: 'agent', key: 'reviewer', x: 0, y: 0, label: 'Reviewer', color: 'violet', ports: { inputs: [], outputs: [], await: true } },
  ], wires: [] },
};
const notice = (nodeId, executionId, notable, extra = {}) => ({ nodeId, executionId, count: notable.length, expectedCount: 9, cross: false, notable, ...extra });
const decorOf = (over) => decorFromState({ stepper: MANIFEST, status: 'running', steps: [], active: [], warnings: [], ...over }, { live: true, now: 0 });
/** scopeDetails' fragment in a host, as the row that needs you shows it. */
const detailsOf = (scope) => { const host = doc.createElement('div'); host.append(scopeDetails(doc, scope)); return host; };

test('E9: the scope\'s Details list', async () => {
  await checkRows([
    { name: 'many notices: one list grouped by step, each path with its tool, the overflow and the note', run: () => {
      const d = decorOf({ scopeNotices: [
        notice('n_impl', 'x:n_impl:1', [{ path: '/etc/hosts', tool: 'Bash' }, { path: '/Users/me/.zshrc', tool: 'Read' }]),
        notice('n_impl', 'x:n_impl:2', [{ path: '/etc/hosts', tool: 'Bash' }]),
        notice('n_rev', 'x:n_rev:1', [{ path: '/opt/x', tool: 'Grep' }], { count: 4 }),
      ] });
      assert.deepEqual([d.scope.steps, d.scope.files, d.scope.cross], [2, 6, false]);
      const host = detailsOf(d.scope);
      const steps = [...host.querySelectorAll(':scope > .run-scope-step')];
      assert.deepEqual(steps.map((s) => s.querySelector('.run-scope-step-name').textContent), ['Implementer', 'Reviewer']);
      assert.deepEqual([...steps[0].querySelectorAll('.run-scope-paths > li')].map((li) => li.textContent), ['/etc/hosts Bash', '/Users/me/.zshrc Read']);
      assert.deepEqual([...steps[1].querySelectorAll('.run-scope-paths > li')].map((li) => li.textContent), ['/opt/x Grep', 'and 3 more']);
      assert.ok(steps[1].querySelector('li.run-scope-more'));
      assert.equal(host.querySelector('code.run-scope-path').textContent, '/etc/hosts');
      assert.equal(host.querySelector('.run-scope-tool').textContent, 'Bash');
      assert.match(host.lastElementChild.textContent, /executions\.ndjson/);
      assert.ok(host.lastElementChild.matches('p.run-scope-note'));
      assert.equal(host.querySelector('.run-scope-x'), null, 'nothing from another run');
    } },
    { name: 'another run\'s or session\'s files: the path is marked, the scope says so', run: () => {
      const d = decorOf({ scopeNotices: [
        notice('n_impl', 'x:n_impl:1', [{ path: '/private/tmp/claude-501/s/other/a.mjs', tool: 'Read', cross: true }], { cross: true }),
        notice('n_impl', 'x:n_impl:2', [{ path: '/etc/hosts', tool: 'Bash' }]),
      ] });
      assert.equal(d.scope.cross, true);
      const marks = [...detailsOf(d.scope).querySelectorAll('.run-scope-x')];
      assert.deepEqual(marks.map((x) => x.textContent), ['another run or session'], 'the cross path is marked');
      assert.equal(marks[0].closest('li').querySelector('.run-scope-path').textContent, '/private/tmp/claude-501/s/other/a.mjs');
    } },
    { name: 'only expected paths (no notice): no scope at all', run: () => {
      assert.equal(decorOf({}).scope, null);
    } },
    { name: 'a legacy warning folds into the same list; a legacy path names no tool', run: () => {
      const d = decorOf({ warnings: ['n_impl read or wrote 2 paths outside its checkout: /tmp/a.py, /tmp/o. (see executions.ndjson)'] });
      assert.deepEqual(d.warnings, []);
      assert.deepEqual([d.scope.steps, d.scope.files], [1, 2]);
      const host = detailsOf(d.scope);
      assert.deepEqual([...host.querySelectorAll('.run-scope-paths > li')].map((li) => li.textContent), ['/tmp/a.py', '/tmp/o.']);
      assert.equal(host.querySelector('.run-scope-tool'), null);
    } },
    { name: 'style.css styles the list; the old line\'s rules are gone', run: () => {
      const css = readStyleCss();
      for (const sel of ['.run-scope-step-name{', '.run-scope-paths{', '.run-scope-path{', '.run-scope-tool{', '.run-scope-x{', '.run-scope-note{']) {
        assert.ok(css.includes(sel), `missing ${sel}`);
      }
      assert.ok(css.slice(css.indexOf('.run-scope-x{')).split('}')[0].includes('amber'), 'the cross mark is amber');
      for (const gone of [/\.run-scope\{/, /\.run-scope-cross\{/, /\.run-scope-toggle[{:]/, /\.run-scope-details[{[]/]) assert.doesNotMatch(css, gone);
    } },
  ]);
});
