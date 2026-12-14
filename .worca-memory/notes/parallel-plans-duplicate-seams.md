---
name: parallel-plans-duplicate-seams
description: When sweeping or splitting a multi-plan run, plans written side by side each invent their own copy of the cross-process seams; read before a sweep.
updated: 2026-12-14T22:04:48.982Z
author: Denislav Prinov
---

Seen on the Rust + React migration planning run (2026-12-14, 6 plans). The three wave-2 Rust plans (run engine;
chat/design/live sessions; projects/settings/integrations) were each written without seeing the others. Each one
designed its own copy of the same missing Foundation pieces and asked "the integration step" to merge them:
- a seventh front env variable `WORCA_FRONT_RUST_GROUPS` (all three);
- a Rust↔Node call channel: bus-frame RPC in one plan, HTTP `/__worca/call` in another, `worca-nodecall` in the third;
- a frame relay or a "one producer side per frame type" rule, plus `register_connect` and per-group `split` handlers;
- port traits with clashing names (`ChannelHostPort` against `ChatPort`, a `RunsPort` in two crates), the register's
  `keep` map, and an HTTP client factory.

The fix that worked: a new last task in the wave-1 Foundation plan ("Seams every wave-2 plan shares") that adopts
the most complete design (HTTP front calls). The wave-2 plans then point to it, with their copies deleted. The
split's `Builds on` order also forbids a wave-2 plan depending on a later sibling, so a shared item cannot stay in
any one sibling.

How to apply: in the sweep, grep every plan's Deviations for "needs from Foundation" / "the integration step should"
first; those lines list the duplicated seams. When splitting such a task, give the foundation brief the
cross-process channel, the served-group list and the shared ports home up front.
