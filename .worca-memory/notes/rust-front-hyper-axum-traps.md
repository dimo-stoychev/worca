---
name: rust-front-hyper-axum-traps
description: Working on crates/worca-server (Rust front over Node), a group served from Rust "with a register copy", or a paused-clock tokio test over real sockets
paths: crates/worca-server/**, crates/worca-core/**, crates/**/tests/*.rs, tools/migration/**, migration/owners.json
updated: 2026-12-19T15:54:55.878Z
author: Denislav Prinov
---

## Request smuggling (hyper)
- **hyper never refuses `Content-Length` + `Transfer-Encoding`**: it drops the CL and re-frames as chunked. The front
  refuses the pair in a per-connection head sniffer (`SniffIo`, `forward.rs`) that rewrites the head into one hyper
  answers 400. Keep it in front of any new listener; `forward_http.rs` pins it.
- The sniffer must parse with hyper's OWN limits (`max_headers(2000)`: with a 256 slice, TooManyHeaders passed and CL+TE
  reached Node) and read `Content-Length` as hyper's server does (digits only per line, no `+`, no `2, 2` list, equal
  duplicate lines are one length). Pin both with raw-socket rows.
- **Every head it does not sniff must close the connection** (`close_after`, read in `Front::handle` as
  `Connection: close`), or a pipelined CL+TE behind it is never sniffed. Dropping `close_after` on a head hyper itself
  refuses (unequal lengths, `+2`, too many lines) is equivalent, but a plain chunked request or an Upgrade is a pass
  hyper ACCEPTS. Pin: keep-alive chunked POST + CL+TE request in one write; expect one 200 with `Connection: close`,
  then 400 or nothing, and the upstream never sees the second URI. A chunked row sending `Connection: close` itself
  hides the guard.
- **...except on a 101.** Inserting `Connection: close` over a 101's `Connection: upgrade` fails EVERY WebSocket
  handshake (tungstenite `MissingConnectionUpgradeHeader`). The lifted `3f21a02f5` `serve` had it, unseen because no
  test upgraded through a real socket. `serve.rs` exempts `SWITCHING_PROTOCOLS` (nothing follows an upgrade unsniffed);
  `tests/ws.rs` and `tests/shutdown.rs` pin it.
- **Prove "never reached Node" with `up.accepted == 0` (connections), never `up.seen`**: the fake upstream in
  `tests/forward_http.rs` is a default hyper server (100 headers) and answers a 300-header smuggle 431 before its
  handler records anything.
- hyper's `max_header_size` is checked only on a COMPLETE head; an unfinished head buffers to `max_buf_size` (~408 KiB)
  before the 431, against Node's 16 KiB.

## Mounted groups
- **axum's `DefaultBodyLimit` (2 MB) applies inside a mounted group's router** even after the front read the body under
  `RouteGroup::body_limit` (8 MiB default). `Mounted::new` layers `DefaultBodyLimit::disable()`. Pin a new group's limit
  at exactly its limit (200) and at limit + 1 (413 `{"error":"request body too large"}`).
- **`WORCA_FRONT_GUARDS=off` must stop only the shadow comparison** (`FrontConfig.shadow_on`), never the enforced chain
  on mounted routes: `FrontConfig.guards: None` disables enforcement too and is for forwarder-only tests.

## Serving a group from Rust
**worca-server has no runtime register override**: `owners.rs` embeds `migration/owners.json` with `include_str!`, and
`WORCA_FRONT_FORWARD` can only send MORE groups to Node. "Run the tests with a register copy that sets the group to
`shadow`" means building a separate binary, as `tools/migration/slice-gate.mjs` `front-build` does:
- copy `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, `crates/`, `migration/` (the whole build input) to a scratch
  tree, rewrite the state there, `cargo build -p worca-server --target-dir <checkout>/target/slice-gate`;
- pass `WORCA_SERVER_BIN=<target>/debug/worca-server` to `tools/test.mjs --target front`, `npm run parity`
  (`front:`/`front-node:` targets) and the proofs (`WORCA_SERVER_FRONT=rust`);
- never rewrite `migration/owners.json` in the checkout: a killed run leaves the state flipped.

## Fixtures
- JWT keys: never a shipped PEM (the repo runs a secret scan) and, on the rewrite line, never `node
  test/helpers/access-jwt.mjs` (ground rule 1). `tests/guards.rs` and `tests/hosted.rs` make an RSA key in-test
  (`rsa::PrivateKey::generate()`, dev-dependency; `RsaPrivateKey` is a deprecated alias) and sign with `jsonwebtoken`.
- In-process `serve` rows: the detached boot chain logs to the THREAD's default subscriber, not `ServeOpts.log`, so set
  both (`tracing::dispatcher::set_default`). G1 reads the boot env, but `agent_isolation_on()` reads the process env per
  request: set `WORCA_AGENT_USER`/`_HOME` AFTER the rig is built to reach a route's own agent refusal.

## Tests that hang; paused clocks
- **A missing step can make a test hang, not fail** (a paused-clock `stop_child` without SIGKILL; a binary run with
  `.output()` when a refusal regresses into serving). Wrap paused-clock sequences in `tokio::time::timeout(3600 s)` and
  spawn binaries with a bounded wait (`wait_exit` in `tests/supervise.rs`). Stop a hung child by its literal pid. An
  in-process boot refusal row too: `tokio::time::timeout(60 s, serve(o))`, or the mutant runs to the sweep's limit and
  its test binary survives, reparented to pid 1.
- **Killing a timed-out mutant's cargo group does not reach the children of `worca_core::spawn` tests** (2026-12-19,
  p5t1): `own_group: true` puts each in its own process group, so a `trap '' TERM; while :; do sleep 0.05; done` fixture
  lives on, reparented to pid 1, and loops forever. After any timed-out mutant: `ps -axo pid,ppid,pgid,command | grep
  "trap ''"`, then `kill -9 <literal pid>`. Bound a test's wait on a TERM-ignoring child with `tokio::time::timeout`
  (dropping the `supervise` future SIGKILLs its group), so a lost-escalation mutant fails in seconds and leaves nothing.
- **A paused tokio clock jumps over loopback I/O that is still in flight** (on macOS a same-thread write is often not
  visible at the driver's zero-timeout poll): awaiting a pong, close frame or `next()` can fire a 30 s heartbeat or the
  test's own `timeout(5 s)` first. Spinning on `yield_now()` keeps the clock still but timers never fire. When a frame
  and a due tick are both ready, `select!` picks at random: settle until the task has READ the frame before advancing.
- What works (`crates/worca-events/tests/hub.rs`): pause only after the sockets are set up; move time with
  `tokio::time::advance(d)`; between moves step with `std::thread::sleep(1 ms); tokio::time::sleep(1 ms).await`; wait on
  `settle_until(|| cond)` (≤2000 steps); read frames with `ws.next().now_or_never()`, never `timeout(...)`. Repeat the
  file 20+ times before trusting one green run.

## WebSocket hub sockets (`crates/worca-events/src/socket.rs`)
- **A close the server starts never completes against a test client that stops reading.** tungstenite queues its
  close reply and flushes it only on the client's NEXT read, so a socket loop that waits for the peer's Close keeps the
  socket registered until the heartbeat kills it (60 s). The loop selects on the writer's `JoinHandle` and ends once the
  close frame is written (`Hub::close_where`, 4001); pin with a client that reads the Close and nothing after.
- **A test waiting on an mpsc `recv()` or a `Notify` with no bound hangs a mutant to the sweep's timeout** instead of
  failing (a mutant that never calls the source). Wrap every such wait in `within(...)` (`tests/common/mod.rs`,
  `timeout(WAIT)`); socket reads already go through `next_msg`'s timeout.
