---
name: review-baseline-and-suite-noise
description: Read before reviewing a run's diff or proving new tests catch their fixes: the checkpoint may be the wrong base; many guard removals stay green.
updated: 2026-12-21T13:24:33.503Z
author: Bulibas
---

**The checkpoint may be the wrong base.** It may not be an ancestor of HEAD (`git merge-base --is-ancestor <ref> HEAD` first), and `git diff <checkpoint>` then mixes in unrelated files. Review `git diff HEAD` instead (implementers leave work uncommitted or intent-to-added); if they committed, diff the parent branch head from `git log --oneline -n 12`. The base may also be a feature branch far behind `origin/dev` (2026-10-17): before relying on an absence, run `git merge-base HEAD origin/dev` and `git show origin/dev:<file> | grep <symbol>`, and report any divergence as an integration risk.
A checkpoint titled "worca: auto-merge diff base" (2026-12-21, rebase run) is a synthetic merge of `origin/dev` and the OLD branch: `git diff <it>` shows only how the result differs from git's naive auto-merge (26 files), not the change (38 files). Review `git diff <its first parent> HEAD` (`git log -1 --format=%P <ckpt>`) instead.

**A fix cycle (2+) has no committed before.** At the START of each review, save `git diff <checkpoint> > <scratchpad>/c<N>.diff`. The next cycle rebuilds what you saw: `git archive <checkpoint> | tar -x -C <dir>`, `git apply <prev>/cN.diff`, then `cmp` or `diff -u` each changed file.

**Prove each new test catches its fix**, in cycle 1 too, for every new guard branch (a `continue`, a throw, `if (!check) return`): plan tests check happy paths. Copy the worktree without node_modules, .git, .worca-cc-test or graphify-out; symlink the worktree's own node_modules ([[run-worktree-needs-npm-ci]]); revert ONE guard at a time with a `str.replace`; run `npm test -- <file>` under temp homes; restore and `cmp`. Survivors: 2 of 17 fixes (2026-10-17); 8 of 18 guards on team memory 1b (the origin check on 5 of 6 routes); 8 of 13 guards a plan did not name (Clef 2026-10-19: `refuseWithBroker`, a `findLocalCredentials` key, a typed ID put into a URL). The refusal test to copy is `test/bridge-broker.test.mjs` "provider keys, tests and the Copilot sign-in move to the key page".
- **Revert the CALL-SITE too.** Dropping `root: workRoot` where `runCursorProcess` passes it stayed green (R14). A runClaude settings option has THREE call sites: demand a `planClaudeInvocation({prompt:'x'.repeat(30000), …}, {dir})` row that reads the staged settings.json (`ARGV_INLINE_LIMIT` is 20000).
- **Dry-run payload lists** (lost MCP servers, changed facts) are often pinned only as `[]`. Mutate each to `.filter(() => false)` AND `.filter(() => true)`; the fixture needs one item on each side (#943: both lists survived four cycles).
- **Deadline tests** assert a `settled` flag one `setImmediate` after the fake-clock tick, never `await` the promise: a revert would hang to the file timeout.
- **A chat-tool bridge is off in several layers** (`tabsOn`, the factory returning null, the route's 403, turn.mjs `!this.relay`). Removing one is an equivalent mutant: mutate the root predicate (`askTabsEnabled = () => true`) and delete the turn's `dispose()`. With `WORCA_AGENT_USER` set, the server answers 403 to every loopback request: send `'x-worca-ui-token': mod._testing.uiToken()`. A guard on `agentMayBeCaller(req)` is an equivalent in-process mutant; the cards route's `req._chatOrigin` 403 IS reachable via `mod._testing.invokeAskCard({ threadId, cardId, body, actor })`. A busy-guard row must HOLD the slow step so the second request lands inside the window. The app.js boot `toolMirror.schedule()` is an equivalent mutant.
- **Injected deps and URL sets** cannot catch app.js dropping them: mutate the app.js line and demand an "in the real app" row per wiring line.
- **Rarely pinned:** `env: scrubbedEnv()` and `inflight.delete` on settle (swap for `process.env` or delete, then run the module's test); `readRegularText` (swap for `readFile`); a format row's content source (mutate to `''`).

Judging a red, cancelled or hung full suite: [[test-suite-known-failures]].
