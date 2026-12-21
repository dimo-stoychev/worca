---
name: route-error-rule
description: How a thrown route error becomes the HTTP answer (expose rule), and how to make an in-process route throw a chosen error in a test
paths: ui/routes/**, ui/server.mjs, src/core/**/*.mjs
updated: 2026-12-21T00:38:32.044Z
author: Denislav Prinov
---

**A route throws; the global handler answers** (since the error-text cleanup, 2026-12-20). Route files have no
last-statement `catch { res.status(500) }` and no `syncRoute`. Express 5 hands sync throws and async rejections
to the handler in `ui/server.mjs`, which calls `sendError` (`ui/routes/http.mjs` `errorResponse`).
- **A status counts only with `expose: true`.** An error class carrying `status = 404` but no `expose` answers
  **500**. That is deliberate: an upstream 401 carried on an error must not become the route's own answer.
  Give a new person-facing error class `this.expose = true` (as `RunGroupError`, `McpStoreError` and
  `ReferencedError` do). Extra body fields go in a plain `extra` object. `err.body` is never sent.
- A non-exposed error with a `syscall` (fs) answers `the data could not be read or saved (<code>)`, never its
  message, because the message holds a path. Every message is scrubbed with `scrubGitText`.
- New code turns a thrown value into text with `errText` / `firstLine(err, max)` from `src/shared/error-text.mjs`.
- **A route that keeps its own catch** (for its 4xx arms, or a `send*Error` mapper) answers the 500 arm with
  `sendError(res, err)`, or a fixed text, or `scrubGitText(...)` of a value. Never `res.status(500).json({ error:
  errText(err) })`, `err.message`, `String(err)` or a child's `.stderr`: the text skips the scrub and the syscall rule.
  `test/route-errors.test.mjs` scans every `.status(500).json(` in `ui/server.mjs` and `ui/routes` for that.
- **That scan sees only the LITERAL `.status(500)`.** A mapper that computes the status (`res.status(status).json`,
  `err?.status || 500`, `out = { status: 500, body: { error: errText(e) } }`, `workspaceErrorStatus`) is invisible
  to it, so its 500 arm can still send raw text (review cycle 1, 2026-12-21: ~15 such mappers, e.g. `sendPolicyError`,
  `sendCheckoutError`, `projectAddFail`, `sendPluginError`, `sendBaseError`, while the done note claimed "every route
  500 is scrubbed"). Find them with `git grep -nE "status\((status|code|s|out\.status|[a-z]+\?\.status \|\| 500)" --
  ui/server.mjs ui/routes`, and route the 500 arm through `errorResponse` or `scrubGitText`.

**Making a real in-process route throw (no ES-module stubbing).** Patch `node:sqlite`
`StatementSync.prototype.all`, keyed on the statement's `this.sourceSQL`. Make it one-shot ("armed"), and restore
the real method in `after()`. `/FROM projects ORDER BY/` is the project store's one list read, which nearly every
project route makes. See `test/route-errors.test.mjs`.

**TDD trap:** a new test file importing a module that does not exist yet dies whole with
`ERR_MODULE_NOT_FOUND`, so its route rows never show WHY they are red. Import the new module lazily inside the
unit rows (`await import(...)`), so the route rows go red for their own reason first.
