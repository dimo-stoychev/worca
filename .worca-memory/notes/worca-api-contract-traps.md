---
name: worca-api-contract-traps
description: Read before changing crates/worca-api (types, frames, routes, codes) or its generated web/src/api/generated and schema files.
paths: crates/worca-api/**, web/src/api/generated/**
updated: 2026-12-19T10:28:12.172Z
author: Denislav Prinov
---

Seen while building `crates/worca-api` (2026-12-15 on the skeleton branch; 2026-12-19 on the foundation plan, p4t2).
The code compiles either way. The traps show up only in the generated `web/src/api/generated/*.ts` and
`crates/worca-api/schema/*.json`, so read those files after every contract change.

**ts-rs 12 gives an untagged variant the enum's tag anyway.** In `#[serde(tag = "type")] enum ServerFrame`, a
`#[serde(untagged)] Changed { r#type, action }` variant was exported as `{ "type": "Changed", type: ..., ... }`, which
is invalid TS with two `type` keys. Fix: put `#[ts(type = "{ type: `${string}-changed`, action: string | null }")]` on the
variant. An untagged NEWTYPE variant needs it too (`#[ts(type = "TermFrame")] Term(TermFrame)`). Tagged newtype
variants (`Hello(Box<HelloFrame>)`) export correctly as `{ "type": "hello" } & HelloFrame`. serde also needs every
untagged variant LAST in an internally tagged enum.

**ts-rs 12 does not parse `#[serde(transparent)]`**: the build prints "failed to parse serde attribute transparent" and
nothing fails. A newtype struct (`SettingsPatch(pub Map<String, Value>)`) already serialises and exports as its inner
type, so drop the attribute instead of living with the warning.

**ts-rs field doc comments split a declaration over several lines, each ending in a space.** The generator trims every
line (`join_blocks`); pin TS output through a whitespace-flattening helper, never an exact multi-line string.

**schemars 1.2 `#[schemars(required)]` on an `Option<T>` removes the `null` type.** For a key that is always sent and
may be null (`action` of the `*-changed` family), add `schema_with` returning
`json_schema!({ "type": ["string", "null"] })`. A plain `Option<T>` is non-required and nullable.

**Other defaults that bite:**
- ts-rs exports `i64`/`u64` as `bigint`; use `#[ts(type = "number")]`.
- `Option` + `skip_serializing_if` needs `#[ts(optional)]` to export as `k?: T`. Use `optional = nullable` when Node
  sends `null` (Health `startedAt` in-process).
- clippy `large_enum_variant` (CI runs `-D warnings`) refuses an unboxed big variant: box it.
- Error codes live only in `src/codes.rs` (`codes!` macro, `ALL`); `codes::problems(ALL)` must stay empty. Two codes
  that differ only by case or dash (`STORE_CHECK` vs vault `store-check`) cannot share a constant name: the second one
  gets a word prefix (`VAULT_STORE_CHECK`), allowed only while the bare name is taken by a DIFFERENT code.

**How to verify:** `npm run api:gen` (`worca-api-gen --write`: writes changed files only and deletes any other regular
file in the two generated folders), then `npm run api:check` (`--check`: exit 1 and one line per path,
`api drift: <rel> differs (run npm run api:gen)`; exit 2 on usage or file errors). `git status --porcelain --
web/src/api/generated crates/worca-api/schema` must show only the files you meant to change. Then `cargo test -p
worca-api`. `tests/schema_roundtrip.rs` `every_generated_schema_has_a_round_trip_here` pins the exact type list, so a
new type needs a round-trip row there. On the foundation line there is no `test/api-contract.test.mjs` or
`test/web-build.test.mjs` (they were skeleton-branch files). The generated TS has no tsconfig of its own until the web
app lands: typecheck a probe importing it with `node_modules/.bin/tsc --noEmit --strict --target es2022 --module
esnext --moduleResolution bundler --skipLibCheck <scratch>/probe.ts`.

**Mutation sweep in scratch** (~20 s per mutant, ~1 min cold): copy `Cargo.toml Cargo.lock rust-toolchain.toml
crates/worca-api crates/worca-rules rewrite/inventory/plans.json` (`src/routes/mod.rs` `include_str!`s plans.json),
run `cargo test -p worca-api --offline --no-fail-fast` there with its own `CARGO_TARGET_DIR`. Survivors on p4t2 were
all edge rows: `starts_with("term")` for `"term-"` (no `terminal` row), and two naming-rule edges of
`codes::problems` (a bare `_` prefix; a "taken" name holding the same code).
