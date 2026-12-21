---
name: stream-cancel-async-iterator-trap
description: Read before writing or reviewing code or tests that cancel a body read mid-flight (readBodyCapped, any capped or abortable stream reader).
paths: src/core/http-body.mjs, test/http-body.test.mjs
updated: 2026-12-21T00:38:32.044Z
author: Denislav Prinov
---

**`it.return()` does not release a Node stream while a `next()` is pending.** A Node `Readable`'s async iterator and
any async generator queue `return()` behind the running `next()`. When the source has stalled (no data, no end),
that `next()` never settles, so `return()` never runs and the stream is never destroyed. A web stream is different:
`reader.cancel()` settles a pending `read()` with `done` at once.

Probed 2026-12-21 on `src/core/http-body.mjs` `readBodyCapped`: abort while a stalled `new Readable({ read() {} })`
or a `PassThrough` waits throws the signal's reason, but `stream.destroyed` is still `false` 300 ms later. No current
caller hits it (web-fetch passes no signal; the callers with a signal read fetch bodies, which are web streams).

**Test trap.** `test/http-body.test.mjs` "a stop while a read waits" uses a hand-made iterator whose `return()`
resolves even while `next()` hangs, so it passes. Pin abort/cancel of an async iterable with a REAL `Readable`
(or an async generator) and assert `destroyed`. Fix shape: for a body with `destroy`, call `body.destroy()` on a stop
instead of (or besides) `it.return()`.

Also in that module: a bare `ArrayBuffer` chunk becomes the text `[object ArrayBuffer]` (`asBuffer` falls to
`String(c)`); only Buffer, Uint8Array/views and strings are read right.
