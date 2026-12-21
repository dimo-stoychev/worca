// test/helpers/fake-gemini-family.mjs — POSIX stand-ins for the `gemini` (`agy`) and `qwen` binaries.
// Each records its argv, env, cwd, stdin, workspace MCP config, `--settings` file, and `QWEN_CODE_SYSTEM_SETTINGS_PATH`
// at spawn time, then prints a canned stream-json run. `--version` prints a version without touching the records.
// `resumeError` (with `resumeExit`) answers a `--resume` the way the real CLI answers an unknown session: stderr only.
import { writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** The stream-json lines of one successful Antigravity (`agy`) run whose reply is `text`. */
export function geminiReplyLines(text, sessionId = '00000000-0000-4000-8000-0000000000e1') {
  return [
    { event: 'init', conversation_id: sessionId, init: { model: 'gemini-4-neon-high', cwd: '/x', tools: [], permission_mode: 'always-proceed' } },
    { event: 'step_update', step_update: { conversation_id: sessionId, step_index: 0, state: 'DONE', step_type: 'user_input' } },
    { event: 'step_update', step_update: { conversation_id: sessionId, step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: text } },
    { event: 'step_update', step_update: { conversation_id: sessionId, step_index: 1, state: 'DONE', step_type: 'agent_response', usage: { input_tokens: 10, output_tokens: 2, thinking_tokens: 0, cache_read_tokens: 4, total_tokens: 12 } } },
    { event: 'result', result: { conversation_id: sessionId, status: 'SUCCESS', response: text, duration_seconds: 0.1, num_turns: 1, usage: { input_tokens: 10, output_tokens: 2, thinking_tokens: 0, cache_read_tokens: 4, total_tokens: 12 } } },
  ];
}

/** The stream-json lines of one successful Qwen Code run whose reply is `text`. */
export function qwenReplyLines(text, sessionId = '00000000-0000-4000-8000-0000000000a1') {
  return [
    { type: 'system', subtype: 'init', uuid: sessionId, session_id: sessionId, cwd: '/x', tools: [], mcp_servers: [], model: 'qwen3-coder', permission_mode: 'yolo' },
    { type: 'assistant', uuid: 'u1', session_id: sessionId, parent_tool_use_id: null, message: { id: 'm1', type: 'message', role: 'assistant', model: 'qwen3-coder', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 2 } } },
    { type: 'result', subtype: 'success', uuid: 'r1', session_id: sessionId, is_error: false, num_turns: 1, result: text, usage: { input_tokens: 10, output_tokens: 2 }, permission_denials: [] },
  ];
}

/**
 * @param {string} dir
 * @param {'agy'|'qwen'} name
 * @param {{lines?:object[], exit?:number, stderr?:string, resumeError?:string|null, resumeExit?:number, modelsOut?:string|null, signedOut?:boolean, loginStatus?:{exit:number, stderr?:string}|null}} [o]
 */
function fakeBin(dir, name, { lines, exit = 0, stderr = '', resumeError = null, resumeExit = 1, resumeStdout = null, modelsOut = null, signedOut = false, loginStatus = null, version = '1.5.30' } = {}) {
  const bin = join(dir, name);
  const rec = join(dir, `${name}-record.json`);
  const out = join(dir, `${name}-out.jsonl`);
  const err = join(dir, `${name}-err.txt`);
  writeFileSync(out, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  writeFileSync(err, stderr);
  const modelsFile = modelsOut != null ? join(dir, `${name}-models.txt`) : null;
  if (modelsFile) writeFileSync(modelsFile, modelsOut);
  const record = 'const fs=require("fs"),p=require("path");const r=(f)=>{try{return f?fs.readFileSync(f,"utf8"):null}catch{return null}};' +
    'const a=process.argv.slice(1);const si=a.indexOf("--settings");const pi=a.indexOf("--admin-policy");' +
    `fs.writeFileSync(${JSON.stringify(rec)},JSON.stringify({args:a,env:process.env,cwd:process.cwd(),stdin:fs.readFileSync(0,"utf8"),` +
    'mcpConfig:r(p.join(process.cwd(),".agents","mcp_config.json")),userMcpConfig:r(p.join(process.env.HOME||"",".gemini","config","mcp_config.json")),settings:si>=0?r(a[si+1]):null,policy:pi>=0?r(a[pi+1]):null,system:r(process.env.QWEN_CODE_SYSTEM_SETTINGS_PATH)}))';
  // loginStatus {exit, stderr}: `login --status` answers anything else (agy exits 2 on a flag it does not know).
  const loginBranch = loginStatus
    ? `if [ "$1" = "login" ] && [ "$2" = "--status" ]; then echo ${JSON.stringify(loginStatus.stderr || '')} >&2; exit ${loginStatus.exit}; fi\n`
    : signedOut
    ? 'if [ "$1" = "login" ] && [ "$2" = "--status" ]; then echo "Not logged in." >&2; exit 1; fi\n'
    : 'if [ "$1" = "login" ] && [ "$2" = "--status" ]; then echo "Signed in as test@example.com (Google OAuth)."; exit 0; fi\n';
  const modelsBranch = modelsFile
    ? `if [ "$1" = "models" ]; then cat ${JSON.stringify(modelsFile)}; exit 0; fi\n`
    : 'if [ "$1" = "models" ]; then exit 1; fi\n';
  const resume = resumeStdout
    ? `for a in "$@"; do if [ "$a" = "--resume" ]; then cat > /dev/null; printf '%s\\n' ${JSON.stringify(resumeStdout)}; exit ${resumeExit}; fi; done\n`
    : resumeError
      ? `for a in "$@"; do if [ "$a" = "--resume" ]; then cat > /dev/null; echo ${JSON.stringify(resumeError)} >&2; exit ${resumeExit}; fi; done\n` : '';
  writeFileSync(bin, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo ${JSON.stringify(version)}; exit 0; fi\n${loginBranch}${modelsBranch}${resume}` +
    `node -e '${record}' -- "$@"\ncat ${JSON.stringify(err)} >&2\ncat ${JSON.stringify(out)}\nexit ${exit}\n`);
  chmodSync(bin, 0o755);
  const read = () => (existsSync(rec) ? JSON.parse(readFileSync(rec, 'utf8')) : null);
  return { bin, record: read, args: () => read()?.args ?? null, env: () => read()?.env ?? null };
}

// Named `agy`: a bin named `gemini` is the retired Gemini CLI, which the engine refuses (cli-specs.mjs isRetiredGeminiBin).
export const fakeGemini = (dir, reply, o = {}) => fakeBin(dir, 'agy', { lines: o.lines || geminiReplyLines(reply ?? ''), ...o });
export const fakeQwen = (dir, reply, o = {}) => fakeBin(dir, 'qwen', { lines: o.lines || qwenReplyLines(reply ?? ''), ...o });
