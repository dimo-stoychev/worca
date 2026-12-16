// test/run-head.test.mjs — slice 3: the run page card's head (status words, head buttons, View PR ▾ items) and its
// read-only route of where the work is (s2), over the request's state table. Pure: no app boot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { headModel, groupHead, routeModel, mergeBackWhy, routeGroupOf, landingOf, prRef, renderRoute, routeOpenWanted, setRouteOpen, ROUTE_OPEN_KEY,
  renderHeadButtons, prMenuItems, trackerWatchWords, canResolvePr, showsFixConflicts, hdPrWatchLabel, verdictWords,
  tryStep, tryServiceOf, prStopLine, routeEnds, routeLabelId, headSplit } from '../ui/public/run-head.mjs';
import { icon, RUN_ICON } from '../ui/public/icons.mjs';   // the remote icon check, the run icon
import { assertRunIcon, assertNoRunIcon } from './helpers/run-icon.mjs';
import { PR_SEQUENCE_WAITING } from '../src/shared/pr-auto.mjs';

const M = (state, extra = {}) => ({ state, word: state, dot: 'green', line: '', actions: [], pr: null, prNeeds: false, ...extra });
const F = (extra = {}) => ({ m: M('ready'), mode: 'git', gitChrome: true, level: 'expert', workspace: null, base: 'dev', source: 'main',
  pr: null, prInput: 'NONE', prStatus: null, watch: null, canCreatePr: true, push: false, notMergedBack: false,
  kept: null, folder: null, canTry: true, ...extra });
const OPEN = { state: 'OPEN', url: 'https://github.com/o/r/pull/866', number: 866 };
const CONFLICTS = M('needs-you', { prNeeds: true, pr: { id: 'conflicts' } });
const STOPPED_WATCH = M('needs-you', { prNeeds: true, actions: ['open-pr', 'ask-changes'], pr: { id: 'conflicts' },
  line: 'Needs you · Watch stopped · 3 fix runs, needs a person' });
const FAILED = M('failed', { dot: 'red', line: 'Build · failed · Implementation' });
const ids = (h) => [...h.before, ...h.after].map((b) => b.id);
const doc = () => new JSDOM('<!doctype html><body><div class="acts"></div></body>').window.document;

const TABLE = {
  working: [F({ m: M('working', { pulse: true }) }), 'live', null, []],
  ready: [F(), 'ready', 'Ready to ship · not in dev yet', ['try']],
  pending: [F({ prInput: 'PENDING' }), 'ready', 'Ready to ship · not in dev yet', ['try']],
  push: [F({ push: true }), 'push', 'Ready to ship', ['try']],
  'pr closed': [F({ pr: { ...OPEN, state: 'CLOSED' } }), 'pr-closed', 'Ready to ship · the PR was closed', ['try']],
  'in review': [F({ m: M('in-review'), pr: OPEN, prStatus: { status: { label: 'Review required' }, watch: null } }), 'in-review', 'In review · waiting for a review', ['try']],
  conflicts: [F({ m: CONFLICTS, pr: OPEN, prStatus: { watch: { watching: false, status: 'idle' } } }), 'conflicts', 'Needs you · conflicts with dev', ['try']],
  'watch stopped': [F({ m: STOPPED_WATCH, pr: OPEN, prStatus: { watch: { watching: true, status: 'needs-person' } } }), 'watch-stopped', 'Needs you', ['try']],
  merged: [F({ m: M('merged', { dot: 'violet' }), pr: { ...OPEN, state: 'MERGED' } }), 'merged', 'Merged', []],
  kept: [F({ kept: { provisional: false } }), 'kept', 'Needs you · the changes could not be committed', []],
  'kept provisional': [F({ kept: { provisional: true } }), 'kept', 'Needs you · the changes could not be committed', []],
  'kept, not written': [F({ kept: { provisional: false, notWritten: true } }), 'kept', 'Needs you · the changes were left uncommitted: this run\'s steps do not change the project', []],
  'not merged back': [F({ notMergedBack: true }), 'not-merged-back', 'Needs you · not merged back into main', ['how-to-merge']],
  folder: [F({ mode: 'folder', gitChrome: false, folder: { state: 'pending', total: 14 } }), 'folder', 'Ready · 14 files changed in a copy', ['discard-folder', 'apply-folder']],
  failed: [F({ m: FAILED }), 'failed', 'Failed · Build · Implementation', ['report']],
  workspace: [F({ m: M('in-review'), canCreatePr: false, workspace: { members: [
    { key: 'a', name: 'app', pr: { ...OPEN, state: 'MERGED' } }, { key: 'b', name: 'api', pr: { ...OPEN, number: 867 } }] } }),
  'workspace', 'In review · 1 of 2 merged', []],
};

test('head: every state of the request table gives its key, status line and head buttons, with at most 1 primary', () => {
  for (const [name, [f, key, line, want]] of Object.entries(TABLE)) {
    const h = headModel(f);
    assert.equal(h.key, key, name);
    assert.equal(h.status ? h.status.line : null, line, name);
    assert.deepEqual(ids(h), want, name);
    const primaries = [...h.before, ...h.after].filter((b) => b.primary).length + (h.cta && h.cta.state !== 'view' && h.cta.state !== 'merged' && h.cta.state !== 'none' ? 1 : 0);
    assert.ok(primaries <= 1, `${name}: ${primaries} primaries`);
  }
});

// Try it (the head's local check-out): Check out, its setup, then the project's first service.
const CO = (setup = { status: 'ok' }) => ({ members: [{ projectKey: 'app', worktreeDir: '/tmp/co', branch: 'feat/x',
  at: '2026-10-29T16:01:00Z', policy: 'on-demand', setup }] });
const WEB = { id: 'web', label: 'Web', kind: 'service', openUrl: 'http://localhost:{PORT}' };
const AM = ({ actions = [{ id: 'test', label: 'Test', kind: 'task' }, WEB], instances = [], enabled = true, setupQueued = false, setup = 'npm ci' } = {}) => ({
  enabled, finished: true, workspace: false, members: [{ projectKey: 'app', branch: 'feat/x', setup, setupQueued, actions }], instances });
const LIVE = (status, extra = {}) => ({ instanceId: 'act:p1:app:web', member: 'app', actionId: 'web', label: 'Web', kind: 'service', status,
  ports: { PORT: 4417 }, url: 'http://localhost:4417', ...extra });
const TRY = (tryIt = {}, extra = {}) => F({ canTry: false, ...extra, tryIt: { checkout: CO(), actions: AM(), busy: '', ...tryIt } });
const labels = (items) => items.map((b) => b.label);

const TRY_TABLE = {
  'not checked out': [F({ tryIt: { checkout: null, actions: null, busy: '' } }), ['try'], ['Try it']],
  'not checked out, no tryIt fact (today\'s callers)': [F(), ['try'], ['Try it']],
  'check out not allowed': [F({ canTry: false }), [], []],
  'checking out': [F({ tryIt: { checkout: null, actions: null, busy: 'checkout' } }), ['try-wait'], ['Checking out…']],
  'setup running, model not loaded yet': [TRY({ checkout: CO({ status: 'running' }), actions: null }), ['try-wait'], ['Setting up…']],
  'setup pending, the server\'s job in flight': [TRY({ checkout: CO({ status: 'pending' }), actions: AM({ setupQueued: true }) }), ['try-wait'], ['Setting up…']],
  'setup pending alone (a kept checkout): Start queues behind it': [TRY({ checkout: CO({ status: 'pending' }) }), ['try-start'], ['Start Web']],
  'a settled row beats the model\'s stale setupQueued': [TRY({ actions: AM({ setupQueued: true }) }), ['try-start'], ['Start Web']],
  'set up, model loading': [TRY({ actions: null }), ['try-note'], ['Checked out']],
  'set up: the first SERVICE, not the first action': [TRY(), ['try-start'], ['Start Web']],
  'start in flight': [TRY({ busy: 'start' }), ['try-wait'], ['Starting Web…']],
  'service starting (ready check pending)': [TRY({ actions: AM({ instances: [LIVE('running')] }) }), ['try-wait', 'try-stop'], ['Starting Web…', 'Stop']],
  'service ready': [TRY({ actions: AM({ instances: [LIVE('ready')] }) }), ['try-open', 'try-stop'], ['Open :4417', 'Stop']],
  'ready check timed out: still openable': [TRY({ actions: AM({ instances: [LIVE('running', { readyError: 'The app never listened on port 4417 that Worca gave it (PORT).' })] }) }), ['try-open', 'try-stop'], ['Open :4417', 'Stop']],
  'no port variable': [TRY({ actions: AM({ instances: [LIVE('ready', { ports: {} })] }) }), ['try-open', 'try-stop'], ['Open', 'Stop']],
  'an unsafe url gets no link': [TRY({ actions: AM({ instances: [LIVE('ready', { url: 'javascript:alert(1)' })] }) }), ['try-stop'], ['Stop']],
  'stop in flight': [TRY({ busy: 'stop', actions: AM({ instances: [LIVE('ready')] }) }), ['try-wait'], ['Stopping…']],
  'an exited service: Start again': [TRY({ actions: AM({ instances: [LIVE('exited', { exitCode: 1 })] }) }), ['try-start'], ['Start Web']],
  'another service of the member runs': [TRY({ actions: AM({ instances: [LIVE('ready', { actionId: 'api', label: 'API', ports: { PORT: 4420 }, url: 'http://localhost:4420' })] }) }), ['try-open', 'try-stop'], ['Open :4420', 'Stop']],
  'no service, Advanced: the Actions tab': [TRY({ actions: AM({ actions: [{ id: 'test', label: 'Test', kind: 'task' }] }) }), ['try-actions'], ['Actions']],
  'no service, Simple: no tab link': [TRY({ actions: AM({ actions: [] }) }, { level: 'simple' }), ['try-note'], ['Checked out']],
  'Actions off on this machine, Advanced': [TRY({ actions: AM({ enabled: false }) }), ['try-actions'], ['Actions']],
  'Actions off on this machine, Simple': [TRY({ actions: AM({ enabled: false }) }, { level: 'simple' }), ['try-note'], ['Checked out']],
  'setup failed, Advanced: the error and the Actions tab': [TRY({ checkout: CO({ status: 'failed', exitCode: 1 }) }), ['try-note', 'try-actions'], ['Setup failed (exit 1)', 'Actions']],
  'setup failed, no exit code': [TRY({ checkout: CO({ status: 'failed', exitCode: null }) }), ['try-note', 'try-actions'], ['Setup failed', 'Actions']],
  'setup interrupted, Simple: the error alone': [TRY({ checkout: CO({ status: 'interrupted' }) }, { level: 'simple' }), ['try-note'], ['Setup was interrupted']],
  'a checkout row without setup (old rows) is settled': [TRY({ checkout: { members: [{ projectKey: 'app', worktreeDir: '/tmp/co' }] } }), ['try-start'], ['Start Web']],
};

test('Try it step: progress while checking out and setting up, then the first service, never an empty head', () => {
  for (const [name, [f, want, words]] of Object.entries(TRY_TABLE)) {
    const items = tryStep(f);
    assert.deepEqual(items.map((b) => b.id), want, name);
    assert.deepEqual(labels(items), words, name);
    assert.ok(!items.some((b) => b.primary), `${name}: the PR control stays the one primary`);
    for (const b of items.filter((x) => x.id === 'try-wait')) assert.equal(b.busy, true, `${name}: progress is a busy button`);
  }
});

test('Try it step: canTry false + checked out is the next step in headModel\'s before, on the ready, push and pr-closed heads', () => {
  for (const extra of [{}, { push: true }, { pr: { ...OPEN, state: 'CLOSED' } }]) {
    const h = headModel(TRY({}, extra));
    assert.deepEqual(h.before.map((b) => b.id), ['try-start'], JSON.stringify(extra));
    assert.equal(h.before[0].label, 'Start Web');
  }
  const failed = headModel(TRY({ checkout: CO({ status: 'failed', exitCode: 2 }) }));
  assert.equal(failed.key, 'ready', 'the run itself is still ready to ship');
  assert.deepEqual(failed.before.map((b) => [b.id, b.label, b.tone || '']), [['try-note', 'Setup failed (exit 2)', 'bad'], ['try-actions', 'Actions', '']]);
});

// Run page restyle 10 (C6): an open pull request keeps the Try it step (the In review and Conflicts artboards); merged has
// none. The action reads the branch, never the PR's state.
test('Try it step: the open-PR heads (in review, conflicts, watch stopped) offer it only with canTry; merged never', () => {
  for (const name of ['in review', 'conflicts', 'watch stopped']) {
    const f = TABLE[name][0];
    assert.deepEqual(headModel(f).before.map((b) => b.id), ['try'], name);
    assert.deepEqual(headModel({ ...f, canTry: false }).before, [], `${name}: no canTry, no Try it`);
    assert.deepEqual(headModel(TRY({}, { m: f.m, pr: f.pr, prStatus: f.prStatus })).before.map((b) => b.id), ['try-start'], `${name}: checked out`);
  }
  const merged = TABLE.merged[0];
  assert.equal(merged.canTry, true);
  assert.deepEqual(headModel(merged).before, [], 'merged: nothing to try');
});

test('Try it step: titles say what runs and where it opens', () => {
  assert.equal(tryStep(TRY({ checkout: CO({ status: 'running' }) }))[0].title, 'Running setup: npm ci');
  assert.equal(tryStep(TRY({ checkout: CO({ status: 'running' }), actions: AM({ setup: null }) }))[0].title, 'Running the setup command');
  const [open, stop] = tryStep(TRY({ actions: AM({ instances: [LIVE('ready')] }) }));
  assert.equal(open.href, 'http://localhost:4417');
  assert.equal(stop.title, 'Stop Web and free its port');
});

test('tryServiceOf: the checked-out member\'s first service and its live instance; null without a model', () => {
  assert.equal(tryServiceOf(CO(), null), null);
  assert.equal(tryServiceOf(null, AM()), null);
  const s = tryServiceOf(CO(), AM({ instances: [LIVE('ready')] }));
  assert.equal(s.member.projectKey, 'app');
  assert.equal(s.action.id, 'web');
  assert.equal(s.live.status, 'ready');
  assert.equal(tryServiceOf(CO(), AM({ instances: [LIVE('stopped')] })).live, null, 'a stopped instance is not live');
});

test('head: Ready on its own branch is Try it, then Create PR as the one primary', () => {
  const h = headModel(F());
  assert.equal(h.key, 'ready');
  assert.equal(h.status.line, 'Ready to ship · not in dev yet');
  assert.deepEqual(h.before.map((b) => b.id), ['try']);
  assert.deepEqual(h.cta, { state: 'create' });
  assert.deepEqual(h.after, []);
});

test('head: the PR control per state (pending, push, view ▾, merged ▾, create beside How to merge, workspace View PRs)', () => {
  assert.deepEqual(headModel(F({ prInput: 'PENDING' })).cta, { state: 'pending' });
  // A short label; the tooltip names the branch, and the record's push state (record.push) paints it.
  assert.deepEqual(headModel(F({ push: true })).cta, { state: 'push', label: 'Push', title: 'Push to main', disabled: false });
  assert.deepEqual(headModel(F({ push: true, pushState: { state: 'pushed', remote: 'origin' } })).cta,
    { state: 'push', label: 'Pushed to origin', title: 'main is on origin', disabled: true });
  assert.equal(headModel(F({ push: true, pushState: { state: 'diverged', remote: 'origin' } })).cta.disabled, true);
  assert.deepEqual(headModel(F({ m: M('in-review'), pr: OPEN })).cta, { state: 'view', href: OPEN.url, menu: true });
  assert.deepEqual(headModel(F({ m: M('merged'), pr: { ...OPEN, state: 'MERGED' } })).cta, { state: 'merged', href: OPEN.url, menu: true });
  assert.deepEqual(headModel(F({ notMergedBack: true })).cta, { state: 'create' });
  assert.equal(headModel(F({ notMergedBack: true, canCreatePr: false })).cta, null);
  assert.deepEqual(headModel(TABLE.workspace[0]).cta, { state: 'view', label: 'View PRs', menu: true, ws: true });
  const ship = headModel({ ...TABLE.workspace[0], canCreatePr: true });
  assert.deepEqual(ship.after.map((b) => [b.id, !!b.primary]), [['ship', true]]);
  assert.equal(headModel(F({ m: M('in-review'), pr: OPEN })).status.line, 'In review', 'In review until the verdict is read');
  assert.equal(headModel(F({ canTry: false })).before.length, 0);
});

test('Watch stopped: the head says Needs you (the route says why); Ask for changes is the row that needs you\'s', () => {
  const h = headModel(TABLE['watch stopped'][0]);
  assert.equal(h.status.line, 'Needs you');
  assert.deepEqual(h.after, []);
  assert.equal(h.cta.state, 'view', 'View PR stays');
});

// Run page restyle run 07 (S16): these five are the row that needs you's (run-needs.mjs cases 2, 9 and 11).
const ROW_IDS = ['fix-conflicts', 'base-pipeline', 'discard-kept', 'apply-kept', 'ask-changes'];
test('S16: headModel emits none of fix-conflicts, base-pipeline, discard-kept, apply-kept or ask-changes', () => {
  const kept = { provisional: false };
  const base = { tone: 'red', label: 'Conflicts in 2 files', files: [], more: 0, canResolve: true };
  const heads = {
    'kept, done': F({ kept }), 'kept, stopped': F({ m: M('stopped'), kept }), 'kept, failed': F({ m: FAILED, kept }),
    'kept with a patch': F({ kept: { ...kept, recovery: { href: '/p', download: 'p.patch' } } }),
    conflicts: TABLE.conflicts[0], 'watch stopped': TABLE['watch stopped'][0],
    'base conflict, no PR': F({ published: { state: 'published', remote: 'origin' }, baseLine: base }),
    'base conflict, PR': F({ m: CONFLICTS, pr: OPEN, prStatus: { watch: { watching: false, status: 'idle' } }, baseLine: { ...base, prOpen: true } }),
    'base conflict, failed': F({ m: FAILED, baseLine: base }),
  };
  for (const [name, f] of Object.entries(heads)) {
    for (const level of ['simple', 'advanced', 'expert']) {
      const h = headModel({ ...f, level });
      assert.deepEqual(ids(h).filter((id) => ROW_IDS.includes(id)), [], `${name} at ${level}`);
      assert.ok([...h.before, ...h.after].every((b) => !b.menu), `${name} at ${level}: no split`);
    }
  }
});

// Run page restyle 10 (C6): headSplit sends the finished run's buttons to the header's group (`bar`) and leaves the
// branch's own to the route (`rest`). Literal heads, deep-frozen: headModel's NONE is shared, so never split its result.
const frozen = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') frozen(v); return Object.freeze(o); };
const HEAD = (over) => frozen({ key: 'k', status: { line: 'Ready to ship' }, before: [], cta: null, after: [], ...over });
const TRY_BTN = { id: 'try', label: 'Try it', group: 'try', title: 'Check out the branch on this machine' };
const NOTE = { id: 'try-note', label: 'Checked out', note: true };
const B = (id, extra = {}) => ({ id, label: id, ...extra });
const split = (head) => {
  const before = JSON.stringify(head);
  const { bar, rest } = headSplit(head);
  assert.equal(JSON.stringify(head), before, 'the input is not changed');
  for (const h of [bar, rest]) {
    assert.equal(h.key, head.key);
    assert.equal(h.status, head.status);
    assert.ok(Array.isArray(h.before) && Array.isArray(h.after), 'before and after are arrays');
  }
  assert.equal(rest.cta, null, 'the route never gets the pull request control');
  return { bar: [ids({ ...bar }), bar.cta], rest: ids(rest), barBefore: bar.before.map((b) => b.id), restBefore: rest.before.map((b) => b.id) };
};
test('run page restyle 10, C6: headSplit sends Try it, the PR control, ship and report to the bar, every other button to the route', () => {
  const create = { state: 'create' };
  let r = split(HEAD({ before: [TRY_BTN, NOTE], cta: create }));
  assert.deepEqual(r.bar, [['try', 'try-note'], create], 'Try it, its note and Create PR');
  assert.deepEqual(r.rest, []);
  r = split(HEAD({ before: [NOTE] }));
  assert.deepEqual(r.bar, [['try-note'], null], 'a lone note (no group) is still the Try it step');
  assert.deepEqual(r.rest, []);
  const view = { state: 'view', href: 'https://github.com/o/r/pull/1', menu: true };
  r = split(HEAD({ before: [B('publish', { minLevel: 'advanced' }), B('base-update', { minLevel: 'advanced' })], cta: view, after: [B('base-terminal')] }));
  assert.deepEqual(r.bar, [[], view], 'only the control');
  assert.deepEqual(r.rest, ['publish', 'base-update', 'base-terminal']);
  r = split(HEAD({ before: [B('discard-folder')], after: [B('apply-folder', { primary: true }), B('report', { title: 'Report this run' })] }));
  assert.deepEqual(r.bar, [['report'], null], 'only Report');
  assert.deepEqual(r.rest, ['discard-folder', 'apply-folder']);
  const ws = { state: 'view', label: 'View PRs', menu: true, ws: true };
  r = split(HEAD({ key: 'workspace', cta: ws, after: [B('ship', { primary: true, icon: 'pr-create' })] }));
  assert.deepEqual(r.bar, [['ship'], ws], "a workspace's View PRs and Create PR");
  assert.deepEqual(r.rest, []);
  r = split(HEAD({ key: 'no-remote', before: [TRY_BTN, B('merge-local')], after: [B('link-remote', { primary: true })] }));
  assert.deepEqual(r.bar, [['try'], null], 'no remote: Try it in the header');
  assert.deepEqual(r.rest, ['merge-local', 'link-remote'], 'How to merge and Link remote stay on the route, in order');
  r = split(HEAD({ key: 'not-merged-back', before: [B('how-to-merge')], cta: create }));
  assert.deepEqual(r.bar, [[], create]);
  assert.deepEqual(r.rest, ['how-to-merge']);
  // Order is kept on both sides.
  r = split(HEAD({ before: [B('publish'), TRY_BTN, B('base-update'), NOTE], after: [B('apply-folder'), B('report'), B('base-terminal'), B('ship')] }));
  assert.deepEqual(r.barBefore, ['try', 'try-note']);
  assert.deepEqual(r.bar[0], ['try', 'try-note', 'report', 'ship']);
  assert.deepEqual(r.restBefore, ['publish', 'base-update']);
  assert.deepEqual(r.rest, ['publish', 'base-update', 'apply-folder', 'base-terminal']);
  // An empty head splits into two empty heads, never undefined lists.
  r = split(HEAD({}));
  assert.deepEqual(r.bar, [[], null]);
  assert.deepEqual(r.rest, []);
});

test('run page restyle 10, C6: headSplit over headModel\'s heads: the header gets Try it and the control, the route the branch', () => {
  const at = (f) => { const { bar, rest } = headSplit(headModel(f)); return [ids(bar), bar.cta && bar.cta.state, ids(rest)]; };
  assert.deepEqual(at(F()), [['try'], 'create', []]);
  assert.deepEqual(at(TABLE['in review'][0]), [['try'], 'view', []]);
  assert.deepEqual(at(F({ notMergedBack: true })), [[], 'create', ['how-to-merge']]);
  assert.deepEqual(at(F({ noRemote: true })), [['try'], null, ['merge-local', 'link-remote']]);
  assert.deepEqual(at(TABLE.failed[0]), [['report'], null, []]);
  assert.deepEqual(at(TABLE.folder[0]), [[], null, ['discard-folder', 'apply-folder']]);
  assert.deepEqual(at(F({ published: PUB, baseLine: BASE_CLEAN })), [['try'], 'create', ['base-update']]);
});

test('head: the In review detail is GitHub verdict only; the checks line stays in the route', () => {
  const at = (status) => headModel(F({ m: M('in-review'), pr: OPEN, prStatus: { status, watch: null } })).status.line;
  assert.equal(at({ label: 'Checks running · 7 of 12 done, 1 skipped' }), 'In review');
  assert.equal(at({ label: 'Checks failing · 2 of 12 failed' }), 'In review');
  assert.equal(at({ label: 'Review required' }), 'In review · waiting for a review');
  assert.equal(at({ label: 'Changes requested' }), 'In review · changes requested');
  assert.equal(at({ label: 'Ready to merge', detail: 'All 14 checks passed' }), 'In review · ready to merge');
  const pr = routeModel(F({ m: M('in-review'), pr: OPEN, prStatus: { checks: { state: 'pending' }, status: { label: 'Checks running · 7 of 12 done' } } }))
    .rows.find((r) => r.kind === 'pr');
  assert.equal(say(pr.second), 'Open · Checks running · 7 of 12 done', "said once: in the route's pull request row, after Open (run 08)");
});

test('head: Merged, Watch stopped and Push leave their detail to the route', () => {
  assert.equal(TABLE.merged[2], 'Merged');
  assert.match(say(routeModel(TABLE.merged[0]).fold.parts), /^Merged into dev/, 'the base is in the route');
  assert.ok(routeModel(F({ push: true })).rows.some((r) => r.kind === 'remote'), 'the Push path says where');
  assert.deepEqual(verdictWords({ label: 'Checks running · 1 of 2 done' }), '');
});

test('head: kept work wins over the run end state (done, stopped, failed); a live run still comes first', () => {
  const kept = { provisional: false };
  for (const m of [M('stopped', { dot: 'dark-grey' }), M('ready')]) {
    const h = headModel(F({ m, kept }));
    assert.equal(h.key, 'kept', m.state);
    assert.equal(h.status.line, 'Needs you · the changes could not be committed', m.state);
    assert.deepEqual(ids(h), [], `${m.state}: Discard and Apply to branch are the row's`);
  }
  const f = headModel(F({ m: FAILED, kept }));
  assert.equal(f.key, 'kept');
  assert.equal(f.status.line, 'Failed · Build · Implementation');
  assert.deepEqual(ids(f), ['report']);
  // The route keeps the kept work's line: the patch and the commands.
  assert.match(say(routeModel(F({ branch: 'feat/x', kept: { ...kept, recovery: { href: '/p', download: 'p.patch' } } })).rows[0].second),
    /^Changes not committed · Download patch · Commit it yourself/);
  assert.equal(headModel(F({ m: M('working'), kept })).key, 'live');
  for (const m of [FAILED, M('stopped')]) {
    assert.deepEqual(ids(headModel(F({ m, mode: 'folder', gitChrome: false, folder: { state: 'pending', total: 14 } }))).filter((x) => x !== 'report'),
      ['discard-folder', 'apply-folder'], m.state);
  }
});

test('head: hostile branch names render as inert text', () => {
  const evil = '<img src=x onerror="globalThis.__pwned=1">';
  const d = doc();
  const acts = d.querySelector('.acts');
  renderHeadButtons(acts, headModel(F({ notMergedBack: true, source: evil })), null, {});
  assert.equal(acts.querySelector('img'), null);
  assert.equal(headModel(F({ base: evil })).status.line, `Ready to ship · not in ${evil} yet`);
});

test('renderHeadButtons: a rebuild keeps the slot in place, so a focused item inside it (the open ▾ menu) keeps focus', () => {
  const d = doc();
  const host = d.querySelector('.acts');
  const slot = d.createElement('div');
  slot.className = 'rd-pr-slot';
  const item = d.createElement('button');
  slot.append(item);
  const folder = (m) => headModel(F({ m, mode: 'folder', gitChrome: false, folder: { state: 'pending', total: 14 } }));
  renderHeadButtons(host, folder(M('ready')), slot, {});
  assert.deepEqual([...host.children].map((c) => c.dataset.head || c.className), ['discard-folder', 'rd-pr-slot', 'apply-folder']);
  item.focus();
  renderHeadButtons(host, folder(FAILED), slot, {});
  assert.deepEqual([...host.children].map((c) => c.dataset.head || c.className), ['discard-folder', 'rd-pr-slot', 'apply-folder', 'report']);
  assert.equal(d.activeElement, item, 'the item in the slot keeps the focus');
  renderHeadButtons(host, headModel(F({ notMergedBack: true })), slot, {});
  assert.deepEqual([...host.children].map((c) => c.dataset.head || c.className), ['how-to-merge', 'rd-pr-slot']);
  assert.equal(d.activeElement, item);
});

test('trackerWatchWords: Watching, Fixing, Resolving conflicts and Watch stopped; null when off or idle without the switch', () => {
  assert.deepEqual(trackerWatchWords({ watching: true, status: 'idle' }), { text: 'Watching', tone: '' });
  // Waiting on a busy checkout shows even where the switch does not live: a fix is due and does not start.
  assert.deepEqual(trackerWatchWords({ watching: true, status: 'watching', reason: 'waiting-checkout' }, { idle: false }), { text: 'Watch waiting', tone: 'bad' });
  assert.deepEqual(trackerWatchWords({ watching: true, status: 'fixing' }), { text: 'Fixing', tone: 'run' });
  assert.deepEqual(trackerWatchWords({ watching: true, status: 'fixing', resolving: true }), { text: 'Resolving conflicts', tone: 'run' });
  assert.deepEqual(trackerWatchWords({ watching: true, status: 'needs-person' }), { text: 'Watch stopped', tone: 'bad' });
  assert.equal(trackerWatchWords({ watching: false, status: 'idle' }), null);
  assert.equal(trackerWatchWords(null), null);
  assert.equal(trackerWatchWords({ watching: true, status: 'idle' }, { idle: false }), null);
  assert.equal(hdPrWatchLabel({ watching: true, status: 'idle' }), '');
});

test('canResolvePr and showsFixConflicts: the ▾ menu\'s rule; the head offers no Fix conflicts (S16)', () => {
  assert.equal(canResolvePr(null), false);
  assert.equal(canResolvePr({ watching: true, status: 'idle' }), false);
  assert.equal(canResolvePr({ watching: true, status: 'fixing' }), false);
  assert.equal(canResolvePr({ watching: false, status: 'idle' }), true);
  assert.equal(canResolvePr({ watching: true, status: 'needs-person' }), true);
  // Issue 1741: a Resolve with Watch off runs a fix too; while it works, Fix conflicts is not offered again.
  for (const status of ['starting', 'fixing', 'publishing']) assert.equal(canResolvePr({ watching: false, status, resolving: true }), false, status);
  for (const w of [null, { watching: true, status: 'idle' }, { watching: false, status: 'idle' }, { watching: true, status: 'needs-person' }]) {
    const h = headModel(F({ m: CONFLICTS, pr: OPEN, prStatus: { watch: w } }));
    assert.equal(h.after.some((b) => b.id === 'fix-conflicts'), false, JSON.stringify(w));
    assert.equal(showsFixConflicts(CONFLICTS, w), canResolvePr(w), JSON.stringify(w));
  }
  const needsPerson = { watching: true, status: 'needs-person' };
  assert.equal(showsFixConflicts(STOPPED_WATCH, needsPerson), false);
  assert.equal(canResolvePr(needsPerson), true);
  assert.equal(showsFixConflicts(CONFLICTS, { watching: false, status: 'idle' }), true);
  assert.deepEqual(['conflicts', 'watch stopped', 'in review'].map((name) => showsFixConflicts(TABLE[name][0].m, TABLE[name][0].prStatus.watch)),
    [true, false, false]);
});

test('prMenuItems: Watch switch at Advanced and Expert only, Fix conflicts when asked, one block per workspace member', () => {
  const noop = () => {};
  const h = { onWatch: noop, onCopy: noop, onOpen: noop, onResolve: noop };
  const one = (p, level) => prMenuItems([{ key: '', name: '', number: 866, url: OPEN.url, open: true, watch: { watching: false }, conflicts: false, ...p }], { level, ...h });
  for (const level of ['advanced', 'expert']) {
    const items = one({}, level);
    assert.equal(items[0].header, 'Pull request #866');
    assert.equal(items.filter((i) => i.switch).length, 1, level);
    assert.equal(items.find((i) => i.switch).label, 'Watch');
  }
  assert.equal(one({}, 'simple').filter((i) => i.switch).length, 0);
  assert.deepEqual(one({}, 'simple').filter((i) => i.label).map((i) => i.label), ['Copy PR link']);
  assert.ok(one({ conflicts: true }, 'simple').some((i) => i.label === 'Fix conflicts'));
  const two = prMenuItems([
    { key: 'a', name: 'app', number: 866, url: OPEN.url, open: true, watch: null },
    { key: 'b', name: 'api', number: 867, url: OPEN.url, open: true, watch: null }], { level: 'expert', ...h });
  assert.deepEqual(two.filter((i) => i.header).map((i) => i.header), ['app · Pull request #866', 'api · Pull request #867']);
  assert.deepEqual(two.filter((i) => /^View PR #/.test(i.label || '')).map((i) => i.label), ['View PR #866', 'View PR #867']);
  assert.equal(two.some((i) => /^Open PR/.test(i.label || '')), false);
  const failed = one({ watch: null, watchFailed: true }, 'advanced').find((i) => i.label === 'Watch unavailable');
  assert.ok(failed && failed.disabled);
  assert.equal(failed.title, "Could not read this pull request's status");
  assert.equal(one({ watch: null, watchFailed: true }, 'simple').some((i) => i.label === 'Watch unavailable'), false);
});

// The row that needs you's Fix conflicts gets its run icon from the page (D21, test/ui-run-overview-page.test.mjs).
test('#1706: the ▾ menu\'s Fix conflicts starts a fix run, so it has the run icon; the terminal ways keep theirs', () => {
  const stopped = { watching: false, status: 'idle' };
  const terminal = headModel(F({ published: PUB, baseLine: { ...BASE_CONFLICTS, prOpen: true } })).after.find((b) => b.id === 'base-terminal');
  assert.equal(terminal.icon, 'terminal');
  const d = doc();
  const host = d.querySelector('.acts');
  renderHeadButtons(host, headModel(F({ published: PUB, baseLine: { ...BASE_CONFLICTS, prOpen: true } })), null, {});
  const painted = host.querySelector('[data-head="base-terminal"]');
  assertNoRunIcon(painted);
  assert.equal(painted.querySelector('svg').getAttribute('width'), '16', 'every other head icon keeps its 16px');
  const items = prMenuItems([{ key: '', name: '', number: 866, url: OPEN.url, open: true, watch: stopped, conflicts: true }], { level: 'expert' });
  assert.deepEqual(items.filter((i) => i.label === 'Fix conflicts').map((i) => i.icon), [RUN_ICON]);
  assert.deepEqual(items.filter((i) => i.icon === RUN_ICON).length, 1, 'no other row of the menu');
});

test('renderHeadButtons: before, the slot, after; rebuilt only on change, and a rebuilt button keeps the focus', () => {
  const d = doc();
  const host = d.querySelector('.acts');
  const slot = d.createElement('div');
  slot.className = 'rd-pr-slot';
  const clicks = [];
  const folder = (m) => headModel(F({ m, mode: 'folder', gitChrome: false, folder: { state: 'pending', total: 14 } }));
  const h = folder(M('ready'));
  renderHeadButtons(host, h, slot, { onHead: (id) => clicks.push(id) });
  assert.deepEqual([...host.children].map((c) => c.dataset.head || c.className), ['discard-folder', 'rd-pr-slot', 'apply-folder']);
  assert.equal(host.querySelectorAll('.btn-primary').length, 1);
  host.querySelector('[data-head="apply-folder"]').click();
  assert.deepEqual(clicks, ['apply-folder']);
  const first = host.querySelector('[data-head="discard-folder"]');
  renderHeadButtons(host, h, slot, {});
  assert.equal(host.querySelector('[data-head="discard-folder"]'), first, 'same buttons: no rebuild');
  first.focus();
  renderHeadButtons(host, folder(FAILED), slot, {});
  assert.notEqual(host.querySelector('[data-head="discard-folder"]'), first);
  assert.equal(d.activeElement, host.querySelector('[data-head="discard-folder"]'));
  renderHeadButtons(host, headModel(F({ m: M('working') })), slot, {});
  assert.equal(host.hidden, true);
});

test('groupHead (one ship flow): Create PR, View PR ▾, View PRs ▾; a partly shipped group keeps Create PR as a head button', () => {
  const pr = (n, o = {}) => ({ key: `p${n}`, name: `Run ${n}`, number: n, url: `u${n}`, open: true, merged: false, ...o });
  assert.deepEqual(groupHead({ state: 'ready', prs: [] }).cta, { state: 'create' });
  assert.deepEqual(groupHead({ state: 'ready', prs: [] }).after, []);
  const partly = groupHead({ state: 'ready', prs: [pr(1)] });
  assert.deepEqual(partly.cta, { state: 'view', href: 'u1', menu: true });
  assert.deepEqual(partly.after.map((b) => [b.id, b.label, !!b.primary]), [['ship', 'Create PR', true]]);
  assert.deepEqual(groupHead({ state: 'in-review', prs: [pr(1), pr(2)] }).cta, { state: 'view', label: 'View PRs', menu: true, ws: true });
  assert.deepEqual(groupHead({ state: 'in-review', prs: [pr(1), pr(2)] }).after, []);
  assert.deepEqual(groupHead({ state: 'merged', prs: [pr(1, { open: false, merged: true })] }).cta, { state: 'merged', href: 'u1', menu: true });
  assert.equal(groupHead({ state: 'working', prs: [] }).cta, null);
});

test('groupHead with stop draws Cancel the rest, Skip with its title, Retry; with owned it draws no Create PR', () => {
  const pr = (n, o = {}) => ({ key: `p${n}`, name: `Run ${n}`, number: n, url: `u${n}`, open: true, merged: false, ...o });
  const stop = { position: 2, title: 'Invites', reason: 'failed', waiting: 2, alsoSkips: ['Billing page', 'Emails'] };
  const three = (h) => h.after.map((b) => [b.id, b.label, !!b.primary, !!b.quiet, b.title || '']);
  // A sequence (owned) with no PR yet: no Create PR, the three answers in the head (the no-PR arm, Δ5).
  const bare = groupHead({ state: 'failed', prs: [], stop, owned: true });
  assert.equal(bare.cta, null);
  assert.deepEqual(three(bare), [['seq-cancel', 'Cancel the rest', false, true, ''],
    ['seq-skip', 'Skip', false, false, 'Skip also leaves out: Billing page, Emails.'], ['seq-retry', 'Retry', true, false, '']]);
  assert.equal(three(groupHead({ state: 'failed', prs: [], stop: { ...stop, alsoSkips: [] }, owned: true }))[1][4], '', 'Skip has no title when it leaves out nothing else');
  // Owned: never a Create PR, ready or not; View PR still shows when a member has one.
  assert.equal(groupHead({ state: 'ready', prs: [], owned: true }).cta, null);
  assert.deepEqual(groupHead({ state: 'ready', prs: [], owned: true }).after, []);
  const shipped = groupHead({ state: 'ready', prs: [pr(1)], owned: true });
  assert.deepEqual(shipped.cta, { state: 'view', href: 'u1', menu: true });
  assert.deepEqual(shipped.after, []);
  assert.deepEqual(three(groupHead({ state: 'failed', prs: [pr(1)], stop, owned: true })).map((b) => b[0]), ['seq-cancel', 'seq-skip', 'seq-retry']);
  // Without stop and owned every other group reads as before.
  assert.deepEqual(groupHead({ state: 'ready', prs: [], stop: null, owned: false }), groupHead({ state: 'ready', prs: [] }));
  assert.deepEqual(groupHead({ state: 'ready', prs: [pr(1)], stop: null, owned: false }), groupHead({ state: 'ready', prs: [pr(1)] }));
  // The quiet one is drawn quiet; the primary in ink.
  const d = new JSDOM('<!doctype html><body><div class="rd-head-acts"></div></body>').window.document;
  const host = d.querySelector('.rd-head-acts');
  renderHeadButtons(host, bare, null, {});
  assert.deepEqual([...host.querySelectorAll('button')].map((b) => [b.dataset.head, b.className]), [['seq-cancel', 'btn btn-quiet rd-head-btn'],
    ['seq-skip', 'btn rd-head-btn'], ['seq-retry', 'btn btn-primary rd-head-btn']]);
  assert.equal(host.querySelector('[data-head="seq-skip"]').title, 'Skip also leaves out: Billing page, Emails.');
});

test('groupHead for a growing sequence (chat flow C15): a growth stop has Cancel the rest, Plan again, Build anyway for open plans; never Skip', () => {
  const three = (h) => h.after.map((b) => [b.id, b.label, !!b.primary, !!b.quiet]);
  const stop = (reason) => ({ position: 1, title: 'Plan accounts', reason, waiting: 0, alsoSkips: [] });
  assert.deepEqual(three(groupHead({ state: 'stopped', prs: [], stop: stop('open-plans'), owned: true, planning: true })), [
    ['seq-cancel', 'Cancel the rest', false, true], ['seq-retry', 'Plan again', false, false], ['seq-build', 'Build anyway', true, false]]);
  for (const reason of ['no-plans', 'too-many', 'refused']) {
    assert.deepEqual(three(groupHead({ state: 'stopped', prs: [], stop: stop(reason), owned: true, planning: true })), [
      ['seq-cancel', 'Cancel the rest', false, true], ['seq-retry', 'Plan again', true, false]], reason);
  }
  // The planning run failed: Retry it, or Cancel the rest. No Skip: nothing waits after it yet.
  assert.deepEqual(three(groupHead({ state: 'failed', prs: [], stop: stop('failed'), owned: true, planning: true })), [
    ['seq-cancel', 'Cancel the rest', false, true], ['seq-retry', 'Retry', true, false]]);
  // A build run's stop reads as any sequence's.
  assert.deepEqual(three(groupHead({ state: 'failed', prs: [], stop: { ...stop('failed'), position: 2 }, owned: true })).map((b) => b[0]),
    ['seq-cancel', 'seq-skip', 'seq-retry']);
});



test('prMenuItems with onWatchAll / onCopyAll: each PR as today, then Watch PRs (Advanced) and Copy PR links', () => {
  const prs = [{ key: 'a', name: 'Run 1', number: 12, url: 'u1', open: true, watch: null },
    { key: 'b', name: 'Run 2', number: 13, url: 'u2', open: true, watch: null, conflicts: true }];
  const noop = () => {};
  const labels = (level, extra = { onWatchAll: noop, onCopyAll: noop }) => prMenuItems(prs, { level, onWatch: noop, onCopy: noop, onOpen: noop, onResolve: noop, ...extra })
    .map((i) => (i.sep ? '—' : i.header || i.label));
  assert.deepEqual(labels('advanced'), ['Run 1 · Pull request #12', 'View PR #12', 'Copy PR link', '—',
    'Run 2 · Pull request #13', 'View PR #13', 'Copy PR link', 'Fix conflicts', '—', 'Watch PRs', 'Copy PR links']);
  assert.deepEqual(labels('basic').slice(-2), ['—', 'Copy PR links']);
  assert.equal(labels('advanced', {}).includes('Copy PR links'), false, 'the workspace menu is unchanged');
});


const PR = (n, state = 'OPEN', repo = 'worca/worka-cc') => ({ state, url: `https://github.com/${repo}/pull/${n}`, number: n });
const FEATURE = (extra = {}) => ({ kind: 'feature', position: 2, total: 3, prev: { label: 'Run 1', href: '#history/w/p1' },
  buildsOn: true, root: 'dev', shipMode: null, prevPrMerged: false, ...extra });
const say = (ps) => ps.map((p) => p.text).join('');
const placeOf = (ps) => ps.map((p) => p.text).join(' ');
const shape = (r) => r && { rows: r.rows.map((x) => [x.kind, x.state, placeOf(x.place), say(x.second)]),
  fold: r.fold ? [r.fold.state, say(r.fold.parts)] : null, current: r.current };
const KEPT = { provisional: false, recovery: { href: '/api/x/recovery-patch', download: 'p.patch' } };
const RUN2 = { branch: 'feat/run-2-command-summaries-helper-job', source: 'feat/command-summaries-in-chat-911', base: 'feat/command-summaries-in-chat-911' };
const WS = (members, m = M('in-review')) => F({ m, canCreatePr: false, workspace: { members } });
const WM = (key, name, extra = {}) => ({ key, name, branch: 'feat/checkout-v2', target: 'main', affected: true, pr: null, prStatus: null, ...extra });
// Run page restyle run 08 (C8): with the PR policy not read yet (no prAuto) a live run's stop says nothing; with no pull
// request yet the landing says "a pull request".
const PR_ROW = (s = 'future', line = '') => ['pr', s, 'Pull request', line];
const LANDS = ['target', 'future', 'dev', 'Lands here when the pull request is merged'];
const LANDS_A = ['target', 'future', 'dev', 'Lands here when a pull request is merged'];

const ROUTE_CASES = {
  '1 no branch yet': [F({ m: M('working'), branch: '' }), { rows: [
    ['branch', 'future', "This run's branch", 'Created when the agents start building'], PR_ROW(), LANDS_A], fold: null, current: -1 }],
  '2 working': [F({ m: M('working', { pulse: true }), branch: 'feat/run-card-where-the-work-is' }), { rows: [
    ['branch', 'working', 'feat/run-card-where-the-work-is', 'Agents are working here'], PR_ROW(), LANDS_A], fold: null, current: 0 }],
  '3 a run in a feature': [F({ m: M('working'), ...RUN2, group: FEATURE() }), { rows: [
    ['branch', 'working', RUN2.branch, 'Builds on Run 1 · agents are working here'],
    PR_ROW(),
    ['target', 'future', 'dev', 'Lands here when the feature ships']], fold: null, current: 0 }],
  '4 PR needs you': [F({ m: M('needs-you', { prNeeds: true }), branch: 'fix/git-sync-fetch-timeout-kills-process-group', pr: PR(912),
    prStatus: { checks: { state: 'failing' }, status: { label: '2 checks failing', tone: 'bad' }, watch: { watching: true, status: 'fixing', activePipelineId: 'p-fix' } } }), { rows: [
    ['branch', 'done', 'fix/git-sync-fetch-timeout-kills-process-group', 'Changes done'],
    ['pr', 'problem', 'worca/worka-cc#912', 'Open · 2 checks failing · Fixing · View fix run'], LANDS], fold: null, current: 1 }],
  '5 PR with reviewers': [F({ m: M('in-review'), branch: 'feat/runs-list-keyboard-select', pr: PR(914),
    prStatus: { checks: { state: 'passing' }, status: { label: 'Review required', detail: '4 checks passed', tone: 'ok' }, watch: null } }), { rows: [
    ['branch', 'done', 'feat/runs-list-keyboard-select', 'Changes done'],
    ['pr', 'review', 'worca/worka-cc#914', 'Open · 4 checks passed · waiting for a review'], LANDS], fold: null, current: 1 }],
  '6 failed, work kept': [F({ m: FAILED, branch: 'feat/run-card-where-the-work-is', kept: KEPT }), { rows: [
    ['branch', 'failed', 'feat/run-card-where-the-work-is', 'Changes not committed · Download patch · Commit it yourself'],
    PR_ROW('future', 'Not opened'), ['target', 'future', 'dev', 'Not merged']], fold: null, current: 0 }],
  '7 same as source': [F({ push: true, source: 'dev' }), { rows: [
    ['branch', 'done', 'dev', 'Committed here on this machine'],
    ['remote', 'future', 'origin/dev', 'Not pushed yet · Push from the button above']], fold: null, current: 0 }],
  '7b not merged back': [F({ notMergedBack: true, source: 'dev', branch: 'feat/x' }), { rows: [
    ['branch', 'done', 'feat/x', 'Changes done'],
    ['branch', 'problem', 'dev', 'Not merged back yet · How to merge from the button above'],
    ['remote', 'future', 'origin/dev', 'Not pushed yet']], fold: null, current: 1 }],
  '7b2 not merged back, saying why': [F({ notMergedBack: true, notMergedWhy: 'the local copy of “Scan” has it checked out', source: 'dev', branch: 'feat/x' }), { rows: [
    ['branch', 'done', 'feat/x', 'Changes done'],
    ['branch', 'problem', 'dev', 'Not merged back: the local copy of “Scan” has it checked out · How to merge from the button above'],
    ['remote', 'future', 'origin/dev', 'Not pushed yet']], fold: null, current: 1 }],
  '7c pushed folds': [F({ push: true, source: 'dev', pushState: { state: 'pushed', remote: 'origin' } }), { rows: [
    ['branch', 'done', 'dev', 'Committed here on this machine'], ['remote', 'done', 'origin/dev', 'Pushed']],
    fold: ['done', 'Pushed to origin/dev'], current: 1 }],
  '8 folder project': [F({ mode: 'folder', gitChrome: false, folder: { state: 'pending', total: 5, dir: '~/Projects/site' } }), { rows: [
    ['folder', 'done', "The run's copy", '5 files changed'],
    ['folder', 'future', '~/Projects/site', 'Ready to apply · Apply or Discard from the button above']], fold: null, current: 0 }],
  '8b folder applied folds': [F({ mode: 'folder', gitChrome: false, folder: { state: 'applied', total: 5, dir: '~/Projects/site' } }), { rows: [
    ['folder', 'done', "The run's copy", '5 files changed'], ['folder', 'done', '~/Projects/site', 'Applied']],
    fold: ['done', 'Applied to ~/Projects/site'], current: 1 }],
  '9 feature shipped stacked': [F({ m: M('in-review'), ...RUN2, pr: PR(916), group: FEATURE({ shipMode: 'stacked' }),
    prStatus: { status: { label: 'Review required', detail: '1 approval needed', tone: '' }, watch: null } }), { rows: [
    ['branch', 'done', RUN2.branch, 'Builds on Run 1'],
    ['pr', 'review', 'worca/worka-cc#916', "Open · 1 approval needed · stacked on Run 1's pull request · waiting for a review"],
    ['target', 'future', 'dev', "Lands here after Run 1's pull request merges"]], fold: null, current: 1 }],
  '10 feature shipped as one PR': [F({ m: M('in-review'), ...RUN2, pr: PR(915), group: FEATURE({ shipMode: 'one' }),
    prStatus: { status: { label: 'Review required', detail: '1 approval needed', tone: '' }, watch: null } }), { rows: [
    ['branch', 'done', RUN2.branch, 'Builds on Run 1'],
    ['pr', 'review', 'worca/worka-cc#915', 'Open · 1 approval needed · carries all 3 runs · waiting for a review'], LANDS], fold: null, current: 1 }],
  '11 workspace': [WS([WM('a', 'api', { pr: PR(41, 'OPEN', 'acme/api'), prStatus: { mergeable: 'CONFLICTING', watch: null } }),
    WM('w', 'web', { pr: PR(88, 'MERGED', 'acme/web') }), WM('d', 'docs', { affected: false })], M('needs-you', { prNeeds: true })), { rows: [
    ['pr', 'problem', 'api feat/checkout-v2 → main', 'Pull request acme/api#41 · conflicts with main'],
    ['pr', 'merged', 'web feat/checkout-v2 → main', 'Pull request acme/web#88 · merged'],
    ['branch', 'future', 'docs', 'No changes in this repository']], fold: null, current: 0 }],
  '12 merged folded': [F({ m: M('merged'), branch: 'feat/run-card-drop-repeated-facts', pr: PR(905, 'MERGED') }), { rows: [
    ['branch', 'done', 'feat/run-card-drop-repeated-facts', 'Changes done'],
    ['pr', 'merged', 'worca/worka-cc#905', 'Merged'], ['target', 'merged', 'dev', 'Merged here']],
    fold: ['merged', 'Merged into dev · worca/worka-cc#905'], current: 2 }],
  '13 PR closed folded': [F({ branch: 'feat/x', pr: PR(901, 'CLOSED') }), { rows: [
    ['branch', 'done', 'feat/x', 'Changes done'],
    ['pr', 'closed', 'worca/worka-cc#901', 'Closed without merging'], ['target', 'future', 'dev', 'Not merged']],
    fold: ['closed', 'worca/worka-cc#901 closed without merging'], current: 1 }],
  '14 workspace, every repository merged': [WS([WM('a', 'api', { pr: PR(41, 'MERGED', 'acme/api') }), WM('w', 'web', { pr: PR(88, 'MERGED', 'acme/web') }),
    WM('d', 'docs', { affected: false })], M('merged')), { rows: [
    ['pr', 'merged', 'api feat/checkout-v2 → main', 'Pull request acme/api#41 · merged'],
    ['pr', 'merged', 'web feat/checkout-v2 → main', 'Pull request acme/web#88 · merged'],
    ['branch', 'future', 'docs', 'No changes in this repository']],
    fold: ['merged', 'Merged in 2 repositories · acme/api#41 · acme/web#88'], current: 1 }],
  'chain run': [F({ m: M('working'), branch: 'feat/c2', source: 'feat/c1', base: 'feat/c1', group: FEATURE({ kind: 'chain', total: 2 }) }), { rows: [
    ['branch', 'working', 'feat/c2', 'Builds on Run 1 · agents are working here'],
    PR_ROW(),
    ['target', 'future', 'dev', 'Lands here when the chain ships']], fold: null, current: 0 }],
  'group still loading': [F({ m: M('merged'), ...RUN2, pr: PR(915, 'MERGED'), groupPending: true }), { rows: [
    ['branch', 'done', RUN2.branch, 'Changes done'],
    ['pr', 'merged', 'worca/worka-cc#915', 'Merged'], ['target', 'merged', 'The base branch', 'Merged here']],
    fold: ['merged', 'Merged into the base branch · worca/worka-cc#915'], current: 2 }],
};

test('route: every mocked case returns its rows, states, status lines, fold and current row', () => {
  // 14 mocked cases + 7b, 7b2, 7c, 8b, the chain run and the group-still-loading case: a dropped case fails here.
  assert.equal(Object.keys(ROUTE_CASES).length, 20);
  for (const [name, [f, want]] of Object.entries(ROUTE_CASES)) assert.deepEqual(shape(routeModel(f)), want, name);
});

// 08-7b: the Verifier's own words left with the old Shaper; a `verify` exemption keeps today's route like any other.
test('route: a run PR-exempt as verify keeps today\'s route', () => {
  assert.equal(shape(routeModel(F({ m: M('working'), branch: 'feat/verify', prExempt: 'verify' }))).rows.length, 3);
  assert.equal(shape(routeModel(F({ m: M('working'), branch: 'feat/x', prExempt: 'round' }))).rows.length, 3);
});

test('route: edge rows — a live workspace, a discarded folder, a failed folder run, a stacked PR with no previous run', () => {
  const live = routeModel(WS([WM('a', 'api'), WM('w', 'web', { branch: '' })], M('working')));
  assert.deepEqual(shape(live).rows.map((r) => r.slice(1)), [['working', 'api feat/checkout-v2', 'The agents are working here'],
    ['working', 'web', 'The agents are working here']]);
  assert.equal(live.fold, null);
  const gone = routeModel(F({ mode: 'folder', gitChrome: false, folder: { state: 'discarded', total: 2, dir: '/p' } }));
  assert.deepEqual(shape(gone).fold, ['closed', 'Discarded, your folder was not changed']);
  assert.equal(gone.rows[1].state, 'closed');
  assert.equal(routeModel(F({ mode: 'folder', gitChrome: false, m: FAILED, folder: { state: 'pending', total: 0 } })).rows[0].state, 'failed');
  const lone = routeModel(F({ m: M('in-review'), ...RUN2, pr: PR(916), group: FEATURE({ shipMode: 'stacked', prev: null, buildsOn: false }) }));
  assert.equal(say(lone.rows[2].second), 'Lands here when the pull request is merged', 'no previous run: no "after Run N"');
});

test('route: hidden for a stopped run without kept work, a waiting run and a project without git; a stopped run with kept work shows', () => {
  assert.equal(routeModel(F({ m: M('stopped') })), null);
  assert.equal(routeModel(F({ m: M('waiting') })), null);
  assert.equal(routeModel(F({ mode: 'none', gitChrome: false })), null);
  assert.equal(shape(routeModel(F({ m: M('stopped'), kept: KEPT, branch: 'feat/x' }))).rows[0][1], 'problem');
});

test('route: a feature run built on Run 1\'s branch never reads "Merged into" that branch; dev is where it lands', () => {
  const prev = 'feat/command-summaries-in-chat-911';
  // Every visible word of the route, parts joined as the DOM joins them (a JSON regex cannot see across parts).
  const texts = (r) => [...r.rows.flatMap((x) => [placeOf(x.place), say(x.second)]), r.fold ? say(r.fold.parts) : ''].join('|');
  const runs = [F({ m: M('merged'), ...RUN2, group: FEATURE() }), F({ m: M('ready'), ...RUN2, group: FEATURE() }),
    F({ m: M('merged'), ...RUN2, pr: PR(915, 'MERGED'), group: FEATURE({ shipMode: 'one' }) }),
    F({ m: M('merged'), ...RUN2, pr: PR(915, 'MERGED'), groupPending: true }),
    // M1: Run 1's History row is missing (archived): whether Run 2 builds on it is unknown, root unknown too.
    F({ m: M('merged'), ...RUN2, pr: PR(915, 'MERGED'), group: FEATURE({ buildsOn: null, root: '' }) }),
    F({ m: M('merged'), ...RUN2, group: FEATURE({ buildsOn: null, root: '' }) })];
  for (const f of runs) {
    const r = routeModel(f);
    assert.ok(!texts(r).includes(prev), `the previous run's branch is nowhere in: ${texts(r)}`);
    const line = (headModel(f).status && headModel(f).status.line) || '';
    assert.ok(!line.includes(prev), `nor in the head line: ${line}`);
  }
  for (const f of runs.slice(0, 3)) assert.equal(routeModel(f).rows.at(-1).place[0].text, 'dev');
  // Negative control: the same run with no group facts at all (the old landing, f.base) does name it, so the check bites.
  const old = routeModel(F({ m: M('merged'), ...RUN2, pr: PR(915, 'MERGED') }));
  assert.ok(texts(old).includes(`Merged into ${prev}`), 'without the group the fold falls back to f.base');
  assert.equal(say(routeModel(F({ m: M('ready'), ...RUN2, group: FEATURE() })).rows[2].second), 'Lands here when the feature ships');
  const shipped = routeModel(F({ m: M('merged'), ...RUN2, pr: PR(915, 'MERGED'), group: FEATURE({ shipMode: 'one' }) }));
  assert.equal(say(shipped.fold.parts), 'Merged into dev · worca/worka-cc#915');
  assert.equal(headModel(F({ m: M('merged'), ...RUN2, pr: PR(915, 'MERGED'), group: FEATURE() })).status.line, 'Merged', 'the route says where');
  // Root unknown (History not loaded): a place word, never the previous run's branch.
  const unknown = routeModel(F({ m: M('ready'), ...RUN2, group: FEATURE({ root: '' }) }));
  assert.equal(placeOf(unknown.rows[2].place), "The feature's base branch");
  assert.equal(landingOf(F({ ...RUN2, group: FEATURE({ root: '' }) })), '');
  assert.equal(landingOf(F({ ...RUN2, group: FEATURE({ buildsOn: null, root: '' }) })), '', 'builds-on unknown: never f.base');
  assert.equal(landingOf(F({ ...RUN2, group: FEATURE({ buildsOn: null }) })), 'dev', 'builds-on unknown: the root is still right');
  // A conflicting stacked PR names its real base (the PR's), the status line's words unchanged.
  const conf = F({ m: CONFLICTS, ...RUN2, pr: PR(916), prStatus: { watch: { watching: false, status: 'idle' } }, group: FEATURE({ shipMode: 'stacked' }) });
  assert.equal(headModel(conf).status.line, `Needs you · conflicts with ${prev}`);
});

test('route: a run sequence member lands in the sequence\'s base, its PR is opened by the sequence, never a Ship card (integration reach)', () => {
  const SEQ = (extra = {}) => FEATURE({ kind: 'sequence', ...extra });
  const prev = 'feat/command-summaries-in-chat-911';
  const ready = routeModel(F({ m: M('ready'), ...RUN2, group: SEQ() }));
  assert.deepEqual(shape(ready).rows.slice(1), [['pr', 'future', 'Pull request', 'Opened by the run sequence'],
    ['target', 'future', 'dev', 'Lands here when the run sequence\'s pull request is merged']]);
  assert.ok(!JSON.stringify(shape(ready)).includes(prev), 'never the previous run\'s branch');
  assert.equal(placeOf(routeModel(F({ m: M('ready'), ...RUN2, group: SEQ({ root: '' }) })).rows[2].place), "The run sequence's base branch");
  const one = routeModel(F({ m: M('in-review'), ...RUN2, pr: PR(920), group: SEQ({ shipMode: 'one' }) }));
  // C8 (#1787): a group's one PR is the link alone, and its line keeps "carries all N runs".
  assert.equal(placeOf(one.rows[1].place), 'worca/worka-cc#920');
  assert.match(say(one.rows[1].second), /carries all 3 runs/);
});

test('route: stacked lands after Run N\'s PR merges, then when its own PR merges', () => {
  const f = (prevPrMerged) => F({ m: M('in-review'), ...RUN2, pr: PR(916), group: FEATURE({ shipMode: 'stacked', prevPrMerged }) });
  assert.equal(say(routeModel(f(false)).rows[2].second), "Lands here after Run 1's pull request merges");
  assert.equal(say(routeModel(f(true)).rows[2].second), 'Lands here when the pull request is merged');
  assert.doesNotMatch(say(routeModel(f(true)).rows[1].second), /stacked on/);
});

test('routeGroupOf: previous run, builds-on, the chain\'s base and ship mode from loaded History rows', () => {
  const members = [{ position: 1, pipelineId: 'p1', href: '#history/w/p1' }, { position: 2, pipelineId: 'p2', href: '#history/w/p2' }, { position: 3, pipelineId: 'p3', href: '' }];
  const home = (kind = 'chain', i = 1, extra = {}) => ({ row: { groupKind: kind, members: members.map((x, j) => (j === i ? { ...x, ...extra } : x)) },
    get member() { return this.row.members[i]; }, position: i + 1, total: 3 });
  const H = (prs = {}) => (id) => ({ p1: { branch: 'feat/command-summaries-in-chat-911', sourceBranch: 'dev', pr: prs.p1 || null },
    p2: { branch: 'feat/run-2', sourceBranch: 'feat/command-summaries-in-chat-911', pr: prs.p2 || null },
    p3: { branch: 'feat/run-3', sourceBranch: 'feat/run-2', pr: prs.p3 || null } })[id] || null;
  const src = 'feat/command-summaries-in-chat-911';
  assert.deepEqual(routeGroupOf(home(), { sourceBranch: src, histOf: H() }), { kind: 'chain', position: 2, total: 3,
    prev: { label: 'Run 1', href: '#history/w/p1' }, buildsOn: true, root: 'dev', shipMode: null, prevPrMerged: false });
  const one = PR(915);
  assert.equal(routeGroupOf(home(), { sourceBranch: src, histOf: H({ p1: one, p2: one, p3: one }) }).shipMode, 'one');
  const g = routeGroupOf(home(), { sourceBranch: src, histOf: H({ p1: PR(914, 'MERGED'), p2: PR(916) }) });
  assert.deepEqual([g.shipMode, g.prevPrMerged], ['stacked', true]);
  assert.equal(routeGroupOf(home(), { sourceBranch: 'dev', histOf: H() }).buildsOn, false, 'a follow-up run starts from the base');
  assert.equal(routeGroupOf(home('chain', 1, { stacks: true }), { sourceBranch: src, histOf: () => null }).buildsOn, true, 'no History: the chain flag');
  assert.equal(routeGroupOf(home('chain', 1, { stacks: true }), { sourceBranch: src, histOf: () => null }).root, '');
  // M1: Run 1 has no History row (archived, or /api/history not answered) and the member carries no chain flag: unknown.
  const only2 = (id) => (id === 'p2' ? H()(id) : null);
  assert.equal(routeGroupOf(home(), { sourceBranch: src, histOf: only2 }).buildsOn, null, 'no previous row, no flag: unknown');
  assert.equal(routeGroupOf(home('chain', 1, { stacks: false }), { sourceBranch: src, histOf: only2 }).buildsOn, false, 'the chain flag decides');
  assert.equal(routeGroupOf(home('user'), { sourceBranch: src, histOf: H() }), null);
  assert.equal(routeGroupOf(home('feature'), { sourceBranch: src, histOf: H() }), null, '08-7b: a Shaper feature is no route group');
  // Chat flow C15: a growing sequence's planning run is no run its build runs start from. Its first build run (member 2)
  // has no previous run and its root is its own source; the second's previous run is "Run 1" (member 2).
  const grown = (i) => ({ row: { groupKind: 'sequence', grow: { state: 'done' }, members: [{ ...members[0], plans: true }, members[1], members[2]] },
    get member() { return this.row.members[i]; }, position: i, total: 2 });
  assert.deepEqual(routeGroupOf(grown(1), { sourceBranch: 'dev', histOf: H() }), { kind: 'sequence', position: 1, total: 2,
    prev: null, buildsOn: false, root: 'dev', shipMode: null, prevPrMerged: false });
  assert.deepEqual(routeGroupOf(grown(2), { sourceBranch: 'feat/run-2', histOf: H() }).prev, { label: 'Run 1', href: '#history/w/p2' });
  assert.equal(routeGroupOf(grown(2), { sourceBranch: 'feat/run-2', histOf: H() }).root, 'feat/command-summaries-in-chat-911', 'the first build run\'s source');
  // A run sequence's member 2+ starts from the run before it (plan 04): it lands in the sequence's source, never in that branch.
  assert.deepEqual(routeGroupOf(home('sequence'), { sourceBranch: src, histOf: H() }), { kind: 'sequence', position: 2, total: 3,
    prev: { label: 'Run 1', href: '#history/w/p1' }, buildsOn: true, root: 'dev', shipMode: null, prevPrMerged: false });
  assert.equal(routeGroupOf(home('chain', 0), { sourceBranch: 'dev', histOf: H() }).root, 'dev');
  assert.equal(routeGroupOf(null), null);
});

test('prRef: owner/repo#N for GitHub, #N elsewhere', () => {
  assert.equal(prRef(PR(912)), 'worca/worka-cc#912');
  assert.equal(prRef({ url: 'https://dev.azure.com/o/p/_git/r/pullrequest/7', number: 7 }), '#7');
  assert.equal(prRef({ url: 'https://dev.azure.com/o/p/_git/r/pullrequest/7', number: null }), '#7', 'a PR opened in this session has no number yet');
  assert.equal(prRef({ url: 'https://bitbucket.org/acme/api/pull-requests/12', number: null }), '#12');
  assert.equal(prRef({ url: 'https://bitbucket.org/acme/api/pull-requests/12/overview', number: null }), '#12');
});

const routeWin = () => new JSDOM('<!doctype html><body><div class="rd-route" hidden></div><div class="rd-route b" hidden></div></body>',
  { url: 'http://localhost/' }).window;

test('route DOM: an ordered list, aria-current on the current row, the full branch in title, copy copies it', () => {
  const win = routeWin();
  const host = win.document.querySelector('.rd-route');
  const copied = [];
  renderRoute(host, routeModel(ROUTE_CASES['4 PR needs you'][0]), { storage: win.localStorage, onCopy: (b, name) => copied.push([b.className, name]) });
  assert.equal(host.hidden, false);
  assert.equal(host.querySelector('.rd-route-label').textContent, 'Where the work is');
  const ol = host.querySelector('ol.rd-route-list');
  assert.equal(ol.children.length, 3);
  const cur = ol.querySelectorAll('li[aria-current="step"]');
  assert.equal(cur.length, 1);
  assert.equal(cur[0], ol.children[1], 'the pull request row is current');
  assert.deepEqual([...ol.querySelectorAll('.rd-route-dot')].map((d) => d.getAttribute('aria-label')), ['Done', 'Needs you', 'Not yet']);
  const name = ol.querySelector('.rd-route-name');
  assert.equal(name.title, 'fix/git-sync-fetch-timeout-kills-process-group');
  const copy = ol.querySelector('button.rd-route-copy');
  assert.equal(copy.getAttribute('aria-label'), 'Copy branch name fix/git-sync-fetch-timeout-kills-process-group');
  copy.click();
  assert.deepEqual(copied, [['btn btn-sm btn-quiet copy-btn btn-icon rd-route-copy', 'fix/git-sync-fetch-timeout-kills-process-group']]);
  assert.equal(ol.querySelectorAll('button.rd-route-copy').length, 1, 'copy only on the run\'s own branch');
  const pr = ol.children[1].querySelector('a.rd-fact-link');
  assert.equal(pr.getAttribute('href'), 'https://github.com/worca/worka-cc/pull/912');
  assert.equal(pr.target, '_blank');
  // The list is named by its visible label.
  assert.equal(ol.getAttribute('aria-labelledby'), host.querySelector('.rd-route-label').id);
  assert.notEqual(host.querySelector('.rd-route-label').id, '');
  // Case 5: the new "With reviewers" word and the blue review circle (D9, D10).
  renderRoute(host, routeModel(ROUTE_CASES['5 PR with reviewers'][0]), { storage: win.localStorage });
  const dots5 = [...host.querySelectorAll('.rd-route-dot')];
  assert.deepEqual(dots5.map((d) => d.getAttribute('aria-label')), ['Done', 'With reviewers', 'Not yet']);
  assert.ok(dots5[1].classList.contains('is-review'));
  // Hidden case.
  renderRoute(host, routeModel(F({ m: M('stopped') })), { storage: win.localStorage });
  assert.equal(host.hidden, true);
  assert.equal(host.children.length, 0);
});

test('route DOM: an end state folds; Show route opens the rows, keeps focus, and is remembered for the next run', () => {
  const win = routeWin();
  const store = win.localStorage;
  const [a, b] = win.document.querySelectorAll('.rd-route');
  renderRoute(a, routeModel(ROUTE_CASES['12 merged folded'][0]), { storage: store });
  assert.equal(a.querySelector('ol'), null);
  assert.equal(a.querySelector('.rd-route-fold').textContent, 'Merged into dev · worca/worka-cc#905');
  const t = a.querySelector('button.rd-route-toggle');
  assert.equal(t.textContent, 'Show route');
  assert.equal(t.getAttribute('aria-expanded'), 'false');
  t.focus();
  t.click();
  assert.equal(a.querySelectorAll('ol.rd-route-list > li').length, 3);
  assert.equal(win.document.activeElement, a.querySelector('button.rd-route-toggle'), 'the rebuilt toggle keeps focus');
  assert.equal(a.querySelector('button.rd-route-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(store.getItem(ROUTE_OPEN_KEY), '1');
  assert.equal(routeOpenWanted(store), true);
  // Another run's page reads the same choice.
  renderRoute(b, routeModel(ROUTE_CASES['13 PR closed folded'][0]), { storage: store });
  assert.equal(b.querySelectorAll('ol.rd-route-list > li').length, 3);
  b.querySelector('button.rd-route-toggle').click();
  assert.equal(store.getItem(ROUTE_OPEN_KEY), '0');
  assert.ok(b.querySelector('.rd-route-fold'));
  // A route in progress has no toggle, whatever the choice.
  setRouteOpen(false, store);
  renderRoute(a, routeModel(ROUTE_CASES['2 working'][0]), { storage: store });
  assert.equal(a.querySelector('.rd-route-toggle'), null);
  assert.ok(a.querySelector('ol'));
});

test('route DOM: every control the facts rows had sits in a route row\'s second line', () => {
  const win = routeWin();
  const host = win.document.querySelector('.rd-route');
  const calls = [];
  const h = { storage: win.localStorage, onCommit: () => calls.push('commit'), onWatch: (el) => calls.push(`watch:${el.textContent}`),
    fixRunHref: (pid) => `#history/w/${pid}`, onFixRun: (e, pid) => calls.push(`fix:${pid}`) };
  const second = (el) => assert.ok(el && el.closest('.rd-route-second'), `${el && el.textContent} is in a second line`);
  // Download patch, Commit it yourself.
  renderRoute(host, routeModel(F({ m: FAILED, branch: 'feat/x', kept: KEPT })), h);
  const patch = host.querySelector('a.rd-fact-link[download="p.patch"]');
  assert.equal(patch.textContent, 'Download patch'); second(patch);
  const commit = host.querySelector('button.rd-fact-act');
  assert.equal(commit.textContent, 'Commit it yourself'); second(commit);
  commit.click();
  // Checks label/detail (prSecond), Watching ▾ at Advanced, View fix run.
  renderRoute(host, routeModel(F({ m: M('in-review'), branch: 'feat/x', pr: PR(914), level: 'advanced',
    prStatus: { checks: { state: 'failing' }, status: { label: 'Review required', detail: '2 checks failing', tone: 'bad' }, watch: { watching: true, status: 'idle' } } })), h);
  const checks = [...host.querySelectorAll('.rd-fact-tx.is-bad')].find((x) => x.textContent === '2 checks failing'); second(checks);
  const watch = host.querySelector('button.rd-fact-watch');
  assert.match(watch.textContent, /Watching/); second(watch);
  watch.click();
  renderRoute(host, routeModel(F({ m: M('in-review'), branch: 'feat/x', pr: PR(914), level: 'advanced',
    prStatus: { watch: { watching: true, status: 'fixing', activePipelineId: 'p-fix' } } })), h);
  const fix = [...host.querySelectorAll('a.rd-fact-link')].find((x) => x.textContent === 'View fix run');
  assert.equal(fix.getAttribute('href'), '#history/w/p-fix'); second(fix);
  fix.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  // Below Advanced the Watch words are plain text, no menu.
  renderRoute(host, routeModel(F({ m: M('in-review'), branch: 'feat/x', pr: PR(914), level: 'simple',
    prStatus: { watch: { watching: true, status: 'fixing', activePipelineId: 'p-fix' } } })), h);
  assert.equal(host.querySelector('button.rd-fact-watch'), null);
  // resolveError on its own line. A stopped watch's way on is the row that needs you's Ask for changes (run 07): no line.
  renderRoute(host, routeModel(F({ m: STOPPED_WATCH, branch: 'feat/x', pr: PR(866),
    prStatus: { watch: { watching: true, status: 'needs-person' }, resolveError: 'Could not merge dev in' } })), h);
  const lines = [...host.querySelectorAll('.rd-route-second .is-line')].map((x) => x.textContent);
  assert.deepEqual(lines, ['Could not merge dev in']);
  for (const x of host.querySelectorAll('.rd-route-second .is-line')) second(x);
  assert.deepEqual(calls, ['commit', 'watch:Watching', 'fix:p-fix']);
});

test('route DOM: hostile branch, member and PR text renders as inert text', () => {
  const win = routeWin();
  const host = win.document.querySelector('.rd-route');
  const evil = '<img src=x onerror=alert(1)>';
  renderRoute(host, routeModel(WS([WM('a', evil, { branch: evil, pr: PR(41, 'OPEN', 'acme/api'), prStatus: { status: { label: evil } } })])), { storage: win.localStorage });
  renderRoute(win.document.querySelectorAll('.rd-route')[1], routeModel(F({ m: M('working'), branch: evil })), { storage: win.localStorage });
  assert.equal(win.document.querySelector('img'), null);
  assert.match(win.document.body.textContent, /<img src=x/);
});

test('route DOM: the remote row draws the remote icon; focus keys are unique across workspace rows', () => {
  const win = routeWin();
  const [a, b] = win.document.querySelectorAll('.rd-route');
  renderRoute(a, routeModel(ROUTE_CASES['7 same as source'][0]), { storage: win.localStorage });
  const want = icon(win.document, 'remote', 11, 'ic rd-route-ic').innerHTML;
  assert.equal(a.querySelectorAll('.rd-route-dot')[1].querySelector('.rd-route-ic').innerHTML, want);
  const st = { watch: { watching: true, status: 'idle' } };
  renderRoute(b, routeModel({ ...WS([WM('a', 'api', { pr: PR(41, 'OPEN', 'acme/api'), prStatus: st }),
    WM('w', 'web', { pr: PR(88, 'OPEN', 'acme/web'), prStatus: st })], M('in-review')), level: 'advanced' }), { storage: win.localStorage });
  const keys = [...b.querySelectorAll('[data-route]')].map((x) => x.dataset.route);
  assert.deepEqual(keys, ['watch-0', 'watch-1'], 'one Watching ▾ per member row, each with its own key');
  // Two hosts, two label ids.
  assert.notEqual(a.querySelector('.rd-route-label').id, b.querySelector('.rd-route-label').id);
});

test('route: Show route falls back to memory only when the store throws', () => {
  const broken = { getItem() { throw new Error('private'); }, setItem() { throw new Error('private'); } };
  setRouteOpen(true, broken);
  assert.equal(routeOpenWanted(broken), true);
  setRouteOpen(false, broken);
  assert.equal(routeOpenWanted(broken), false);
  setRouteOpen(true, broken);                       // the memo now says open: a working store must not read it
  const store = new Map();
  const ok = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  assert.equal(routeOpenWanted(ok), false, 'a fresh store reads folded');
  setRouteOpen(false, broken);
});

test('route CSS: 20px circles, an ellipsis on mono names, sentence-case 12px --ink-2 label, the copied tick', () => {
  const css = readStyleCss();
  assert.match(css, /\.rd-route-dot\{[^}]*width:20px;height:20px;/);
  assert.match(css, /\.rd-route-name\{[^}]*text-overflow:ellipsis;/);
  assert.match(css, /\.rd-route-row\.is-linked::before\{background:var\(--green\);\}/);
  assert.match(css, /\.rd-route\[hidden\]\{display:none;\}/);
  assert.match(css, /\.rd-route-label\{font-size:var\(--fs-meta\);color:var\(--ink-2\);\}/);
  assert.match(css, /\.rd-route-second\{[^}]*overflow-wrap:anywhere;/);
  // the copied tick is the shared copy button's (copy-button.mjs, design-system.md › Copy button)
  assert.match(css, /\.copy-btn:is\(\.copied,\.copy-miss\) \.ico-copy\{display:none;\}/);
  assert.match(css, /\.copy-btn\.copied \.ico-check\{display:inline-flex;color:var\(--green-ink\);\}/);
  assert.doesNotMatch(css, /\.rd-route[^{]*\{[^}]*text-transform:uppercase/);
  // Split needles, so the removed-symbol grep (Testing) finds no line in this file either.
  assert.doesNotMatch(css, new RegExp(['\\.rd-' + 'track', '\\.rd-page-' + 'branch'].join('|')), 'the tracker and the Branch chip are gone');
});

test('CSS: fact labels never wrap', () => {
  const css = readStyleCss();
  assert.match(css, /^\.rd-kv-k\{[^}]*white-space:nowrap;/m);
});

test('a project with no remote: no Create PR, the head offers Link remote and How to merge, the route says what is missing', () => {
  const f = F({ noRemote: true, canCreatePr: false });
  const h = headModel(f);
  assert.equal(h.key, 'no-remote');
  assert.equal(h.cta, null);
  assert.deepEqual(ids(h), ['try', 'merge-local', 'link-remote']);
  assert.equal(h.status.line, 'Ready to ship · not in dev yet');
  const pr = routeModel(f).rows.find((r) => r.kind === 'pr');
  assert.match(JSON.stringify(pr), /Needs a git remote/);
});

test('a mock run never reads as ready to ship', () => {
  assert.equal(headModel(F({ mock: true })).status.line, 'Mock run · no model was called');
  assert.equal(headModel(F({ mock: true, noRemote: true, canCreatePr: false })).status.line, 'Mock run · no model was called');
});

test('renderHeadButtons: a busy item is aria-disabled and runs nothing; Open is a new-tab link; a note is status text', () => {
  const d = doc();
  const host = d.querySelector('.acts');
  const clicks = [];
  renderHeadButtons(host, headModel(TRY({ busy: 'start' })), null, { onHead: (id) => clicks.push(id) });
  const wait = host.querySelector('[data-head="try-wait"]');
  assert.equal(wait.tagName, 'BUTTON');
  assert.equal(wait.getAttribute('aria-disabled'), 'true');
  assert.equal(wait.disabled, false, 'aria-disabled, never disabled: it keeps the focus');
  wait.click();
  assert.deepEqual(clicks, [], 'a busy button runs nothing');
  renderHeadButtons(host, headModel(TRY({ actions: AM({ instances: [LIVE('ready')] }) })), null, { onHead: (id) => clicks.push(id) });
  const open = host.querySelector('[data-head="try-open"]');
  assert.equal(open.tagName, 'A');
  assert.equal(open.getAttribute('href'), 'http://localhost:4417');
  assert.equal(open.target, '_blank');
  assert.equal(open.rel, 'noopener noreferrer');
  open.dispatchEvent(new d.defaultView.Event('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(clicks, [], 'the link opens itself; onHead is not called');
  host.querySelector('[data-head="try-stop"]').click();
  assert.deepEqual(clicks, ['try-stop']);
  renderHeadButtons(host, headModel(TRY({ checkout: CO({ status: 'failed', exitCode: 1 }) })), null, {});
  const note = host.querySelector('[data-head="try-note"]');
  assert.equal(note.tagName, 'SPAN');
  assert.equal(note.getAttribute('role'), 'status');
  assert.ok(note.classList.contains('rd-head-note') && note.classList.contains('is-bad'));
  assert.equal(note.textContent, 'Setup failed (exit 1)');
});

test('renderHeadButtons: the focus follows the Try it step from Try it to its progress to Start', () => {
  const d = doc();
  const host = d.querySelector('.acts');
  renderHeadButtons(host, headModel(F({ tryIt: { checkout: null, actions: null, busy: '' } })), null, {});
  host.querySelector('[data-head="try"]').focus();
  renderHeadButtons(host, headModel(F({ tryIt: { checkout: null, actions: null, busy: 'checkout' } })), null, {});
  assert.equal(d.activeElement.dataset.head, 'try-wait', 'the rebuilt step keeps the focus (data-head-group)');
  renderHeadButtons(host, headModel(TRY()), null, {});
  assert.equal(d.activeElement.dataset.head, 'try-start');
});

test('renderHeadButtons: a step that ends as a note alone hands the focus to the head\'s first control, never <body>', () => {
  const d = doc();
  const host = d.querySelector('.acts');
  const slot = d.createElement('div');
  slot.className = 'rd-pr-slot';
  const pr = d.createElement('button');
  pr.className = 'pr-cta';
  slot.append(pr);
  renderHeadButtons(host, headModel(TRY({ checkout: CO({ status: 'running' }) }, { level: 'simple' })), slot, {});
  host.querySelector('[data-head="try-wait"]').focus();
  renderHeadButtons(host, headModel(TRY({ checkout: CO({ status: 'failed', exitCode: 1 }) }, { level: 'simple' })), slot, {});
  assert.ok(host.querySelector('[data-head="try-note"]'));
  assert.equal(d.activeElement, pr, 'Setup failed is a note: the PR control takes the focus');
  pr.focus();
  renderHeadButtons(host, headModel(TRY({ checkout: CO({ status: 'running' }) }, { level: 'simple' })), slot, {});
  assert.equal(d.activeElement, pr, 'a focused control that was not rebuilt keeps the focus');
});

test('s7: a locked after-button with a tip is wrapped in .rd-tip-host, described by its tooltip, with no title', () => {
  const d = doc();
  const host = d.querySelector('.acts');
  const why = 'Waiting for you to confirm R-ux-2';
  // No head model sets a tip on an after-button today: a hand-built model pins renderHeadButtons' own branch.
  const model = (tip) => ({ cta: null, before: [], after: [{ id: 'ship', label: 'Create 2 PRs', ...(tip ? { disabled: true, quiet: true, tip } : {}) }] });
  renderHeadButtons(host, model(why), null);
  const btn = host.querySelector('[data-head="ship"]');
  assert.ok(btn.disabled);
  assert.equal(btn.getAttribute('title'), null);
  const wrap = btn.parentElement;
  assert.ok(wrap.matches('span.rd-tip-host'), wrap.outerHTML);
  assert.equal(wrap.parentElement, host);
  const tips = host.querySelectorAll('.rd-tip');
  assert.equal(tips.length, 1);
  assert.equal(tips[0].parentElement, wrap);
  assert.equal(tips[0].getAttribute('role'), 'tooltip');
  assert.equal(tips[0].textContent, why);
  assert.ok(tips[0].id);
  assert.equal(btn.getAttribute('aria-describedby'), tips[0].id);
  renderHeadButtons(host, model(null), null);
  assert.equal(host.querySelectorAll('.rd-tip, .rd-tip-host').length, 0, 'unlocked: no tip left');
  assert.equal(host.querySelector('[data-head="ship"]').getAttribute('aria-describedby'), null);
});

test('s7: the tip is styled with existing tokens, hidden at rest, shown on the host\'s hover, with no motion', () => {
  const css = readFileSync(new URL('../ui/public/runs/running-detail-bar.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }))
    .filter((r) => /\.rd-tip(?![\w-])|\.rd-tip-host/.test(r.sel));
  assert.ok(rules.length, 'running-detail-bar.css styles .rd-tip');
  const all = rules.map((r) => r.body).join(';');
  const rest = rules.filter((r) => /(^|[\s,])\.rd-tip$/.test(r.sel)).map((r) => r.body).join(';');
  assert.match(rest, /display:\s*none/);
  assert.match(rest, /bottom:\s*calc\(100% \+ 8px\)/, 'drawn above the button');
  for (const token of ['var(--ink)', 'var(--on-ink)', 'var(--r-sm)']) assert.ok(rest.includes(token), token);
  assert.ok(rules.some((r) => /:hover/.test(r.sel) && /display:\s*block/.test(r.body)), 'shown on hover');
  assert.doesNotMatch(all, /transition|animation/);
  assert.doesNotMatch(all, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'no new colour');
});

// --- issue 1692: the branch's facts and buttons live in the route ------------------------------------------------

const PUB = { state: 'published', remote: 'origin' };
const BASE_CONFLICTS = { tone: 'red', label: 'Conflicts in 2 files', when: 'checked just now', files: ['a.js', 'b.js'], more: 1, canResolve: true };
const BASE_CLEAN = { tone: 'blue', label: 'dev is 3 commits ahead, merges cleanly', files: [], more: 0, canUpdate: true };
const BASE_ERROR = { tone: 'amber', label: 'Could not check against dev', files: [], more: 0, recheck: true };
const words = (parts) => parts.map((p) => p.text).join('');
const branchOf = (f) => routeModel({ branch: 'feat/x', ...f }).rows[0];

test('1692 head: the branch buttons join the one group, the primary last', () => {
  const rows = [
    ['not published', F({ published: { state: 'unpublished', remote: '' } }), ['try', 'publish'], 'create'],
    ['local commits not pushed', F({ published: { state: 'moved', remote: 'origin' } }), ['try', 'publish'], 'create'],
    ['published and current', F({ published: PUB }), ['try'], 'create'],
    ['the base moved on', F({ published: PUB, baseLine: BASE_CLEAN }), ['try', 'base-update'], 'create'],
    ['the check failed', F({ published: PUB, baseLine: BASE_ERROR }), ['try', 'base-recheck'], 'create'],
    // The row that needs you offers the fix (case 11): Create PR steps aside, Try it stays.
    ['conflicts, no pull request', F({ published: PUB, baseLine: BASE_CONFLICTS }), ['try'], null],
    ['conflicts at Simple: the head stays whole', F({ level: 'simple', published: PUB, baseLine: BASE_CONFLICTS }), ['try'], 'create'],
    ['an open pull request with conflicts', F({ m: CONFLICTS, pr: OPEN, prStatus: { watch: { watching: false, status: 'idle' } }, published: PUB,
      baseLine: { ...BASE_CONFLICTS, prOpen: true } }), ['try'], 'view'],
    ['an open pull request a watch is fixing', F({ m: CONFLICTS, pr: OPEN, prStatus: { watch: { watching: true, status: 'fixing' } }, published: PUB,
      baseLine: { ...BASE_CONFLICTS, prOpen: true } }), ['try', 'base-terminal'], 'view'],
  ];
  for (const [name, f, want, cta] of rows) {
    const h = headModel(f);
    assert.deepEqual(ids(h), want, name);
    assert.equal(h.cta ? h.cta.state : null, cta, `${name}: the pull request control`);
  }
  assert.equal(headModel(F({ published: { state: 'unpublished' } })).before[1].label, 'Publish');
  assert.equal(headModel(F({ published: { state: 'moved' } })).before[1].label, 'Push changes');
  assert.equal(headModel(F({ baseLine: BASE_CLEAN })).before[1].label, 'Update');
  // Every branch button is Advanced and up, as it was under the title.
  for (const b of [...headModel(F({ published: { state: 'unpublished' }, baseLine: BASE_CLEAN })).before.slice(1),
    headModel(F({ m: FAILED, baseLine: BASE_CONFLICTS })).after.find((x) => x.id === 'base-terminal')]) {
    assert.equal(b.minLevel, 'advanced', b.id);
  }
});

// Run 07 (S16): the head keeps Fix in terminal only where the row that needs you does not carry it in its menu.
test('1692 head: Fix in terminal stays in the head exactly where the row does not offer it', () => {
  const base = (prOpen) => ({ ...BASE_CONFLICTS, prOpen });
  const pr = (m, watch) => F({ m, pr: OPEN, prStatus: { watch }, published: PUB, baseLine: base(true) });
  const present = {
    'watch fixing': pr(CONFLICTS, { watching: true, status: 'fixing' }),
    'watch idle': pr(CONFLICTS, { watching: true, status: 'idle' }),
    'watch unread': pr(CONFLICTS, null),
    'watch stopped': pr(STOPPED_WATCH, { watching: true, status: 'needs-person' }),
    'PR not reported conflicting': pr(M('in-review'), { watching: false, status: 'idle' }),
    'a failed run with a PR': F({ m: FAILED, pr: OPEN, prStatus: {}, baseLine: base(true) }),
    'a failed run, no PR': F({ m: FAILED, baseLine: base(false) }),
    'a stopped run, no PR': F({ m: M('stopped'), baseLine: base(false) }),
  };
  for (const [name, f] of Object.entries(present)) {
    const h = headModel(f);
    assert.equal(h.after.filter((b) => b.id === 'base-terminal').length, 1, name);
    assert.equal(h.after.find((b) => b.id === 'base-terminal').minLevel, 'advanced', name);
  }
  assert.deepEqual(ids(headModel(present['a failed run, no PR'])), ['report', 'base-terminal'], 'after Report');
  const absent = {
    'a conflicts head whose watch can resolve': pr(CONFLICTS, { watching: false, status: 'idle' }),
    "a done run's no-PR conflict": F({ published: PUB, baseLine: base(false) }),
  };
  for (const [name, f] of Object.entries(absent)) assert.equal(ids(headModel(f)).includes('base-terminal'), false, name);
  for (const [name, f] of Object.entries({ ...present, ...absent })) {
    assert.equal(ids(headModel({ ...f, level: 'simple' })).includes('base-terminal'), false, `${name} at Simple`);
  }
});

test('1692 head: never on a live run, a workspace, kept work or a folder copy', () => {
  const facts = { published: { state: 'unpublished' }, baseLine: BASE_CONFLICTS };
  for (const [name, f] of [['live', F({ m: M('working'), ...facts })], ['workspace', F({ workspace: { members: [] }, ...facts })],
    ['kept', F({ kept: { provisional: false }, ...facts })], ['folder', F({ mode: 'folder', gitChrome: false, folder: { state: 'pending', total: 1 }, ...facts })]]) {
    assert.equal(ids(headModel(f)).some((id) => id === 'publish' || id.startsWith('base-')), false, name);
  }
});

test('1692 route: the branch row says where it is published; the base check is lines of the row that waits', () => {
  assert.equal(words(branchOf(F({ published: PUB })).second), 'Changes done · published to origin');
  assert.equal(words(branchOf(F({ published: { state: 'unpublished', remote: '' } })).second), 'Changes done · not published');
  assert.equal(words(branchOf(F({ published: { state: 'moved', remote: 'up' } })).second), 'Changes done · published to up');
  assert.equal(words(branchOf(F()).second), 'Changes done', 'not known: nothing said');

  const row = branchOf(F({ published: PUB, baseLine: { ...BASE_CONFLICTS, msg: { text: 'Could not open the terminal: no', err: true } } }));
  assert.equal(row.state, 'problem', 'conflicts make the branch row the one that waits');
  assert.deepEqual(row.second.filter((p) => p.line).map((p) => [p.kind, p.text, p.tone || '']),
    [['check', 'Conflicts in 2 files', 'red'], ['text', 'Could not open the terminal: no', 'bad'], ['file', 'a.js', ''], ['file', 'b.js', ''], ['file', '…and 1 more', '']]);
  assert.equal(row.second.find((p) => p.kind === 'check').title, 'checked just now');
  assert.equal(branchOf(F({ baseLine: BASE_CLEAN })).state, 'done', 'a base that merges cleanly is no problem');
  const noPr = routeModel(F({ branch: 'feat/x', baseLine: BASE_CONFLICTS }));
  assert.equal(noPr.current, 0);
  assert.equal(words(noPr.rows[1].second), 'Opens once the conflicts are resolved');
  assert.equal(words(routeModel(F({ branch: 'feat/x' })).rows[1].second), 'Not opened yet');

  // An open pull request owns the check: its row carries the lines, the branch row none.
  const withPr = routeModel(F({ branch: 'feat/x', m: CONFLICTS, pr: OPEN, prStatus: {}, published: PUB, baseLine: { ...BASE_CONFLICTS, prOpen: true } }));
  assert.deepEqual(withPr.rows.map((r) => r.second.filter((p) => p.kind === 'check').length), [0, 1, 0]);
  assert.equal(withPr.rows[0].state, 'done');
  assert.equal(withPr.current, 1);
});

test('1692 render: the check line and its files; a split button; the group ends the current row and goes home again', () => {
  const d = doc();
  d.body.innerHTML = '<div class="home"><div class="acts"><div class="slot"></div></div></div><div class="route"></div>';
  const [home, acts, slot, host] = ['.home', '.acts', '.slot', '.route'].map((s) => d.querySelector(s));
  const calls = [];
  const h = { onHead: (id) => calls.push(id), onHeadMenu: (b, anchor, main) => calls.push(['menu', b.id, anchor.dataset.head, main.dataset.head]),
    storage: { getItem: () => null, setItem() {} }, acts, actsHome: home };
  const f = F({ branch: 'feat/x', published: PUB, baseLine: BASE_CONFLICTS });
  // The head draws no split since run 07 (S16): a hand-built head keeps renderHeadButtons' split pins until run 08 drops it.
  const split = { ...headModel(f), after: [{ id: 'base-pipeline', label: 'Fix conflicts', minLevel: 'advanced', icon: RUN_ICON, primary: true,
    title: 'Merge the base branch into this branch in a fix run', menu: [{ id: 'base-terminal', label: 'Fix in terminal', icon: 'terminal' }] }] };
  renderHeadButtons(acts, split, slot, h);
  renderRoute(host, routeModel(f), h);

  const row = host.querySelector('.rd-route-row[aria-current="step"]');
  assert.equal(acts.parentNode, row, 'the group ends the current row');
  assert.equal(row.className, 'rd-route-row is-problem has-acts');
  const check = row.querySelector('.rd-route-second > .rd-route-check');
  assert.deepEqual([check.textContent, check.className, check.title], ['Conflicts in 2 files', 'rd-route-check hd-base-pill tone-red is-line', 'checked just now']);
  assert.deepEqual([...row.querySelectorAll('.rd-route-second > .rd-route-file')].map((x) => [x.textContent, x.className]),
    [['a.js', 'rd-route-file mono is-line'], ['b.js', 'rd-route-file mono is-line'], ['…and 1 more', 'rd-route-file mono is-line']]);

  const splitEl = acts.querySelector('.btn-split.rd-head-split');
  const [main, more] = splitEl.children;
  assert.deepEqual([main.dataset.head, main.textContent, main.className, splitEl.dataset.minLevel], ['base-pipeline', 'Fix conflicts', 'btn btn-primary rd-head-btn', 'advanced']);
  assert.deepEqual([more.dataset.head, more.getAttribute('aria-haspopup'), more.getAttribute('aria-label'), more.classList.contains('btn-primary')],
    ['base-pipeline-more', 'menu', 'More ways: Fix conflicts', true]);
  main.click(); more.click();
  assert.deepEqual(calls, ['base-pipeline', ['menu', 'base-pipeline', 'base-pipeline-more', 'base-pipeline']]);

  // A rebuild of the route (another model) keeps the same group node, on the new current row.
  const clean = F({ branch: 'feat/x', published: PUB, baseLine: BASE_CLEAN });
  renderHeadButtons(acts, headModel(clean), slot, h);
  renderRoute(host, routeModel(clean), h);
  assert.equal(d.querySelector('.acts'), acts);
  assert.equal(acts.parentNode, host.querySelector('.rd-route-row[aria-current="step"]'));
  assert.equal(host.querySelectorAll('.has-acts').length, 1);
  // A folded end state: the group ends the one line.
  const merged = F({ branch: 'feat/x', m: M('merged', { dot: 'violet' }), pr: { ...OPEN, state: 'MERGED' } });
  renderHeadButtons(acts, headModel(merged), slot, h);
  acts.hidden = false;
  renderRoute(host, routeModel(merged), h);
  assert.equal(acts.parentNode, host.querySelector('.rd-route-fold'));
  // No route, or nothing to show: back in the card's head.
  renderRoute(host, null, h);
  assert.equal(acts.parentNode, home);
  renderRoute(host, routeModel(clean), h);
  assert.equal(acts.parentNode.classList.contains('rd-route-row'), true);
  acts.hidden = true;
  renderRoute(host, routeModel(clean), h);
  assert.equal(acts.parentNode, home, 'a hidden group never takes a row');
  assert.equal(host.querySelectorAll('.has-acts').length, 0);
});

// ── Run page restyle run 08 (C8): the route on the run pages ─────────────────────────────────────────────────────────
// The PR stop reads the run's PR policy (`f.prAuto`: undefined before the answer, null with no saved decision) and its
// outcome (`f.prOutcome`, pr-auto-view.mjs prAutoOutcome).
const PA = (extra = {}) => ({ open: 'ready', source: { open: 'default' }, ...extra });
const FEAT = (open = 'default', extra = {}) => ({ source: { open }, ...extra });
const stopOf = (f) => prStopLine(f, routeEnds(f));
const LIVE_F = (extra = {}) => F({ m: M('working'), branch: 'feat/x', ...extra });
const DONE_F = (extra = {}) => F({ m: M('ready'), branch: 'feat/x', ...extra });

test('prStopLine: a finished none run with a skipped outcome reads "Not opened by this run · Worca default"', () => {
  const skipped = { status: 'skipped', reason: 'Nothing to ship' };
  assert.deepEqual(stopOf(DONE_F({ prAuto: PA({ open: 'none', outcome: skipped }), prOutcome: skipped })), { text: 'Not opened by this run · Worca default', tone: '' });
  // Rule 5, live and finished alike: the words never change when the run settles as skipped; `none` shows no outcome.
  assert.deepEqual(stopOf(LIVE_F({ prAuto: PA({ open: 'none' }) })), { text: 'Not opened by this run · Worca default', tone: '' });
  assert.deepEqual(stopOf(DONE_F({ prAuto: PA({ open: 'none', source: { open: 'project' } }) })), { text: 'Not opened by this run · Project setting', tone: '' });
});

test('prStopLine rule 1: a run whose work goes no further, or that is merged, reads "Not opened"', () => {
  assert.deepEqual(stopOf(DONE_F({ kept: KEPT, prAuto: PA() })), { text: 'Not opened', tone: '' }, 'a done run with kept work');
  assert.deepEqual(stopOf(DONE_F({ m: FAILED, prAuto: PA({ open: 'none' }) })), { text: 'Not opened', tone: '' });
  assert.deepEqual(stopOf(DONE_F({ m: M('merged'), prAuto: PA() })), { text: 'Not opened', tone: '' });
});

test('prStopLine rules 2 and 3: an unread policy says nothing while live; no saved decision keeps today\'s words', () => {
  assert.deepEqual(stopOf(LIVE_F()), { text: '', tone: '' }, 'undefined while live: never "Opens when the changes are done"');
  assert.deepEqual(stopOf(DONE_F()), { text: 'Not opened yet', tone: '' }, 'undefined when finished: today\'s words');
  assert.deepEqual(stopOf(LIVE_F({ prAuto: null })), { text: 'Opens when the changes are done', tone: '' }, 'null: today\'s words');
  assert.deepEqual(stopOf(DONE_F({ prAuto: null, prInput: 'PENDING' })), { text: 'Opening', tone: '' });
  assert.deepEqual(stopOf(DONE_F({ prAuto: null, noRemote: true })), { text: 'Needs a git remote', tone: '' });
  assert.deepEqual(stopOf(DONE_F({ prAuto: null, canCreatePr: false })), { text: 'Not opened', tone: '' });
  assert.deepEqual(stopOf(LIVE_F({ prAuto: null, group: FEATURE() })), { text: "Opens from the feature's Ship card once all 3 runs are done", tone: '' });
});

test('prStopLine rule 4: an exempt run says why, before rule 5 (every exempt run is open: none)', () => {
  assert.deepEqual(stopOf(LIVE_F({ prAuto: PA({ open: 'none', exempt: 'round' }) })),
    { text: "A requirements round's work goes into its feature, not a PR of its own", tone: '' });
});

test('prStopLine rule 6: a run sequence member is opened by the sequence; a chain member and a one-PR project run go on', () => {
  // Merge (M3 × #1787): a run sequence has no Ship card; its runs open no PR of their own (plan 04 C11).
  const SEQ = () => FEATURE({ kind: 'sequence' });
  for (const prAuto of [undefined, null, PA({ open: 'draft', source: { open: 'project' } })]) {
    assert.deepEqual(stopOf(LIVE_F({ prAuto, group: SEQ() })), { text: 'Opened by the run sequence', tone: '' }, `live, prAuto ${JSON.stringify(prAuto)}`);
    assert.deepEqual(stopOf(DONE_F({ prAuto, group: SEQ() })), { text: 'Opened by the run sequence', tone: '' }, `ready, prAuto ${JSON.stringify(prAuto)}`);
  }
  const waiting = { status: 'waiting', reason: PR_SEQUENCE_WAITING };
  assert.deepEqual(stopOf(DONE_F({ prAuto: PA({ outcome: waiting }), prOutcome: waiting, group: SEQ() })), { text: 'Opened by the run sequence', tone: '' });
  // Rule 1 comes first: a sequence member whose work goes no further reads "Not opened".
  assert.deepEqual(stopOf(DONE_F({ m: FAILED, prAuto: PA(), group: SEQ() })), { text: 'Not opened', tone: '' });
  assert.deepEqual(stopOf(DONE_F({ kept: KEPT, prAuto: null, group: SEQ() })), { text: 'Not opened', tone: '' });
  // A chain member and a plain project run whose pr.slices is one open their own PR when they finish: rule 7's words.
  assert.deepEqual(stopOf(LIVE_F({ prAuto: PA({ open: 'draft' }), group: FEATURE({ kind: 'chain' }) })),
    { text: 'Opens as a draft when the changes are done · Worca default', tone: '' });
  assert.deepEqual(stopOf(LIVE_F({ prAuto: PA({ slices: 'one' }) })), { text: 'Opens when the changes are done · Worca default', tone: '' });
  // A policy saved by the old Shaper (a `feature` key) reads as the run's own: its Ship card left with it (M5).
  assert.deepEqual(stopOf(LIVE_F({ prAuto: PA({ slices: 'one', feature: FEAT('project') }) })),
    { text: 'Opens when the changes are done · Worca default', tone: '' });
});

test('prStopLine rules 7 and 8: the policy while live, the outcome once finished', () => {
  assert.deepEqual(stopOf(LIVE_F({ prAuto: PA({ open: 'draft' }) })), { text: 'Opens as a draft when the changes are done · Worca default', tone: '' });
  assert.deepEqual(stopOf(LIVE_F({ prAuto: PA() })), { text: 'Opens when the changes are done · Worca default', tone: '' });
  const out = (status, reason = 'gh is not signed in') => DONE_F({ prAuto: PA({ outcome: { status, reason } }), prOutcome: { status, reason } });
  assert.deepEqual(stopOf(out('failed')), { text: 'Not opened: gh is not signed in', tone: 'bad' });
  assert.deepEqual(stopOf(out('skipped', 'no changes')), { text: 'Not opened: no changes', tone: '' });
  assert.deepEqual(stopOf(out('held')), { text: 'Waiting for the requirements to be marked', tone: '' });
  assert.deepEqual(stopOf(out('waiting', PR_SEQUENCE_WAITING)), { text: PR_SEQUENCE_WAITING, tone: '' }, 'a waiting outcome says its reason');
  // Only the run sequence's waiting reason is worded: an old Shaper slice's (stored before M5) names a feature that is
  // gone, so it, and a waiting outcome with no reason, read today's words.
  const OLD_SLICE = 'This slice opens no PR of its own: the feature opens one pull request when every slice is done.';
  assert.deepEqual(stopOf(out('waiting', OLD_SLICE)), { text: 'Not opened yet', tone: '' }, 'an old Shaper slice\'s reason');
  assert.deepEqual(stopOf(out('waiting', '')), { text: 'Not opened yet', tone: '' });
  assert.deepEqual(stopOf(out('opened')), { text: 'Not opened yet', tone: '' }, 'any other outcome: today\'s words');
  // The outcome before PENDING: a live run that just ended has no History row yet.
  assert.deepEqual(stopOf({ ...out('failed'), prInput: 'PENDING' }), { text: 'Not opened: gh is not signed in', tone: 'bad' });
  assert.deepEqual(stopOf(DONE_F({ prAuto: PA(), prInput: 'PENDING' })), { text: 'Opening', tone: '' });
});

test('route, run 08 words: the branch, a parked run, the PR link alone, its conflict, Merged, and the landing', () => {
  const r = (f) => shape(routeModel(f));
  assert.deepEqual(r(LIVE_F()).rows[0], ['branch', 'working', 'feat/x', 'Agents are working here']);
  assert.deepEqual(r(LIVE_F({ ...RUN2, group: FEATURE() })).rows[0], ['branch', 'working', RUN2.branch, 'Builds on Run 1 · agents are working here']);
  const parked = routeModel(LIVE_F({ m: M('paused') }));
  assert.deepEqual(shape(parked).rows[0], ['branch', 'paused', 'feat/x', 'Agents pick up here when it resumes']);
  assert.equal(parked.current, 0, 'the parked branch row is current');
  assert.equal(parked.rows[0].pulse, undefined, 'a parked row does not pulse');
  assert.deepEqual(r(DONE_F({ published: { state: 'published', remote: 'origin' } })).rows[0],
    ['branch', 'done', 'feat/x', 'Changes done · published to origin']);
  assert.deepEqual(r(DONE_F({ ...RUN2, group: FEATURE() })).rows[0], ['branch', 'done', RUN2.branch, 'Builds on Run 1']);
  assert.deepEqual(r(DONE_F({ m: FAILED })).rows[0], ['branch', 'failed', 'feat/x', "This run's branch"], 'a failed run keeps its words');
  assert.deepEqual(r(DONE_F()).rows.at(-1), ['target', 'future', 'dev', 'Lands here when a pull request is merged'], 'no PR yet: a pull request');
  // An open PR: the link alone; Open, the checks line, then GitHub's verdict.
  const open = DONE_F({ m: M('in-review'), pr: PR(1712), prStatus: { checks: { state: 'passing' }, status: { label: 'Review required', detail: 'checks passing', tone: 'ok' }, watch: null } });
  assert.deepEqual(r(open).rows.slice(1), [['pr', 'review', 'worca/worka-cc#1712', 'Open · checks passing · waiting for a review'], LANDS]);
  // Conflicting: "conflicts with {base}" in the bad tone, in place of the verdict word.
  const conf = routeModel(DONE_F({ m: CONFLICTS, pr: PR(1712), base: 'main',
    prStatus: { mergeable: 'CONFLICTING', status: { label: 'Merge conflicts', tone: 'bad' }, watch: null } }));
  assert.equal(say(conf.rows[1].second), 'Open · conflicts with main');
  assert.equal(conf.rows[1].second.at(-1).tone, 'bad');
  // Merged: the violet state, "Merged".
  assert.deepEqual(r(DONE_F({ m: M('merged'), pr: PR(1546, 'MERGED') })).rows[1], ['pr', 'merged', 'worca/worka-cc#1546', 'Merged']);
  // A group's one PR: the link alone, and its line keeps "carries all N runs".
  const oneShip = DONE_F({ m: M('in-review'), ...RUN2, pr: PR(915), group: FEATURE({ shipMode: 'one' }),
    prStatus: { status: { label: 'Review required', detail: '1 approval needed', tone: '' }, watch: null } });
  assert.deepEqual(r(oneShip).rows[1], ['pr', 'review', 'worca/worka-cc#915', 'Open · 1 approval needed · carries all 3 runs · waiting for a review']);
  // No PR: the stop reads the policy.
  assert.deepEqual(r(LIVE_F({ prAuto: PA({ open: 'none' }) })).rows[1], ['pr', 'future', 'Pull request', 'Not opened by this run · Worca default']);
});

test('route DOM, run pages: fold false draws no toggle and no label, labelEl names the list, iconSize sizes the stop icons', () => {
  const win = routeWin();
  const store = win.localStorage;
  setRouteOpen(false, store);
  const host = win.document.querySelector('.rd-route');
  const title = win.document.createElement('h2');
  win.document.body.append(title);
  const id = routeLabelId(host);
  assert.match(id, /^rd-route-label-\d+$/);
  assert.equal(routeLabelId(host), id, 'assigned once');
  title.id = id;
  renderRoute(host, routeModel(ROUTE_CASES['12 merged folded'][0]), { storage: store, fold: false, labelEl: title, iconSize: 14 });
  assert.equal(host.querySelector('.rd-route-toggle'), null, 'no Show route');
  assert.equal(host.querySelector('.rd-route-label'), null, 'no route label: the card\'s title names it');
  assert.equal(host.querySelector('.rd-route-fold'), null);
  assert.equal(host.querySelectorAll('ol.rd-route-list > li').length, 3, 'every row of a merged run');
  assert.equal(host.querySelector('ol').getAttribute('aria-labelledby'), id);
  assert.ok([...host.querySelectorAll('.rd-route-dot > .ic')].every((ic) => ic.style.width === '14px' && ic.style.height === '14px'));
  // The feature page passes none: the fold and the 11px icons as today.
  const b = win.document.querySelector('.rd-route.b');
  renderRoute(b, routeModel(ROUTE_CASES['12 merged folded'][0]), { storage: store });
  assert.ok(b.querySelector('.rd-route-toggle'));
  assert.equal(b.querySelector('.rd-route-dot > .ic').style.width, '11px');
  assert.equal(b.querySelector('.rd-route-label').id, routeLabelId(b));
  // A parked branch: its word.
  renderRoute(host, routeModel(LIVE_F({ m: M('paused') })), { storage: store, fold: false, labelEl: title, iconSize: 14 });
  assert.equal(host.querySelector('.rd-route-dot').getAttribute('aria-label'), 'Paused');
  assert.ok(host.querySelector('.rd-route-dot').classList.contains('is-paused'));
});

test('groupHead with words: the group card\'s labels, same verbs; End here when nothing waits; old callers unchanged', () => {
  const stop = (waiting) => ({ position: 3, title: 'Heading', reason: 'failed', waiting, alsoSkips: [] });
  const words = { cancel: 'Cancel runs 4 and 5', skip: 'Skip run 3', retry: 'Retry run 3', endHere: 'End here' };
  const rows = (h) => h.after.map((b) => [b.id, b.label, !!b.primary, !!b.quiet]);
  assert.deepEqual(rows(groupHead({ state: 'failed', prs: [], stop: stop(2), owned: true, words })), [
    ['seq-cancel', 'Cancel runs 4 and 5', false, true], ['seq-skip', 'Skip run 3', false, false], ['seq-retry', 'Retry run 3', true, false]]);
  assert.deepEqual(rows(groupHead({ state: 'failed', prs: [], stop: stop(0), owned: true, words: { ...words, retry: 'Retry run 5' } })), [
    ['seq-skip', 'End here', false, true], ['seq-retry', 'Retry run 5', true, false]]);
  assert.deepEqual(rows(groupHead({ state: 'failed', prs: [], stop: stop(0), owned: true })).map((r) => r[1]), ['Cancel the rest', 'Skip', 'Retry'], 'without words, the old copy');
});

test('mergeBackWhy: why a merge back was refused, in words, naming the run whose local copy holds the branch', () => {
  const W = (kind, holder = '') => mergeBackWhy({ kind }, { holder });
  assert.equal(W('in-use', 'Workspace scan: any engine'), 'the local copy of “Workspace scan: any engine” has it checked out');
  assert.equal(W('in-use'), 'it is checked out in another folder');
  assert.equal(W('dirty', 'Workspace scan'), 'the local copy of “Workspace scan” has uncommitted changes');
  assert.equal(W('dirty'), 'it has uncommitted changes');
  assert.equal(W('diverged'), 'it has new commits since the run started');
  assert.equal(W('missing'), 'it no longer exists');
  assert.equal(W('commit-failed'), "the run's last changes were not committed");
  assert.equal(W('not-done'), 'the run did not finish');
  assert.equal(W('failed'), 'the fast-forward failed');
  assert.equal(mergeBackWhy(null), '');
});
