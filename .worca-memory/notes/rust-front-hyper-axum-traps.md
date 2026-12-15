---
name: rust-front-hyper-axum-traps
description: Traps in crates/worca-server (the Rust front over Node): hyper framing, axum body limits, tests that hang instead of failing.
paths: crates/worca-server/**, crates/worca-core/**
updated: 2026-12-15T11:24:15.993Z
author: Denislav Prinov
---

Found while building task 13 (2026-12-15); each one cost a cycle or would have.

- **hyper never refuses `Content-Length` + `Transfer-Encoding`.** It drops the CL and re-frames as chunked, so a smuggled
  request reaches Node. The front refuses the pair in a per-connection head sniffer (`SniffIo`, `forward.rs`), which
  rewrites such a head into one hyper answers 400 to. Keep that sniffer in front of any new listener;
  `forward_http.rs` pins it (the upstream must see 0 connections).
  - The sniffer must parse with hyper's OWN limits, and every head it does not sniff must close the connection.
    Review (2026-12-15) found two ways past it: an httparse header slice of 256 when hyper takes `max_headers(2000)`
    (TooManyHeaders goes to `Sniff::Pass`, hyper accepts the head, CL+TE reaches Node as chunked), and a head with
    two EQUAL `Content-Length`s (hyper 1.13 `role.rs` accepts it; the sniffer passed for good with no `close_after`,
    so a pipelined CL+TE behind it was never sniffed). Pin both with raw-socket rows.
  - **The fake upstream in `tests/forward_http.rs` is a default hyper server (100 headers max).** A smuggled head with
    300 headers reaches it and is answered 431 by the FAKE, before its handler records anything: `up.seen` stays empty
    and the row passes on the bypass. Prove "never reached Node" with `up.accepted == 0` (connections), never `seen`.
  - The sniffer reads `Content-Length` as hyper's server does (`from_digits` per line: digits only, no `+`, no
    `2, 2` list, equal duplicate lines are one length). Mutants that drop `close_after` on a head hyper refuses
    (unequal lengths, `+2`, too many lines) survive: hyper closes those connections itself (equivalent).
  - **"Survives because hyper refuses that head anyway" does not cover the one pass hyper ACCEPTS.** A plain chunked
    request (TE, no CL) or an Upgrade is passed and never sniffed again; only `close_after` (read in `Front::handle`,
    `Connection: close`) stops the next pipelined request on that keep-alive connection from going unsniffed. Review
    cycle 2 (2026-12-15): deleting the store in `pass()` left all 13 `forward_http.rs` rows green while a live probe
    smuggled `POST /api/x` with CL+TE behind a chunked POST (upstream saw both, 200/200). The pin is a raw-socket row:
    keep-alive chunked POST + CL+TE request in one write; expect one 200 carrying `Connection: close`, the second
    status 400 or nothing, and the upstream never sees the second URI. The only chunked row before it sent
    `Connection: close` itself, which hides the guard.
  - hyper's `max_header_size` is checked only on a COMPLETE head; an unfinished head buffers to `max_buf_size`
    (~408 KiB default) before the 431, against Node's 16 KiB.
- **axum's `DefaultBodyLimit` (2 MB) applies inside a mounted group's router** even after the front read the body under
  `RouteGroup::body_limit` (8 MiB default, 64 MB/134 MB for some Node routes). `Mounted::new` layers
  `DefaultBodyLimit::disable()`; without it an 8 MiB POST got 413 "Failed to buffer the request body". Pin a new
  group's limit at exactly its limit (200) and at limit + 1 (413 `{"error":"request body too large"}`).
- **`WORCA_FRONT_GUARDS=off` must stop only the shadow comparison** (`FrontConfig.shadow_on`), never the enforced
  chain on mounted routes: `FrontConfig.guards: None` disables enforcement too and is for forwarder-only tests.
- **A missing step can make a test hang, not fail.** A paused-clock `stop_child` with the SIGKILL dropped waits forever
  (no timers left to advance), and a binary run with `.output()` blocks if a refusal regresses into "serve until a
  signal". Wrap paused-clock sequences in `tokio::time::timeout(3600 s)` and spawn binaries with a bounded wait (the
  `wait_exit` helper in `tests/supervise.rs`). Stop a hung child by its literal pid (`ps -axo pid,ppid,command`).
- No Windows (or C cross) toolchain on this Mac: `cargo check --target x86_64-unknown-linux-musl` fails in
  ring/libsqlite3-sys build scripts. Check Linux-only `cfg` code in a scratch crate that depends only on tokio + libc
  with `cargo +1.100.1 check --offline --target x86_64-unknown-linux-musl`. Windows code is checked only by CI.
- Node test helpers make JWT keys at runtime (`test/helpers/access-jwt.mjs`); `tests/guards.rs` imports them through
  `node --input-type=module -e` rather than shipping a PEM (the repo runs a secret scan).
