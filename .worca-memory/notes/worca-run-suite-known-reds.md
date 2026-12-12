---
name: worca-run-suite-known-reds
description: Before attributing a red npm test inside a worca run (known reds), adding lines to ui/server.mjs (hard cap), or running a mutation sweep over files
updated: 2026-12-12T21:07:31.734Z
author: Denislav Prinov
---

**Known reds.** Inside a worca run TMPDIR is the run's scratch folder under `~/.worca-cc/runs/<id>/`, so `tools/test.mjs`
(`suiteTmpOutsideWorca`) moves the suite's temp files to `/tmp/worca-cc-test-tmp-<pid>-*`; on macOS `/tmp` is a symlink to
`/private/tmp`. Before any change (checkpoints 8263a56f9, 124232963, 3f129600b; Nov 26-27) these rows are red, scoped
(`node tools/test.mjs <file>`) and in the full suite alike:
- path vs realpath (`'/private/tmp/...' !== '/tmp/...'`, or `existsSync` of the unresolved spelling is false):
  `api-workflow-test-project-try.test.mjs:268` run-root mode legacy; `api-workflow-test-round2.test.mjs:55` rowToState and
  `:122` the other places that turn a row into a folder; `workflow-test-project-copy.test.mjs:187` an enclosing repository
  is never written; `workflow-test-project-key.test.mjs:71` a git run in the copy. Still red on `dev` (b811a8f65).
- Gone with the old Shaper (M5, 2026-12-05): `shape-classic-walk-golden.test.mjs:186`/`:197` (409 `HEAD_MISSING_WORK`).
- Full suite only, green alone: `egress-policy.test.mjs:204` "child env: proxy variables only while enforcing" and `:254`
  "notice: an invalid mode and a replaced proxy"; `skills-gate-wiring.test.mjs:98` "detached + ZERO required skills ..."
  (`Cannot read properties of undefined (reading 'total')`: its `state` listener reads `run.json` while the run is still
  writing it; 4 copies at once fail 2-3 of 4, on dev too).
- Now and then: `tools-test-runner` :293 "suiteTmpOutsideWorca" (alone in a run worktree; once in a checkpoint full run).
- Clock red: `worca-levels-facts.test.mjs:244` "runsOnDays and activeDays come from the real runs..." (`5 !== 4`): its rows
  are `ago(d, i * MIN)` up to 11 minutes AFTER now and the facts bucket days in UTC, so it is red from 23:49 to 00:00 UTC
  (01:49-02:00 EET) whatever the diff (red at 23:57, green at 00:00:20 on one tree).
- Clock red: `ui-schedules-page.test.mjs:630` "the calendar: open, arrow keys move the focus…" ('1 start' vs 'Nothing
  starts on this day'): the file's `ticket()` is due now + 100 min, so from ~22:20 local to midnight it lands on tomorrow.
  Red at checkpoint `b68fbe3df` too (2026-12-12, 23:05 EET); it reds `test/*schedul*.test.mjs` and every schedule mutant run.
- Exit 1 with `ℹ fail 0` (2026-12-11, 7ac981239): the tail says "3 test spawn(s) reached the real-claude guard", cwd
  `…/worca-cc-runq-*/.worca-cc/tmp/ask` = `test/ask-api-run-question.test.mjs`'s home: a chat turn's async job outlived the
  file's `after()` (team note [[ask-ui-hidden-pins]], harness traps). Full suite only (the file alone gave 13/13, twice); not
  re-run at the checkpoint. Map a guard spawn to its file by the temp-home prefix in its cwd (`git grep -l "<prefix>" -- test`).
- A full run is ~29,000 tests, ~1300 s (30,536 / ~1220 s on the Shaper Rebuild branch; 31,188 / ~1470 s on chat flow).
  Attribute by NAMES against a `git clone` at the checkpoint: a `git archive` copy has no `.git` and reds more. For any other
  red, run the same file alone, then on the checkpoint copy ([[test-suite-known-failures]]). Do not "fix" these in an
  unrelated change.

**`ui/server.mjs` line cap.** The file may not grow past its cap in `tools/split-by-feature/size-caps.json`. Edits that stay
green in every scoped test fail only in the full suite: `test/split-by-feature-plan.test.mjs` "the real tree is fully
covered..." ("over its ceiling"), the ONE cap row left (the other cap-looking row, "the real plan: ... every file within the
cap", is SKIPPED in this split checkout, so a green scoped run with 11 skips checks the cap only through "fully covered").
- Headroom: cap 10948, file 10716 at ce0b75990 (chat flow, 2026-12-05); earlier the file sat 0-19 lines under. A plan that
  "records a raise" while there is headroom is wrong: a raise whose `to` equals the cap fails `from < to`
  (`test/split-by-feature-plan.test.mjs:274`).
- Only the `ui/server.mjs` entry is enforced; every other `size-caps.json` entry is stale and no test reads it (`nextCaps`
  only lowers caps; `--write-caps` never runs in tests), so a plan need not budget lines for them. A raise of the server cap
  must be the last `ui/server.mjs` entry in `size-caps-raises.json`, with `why` and `commit`.
- A raise's `commit` must be hex (`/^[0-9a-f]{9,40}$/`, `:279`) and the last raise's `to` must EQUAL the new cap. A run that
  is uncommitted cannot name its own commit: use the checkpoint sha it was measured on ("(this run)" fails).
- How to apply: compare `wc -l ui/server.mjs` with the cap before adding server code. Put new logic in a module under
  `ui/routes/` or `src/core/`, or keep the server diff line-neutral (shorter comments, no new braces, append to an existing
  long line such as the one-line `export { ... }`). Never raise the cap unless a binding plan records the raise (Shaper
  Rebuild README section 10). Put `test/split-by-feature-plan.test.mjs` in the slice's scoped command.
- A probe orchestrator built "on every start" (`createOrchestratorFor` in `startRunHandler`'s schedule branch) must pass every
  option the constructor validates: a scheduled Memory defragment without `memoryScope` throws inside the handler and
  answers 500 (`test/api-run-tags`, `test/api-memory-defrag-model`).

**A mutation sweep must not leave a mutant in the worktree.** A script that writes each mutant into the real file and
restores it in `finally` LEAVES THE MUTANT IN PLACE when the process is killed (a `finally` never runs on SIGKILL). Seen
2026-12-11: the sweep ran past a foreground Bash limit (600 s), moved to the background, was stopped at the background limit
with no output (piped into `tail`, which buffers until exit), and `e.readFor = forStatus;` stayed deleted in
`ui/public/chat/run-card-facts.mjs`; nothing errored.
- Run each mutant against ONLY the test file that covers its source (not the task's whole verify list): ~60 s became ~10 s
  per mutant. Keep the source-to-test map in the script.
- Start it with Bash `run_in_background: true` and `timeout: 3600000`, append one line per mutant to a log file (never pipe
  through `tail`), end the log with `exit=`, and wait with a foreground node poller ([[headless-waiting-on-background]]).
- Keep the mutant list in a file of `[file, from, to]`. After any kill, or before handing off, check every `from` anchor
  occurs exactly once again; a missing anchor is a mutant left behind. Then `node --check`.
- **Safer: mutate a scratch COPY, never the worktree.** `tar -c --exclude=./node_modules --exclude=./.git
  --exclude=./graphify-out --exclude=./.worca-cc-test . | tar -x -C <scratch>/mut`, link node_modules with
  `fs.symlinkSync(<worktree>/node_modules, <scratch>/mut/node_modules)`, run `node tools/test.mjs <files>` with `cwd:
  <copy>`. CDP proofs take `--root`: `node <worktree>/tools/verify-chat-layout-cdp.mjs --root <copy> --report-only` serves
  the copy's `ui/public`, so a CSS mutant is measured in Chrome with the worktree untouched (a dropped host
  `position:relative` failed 14 hairline checks; a `* + *` selector failed the 4 "first group hidden" checks). Set
  `CHAT_LAYOUT_SHOTS` to a scratch folder. A killed run leaves its mutant only in the copy.
