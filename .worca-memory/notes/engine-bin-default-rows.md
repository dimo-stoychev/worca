---
name: engine-bin-default-rows
description: Before writing or running a test that calls an engine adapter (codex, copilot, cursor, gemini, qwen, goose, opencode) WITHOUT an explicit bin
paths: test/*-adapter.test.mjs, test/*-ask-adapter.test.mjs, src/core/engines/**
updated: 2026-12-20T22:01:56.894Z
author: Denislav Prinov
---

**A red "default bin" row starts the REAL engine CLI.** `tools/test.mjs`'s no-real-claude guard covers `claude` only.
An adapter called with no `bin` spawns `codex`, `copilot`, `cursor-agent`, `goose`… found on the host's PATH. That
is exactly the red state of a row proving "the env bin is read at call time" (`WORCA_CODEX_BIN` set after import).
On 2026-12-20 such a row's red run started the host's real `codex`, which made a request to api.openai.com (401, no
key sent). A mutation sweep of the bin default does it once per mutant.

Rows that pass no bin:
- Put a stand-in of the same name first on PATH for the row (`#!/bin/sh` + `exit 3`, `chmod 0755`, in a mkdtemp
  folder, `PATH = dir + delimiter + PATH`, restored in `finally`).
- Assert the pure part BEFORE any spawn: `codexChat.bin()` / `copilotChat.bin()` (the chat descriptors' `bin` is a
  function) equals the fake path. A regression then fails before anything runs.
- Then spawn and check the fake's output. A preflight with a missing path gives `ENOENT`.
- Example: `test/codex-adapter.test.mjs` and `test/copilot-adapter.test.mjs`, "… set after import is the bin of the
  spawn, the preflight and the chat".

Other traps in the same adapters:
- OpenCode resumes only ids matching `/^ses_[A-Za-z0-9]+$/`. `ses_gone_0123` silently starts fresh and never takes
  the resume-failure path.
- The gone-session line is matched by its `sessionGone: true` flag (`engines/session-errors.mjs` `sessionGoneEvent`),
  not by its words. A fake adapter in a design test must send the flag.
