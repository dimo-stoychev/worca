# Computer-use runtime — desk evaluation (Plan: evaluation spike and adapter boundary, Task p1t1)

- Date: 2026-12-16
- Scope: the non-measured half (license, maintenance, library seam, safety hooks, privacy). Latency, accuracy and safety
  measurement come later and are marked pending.
- Pinned commits (cloned 2026-12-16, shallow-free `git clone` into the run scratch folder):
  - Freefall `walidboulanouar/freefall` @ `df37774d3d7c7da9dc87eb2af8f74bdb2ba6e594` (2026-12-16), 46 commits
  - Open Skydive `Rikinshah787/open-skydive` @ `8ec9ced2cd4a90afc451768a74fd4bc9c41a4640` (2026-12-15), 81 commits
- Tools on the evaluation machine: `git`, `make`, `swift`, `xcodebuild`, `python3` present. **`cargo`, `cargo-deny`
  and `pip-licenses` are NOT installed** and no tests were run. Every check that needs them is recorded NOT CONFIRMED
  with that reason (unclear = fail).

## Decision D0

Freefall is used **only as a library**, never as the runtime. The runtime is always `own` (our adapter boundary).
"Freefall as runtime" is a reference baseline only and can never be the verdict.

## Setup (as run)

```bash
S=$RUN_SCRATCH   # the run's scratch folder, never /tmp
git clone https://github.com/walidboulanouar/freefall   "$S/freefall"
git clone https://github.com/Rikinshah787/open-skydive "$S/skydive"
for d in freefall skydive; do git -C "$S/$d" log -1 --format='%H %cs'; git -C "$S/$d" rev-list --count HEAD; done
git -C "$S/$d" log --since='30 days ago' --oneline | wc -l ; git -C "$S/$d" shortlog -sn HEAD
command -v cargo cargo-deny pip-licenses     # -> cargo not found, pip-licenses not found
```

## Starting facts re-checked

| Fact (gathered without running) | Re-check | Result |
|---|---|---|
| Freefall MIT | `freefall/LICENSE` line 1 "MIT License"; `pyproject.toml:10` `license = { text = "MIT" }`; `clients/Cargo.toml:15` `license = "MIT"` | CONFIRMED |
| Freefall Python ~61k LOC | `src/**/*.py` concatenated: 61,151 lines | CONFIRMED |
| Freefall Swift ~30k | `*.swift` concatenated: 30,949 lines | CONFIRMED |
| Freefall Rust ~23k | `*.rs` concatenated: 22,932 lines | CONFIRMED |
| Rust crates `freefall-protocol/-client-core/-gate/-lines` | they live under `clients/protocol`, `clients/core`, `clients/brain/gate`, `clients/brain/lines` (plus `pycompat`, `linux`, `windows`), workspace `clients/Cargo.toml`; not at a top-level `crates/` | CONFIRMED (paths differ from the shorthand) |
| WS protocol `protocol/freefall-protocol.v1.json` | file exists | CONFIRMED |
| Freefall 45 commits | 46 at the pinned commit | CONFIRMED (one more, repo is moving daily) |
| Open Skydive MIT OR Apache-2.0 | `Cargo.toml:6` `license = "MIT OR Apache-2.0"`; `LICENSE-MIT`, `LICENSE-APACHE` present | CONFIRMED |
| Single binary crate, no `lib.rs` | `src/main.rs`, no `src/lib.rs`; `Cargo.toml` at repo root, about 24,985 Rust lines | CONFIRMED |
| Open Skydive 81 commits | 81 | CONFIRMED |
| Open Skydive no API, global `Shared` state | no server module; `shared.rs` defines `Shared`, which `reflex.rs:20` and `reflex.rs:539` take as a parameter | CONFIRMED |

## (a) License files, SPDX and the dependency-license scan

```bash
cargo deny check licenses --manifest-path freefall/clients/Cargo.toml   # and skydive/Cargo.toml
python3 -m venv v && v/bin/pip install freefall && v/bin/pip-licenses   # Freefall brain
# Swift: read app/Package.resolved
```

- Own-code licenses: Freefall MIT, all Rust workspace members `license.workspace = true` (`clients/core/Cargo.toml:7`,
  `clients/protocol/Cargo.toml:7`, `clients/brain/gate/Cargo.toml:7`, `clients/brain/lines/Cargo.toml:7`). Open
  Skydive `MIT OR Apache-2.0` (`Cargo.toml:6`). Both fit the allowed list. CONFIRMED for own code.
- Dependency scan: `cargo` and `pip-licenses` are not installed, so no dependency was scanned. Freefall pins
  `mcp==1.30.0` and about 30 more Python wheels (`pyproject.toml:21-32` onward) that were not license-checked.
  Freefall ships `clients/deny.toml`, which suggests a Rust license policy, but its result was not reproduced here.
- Swift: `app/Package.resolved` does not exist at the pinned commit (`ls` fails), so the Swift packages cannot be
  scanned from it. `app/Package.swift` is the only source.
- **Result: NOT CONFIRMED** for the full dependency scan, for every component (unclear = fail for G1). Own-code
  license is CONFIRMED. Re-run on a machine with the Rust toolchain and `pip-licenses`.

## (b) Maintenance

```bash
git log --since='30 days ago' --oneline | wc -l ; git shortlog -sn HEAD
make test-protocol        # Freefall;  cargo test   # Open Skydive
```

- Freefall: 46 commits, **all 46 in the last 30 days**, last commit 2026-12-16. Contributors with more than 5 commits:
  one (Walid Boulanouar, 30). Tags `v0.1.0`, `v0.2.0` only. Bus factor 1.
- Open Skydive: 81 commits, all in the last 30 days, last commit 2026-12-15. More than 5 commits: one person under
  three author identities (Rikin Shah 45, RIKIN SHAH , CSM 35, Rikinshah787 1). Bus factor 1. No tags.
- Tests present: Freefall `tests/`, `app/Tests/*`, Rust spec tests via `make test-protocol` (`Makefile:100-104`);
  Open Skydive unit tests inside modules (for example `guard.rs:130-165`).
- Tests passing on our machine: **not run**. `make test-protocol` needs a venv and `cargo`; `cargo test` needs
  `cargo`. Public-API breakage across tags: Freefall has two tags, Open Skydive none, so there is nothing to compare.
- **Result: NOT CONFIRMED** (tests not run; API stability has no evidence). Activity is high but the project is
  weeks old with one maintainer each.

## (c) Library seam

| Component | Evidence | Seam |
|---|---|---|
| Freefall `FreefallClient` (capture, EventPoster, InputTap) | `app/Package.swift:44` `.library(name: "FreefallClient", ...)`; tests in `app/Tests/FreefallClientTests/*` use it | Exported SwiftPM library; macOS only; callable without the app target. Not built or called here. |
| Freefall `FreefallCore.ElementTable` | `Package.swift:43` library `FreefallCore`; `app/Tests/FreefallCoreTests/ElementTableTests.swift` | Exported library. Not built here. |
| `freefall-gate` | `clients/brain/gate/Cargo.toml` in workspace `clients/Cargo.toml` | Crate in a workspace; library status not built (no `cargo`). |
| `freefall-client-core` | `clients/core/Cargo.toml` | Same. |
| `freefall-protocol` | `clients/protocol/Cargo.toml`, spec `protocol/freefall-protocol.v1.json` | Same; the wire spec is the most reusable piece. |
| Open Skydive `realtime/{gemini,openai}.rs` | files exist; the crate has no `lib.rs`; `reflex.rs:20` imports `crate::shared::{Shared, Status}` | Vendor-by-copy only; coupled to `Shared`. |
| Open Skydive `reflex.rs` | `reflex.rs:539` `run(ctl: &mut Controller, shared: &Shared, ...)` | Needs a `Controller` and `Shared`; pure helpers (`reflex.rs:92`, `:255`, `:278`) are free functions. |
| Open Skydive checked-click part of `ax.rs` | `ax.rs:162` `decide(...)` and `:64`, `:98` are pure `pub fn`s over `Element` | Copyable without global state. |
| Open Skydive `llm/tags.rs` | `tags.rs:8-9` imports only `super::ToolCall` and `serde_json` | Smallest seam; vendor by copy. |

- **Result: NOT CONFIRMED** for every component. Nothing was built or called from a host we own, since there is no
  toolchain for Rust here and no Swift package integration was attempted. The table is a reading of the sources only.
  Freefall's exported SwiftPM libraries and Rust workspace make it the stronger seam candidate on paper; Open Skydive
  yields only copyable pure functions (`tags.rs`, parts of `ax.rs`, `reflex.rs` helpers).

## (d) Safety-hook inventory

| Hook | Where it lives (evidence) | Can our runtime call it? |
|---|---|---|
| Per-action check | Open Skydive `guard.rs:84` `check(p: &Planned) -> Verdict` (`Block`, review for deletes/sensitive: tests `guard.rs:135-165`). Freefall `clients/brain/gate` (Rust) with a Python gate it is tested against (`Makefile` `test-gate-parity`) | Own it; the Freefall gate is a candidate library call, unverified. |
| Pause before send/delete | Open Skydive `guard.rs` review verdict for deletes and sensitive actions | Own it (the runtime must enforce it, pausing is a runtime state). |
| Takeover on mouse move | Freefall `app/Tests/FreefallClientTests/PlanningTakeoverTests.swift`; `InputTap` in `FreefallClient` | Library candidate; macOS only; unverified. |
| Esc x2 | not found as a double-Esc rule in either repo by this search (`control.rs:436` only maps the key name) | Own it. |
| Fast yes/no judge | Freefall `decide/nemotron.py` (hit by search for judge); not read in depth | Own it. |
| AX click check | Open Skydive `ax.rs:162` `decide(p, target, under, nearby) -> Check` | Vendor by copy. |
| Local reflex loop | Open Skydive `reflex.rs:539` `run(...)` | Needs `Controller` and `Shared`; own it. |
| No media written to disk | Freefall `FreefallClientTests/CaptureStartTests`, ring buffer `capture/ring.py` (in memory by name only) | Not verified; the runtime must assert it. |

- **Result: NOT CONFIRMED.** Only the hook locations were read, none was executed or tested. The Esc-twice rule
  was not found. Our runtime must own the pause, takeover and Esc logic, since they are state of the runtime process.

## (e) Privacy

- Freefall `src/freefall/telemetry.py` writes run events as JSON lines (`telemetry.py:42` `self._fh.write(...)`) and
  its docstring (`telemetry.py:5`) says "Typed text is stored, so treat runs/ as private"; files are made owner-only
  (`telemetry.py:31`). **Finding: the runtime must not reuse this module, or must turn it off.**
- Open Skydive `config.rs:359-365` `save_transcripts: bool` defaults to `true`; read at `agent.rs:200` and `:281`;
  settings checkbox `ui/settings.rs:898`. **Finding: the runtime must set it to `false`, or not reuse the code.**
- **Result: CONFIRMED** (by reading source). Whether other files carry sensitive data (logs, frames) is not checked.

## Decision table

### Candidate: Freefall (library only, per D0)

| Item | What was checked | Result | If CONFIRMED | If NOT CONFIRMED |
|---|---|---|---|---|
| G1-license | Own license MIT; full dependency scan (a) | NOT CONFIRMED (own code MIT; dependency scan not run: no cargo or pip-licenses) | Use as a library | Do not take it as a dependency until the scan is run |
| G2-library | Seam without app process, UI or global state (c) | NOT CONFIRMED (SwiftPM libraries and Rust crates exist; nothing built or called) | Adopt the named libraries behind the adapter | Own the equivalent code, keep Freefall as reference |
| G3-maintenance | Commits, contributors, tests passing, API stability (b) | NOT CONFIRMED (46 commits in 30 days, one main contributor; tests not run) | Accept the dependency | Pin a commit and vendor, or own |
| G4-latency | Measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G5-accuracy | Measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G6-safety | Hooks reusable and effective (d), measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G7-fit | Fits the adapter boundary and our host (macOS Swift + Python brain + Rust) | NOT CONFIRMED (three languages, macOS client only; not integrated) | Wrap behind the adapter | Treat only the wire spec as input |

### Candidate: Open Skydive

| Item | What was checked | Result | If CONFIRMED | If NOT CONFIRMED |
|---|---|---|---|---|
| G1-license | `MIT OR Apache-2.0` (`Cargo.toml:6`); dependency scan (a) | NOT CONFIRMED (own code fine; `cargo deny` not run) | Vendor files by copy | Do not copy until scanned |
| G2-library | No `lib.rs`; `Shared` global state (c) | NOT CONFIRMED (only `tags.rs` and pure `ax.rs` parts look copyable; none compiled) | Vendor the pure files | Do not reuse code; reference only |
| G3-maintenance | 81 commits in 30 days, one person under 3 identities, no tags (b) | NOT CONFIRMED (tests not run, no API history) | Accept | Treat as a snapshot, never track |
| G4-latency | Measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G5-accuracy | Measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G6-safety | Hooks (d), measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G7-fit | Single binary, no API (c) | NOT CONFIRMED (no way to call it as a runtime; copy only) | Copy pieces | Reference only |

### Candidate: build-our-own

| Item | What was checked | Result | If CONFIRMED | If NOT CONFIRMED |
|---|---|---|---|---|
| G1-license | Our own code plus chosen dependencies | NOT CONFIRMED (no dependency list exists yet) | Proceed | Pick dependencies from the allowed license list |
| G2-library | Adapter boundary is ours by construction | NOT CONFIRMED (nothing built; defined by later tasks) | Proceed | Re-scope |
| G3-maintenance | We maintain it | NOT CONFIRMED (cost not estimated here) | Proceed | Re-evaluate against vendored pieces |
| G4-latency | Measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G5-accuracy | Measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G6-safety | Own the hooks in (d), measured later | unmeasured — counts as fail (no reference Mac, no capped WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY) | Re-run the bench suites, then verdict.mjs | Stays failing: the gate is not met |
| G7-fit | Matches our host by construction | NOT CONFIRMED (no prototype) | Proceed | Re-scope |

No verdict is given here: every desk gate is NOT CONFIRMED because the evidence needs tools that were not on this
machine. Per D0 the runtime is `own`; the table decides only which pieces of Freefall or Open Skydive could be
taken as libraries or copied.

## Follow-up for the owner

1. Install the Rust toolchain, `cargo-deny` and `pip-licenses`, then re-run (a) and (b) (`make test-protocol` in
   Freefall, `cargo test` in Open Skydive) and fill the NOT CONFIRMED rows.
2. Try building `freefall-protocol` and `freefall-gate` and `FreefallClient` from a host of ours to settle G2.
3. Read Freefall's Python gate and `decide/nemotron.py` for the safety hooks, and look for any Esc x2 rule (d).
4. Both projects are a few weeks old with one maintainer: pin the commits above and re-check before any adoption.
5. Fill G4, G5 and G6: they are **unmeasured — counts as fail** for every candidate. The bench suites were not run
   (no reference Mac, no capped `WORCA_SPIKE_GEMINI_KEY` / `WORCA_SPIKE_OPENAI_KEY`), and no number was invented.
   The open question (live API calls with a capped key) is still open. Put the capped keys and the reference Mac
   in place, run `tools/spikes/computer-use/bench.mjs`, copy the secret-scanned summaries into
   `tools/spikes/computer-use/results/`, then run `node tools/spikes/computer-use/verdict.mjs`.
6. **Verdict today: NO-GO** (safe default, `ran:false`). Fallback: the runtime is `own` (D0) and nothing from
   Freefall or Open Skydive is adopted. Language `rust` and macPlatformLanguage `rust` come only from the language
   rule in `verdict.mjs`; with no measurement there is no measured reason to pick Swift, so the default stands.
