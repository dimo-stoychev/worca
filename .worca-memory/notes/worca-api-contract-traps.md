---
name: worca-api-contract-traps
description: Read before adding a type, ServerFrame variant or RouteSpec to crates/worca-api (ts-rs 12 / schemars 1.2 output traps, the regenerate-and-diff check)
paths: crates/worca-api/**, web/src/api/**
updated: 2026-12-14T23:52:56.689Z
author: Denislav Prinov
---

Seen while building `crates/worca-api` (2026-12-15). All the code below checks out and compiles. The traps only show
up in the generated `web/src/api/generated/*.ts` and `crates/worca-api/schema/*.json`, so read those files after every
contract change.

**ts-rs 12 gives an untagged struct variant the enum's tag anyway.** In `#[serde(tag = "type")] enum ServerFrame`, a
`#[serde(untagged)] Changed { r#type, action }` variant was exported as `{ "type": "Changed", type: ..., ... }`, which
is invalid TS with two `type` keys. Fix: put `#[ts(type = "{ type: `${string}-changed`, action: string | null }")]` on the
variant. Tagged newtype variants (`Hello(Box<HelloFrame>)`) export correctly as `{ "type": "hello" } & HelloFrame`.

**schemars 1.2 `#[schemars(required)]` on an `Option<T>` removes the `null` type.** For a key that is always sent and
may be null (`action` of the `*-changed` family), add `schema_with` returning
`json_schema!({ "type": ["string", "null"] })`. A plain `Option<T>` is non-required and nullable.

**Other defaults that bite:**
- ts-rs exports `i64`/`u64` as `bigint`; use `#[ts(type = "number")]`.
- `Option` + `skip_serializing_if` needs `#[ts(optional)]` to export as `k?: T`. Use `optional = nullable` when Node
  sends `null` (Health `startedAt` in-process).
- clippy `large_enum_variant` (CI runs `-D warnings`) refuses an unboxed big variant: box it.

**How to verify:** run `npm run api:gen`, then check `git status --porcelain -- web/src/api/generated
crates/worca-api/schema`; it must show only the files you meant to change (CI's `web` job fails on any drift). After
that, run `cargo test -p worca-api` and `node tools/test.mjs test/api-contract.test.mjs test/web-build.test.mjs`.
`tests/schema_roundtrip.rs` `every_generated_schema_has_a_round_trip_here` pins the exact type list, so a new type needs
a round-trip row there.
