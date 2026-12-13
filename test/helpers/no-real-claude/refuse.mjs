// test/helpers/no-real-claude/refuse.mjs
// What runs in place of a claude spawn the in-process guard caught (preload.mjs), so no real binary ever starts: the
// shim's answers to the three commands it answers (a probe of a real install gets the guard's answers instead), and its
// refusal, exit 97, for anything else. The attempt is already in the suite's log; this only keeps the caller's view the
// same as the shim's (test/no-real-claude-guard.test.mjs holds the two to the same answers).
const args = process.argv.slice(2);
if (args[0] === '--version') {
  process.stdout.write('99.0.0 (Claude Code) [worca test guard]\n');
} else if (args[0] === '--help') {
  process.stdout.write([
    'Usage: claude [options] [command] [prompt]   [worca test guard]',
    '  --mcp-config <configs...>  Load MCP servers from JSON files or strings',
    '  --plugin-dir <path>        Load a plugin from a directory for this session only',
    '  --agents <json|file>       Custom agents: inline JSON or the path of a JSON file',
    '  --forward-subagent-text    Forward sub-agent text to the output stream',
    '',
  ].join('\n'));
} else if (args[0] === 'auth' && args[1] === 'status') {
  process.stdout.write('{"loggedIn": true, "authMethod": "worca-test-guard"}\n');
} else {
  process.stderr.write(`worca test guard: a test tried to spawn the REAL claude binary (args: ${args.join(' ')}).\n`
    + '  Pass claude:{mock:true} or claude:{bin} to the orchestrator, or WORCA_MOCK=1 / WORCA_CLAUDE_BIN to the process.\n');
  process.exitCode = 97;
}
