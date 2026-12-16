# Computer use in a sandbox (unattended)

An unattended computer-use session runs in its own disposable desktop: a Docker container on your machine or an E2B sandbox. The model drives Chromium there. Your real desktop, files and logged-in accounts are never involved, and nobody has to watch.

For the run card, the API and the guardrail sets, see [Computer use](computer-use.md). For the attended mode on a real Mac, see [Computer use on macOS](computer-use-macos.md).

## What unattended mode is

Each session gets a fresh Linux desktop (Xvfb 1280×800, openbox, Chromium) with no host credentials. The sandbox is removed when the session ends, however it ends. There is no takeover and no voice.

## Attended vs unattended

| | Attended (real Mac) | Unattended (sandbox) |
|---|---|---|
| Where | this Mac's real desktop | a fresh Linux container (Docker) or E2B sandbox, Xvfb 1280×800, Chromium only |
| Opt-in | Labs flag + machine opt-in + a set with `realDesktop` | Labs flag + a set that allows computer use |
| Takeover | mouse move, Esc×2, hotkey, Take over button | none (409); stop the session or answer reviews |
| Pause before sends | about 3 s, goes ahead unless cancelled | at least 15 s, cancelled unless approved |
| Other reviews | cancel on timeout | cancel on timeout |
| Credentials | the person types after a takeover | none; sign-in tasks are not supported |
| Voice | optional | none |
| Speed | the G4 gates | lower: unattended gates, plus 10–30 s sandbox start |
| Risk | high: not sandboxed | lower: disposable, no host files or credentials, network only through worca |
| Stop all | `/v1/kill` + input release | `/v1/kill` + the sandbox is removed |

## Set up

- **Docker.** Nothing beyond the [Local sandbox](local-sandbox.md). The desktop image builds on first use as `worca-cu-desktop:<hash>`, so the first session starts slower.
- **E2B.** Build the desktop template once with `npm run e2b:build-desktop`. See [E2B sandboxes](e2b.md) for the server.

Two environment variables point at a prebuilt desktop:

| Variable | Use |
| --- | --- |
| `WORCA_E2B_CU_TEMPLATE` | The E2B template name to use instead of the default. |
| `WORCA_DOCKER_CU_IMAGE` | The Docker image to use instead of building one. |

Setup shows whether the desktop is ready and, if not, how to build it.

## Network

The project's sandbox network applies: the same Open or Allow setting as for its runs. The computer-use provider's host is added to the allow list for the session. Nothing else is opened.

## What runs in the sandbox

Chromium only, with a fresh profile on every session. There are no saved logins, cookies or extensions.

## Credentials

The sandbox holds no host credentials. The provider key lives only in the runtime's memory, which runs as a separate user from the browser. Tasks that need a sign-in are not supported unattended: with no takeover, nobody can type a password. Use an attended session for those.

## Reviews when nobody watches

Every review cancels on timeout. The pause before a send waits at least 15 s and is cancelled unless someone approves it. Answer from the run card, or stop the session.

## Costs

Model cost is metered as in [Costs](costs.md). E2B sandbox minutes are billed by E2B and are not metered by worca, the same as other E2B runs. Docker costs nothing beyond your machine.

## Limits and cleanup

- One desktop per session, 1280×800, Chromium only.
- The sandbox is removed at session end, on stop, and on a failed start.
- The boot sweep removes any sandbox labelled `worcaCu` that a crash left behind. A session never survives a worca restart.

## Bench numbers

Not measured: no live run has been made yet. Fill the table by hand from `node tools/computer-use/sandbox-bench.mjs` (it needs a running Docker and the test-hooks desktop image in `WORCA_DOCKER_CU_IMAGE`).

| Backend | `sandboxReadyMs` cold | `sandboxReadyMs` warm | `disposeMs` |
| --- | --- | --- | --- |
| Docker | not measured | not measured | not measured |
| E2B | not measured | not measured | not measured |
