// test/ui-setup-guide-network.test.mjs
// ui/public/setup-assistant/step-network.mjs — the setup guide's Network step in jsdom (boards 03, 04, 19, 25–30): the
// route diagram, Direct | Corporate proxy, the proxy form with its Test gate, More, Reset, Auto-detect, the managed and
// sidecar cases, and the network-only apply on Continue with its inline rows and Retry. Ported from the old dialog's
// rows (test/ui-setup-assistant.test.mjs, line numbers in each name's comment) with the "sa-" → "sg-" and
// "Next" → "Continue" word changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEST_PASS_MS, nextGate, buildApplyBody } from '../ui/public/setup-assistant/answers.mjs';
import { checkRows } from './helpers/rows.mjs';
import { open, reply, deferred, settle, netServer, check, PROXY_ON, DETECT, DETECT_PROXY, STEPS3, NET_STEPS } from './helpers/setup-guide-rig.mjs';

const testBodies = (h) => h.log.filter((r) => r.url === '/api/proxy/test').map((r) => r.body);

// :375, the network part (the device sign-in, roles and Apply half lands with Task 10).
test('corporate Copilot path: network part: proxy Test → Continue applies the network inline, then the next step opens', async () => {
  const net = netServer();
  const h = await open({ detect: DETECT_PROXY, routes: net.routes });
  try {
    assert.ok(h.doc.querySelector('#setup-modal .card.setup-card.dlg'), 'the card is laid out by layoutDialog');
    assert.equal(h.$('.sg-nav-step[aria-current="step"]').dataset.step, 'welcome');
    await h.click('.sg-primary');                                      // Start
    assert.equal(h.step(), 'network');
    assert.equal(h.title(), 'Connect this machine to the internet');
    assert.equal(h.$('.sg-env .sg-env-name').textContent, 'Found in your environment');
    assert.equal(h.$('.sg-env .sg-env-value').textContent, 'proxy.acme.example:8080');
    assert.equal(h.field('network.networkProxy'), undefined, 'the found proxy is a collapsed row');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    await h.click('.sg-test');
    assert.equal(h.next().disabled, false, 'a pass for the shown values');
    await h.click('.sg-change');
    await h.type('network.networkProxy.port', '8081');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    await h.type('network.login.domain', 'ACME');
    await h.type('network.login.user', 'jdoe');
    await h.type('network.login.password', 'S3cret!');
    h.$('.sg-test').focus();
    await h.click('.sg-test');
    assert.equal(h.doc.activeElement, h.$('.sg-test'), 'the repaint keeps focus on Test, not the first control at the top');
    assert.deepEqual(testBodies(h).at(-1).login, { domain: 'ACME', user: 'jdoe', password: 'S3cret!' }, 'the Test carries the typed login');
    await h.click('.sg-primary');                                      // Continue on Network: a network-only apply
    assert.equal(h.applies().length, 1);
    assert.deepEqual(Object.keys(h.applies()[0].body), ['network'], 'only the network group');
    assert.equal(h.applies()[0].body.network.networkProxy.upstream, 'http://proxy.acme.example:8081');
    assert.equal(h.applies()[0].body.network.login.password, 'S3cret!');
    assert.equal(h.step(), 'network', 'it waits on Network');
    assert.equal(h.status().textContent, 'Working…');
    assert.deepEqual(h.footButtons(), [], 'no button while it runs');
    const rows = h.$$('ul.sg-apply.sg-net-apply li.sg-row');
    assert.equal(rows.length, 2, 'its progress shows inline');
    assert.deepEqual(rows.map((r) => r.dataset.state), ['running', 'pending']);
    assert.equal(h.field('network.login.password').value, '', 'the password is scrubbed after the 202');
    assert.equal(h.field('network.networkProxy').disabled, true, 'the planned values are read-only while it runs');
    await net.done(h);
    assert.equal(h.step(), 'harness');
    assert.equal(h.$('.sg-net-saved').textContent, 'The corporate proxy is saved and on.');
    assert.equal(h.log.filter((r) => r.url === '/api/proxy/status').length, 2, 'the saved values were reloaded');
  } finally { h.close(); }
});

// :437
test('Network gate: each of host, port, Login and No proxy hosts re-locks Continue after a pass; the pass expires on screen', async () => {
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON });
  try {
    assert.equal(h.title(), 'Connect this machine to the internet');
    const edits = [
      ['host', () => h.type('network.networkProxy', 'p2.acme.example')],
      ['port', () => h.type('network.networkProxy.port', '3128')],
      ['login', () => h.pick('network.networkProxy.auth', 'basic')],
      ['go direct to', () => h.type('network.networkProxy.noProxy', '.corp.acme.example')],
    ];
    for (const [name, edit] of edits) {
      await h.click('.sg-test');
      assert.equal(h.next().disabled, false, `${name}: passed`);
      await edit();
      assert.equal(h.next().disabled, true, `${name}: re-locked`);
      assert.equal(h.status().textContent, 'Test the connection to continue', name);
    }
    await h.click('.sg-test');
    assert.equal(h.next().disabled, false);
    assert.deepEqual(h.queue.map((t) => t.ms), [TEST_PASS_MS], 'one timer: the foot repaints when the pass ends');
    h.clock.t += TEST_PASS_MS;
    await h.flush();                                                   // the pass timer repaints the foot, no input
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
  } finally { h.close(); }
});

// :463
test('Network gate: changing a field back to the tested value without a new Test keeps Continue locked', async () => {
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON });
  try {
    await h.click('.sg-test');
    assert.equal(h.next().disabled, false);
    await h.type('network.networkProxy', 'p2.acme.example');
    await h.type('network.networkProxy', 'proxy.acme.example');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    await h.click('.sg-test');
    await h.pick('network.networkProxy.auth', 'basic');
    await h.pick('network.networkProxy.auth', 'auto');
    assert.equal(h.next().disabled, true, 'Login back to the tested value');
    await h.click('.sg-test');
    await h.click('.seg button[data-value="direct"]');
    await h.click('.seg button[data-value="proxy"]');
    assert.equal(h.next().disabled, true, 'Corporate proxy picked again');
    await h.click('.sg-test');
    await h.click('.seg button[data-value="proxy"]');
    assert.equal(h.next().disabled, false, 'pressing the mode already picked changes nothing');
  } finally { h.close(); }
});

// :518, with board 27's More labels and the Basic / Digest login hints.
test('Network › More: timeouts show their defaults and only a changed one is sent; the port note only with a running proxy', async () => {
  const value = (h, k) => h.field(`network.networkProxy.timeouts.${k}`).value;
  const text = (h) => h.$('.sg-body').textContent;
  let h = await open({ entry: 'rerun', proxy: { ...PROXY_ON, running: false } });
  try {
    await h.goTo('network');
    const more = h.$('button.btn.btn-sm.sg-more');
    assert.equal(more.textContent, 'More settings');
    assert.equal(more.getAttribute('aria-label'), 'Show timeouts and local proxy port', 'the topic rides in its name');
    assert.equal(more.getAttribute('aria-expanded'), 'false');
    assert.equal(h.field('network.networkProxy.timeouts.connectMs'), undefined, 'closed: no timeouts');
    await h.click('.sg-more');
    assert.equal(h.$('.sg-more').textContent, 'Fewer settings');
    assert.equal(h.$('.sg-more').title, 'Hide timeouts and local proxy port');
    assert.equal(h.$('.sg-more').getAttribute('aria-expanded'), 'true');
    assert.deepEqual(['connectMs', 'authMs', 'idleMs'].map((k) => value(h, k)), ['60', '60', '300']);
    assert.deepEqual(['connectMs', 'authMs', 'idleMs'].map((k) => h.doc.querySelector(`label[for="${h.field(`network.networkProxy.timeouts.${k}`).id}"]`).textContent),
      ['Connect timeout (s)', 'Login timeout (s)', 'Idle timeout (s)']);
    assert.equal(text(h).includes('Leave the port empty and Worca picks a free one each time it starts.'), true, 'what empty means, always');
    assert.equal(h.field('network.networkProxy.fixedPort').placeholder, 'Automatic');
    assert.equal(text(h).includes('Programs already using the old port'), false, 'nothing running: no switch note');
    await h.type('network.networkProxy.timeouts.idleMs', '300');      // the default again: not sent
    await h.type('network.networkProxy.timeouts.connectMs', '90');
    await h.click('.sg-test');
    assert.deepEqual(testBodies(h).at(-1).networkProxy.timeouts, { connectMs: 90000 });
    // Board 27: the login hints. Basic and Digest cannot use a saved login; NTLMv2 shows the account instead.
    assert.equal(h.$('.sg-login-hint'), null);
    await h.pick('network.networkProxy.auth', 'basic');
    assert.equal(h.$('p.hint.sg-login-hint').textContent, 'Basic sends the password in cleartext and cannot use a saved login: put DOMAIN%5Cuser:password@ in HTTPS_PROXY, or choose NTLMv2.');
    assert.equal(h.field('network.login.password'), undefined, 'no account under Basic');
    await h.pick('network.networkProxy.auth', 'digest');
    assert.equal(h.$('p.hint.sg-login-hint').textContent, 'Digest cannot use a saved login: put DOMAIN%5Cuser:password@ in HTTPS_PROXY, or choose NTLMv2.');
    assert.deepEqual([...h.field('network.networkProxy.auth').options].map((o) => o.textContent),
      ['NTLMv2 (recommended)', 'Basic (password in cleartext)', 'Digest (password from HTTPS_PROXY)', 'No login']);
    await h.click('.sg-more');
    assert.equal(h.$('.sg-more').textContent, 'More settings');
    assert.equal(h.field('network.networkProxy.timeouts.connectMs'), undefined, 'Hide folds it');
  } finally { h.close(); }
  h = await open({ entry: 'rerun', proxy: { ...PROXY_ON, running: true } });
  try {
    await h.goTo('network');
    await h.click('.sg-more');
    assert.equal(text(h).includes('Takes effect at once. Programs already using the old port keep it until Worca restarts.'), true, 'a running proxy: the switch note');
  } finally { h.close(); }
});

// :542
test('Network: Reset to defaults puts login mode, no proxy hosts, local port and timeouts back; host and account stay', async () => {
  const saved = { ...PROXY_ON, settings: { ...PROXY_ON.settings, auth: 'basic', noProxy: ['intranet.example.com'], fixedPort: 18080, timeouts: { connectMs: 90000 } } };
  const h = await open({ entry: 'rerun', proxy: saved });
  try {
    await h.goTo('network');
    await h.click('.sg-more');
    assert.ok(h.$('button.btn.btn-sm.sg-reset'));
    assert.equal(h.$('.sg-reset').textContent, 'Reset to defaults');
    await h.click('.sg-reset');
    const v = (f) => h.field(f).value;
    assert.equal(v('network.networkProxy.auth'), 'auto');
    assert.equal(v('network.networkProxy.noProxy'), '');
    assert.equal(v('network.networkProxy.fixedPort'), '');
    assert.equal(v('network.networkProxy.timeouts.connectMs'), '60');
    assert.equal(v('network.networkProxy'), 'proxy.acme.example', 'the proxy address has no default');
    assert.equal(v('network.login.user'), 'jdoe', 'nor does the account');
    assert.equal(h.next().disabled, true, 'like any edit, the reset needs a new Test');
  } finally { h.close(); }
});

// :560
test('Network: Auto-detect fills host, port and a manual bypass list, says where they came from, and needs a new Test', async () => {
  const found = { found: true, source: 'manual', host: 'proxy.example.com', port: 3128, noProxy: ['*.corp.example.com'], also: [], line: 'From your macOS proxy settings.' };
  const h = await open({ entry: 'rerun', proxy: PROXY_ON, routes: { '/api/proxy/detect': reply(found) } });
  try {
    await h.goTo('network');
    assert.equal(h.$('.sg-detect-line'), null, 'no line before it is asked');
    await h.click('.sg-detect');
    const v = (f) => h.field(f).value;
    assert.deepEqual([v('network.networkProxy'), v('network.networkProxy.port'), v('network.networkProxy.noProxy')], ['proxy.example.com', '3128', '*.corp.example.com']);
    assert.equal(h.$('.sg-detect-line').textContent, 'From your macOS proxy settings.');
    assert.equal(h.next().disabled, true, 'detected values still need a Test');
  } finally { h.close(); }
  const held = deferred();
  const busy = await open({ entry: 'rerun', proxy: PROXY_ON, routes: { '/api/proxy/detect': () => held.promise } });
  try {
    await busy.goTo('network');
    await busy.click('.sg-detect');
    assert.equal(busy.$('.sg-detect').disabled, true, 'one look at a time');
    assert.equal(busy.$('.sg-detect-line').textContent, 'Looking at this machine\'s proxy settings…');
    held.resolve(reply(found)); await settle();
    assert.equal(busy.$('.sg-detect').disabled, false);
  } finally { busy.close(); }
  const none = await open({ entry: 'rerun', proxy: PROXY_ON, routes: { '/api/proxy/detect': reply({ found: false, source: 'none', line: 'No proxy is set in your macOS settings.' }) } });
  try {
    await none.goTo('network');
    await none.click('.sg-detect');
    assert.equal(none.field('network.networkProxy').value, 'proxy.acme.example', 'nothing found: the address stays');
    assert.equal(none.$('.sg-detect-line').textContent, 'No proxy is set in your macOS settings.');
  } finally { none.close(); }
});

// :580 — the Apply half ran through the Preferences painter; the body is read through buildApplyBody here.
test('re-run gate: the saved proxy still needs a Test; Skip keeps it and the body has no network', async () => {
  const h = await open({ entry: 'rerun', proxy: PROXY_ON, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.click('.sg-primary');
    assert.equal(h.step(), 'network');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    assert.equal(h.$('.sg-second').textContent, 'Skip step', 'Continue is blocked: the way past keeps the saved proxy');
    await h.click('.sg-second');
    assert.equal(h.step(), 'harness');
    const { saved, answers } = h.state();
    assert.equal(answers.network.mode, 'proxy');
    assert.equal(buildApplyBody(saved, answers).network, undefined);
    await h.nav('review');
    assert.equal(h.next().textContent, 'Finish', 'nothing to apply');
    assert.equal(h.applies().length, 0);
  } finally { h.close(); }
});

// :596
test('a failing Test on the collapsed Found row opens the fields', async () => {
  const h = await open({ detect: DETECT_PROXY, routes: { '/api/proxy/test': reply({ ok: false, results: [{ host: 'api.anthropic.com', ok: false, error: 'refused' }] }) } });
  try {
    await h.click('.sg-primary');
    assert.equal(h.field('network.networkProxy'), undefined, 'collapsed');
    await h.click('.sg-test');
    assert.ok(h.field('network.networkProxy'), 'the host input shows');
    assert.equal(h.$('.sg-env'), null);
    assert.equal(h.next().disabled, true);
  } finally { h.close(); }
  // A passing Test keeps the row collapsed; while Continue's apply runs the fields show, read-only.
  const net = netServer();
  const g = await open({ detect: DETECT_PROXY, routes: net.routes });
  try {
    await g.click('.sg-primary');
    await g.click('.sg-test');
    assert.ok(g.$('.sg-env'), 'a pass keeps it collapsed');
    await g.click('.sg-primary');
    assert.equal(g.$('.sg-env'), null);
    assert.equal(g.field('network.networkProxy').value, 'proxy.acme.example');
    assert.equal(g.field('network.networkProxy').disabled, true);
  } finally { g.close(); }
});

// :607
test('UNTESTED: Continue on Network stays on Network with the error, and Continue stays locked once an input clears it', async () => {
  const err = { field: 'network.networkProxy', code: 'UNTESTED', error: 'Test these proxy settings first…' };
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: { '/api/setup/apply': reply(err, 400) } });
  try {
    await h.type('network.networkProxy.port', '3128');
    await h.click('.sg-test');
    await h.click('.sg-primary');
    assert.equal(h.applies().length, 1);
    assert.equal(h.step(), 'network');
    assert.equal(h.status().textContent, err.error);
    assert.ok(h.status().classList.contains('err'));
    assert.equal(h.field('network.networkProxy').getAttribute('aria-invalid'), 'true');
    assert.equal(h.$('.setup-card').dataset.fbState, undefined);
    await h.type('network.networkProxy.noProxy', '');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
  } finally { h.close(); }
});

// :626
test('Network applies on Continue: unchanged values post nothing; Direct after a saved proxy applies; a typed account needs its own Test', async () => {
  await checkRows([
    { name: 're-run, saved proxy unchanged: Test, Continue moves on with no apply', run: async () => {
      const h = await open({ entry: 'rerun', step: 'network', proxy: PROXY_ON });
      try {
        await h.click('.sg-test');
        await h.click('.sg-primary');
        assert.equal(h.step(), 'harness');
        assert.equal(h.applies().length, 0);
        assert.equal(h.$('.sg-net-saved'), null, 'nothing new was saved');
      } finally { h.close(); }
    } },
    { name: 're-run, Direct unchanged: Continue moves on with no apply', run: async () => {
      const h = await open({ entry: 'rerun', step: 'network' });
      try {
        await h.click('.sg-primary');
        assert.equal(h.step(), 'harness');
        assert.equal(h.applies().length, 0);
      } finally { h.close(); }
    } },
    { name: 'Direct after a saved proxy: Continue posts { enabled: false }; Review finishes with the saved line', run: async () => {
      const net = netServer({ proxy: PROXY_ON });
      const h = await open({ entry: 'rerun', step: 'network', proxy: PROXY_ON, routes: net.routes });
      try {
        await h.click('.seg button[data-value="direct"]');
        await h.click('.sg-primary');
        assert.deepEqual(h.applies()[0].body, { network: { networkProxy: { enabled: false } } });
        assert.equal(h.$$('.sg-net-apply li.sg-row').length, 2, 'Direct shows the inline rows too');
        await net.done(h);
        assert.equal(h.step(), 'harness');
        assert.equal(h.$('.sg-net-saved').textContent, 'Direct connection saved.');
        await h.goTo('review');
        assert.equal(h.next().textContent, 'Finish');
        assert.equal(h.status().textContent, 'Direct connection saved. Nothing else to change.');
        await h.click('.sg-primary');
        await h.click('.sg-finish');
        assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: undefined, readyShown: true });
      } finally { h.close(); }
    } },
    { name: 'editing the domain, user or password after a pass needs a new Test', run: async () => {
      const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON });
      try {
        for (const [f, v] of [['network.login.domain', 'OTHER'], ['network.login.user', 'jane'], ['network.login.password', 'x']]) {
          await h.click('.sg-test');
          assert.equal(h.next().disabled, false, f);
          await h.type(f, v);
          assert.equal(h.next().disabled, true, `${f}: re-locked`);
        }
      } finally { h.close(); }
    } },
    { name: 'Skip all after Network applied: the guide says the proxy is saved and on', run: async () => {
      const net = netServer();
      const h = await open({ entry: 'first', step: 'network', routes: net.routes });
      try {
        await h.click('.seg button[data-value="proxy"]');
        await h.type('network.networkProxy', 'proxy.acme.example');
        await h.click('.sg-test');
        await h.click('.sg-primary');
        await net.done(h);
        assert.equal(h.$('.sg-net-saved').textContent, 'The corporate proxy is saved and on.');
        await h.click('.sg-back');                                   // back to Network
        assert.equal(h.step(), 'network');
        await h.click('.sg-test');
        await h.click('.sg-primary');                                // unchanged now: no second apply
        assert.equal(h.applies().length, 1);
        assert.equal(h.$('.sg-net-saved').textContent, 'The corporate proxy is saved and on.');
      } finally { h.close(); }
    } },
  ]);
});

// :816
test('secrets: scrubbed after the 202; a failed network apply stays on Network and its Retry asks for the password again', async () => {
  const run = async (retryAt) => {
    const net = netServer({ proxy: PROXY_ON });
    const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: net.routes });
    try {
      await h.type('network.networkProxy.port', '3128');
      await h.type('network.login.password', 'pw-1');
      await h.click('.sg-test');
      await h.click('.sg-primary');
      const first = h.applies()[0].body;
      assert.equal(first.network.login.password, 'pw-1');
      assert.equal(h.field('network.login.password').value, '', 'the password was scrubbed');
      await net.done(h, { ok: false, failAt: retryAt, line: 'The proxy refused it.' });
      assert.equal(h.step(), 'network', 'a failure stays on Network');
      assert.equal(h.status().textContent, 'The proxy refused it.');
      assert.ok(h.status().classList.contains('err'));
      assert.match(h.$('ul.sg-apply.sg-net-apply').textContent, /The proxy refused it\./);
      assert.equal(h.$(`.sg-net-apply li[data-step="${retryAt}"] .badge.red`).textContent, 'Failed');
      assert.equal(h.field('network.networkProxy').disabled, true, 'the planned proxy values are read-only');
      assert.deepEqual(h.$$('.seg button').map((b) => b.disabled), [true, true], 'and so is the mode');
      assert.equal(h.$('.sg-test'), null, 'no Test while a Retry is due');
      assert.equal(h.$('.sg-results'), null, 'nor the old Test results');
      assert.deepEqual(h.footButtons(), ['Skip step', 'Back', 'Retry'], 'no way out');
      assert.equal(h.next().textContent, 'Retry');
      assert.equal(h.next().disabled, true);
      await h.type('network.login.password', 'pw-2');
      assert.equal(h.next().disabled, false);
      await h.click('.sg-primary');
      const again = h.applies()[1].body;
      assert.equal(again.fromStep, retryAt);
      assert.equal(again.network.login.password, 'pw-2');
      assert.equal(again.network.networkProxy.upstream, 'http://proxy.acme.example:3128');
      const bodies = h.log.map((r) => JSON.stringify(r.body ?? null));
      const tests = h.log.filter((r) => r.url === '/api/proxy/test').map((r) => h.log.indexOf(r));
      assert.deepEqual(bodies.map((b, i) => (b.includes('pw-1') ? i : -1)).filter((i) => i >= 0), [...tests, h.log.indexOf(h.applies()[0])].sort((a, b) => a - b));
      assert.deepEqual(bodies.map((b, i) => (b.includes('pw-2') ? i : -1)).filter((i) => i >= 0), [h.log.indexOf(h.applies()[1])]);
      await net.done(h, { n: 2 });
      assert.equal(h.step(), 'harness');
    } finally { h.close(); }
  };
  await checkRows([
    { name: 'retry at proxy-swap', run: () => run('proxy-swap') },
    { name: 'retry at proxy-login', run: () => run('proxy-login') },
    { name: 'the final Apply: keys scrubbed after the 202; Retry at copilot-signin posts at once without them', run: async () => {
      const h = await open({ entry: 'rerun', step: 'models', routes: { '/api/setup/apply': (_o, n) => reply({ id: `stp_${n}`, steps: STEPS3 }, 202) } });
      try {
        await h.connect('openai');
        await h.type('access.openai.baseUrl', 'https://llm.acme.example/v1');
        await h.type('access.openai.apiKey', 'sk-secret');
        await h.goTo('review');
        await h.click('.sg-primary');
        assert.equal(h.applies()[0].body.access.openai.apiKey, 'sk-secret');
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: 'copilot-signin' });
        await h.settle();
        await h.click('.sg-retry');
        assert.equal(h.applies().length, 2, 'Retry posts at once');
        const again = h.applies()[1].body;
        assert.equal(again.fromStep, 'copilot-signin');
        assert.equal(again.network, undefined);
        assert.equal(again.access?.openai?.apiKey, undefined);
      } finally { h.close(); }
    } },
    // Review M5: the kept body drops the login after the 202, so a Retry the login does not cover never resends the password.
    { name: 'a network Retry from a step the login does not cover posts the kept body without the login', run: async () => {
      const net = netServer({ proxy: PROXY_ON });
      const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: net.routes });
      try {
        await h.type('network.networkProxy.port', '3128');
        await h.type('network.login.password', 'pw-1');
        await h.click('.sg-test');
        await h.click('.sg-primary');
        assert.equal(h.applies()[0].body.network.login.password, 'pw-1');
        await net.done(h, { ok: false, failAt: 'proxy-check' });
        assert.equal(h.next().textContent, 'Retry');
        assert.equal(h.next().disabled, false, 'no password to type again');
        await h.click('.sg-primary');
        const again = h.applies()[1].body;
        assert.equal(again.fromStep, 'proxy-check');
        assert.equal(again.network.login, undefined);
        assert.equal(JSON.stringify(again).includes('pw-1'), false);
      } finally { h.close(); }
    } },
    { name: 'Skip after a failed network apply re-reads what is saved and moves on', run: async () => {
      const net = netServer({ proxy: PROXY_ON });
      const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: net.routes });
      try {
        await h.type('network.networkProxy.port', '3128');
        await h.click('.sg-test');
        await h.click('.sg-primary');
        await net.done(h, { ok: false, failAt: 'proxy-swap' });
        const reads = h.log.filter((r) => r.url === '/api/proxy/status').length;
        await h.click('.sg-second');
        assert.equal(h.log.filter((r) => r.url === '/api/proxy/status').length, reads + 1);
        assert.equal(h.step(), 'harness');
        assert.equal(h.applies().length, 1);
      } finally { h.close(); }
    } },
    { name: 'Back in login-retry mode returns to the failed Apply screen', run: async () => {
      const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
      try {
        await h.type('network.login.password', 'pw-1');
        await h.click('.sg-test');
        await h.goTo('review');
        await h.click('.sg-primary');
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: 'proxy-login' });
        await h.settle();
        await h.click('.sg-retry');
        assert.equal(h.step(), 'network', 'a login retry types the password again on Network');
        assert.equal(h.field('network.login.password').disabled, false);
        assert.equal(h.field('network.login.password').placeholder, '', 'the saved login is the one that failed: no "in use" line');
        assert.equal(h.field('network.networkProxy').disabled, true);
        assert.equal(h.next().textContent, 'Retry');
        assert.equal(h.next().disabled, true);
        assert.equal(h.status().textContent, 'Type the proxy password again to retry');
        assert.ok(h.$$('.sg-nav-step').every((b) => b.disabled), 'no step can be picked while the password is typed again');
        await h.nav('review');
        assert.equal(h.step(), 'network');
        await h.goTo('models');
        assert.equal(h.step(), 'network', 'nor through the handle');
        await h.click('.sg-back');
        assert.equal(h.step(), 'apply');
        assert.ok(h.$('.sg-close')); assert.ok(h.$('.sg-retry'));
      } finally { h.close(); }
    } },
  ]);
});

// Review M5: the network apply on Continue locks the nav and the handle's goTo, while its POST is out and while its job runs.
test('the nav and the handle wait while a network apply runs', async () => {
  const held = deferred();
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: { '/api/setup/apply': () => held.promise } });
  try {
    await h.type('network.networkProxy.port', '3128');
    await h.click('.sg-test');
    await h.click('.sg-primary');
    assert.ok(h.$$('.sg-nav-step').every((b) => b.disabled), 'locked while the POST is out');
    held.resolve(reply({ id: 'stp_net1', steps: NET_STEPS }, 202)); await settle();
    assert.equal(h.step(), 'network');
    assert.equal(h.state().netJob, true);
    assert.ok(h.$$('.sg-nav-step').every((b) => b.disabled), 'and while its job runs');
    await h.nav('review');
    assert.equal(h.step(), 'network');
    await h.goTo('models');
    assert.equal(h.step(), 'network', 'the handle waits too');
  } finally { h.close(); }
});

const NOTE = 'The corporate proxy login on this instance is managed by the operator. Worca shows its status only.';
const PROXY_MANAGED = { ...PROXY_ON, sidecar: true, managed: true, managedNote: NOTE, upstream: 'proxy.acme.example:8080',
  login: { domain: 'ACME', user: 'svc-worca', label: 'ACME\\svc-worca' }, line: 'ready: via proxy.acme.example:8080 (NTLMv2) as ACME\\svc-worca.' };

// :2766, with board 29's "Working" line.
test('Network with a login the operator manages: who is logged in and the state, no form, no Test needed', async () => {
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_MANAGED });
  try {
    const text = h.$('.sg-managed').textContent;
    assert.match(text, /managed by the operator/);
    assert.match(text, /Logged in as ACME\\svc-worca to proxy\.acme\.example:8080\./);
    assert.match(text, /ready: via proxy\.acme\.example:8080/);
    assert.match(text, /Working\. Worca changes nothing on the network here, so there is nothing to test\./);
    for (const f of ['network.networkProxy', 'network.login.domain', 'network.login.password']) assert.equal(h.field(f), undefined, f);
    assert.equal(h.$('.sg-test'), null);
    assert.equal(h.$('.seg'), null, 'no choice to make');
    assert.equal(h.next().disabled, false, 'nothing to test: the operator owns the login');
    assert.equal(nextGate('network', { network: { mode: 'proxy' } }, { saved: { proxy: PROXY_MANAGED } }).ok, true);
  } finally { h.close(); }
});

// :2780
test('Network with a managed login the proxy rejected: the line says the operator replaces the login file, not "log in again"', async () => {
  const { stateLine } = await import('../src/core/proxy-credentials.mjs');
  const line = stateLine({ state: 'needs-login', managed: true, login: { label: 'ACME\\svc-worca', rejected: { at: '2026-11-20T10:00:00.000Z' } } });
  const h = await open({ entry: 'fix', step: 'network', proxy: { ...PROXY_MANAGED, state: 'needs-login', line } });
  try {
    const text = h.$('.sg-managed').textContent;
    assert.match(text, /operator manages this login: they must replace the login file/);
    assert.doesNotMatch(text, /Log in again|worca proxy login/);
    assert.doesNotMatch(text, /Logged in as/, 'a rejected login is not shown as logged in');
    assert.doesNotMatch(text, /Working\./, 'nor as working');
  } finally { h.close(); }
});

// :2857, with board 30's More label.
test('Network in a container: the password note names the sidecar, and More has no local proxy port', async () => {
  const h = await open({ entry: 'fix', step: 'network', proxy: { ...PROXY_ON, sidecar: true, managed: false } });
  try {
    assert.match(h.$('.sg-sidecar-note').textContent, /egress sidecar holds the login/);
    assert.equal(h.$('.sg-more').title, 'Show timeouts');
    await h.click('.sg-more');
    assert.equal(h.$('.sg-more').title, 'Hide timeouts');
    assert.equal(h.field('network.networkProxy.fixedPort'), undefined);
    assert.ok(h.field('network.networkProxy.timeouts.connectMs'));
  } finally { h.close(); }
});

test('Network: the Direct state line, the route diagram, and the proxy form\'s fields', async () => {
  const route = (h) => h.$$('.sg-route .sg-route-node').map((n) => n.textContent);
  let h = await open({ entry: 'rerun', step: 'network', detect: DETECT });
  try {
    const seg = h.$('.seg[role="group"]');
    assert.equal(seg.getAttribute('aria-label'), 'Connection');
    assert.deepEqual([...seg.querySelectorAll('button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Direct', 'true'], ['Corporate proxy', 'false']]);
    assert.equal(h.$('.sg-direct').dataset.state, 'ok');
    assert.equal(h.$('.sg-direct-text').textContent, 'Direct connection works · api.anthropic.com answered');
    assert.equal(h.$('.sg-route').getAttribute('aria-hidden'), 'true');
    assert.deepEqual(route(h), ['This machine', 'Providers']);
    await h.click('.seg button[data-value="proxy"]');
    assert.deepEqual(route(h), ['This machine', 'Your proxy', 'Providers']);
    assert.equal(h.$('.sg-direct'), null, 'the line is about Direct only');
    const labelOf = (f) => h.doc.querySelector(`label[for="${h.field(f).id}"]`).textContent;
    assert.deepEqual(['network.networkProxy', 'network.networkProxy.port', 'network.networkProxy.auth', 'network.login.domain', 'network.login.user', 'network.login.password', 'network.networkProxy.noProxy'].map(labelOf),
      ['Proxy', 'Port', 'Login', 'Domain', 'User name', 'Password', 'No proxy hosts']);
    assert.equal(h.field('network.networkProxy').placeholder, 'proxy.example.com');
    assert.equal(h.field('network.networkProxy.port').placeholder, '8080');
    assert.equal(h.field('network.networkProxy.noProxy').placeholder, 'intranet.example.com, .corp.example.com');
    assert.equal(h.field('network.login.password').placeholder, '', 'no saved login: no placeholder');
    assert.equal(h.$('.sg-detect').textContent, 'Auto-detect');
    assert.equal(h.$('button.btn.btn-sm.sg-test').textContent, 'Test');
  } finally { h.close(); }
  h = await open({ entry: 'rerun', step: 'network', detect: { checks: [check('claude', 'ok'), check('direct', 'no')] } });
  try {
    assert.equal(h.$('.sg-direct').dataset.state, 'no');
    assert.equal(h.$('.sg-direct .badge.amber').textContent, 'Check');
    assert.equal(h.$('.sg-direct-text').textContent, 'No direct connection · api.anthropic.com can’t be reached. A company network usually needs a proxy.');
  } finally { h.close(); }
  h = await open({ entry: 'rerun', step: 'network', detect: null });
  try { assert.equal(h.$('.sg-direct'), null, 'no check: no line'); } finally { h.close(); }
  h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON });
  try { assert.equal(h.field('network.login.password').placeholder, 'Saved login in use · type to replace'); } finally { h.close(); }
});

test('Network: a result that needs a login names the account', async () => {
  const results = (rows) => ({ '/api/proxy/test': reply({ ok: false, results: rows }) });
  let h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON,
    routes: results([{ host: 'api.anthropic.com', ok: false, status: 407, needsLogin: true, error: '407 Proxy Authentication Required' }]) });
  try {
    await h.click('.sg-test');
    assert.deepEqual(h.$$('ul.sg-results li').map((li) => li.textContent), ['api.anthropic.com: FAIL, 407 Proxy Authentication Required']);
    assert.equal(h.$('p.hint.err.sg-test-login').textContent, 'Check the account and password.');
    assert.equal(h.$('.sg-results').nextElementSibling, h.$('.sg-test-login'), 'under the list');
    assert.equal(h.status().textContent, 'Test the connection to continue', 'the body lists the failure: the foot keeps its plain reason');
    assert.equal(h.status().classList.contains('err'), false);
  } finally { h.close(); }
  h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: results([{ host: 'api.anthropic.com', ok: false, error: 'refused' }]) });
  try {
    await h.click('.sg-test');
    assert.deepEqual(h.$$('ul.sg-results li').map((li) => li.textContent), ['api.anthropic.com: FAIL, refused']);
    assert.equal(h.$('.sg-test-login'), null, 'a plain failure does not name the account');
  } finally { h.close(); }
  h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON });
  try {
    await h.click('.sg-test');
    assert.deepEqual(h.$$('ul.sg-results li').map((li) => li.textContent), ['api.anthropic.com: OK (12 ms)']);
    assert.equal(h.$('.sg-test-login'), null);
  } finally { h.close(); }
});

test('Network: Test is busy while it runs and the fields stay as typed', async () => {
  const held = deferred();
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: { '/api/proxy/test': () => held.promise } });
  try {
    await h.click('.sg-test');
    assert.equal(h.$('.sg-test').disabled, true);
    assert.match(h.$('.sg-body').textContent, /Testing…/);
    assert.equal(h.next().disabled, true);
    held.resolve(reply({ ok: true, results: [{ host: 'api.anthropic.com', ok: true, ms: 9 }] })); await settle();
    assert.equal(h.$('.sg-test').disabled, false);
    assert.doesNotMatch(h.$('.sg-body').textContent, /Testing…/);
    assert.equal(h.next().disabled, false);
  } finally { h.close(); }
});
