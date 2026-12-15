---
name: rust-paused-clock-real-sockets
description: Before writing a Rust tokio test that pauses the clock (start_paused, tokio::time::pause) while real loopback sockets carry traffic (WS heartbeat, hello timeout
paths: crates/**/tests/*.rs
updated: 2026-12-15T00:33:02.952Z
author: Denislav Prinov
---

**A paused tokio clock jumps over loopback I/O that is still in flight.** With `tokio::time::pause()`, whenever the
current_thread runtime idles, the time driver polls I/O with a zero timeout. If nothing is ready at that instant, it
moves the clock straight to the next timer. Data written to a loopback socket on the same thread is often NOT visible
at that poll on macOS. So:
- awaiting a pong, a close frame or a `next()` under a paused clock can fire a 30 s heartbeat tick, or the test's own
  `timeout(5 s)`, before the frame lands. The `worca-events` heartbeat row first failed about 1 run in 5; a trace showed
  the pong arriving 28 virtual seconds late;
- spinning on `tokio::task::yield_now()` (plus `std::thread::sleep`) keeps the clock still, but timers never fire: the
  interval ticks after `advance()` were not processed;
- when a frame and a due tick are both ready, `tokio::select!` picks one at random. "The pong is in the kernel buffer"
  is not enough: settle until the task has READ it before you `advance` again.

**What worked** (`crates/worca-events/tests/hub.rs`, 75+ green runs in a row): pause only after the sockets are set
up. Move time by hand with `tokio::time::advance(d)`. Between moves, step with
`std::thread::sleep(1 ms); tokio::time::sleep(1 ms).await` (real time for the kernel, a 1 ms virtual park so timers and
I/O run; drift is about 1 ms per step). Wait on a condition (`settle_until(|| count == n)`, at most 2000 steps). Read
frames with `ws.next().now_or_never()` inside the same step loop, never with `timeout(...)`. Repeat the whole file 20+
times (`for i in $(seq 1 20); do cargo test -p <crate> ...; done`) before trusting one green run.
