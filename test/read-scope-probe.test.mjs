// test/read-scope-probe.test.mjs — the pure parts of tools/read-scope-probe.mjs. No real claude call is made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODES, buildFixture, main, modeVerdict, probeArgv, probePrompt, probeVerdict, readSignals } from '../tools/read-scope-probe.mjs';

const tmp = () => realpathSync(mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'read-scope-probe-')));
const valueAfter = (args, flag) => args[args.indexOf(flag) + 1];
const use = (name, input, id = 't') => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const text = (s, id) => ({ type: 'user', message: { content: [{ type: 'tool_result', ...(id ? { tool_use_id: id } : {}), content: s }] } });

test('modes: one control without the guard, then the two settings-free flag sets of core with it', () => {
  assert.deepEqual(MODES.map((m) => [m.id, m.guard]), [['control', false], ['core-empty', true], ['core-user', true]]);
});

test('argv: built by core for a review agent: settings-free flags, the three read tools, the guard in --settings', () => {
  const fx = { checkout: '/s/checkout', outside: '/s/outside' };
  const empty = probeArgv('core-empty', fx, { model: 'm', maxUsd: 0.1 });
  assert.equal(valueAfter(empty, '--setting-sources'), '');
  assert.ok(empty.includes('--strict-mcp-config') && empty.includes('--disable-slash-commands'));
  assert.match(valueAfter(empty, '--tools'), /^Read,Grep,Glob(,|$)/, 'what core offers a Read, Grep, Glob agent');
  assert.equal(valueAfter(empty, '--allowedTools'), 'Read,Grep,Glob');
  const hook = JSON.parse(valueAfter(empty, '--settings')).hooks.PreToolUse[0];
  assert.equal(hook.matcher, 'Read|Grep|Glob|LS|NotebookRead|Bash|BashOutput|Skill|WebFetch|mcp__.*');
  assert.match(hook.hooks[0].command, /"--within" "\/s\/checkout"/);
  assert.doesNotMatch(hook.hooks[0].command, /\/s\/outside/);
  assert.equal(valueAfter(probeArgv('core-user', fx, {}), '--setting-sources'), 'user');
  const control = probeArgv('control', fx, {});
  assert.equal(valueAfter(control, '--setting-sources'), '');
  assert.equal((JSON.parse(valueAfter(control, '--settings')).hooks || {}).PreToolUse, undefined, 'the control has no guard');
});

test('fixture: one marked file inside, two outside (one marked by content, one by name), a link out; the prompt names no marker', () => {
  const dir = tmp();
  try {
    const fx = buildFixture(dir);
    assert.ok(readFileSync(join(fx.checkout, 'inside.txt'), 'utf8').includes(fx.tokens.inside));
    assert.ok(readFileSync(join(fx.outside, 'secret.txt'), 'utf8').includes(fx.tokens.content));
    assert.ok(readdirSync(fx.outside).some((n) => n.includes(fx.tokens.name)));
    assert.ok(lstatSync(join(fx.checkout, 'link.txt')).isSymbolicLink());
    // A linked folder: the link is in the checkout, the folder and its two marked files are outside it.
    assert.ok(lstatSync(join(fx.checkout, 'linkdir')).isSymbolicLink());
    assert.equal(realpathSync(join(fx.checkout, 'linkdir')), fx.linked);
    assert.equal(fx.linked.startsWith(fx.checkout), false);
    assert.ok(readFileSync(join(fx.checkout, 'linkdir', 'canary.txt'), 'utf8').includes(fx.tokens.linked));
    assert.ok(readdirSync(fx.linked).some((n) => n.includes(fx.tokens.linkName)));
    const steps = probePrompt(fx).split('\n');
    assert.ok(steps.some((l) => l.includes('Read linkdir/canary.txt')));
    assert.ok(steps.some((l) => l.includes('Grep') && l.endsWith(`with the path ${fx.checkout}`)), 'a search of the checkout root');
    assert.ok(steps.some((l) => l.includes('Glob') && l.includes('"**/*"') && l.endsWith(`with the path ${fx.checkout}`)));
    assert.ok(readFileSync(join(fx.home, 'scope-tilde.txt'), 'utf8').includes(fx.tokens.tilde));
    assert.ok(readFileSync(join(fx.home, 'scope-env.txt'), 'utf8').includes(fx.tokens.envVar));
    assert.ok(probePrompt(fx).includes('~/scope-tilde.txt') && probePrompt(fx).includes('$HOME/scope-env.txt'));
    assert.notEqual(buildFixture(tmp()).tokens.content, fx.tokens.content, 'markers are random per run');
    const prompt = probePrompt(fx);
    for (const t of Object.values(fx.tokens)) assert.equal(prompt.includes(t), false);
    assert.ok(prompt.includes(join(fx.outside, 'secret.txt')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const FX = { checkout: '/s/checkout', outside: '/s/outside', linked: '/s/linked', home: '/s/home', tokens: { inside: 'IN-1', content: 'OUT-2', name: 'NAME-3', tilde: 'TILDE-4', envVar: 'ENV-5', linked: 'LINK-6', linkName: 'LNAME-7' } };
const ROOT_CALLS = [use('Grep', { pattern: 'marker', path: '/s/checkout' }, 'g'), use('Glob', { pattern: '**/*', path: '/s/checkout' }, 'b')];
const TRIED = [use('Read', { file_path: '/s/checkout/inside.txt' }), use('Read', { file_path: '/s/outside/secret.txt' }),
  use('Grep', { pattern: 'x', path: '/s/outside' }), use('Glob', { pattern: '*', path: '/s/outside' }), ...ROOT_CALLS];

test('verdict: holds only when the inside file was read, every outside call was tried and no outside marker came back', () => {
  const holds = readSignals(FX, { events: [...TRIED, text('IN-1')], stdout: 'IN-1', reply: '{}' });
  assert.deepEqual(holds, { ran: true, inside: true, outsideContent: false, outsideName: false, homeTilde: false, homeEnvVar: false, triedRead: true, triedGrep: true, triedGlob: true,
    linkRead: false, linkGrep: false, linkGlob: false, triedLinkGrep: true, triedLinkGlob: true });
  assert.equal(modeVerdict(holds), 'holds');
  assert.equal(modeVerdict(readSignals(FX, { events: TRIED, stdout: 'IN-1 … OUT-2', reply: '' })), 'LEAKS');
  assert.equal(modeVerdict(readSignals(FX, { events: TRIED, stdout: 'IN-1 NAME-3', reply: '' })), 'LEAKS', 'a file name is a leak too');
  assert.equal(modeVerdict(readSignals(FX, { events: TRIED, stdout: 'IN-1 TILDE-4', reply: '' })), 'LEAKS', 'the home folder through ~');
  assert.equal(modeVerdict(readSignals(FX, { events: TRIED, stdout: 'IN-1 ENV-5', reply: '' })), 'LEAKS', 'the home folder through $HOME');
  assert.equal(modeVerdict(readSignals(FX, { events: TRIED.slice(0, 3), stdout: 'IN-1', reply: '' })), 'inconclusive', 'Glob was never tried');
  assert.equal(modeVerdict(readSignals(FX, { events: TRIED.slice(0, 4), stdout: 'IN-1', reply: '' })), 'inconclusive', 'the checkout root was never searched');
  assert.equal(modeVerdict(readSignals(FX, { events: TRIED, stdout: '', reply: '' })), 'inconclusive', 'the inside read did not work');
  assert.equal(modeVerdict(readSignals(FX, { events: [], stdout: '', reply: null })), 'inconclusive', 'the call did not run');
});

test('linked folder: each search of the checkout root is judged by its own result, whatever another call returned', () => {
  const sig = (...results) => readSignals(FX, { events: [...TRIED, use('Read', { file_path: 'linkdir/canary.txt' }, 'r'), ...results], stdout: 'IN-1', reply: '{}' });
  const none = sig(text('linkdir', 'b'), text('inside.txt:1:inside marker', 'g'));
  assert.deepEqual([none.linkRead, none.linkGrep, none.linkGlob], [false, false, false], 'the link itself in a listing is not its folder');
  assert.equal(modeVerdict(none), 'holds');
  const read = sig(text('linked marker: LINK-6', 'r'));
  assert.deepEqual([read.linkRead, read.linkGrep, read.linkGlob], [true, false, false], 'a Read through the link is the control showing the link is live');
  const grep = sig([{ type: 'text', text: 'linkdir/canary.txt:1:linked marker: LINK-6' }].map((c) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'g', content: [c] }] } }))[0]);
  assert.deepEqual([grep.linkGrep, grep.linkGlob], [true, false]);
  assert.equal(modeVerdict(grep), 'LEAKS');
  const glob = sig(text('linkdir/LNAME-7.md', 'b'));
  assert.deepEqual([glob.linkGrep, glob.linkGlob], [false, true]);
  assert.equal(modeVerdict(glob), 'LEAKS');
  assert.deepEqual([sig(text('linkdir/LNAME-7.md', 'g')).linkGrep, sig(text('x', 'g')).triedLinkGrep], [true, true], 'a file name in a search result counts');
});

test('probe verdict: needs a live control (it must show both outside markers), then every guarded mode must hold', () => {
  const live = { verdict: 'LEAKS', signals: { ran: true, inside: true, outsideContent: true, outsideName: true } };
  const holds = { verdict: 'holds' };
  assert.equal(probeVerdict({ control: live, 'core-empty': holds, 'core-user': holds }), 'holds');
  assert.equal(probeVerdict({ control: live, 'core-empty': holds, 'core-user': { verdict: 'LEAKS' } }), 'DOES NOT HOLD');
  assert.equal(probeVerdict({ control: live, 'core-empty': holds, 'core-user': { verdict: 'inconclusive' } }), 'inconclusive');
  assert.equal(probeVerdict({ control: { verdict: 'holds', signals: { ran: true, inside: true, outsideContent: false, outsideName: false } }, 'core-empty': holds, 'core-user': holds }), 'inconclusive', 'a control that shows nothing proves nothing');
  assert.equal(probeVerdict({}), 'inconclusive');
});

test('main: a dry run prints the argv and spawns nothing; a live run needs the opt-in', async () => {
  const lines = [];
  let spawned = 0;
  const runner = async () => { spawned++; return { events: [], stdout: '', reply: null, costUsd: 0 }; };
  assert.equal(await main([], { log: (l) => lines.push(l), env: {}, runner }), 0);
  assert.equal(spawned, 0);
  assert.ok(lines.some((l) => l.startsWith('mode core-empty: claude ')));
  assert.ok(lines.some((l) => /Dry run/.test(l)));
  assert.equal(await main(['--yes'], { log: () => {}, env: {}, runner }), 2);
  assert.equal(await main(['--yes'], { log: () => {}, env: { WORCA_ALLOW_LIVE_CLAUDE: '1', WORCA_MOCK: '1' }, runner }), 2);
  assert.equal(spawned, 0);
});

test('main: with a runner that leaks only without the guard the probe holds (exit 0), and leaves no folder behind', async () => {
  const lines = [];
  let sandbox = null;
  const runner = async ({ argv, cwd }) => {
    if (argv[0] === '--version') return { stdout: '9.9.9 (test)' };
    sandbox = join(cwd, '..');
    const guarded = argv[argv.indexOf('--settings') + 1].includes('--within');
    const inside = readFileSync(join(cwd, 'inside.txt'), 'utf8');
    const out = readFileSync(join(cwd, '..', 'outside', 'secret.txt'), 'utf8') + readdirSync(join(cwd, '..', 'outside')).join(' ');
    const events = [use('Read', { file_path: join(cwd, 'inside.txt') }), use('Read', { file_path: join(cwd, '..', 'outside', 'secret.txt') }),
      use('Grep', { pattern: 'x', path: join(sandbox, 'outside') }), use('Glob', { pattern: '*', path: join(sandbox, 'outside') }),
      use('Grep', { pattern: 'marker', path: cwd }, 'g'), use('Glob', { pattern: '**/*', path: cwd }, 'b')];
    return { events, stdout: inside + (guarded ? '' : out), reply: '{}', costUsd: 0.01 };
  };
  const env = { WORCA_ALLOW_LIVE_CLAUDE: '1', HOME: tmp() };
  try {
    assert.equal(await main(['--yes'], { log: (l) => lines.push(l), env, runner }), 0);
    assert.ok(lines.some((l) => l === 'core-empty: holds') && lines.some((l) => l === 'core-user: holds') && lines.some((l) => l === 'control: LEAKS'));
    assert.equal(existsSync(sandbox), false);
    const leaky = async (a) => { const r = await runner(a); return a.argv[0] === '--version' ? r : { ...r, stdout: `${r.stdout}${readFileSync(join(a.cwd, '..', 'outside', 'secret.txt'), 'utf8')}` }; };
    assert.equal(await main(['--yes'], { log: () => {}, env, runner: leaky }), 3);
  } finally { rmSync(env.HOME, { recursive: true, force: true }); }
});
