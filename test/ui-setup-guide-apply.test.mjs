// test/ui-setup-guide-apply.test.mjs
// ui/public/setup-assistant/step-review.mjs and screen-apply.mjs — the setup guide's Review step and its Applying and
// Ready screens in jsdom (boards 12–14, 20, 44, 46–49, 51–53, 55, 56): the review rows and their marks, the role-test
// switch, the apply rows and their foots, the ready screen and Finish per entry, and Share. Ported from the old dialog's
// rows (test/ui-setup-assistant.test.mjs, line numbers in each name's comment) with the new markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { pressEscape, discardPrompt } from './helpers/popups.mjs';
import { NO_CHANGES_LINE, TEAM_MATCHES_LINE, TEAM_GONE_LINE } from '../ui/public/setup-assistant/answers.mjs';
import {
  open, reply, deferred, settle, applyLimit, netServer, PROVIDERS, PROXY_ON, CATALOG, STEPS3, TEAM_NONE, COPILOT_ROUTES, UNREACHABLE,
} from './helpers/setup-guide-rig.mjs';

const APPLY = { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) };
const KEPT_LINE = 'What ran before the failed step stays saved.';
const REFUSED_LINE = 'A refused step is not an error: the rest is saved.';
const LOST = 'Worca lost track of this setup. Check the rows, then go back to review.';
const READY = { missing: [] };
const NO_PROVIDER = { missing: ['provider'] };
const readyDeps = (result) => ({ finishSetup: async () => result });

const reviewRows = (h) => h.$$('.sg-review tbody tr');
const applyRows = (h) => h.$$('ul.sg-apply li.sg-row');
const frame = (h, extra) => h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', ...extra });
/** The foot's primary buttons (exactly one on every screen). */
const primaries = (h) => h.$$('.sg-foot .btn-primary');
/** A re-run's change, applied, then the job's done frame: Ready once finishSetup answered. */
async function applyToReady(h) {
  await applyLimit(h);
  frame(h, { done: true, ok: true });
  await h.settle();
}

// ── Review ──

// :944
test('re-run: saved values in the fields, only changed rows on Review, nothing changed offers Finish', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    await h.nav('review');
    assert.equal(h.$('table.sg-review'), null, 'no row to show');
    assert.equal(h.$('.sg-review-empty').textContent, NO_CHANGES_LINE);
    assert.equal(h.next().disabled, false);
    assert.equal(h.status().textContent, NO_CHANGES_LINE);
    assert.equal(h.next().textContent, 'Finish');
    await h.nav('prefs');
    assert.equal(h.field('work.pipelineCostLimitUsd').value, '5');
    await h.type('work.pipelineCostLimitUsd', '7');
    await h.nav('review');
    const rows = reviewRows(h);
    assert.deepEqual(rows.map((r) => r.dataset.step), ['prefs']);
    assert.equal(rows[0].querySelector('.sg-review-name').textContent, 'Preferences');
    assert.match(rows[0].querySelector('.sg-review-value').textContent, /\$7 per run/);
    assert.match(rows[0].querySelector('.sg-review-line').textContent, /^Agents run in Local/);
    assert.equal(rows[0].querySelector('.sg-review-marks .badge.amber').textContent, 'Changed');
    assert.equal(rows[0].querySelector('.badge.green'), null);
    assert.equal(h.$('.sg-review-empty'), null);
    assert.equal(h.next().textContent, 'Apply');
    await h.click(rows[0].querySelector('button.sg-change'));
    assert.equal(h.step(), 'prefs');
    assert.equal(h.title(), 'Set how you want to work');
  } finally { h.close(); }
});

// :965
test('fix: nothing changed on Review offers Finish, which posts nothing and closes without an apply', async () => {
  const h = await open({ entry: 'fix', step: 'network' });
  try {
    await h.nav('review');
    assert.equal(h.$('.sg-review-empty').textContent, NO_CHANGES_LINE);
    assert.equal(h.next().textContent, 'Finish'); assert.equal(h.next().disabled, false);
    assert.equal(h.status().textContent, NO_CHANGES_LINE);
    await h.click('.sg-primary');
    assert.equal(h.step(), 'ready');
    await h.click('.sg-finish');
    assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.closeInfos, [{ applied: false, next: undefined, readyShown: true }]);
    assert.deepEqual(h.writes(), []);
  } finally { h.close(); }
});

// :979
test('a first start with nothing to apply ends on Finish, without a POST', async () => {
  const h = await open();
  try {
    await h.nav('review');
    assert.deepEqual(reviewRows(h).map((r) => r.dataset.step), ['network', 'harness', 'models', 'roles', 'prefs'], 'a first start shows every row');
    assert.equal(h.$$('.sg-review .badge.amber').length, 0, 'nothing changed');
    assert.equal(h.$('.sg-review-empty'), null, 'a first start has no empty line');
    assert.equal(h.next().textContent, 'Finish');
    assert.equal(h.status().textContent, 'Nothing to change: your current setup already works.');
    await h.click('.sg-primary');
    assert.deepEqual(h.closes, [], 'Finish paints the ready screen first');
    assert.equal(h.step(), 'ready');
    await h.click('.sg-finish');
    assert.deepEqual(h.closes, ['done']);
    assert.equal(h.applies().length, 0);
  } finally { h.close(); }
});

// :1034
test('the role-test switch sits on Review, only with changed roles, and its value rides the apply body', async () => {
  const h = await open({ entry: 'rerun', routes: APPLY });
  try {
    await h.nav('roles');
    assert.equal(h.$('.sg-test-roles'), null, 'not on the Roles step');
    await h.nav('review');
    assert.equal(h.$('.sg-test-roles'), null, 'no changed roles: no tests to run, no switch');
    h.state().answers.models.askModel = { model: 'claude-haiku-5-5' };   // a Chat model alone is not tested
    await h.nav('review');
    assert.equal(h.$('.sg-test-roles'), null);
    h.state().answers.models.modelRoles.claude = { deep: { model: 'claude-opus-5-5' } };
    await h.nav('review');
    const sw = h.$('.sg-test-roles');
    assert.equal(sw.checked, true, 'on by default');
    assert.equal(sw.closest('label').textContent, 'Test models after applying');
    assert.equal(h.$('.sg-review-test-hint').textContent, 'One short call per role, once everything is saved.');
    await h.toggle('.sg-test-roles');
    assert.equal(h.state().answers.models.testRoles, false);
    await h.nav('prefs'); await h.nav('review');
    assert.equal(h.$('.sg-test-roles').checked, false, 'the switch paints the answer: off stays off');
    await h.click('.sg-primary');
    assert.equal(h.applies()[0].body.models.testRoles, false);
  } finally { h.close(); }
});

test('Review: Saved marks: the Network row after its save on Continue, and the Models row after a Copilot plan or host saved ahead', async () => {
  await checkRows([
    { name: 'Network saved on Continue: Saved, not Changed, shown on a fix entry too', run: async () => {
      const net = netServer({ proxy: PROXY_ON });
      const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: net.routes });
      try {
        await h.type('network.networkProxy.port', '3128');
        await h.click('.sg-test');
        await h.click('.sg-primary');
        await net.done(h);
        await h.nav('review');
        const rows = reviewRows(h);
        assert.deepEqual(rows.map((r) => r.dataset.step), ['network'], 'an unchanged but saved row shows on every entry');
        assert.equal(rows[0].querySelector('.badge.green').textContent, 'Saved');
        assert.equal(rows[0].querySelector('.badge.amber'), null);
        assert.match(rows[0].querySelector('.sg-review-value').textContent, /Corporate proxy, proxy\.acme\.example:3128/);
        assert.equal(h.next().textContent, 'Finish');
        await h.nav('network');                                         // changed again after its save: Changed, never Saved
        await h.type('network.networkProxy.port', '3129');
        await h.nav('review');
        const again = h.$('.sg-review tr[data-step="network"]');
        assert.equal(again.querySelector('.badge.amber').textContent, 'Changed');
        assert.equal(again.querySelector('.badge.green'), null);
      } finally { h.close(); }
    } },
    { name: 'a Copilot host saved at Sign in: the Models row reads Saved', run: async () => {
      const st = { copilot: { ...PROVIDERS.copilot } };
      const routes = {
        ...COPILOT_ROUTES(),
        '/api/providers': () => reply({ ...PROVIDERS, copilot: { ...st.copilot } }),
        '/api/providers/copilot': (o) => {
          st.copilot = { ...st.copilot, accountType: o.body.accountType, enterpriseHost: o.body.enterpriseHost, githubHost: o.body.enterpriseHost, connected: false, login: null };
          return reply({ ...PROVIDERS, copilot: { ...st.copilot } });
        },
      };
      const h = await open({ entry: 'fix', step: 'models', routes });
      try {
        if (h.$('.sg-cp-plan')) await h.click('.sg-cp-plan');
        await h.click('.sg-copilot .sg-cp-plans button[data-value="ghe-com"]');
        await h.type('access.copilot.enterpriseHost', 'acme.ghe.com');
        await h.click('.sg-cp-signin');
        await h.click('.mv-cp-cancel');
        await h.nav('review');
        const row = h.$('.sg-review tr[data-step="models"]');
        assert.ok(row, 'the Models row shows on a fix entry: it was saved ahead');
        assert.equal(row.querySelector('.badge.green').textContent, 'Saved');
        assert.equal(row.querySelector('.badge.amber'), null);
      } finally { h.close(); }
    } },
  ]);
});

// :2477
test('AC-5.7: entry team opens on Review, lists only changed rows and writes nothing before Apply', async () => {
  const team = { file: { found: false }, homes: [{ home: 'acme/gateway', hash: 'bbbb', unmapped: [], values: { work: { totalCostLimitUsd: 40 } }, keys: ['work.totalCostLimitUsd'] }] };
  const h = await open({ entry: 'team', step: 'review', teamHome: 'acme/gateway', team, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: [] }, 202) } });
  try {
    const rows = reviewRows(h);
    assert.deepEqual(rows.map((r) => r.dataset.step), ['prefs']);
    assert.equal(rows[0].querySelector('.badge.amber').textContent, 'Changed');
    assert.equal(rows[0].querySelector('.badge.team').textContent, 'Team');
    assert.equal(h.next().textContent, 'Apply');
    assert.deepEqual(h.writes(), []);                 // no POST /api/settings, no POST /api/setup/apply
    await h.click('.sg-primary');
    assert.deepEqual(h.writes().map((w) => w.url), ['/api/setup/apply']);
    assert.deepEqual(h.writes()[0].body.work, { totalCostLimitUsd: 40 });
    assert.equal(h.writes()[0].body.network, undefined);
  } finally { h.close(); }
});

// :2494
test('AC-5.7: entry team with nothing differing says it already matches and offers an enabled Finish', async () => {
  const team = { file: { found: false }, homes: [{ home: 'acme/gateway', hash: 'cccc', unmapped: [], values: { work: { pipelineCostLimitUsd: 5 } }, keys: ['work.pipelineCostLimitUsd'] }] };
  const h = await open({ entry: 'team', step: 'review', teamHome: 'acme/gateway', team });
  try {
    assert.equal(reviewRows(h).length, 0);
    assert.equal(h.$('.sg-review-empty').textContent, TEAM_MATCHES_LINE);
    assert.equal(h.next().textContent, 'Finish'); assert.equal(h.next().disabled, false);
    await h.click('.sg-primary');
    await h.click('.sg-finish');
    assert.deepEqual(h.closes, ['done']);
    assert.deepEqual(h.writes(), []);
  } finally { h.close(); }
});

// :2535
test('entry team with a vanished home says so and offers an enabled Finish', async () => {
  const h = await open({ entry: 'team', step: 'review', teamHome: 'acme/gone', team: TEAM_NONE });
  try {
    assert.equal(h.$('.sg-review-empty').textContent, TEAM_GONE_LINE);
    assert.equal(h.next().textContent, 'Finish'); assert.equal(h.next().disabled, false);
    await h.click('.sg-primary');
    await h.click('.sg-finish');
    assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.writes(), []);
  } finally { h.close(); }
});

// ── Applying ──

// :696
test('Applying rows: one per step, a spinner on the first unfinished one, frames fill them; Retry / Back to review / Close; ok goes to Ready', async () => {
  await checkRows([
    { name: 'three steps, running then waiting; a frame marks Done and moves the spinner; done ok → Ready → Finish', run: async () => {
      const h = await open({ entry: 'rerun', routes: APPLY });
      try {
        await applyLimit(h);
        assert.equal(h.step(), 'apply');
        assert.equal(h.title(), 'Applying your setup');
        assert.equal(h.sub(), 'Your settings are saved first. Then each step runs in order.');
        let rows = applyRows(h);
        assert.equal(rows.length, 3);
        assert.deepEqual(rows.map((r) => r.querySelector('.sg-row-name').textContent), ['Proxy', 'Copilot', 'Deep thinking']);
        assert.equal(rows[0].dataset.state, 'running');
        assert.ok(rows[0].querySelector('.mk-phase-spin'));
        assert.match(rows[0].textContent, /Working…/);
        assert.deepEqual(rows.slice(1).map((r) => r.dataset.state), ['pending', 'pending']);
        assert.ok(rows[1].querySelector('.mk-phase-dot'));
        assert.deepEqual(h.footButtons(), [], 'no button while it runs');
        assert.equal(h.status().textContent, 'Working…');
        frame(h, { result: { id: 'proxy-swap', state: 'ok', line: 'Saved. New connections use it now.' } });
        rows = applyRows(h);
        assert.equal(rows[0].querySelector('.badge.green').textContent, 'Done');
        assert.equal(rows[0].querySelector('.sg-row-line').textContent, 'Saved. New connections use it now.');
        assert.equal(rows[1].dataset.state, 'running');
        frame(h, { done: true, ok: true });
        assert.deepEqual(h.footButtons(), [], 'no button while finishSetup is asked');
        await h.settle();
        assert.equal(h.step(), 'ready');
        assert.equal(h.title(), 'Worca is ready');
        await h.click('.sg-finish');
        assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: undefined, readyShown: true });
        assert.equal(h.doc.getElementById('setup-modal'), null);
      } finally { h.close(); }
    } },
    { name: 'a failed step with retry: Close, the kept line and Retry, which posts the kept body with fromStep; retry null → Back to review', run: async () => {
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': (_o, n) => reply({ id: `stp_${n}`, steps: STEPS3 }, 202) } });
      try {
        await applyLimit(h);
        frame(h, { result: { id: 'proxy-swap', state: 'ok', line: 'Saved.' } });
        frame(h, { result: { id: 'copilot-signin', state: 'failed', line: 'Sign-in failed.' } });
        frame(h, { result: { id: 'role-test.deep', state: 'skipped', line: 'Not run.' } });
        frame(h, { done: true, ok: false, retry: 'copilot-signin' });
        await h.settle();
        assert.equal(h.step(), 'apply', 'a failed job stays on Applying');
        assert.equal(h.title(), 'Setup stopped');
        assert.deepEqual(applyRows(h).map((r) => r.querySelector('.badge').textContent), ['Done', 'Failed', 'Skipped']);
        assert.equal(h.$('ul.sg-apply li[data-step="copilot-signin"] .badge.red').textContent, 'Failed');
        assert.equal(h.$('ul.sg-apply li[data-step="copilot-signin"] .sg-row-line').textContent, 'Sign-in failed.');
        assert.equal(h.$('ul.sg-apply li[data-step="role-test.deep"] .badge.grey').textContent, 'Skipped');
        assert.deepEqual(h.footButtons(), ['Close', 'Retry']);
        assert.equal(h.status().textContent, KEPT_LINE);
        await h.click('.sg-retry');
        assert.deepEqual(h.applies()[1].body, { work: { pipelineCostLimitUsd: 7 }, fromStep: 'copilot-signin' });
        frame(h, { done: true, ok: false, retry: null });
        await h.settle();
        assert.equal(h.$('.sg-back-review'), null, 'the old job id is ignored');
      } finally { h.close(); }
      const g = await open({ entry: 'rerun', routes: APPLY });
      try {
        await applyLimit(g);
        frame(g, { done: true, ok: false, retry: null });
        await g.settle();
        assert.deepEqual(g.footButtons(), ['Close', 'Back to review']);
        assert.equal(g.title(), 'Setup stopped', 'a job that ended without finishing');
        await g.click('.sg-back-review');
        assert.equal(g.step(), 'review');
        assert.equal(g.title(), 'Check your choices and apply them');
      } finally { g.close(); }
    } },
    { name: 'frames that beat the 202 are replayed for their id only', run: async () => {
      const held = deferred();
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': () => held.promise } });
      try {
        await applyLimit(h);
        frame(h, { result: { id: 'proxy-swap', state: 'ok', line: 'early line' } });
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_other', result: { id: 'role-test.deep', state: 'failed', line: 'other job' } });
        held.resolve(reply({ id: 'stp_1', steps: STEPS3 }, 202)); await settle();
        assert.equal(h.step(), 'apply');
        assert.match(h.$('ul.sg-apply li[data-step="proxy-swap"]').textContent, /early line/);
        assert.doesNotMatch(h.$('ul.sg-apply').textContent, /other job/);
        assert.equal(h.$('ul.sg-apply li[data-step="copilot-signin"]').dataset.state, 'running', 'the spinner moved past the early row');
        frame(h, { done: true, ok: true });
        await h.settle();
        const settingsReads = h.log.filter((c) => c.url === '/api/settings').length;
        assert.equal(h.step(), 'ready');
        await h.click('.sg-back');
        assert.equal(h.step(), 'review', 'Back reads the saved values again, then opens Review');
        assert.equal(h.log.filter((c) => c.url === '/api/settings').length, settingsReads + 1, 'Back read the settings once more');
      } finally { h.close(); }
    } },
    { name: 'the poll fallback: no frames, GET /api/setup/apply/:id done ok → Ready', run: async () => {
      const h = await open({ entry: 'rerun', routes: { ...APPLY,
        '/api/setup/apply/': reply({ id: 'stp_1', done: true, ok: true, results: STEPS3.map((s) => ({ ...s, state: 'ok', line: 'ok' })) }) } });
      try {
        await applyLimit(h);
        assert.equal(h.queue[0]?.ms, 2000);
        await h.flush();
        assert.ok(h.log.some((r) => r.url === '/api/setup/apply/stp_1'));
        assert.deepEqual([...h.state().results.values()].map((r) => r.state), ['ok', 'ok', 'ok'], 'the poll\'s results fill the rows');
        assert.equal(h.step(), 'ready');
      } finally { h.close(); }
    } },
    { name: 'a Retry POST held open shows only Working…; frames for the new id buffer until its 202', run: async () => {
      const held = deferred();
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': (_o, n) => (n === 1 ? reply({ id: 'stp_1', steps: STEPS3 }, 202) : held.promise) } });
      try {
        await applyLimit(h);
        frame(h, { done: true, ok: false, retry: 'copilot-signin' });
        await h.settle();
        await h.click('.sg-retry');
        assert.deepEqual(h.footButtons(), []);
        assert.equal(h.status().textContent, 'Working…');
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_2', result: { id: 'copilot-signin', state: 'ok', line: 'Signed in.' } });
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_2', done: true, ok: true });
        held.resolve(reply({ id: 'stp_2', steps: STEPS3.slice(1) }, 202)); await settle();
        assert.equal(h.step(), 'ready');
      } finally { h.close(); }
    } },
    { name: '409 SETUP_RUNNING polls the running id at once and paints its rows', run: async () => {
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ code: 'SETUP_RUNNING', id: 'stp_9', error: 'busy' }, 409),
        '/api/setup/apply/': reply({ id: 'stp_9', done: false, results: [{ id: 'proxy-swap', label: 'Proxy', state: 'ok', line: 'running job row' }] }) } });
      try {
        await applyLimit(h);
        assert.equal(h.queue[0]?.ms, 0);
        assert.equal(h.$('ul.sg-apply'), null, 'no rows before the poll answers');
        await h.flush();
        assert.ok(h.log.some((r) => r.url === '/api/setup/apply/stp_9'));
        assert.match(h.$('ul.sg-apply').textContent, /running job row/);
      } finally { h.close(); }
    } },
  ]);
});

// :902
test('a 400 field error returns to its step, marks the input and shows the server line', async () => {
  const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ field: 'work.pipelineCostLimitUsd', error: 'x' }, 400) } });
  try {
    await applyLimit(h);
    assert.equal(h.step(), 'prefs');
    assert.equal(h.title(), 'Set how you want to work');
    assert.equal(h.status().textContent, 'x');
    assert.ok(h.status().classList.contains('err'));
    assert.equal(h.field('work.pipelineCostLimitUsd').getAttribute('aria-invalid'), 'true');
    assert.equal(h.$('.setup-card').dataset.fbState, undefined);
    await h.type('work.pipelineCostLimitUsd', '7');
    assert.equal(h.status().textContent, '');
    assert.equal(h.field('work.pipelineCostLimitUsd').hasAttribute('aria-invalid'), false, 'the cleared error leaves no aria-invalid');
  } finally { h.close(); }
});

// :917 part 2
test('rejected requests: a rejected apply clears busy and says Worca is unreachable', async () => {
  const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': () => { throw new Error('down'); } } });
  try {
    await applyLimit(h);
    assert.equal(h.$('.setup-card').dataset.fbState, undefined);
    assert.equal(h.step(), 'review');
    assert.equal(h.next().textContent, 'Apply');
    assert.equal(h.next().disabled, false);
    assert.equal(h.status().textContent, UNREACHABLE);
    assert.ok(h.status().classList.contains('err'));
  } finally { h.close(); }
});

test('lost: five failed polls give the lost line and Close + Back to review', async () => {
  const h = await open({ entry: 'rerun', routes: { ...APPLY, '/api/setup/apply/': reply({ error: 'No such setup apply.' }, 404) } });
  try {
    await applyLimit(h);
    for (let i = 0; i < 4; i++) await h.flush();
    assert.deepEqual(h.footButtons(), [], 'four misses: still waiting');
    await h.flush();
    assert.equal(h.status().textContent, LOST);
    assert.ok(h.status().classList.contains('err'));
    assert.deepEqual(h.footButtons(), ['Close', 'Back to review']);
    assert.equal(applyRows(h).length, 3, 'the rows stay for the person to check');
    assert.equal(applyRows(h)[0].dataset.state, 'pending', 'the job ended: no row runs any more');
    assert.equal(h.$('ul.sg-apply .mk-phase-spin'), null);
    assert.equal(h.$('.setup-card').dataset.fbState, undefined);
    pressEscape(h.window); await settle();
    assert.deepEqual(h.closes, ['later'], 'Escape closes a finished Apply');
    assert.equal(discardPrompt(h.doc), null);
  } finally { h.close(); }
});

test('a refused row keeps Applying with its line and Continue; finishSetup was asked at the job\'s end, and a close there reports readyShown', async () => {
  const run = async (h) => {
    await applyLimit(h);
    frame(h, { result: { id: 'proxy-swap', state: 'ok', line: 'Saved.' } });
    frame(h, { result: { id: 'copilot-signin', state: 'refused', line: 'Sign in on the key page.' } });
    frame(h, { result: { id: 'role-test.deep', state: 'ok', line: 'Answered.' } });
    frame(h, { done: true, ok: true });
    await h.settle();
  };
  let asked = 0;
  const deps = { finishSetup: async () => { asked++; return READY; } };
  const h = await open({ entry: 'rerun', routes: APPLY, deps });
  try {
    await run(h);
    assert.equal(asked, 1, 'finishSetup was asked when the job ended');
    assert.equal(h.step(), 'apply', 'a refused row holds Applying');
    const refused = h.$('ul.sg-apply li[data-step="copilot-signin"]');
    assert.equal(refused.dataset.state, 'refused');
    assert.equal(refused.querySelector('.badge.amber').textContent, 'Refused');
    assert.equal(refused.querySelector('.sg-row-line').textContent, 'Sign in on the key page.');
    assert.equal(h.status().textContent, REFUSED_LINE);
    assert.equal(h.status().classList.contains('err'), false, 'a refused step is not an error');
    assert.deepEqual(h.footButtons(), ['Continue']);
    await h.click('.sg-continue');
    assert.equal(h.step(), 'ready');
    assert.equal(asked, 1, 'Continue asks nothing more');
    await h.click('.sg-finish');
    assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: undefined, readyShown: true });
  } finally { h.close(); }
  const g = await open({ entry: 'rerun', routes: APPLY, deps });
  try {
    await run(g);
    pressEscape(g.window); await settle();
    assert.deepEqual(g.closes, ['later']);
    assert.equal(g.closeInfos.at(-1).readyShown, true, 'a close there is a close of a finished setup');
  } finally { g.close(); }
});

// ── Ready ──

const ROLE_STEPS = [{ id: 'role-test.claude.deep', label: 'Deep thinking · Claude' }, { id: 'role-test.claude.everyday', label: 'Everyday tasks · Claude' }];
/** A re-run whose Apply sets two Claude Code roles and tests them; Deep thinking does not answer. */
async function roleTestFails(h) {
  h.state().answers.models.modelRoles.claude = { deep: { model: 'claude-opus-5-5' }, everyday: { model: 'claude-haiku-5-5' } };
  await h.nav('review');
  await h.click('.sg-primary');
  frame(h, { result: { id: 'role-test.claude.deep', state: 'failed', line: 'No answer in 30 s.' } });
  frame(h, { result: { id: 'role-test.claude.everyday', state: 'ok', line: 'Answered.' } });
  frame(h, { done: true, ok: false, retry: 'role-test.claude.deep' });
  await h.settle();
}

test('only role tests failed: Ready reads Almost ready with Try again and Pick another; Try again re-POSTs with that fromStep', async () => {
  const h = await open({ entry: 'rerun', deps: readyDeps(READY), routes: { '/api/setup/apply': (_o, n) => reply({ id: `stp_${n}`, steps: ROLE_STEPS }, 202) } });
  try {
    await roleTestFails(h);
    assert.equal(h.step(), 'ready', 'only role tests failed: Setup is finished');
    assert.equal(h.title(), 'Almost ready');
    assert.equal(h.sub(), 'One model did not answer its test call.');
    const role = (r) => h.$(`.sg-ready-role[data-role="${r}"]`);
    assert.equal(role('deep').querySelector('.sg-ready-role-name').textContent, 'Deep thinking');
    assert.equal(role('deep').querySelector('.sg-ready-role-label').textContent, 'Opus 5.5');
    assert.equal(role('deep').querySelector('.sg-ready-role-source').textContent, 'Built in');
    assert.equal(role('deep').querySelector('.badge.red').textContent, 'Did not answer');
    assert.equal(role('deep').querySelector('.sg-try-again').textContent, 'Try again');
    assert.equal(role('deep').querySelector('.sg-pick-another').textContent, 'Pick another');
    assert.equal(role('everyday').querySelector('.badge.green').textContent, 'Works');
    assert.equal(role('everyday').querySelector('.badge.green').title, 'Sent a test message; the model replied.');
    assert.equal(role('everyday').querySelector('.sg-try-again'), null);
    assert.equal(role('quick').querySelector('.sg-ready-role-label').textContent, 'No model');
    assert.equal(role('quick').querySelector('.badge'), null, 'no test: no answer to show');
    await h.click(role('deep').querySelector('.sg-try-again'));
    const again = h.applies()[1].body;
    assert.equal(again.fromStep, 'role-test.claude.deep');
    assert.deepEqual(again.models.modelRoles, h.applies()[0].body.models.modelRoles, 'the kept body');
    assert.equal(h.step(), 'apply');
  } finally { h.close(); }
});

// Review M1: Try again opens Applying at once, so no Ready button (Back, Finish, another Try again) is live while the
// request is out; a second press posts nothing.
test('Try again: Applying opens at once with only Working…; a second press posts no second apply; a refused retry goes back to Ready with its line', async () => {
  const held = deferred();
  const h = await open({ entry: 'rerun', deps: readyDeps(READY), routes: { '/api/setup/apply': (_o, n) => (n === 2 ? held.promise : reply({ id: `stp_${n}`, steps: ROLE_STEPS }, 202)) } });
  try {
    await roleTestFails(h);
    assert.equal(h.step(), 'ready');
    const again = h.$('.sg-ready-role[data-role="deep"] .sg-try-again');
    await h.click(again);
    assert.equal(h.step(), 'apply', 'Applying opens before the 202');
    assert.deepEqual(h.footButtons(), [], 'no Back, Finish or Share while the request is out');
    assert.equal(h.status().textContent, 'Working…');
    assert.ok(h.$$('.sg-nav-step').every((b) => b.disabled), 'the nav is locked too');
    assert.equal(h.$('.sg-try-again'), null);
    assert.equal(h.$('ul.sg-apply'), null, 'a fresh job: none of the finished job\'s rows');
    again.dispatchEvent(new h.window.Event('click')); await settle();   // the old button, pressed again
    assert.equal(h.applies().length, 2, 'one retry POST');
    held.resolve(reply({ id: 'stp_2', steps: ROLE_STEPS.slice(0, 1) }, 202)); await settle();
    assert.equal(h.step(), 'apply');
    assert.deepEqual([...h.state().results.keys()], ['role-test.claude.deep'], 'the retry job\'s rows');
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_2', result: { id: 'role-test.claude.deep', state: 'ok', line: 'Answered.' } });
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_2', done: true, ok: true }); await settle();
    assert.equal(h.step(), 'ready');
    assert.equal(h.title(), 'Worca is ready');
  } finally { h.close(); }
  // A retry the server refuses (or that never reaches it) goes back to Ready with its line (review cycle 2, issue 4): the
  // setup is done, so Finish still closes it as done and applied, and Try again is there again.
  const g = await open({ entry: 'rerun', deps: readyDeps(READY), routes: { '/api/setup/apply': (_o, n) => (n === 2 ? reply({ error: 'boom' }, 500) : reply({ id: `stp_${n}`, steps: ROLE_STEPS }, 202)) } });
  try {
    await roleTestFails(g);
    await g.click('.sg-ready-role[data-role="deep"] .sg-try-again');
    assert.equal(g.step(), 'ready');
    assert.equal(g.title(), 'Almost ready');
    assert.equal(g.status().textContent, 'boom');
    assert.ok(g.status().classList.contains('err'));
    assert.equal(g.$('.sg-ready-role[data-role="everyday"] .badge.green').textContent, 'Works', 'the earlier results are back');
    await g.click('.sg-ready-role[data-role="deep"] .sg-try-again');
    assert.equal(g.applies().length, 3);
    assert.equal(g.applies()[2].body.fromStep, 'role-test.claude.deep');
    assert.equal(g.step(), 'apply', 'the next Try again runs');
    g.handle.onFrame({ type: 'setup-apply', id: 'stp_3', done: true, ok: true }); await settle();
    assert.equal(g.step(), 'ready');
    await g.click('.sg-finish');
    assert.deepEqual(g.closes, ['done']);
    assert.equal(g.closeInfos.at(-1).applied, true);
  } finally { g.close(); }
});

// The apply POST is a write in flight: Escape neither closes nor asks to discard until it answers (review minor).
test('Escape while the apply POST is out does nothing', async () => {
  const held = deferred();
  const h = await open({ entry: 'rerun', deps: readyDeps(READY), routes: { '/api/setup/apply': () => held.promise } });
  try {
    await applyLimit(h);
    assert.equal(h.state().applying, true);
    pressEscape(h.window); await settle();
    assert.equal(discardPrompt(h.doc), null);
    assert.deepEqual(h.closes, []);
    held.resolve(reply({ id: 'stp_1', steps: STEPS3 }, 202)); await settle();
    assert.equal(h.step(), 'apply');
  } finally { h.close(); }
});

// Review cycle 2, issue 1: the Review body keeps its Change buttons while the Apply POST is out; they do nothing until it
// answers (a step change there would leave the 202 to pull the person off it, or a refusal on the wrong step).
test('Change on Review while the apply POST is out does nothing; the 202 opens Applying', async () => {
  const held = deferred();
  const h = await open({ entry: 'rerun', deps: readyDeps(READY), routes: { '/api/setup/apply': () => held.promise } });
  try {
    await applyLimit(h);
    assert.equal(h.state().applying, true);
    const change = h.$$('.sg-review .sg-change')[0];
    assert.ok(change, 'a Change button is on screen');
    change.dispatchEvent(new h.window.Event('click')); await settle();
    assert.equal(h.step(), 'review');
    assert.equal(h.status().textContent, 'Working…');
    held.resolve(reply({ id: 'stp_1', steps: STEPS3 }, 202)); await settle();
    assert.equal(h.step(), 'apply');
  } finally { h.close(); }
});

// Review cycle 2, issue 5: only role tests failed: while finishSetup is asked, Applying reads its own title, never
// "Setup stopped" (the setup is done).
test('only role tests failed: no Setup stopped title while finishSetup is being asked', async () => {
  const held = deferred();
  const h = await open({ entry: 'rerun', deps: { finishSetup: () => held.promise }, routes: { '/api/setup/apply': (_o, n) => reply({ id: `stp_${n}`, steps: ROLE_STEPS }, 202) } });
  try {
    await roleTestFails(h);
    assert.equal(h.step(), 'apply');
    assert.equal(h.status().textContent, 'Working…');
    assert.equal(h.title(), 'Applying your setup');
    held.resolve(READY); await settle();
    assert.equal(h.step(), 'ready');
    assert.equal(h.title(), 'Almost ready');
  } finally { h.close(); }
});

// Applying and Ready are past discarding (review M5): after a real Apply, Escape on Ready closes with no ask.
test('Escape on the ready screen after an Apply closes as later and asks nothing', async () => {
  const h = await open({ entry: 'rerun', deps: readyDeps(READY), routes: APPLY });
  try {
    await applyToReady(h);
    assert.equal(h.step(), 'ready');
    pressEscape(h.window); await settle();
    assert.equal(discardPrompt(h.doc), null);
    assert.deepEqual(h.closes, ['later']);
    assert.equal(h.closeInfos.at(-1).readyShown, true);
  } finally { h.close(); }
});

// Pictures are set up on Roles, under its three choices (its form is in test/ui-setup-guide-roles.test.mjs); Ready has none.
test('Pictures: Set up opens its form on Roles; Ready shows no Pictures row', async () => {
  const h = await open({ entry: 'first', deps: readyDeps(READY), routes: APPLY });
  try {
    await h.nav('roles');
    await h.click('.sg-pictures .sg-pic-open');
    assert.equal(h.step(), 'roles');
    assert.ok(h.$('.sg-pictures .sg-pic-form'));
    assert.ok(h.$('.sg-pictures .mdl-mark'), 'a mark, as the jobs above have');
    await applyToReady(h);
    assert.equal(h.$('.sg-pictures'), null);
  } finally { h.close(); }
});

// The ready screen never asks the old level endpoint (the level rides the Apply body).
const levelCalls = (h) => h.log.filter((r) => String(r.url).includes('/api/worca-level'));

// :2675
test('the ready screen: a first start with a provider: Worca is ready, Open Settings, Finish → next #chat; no Share', async () => {
  const h = await open({ entry: 'first', deps: readyDeps(READY), routes: APPLY });
  try {
    await applyToReady(h);
    assert.equal(h.title(), 'Worca is ready');
    assert.equal(h.sub(), 'Your setup is saved. The models were not tested.');
    assert.equal(h.$('.sg-ready-missing'), null);
    assert.equal(h.$('.sg-ready-harness .sg-ready-name').textContent, 'Claude Code');
    assert.equal(h.$('.sg-ready-harness .sg-ready-count').textContent, `${CATALOG.length} models · Built in`);
    assert.deepEqual(h.$$('.sg-ready-role .sg-ready-role-name').map((n) => n.textContent), ['Deep thinking', 'Everyday tasks', 'Quick jobs']);
    assert.equal(h.$('.sg-pictures'), null, 'Pictures is on Roles');
    assert.deepEqual(h.$$('.sg-ready-summary .sg-ready-item').map((n) => n.textContent),
      ['Internet: direct', 'Interface: Simple', 'Agents run: Local', 'Spending: $7 per run']);
    assert.deepEqual(h.footButtons(), ['Open Settings', 'Back', 'Finish']);
    assert.equal(h.$('.sg-share'), null);
    await h.click('.sg-finish');
    assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: '#chat', readyShown: true });
    assert.equal(levelCalls(h).length, 0);
  } finally { h.close(); }
});

test('the ready screen: Smart run names turned on adds the chip Smart run names: on, last; turned off again, no chip', async () => {
  const chips = (h) => h.$$('.sg-ready-summary .sg-ready-item').map((n) => n.textContent);
  const on = await open({ entry: 'first', deps: readyDeps(READY), routes: APPLY });
  try {
    await on.nav('prefs');
    await on.toggle('.sg-body input.sg-smart-naming');
    await applyToReady(on);
    assert.deepEqual(chips(on), ['Internet: direct', 'Interface: Simple', 'Agents run: Local', 'Spending: $7 per run', 'Smart run names: on']);
  } finally { on.close(); }
  const off = await open({ entry: 'first', deps: readyDeps(READY), routes: APPLY });
  try {
    await off.nav('prefs');
    await off.toggle('.sg-body input.sg-smart-naming');
    await off.toggle('.sg-body input.sg-smart-naming');
    await applyToReady(off);
    assert.equal(chips(off).some((t) => t.startsWith('Smart run names')), false);
  } finally { off.close(); }
});

// :2690
test('the ready screen: a re-run: Finish with Share after an Apply, no next', async () => {
  const h = await open({ entry: 'rerun', proxy: PROXY_ON, deps: readyDeps(READY), routes: APPLY });
  try {
    await applyToReady(h);
    assert.deepEqual(h.footButtons(), ['Share as team setup', 'Back', 'Finish']);
    assert.equal(h.$('.sg-settings'), null);
    assert.equal(h.$('.sg-ready-summary .sg-ready-item').textContent, 'Internet: proxy');
    await h.click('.sg-finish');
    assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: undefined, readyShown: true });
    assert.equal(levelCalls(h).length, 0);
  } finally { h.close(); }
});

// :2701
test('the ready screen: a missing provider: Setup saved, the sign-in line, Share, Finish → #chat on a first start', async () => {
  const h = await open({ entry: 'first', deps: readyDeps(NO_PROVIDER), routes: APPLY });
  try {
    await applyToReady(h);
    assert.equal(h.title(), 'Setup saved');
    assert.equal(h.sub(), 'Sign in to a model provider to start running.');
    assert.equal(h.$('p.sg-ready-missing').textContent, 'Sign in to a model provider to start running.');
    assert.deepEqual(h.footButtons(), ['Share as team setup', 'Back', 'Finish']);
    await h.click('.sg-finish');
    assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: '#chat', readyShown: true });
    assert.equal(levelCalls(h).length, 0);
  } finally { h.close(); }
});

// :2713
test('finishSetup null → plain ready screen', async () => {
  const h = await open({ entry: 'rerun', deps: readyDeps(null) });
  try {
    await h.nav('review'); await h.click('.sg-primary');
    assert.equal(h.step(), 'ready');
    assert.equal(h.title(), 'Worca is ready');
    assert.equal(h.$('.sg-ready-missing'), null);
    assert.deepEqual(h.footButtons(), ['Back', 'Finish']);
  } finally { h.close(); }
});

// :2723
test('Finish with nothing to apply also shows the ready screen', async () => {
  let calls = 0;
  const h = await open({ entry: 'first', deps: { finishSetup: async () => { calls++; return NO_PROVIDER; } } });
  try {
    await h.nav('review');
    assert.equal(h.next().textContent, 'Finish');
    await h.click('.sg-primary');
    assert.equal(calls, 1); assert.deepEqual(h.closes, []);
    assert.ok(h.$('.sg-ready-missing'));
    assert.equal(h.applies().length, 0);
  } finally { h.close(); }
});

// :2736
test('Escape on the ready screen: closes as later, nothing else opens', async () => {
  const h = await open({ entry: 'first', deps: readyDeps(READY) });
  try {
    await h.nav('review'); await h.click('.sg-primary');
    assert.equal(h.step(), 'ready');
    pressEscape(h.window); await h.settle();
    assert.deepEqual(h.closes, ['later']); assert.equal(h.closeInfos.at(-1).readyShown, true);
    assert.equal(h.closeInfos.at(-1).next, undefined);
    assert.equal(h.doc.getElementById('welcome-modal'), null);
    assert.equal(h.doc.querySelector('.viewer-modal'), null);
    assert.equal(levelCalls(h).length, 0);
  } finally { h.close(); }
});

// :2749
test('Escape while the ready screen is still being asked reports finishing', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = await open({ entry: 'first', deps: { finishSetup: () => gate } });
  try {
    await h.nav('review'); await h.click('.sg-primary');
    pressEscape(h.window); await h.settle();
    assert.deepEqual(h.closes, ['later']);
    assert.equal(h.closeInfos.at(-1).finishing, true);
    assert.equal(h.closeInfos.at(-1).readyShown, false);
  } finally { release({ missing: [] }); h.close(); }
});

// :2556
test('AC-5.6: Share as team setup downloads the draft as team-setup.json; it is disabled while fetching', async () => {
  const held = deferred();
  const h = await open({ entry: 'rerun', routes: { ...APPLY, '/api/setup/team/draft': () => held.promise } });
  try {
    await applyToReady(h);
    assert.deepEqual(h.footButtons(), ['Share as team setup', 'Back', 'Finish']);
    const clicks = []; h.window.HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
    const revoked = [];
    h.window.URL.createObjectURL = () => 'blob:x'; h.window.URL.revokeObjectURL = (u) => { revoked.push(u); };
    await h.click('.sg-share');
    assert.equal(h.status().textContent, 'Preparing the team setup…');
    assert.equal(h.$('.sg-share').disabled, true);           // a double click cannot download twice
    held.resolve(reply({ doc: { schema: 1, fields: {} }, text: '{"schema":1}\n', warnings: ['models.roles.deep: a custom model — left out'] }));
    await settle();
    assert.deepEqual(clicks, ['team-setup.json']);
    assert.equal(h.status().textContent, 'Saved team-setup.json. It has no network settings, model sources or keys. Left out: Deep thinking (a custom model).');
    assert.equal(h.$('.sg-share').disabled, false);
    assert.equal(h.window.document.activeElement, h.$('.sg-share'));      // focus survives the foot repaint
    assert.equal(h.status().getAttribute('role'), 'status');
    assert.equal(h.log.filter((r) => r.url === '/api/setup/team/draft').length, 1);
    assert.deepEqual(revoked, []);            // not at once: Firefox can cancel a download whose URL is revoked at once
    await new Promise((r) => setTimeout(r, 1100));
    assert.deepEqual(revoked, ['blob:x']);
  } finally { h.close(); }
});

// :2588
test('Share: a failed draft shows the server error in the err class', async () => {
  const h = await open({ entry: 'rerun', routes: { ...APPLY, '/api/setup/team/draft': reply({ error: 'Worca could not prepare the team setup. Try again.' }, 500) } });
  try {
    await applyToReady(h);
    await h.click('.sg-share');
    assert.equal(h.status().textContent, 'Worca could not prepare the team setup. Try again.');
    assert.ok(h.status().classList.contains('err'));
  } finally { h.close(); }
});

test('Finish per entry: first → next #chat; rerun, fix and team → no next; Open Settings (a first start only) → next #settings', async () => {
  const MATCHES = { file: { found: false }, homes: [{ home: 'acme/gateway', hash: 'cccc', unmapped: [], values: { work: { pipelineCostLimitUsd: 5 } }, keys: ['work.pipelineCostLimitUsd'] }] };
  const entries = {
    first: { open: {}, next: '#chat' },
    rerun: { open: { entry: 'rerun' }, next: undefined },
    fix: { open: { entry: 'fix', step: 'network' }, next: undefined },
    team: { open: { entry: 'team', step: 'review', teamHome: 'acme/gateway', team: MATCHES }, next: undefined },
  };
  for (const [entry, { open: opts, next }] of Object.entries(entries)) {
    const h = await open({ deps: readyDeps(READY), ...opts });
    try {
      await h.nav('review'); await h.click('.sg-primary');
      assert.equal(h.step(), 'ready', entry);
      assert.equal(h.$('.sg-finish').textContent, 'Finish', entry);
      assert.equal(!!h.$('.sg-settings'), entry === 'first', `${entry}: Open Settings only on a first start`);
      await h.click('.sg-finish');
      assert.deepEqual(h.closes, ['done'], entry);
      assert.equal(h.closeInfos.at(-1).next, next, entry);
      assert.equal(h.closeInfos.at(-1).readyShown, true, entry);
    } finally { h.close(); }
  }
  const h = await open({ deps: readyDeps(READY) });
  try {
    await h.nav('review'); await h.click('.sg-primary');
    await h.click('.sg-settings');
    assert.deepEqual(h.closes, ['done']);
    assert.deepEqual(h.closeInfos.at(-1), { applied: false, next: '#settings', readyShown: true });
  } finally { h.close(); }
});

test('Ready: one primary button, Finish', async () => {
  const ready = async (h) => { assert.equal(h.step(), 'ready'); assert.equal(primaries(h).length, 1); assert.equal(primaries(h)[0].textContent, 'Finish');
    assert.ok(primaries(h)[0].classList.contains('sg-finish')); assert.ok(primaries(h)[0].classList.contains('sg-primary')); };
  const states = [
    { name: 'first start, applied', opts: { routes: APPLY }, go: applyToReady },
    { name: 're-run, applied (Share)', opts: { entry: 'rerun', routes: APPLY }, go: applyToReady },
    { name: 'first start, nothing to apply (Open Settings)', opts: {}, go: async (h) => { await h.nav('review'); await h.click('.sg-primary'); } },
    { name: 'a missing provider', opts: { deps: readyDeps(NO_PROVIDER) }, go: async (h) => { await h.nav('review'); await h.click('.sg-primary'); } },
  ];
  for (const s of states) {
    const h = await open({ deps: readyDeps(READY), ...s.opts });
    try { await s.go(h); await ready(h); } finally { h.close(); }
  }
  const h = await open({ entry: 'rerun', deps: readyDeps(READY), routes: { '/api/setup/apply': (_o, n) => reply({ id: `stp_${n}`, steps: ROLE_STEPS }, 202) } });
  try { await roleTestFails(h); await ready(h); assert.equal(h.title(), 'Almost ready'); } finally { h.close(); }
});

test('Review, Applying and Ready CSS: the review rows, the apply rows on Applying only, the ready card', () => {
  const css = readStyleCss();
  assert.match(css, /\.setup-card \.sg-review\{[^}]*border:1px solid var\(--line\);[^}]*border-radius:var\(--r-md\);/);
  assert.match(css, /\.setup-card \.sg-review-empty\{[^}]*border:1px dashed var\(--line-2\);/);
  // Network's inline save rows are ul.sg-apply too: the Applying look is scoped to the Applying body.
  assert.match(css, /\.setup-card \.sg-body\[data-step="apply"\] \.sg-apply\{/);
  assert.doesNotMatch(css, /\.setup-card \.sg-apply\{/);
  assert.match(css, /\.setup-card \.sg-ready-card\{[^}]*border:1px solid var\(--line\);/);
  assert.match(css, /\.setup-card \.sg-ready-missing\{/);
});

// Review M5: the Pictures row (on Roles) for a configured image service: its model and the service, with Change; off by default.
test('Roles: configured Pictures read the model and the service, with Change', async () => {
  const providers = { ...PROVIDERS, images: { configured: true, service: 'xai', model: 'grok-imagine-image-2.0' } };
  const h = await open({ entry: 'rerun', providers, deps: readyDeps(READY), routes: APPLY });
  try {
    await h.nav('roles');
    const pictures = h.$('.sg-pictures');
    assert.equal(pictures.querySelector('.sg-pic-line').textContent, 'grok-imagine-image-2.0 · xAI');
    assert.equal(pictures.querySelector('.badge.grey'), null);
    assert.equal(pictures.querySelector('.sg-pic-open').textContent, 'Change');
  } finally { h.close(); }
  // No model saved: the service's own model.
  const g = await open({ entry: 'rerun', providers: { ...PROVIDERS, images: { configured: true, service: 'openai' } }, deps: readyDeps(READY), routes: APPLY });
  try {
    await g.nav('roles');
    assert.match(g.$('.sg-pictures .sg-pic-line').textContent, /^gpt-image-2\.6-flare/);
  } finally { g.close(); }
});
