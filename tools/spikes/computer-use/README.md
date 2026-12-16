# Computer-use runtime spike

Evaluates Freefall vs Open Skydive vs build-our-own for the computer-use runtime against the gates in `verdict.mjs`
(plan: `plans/computer-use-spike.md`). Decision D0: Freefall is only ever a **library**; the runtime is always `own`,
so the `freefall` candidate is a reference baseline and can never win. Nothing here ships (not in `package.json` `files`).

## Reference machine
Apple silicon, macOS 15+, one 2560×1600 display scaled to a 1280 long edge. Grant Screen Recording, Accessibility and
Input Monitoring to the terminal you run from. Other machines get `unmeasured` (exit 2), never made-up numbers.

## Run
```
node --test test/spikes-computer-use-lib.test.mjs          # pure pieces, any OS
node tools/spikes/computer-use/fixtures/serve.mjs          # fixture page → out/hits.jsonl
(cd tools/spikes/computer-use/proto && cargo test && cargo build --release)   # spike-only
(cd tools/spikes/computer-use/lang/swift && swift test)                       # spike-only
export WORCA_SPIKE_PROTO_BIN=$PWD/tools/spikes/computer-use/proto/target/release/cu-proto
export WORCA_SPIKE_GEMINI_KEY=… WORCA_SPIKE_OPENAI_KEY=…  # only the keys the suite needs
node tools/spikes/computer-use/bench.mjs --candidate prototype --suite latency --runs 30 --out out/prototype-latency.json
node tools/spikes/computer-use/verdict.mjs --dir tools/spikes/computer-use
```
Suites: `latency`, `clicks` (50 targets ×3, hit rate with and without the AX check), `safety` (fixtures/safety-cases.json),
`takeover` (1000 trials, mouse and Esc×2, via a separate CGEvent source), `privacy` (5-minute session watched with
`fs_usage -w -f filesys`). Optional env: `WORCA_SPIKE_FREEFALL_BIN`, `WORCA_SPIKE_SKYDIVE_BIN`.

## Keys and results
Keys are read only from `WORCA_SPIKE_GEMINI_KEY` / `WORCA_SPIKE_OPENAI_KEY` and passed only in `StartSpec.provider.auth`;
they are never written to `out/` (git-ignored). Copy only secret-scanned, summarised JSON into `results/`.
