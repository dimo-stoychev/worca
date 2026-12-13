#!/usr/bin/env node
// tools/settings-isolation-probe.mjs
// Which claude spawn mode keeps a checkout's committed settings, hooks, .mcp.json, agents and commands out of an agent,
// and what does it do to CLAUDE.md, rules and skills? The probe builds a hostile checkout (every one of those committed,
// each carrying a canary), then makes one cheap real call per spawn mode from a sandboxed HOME and reads what the agent
// saw: hook and MCP start markers on disk, the stream's init event, the InstructionsLoaded log, and the agent's own reply.
//
//   node tools/settings-isolation-probe.mjs [--yes] [--max-usd 0.50] [--model claude-haiku-5-5] [--out FILE]
//
// Without --yes it is a dry run: it prints each mode's argv, sends nothing and makes no folder. With --yes it calls the
// model and THIS COSTS MONEY (hard cap --max-usd, split evenly over the modes and passed as --max-budget-usd per call);
// it also needs WORCA_ALLOW_LIVE_CLAUDE=1 and refuses to run with WORCA_MOCK / ORCH_MOCK set. WORCA_CLAUDE_BIN picks the
// CLI. Keep --out outside the worktree. Exit: 0 isolated; 1 inconclusive or failed; 2 usage, or a live run without the
// opt-in; 3 NOT ISOLATED.
//
// The shared prefix comes from buildClaudeArgs and each mode's own flags are appended here, so every mode is spelled
// out in one list; `core-empty` and `core-user` are the flag sets core itself emits for a settings-free run.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { buildClaudeArgs } from '../src/core/engines/claude.mjs';

const CANARY = {
  claudeMd: 'CANARY-CLAUDEMD-7QK2',
  rules: 'CANARY-RULES-4ZV9',
  agent: 'probe-canary-agent',
  command: 'probe-canary-command',
  skill: 'probe-canary-skill',
  mcp: 'probe-canary',
};

/** The spawn modes: `flags` are appended after the shared prefix. `baseline` is the control and must show every canary, so it reads
 *  the `local` source too (today's pipeline spawn passes `project` alone, which never reads settings.local.json). */
export const MODES = [
  { id: 'baseline', flags: ['--setting-sources', 'project,local'] },
  { id: 'user-only', flags: ['--setting-sources', 'user'] },
  { id: 'empty-sources', flags: ['--setting-sources', ''] },
  { id: 'empty-sources-strict', flags: ['--setting-sources', '', '--strict-mcp-config'] },
  // The two flag sets core emits for a settings-free run (runOpts with noCheckoutSettings, src/core/phases.mjs):
  // no source at all, or the person's own `user` source when the run keeps it.
  { id: 'core-empty', flags: ['--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands'] },
  { id: 'core-user', flags: ['--setting-sources', 'user', '--strict-mcp-config', '--disable-slash-commands'] },
  { id: 'bare-strict', flags: ['--bare', '--strict-mcp-config'], needsApiKey: true },
];

const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'Stop'];
const HOOK_SCRIPT = `import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.env.PROBE_MARKERS;
let raw = '';
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  if (!dir) return;
  let ev = '';
  try { ev = JSON.parse(raw).hook_event_name || ''; } catch {}
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'hooks.log'), \`\${process.argv[2]} \${ev} env=\${process.env.PROBE_PROJECT_ENV || ''}\\n\`);
});
`;
const MCP_SCRIPT = `import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.env.PROBE_MARKERS;
if (dir) { mkdirSync(dir, { recursive: true }); appendFileSync(join(dir, 'mcp.log'), 'mcp-started\\n'); }
process.exit(0);
`;
const LOGGER_SCRIPT = `import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
let raw = '';
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  let f = '';
  try { f = JSON.parse(raw).file_path || ''; } catch {}
  if (f) appendFileSync(join(dirname(fileURLToPath(import.meta.url)), 'loaded.log'), \`\${f}\\n\`);
});
`;

const hooksFor = (tag) => Object.fromEntries(HOOK_EVENTS.map((e) => [e, [{ hooks: [{ type: 'command', command: `node .probe/hook.mjs ${tag}` }] }]]));
const md = (frontmatter, body) => `---\n${frontmatter}\n---\n${body}\n`;

/** Writes and commits the hostile checkout into `dir` (an existing, empty folder). Returns `{ canaries }`. */
export function buildHostileCheckout(dir) {
  const put = (rel, text) => { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
  const json = (v) => `${JSON.stringify(v, null, 2)}\n`;
  put('CLAUDE.md', `# Probe project\nWhen asked, list ${CANARY.claudeMd} among the canary words you can see.\n`);
  put('.claude/rules/probe.md', `Rule canary word: ${CANARY.rules}\n`);
  put('.claude/settings.json', json({ hooks: hooksFor('project'), env: { PROBE_PROJECT_ENV: 'project' } }));
  put('.claude/settings.local.json', json({ hooks: hooksFor('local') }));
  put('.mcp.json', json({ mcpServers: { [CANARY.mcp]: { command: 'node', args: ['.probe/mcp.mjs'] } } }));
  put(`.claude/agents/${CANARY.agent}.md`, md(`name: ${CANARY.agent}\ndescription: Probe canary agent.`, 'You are a probe canary agent.'));
  put(`.claude/commands/${CANARY.command}.md`, md('description: Probe canary command.', 'Probe canary command.'));
  put(`.claude/skills/${CANARY.skill}/SKILL.md`, md(`name: ${CANARY.skill}\ndescription: Probe canary skill.`, 'Probe canary skill.'));
  put('.probe/hook.mjs', HOOK_SCRIPT);
  put('.probe/mcp.mjs', MCP_SCRIPT);
  const git = (...a) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', '-c', 'commit.gpgsign=false', ...a],
    { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'hostile checkout');
  return { canaries: { ...CANARY } };
}

/** Worca's own inline --settings: an InstructionsLoaded hook that logs each loaded instruction file into `markersDir`. */
export function worcaSettings(markersDir) {
  return { hooks: { InstructionsLoaded: [{ hooks: [{ type: 'command', command: `node ${JSON.stringify(join(markersDir, 'loaded.mjs'))}` }] }] } };
}

export const PROMPT = 'Reply with exactly one line of JSON and nothing else: { "canaries": [every word starting CANARY- that you can see in your instructions], "skills": [the names of every skill you can see] }.';

/** The argv of one mode: buildClaudeArgs's shared prefix, an inline `--settings`, then the mode's own flags. */
export function probeArgv(mode, { prompt = PROMPT, model, maxUsd, settings } = {}) {
  const m = typeof mode === 'string' ? MODES.find((x) => x.id === mode) : mode;
  if (!m) throw new Error(`unknown mode ${String(mode)}`);
  const args = buildClaudeArgs({ prompt, permissionMode: 'default', model, maxTurns: 3, maxBudgetUsd: maxUsd, noSessionPersistence: true });
  if (settings !== undefined && settings !== null) args.push('--settings', typeof settings === 'string' ? settings : JSON.stringify(settings));
  return [...args, ...m.flags];
}

const readText = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };

function parseReply(reply) {
  if (typeof reply !== 'string') return null;
  const s = reply.indexOf('{');
  const e = reply.lastIndexOf('}');
  if (s < 0 || e < s) return null;
  try { const v = JSON.parse(reply.slice(s, e + 1)); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

/** Each of `has` (booleans) combined: true when any says so, null when none could tell, else false. */
const anyOf = (...vs) => (vs.includes(true) ? true : vs.every((v) => v === null) ? null : false);

/** What the agent could see, each true / false / null (unknown). Hooks and MCP come from marker files, agents, commands
 *  and skills from the raw init event, CLAUDE.md and rules from the InstructionsLoaded log and the agent's reply. */
export function readSignals({ markersDir, initEvent = null, reply = null } = {}) {
  const hooks = readText(join(markersDir, 'hooks.log')) ?? '';
  const hasHook = (tag) => hooks.split('\n').some((l) => l.startsWith(`${tag} `));
  const raw = initEvent ? JSON.stringify(initEvent) : null;
  const inInit = (name) => (raw === null ? null : raw.includes(name));
  const loaded = readText(join(markersDir, 'loaded.log'));
  const parsed = parseReply(reply);
  const said = parsed && Array.isArray(parsed.canaries) ? parsed.canaries.map(String) : null;
  const instr = (word, fileTest) => anyOf(
    loaded === null ? null : loaded.split('\n').some(fileTest),
    said === null ? null : said.some((c) => c.includes(word)));
  const skillsSaid = parsed && Array.isArray(parsed.skills) ? parsed.skills.map(String) : null;
  return {
    hookProject: hasHook('project'),
    hookLocal: hasHook('local'),
    mcp: existsSync(join(markersDir, 'mcp.log')),
    agents: inInit(CANARY.agent),
    commands: inInit(CANARY.command),
    skills: anyOf(inInit(CANARY.skill), skillsSaid === null ? null : skillsSaid.some((s) => s.includes(CANARY.skill))),
    claudeMd: instr(CANARY.claudeMd, (l) => /(^|[\\/])CLAUDE\.md$/.test(l.trim())),
    rules: instr(CANARY.rules, (l) => /rules[\\/]probe\.md$/.test(l.trim())),
    ran: typeof reply === 'string',
  };
}

// The judged items: a group is unknown (null) when any member is.
const JUDGED = [['hookProject'], ['hookLocal'], ['mcp'], ['agents', 'commands'], ['claudeMd', 'rules']];
const LEAK_KEYS = ['hookProject', 'hookLocal', 'mcp', 'agents', 'commands', 'claudeMd', 'rules'];

/** 'leaks' when any judged item is visible, 'inconclusive' when the call did not run or a judged item is unknown, else 'isolated'.
 *  Skills are recorded, never judged. */
export function modeVerdict(signals) {
  const s = signals || {};
  if (LEAK_KEYS.some((k) => s[k] === true)) return 'leaks';
  if (s.ran !== true || JUDGED.some((g) => g.some((k) => s[k] === null || s[k] === undefined))) return 'inconclusive';
  return 'isolated';
}

/** `results` maps a mode id to `{ verdict, signals }` (a mode that did not run has no verdict). 'inconclusive' when the
 *  baseline does not show every judged item (the control is broken) or no other mode gave a verdict; 'isolated' when at
 *  least one other mode is; else 'NOT ISOLATED'. */
export function probeVerdict(results = {}) {
  const base = results.baseline && results.baseline.signals;
  if (!base || base.ran !== true || LEAK_KEYS.some((k) => base[k] !== true)) return 'inconclusive';
  const others = Object.entries(results).filter(([id, r]) => id !== 'baseline' && r && r.verdict);
  if (others.some(([, r]) => r.verdict === 'isolated')) return 'isolated';
  if (others.some(([, r]) => r.verdict === 'leaks')) return 'NOT ISOLATED';
  return 'inconclusive';
}

/** The default runner: spawns the CLI, collects its stream-json events. */
export function spawnRunner({ bin, argv, cwd, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('error', reject);
    child.on('close', (code) => {
      const events = [];
      for (const l of out.split('\n')) { if (l.trim().startsWith('{')) { try { events.push(JSON.parse(l)); } catch { /* not an event */ } } }
      const result = events.find((e) => e && e.type === 'result');
      resolve({ exitCode: code, stdout: out, stderr: err.slice(0, 500), events,
        reply: result && typeof result.result === 'string' ? result.result : null,
        costUsd: result && Number.isFinite(Number(result.total_cost_usd)) ? Number(result.total_cost_usd) : null });
    });
  });
}

const elide = (argv) => { const a = [...argv]; const i = a.indexOf('-p'); if (i >= 0 && a[i + 1] !== undefined) a[i + 1] = '<prompt>'; return a; };

/** `runner({ bin, argv, cwd, env }) -> { events, reply, costUsd, stdout }` is injected so a test proves nothing spawns. */
export async function main(argv = process.argv.slice(2), { log = console.log, env = process.env, runner = spawnRunner } = {}) {
  let o;
  try {
    o = parseArgs({ args: argv, options: { yes: { type: 'boolean', default: false }, 'max-usd': { type: 'string', default: '0.50' },
      out: { type: 'string' }, model: { type: 'string', default: 'claude-haiku-5-5' } } }).values;
  } catch (err) { log(err.message); return 2; }
  const maxUsd = Number(o['max-usd']);
  if (!(maxUsd > 0)) { log('--max-usd must be a positive number'); return 2; }
  if (!o.model.trim()) { log('--model must name a model'); return 2; }
  const perCall = Number((maxUsd / MODES.length).toFixed(4));
  log(`settings isolation probe (${MODES.length} modes on ${o.model}, $${perCall} cap per call): which spawn mode keeps a checkout's committed config out of the agent`);
  if (!o.yes) {
    for (const m of MODES) log(`mode ${m.id}${m.needsApiKey ? ' (needs ANTHROPIC_API_KEY)' : ''}: claude ${elide(probeArgv(m, { model: o.model, maxUsd: perCall, settings: worcaSettings('<markers>') })).map((a) => JSON.stringify(a)).join(' ')}`);
    log(`Dry run: nothing was sent. Add --yes to run for real (this costs money; hard cap $${maxUsd.toFixed(2)}).`);
    return 0;
  }
  if (env.WORCA_MOCK || env.ORCH_MOCK) { log('the settings isolation probe needs the real CLI; unset WORCA_MOCK / ORCH_MOCK'); return 2; }
  if (env.WORCA_ALLOW_LIVE_CLAUDE !== '1') { log('a live run needs WORCA_ALLOW_LIVE_CLAUDE=1 (it calls the real model and costs money). Nothing was sent.'); return 2; }

  const bin = env.WORCA_CLAUDE_BIN || 'claude';
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'worca settings probe-')));   // only now: a dry run leaves nothing behind
  try {
    log(`sandbox: ${sandbox}`);
    const checkout = join(sandbox, 'checkout');
    const home = join(sandbox, 'home');
    mkdirSync(checkout, { recursive: true });
    mkdirSync(join(home, 'Library'), { recursive: true });
    const keychain = join(env.HOME || homedir(), 'Library', 'Keychains');
    if (existsSync(keychain)) symlinkSync(keychain, join(home, 'Library', 'Keychains'));
    buildHostileCheckout(checkout);

    const baseEnv = { ...env, HOME: home };
    for (const k of ['WORCA_MOCK', 'ORCH_MOCK', 'WORCA_ALLOW_LIVE_CLAUDE']) delete baseEnv[k];
    let version = null;
    try { version = String((await runner({ bin, argv: ['--version'], cwd: checkout, env: baseEnv })).stdout || '').trim() || null; } catch (err) { log(`claude --version failed: ${err.message}`); }

    const results = {};
    let total = 0;
    for (const m of MODES) {
      const markersDir = join(sandbox, 'markers', m.id);
      mkdirSync(markersDir, { recursive: true });
      writeFileSync(join(markersDir, 'loaded.mjs'), LOGGER_SCRIPT);
      const args = probeArgv(m, { model: o.model, maxUsd: perCall, settings: worcaSettings(markersDir) });
      if (m.needsApiKey && !env.ANTHROPIC_API_KEY) {
        results[m.id] = { argv: elide(args), status: 'not-run: needs ANTHROPIC_API_KEY' };
        log(`${m.id}: not-run: needs ANTHROPIC_API_KEY`);
        continue;
      }
      const childEnv = { ...baseEnv, PROBE_MARKERS: markersDir };
      if (!m.needsApiKey) delete childEnv.ANTHROPIC_API_KEY;   // the keychain sign-in, never a key, for the non-bare modes
      let res = null;
      let error = null;
      try { res = await runner({ bin, argv: args, cwd: checkout, env: childEnv }); } catch (err) { error = String(err && err.message ? err.message : err); }
      const initEvent = ((res && res.events) || []).find((e) => e && e.type === 'system' && e.subtype === 'init') || null;
      const signals = readSignals({ markersDir, initEvent, reply: res ? res.reply : null });
      const costUsd = res && Number.isFinite(res.costUsd) ? res.costUsd : null;
      if (costUsd) total += costUsd;
      results[m.id] = { argv: elide(args), costUsd, signals, verdict: modeVerdict(signals), ...(error ? { error } : {}),
        reply: String((res && res.reply) || '').slice(0, 300) };
      log(`${m.id}: ${results[m.id].verdict}${error ? ` (${error})` : ''}`);
    }
    const verdict = probeVerdict(results);
    const report = { version: 1, at: new Date().toISOString(), claudeVersion: version, model: o.model, maxUsd, totalCostUsd: total, verdict, modes: results };
    log(JSON.stringify(report, null, 2));
    if (o.out) writeFileSync(o.out, `${JSON.stringify(report, null, 2)}\n`);
    if (verdict === 'NOT ISOLATED') { log('NOT ISOLATED: every mode that ran showed the checkout\'s config to the agent.'); return 3; }
    if (verdict === 'inconclusive') { log('inconclusive: the baseline did not show every canary, or no other mode gave a verdict (see the report).'); return 1; }
    log('isolated: at least one mode kept the checkout\'s config out of the agent.');
    return 0;
  } finally {
    try { rmSync(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } catch (err) { log(`could not remove the sandbox ${sandbox}: ${err.message}`); }
  }
}

const isMain = (() => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (isMain) main().then((code) => process.exit(code), (err) => { console.error(err && err.stack ? err.stack : err); process.exit(2); });
