---
name: chat-title-rule-and-test-seam
description: When a chat turn titles its thread, and how an in-process server test makes the title generator return a fixed title
paths: src/core/ask/thread-modes.mjs, src/core/ask/turn.mjs, test/ask-api-*.test.mjs
updated: 2026-12-12T21:57:57.712Z
author: Denislav Prinov
---

**Rule (since 2026-12-12, untitled link-switched chats fix).** `turnHelperFlags` (`src/core/ask/thread-modes.mjs`) sets
`firstTurn: !synthetic && titleWasAuto`. It no longer uses the user row's seq. `firstTurn` now means "this turn titles
the chat", and `setThreadTitle(…, { onlyIf: null })` in `turn.mjs` `_kickoffTitle` keeps a title that a person gave.
- Never bring back a seq or row-count test for "first message". Several writers store a row BEFORE a person's first
  message, so that message gets seq 2 or later:
  - the link auto-switch notice (`ui/routes/chat/thread-turns.mjs`);
  - the chat bridge's header scope pick (`switchScope` calls `switchThreadScope(…, { divider: true })` unconditionally);
  - the `askEventPick` fallback-model notice before a bridge turn;
  - a tracked-run card or a `/changes` exchange posted to an untitled chat.
- Known and accepted edge: a second message sent while the first turn's title call is still out starts a second title
  call. The first title to land wins.

**Test recipe.** Under `WORCA_MOCK` an in-process server title call always gives `''`. `title.mjs` refuses the mock's
`[mock]` marker, so the stored title is the deterministic fallback (`capTitleWords(sanitizeTitle(stripIntentLead(text)
.slice(0, 80)))`). That fallback is NOT the first 80 characters, so compute the expected words with those functions first.
- To get a generated title: `mod._testing.setTitleGenerator(async (text) => 'X')`, and reset it with `setTitleGenerator(null)`
  in a `finally`.
- Wait for the `ask-title` frame on a plain `/ws` socket (it is broadcast) before asserting. That also keeps the title job
  from outliving the file's `after()`, which would hit the real-claude guard.
- Example rows: `test/ask-api-scope.test.mjs` R1c-R1e.
