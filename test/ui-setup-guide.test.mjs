// test/ui-setup-guide.test.mjs
// ui/public/setup-assistant/guide.mjs — the setup guide's shell in jsdom with no app.js boot: the head, the 7-step nav,
// the foot, the entries and the handle, focus, loading, and the house pins on its sources and CSS. Each step's own
// rows sit with its painter's task (Welcome, Harness, Preferences here; Network, Models, Roles, Apply in their files).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { GUIDE_STEPS } from '../ui/public/setup-assistant/answers.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { open, reply, deferred, settle, SETTINGS, DETECT, DETECT_PROXY, STEPS3 } from './helpers/setup-guide-rig.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** A team entry whose home recommends the Advanced interface: Review has a change to apply. */
const TEAM_HOME = { file: { found: false }, homes: [{ home: 'acme', hash: 'h1', keys: ['work.uiLevel'], values: { work: { uiLevel: 'advanced' } }, unmapped: [] }] };
const openTeam = (extra = {}) => open({ entry: 'team', step: 'review', team: TEAM_HOME, teamHome: 'acme', ...extra });
const FINISHED = async () => ({ missing: [] });

test('the head: one title per step, no subtitle and no step count; the nav marks the step', async () => {
  const copy = {
    welcome: 'Start with what’s on this machine',
    network: 'Connect this machine to the internet',
    harness: 'Choose the harnesses you want to use',
    models: 'Add models from your providers',
    roles: 'Choose preferred models for each job',
    prefs: 'Set how you want to work',
    review: 'Check your choices and apply them',
  };
  for (const entry of ['first', 'rerun']) {
    const h = await open({ entry });
    try {
      for (const s of GUIDE_STEPS) {
        await h.nav(s.id);
        assert.equal(h.step(), s.id);
        assert.equal(h.title(), copy[s.id]);
        assert.equal(h.$('.sg-sub').hidden, true, s.id);
        assert.equal(h.$('.sg-kicker'), null);
        assert.equal(h.$('.sg-nav-step[aria-current="step"]').dataset.step, s.id);
        assert.equal(h.$('h2#setup-title').tagName, 'H2');
      }
    } finally { h.close(); }
  }
  // Applying, then Ready: a subtitle and no entry tag; Ready's words come from readyState.
  const h = await openTeam({ routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) }, deps: { finishSetup: FINISHED } });
  try {
    assert.equal(h.title(), 'Check your choices and apply them');
    await h.click('.sg-primary');
    assert.equal(h.step(), 'apply');
    assert.equal(h.title(), 'Applying your setup');
    assert.equal(h.sub(), 'Your settings are saved first. Then each step runs in order.');
    assert.equal(h.$('.sg-sub').hidden, false);
    assert.equal(h.$('.sg-entry-tag'), null);
    for (const r of STEPS3) h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', result: { ...r, state: 'ok', line: 'Done.' } });
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: true });
    await settle();
    assert.equal(h.step(), 'ready');
    assert.equal(h.title(), 'Worca is ready');
    assert.equal(h.sub(), 'Every model answered a test call.');
    assert.equal(h.$('.sg-sub').hidden, false);
    assert.equal(h.$('.sg-entry-tag'), null);
  } finally { h.close(); }
});

test('the nav: seven steps, aria-current, bars, every step reachable; disabled while applying', async () => {
  let h = await open({ entry: 'rerun' });
  try {
    const nav = h.$('nav.sg-nav');
    assert.equal(nav.getAttribute('aria-label'), 'Setup steps');
    const steps = h.$$('nav.sg-nav > button.sg-nav-step');
    assert.deepEqual(steps.map((b) => b.dataset.step), ['welcome', 'network', 'harness', 'models', 'roles', 'prefs', 'review']);
    assert.deepEqual(steps.map((b) => b.querySelector('.sg-nav-label').textContent), ['Welcome', 'Network', 'Harness', 'Models', 'Roles', 'Preferences', 'Review']);
    for (const b of steps) { assert.equal(b.type, 'button'); assert.ok(b.querySelector('span.sg-nav-bar')); }
    const states = () => h.$$('.sg-nav-step').map((b) => b.dataset.state);
    const current = () => h.$$('.sg-nav-step').filter((b) => b.getAttribute('aria-current') === 'step').map((b) => b.dataset.step);
    assert.deepEqual(states(), ['current', 'todo', 'todo', 'todo', 'todo', 'todo', 'todo']);
    assert.deepEqual(current(), ['welcome']);
    await h.nav('review');                                            // any step, any time
    assert.equal(h.title(), 'Check your choices and apply them');
    assert.deepEqual(states(), ['done', 'done', 'done', 'done', 'done', 'done', 'current']);
    assert.deepEqual(current(), ['review']);
    for (const s of ['harness', 'welcome', 'prefs', 'network', 'roles', 'models']) {
      await h.nav(s);
      assert.equal(h.step(), s);
      assert.deepEqual(current(), [s]);
    }
    assert.ok(h.$$('.sg-nav-step').every((b) => !b.disabled));
  } finally { h.close(); }
  // While the apply POST is out and while its job runs, no step can be picked; every bar is ink on Applying.
  const post = deferred();
  h = await openTeam({ routes: { '/api/setup/apply': () => post.promise }, deps: { finishSetup: FINISHED } });
  try {
    await h.click('.sg-primary');
    assert.ok(h.$$('.sg-nav-step').every((b) => b.disabled), 'disabled while the apply POST is out');
    post.resolve(reply({ id: 'stp_1', steps: STEPS3 }, 202)); await settle();
    assert.equal(h.step(), 'apply');
    assert.ok(h.$$('.sg-nav-step').every((b) => b.disabled), 'disabled while the job runs');
    assert.ok(h.$$('.sg-nav-step').every((b) => b.dataset.state === 'done' && !b.hasAttribute('aria-current')));
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: true });
    await settle();
    assert.equal(h.step(), 'ready');
    assert.ok(h.$$('.sg-nav-step').every((b) => b.dataset.state === 'done' && !b.disabled));
    // From Ready a step opens over what is saved now: the settings are read again and the finished job is gone.
    const reads = () => h.log.filter((c) => c.url === '/api/settings').length;
    const before = reads();
    await h.nav('prefs');
    assert.equal(reads(), before + 1);
    assert.equal(h.step(), 'prefs');
    assert.equal(h.state().done, null);
    assert.equal(h.state().results.size, 0);
  } finally { h.close(); }
});

test('entry tags: only the team notice; none from Settings, a fix-it link or a first start', async () => {
  const tagOf = async (opts) => { const h = await open(opts); try { return h.$('span.badge.grey.sg-entry-tag')?.textContent ?? null; } finally { h.close(); } };
  assert.equal(await tagOf({ entry: 'first' }), null);
  assert.equal(await tagOf({ entry: 'rerun' }), null);
  assert.equal(await tagOf({ entry: 'fix', step: 'network' }), null);
  assert.equal(await tagOf({ entry: 'team', step: 'review', team: TEAM_HOME, teamHome: 'acme' }), 'Your team has a recommended setup');
  assert.equal(await tagOf({ entry: 'team', step: 'review', team: TEAM_HOME, teamHome: 'acme', teamLabel: 'Your team updated the recommended setup' }),
    'Your team updated the recommended setup');
  // The tag sits at the end of the title's row.
  const h = await open({ entry: 'team', step: 'review', team: TEAM_HOME, teamHome: 'acme' });
  try { assert.equal(h.$('.sg-entry-tag').closest('.sg-title-row'), h.$('#setup-title').closest('.sg-title-row')); } finally { h.close(); }
});

test('entries and the handle: fix › network, fix › models with Copilot on, the handle\'s goTo(access) and goTo(models) turn Copilot on, a nav click onto Models does not, never mid-apply', async () => {
  let h = await open({ entry: 'fix', step: 'network' });
  try {
    assert.equal(h.title(), 'Connect this machine to the internet');
    assert.equal(h.$('.sg-later').textContent, 'Cancel');
    assert.equal(h.$('.sg-back').textContent, 'Back');
  } finally { h.close(); }
  for (const step of ['models', 'access']) {
    h = await open({ entry: 'fix', step });
    try { assert.equal(h.step(), 'models'); assert.equal(h.state().answers.access.copilot, true, step); } finally { h.close(); }
  }
  h = await open({ entry: 'rerun', step: 'check' });                  // an old id lands on its new step
  try { assert.equal(h.step(), 'welcome'); } finally { h.close(); }
  h = await open({ entry: 'rerun', step: 'nowhere' });
  try { assert.equal(h.step(), 'welcome'); } finally { h.close(); }
  for (const id of ['models', 'access']) {
    h = await open({ entry: 'rerun' });
    try {
      await h.nav('models');                                           // navigation never changes an answer
      assert.equal(h.state().answers.access.copilot, false);
      await h.nav('welcome');
      await h.click('.sg-primary');                                    // Start → Network
      await h.nav('models');
      assert.equal(h.state().answers.access.copilot, false);
      await h.goTo(id);                                                // app.js's second fix-it open
      assert.equal(h.step(), 'models');
      assert.equal(h.title(), 'Add models from your providers');
      assert.equal(h.state().answers.access.copilot, true, `goTo(${id})`);
    } finally { h.close(); }
  }
  h = await open({ entry: 'rerun' });
  try {
    await h.goTo('work');
    assert.equal(h.step(), 'prefs');
    await h.goTo('check');
    assert.equal(h.step(), 'welcome');
  } finally { h.close(); }
  const post = deferred();
  h = await openTeam({ routes: { '/api/setup/apply': () => post.promise } });
  try {
    await h.click('.sg-primary');
    await h.goTo('network');
    assert.equal(h.step(), 'review', 'ignored while the apply POST is out');
    post.resolve(reply({ id: 'stp_1', steps: STEPS3 }, 202)); await settle();
    await h.goTo('models');
    assert.equal(h.step(), 'apply', 'ignored on Applying');
    assert.equal(h.title(), 'Applying your setup');
  } finally { h.close(); }
});

test('every step: no quiet or link-style button anywhere in the guide (a button always has a border)', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    for (const id of ['welcome', 'network', 'harness', 'models', 'roles', 'prefs', 'review']) {
      await h.nav(id);
      assert.deepEqual(h.$$('.btn-quiet, .link-btn').map((b) => `${b.className} "${b.textContent}"`), [], id);
    }
  } finally { h.close(); }
});

test('foot order: the way out, then status, second button, Back and the primary in one group', async () => {
  let h = await open({ entry: 'first' });
  try {
    assert.deepEqual(h.footButtons(), ['Skip all', 'Start']);          // Welcome has no Back
    const foot = h.$('.sg-foot');
    assert.equal(foot.firstElementChild, h.$('button.btn.sg-later'));
    assert.equal(foot.lastElementChild, h.$('div.sg-foot-end'));
    assert.ok(h.$('.sg-foot-end > small.hint.sg-status[role="status"]'));
    assert.ok(h.$('.sg-foot-end > button.btn.btn-primary.sg-primary'));
  } finally { h.close(); }
  // A first start with a proxy in the environment: Network is gated until a Test passes, so the second button is Skip step.
  h = await open({ entry: 'first', detect: DETECT_PROXY });
  try {
    await h.click('.sg-primary');
    assert.equal(h.step(), 'network');
    assert.deepEqual(h.footButtons(), ['Skip all', 'Skip step', 'Back', 'Continue']);
    const end = h.$('.sg-foot-end');
    assert.deepEqual([...end.children].map((n) => n.className), ['hint sg-status', 'btn sg-second', 'btn sg-back', 'btn btn-primary sg-primary']);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    assert.equal(h.next().disabled, true);
    assert.equal(h.$('.sg-back').parentElement, h.next().parentElement, 'Back and the primary are one group');
  } finally { h.close(); }
  h = await open({ entry: 'rerun' });
  try {
    const labels = {};
    for (const s of GUIDE_STEPS) { await h.nav(s.id); labels[s.id] = h.footButtons(); }
    assert.deepEqual(labels.welcome, ['Cancel', 'Start']);
    for (const s of ['network', 'harness', 'models', 'roles', 'prefs']) assert.deepEqual(labels[s], ['Cancel', 'Back', 'Continue'], s);
    assert.deepEqual(labels.review, ['Cancel', 'Back', 'Finish']);    // nothing changed on a re-run
  } finally { h.close(); }
});

test('keyboard: a step change moves focus into the dialog, and Tab / Shift+Tab wrap inside it', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    const inside = () => h.$('.setup-card').contains(h.doc.activeElement);
    h.next().focus();
    await h.click('.sg-primary');                                      // Start → Network
    assert.equal(h.title(), 'Connect this machine to the internet');
    assert.ok(inside(), `focus is on ${h.doc.activeElement?.tagName}`);
    await h.click('.sg-back');
    assert.ok(inside(), 'Back keeps focus inside');
    assert.ok(h.$('.sg-found-row .info-tip'), 'Welcome has its tips');
    assert.equal(h.doc.activeElement.classList.contains('info-tip'), false, 'focus never lands on an ⓘ, which would open its bubble');
    h.navStep('roles').focus();
    await h.nav('roles');
    assert.ok(inside(), 'a nav click keeps focus inside');
    const tab = (shiftKey) => {
      const e = new h.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
      h.doc.activeElement.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const list = h.$$('button:not([disabled]), input:not([disabled]), select:not([disabled])');
    assert.ok(list.includes(h.navStep('welcome')), 'the nav buttons are in the Tab order');
    assert.equal(list[0], h.navStep('welcome'));
    assert.equal(list.at(-1), h.next());
    list.at(-1).focus();
    assert.equal(tab(false), true);
    assert.equal(h.doc.activeElement, list[0], 'Tab on the last control wraps to the first');
    assert.equal(tab(true), true);
    assert.equal(h.doc.activeElement, list.at(-1), 'Shift+Tab on the first wraps to the last');
    h.handle.close();
    assert.equal(h.doc.activeElement, h.doc.getElementById('opener'), 'focus goes back to the opener');
  } finally { h.window.close(); }
});

test('first start skips Network when the direct route works', async () => {
  let h = await open({ entry: 'first', detect: DETECT });
  try {
    await h.click('.sg-primary');                                      // Start
    assert.equal(h.step(), 'harness');
    assert.equal(h.title(), 'Choose the harnesses you want to use');
    await h.click('.sg-back');
    assert.equal(h.step(), 'welcome');
  } finally { h.close(); }
  h = await open({ entry: 'first', detect: DETECT_PROXY });          // a proxy in the environment: Network is asked
  try { await h.click('.sg-primary'); assert.equal(h.step(), 'network'); } finally { h.close(); }
  h = await open({ entry: 'rerun', detect: DETECT });                // a re-run is there to change things
  try {
    await h.click('.sg-primary');
    assert.equal(h.step(), 'network');
    await h.click('.sg-primary');                                      // Continue, nothing to save
    assert.equal(h.step(), 'harness');
    await h.click('.sg-back');
    assert.equal(h.step(), 'network');
  } finally { h.close(); }
});

test('the nav: Network has a place only when it needs an answer, or once it was on screen', async () => {
  const places = (h) => h.$$('.sg-nav-step').filter((b) => !b.hidden).map((b) => b.dataset.step);
  const all = GUIDE_STEPS.map((s) => s.id); const without = all.filter((s) => s !== 'network');
  const h = await open({ entry: 'first' });   // the direct route works
  try {
    assert.deepEqual(places(h), without);
    assert.equal(h.$('.sg-nav').style.getPropertyValue('--sg-steps'), '6');
    await h.nav('review');
    await h.click('.sg-review tr[data-step="network"] button.sg-change');
    assert.equal(h.step(), 'network');
    assert.deepEqual(places(h), all);
    await h.nav('welcome');
    assert.deepEqual(places(h), all, 'it stays once seen');
  } finally { h.close(); }
  for (const opts of [{ entry: 'rerun' }, { entry: 'first', detect: { checks: [row('claude', 'ok'), row('direct', 'no')] } }, { entry: 'first', detect: null }]) {
    const g = await open(opts);
    try { assert.deepEqual(places(g), all, JSON.stringify(opts)); } finally { g.close(); }
  }
});

test('load: a loading row, a failed load offers Try again', async () => {
  const held = deferred();
  let h = await open({ routes: { '/api/settings': () => held.promise } });
  try {
    assert.match(h.$('.sg-body').textContent, /Loading your setup…/);
    assert.ok(h.$('.sg-body .mk-phase-spin'));
    assert.equal(h.next().disabled, true);
    held.resolve(reply(SETTINGS)); await settle();
    assert.doesNotMatch(h.$('.sg-body').textContent, /Loading/);
    assert.equal(h.title(), 'Start with what’s on this machine');
    assert.equal(h.next().disabled, false);
  } finally { h.close(); }
  h = await open({ routes: { '/api/settings': (_o, n) => { if (n === 1) throw new Error('down'); return reply(SETTINGS); } } });
  try {
    assert.equal(h.$('.sg-body .badge.red').textContent, 'Couldn\'t load your settings.');
    assert.match(h.status().textContent, /^Couldn't load your settings\. Worca could not be reached/);
    assert.ok(h.status().classList.contains('err'));
    assert.equal(h.next().disabled, true);
    await h.click('.sg-reload');
    assert.equal(h.title(), 'Start with what’s on this machine');
    assert.ok(h.$('.sg-body[data-step="welcome"] .sg-found-panel'), 'Welcome\'s body paints');
    assert.equal(h.$('.sg-body .badge.red'), null);
    assert.equal(h.status().textContent, '');
    assert.equal(h.status().classList.contains('err'), false);
    assert.equal(h.next().disabled, false);
  } finally { h.close(); }
});

test('module source: no HTML sinks, no CSS.escape; built on layoutDialog and guardModal', () => {
  const dir = 'ui/public/setup-assistant';
  const files = readdirSync(new URL(`../${dir}`, import.meta.url)).filter((f) => f.endsWith('.mjs'));
  assert.ok(files.includes('guide.mjs') && files.includes('ui.mjs') && files.includes('answers.mjs'), files.join(', '));
  for (const f of files) {
    const src = read(`${dir}/${f}`);
    for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'CSS.escape']) assert.equal(src.includes(bad), false, `${f}: ${bad}`);
    assert.equal(/from '\.\.\/\.\.\/src\//.test(src), false, `${f}: shared code is three levels up`);
    assert.equal(/(?:from|import\()\s*'[^']*src\/core\//.test(src), false, `${f}: never src/core`);   // comments may name the server's files
  }
  const guide = read(`${dir}/guide.mjs`);
  assert.match(guide, /import \{ layoutDialog \} from '\.\.\/dialog-layout\.mjs'/);
  assert.ok(guide.includes('guardModal('));
  assert.ok(guide.includes("kind: 'form'"));
  // Every painter and the Copilot flow are static imports: a step module that fails to load fails the guide's import
  // instead of leaving a step with its heading only (review M2).
  for (const m of ['copilot-flow', 'step-welcome', 'step-network', 'step-harness', 'step-models', 'step-roles', 'step-preferences', 'step-review', 'screen-apply']) {
    assert.match(guide, new RegExp(`^import \\{ [^}]+ \\} from '\\./${m}\\.mjs';$`, 'm'), m);
  }
  assert.equal(/\bimport\(/.test(guide), false, 'no dynamic import');
  assert.equal(/guideReady|optionalModule/.test(guide), false);
  // A finished re-run goes to the welcome only when it applied something. Source check: booting app.js in jsdom is the heavy suite.
  const app = read('ui/public/app.js');
  assert.ok(app.includes("entry === 'rerun' && how === 'done' && applied"));
  // The ready screen's three calls and the close rule live in app.js.
  assert.ok(app.includes('setOnboardingPrefs({ setupFinished: true })') && app.includes('loadOnboarding({ recheck: true })'));
  assert.ok(app.includes('if (next) location.hash = next;') && app.includes('if (readyShown || finishing) { gs.welcomeShown = true;') && app.includes('else showWelcome();'));
  const gs = read('docs/getting-started.md');
  assert.ok(gs.includes('Skip all')); assert.ok(gs.includes('Setup assistant › **Run setup**'));
  assert.ok(read('docs/setup-assistant.md').includes('\n## The guide\n'));
  // The old dialog's helper modules are gone with it (Reference C): nothing under ui/public may still name them.
  assert.equal(existsSync(new URL('../ui/public/setup-where-agents-run.mjs', import.meta.url)), false);
  assert.equal(existsSync(new URL('../ui/public/setup-vault-choice.mjs', import.meta.url)), false);
  for (const f of files) assert.equal(/setup-where-agents-run|setup-vault-choice/.test(read(`${dir}/${f}`)), false, f);
});

test('CSS: 920 px card, --ink-2 scoping and no ink-3 under .setup-', () => {
  const css = readStyleCss();
  assert.ok(css.includes('.setup-modal .card.setup-card.sg-card{width:min(920px,100%);max-height:calc(100dvh - clamp(24px,8vh,96px) - 24px);}'));
  assert.ok(css.includes('.setup-modal.viewer-modal{place-items:start center;padding-top:clamp(24px,8vh,96px);}'), 'the card hangs from a fixed top, so steps do not move it');
  assert.equal(css.includes('.setup-modal .card.setup-card{'), false, 'the old 640 px card rule is gone');
  assert.equal(/\.sa-[a-z]/.test(css), false, 'no rule of the old dialog is left');
  assert.ok(css.includes('.setup-card .sg-body{display:flex;flex-direction:column;gap:16px;min-width:0;container:sg-body / inline-size;}'));
  assert.ok(css.includes('.setup-card.sg-card{--dlg-gap-head:20px;--dlg-gap-foot:20px;}'));   // the body's 20px 24px
  assert.ok(css.includes('.setup-card .sg-nav{display:grid;grid-template-columns:repeat(var(--sg-steps,7),minmax(0,1fr));'));
  assert.match(css, /\.setup-card \.sg-nav-bar\{[^}]*height:4px;[^}]*border-radius:var\(--r-xs\);[^}]*background:var\(--line-2\);/);
  assert.ok(css.includes('.setup-card .sg-nav-step:is([data-state="done"],[data-state="current"]) .sg-nav-bar{background:var(--ink);}'));
  assert.ok(css.includes('.setup-card .sg-nav-label{font-size:var(--fs-caption);'));
  assert.ok(css.includes('.setup-card .sg-nav-step[aria-current="step"] .sg-nav-label{font-weight:600;color:var(--ink);}'));
  assert.ok(css.includes('.setup-card .sg-sub{margin:0;font-size:var(--fs-body);color:var(--ink-2);}'));
  // The right group is laid out from the right (primary, Back, second, status) and wraps upward, so on a narrow foot
  // the status and the second button move to a row above and Back and the primary never split (CDP proof C4 at 390).
  assert.match(css, /\.setup-card \.sg-foot-end\{[^}]*display:flex;[^}]*flex-direction:row-reverse;[^}]*flex-wrap:wrap-reverse;[^}]*margin-left:auto;/);
  assert.ok(css.includes('.setup-card .sg-foot-end > .sg-primary{order:1;}'));
  assert.ok(css.includes('.setup-card .sg-foot-end > .sg-back{order:2;}'));
  assert.ok(css.includes('.setup-card .sg-foot-end > .sg-second{order:3;}'));
  assert.ok(css.includes('.setup-card .sg-foot-end > .sg-status{order:4;}'));
  assert.match(css, /\.setup-card \.sg-status\{[^}]*min-width:0;[^}]*overflow-wrap:anywhere;/);
  // The way out keeps margin-right:auto (the foot's first child), and the foot wraps.
  assert.ok(css.includes('.setup-card .dlg-foot .confirm-actions > :first-child:not(:last-child){margin-right:auto;}'));
  assert.ok(css.includes('.setup-card .dlg-foot .confirm-actions{flex-wrap:wrap;}'));
  // The head and foot rules always show in the guide, not only while content scrolls under them.
  assert.ok(css.includes('.setup-card.dlg > .dlg-head::after,.setup-card.dlg > .dlg-foot::before{opacity:1;}'));
  assert.match(css, /\.setup-card \.sg-row\{[^}]*flex-wrap:wrap[^}]*min-width:0[^}]*\}/);
  assert.ok(css.includes('.badge.team{background:var(--blue-bg);color:var(--blue-ink-strong);}'));
  assert.ok(css.includes('.setup-card .hint{color:var(--ink-2);}'));
  // An error line stays red: .setup-card .hint.err comes after .setup-card .hint, with the same weight plus one class.
  assert.ok(css.indexOf('.setup-card .hint.err{color:var(--red-ink);}') > css.indexOf('.setup-card .hint{color:var(--ink-2);}'));
  assert.ok(css.includes('.setup-card .input::placeholder{color:var(--ink-2);}'));
  assert.ok(css.includes('.setup-card .input[aria-invalid="true"].input::placeholder{color:var(--ink-2);}'));
  // Never a scroller on the card: the dialog body is the one that scrolls.
  const sgRules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').filter((r) => /\.sg-/.test(r));
  assert.ok(sgRules.length >= 12);
  for (const r of sgRules) {
    assert.equal(/overflow(-[xy])?:(auto|scroll)/.test(r), false, r);
    assert.equal(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(r), false, r);
  }
  // Each @media block, braces counted: none holds a guide rule.
  for (const m of css.matchAll(/@media[^{]*\{/g)) {
    let depth = 1; let i = m.index + m[0].length; const from = i;
    while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; }
    assert.equal(css.slice(from, i).includes('.sg-'), false, `no @media rule for the guide: ${m[0]}`);
  }
  const setupRules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').filter((r) => /(^|\n)\s*\.setup-/.test(r));
  for (const r of setupRules) assert.equal(r.includes('ink-3'), false, r);
  // Every new rule starts its line with .setup-card or .setup-modal (the split-by-feature check reads line starts).
  const part = read('ui/public/setup-assistant/setup-wizard.css');
  for (const line of part.split('\n').filter((l) => l.includes('.sg-') && !l.trimStart().startsWith('/*'))) {
    assert.ok(/^\s*\.setup-(card|modal)[ .]/.test(line), line);   // indented inside @container
  }
});

// ── T4: Welcome (step-welcome.mjs) ──
import { check as row, TEAM_NONE } from './helpers/setup-guide-rig.mjs';

const bodyOf = (w) => (typeof w.body === 'string' ? JSON.parse(w.body) : w.body);
const TEAM_FILE = { file: { found: true, ok: true, path: '~/.worca-cc/team-setup.json', hash: 'aaaa', warnings: [], unmapped: [],
  values: { work: { pipelineCostLimitUsd: 8, uiLevel: 'advanced' } }, keys: ['work.pipelineCostLimitUsd', 'work.uiLevel'] }, homes: [] };
const TEAM_CHECK = { id: 'teamSetup', label: 'Team setup', state: 'ok', line: 'Found a team setup in ~/.worca-cc/team-setup.json.' };
const welcomeText = (h, sel) => h.$$(sel).map((n) => n.textContent);
/** A needs-a-look card by its key: { title, badges, body, command, button }. */
function lookCard(h, key) {
  const c = h.$$('.sg-body .sg-look-card').find((n) => n.dataset.key === key);
  if (!c) return null;
  return { node: c, title: c.querySelector('.sg-look-title').textContent, badges: [...c.querySelectorAll('.badge')].map((b) => `${b.className}:${b.textContent}`),
    body: c.querySelector('.sg-look-body').textContent, command: c.querySelector('.sg-command code')?.textContent ?? null,
    copy: c.querySelector('.sg-command button') || null, button: c.querySelector('button.sg-look-act') };
}

test('Welcome: found items, each titled with its check line; a timed-out row reads couldn’t check in time', async () => {
  const engines = row('harnesses', 'warn', { label: 'Engines', line: '1 of 3 engines are ready.', facts: { engines: [
    { name: 'claude', label: 'Claude', ready: true, line: 'Ready.' },
    { name: 'codex', label: 'Codex', ready: true, line: 'Codex is ready.' },
    { name: 'goose', label: 'Goose', ready: false, line: 'Install the Goose CLI.' }] } });
  const detect = { platform: 'darwin', checks: [row('claude', 'ok'), engines, row('git', 'ok'), row('direct', 'ok'), row('gh', 'ok', { facts: { installed: true, signedIn: true } }),
    row('ollama', 'ok', { facts: { models: 2 } }), row('docker', 'ok', { facts: { state: 'up' } }), row('e2b', 'ok'), row('apiKey', 'ok'),
    row('proxyEnv', 'ok', { facts: { host: 'proxy.acme.example:8080' } }), row('egress', 'warn', { label: 'Egress', timedOut: true, line: 'It did not answer in time.' })] };
  let h = await open({ entry: 'rerun', detect, settings: { ...SETTINGS, roleDefaults: { claude: { deep: { model: 'claude-haiku-5-5' } } } } });
  try {
    assert.equal(h.step(), 'welcome');
    assert.equal(h.$('.sg-intro'), null, 'no intro paragraph: the two words are ⓘ tips on their rows');
    // Found on this machine: a panel of rows (harnesses, providers, tools), each titled, the first two with a tip.
    const panel = h.$('.sg-body .sg-found-panel');
    assert.equal(panel.previousElementSibling.textContent, 'Found on this machine');
    const rows = h.$$('.sg-found-row');
    assert.deepEqual(rows.map((r) => [r.dataset.group, r.querySelector('h3.sg-tile-name').textContent, r.querySelector('.sg-tile-line').textContent]),
      [['harness', 'Harnesses', 'Do the coding work'], ['provider', 'Model providers', 'Give the harnesses models'], ['tool', 'Tools', 'Used by your runs']]);
    assert.deepEqual(rows.map((r) => r.querySelector('.info-tip .tip-content')?.textContent || null), [
      'A harness is the coding tool that does the work, like Claude Code or Codex. You choose which ones Worca uses next.',
      'A provider gives a harness its models: a subscription, an API key or a local server. You add them on Models.', null]);
    const items = h.$$('.sg-body ul.sg-found > li.sg-found-item');
    const inRow = (g) => h.$$(`.sg-found-row[data-group="${g}"] li.sg-found-item`).map((li) => li.dataset.key);
    assert.deepEqual(inRow('harness'), ['harness.claude', 'harness.codex']);
    assert.deepEqual(inRow('provider'), ['ollama', 'apiKey']);
    assert.deepEqual(inRow('tool'), ['git', 'gh', 'docker', 'e2b', 'proxyEnv', 'timeout.egress']);
    assert.deepEqual(items.map((li) => [li.dataset.key, li.textContent, li.title]), [
      ['harness.claude', 'Claude Code', 'claude line'],
      ['harness.codex', 'OpenAI Codex', 'Codex is ready.'],
      ['ollama', 'Ollama', 'ollama line'],
      ['apiKey', 'Anthropic API key', 'apiKey line'],
      ['git', 'Git', 'git line'],
      ['gh', 'GitHub', 'gh line'],
      ['docker', 'Docker', 'docker line'],
      ['e2b', 'E2B key', 'e2b line'],
      ['proxyEnv', 'Proxy proxy.acme.example:8080', 'proxyEnv line'],
      ['timeout.egress', 'Egress couldn’t check in time', 'It did not answer in time.'],
    ]);
    assert.ok(items.every((li) => li.querySelector('.mdl-mark')), 'every item has a mark (a house icon where the pack has none)');
    assert.equal(h.$('.sg-body .sg-team'), null, 'a re-run has no team item');
    assert.equal(h.$('.sg-body .sg-look-card'), null, 'nothing needs a look');
    assert.deepEqual(h.footButtons(), ['Cancel', 'Start']);
  } finally { h.close(); }
  // A not-signed-in Claude reads so.
  h = await open({ entry: 'first', routes: { '/api/config': reply({ models: [] }) },
    detect: { checks: [row('claude', 'no', { facts: { installed: true, auth: 'signed-out' } }), row('direct', 'ok')] } });
  try {
    assert.deepEqual(welcomeText(h, '.sg-body .sg-found-item'), ['Claude Code not signed in']);
  } finally { h.close(); }
});

test('Welcome: needs a look: each card\'s title, body, its one badge (Check or Optional), command and button; Set up proxy opens Network on Corporate proxy', async () => {
  const warn = { ...TEAM_CHECK, state: 'warn', line: 'The team setup in ~/.worca-cc/team-setup.json was not used: A team setup never carries network settings: “networkProxy”. Remove it and try again.',
    facts: { path: '~/.worca-cc/team-setup.json' } };
  const detect = { platform: 'darwin', checks: [row('claude', 'ok'), row('direct', 'no'), warn, row('gh', 'warn', { facts: { installed: false } }),
    row('git', 'no'), row('docker', 'warn', { facts: { state: 'down' } })] };
  let h = await open({ entry: 'rerun', detect });
  try {
    const title = h.$$('.sg-body h3.sg-section-title').map((n) => n.textContent);
    assert.ok(title.includes('Needs a look'), title.join());
    assert.deepEqual(h.$$('.sg-body .sg-look-card').map((c) => c.dataset.key), ['direct', 'teamSetup', 'gh', 'git', 'docker']);
    const direct = lookCard(h, 'direct');
    assert.equal(direct.title, 'No direct connection');
    assert.deepEqual(direct.badges, ['badge amber:Check']);
    assert.equal(direct.body, 'api.anthropic.com can’t be reached directly. On a company network this usually means a proxy is needed.');
    assert.equal(direct.command, null);
    assert.equal(direct.button.textContent, 'Set up proxy');
    // The refused team file: amber Check, the reason (server text as text), its path to copy, and no Team chip.
    const team = lookCard(h, 'teamSetup');
    assert.equal(team.title, 'Team setup was not used');
    assert.deepEqual(team.badges, ['badge amber:Check']);
    assert.match(team.body, /“networkProxy”/);
    assert.equal(team.command, '~/.worca-cc/team-setup.json');
    assert.equal(team.node.querySelector('.badge.team'), null);
    assert.equal(team.button.textContent, 'Check again');
    const gh = lookCard(h, 'gh');
    assert.equal(gh.title, 'GitHub CLI is not installed');
    assert.deepEqual(gh.badges, ['badge amber:Check']);
    assert.equal(gh.body, 'Pull requests on GitHub need it. Everything else works without it.');
    assert.equal(gh.command, 'brew install gh');
    assert.equal(gh.copy.getAttribute('aria-label'), 'Copy command');
    assert.equal(gh.button.textContent, 'Check again');
    const git = lookCard(h, 'git');
    assert.equal(git.title, 'Git is not installed');
    assert.deepEqual(git.badges, ['badge grey:Optional']);
    assert.equal(git.command, 'brew install git');
    const docker = lookCard(h, 'docker');
    assert.equal(docker.title, 'Docker is not running');
    assert.deepEqual(docker.badges, ['badge grey:Optional']);
    assert.equal(docker.body, 'Start it to use the Local sandbox. Runs work without it.');
    assert.equal(docker.command, null);
    for (const c of h.$$('.sg-body .sg-look-card button')) assert.equal(c.type, 'button');
    // Set up proxy: Network, with Corporate proxy picked (a re-run opens on what is saved: direct).
    assert.equal(h.state().answers.network.mode, 'direct');
    await h.click(direct.button);
    assert.equal(h.step(), 'network');
    assert.equal(h.state().answers.network.mode, 'proxy');
  } finally { h.close(); }
  // Signed out of the GitHub CLI: its own card and command; a Linux machine has no install command.
  h = await open({ entry: 'rerun', detect: { platform: 'linux', checks: [row('claude', 'ok'), row('gh', 'warn', { facts: { installed: true, signedIn: false } }),
    row('docker', 'no', { facts: { state: 'missing' } })] } });
  try {
    const gh = lookCard(h, 'gh');
    assert.equal(gh.title, 'GitHub CLI is not signed in');
    assert.equal(gh.body, 'Sign in once in a terminal, then check again. Pull requests on GitHub need it.');
    assert.equal(gh.command, 'gh auth login');
    const docker = lookCard(h, 'docker');
    assert.equal(docker.title, 'Docker is not installed');
    assert.equal(docker.command, null);
    assert.equal(docker.node.querySelector('.sg-command'), null);
  } finally { h.close(); }
});

test('Welcome: the machine check failed: the card and Check again', async () => {
  const again = deferred();
  const h = await open({ entry: 'first', detect: null, routes: { '/api/setup/detect?recheck=1': () => again.promise } });
  try {
    assert.equal(h.step(), 'welcome');
    const card = lookCard(h, 'detect');
    assert.equal(card.title, 'Couldn’t check this machine');
    assert.deepEqual(card.badges, ['badge amber:Check']);
    assert.equal(card.body, 'Worca continues without it. Every step still works; nothing is filled in for you.');
    assert.equal(card.command, null);
    assert.equal(card.button.textContent, 'Check again');
    assert.equal(h.$('.sg-body .sg-found'), null, 'nothing found');
    assert.equal(h.$$('.sg-body .sg-look-card').length, 1, 'no needs-a-look cards');
    assert.equal(h.next().disabled, false, 'Start still works');
    card.button.click(); await settle();
    assert.equal(card.button.textContent, 'Checking…');
    assert.equal(card.button.disabled, true);
    assert.equal(h.log.filter((c) => c.url === '/api/setup/detect?recheck=1').length, 1);
    again.resolve(reply({ checks: [row('claude', 'ok'), row('git', 'ok')] })); await settle();
    assert.equal(lookCard(h, 'detect'), null);
    assert.deepEqual(welcomeText(h, '.sg-body .sg-found-item'), ['Claude Code', 'Git']);
  } finally { h.close(); }
});

test('Welcome: the team item: Using your team’s setup with Undo on a first start with a team; Undo and Use it switch through teamSwitch and repaint; none without a team', async () => {
  // The team names a uiLevel, a limit and a Claude Code role; Worca's default for that role is Haiku (#1450).
  const team = { ...TEAM_FILE, file: { ...TEAM_FILE.file,
    values: { work: { pipelineCostLimitUsd: 8, uiLevel: 'advanced' }, models: { modelRoles: { claude: { deep: { model: 'claude-opus-5-5' } } } } },
    keys: ['work.pipelineCostLimitUsd', 'work.uiLevel', 'models.modelRoles.claude.deep'] } };
  const settings = { ...SETTINGS, uiLevel: null, pipelineCostLimitUsd: null, roleDefaults: { claude: { deep: { model: 'claude-haiku-5-5' } } } };
  let h = await open({ entry: 'first', team, settings, detect: { ...DETECT, checks: [...DETECT.checks, TEAM_CHECK] } });
  try {
    const item = () => h.$('.sg-body ul.sg-found > li.sg-found-item.sg-team');
    const a = () => h.state().answers;
    assert.equal(item().querySelector('.sg-team-line').textContent, 'Using your team’s setup');
    assert.equal(item().title, TEAM_CHECK.line);
    const undo = item().querySelector('button.btn.btn-sm.sg-team-switch');
    assert.equal(undo.textContent, 'Undo');
    assert.equal(undo.type, 'button');
    assert.equal(h.$$('.sg-body .sg-team').length, 1);
    assert.equal(a().work.uiLevel, 'advanced');
    assert.equal(a().models.modelRoles.claude.deep.model, 'claude-opus-5-5');
    assert.deepEqual([...a().found.team].sort(), ['models.modelRoles.claude.deep', 'work.pipelineCostLimitUsd', 'work.uiLevel']);
    assert.deepEqual(a().found.defaults, []);
    // The person changes the limit; Undo keeps it and puts the rest back to the answers without the team.
    a().work.pipelineCostLimitUsd = 3;
    await h.click(undo);
    assert.equal(item().querySelector('.sg-team-line').textContent, 'Your team shares a setup');
    assert.equal(item().querySelector('.sg-team-switch').textContent, 'Use it');
    assert.equal(a().work.uiLevel, null);
    assert.equal(a().work.pipelineCostLimitUsd, 3, 'a changed key is kept');
    assert.equal(a().models.modelRoles.claude.deep.model, 'claude-haiku-5-5', 'the role goes back to Worca’s default, not a blank');
    assert.deepEqual(a().found.team, []);
    assert.deepEqual(a().found.defaults, ['models.modelRoles.claude.deep']);
    // Use it: the team values come back over the default role, never by "fill the blanks".
    await h.click(item().querySelector('.sg-team-switch'));
    assert.equal(item().querySelector('.sg-team-line').textContent, 'Using your team’s setup');
    assert.equal(item().querySelector('.sg-team-switch').textContent, 'Undo');
    assert.equal(a().work.uiLevel, 'advanced');
    assert.equal(a().models.modelRoles.claude.deep.model, 'claude-opus-5-5');
    assert.equal(a().work.pipelineCostLimitUsd, 3);
    assert.deepEqual([...a().found.team].sort(), ['models.modelRoles.claude.deep', 'work.pipelineCostLimitUsd', 'work.uiLevel']);
    assert.deepEqual(a().found.defaults, []);
  } finally { h.close(); }
  // No team file, no policy home: no team item and no team row.
  h = await open({ entry: 'first', team: TEAM_NONE });
  try { assert.equal(h.$('.sg-body .sg-team'), null); assert.equal(h.$('.sg-body .sg-team-info'), null); } finally { h.close(); }
  const none = { id: 'teamSetup', label: 'Team setup', state: 'no', line: 'No team setup file was found.' };
  h = await open({ entry: 'rerun', detect: { checks: [...DETECT.checks, none] } });
  try { assert.equal(h.$('.sg-body .sg-team'), null); assert.equal(h.$('.sg-body .sg-team-info'), null, 'no file and no policy home: no row'); } finally { h.close(); }
  // Other entries never switch: a re-run with a team file or a policy home only reports it, with the Team chip.
  h = await open({ entry: 'rerun', team: TEAM_FILE, detect: { ...DETECT, checks: [...DETECT.checks, TEAM_CHECK] } });
  try {
    assert.equal(h.$('.sg-body .sg-team'), null);
    const info = h.$('.sg-body ul.sg-found > li.sg-found-item.sg-team-info');
    assert.equal(info.title, TEAM_CHECK.line);
    assert.equal(info.querySelector('.badge.team').textContent, 'Team');
    assert.equal(info.querySelector('button'), null);
  } finally { h.close(); }
  const homes = [{ home: 'acme/gateway', hash: 'bbbb', unmapped: [], values: { work: { totalCostLimitUsd: 40 } }, keys: ['work.totalCostLimitUsd'] }];
  h = await open({ entry: 'rerun', team: { file: { found: false }, homes }, detect: { checks: [...DETECT.checks, none] } });
  try {
    assert.equal(h.$('.sg-body .sg-team'), null);
    const info = h.$('.sg-body .sg-team-info');
    assert.match(info.textContent, /^Team setup/);
    assert.equal(info.title, 'Your team policy recommends a setup (acme/gateway).');
    assert.equal(info.querySelector('.badge.team').textContent, 'Team');
  } finally { h.close(); }
  // A refused team file is a needs-a-look card, never a team item.
  const warn = { ...TEAM_CHECK, state: 'warn', line: 'The team setup in ~/.worca-cc/team-setup.json was not used: bad.' };
  h = await open({ entry: 'first', detect: { ...DETECT, checks: [...DETECT.checks, warn] } });
  try {
    assert.equal(h.$('.sg-body .sg-team'), null);
    assert.equal(h.$('.sg-body .sg-team-info'), null);
    assert.ok(lookCard(h, 'teamSetup'));
  } finally { h.close(); }
});

test('Welcome: Check again replaces the answer and repaints', async () => {
  const answers = [reply({ platform: 'darwin', checks: [row('claude', 'ok'), row('gh', 'ok', { facts: { installed: true, signedIn: true } }), row('git', 'ok')] }), reply({ error: 'boom' }, 500), reply({ platform: 'darwin', checks: [row('claude', 'ok')] })];
  const held = deferred(); const third = deferred();
  const h = await open({ entry: 'rerun', detect: { platform: 'darwin', checks: [row('claude', 'ok'), row('gh', 'warn', { facts: { installed: true, signedIn: false } })] },
    routes: { '/api/setup/detect?recheck=1': async (_o, n) => { if (n === 1) await held.promise; if (n === 3) await third.promise; return answers[n - 1]; } } });
  try {
    const gh = lookCard(h, 'gh');
    assert.equal(gh.title, 'GitHub CLI is not signed in');
    gh.button.focus();
    gh.button.click(); await settle();
    assert.equal(gh.button.textContent, 'Checking…');
    assert.equal(gh.button.disabled, true);
    gh.button.click(); await settle();                                 // a second press asks nothing more
    assert.equal(h.log.filter((c) => c.url === '/api/setup/detect?recheck=1').length, 1);
    h.handle.goTo('welcome'); await settle();                          // a repaint meanwhile keeps every Check again busy
    assert.equal(lookCard(h, 'gh').button.textContent, 'Checking…');
    assert.equal(lookCard(h, 'gh').button.disabled, true);
    held.resolve(); await settle();
    assert.equal(lookCard(h, 'gh'), null, 'signed in now: the card is gone');
    assert.deepEqual(welcomeText(h, '.sg-body .sg-found-item'), ['Claude Code', 'Git', 'GitHub']);
    assert.equal(h.state().detect.checks.length, 3, 'S.detect is the new answer');
    assert.equal(h.$('.sg-body .sg-check-line'), null);
    // A failed check keeps the rows and says why.
    const before = welcomeText(h, '.sg-body .sg-found-item');
    h.state().detect.checks[1] = row('gh', 'warn', { facts: { installed: true, signedIn: false } }); h.handle.goTo('welcome'); await settle();
    await h.click(lookCard(h, 'gh').button);
    assert.deepEqual(welcomeText(h, '.sg-body .sg-found-item'), before.filter((t) => t !== 'GitHub'));
    assert.ok(lookCard(h, 'gh'), 'the rows stay');
    assert.match(h.$('.sg-body .sg-check-line').textContent, /^Couldn't check just now: boom/);
    // Check again once more: the line goes while it runs, a press meanwhile writes none, and a good answer leaves none.
    const b = lookCard(h, 'gh').button;
    b.click(); await settle();
    assert.equal(h.$('.sg-body .sg-check-line'), null);
    b.dispatchEvent(new h.window.Event('click')); await settle();   // reaches the listener even while disabled
    assert.equal(h.$('.sg-body .sg-check-line'), null);
    assert.equal(h.log.filter((c) => c.url === '/api/setup/detect?recheck=1').length, 3);
    third.resolve(); await settle();
    assert.equal(h.$('.sg-body .sg-check-line'), null);
    assert.deepEqual(welcomeText(h, '.sg-body .sg-found-item'), ['Claude Code']);
  } finally { h.close(); }
});

test('AC-5.4: a first start pre-fills blanks from the team file and marks the rows Team', async () => {
  // Both team keys must be blank in what is saved, or D19 keeps the saved values (qa-2-2).
  const h = await open({ entry: 'first', team: TEAM_FILE, settings: { ...SETTINGS, uiLevel: null, pipelineCostLimitUsd: null },
    detect: { ...DETECT, checks: [...DETECT.checks, TEAM_CHECK] }, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: [] }, 202) } });
  try {
    const item = h.$('.sg-body li.sg-found-item.sg-team');
    assert.equal(`${item.querySelector('.sg-team-line').textContent} · ${item.querySelector('.sg-team-switch').textContent}`, 'Using your team’s setup · Undo');
    assert.equal(h.$('.sg-body li.sg-found-item[data-key="harness.claude"] .badge.team'), null, 'only the team item is the team’s');
    assert.deepEqual([...h.state().answers.found.team].sort(), ['work.pipelineCostLimitUsd', 'work.uiLevel']);
    await h.goTo('review');
    await h.click('.sg-primary');
    const work = bodyOf(h.applies()[0]).work;
    assert.equal(work.uiLevel, 'advanced');
    assert.equal(work.pipelineCostLimitUsd, 8);
  } finally { h.close(); }
});

test('AC-5.4: blank means not in settings.json: defaulted keys of a fresh home take the team values (webui-1)', async () => {
  // A fresh home: GET /api/settings fills in defaults, so uiLevel and networkWait are not null, but savedKeys is empty.
  const team = { ...TEAM_FILE, savedKeys: [], file: { ...TEAM_FILE.file,
    values: { work: { pipelineCostLimitUsd: 8, uiLevel: 'advanced', networkWait: { enabled: true, maxWaitMin: 60 } } },
    keys: ['work.pipelineCostLimitUsd', 'work.uiLevel', 'work.networkWait'] } };
  const h = await open({ entry: 'first', team, settings: { ...SETTINGS, pipelineCostLimitUsd: null, networkWait: { enabled: true, maxWaitMin: 240 } },
    routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: [] }, 202) } });
  try {
    assert.equal(h.$('.sg-body .sg-team .sg-team-line').textContent, 'Using your team’s setup');
    await h.goTo('review');
    await h.click('.sg-primary');
    const work = bodyOf(h.applies()[0]).work;
    assert.equal(work.uiLevel, 'advanced');
    assert.equal(work.pipelineCostLimitUsd, 8);
    assert.deepEqual(work.networkWait, { enabled: true, maxWaitMin: 60 });
  } finally { h.close(); }
  // A key the person saved keeps its value even when the team names it.
  const kept = await open({ entry: 'first', team: { ...team, savedKeys: ['uiLevel'] }, settings: { ...SETTINGS, pipelineCostLimitUsd: null } });
  try {
    assert.equal(kept.state().answers.work.uiLevel, 'simple');
    assert.equal(kept.state().answers.work.pipelineCostLimitUsd, 8);
    assert.equal(kept.state().answers.found.team.includes('work.uiLevel'), false);
  } finally { kept.close(); }
});

test('AC-5.4: saved values win on a first start: the team fills only what is blank', async () => {
  const h = await open({ entry: 'first', team: TEAM_FILE, settings: { ...SETTINGS, pipelineCostLimitUsd: 3 } });
  try {
    assert.equal(h.state().answers.work.pipelineCostLimitUsd, 3);
    assert.equal(h.state().answers.found.team.includes('work.pipelineCostLimitUsd'), false);
    assert.equal(h.$('.sg-body .sg-team .sg-team-line').textContent, 'Using your team’s setup', 'the team filled nothing: the setup is already the team’s');
    // Undo and Use it never touch a key the team did not fill.
    await h.click('.sg-body .sg-team .sg-team-switch');
    assert.equal(h.state().answers.work.pipelineCostLimitUsd, 3);
    await h.click('.sg-body .sg-team .sg-team-switch');
    assert.equal(h.state().answers.work.pipelineCostLimitUsd, 3);
  } finally { h.close(); }
});

// ── T5: the shell rows that need a field (a Network one) ──
import { backdropClick, pressEscape, discardPrompt, keepEditing, discardChanges } from './helpers/popups.mjs';
import { PROXY_ON, netServer } from './helpers/setup-guide-rig.mjs';

test('the second button: none when the step is as saved, Use saved values once it differs, which puts it back; Skip step when gated', async () => {
  const h = await open({ entry: 'rerun', step: 'network' });
  try {
    assert.equal(h.$('.sg-second'), null, 'nothing to discard and Continue is open: Back and Continue only');
    await h.click('.seg button[data-value="proxy"]');
    assert.equal(h.next().disabled, true);
    assert.equal(h.$('.sg-second').textContent, 'Skip step', 'Continue is blocked by the Test');
    await h.type('network.networkProxy', 'proxy.acme.example');
    await h.click('.sg-test');
    assert.equal(h.next().disabled, false);
    assert.equal(h.$('.sg-second').textContent, 'Use saved values', 'it passes and differs from what is saved');
    await h.click('.sg-second');
    assert.equal(h.step(), 'network', 'Use saved values stays on the step');
    assert.equal(h.$('.seg button[aria-pressed="true"]').dataset.value, 'direct', 'the saved Direct is back');
    assert.equal(h.state().answers.network.host, '');
    assert.equal(h.$('.sg-second'), null);
    await h.click('.seg button[data-value="proxy"]');
    await h.click('.sg-second');                                       // Skip step: put back, and on
    assert.equal(h.step(), 'harness');
    assert.equal(h.state().answers.network.mode, 'direct');
  } finally { h.close(); }
});

test('close rules: Skip all / Cancel close at once untouched and ask after an edit; Escape on an edit asks; a backdrop click never closes; busy blocks', async () => {
  let h = await open();
  try {
    assert.equal(h.$('.sg-later').textContent, 'Skip all');
    await h.click('.sg-later');
    assert.deepEqual(h.closes, ['later']);
    assert.equal(discardPrompt(h.doc), null);
    assert.equal(h.doc.getElementById('setup-modal'), null);
  } finally { h.close(); }
  h = await open({ entry: 'rerun', proxy: PROXY_ON });               // a middle step has Cancel too; untouched it closes at once
  try {
    await h.goTo('network');
    assert.equal(h.$('.sg-later').textContent, 'Cancel');
    await h.click('.sg-later'); await settle();
    assert.equal(discardPrompt(h.doc), null);
    assert.deepEqual(h.closes, ['later']);
    assert.equal(h.doc.getElementById('setup-modal'), null);
  } finally { h.close(); }
  h = await open({ entry: 'rerun', proxy: PROXY_ON });               // after an edit, Cancel asks: Keep editing stays, Discard closes
  try {
    await h.goTo('network');
    await h.type('network.networkProxy.noProxy', '.corp.acme.example');
    await h.click('.sg-later'); await settle();
    assert.ok(discardPrompt(h.doc), 'Discard changes?');
    keepEditing(h.doc); await settle();
    assert.equal(h.step(), 'network');
    assert.equal(h.field('network.networkProxy.noProxy').value, '.corp.acme.example');
    assert.deepEqual(h.closes, []);
    await h.click('.sg-later'); await settle();
    discardChanges(h.doc); await settle();
    assert.deepEqual(h.closes, ['later']);
    assert.equal(h.doc.getElementById('setup-modal'), null);
  } finally { h.close(); }
  h = await open({ entry: 'rerun', proxy: PROXY_ON });
  try {
    await h.goTo('network');
    await h.type('network.networkProxy.noProxy', '.corp.acme.example');
    pressEscape(h.window); await settle();
    assert.ok(discardPrompt(h.doc), 'Discard changes?');
    keepEditing(h.doc); await settle();
    assert.equal(h.step(), 'network');
    backdropClick(h.window, h.doc.getElementById('setup-modal')); await settle();
    assert.ok(h.doc.getElementById('setup-modal'), 'a backdrop click never closes it');
    assert.deepEqual(h.closes, []);
  } finally { h.close(); }
  // Busy: while the network apply is out, Escape neither asks nor closes, and the foot has no way out.
  const held = deferred();
  const net = netServer({ proxy: PROXY_ON });
  h = await open({ entry: 'rerun', step: 'network', proxy: PROXY_ON, routes: { ...net.routes, '/api/setup/apply': () => held.promise } });
  try {
    await h.click('.seg button[data-value="direct"]');
    await h.click('.sg-primary');
    assert.equal(h.status().textContent, 'Working…');
    assert.deepEqual(h.footButtons(), []);
    pressEscape(h.window); await settle();
    assert.equal(discardPrompt(h.doc), null);
    assert.deepEqual(h.closes, []);
    assert.ok(h.doc.getElementById('setup-modal'));
    held.resolve(reply({ error: 'refused' }, 500)); await settle();
    assert.equal(h.status().textContent, 'refused');
    assert.ok(h.$('.sg-later'), 'the way out is back');
  } finally { h.close(); }
});

test('an edit clears the error and aria-invalid', async () => {
  const err = { field: 'network.networkProxy.noProxy', error: 'That host list is not valid.' };
  const h = await open({ entry: 'rerun', step: 'network', proxy: PROXY_ON, routes: { '/api/setup/apply': reply(err, 400) } });
  try {
    await h.type('network.networkProxy.noProxy', 'bad host');
    await h.click('.sg-test');
    await h.click('.sg-primary');
    assert.equal(h.status().textContent, err.error);
    assert.ok(h.status().classList.contains('err'));
    assert.equal(h.field('network.networkProxy.noProxy').getAttribute('aria-invalid'), 'true');
    assert.equal(h.doc.activeElement, h.field('network.networkProxy.noProxy'), 'the marked field has the focus');
    await h.type('network.networkProxy.noProxy', 'intranet.acme.example');
    assert.equal(h.status().classList.contains('err'), false);
    assert.equal(h.status().textContent, 'Test the connection to continue', 'the gate reason is back');
    assert.equal(h.$$('[aria-invalid]').length, 0, 'the cleared error leaves no aria-invalid');
    assert.equal(h.doc.activeElement, h.field('network.networkProxy.noProxy'), 'typing keeps the focus in the field');
  } finally { h.close(); }
});

// ── T6: Harness (step-harness.mjs) ──
import { engineSetup } from '../src/shared/engine-setup.mjs';
import { CATALOG } from './helpers/setup-guide-rig.mjs';

/** An engines entry of the check's `harnesses` row (src/core/setup/detect.mjs facts). */
const eng = (name, extra = {}) => ({ name, label: name, ready: false, line: 'Not ready.', ...extra });
const ready = (name) => eng(name, { ready: true, line: 'Ready.' });
/** A machine check with these engines; the claude row is its own (signed in by default). */
const harnessDetect = (engines, claude = row('claude', 'ok')) => ({ platform: 'darwin',
  checks: [claude, row('direct', 'ok'), row('harnesses', 'warn', { label: 'Engines', facts: { engines } })] });
/** The catalog plus two Codex built-ins (and a hidden one that never counts). */
const CODEX_CATALOG = [...CATALOG, { id: 'gpt-5.5', label: 'GPT-5.5', engine: 'codex', custom: false },
  { id: 'gpt-5.5-mini', label: 'GPT-5.5 mini', engine: 'codex', custom: false }, { id: 'gpt-old', label: 'Old', engine: 'codex', custom: false, hidden: true }];
const openHarness = async ({ routes = {}, ...opts } = {}) => {
  const h = await open({ entry: 'rerun', ...opts, routes: { '/api/config': reply({ models: CODEX_CATALOG }), ...routes } });
  await h.nav('harness');
  return h;
};
/** A harness's card: { node: the part that picks it, pressed, name, line, state: the strip's words, mark }. */
function tile(h, name) {
  const box = h.$(`.sg-body .sg-hc[data-harness="${name}"]`);
  if (!box) return null;
  const t = box.querySelector('button.sg-tile.sg-harness');
  return { box, node: t, pressed: t?.getAttribute('aria-pressed') ?? null, name: box.querySelector('.sg-tile-name').textContent, line: box.querySelector('.sg-tile-line').textContent,
    state: [...box.querySelector('.sg-hc-state').children].map((n) => n.textContent), mark: box.querySelector('.mdl-mark') };
}
const tiles = (h) => h.$$('.sg-body button.sg-tile.sg-harness').map((n) => n.dataset.harness);
/** The harness runs start on, by its card; null when no picked card has it. */
const startsOn = (h) => h.$('.sg-hc[data-start]')?.dataset.harness ?? null;
const startOn = (h, name) => h.click(`.sg-run-here[data-value="${name}"]`);
const missingRow = (h) => h.$('.sg-body button.sg-missing');
const openMissing = async (h) => { if (missingRow(h).getAttribute('aria-expanded') !== 'true') await h.click(missingRow(h)); };
const notReady = (h) => h.$$('.sg-body .sg-hc').filter((c) => !c.querySelector('button.sg-harness')).map((c) => c.dataset.harness);
/** A row of How to fix or Not on this machine: { name, line, command, copy, mark }. */
const lineOf = (n) => ({ name: n.querySelector('.sg-line-name').textContent, line: n.querySelector('.sg-line-sub')?.textContent ?? null,
  command: n.querySelector('.sg-command code')?.textContent ?? null, copy: !!n.querySelector('.sg-command button'), mark: !!n.querySelector('.mdl-mark') });

test('Harness: cards: the built-in count, and a strip with Ready and where runs start; picking toggles aria-pressed', async () => {
  let h = await openHarness({ detect: harnessDetect([ready('claude'), ready('codex'), ready('cursor')]) });
  try {
    assert.equal(h.step(), 'harness');
    assert.deepEqual(tiles(h), ['claude', 'codex', 'cursor'], 'one card per ready harness, in ROLE_HARNESSES order');
    const claude = tile(h, 'claude'); const codex = tile(h, 'codex'); const cursor = tile(h, 'cursor');
    assert.deepEqual([claude.name, codex.name, cursor.name], ['Claude Code', 'OpenAI Codex', 'Cursor']);
    assert.equal(claude.line, '2 models built in');
    assert.equal(codex.line, '2 models built in', 'a hidden built-in does not count');
    assert.equal(cursor.line, 'Picks its own models');
    for (const t of [claude, codex, cursor]) {
      assert.ok(t.mark, `${t.name} has its mark`);
      assert.equal(t.node.type, 'button');
      assert.equal(t.node.disabled, false);
    }
    assert.deepEqual(claude.state, ['Ready', 'Runs start here']);
    assert.deepEqual(codex.state, ['Ready', 'Not used']);
    assert.deepEqual([claude.pressed, codex.pressed, cursor.pressed], ['true', 'false', 'false']);
    assert.deepEqual(notReady(h), [], 'nothing installed but not ready');
    assert.equal(missingRow(h).querySelector('.sg-line-sub').textContent, 'GitHub Copilot CLI, Antigravity (AGY), Goose, OpenCode, Qwen Code', 'the five harnesses not found are one row');
    assert.equal(h.next().textContent, 'Continue');
    assert.equal(h.next().disabled, false);
    // Picking toggles the card and the picked set; the pressed card keeps the focus across the repaint.
    codex.node.focus();
    await h.click(codex.node);
    assert.equal(tile(h, 'codex').pressed, 'true');
    assert.deepEqual(tile(h, 'codex').state, ['Ready', 'Start runs here']);
    assert.deepEqual(h.state().answers.harness.picked, ['claude', 'codex']);
    assert.equal(h.doc.activeElement, tile(h, 'codex').node, 'the focus stays on the card that was pressed');
    await h.click(tile(h, 'codex').node);
    assert.equal(tile(h, 'codex').pressed, 'false');
    assert.deepEqual(h.state().answers.harness.picked, ['claude']);
    // Nothing picked: the gate.
    await h.click(tile(h, 'claude').node);
    assert.equal(tile(h, 'claude').pressed, 'false');
    assert.deepEqual(h.state().answers.harness.picked, []);
    assert.equal(h.status().textContent, 'Pick a harness to go on');
    assert.equal(h.next().disabled, true);
    assert.equal(startsOn(h), null, 'runs start on no card that is not picked');
  } finally { h.close(); }
  // Claude installed but not signed in: no models yet. One built-in reads in the singular.
  h = await openHarness({ detect: harnessDetect([ready('codex'), ready('qwen')], row('claude', 'no', { facts: { installed: true, auth: 'signed-out' } })),
    routes: { '/api/config': reply({ models: [...CODEX_CATALOG, { id: 'qwen3-coder', label: 'Qwen3 Coder', engine: 'qwen', custom: false }] }) } });
  try {
    assert.deepEqual(tiles(h), ['claude', 'codex', 'qwen']);
    assert.equal(tile(h, 'qwen').line, '1 model built in');
    assert.equal(tile(h, 'claude').line, 'No models yet. Sign-in is optional.');
    assert.deepEqual(tile(h, 'claude').state, ['Ready', 'Runs start here']);
  } finally { h.close(); }
  // A saved run harness that is not ready now keeps its card: Not ready, still pressable, with How to fix.
  h = await openHarness({ settings: { ...SETTINGS, runEngine: 'codex' }, detect: harnessDetect([ready('claude'), eng('codex', { cause: 'signin' })]) });
  try {
    assert.deepEqual(tiles(h), ['claude', 'codex']);
    const codex = tile(h, 'codex');
    assert.deepEqual(codex.state, ['Not ready', 'Runs start here', 'How to fix']);
    assert.equal(codex.pressed, 'true');
    assert.equal(codex.line, '2 models built in');
    assert.equal(codex.box.querySelector('.sg-dot').title, 'Not signed in. OpenAI Codex runs only on its own sign-in.', 'the reason rides the state');
    assert.deepEqual(notReady(h), []);
    await h.click(codex.node);
    assert.deepEqual(notReady(h), ['codex'], 'unpicked, it is a not-ready card again: nothing to press');
  } finally { h.close(); }
  // The look (jsdom loads no stylesheet): a --line-2 border at --r-md; picked is an ink outline, never a fill.
  const css = readStyleCss();
  assert.match(css, /\.setup-card \.sg-tile\{[^}]*border:1px solid var\(--line-2\);[^}]*border-radius:var\(--r-md\);/);
  assert.ok(css.includes('.setup-card .sg-tile[aria-pressed="true"]:not(:focus-visible){outline:1px solid var(--ink);outline-offset:-2px;}'));
  assert.ok(css.includes('.setup-card .sg-hc[data-start]{border-color:var(--ink);outline:1px solid var(--ink);}'));
});

test('Harness: Start runs here moves where runs start; dropping the run harness moves runEngine', async () => {
  let h = await openHarness({ detect: harnessDetect([ready('claude'), ready('codex'), ready('cursor')]) });
  try {
    assert.equal(startsOn(h), 'claude');
    assert.equal(h.$('.sg-run-here'), null, 'one picked: nothing to choose');
    // Picked in any order, the set keeps the harness order (so "the first picked" is stable).
    await h.click(tile(h, 'cursor').node);
    await h.click(tile(h, 'codex').node);
    assert.deepEqual(h.state().answers.harness.picked, ['claude', 'codex', 'cursor']);
    await h.click(tile(h, 'cursor').node);
    assert.deepEqual(h.$$('.sg-run-here').map((b) => [b.dataset.value, b.getAttribute('aria-label')]), [['codex', 'Start runs on OpenAI Codex']]);
    await startOn(h, 'codex');
    assert.equal(h.state().answers.work.runEngine, 'codex');
    assert.deepEqual(tile(h, 'codex').state, ['Ready', 'Runs start here']);
    assert.deepEqual(tile(h, 'claude').state, ['Ready', 'Start runs here']);
    // Put back to what the saved value means (unset = Claude Code): the saved null is written, so nothing is sent.
    await startOn(h, 'claude');
    assert.equal(h.state().answers.work.runEngine, null);
    // Dropping the run harness: runs start on the first picked one.
    await startOn(h, 'codex');
    await h.click(tile(h, 'cursor').node);
    await h.click(tile(h, 'claude').node);
    assert.equal(h.state().answers.work.runEngine, 'codex', 'dropping another harness keeps the run harness');
    await h.click(tile(h, 'codex').node);
    assert.deepEqual(h.state().answers.harness.picked, ['cursor']);
    assert.equal(h.state().answers.work.runEngine, 'cursor');
    assert.equal(startsOn(h), 'cursor');
  } finally { h.close(); }
  // A saved run harness: dropping it moves runs to the first picked; nothing picked puts the saved value back.
  const roles = { claude: { deep: { model: 'claude-opus-5-5' } } };
  h = await openHarness({ settings: { ...SETTINGS, runEngine: 'codex', modelRoles: roles }, detect: harnessDetect([ready('claude'), ready('codex'), ready('cursor')]) });
  try {
    assert.deepEqual(h.state().answers.harness.picked, ['claude', 'codex']);
    assert.equal(startsOn(h), 'codex');
    await h.click(tile(h, 'codex').node);
    assert.equal(h.state().answers.work.runEngine, 'claude', 'Claude Code differs from the saved Codex, so it is written');
    await h.click(tile(h, 'claude').node);
    assert.deepEqual(h.state().answers.harness.picked, []);
    assert.equal(h.state().answers.work.runEngine, 'codex', 'nothing picked: the saved value');
    await h.click(tile(h, 'cursor').node);
    assert.equal(h.state().answers.work.runEngine, 'cursor');
    await h.click(tile(h, 'codex').node);
    await startOn(h, 'codex');
    assert.equal(h.state().answers.work.runEngine, 'codex', 'the saved value itself');
  } finally { h.close(); }
});

test('Harness: How to fix lists every harness that is not ready; Not on this machine lists how to add the rest; Check again in each', async () => {
  const engines = [ready('claude'), eng('codex', { cause: 'signin' }), eng('copilot', { cause: 'missing' }), eng('gemini', { cause: 'cli' }),
    eng('goose', { cause: 'missing' }), eng('opencode', { cause: 'cli', broker: true, line: 'Signed in on the <b>key page</b> only.' })];
  const later = harnessDetect([...engines.filter((e) => e.name !== 'copilot'), ready('copilot')]);
  let recheck = reply(later);
  const h = await openHarness({ detect: harnessDetect(engines), routes: { '/api/setup/detect?recheck=1': () => recheck } });
  try {
    assert.deepEqual(tiles(h), ['claude']);
    assert.deepEqual(notReady(h), ['codex', 'gemini', 'opencode']);
    assert.deepEqual(tile(h, 'codex').state, ['Not ready', 'How to fix']);
    assert.equal(h.$('.sg-fix-panel'), null, 'closed until asked');
    await h.click('.sg-fix[data-value="codex"]');
    assert.equal(h.$('.sg-fix[data-value="codex"]').getAttribute('aria-controls'), h.$('.sg-fix-panel').id);
    assert.deepEqual(h.$$('.sg-fix').map((b) => `${b.textContent}:${b.getAttribute('aria-expanded')}`), ['Hide:true', 'Hide:true', 'Hide:true'], 'one panel for all of them');
    const fixes = h.$$('.sg-fix-panel .sg-line');
    assert.deepEqual(fixes.map(lineOf), [
      { name: 'OpenAI Codex', line: 'Not signed in. OpenAI Codex runs only on its own sign-in.', command: 'codex login', copy: true, mark: true },
      { name: 'Antigravity (AGY)', line: 'Installed, but it did not start when Worca checked it.', command: 'agy login', copy: true, mark: true },
      { ...lineOf(fixes[2]), name: 'OpenCode', line: 'Signed in on the <b>key page</b> only.' }], 'the broker line is text, never markup');
    assert.equal(fixes[2].querySelector('b'), null);
    assert.equal(h.$('.sg-fix-panel .sg-strip-line').textContent, 'Run the command in a terminal, then check again.');
    // Not on this machine: one closed row that names them; open, a row each with its install command or words.
    assert.equal(missingRow(h).type, 'button');
    assert.equal(missingRow(h).querySelector('.sg-line-name').textContent, 'Not on this machine');
    assert.equal(missingRow(h).querySelector('.sg-line-sub').textContent, 'GitHub Copilot CLI, Cursor, Goose, Qwen Code');
    missingRow(h).focus();
    await h.click(missingRow(h));
    assert.equal(missingRow(h).getAttribute('aria-expanded'), 'true');
    assert.equal(missingRow(h).getAttribute('aria-controls'), h.$('.sg-missing-rows').id);
    assert.equal(h.doc.activeElement, missingRow(h), 'the row keeps the focus');
    const add = h.$$('.sg-missing-rows .sg-line');
    assert.deepEqual(add.map((n) => [n.dataset.harness, lineOf(n).command]), ['copilot', 'cursor', 'goose', 'qwen'].map((n) => [n, engineSetup(n)?.install?.[0] ?? null]));
    assert.equal(lineOf(add[0]).command, 'npm install -g @github/copilot');
    assert.equal(add[1].querySelector('.sg-missing-text').textContent, 'Install the Cursor CLI (cursor-agent).');
    assert.equal(h.$('.sg-missing-rows .sg-strip-line').textContent, 'Install it, then check again. It will show up as a harness.');
    // Check again reads the machine past the cache: the installed Copilot CLI is a card now.
    await h.click('.sg-look-act[data-value="missing"]');
    assert.equal(h.log.filter((r) => r.url === '/api/setup/detect?recheck=1').length, 1);
    assert.deepEqual(tiles(h), ['claude', 'copilot']);
    assert.equal(tile(h, 'copilot').name, 'GitHub Copilot CLI');
    assert.equal(tile(h, 'copilot').pressed, 'false');
    assert.equal(h.$('.sg-missing-rows .sg-line[data-harness="copilot"]'), null);
    assert.equal(h.$('.sg-body .sg-check-line'), null);
    // A failed check keeps the cards and says why.
    recheck = reply({ error: 'The check is down.' }, 500);
    await h.click('.sg-look-act[data-value="fix"]');
    assert.equal(h.$('.sg-body p.hint.err.sg-check-line').textContent, 'Couldn\'t check just now: The check is down.');
    assert.deepEqual(notReady(h), ['codex', 'gemini', 'opencode']);
    recheck = reply(later);
    await h.click('.sg-look-act[data-value="fix"]');
    assert.equal(h.$('.sg-body .sg-check-line'), null, 'a later answer clears the line');
    await h.click('.sg-fix[data-value="codex"]');
    assert.equal(h.$('.sg-fix-panel'), null, 'Hide closes it');
  } finally { h.close(); }
});

test('Harness: a missing Claude: under Not on this machine with npm install -g @anthropic-ai/claude-code', async () => {
  // Claude's rule is its own row (installed false), even where its engines entry has no cause.
  const h = await openHarness({ entry: 'first', detect: harnessDetect([eng('claude'), ready('codex')], row('claude', 'no', { facts: { installed: false } })) });
  try {
    assert.deepEqual(tiles(h), ['codex']);
    assert.deepEqual(h.state().answers.harness.picked, ['codex'], 'the first ready harness is picked');
    assert.equal(startsOn(h), null, 'runs start on the saved (unset) Claude Code, which is not picked');
    assert.deepEqual(tile(h, 'codex').state, ['Ready', 'Start runs here']);
    assert.deepEqual(notReady(h), []);
    await openMissing(h);
    assert.equal(h.$('.sg-missing-rows .sg-line').dataset.harness, 'claude');
    assert.equal(lineOf(h.$('.sg-missing-rows .sg-line')).command, 'npm install -g @anthropic-ai/claude-code');
    // Picking Codex's card: runs start there, and it is written (the saved unset value means Claude Code).
    await h.click(tile(h, 'codex').node);
    await h.click(tile(h, 'codex').node);
    assert.equal(h.state().answers.work.runEngine, 'codex');
    assert.deepEqual(tile(h, 'codex').state, ['Ready', 'Runs start here']);
  } finally { h.close(); }
});

// Review M5: "as saved" is read with the machine check, so a ready Codex with saved roles stays picked in the baseline.
test('Harness: a ready Codex with saved roles is as saved: no second button; Use saved values brings it back', async () => {
  const settings = { ...SETTINGS, modelRoles: { codex: { deep: { model: 'gpt-5.5' } } } };
  const h = await openHarness({ settings, detect: harnessDetect([ready('claude'), ready('codex')]) });
  try {
    assert.deepEqual(h.state().answers.harness.picked, ['claude', 'codex']);
    assert.deepEqual(h.footButtons(), ['Cancel', 'Back', 'Continue'], 'untouched: no second button');
    await h.click(tile(h, 'codex').node);
    assert.deepEqual(h.state().answers.harness.picked, ['claude']);
    assert.deepEqual(h.footButtons(), ['Cancel', 'Use saved values', 'Back', 'Continue']);
    await h.click('.sg-second');
    assert.deepEqual(h.state().answers.harness.picked, ['claude', 'codex'], 'the saved pick, Codex included');
    assert.deepEqual(h.footButtons(), ['Cancel', 'Back', 'Continue']);
  } finally { h.close(); }
});

test('Harness: Use saved values resets the pick and runEngine', async () => {
  const h = await openHarness({ detect: harnessDetect([ready('claude'), ready('codex')]) });
  try {
    assert.deepEqual(h.footButtons(), ['Cancel', 'Back', 'Continue'], 'as saved: no second button');
    await h.click(tile(h, 'codex').node);
    await startOn(h, 'codex');
    assert.equal(h.state().answers.work.runEngine, 'codex');
    assert.deepEqual(h.footButtons(), ['Cancel', 'Use saved values', 'Back', 'Continue']);
    await h.click('.sg-second');
    assert.equal(h.step(), 'harness', 'Use saved values stays on the step');
    assert.deepEqual(h.state().answers.harness.picked, ['claude']);
    assert.equal(h.state().answers.work.runEngine, null);
    assert.equal(tile(h, 'codex').pressed, 'false');
    assert.deepEqual(tile(h, 'claude').state, ['Ready', 'Runs start here']);
    assert.deepEqual(h.footButtons(), ['Cancel', 'Back', 'Continue']);
    // A picked set back where it started, in another order of clicks, is as saved too.
    await h.click(tile(h, 'codex').node);
    await h.click(tile(h, 'codex').node);
    assert.deepEqual(h.footButtons(), ['Cancel', 'Back', 'Continue']);
    // Gated: Skip step puts the step back and goes on.
    await h.click(tile(h, 'claude').node);
    assert.deepEqual(h.footButtons(), ['Cancel', 'Skip step', 'Back', 'Continue']);
    await h.click('.sg-second');
    assert.equal(h.step(), 'models');
    assert.deepEqual(h.state().answers.harness.picked, ['claude']);
  } finally { h.close(); }
});

// T7 (:2099): every line a server or the machine wrote is set as text, never parsed as markup.
test('server text renders as text: a Copilot login, a result line, a detect line, a needs-a-look body and a harness reason', async () => {
  const { netServer, COPILOT_ROUTES, check } = await import('./helpers/setup-guide-rig.mjs');
  const evil = '<img src=x onerror=1>';
  const detect = { checks: [check('claude', 'ok', { line: evil }), check('proxyEnv', 'ok', { facts: { host: 'proxy.acme.example:8080' } }), check('direct', 'no'),
    check('teamSetup', 'warn', { line: `Team setup was not used: ${evil}` }),
    check('harnesses', 'ok', { facts: { engines: [{ name: 'claude', ready: true }, { name: 'codex', ready: false, broker: true, line: evil }] } })] };
  const net = netServer();
  const h = await open({ detect, routes: { ...net.routes, ...COPILOT_ROUTES([reply({ ok: true, login: evil })]) } });
  const noMarkup = () => assert.equal(h.$$('img').filter((i) => i.getAttribute('src') === 'x' || i.hasAttribute('onerror')).length, 0, 'nothing was parsed as markup');
  try {
    assert.equal(h.$('.sg-found-item[data-key="harness.claude"]').title, evil, 'a detect line');
    assert.equal(h.$('.sg-look-card[data-key="teamSetup"] .sg-look-body').textContent, evil, 'a needs-a-look body');
    noMarkup();
    await h.click('.sg-primary');                                      // Start
    await h.click('.sg-test');
    await h.click('.sg-primary');                                      // Continue: the network-only apply
    h.handle.onFrame({ type: 'setup-apply', id: net.st.ids[0], result: { id: 'proxy-swap', label: 'Network proxy', state: 'ok', line: evil } });
    await settle();
    assert.ok(h.$('.sg-net-apply').textContent.includes(evil), 'a result line');
    noMarkup();
    await net.done(h);
    assert.equal(h.step(), 'harness');
    await h.click('.sg-fix[data-value="codex"]');
    assert.equal(h.$('.sg-fix-panel .sg-line[data-harness="codex"] .sg-line-sub').textContent, evil, 'a harness reason');
    noMarkup();
    await h.goTo('models');
    await h.click('.sg-cp-signin');
    await h.flush();
    assert.ok(h.$('.sg-copilot').textContent.includes(`@${evil}`), 'a Copilot login');
    noMarkup();
  } finally { h.close(); }
});

// ── T9: Preferences (step-preferences.mjs) ──
import { buildApplyBody, initialAnswers, diffRows } from '../ui/public/setup-assistant/answers.mjs';
import { saved as savedOf } from './helpers/setup-guide-rig.mjs';
import { LEVEL_INFO } from '../ui/public/ui-level.mjs';

const openPrefs = async ({ routes = {}, ...opts } = {}) => {
  const h = await open({ entry: 'rerun', ...opts, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: [] }, 202), ...routes } });
  await h.nav('prefs');
  return h;
};
const levelTile = (h, l) => h.$(`.sg-body button.sg-tile.sg-level[data-value="${l}"]`);
const placeTiles = (h) => h.$$('.sg-body button.sg-tile.sg-place');
const placeTile = (h, name) => h.$(`.sg-body button.sg-tile.sg-place[data-value="${name}"]`);
const prefSection = (h, id) => h.$(`.sg-body .sg-pref[data-section="${id}"]`);
/** Review, then Apply: the work group the apply POST carried. */
async function applyPrefs(h) {
  await h.nav('review');
  await h.click('.sg-primary');
  return bodyOf(h.applies().at(-1)).work;
}
const sandboxes = (docker, e2b) => ({ checks: [...DETECT.checks, ...(docker ? [row('docker', docker[0], { facts: { state: docker[1] } })] : []),
  ...(e2b ? [row('e2b', e2b, { facts: { configured: e2b === 'ok' } })] : [])] });
const POSTURE_NATIVE = { where: 'native', whereLabel: 'Native install', rows: [] };
const POSTURE_BOX = { where: 'hardened', whereLabel: 'Hardened box', rows: [
  { id: 'broker', label: 'Credential broker', status: 'on', value: 'On', tone: 'ok', detail: 'The broker holds the model key. Worca and its agents hold none.' },
  { id: 'network', label: 'Outbound network', status: 'unknown', value: 'Sidecar', tone: 'neutral', detail: 'Through the egress sidecar.' }] };

test('Preferences: level tiles show the three levels with who; one line says what the picked one adds; a click writes uiLevel', async () => {
  // Nothing saved: the level on screen is the pressed tile, and the answer stays null until a click.
  let h = await openPrefs({ settings: { ...SETTINGS, uiLevel: null }, level: 'advanced' });
  try {
    assert.equal(h.step(), 'prefs');
    const group = h.$('.sg-body .sg-levels');
    assert.equal(group.getAttribute('role'), 'group');
    assert.equal(group.getAttribute('aria-label'), 'Interface');
    const tiles = h.$$('.sg-body button.sg-tile.sg-level');
    assert.deepEqual(tiles.map((t) => t.dataset.value), ['simple', 'advanced', 'expert']);
    assert.deepEqual(tiles.map((t) => [t.querySelector('.sg-tile-name').textContent, t.querySelector('.sg-tile-line').textContent]),
      [['Simple', 'New to Worca'], ['Advanced', 'Regular use'], ['Expert', LEVEL_INFO.expert.who]]);
    assert.equal(h.$('.sg-level-adds').textContent, 'Adds Schedules, Statistics, Workspaces, Marketplace and Connectors.');
    for (const t of tiles) {
      assert.equal(t.type, 'button');
      assert.equal(t.title, LEVEL_INFO[t.dataset.value].adds, 'the longer level-menu sentence rides the tile');
      assert.equal(t.querySelector('.sg-tile-name').textContent, LEVEL_INFO[t.dataset.value].label);
    }
    assert.deepEqual(tiles.map((t) => t.getAttribute('aria-pressed')), ['false', 'true', 'false']);
    assert.equal(h.state().answers.work.uiLevel, null);
    await h.click(levelTile(h, 'advanced'));
    assert.equal(h.state().answers.work.uiLevel, null, 'pressing the level on screen writes nothing');
    levelTile(h, 'expert').focus();
    await h.click(levelTile(h, 'expert'));
    assert.equal(h.state().answers.work.uiLevel, 'expert');
    assert.equal(h.$('.sg-level-adds').textContent, 'Adds Team metrics, Team policy and Models.');
    assert.deepEqual(h.$$('.sg-body button.sg-tile.sg-level').map((t) => t.getAttribute('aria-pressed')), ['false', 'false', 'true']);
    assert.equal(h.doc.activeElement, levelTile(h, 'expert'), 'the focus stays on the tile that was pressed');
    assert.equal(h.doc.documentElement.dataset.level, 'advanced', 'the page level changes only once it is applied');
    assert.equal((await applyPrefs(h)).uiLevel, 'expert');
  } finally { h.close(); }
  // A saved level is pressed whatever the page shows; its own tile writes nothing.
  h = await openPrefs({ level: 'expert' });
  try {
    assert.equal(levelTile(h, 'simple').getAttribute('aria-pressed'), 'true');
    assert.equal(levelTile(h, 'expert').getAttribute('aria-pressed'), 'false');
    await h.click(levelTile(h, 'simple'));
    assert.equal(buildApplyBody(h.state().saved, h.state().answers).work, undefined);
  } finally { h.close(); }
});

test('Preferences: where agents run: three tiles, disabled with the reason; a pick is the default execution environment', async () => {
  let h = await openPrefs({ detect: sandboxes(['ok', 'up'], 'warn'), routes: { '/api/security/posture': reply(POSTURE_NATIVE) } });
  try {
    assert.equal(prefSection(h, 'place').querySelector('.sg-pref-title').textContent, 'Where agents run');
    assert.equal(h.$('.sg-body .sg-places').getAttribute('aria-label'), 'Where agents run');
    assert.deepEqual(placeTiles(h).map((t) => [t.dataset.value, t.textContent, t.disabled, t.getAttribute('aria-pressed')]),
      [['local', 'Local', false, 'true'], ['docker', 'Docker', false, 'false'], ['e2b', 'E2B', true, 'false']]);
    assert.ok(placeTiles(h).every((t) => t.querySelector('.ic')), 'each tile has its mark');
    // Each tile's words are its tip, not text on the card: what the place is, and on a disabled tile the reason above it.
    assert.deepEqual(placeTiles(h).map((t) => t.dataset.tip), [
      'Agents run on this machine as you. Not sandboxed.',
      'Each run gets its own container on this machine. The first run builds the image.',
      'The e2b package is not installed with Worca.\nEach run gets its own E2B sandbox. Commits, pushes and PRs stay here.',
    ]);
    assert.match(placeTile(h, 'local').dataset.tip, /Not sandboxed/);
    assert.ok(placeTiles(h).every((t) => t.getAttribute('aria-description') === t.dataset.tip.replace('\n', ' ') && !t.title),
      'a screen reader hears the tip; no second, native tooltip');
    assert.deepEqual([...prefSection(h, 'place').children].map((n) => n.className), ['sg-pref-head', 'sg-places', 'hint sg-where-guide'],
      'nothing under the tiles but the docs link');
    const link = h.$('.sg-body .sg-where-guide a');
    assert.equal(link.textContent, 'Which setup fits you?');
    assert.equal(link.getAttribute('href'), 'https://github.com/worca-org/worca/blob/dev/docs/choose-a-setup.md');
    assert.equal(link.target, '_blank');
    placeTile(h, 'docker').focus();
    await h.click(placeTile(h, 'docker'));
    assert.equal(h.state().answers.work.execEnv, 'docker');
    assert.equal(h.doc.activeElement, placeTile(h, 'docker'), 'the focus stays on the tile that was pressed');
    assert.equal(placeTile(h, 'docker').getAttribute('aria-pressed'), 'true');
    assert.equal(placeTile(h, 'docker').dataset.tip, 'Each run gets its own container on this machine. The first run builds the image.', 'a pick changes no tip');
    assert.match(diffRows(h.state().saved, h.state().answers).find((r) => r.step === 'prefs').line, /^Agents run in Local sandbox \(Docker\)/);
    assert.equal((await applyPrefs(h)).execEnv, 'docker');
  } finally { h.close(); }
  // Each reason: Docker installed but down, Docker missing, no E2B key; a ready E2B is pickable.
  h = await openPrefs({ detect: sandboxes(['warn', 'down'], 'no') });
  try {
    assert.deepEqual(placeTiles(h).slice(1).map((t) => [t.dataset.value, t.dataset.tip.split('\n')[0]]),
      [['docker', 'Docker is not running.'], ['e2b', 'No E2B key is set.']]);
    assert.deepEqual(placeTiles(h).map((t) => t.disabled), [false, true, true]);
  } finally { h.close(); }
  h = await openPrefs({ detect: sandboxes(['no', 'missing'], 'ok') });
  try {
    assert.equal(placeTile(h, 'docker').dataset.tip, 'Docker is not installed.\nEach run gets its own container on this machine. The first run builds the image.');
    assert.equal(placeTile(h, 'e2b').dataset.tip, 'Each run gets its own E2B sandbox. Commits, pushes and PRs stay here.', 'a ready sandbox: no reason in its tip');
    assert.equal(placeTile(h, 'e2b').disabled, false);
    await h.click(placeTile(h, 'e2b'));
    assert.equal(placeTile(h, 'e2b').getAttribute('aria-pressed'), 'true');
    assert.equal(h.state().answers.work.execEnv, 'e2b');
  } finally { h.close(); }
});

test('Preferences: no sandbox found offers Local only and says how to get one; untouched, nothing is sent', async () => {
  const h = await openPrefs();
  try {
    assert.deepEqual(placeTiles(h).map((t) => [t.dataset.value, t.disabled]), [['local', false], ['docker', true], ['e2b', true]]);
    assert.equal(placeTile(h, 'local').getAttribute('aria-pressed'), 'true');
    assert.equal(placeTile(h, 'local').dataset.tip, 'Agents run on this machine as you. Not sandboxed.');
    // No check row, so no reason to give: each disabled tile's tip says how to get its sandbox instead.
    assert.deepEqual([placeTile(h, 'docker'), placeTile(h, 'e2b')].map((t) => t.dataset.tip.split('\n')), [
      ['Start Docker, then open the setup again.', 'Each run gets its own container on this machine. The first run builds the image.'],
      ['Set an E2B key, then open the setup again.', 'Each run gets its own E2B sandbox. Commits, pushes and PRs stay here.'],
    ]);
    assert.equal(h.$('.sg-body .sg-where-none'), null, 'the card itself says nothing under the tiles');
    await h.click(placeTile(h, 'local'));
    assert.equal(buildApplyBody(h.state().saved, h.state().answers).work, undefined);
    assert.equal(buildApplyBody(savedOf(), initialAnswers({ saved: savedOf(), entry: 'rerun' })).work, undefined);
  } finally { h.close(); }
});

test('Preferences: a saved sandbox stays offered and Local clears it', async () => {
  const h = await openPrefs({ settings: { ...SETTINGS, execEnv: 'e2b' } });
  try {
    assert.equal(placeTile(h, 'e2b').getAttribute('aria-pressed'), 'true');
    assert.equal(placeTile(h, 'e2b').disabled, false, 'the saved choice stays enabled though its check failed');
    assert.equal(placeTile(h, 'docker').disabled, true);
    assert.equal(placeTile(h, 'e2b').dataset.tip, 'Each run gets its own E2B sandbox. Commits, pushes and PRs stay here.', 'offered: its tip gives no reason');
    await h.click(placeTile(h, 'local'));
    assert.equal(h.state().answers.work.execEnv, null);
    assert.equal(placeTile(h, 'e2b').disabled, false, 'still offered after Local was picked');
    assert.equal(placeTile(h, 'e2b').getAttribute('aria-pressed'), 'false');
    assert.equal((await applyPrefs(h)).execEnv, null);
  } finally { h.close(); }
});

test('Preferences: in the hardened box: the posture instead of a choice', async () => {
  const h = await openPrefs({ detect: sandboxes(['ok', 'up'], 'no'), routes: { '/api/security/posture': reply(POSTURE_BOX) } });
  try {
    assert.deepEqual(placeTiles(h), [], 'no choice in a box');
    const card = h.$('.sg-body .sg-posture');
    assert.equal(card.closest('.sg-pref').dataset.section, 'place');
    assert.equal(card.closest('.sg-pref').querySelector('.sg-pref-title').textContent, 'Where agents run');
    assert.equal(h.$('.sg-body .sg-posture-line').textContent, 'Worca runs in the hardened box, so its agents already run inside it.');
    const rows = h.$$('.sg-body .sg-posture [data-posture]');
    assert.deepEqual(rows.map((r) => r.dataset.posture), ['broker', 'network']);
    assert.match(rows[0].textContent, /Credential broker.*On/);
    assert.equal(rows[0].querySelector('.sg-posture-detail').textContent, 'The broker holds the model key. Worca and its agents hold none.');
    assert.equal(rows[0].querySelector('.badge').className, 'badge green posture-badge', 'the Security card\'s chip: green for a protection that is on');
    assert.equal(rows[1].querySelector('.badge').textContent, 'Sidecar');
    assert.equal(rows[1].querySelector('.badge').className, 'badge grey posture-badge');
    assert.match(card.closest('.sg-pref').textContent, /runs in the hardened box/);
    assert.ok(card.closest('.sg-pref').querySelector('.sg-where-guide a'));
    assert.equal(h.$('.sg-body [data-tip]'), null, 'no tiles, no tips');
  } finally { h.close(); }
  for (const [where, words] of [['container', 'in a container'], ['hosted', 'on a hosted server']]) {
    const x = await openPrefs({ routes: { '/api/security/posture': reply({ ...POSTURE_BOX, where }) } });
    try { assert.equal(x.$('.sg-body .sg-posture-line').textContent, `Worca runs ${words}, so its agents already run inside it.`); } finally { x.close(); }
  }
});

test('load: the guide keeps the flag rows of GET /api/flags, and an empty list when the call fails', async () => {
  const row = { key: 'smartRunNaming', on: true, locked: true, source: 'env' };
  let h = await open({ entry: 'rerun', routes: { '/api/flags': reply({ flags: [row] }) } });
  try { assert.deepEqual(h.state().saved.flags, [row]); } finally { h.close(); }
  h = await open({ entry: 'rerun' });
  try { assert.deepEqual(h.state().saved.flags, []); } finally { h.close(); }
});

test('Preferences: limits and helpers: empty is null; Smart run names sets the flag and both suggestions', async () => {
  let h = await openPrefs({ settings: { ...SETTINGS, flags: { smartRunNaming: true } } });
  try {
    assert.equal(prefSection(h, 'limits').querySelector('.sg-pref-title').textContent, 'Spending limits');
    const perRun = h.field('work.pipelineCostLimitUsd'); const total = h.field('work.totalCostLimitUsd');
    assert.deepEqual([perRun.value, total.value], ['5', '']);
    assert.deepEqual([perRun.placeholder, total.placeholder], ['No limit', 'No limit']);
    assert.deepEqual([perRun, total].map((i) => h.doc.querySelector(`label[for="${i.id}"]`).textContent), ['Per run ($)', 'Total ($)']);
    assert.equal(prefSection(h, 'limits').querySelector('.sg-pref-hint'), null, 'no line under the limits: an empty field reads "No limit"');
    assert.deepEqual([...prefSection(h, 'limits').querySelectorAll('input')].map((i) => i.placeholder), ['No limit', 'No limit']);
    perRun.focus();
    await h.type(perRun, '');
    assert.equal(h.state().answers.work.pipelineCostLimitUsd, null, 'empty is null');
    assert.equal(h.doc.activeElement, perRun, 'typing keeps the field');
    await h.type(total, '12.5');
    assert.equal(h.state().answers.work.totalCostLimitUsd, 12.5);
    const resets = h.$('.sg-body .seg[aria-label="Total resets"]');
    assert.equal(resets.closest('.sg-pref-row').querySelector('.sg-pref-label').textContent, 'Total resets');
    assert.deepEqual([...resets.querySelectorAll('button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Weekly', 'false'], ['Monthly', 'true']]);
    await h.click(resets.querySelector('[data-value="weekly"]'));
    assert.equal(h.state().answers.work.costLimitResetPeriod, 'weekly');
    assert.equal(h.$('.sg-body .seg[aria-label="Total resets"] [data-value="weekly"]').getAttribute('aria-pressed'), 'true');
    // AI helpers: two switches; Smart run names writes both keys.
    const helpers = prefSection(h, 'helpers');
    assert.equal(helpers.querySelector('.sg-pref-title').textContent, 'AI helpers');
    assert.equal(helpers.querySelector('.sg-pref-hint').textContent, 'Short calls on the Quick jobs model.');
    assert.deepEqual([...helpers.querySelectorAll('.switch-row .switch-label')].map((n) => n.textContent), ['Smart run names', 'AI-written PR descriptions']);
    assert.deepEqual([h.$('.sg-body input.sg-pr-desc').checked, h.$('.sg-body input.sg-smart-naming').checked], [true, true]);
    await h.toggle('.sg-body input.sg-pr-desc');
    assert.equal(h.state().answers.work.autoGeneratePrDescription, false);
    await h.toggle('.sg-body input.sg-smart-naming');
    assert.equal(h.state().answers.flags.smartRunNaming, false);
    assert.equal(h.$('.sg-body input.sg-smart-naming').checked, false);
    assert.deepEqual(await applyPrefs(h), { pipelineCostLimitUsd: null, totalCostLimitUsd: 12.5, costLimitResetPeriod: 'weekly',
      autoGeneratePrDescription: false });
    assert.deepEqual(bodyOf(h.applies().at(-1)).flags, { smartRunNaming: false });
  } finally { h.close(); }
  // No limit is one line until a limit is asked for; the fields then stay, empty or not.
  h = await openPrefs({ settings: { ...SETTINGS, pipelineCostLimitUsd: null } });
  try {
    assert.equal(prefSection(h, 'limits').querySelector('.sg-pref-value').textContent, 'No limit');
    assert.equal(h.field('work.pipelineCostLimitUsd'), undefined);
    await h.click('.sg-set-limit');
    assert.equal(h.field('work.pipelineCostLimitUsd').value, '');
    await h.nav('review'); await h.nav('prefs');
    assert.ok(h.field('work.pipelineCostLimitUsd'));
    assert.deepEqual(h.footButtons(), ['Cancel', 'Back', 'Continue'], 'opening them changes nothing');
  } finally { h.close(); }
  // One of the two naming keys off reads as off; turning it on writes both on.
  h = await openPrefs({ settings: { ...SETTINGS, flags: { smartRunNaming: true }, smartNaming: { suggestTitle: true, suggestBranch: false } } });
  try {
    assert.equal(h.$('.sg-body input.sg-smart-naming').checked, false);
    await h.toggle('.sg-body input.sg-smart-naming');
    assert.deepEqual(h.state().answers.work.smartNaming, { suggestTitle: true, suggestBranch: true });
    assert.equal(h.$('.sg-body .sg-team-line'), null, 'no team: no Team line');
    assert.deepEqual(h.$$('.sg-body .sg-pref .badge.team'), []);
  } finally { h.close(); }
  // Team values (board 42): the Team line, and a Team chip on each section the team filled.
  h = await open({ entry: 'first', team: TEAM_FILE, settings: { ...SETTINGS, uiLevel: null, pipelineCostLimitUsd: null } });
  try {
    await h.nav('prefs');
    assert.equal(h.$('.sg-body p.sg-team-line').textContent, 'Team Your team recommends some of these values.');
    assert.equal(h.$('.sg-body p.sg-team-line .badge.team').textContent, 'Team');
    const teamed = h.$$('.sg-body .sg-pref').filter((s) => s.querySelector('.sg-pref-head .badge.team')).map((s) => s.dataset.section);
    assert.deepEqual(teamed, ['limits']);
    assert.ok(h.$('.sg-level-adds .badge.team'), 'the level says so in its line');
    assert.equal(levelTile(h, 'advanced').getAttribute('aria-pressed'), 'true');
    assert.equal(h.field('work.pipelineCostLimitUsd').value, '8');
  } finally { h.close(); }
  // A team's place that is not available here stays enabled and picked (the answer is offered like the saved choice).
  const teamWith = (work) => ({ file: { ...TEAM_FILE.file, values: { work }, keys: Object.keys(work).map((k) => `work.${k}`) }, homes: [] });
  h = await open({ entry: 'first', team: teamWith({ execEnv: 'docker' }) });
  try {
    await h.nav('prefs');
    assert.equal(h.state().answers.work.execEnv, 'docker');
    assert.deepEqual([placeTile(h, 'docker').disabled, placeTile(h, 'docker').getAttribute('aria-pressed')], [false, 'true']);
    assert.deepEqual(h.$$('.sg-body .sg-pref').filter((s) => s.querySelector('.sg-pref-head .badge.team')).map((s) => s.dataset.section), ['place']);
  } finally { h.close(); }
  // A team that set only the run harness marks Harness, never Preferences.
  h = await open({ entry: 'first', team: teamWith({ runEngine: 'codex' }) });
  try {
    await h.nav('prefs');
    assert.ok(h.state().answers.found.team.includes('work.runEngine'));
    assert.equal(h.$('.sg-body .sg-team-line'), null);
  } finally { h.close(); }
  // No reset period saved: Monthly is pressed, and pressing it writes nothing.
  h = await openPrefs({ settings: { ...SETTINGS, costLimitResetPeriod: null } });
  try {
    assert.equal(h.$('.sg-body .seg[aria-label="Total resets"] [data-value="monthly"]').getAttribute('aria-pressed'), 'true');
    await h.click(h.$('.sg-body .seg[aria-label="Total resets"] [data-value="monthly"]'));
    assert.equal(h.state().answers.work.costLimitResetPeriod, null);
  } finally { h.close(); }
});

test('Preferences CSS: level and place tiles reuse the tile, the posture rows', () => {
  const css = readStyleCss();
  assert.match(css, /\.setup-card \.sg-pref\{[^}]*border:1px solid var\(--line\);[^}]*border-radius:var\(--r-md\);/);
  assert.match(css, /\.setup-card \.sg-level\{[^}]*flex:1 1 200px;/);
  assert.match(css, /\.setup-card \.sg-places\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\);/);
  assert.match(css, /\.setup-card \.sg-place:disabled\{/);
  // The place tip: one box above the three tiles (the group is its containing block; under them it would run past the
  // short card and the dialog body's bottom), on hover and on keyboard focus.
  assert.match(css, /\.setup-card \.sg-places\{[^}]*position:relative;/);
  assert.match(css, /\.setup-card \.sg-place\[data-tip\]::after\{content:attr\(data-tip\);[^}]*bottom:calc\(100% \+ 6px\);left:0;right:0;[^}]*white-space:pre-line;/);
  assert.ok(css.includes('.setup-card .sg-place[data-tip]:is(:hover,:focus-visible)::after{display:block;'));
  assert.match(css, /\.setup-card \.sg-posture-row\{/);
});

// T10: the Review half of "first start skips Network when the direct route works".
test('first start skips Network when the direct route works … Review\'s Change still opens it', async () => {
  const h = await open({ entry: 'first', detect: DETECT });
  try {
    await h.click('.sg-primary');                                      // Start skips Network
    assert.equal(h.step(), 'harness');
    await h.nav('review');
    const row = h.$('.sg-review tr[data-step="network"]');
    assert.ok(row, 'a first start lists the Network row though the step was skipped');
    assert.equal(row.querySelector('.sg-review-value').textContent, 'Direct');
    await h.click(row.querySelector('button.sg-change'));
    assert.equal(h.step(), 'network');
    assert.equal(h.title(), 'Connect this machine to the internet');
  } finally { h.close(); }
});

// Review minors (trivial fixes): a timed-out E2B check gives no reason; Set up proxy keeps a passing Test when the mode
// was already Corporate proxy; Welcome's Check again keeps the focus on the card button pressed.
test('small fixes: the E2B note of a timed-out row, Set up proxy over a tested proxy, Check again keeps its focus', async () => {
  let h = await openPrefs({ detect: { checks: [...DETECT.checks, row('e2b', 'warn', { timedOut: true })] } });
  try {
    assert.equal(placeTile(h, 'e2b').dataset.tip.split('\n')[0], 'Set an E2B key, then open the setup again.', 'no reason the check never gave: how to get it instead');
  } finally { h.close(); }
  h = await open({ entry: 'rerun', proxy: PROXY_ON, detect: { checks: [row('claude', 'ok'), row('direct', 'no')] } });
  try {
    await h.nav('network');
    await h.click('.sg-test');
    assert.ok(h.state().tested);
    await h.nav('welcome');
    await h.click([...h.$$('.sg-body .sg-look-act')].find((b) => b.textContent === 'Set up proxy'));
    assert.equal(h.step(), 'network');
    assert.ok(h.state().tested, 'the mode did not change: the pass still counts');
  } finally { h.close(); }
  const detect = { platform: 'darwin', checks: [row('claude', 'ok'), row('direct', 'ok'), row('gh', 'warn', { facts: { installed: false } }), row('git', 'no')] };
  h = await open({ entry: 'rerun', detect });
  try {
    const acts = () => h.$$('.sg-body .sg-look-act');
    assert.deepEqual(acts().map((b) => b.dataset.value), ['gh', 'git']);
    acts()[1].focus();
    await h.click(acts()[1]);
    assert.equal(h.doc.activeElement.dataset.value, 'git', 'the focus stays on the card pressed');
  } finally { h.close(); }
});
