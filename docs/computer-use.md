# Computer use

## What it is

A **Computer use** card in a workflow lets an agent see a screen and drive the mouse and keyboard through a native
runtime, for work with no API: a desktop app, a settings pane, a form. The card starts a *session*. A realtime model
(`gemini-live` or `openai-realtime`) watches the screen and proposes actions; worca's guardrails decide each one, a
person can review, take over or stop at any moment, and the cost is metered into the run's cost.

**Gemini provider.** The default model is `gemini-3.1-flash-live-preview`; `gemini-4-live` is the other choice. The
Gemini Live models refuse a TEXT-only response, so the runtime asks for AUDIO responses with output transcription,
uses the transcription as the model's text, and discards the audio bytes (never stored, never played). Actions come
from the model's tool calls. When the provider closes the connection, its close code and reason (scrubbed, never the
key) appear in the run log.

Nothing visual is ever stored: see [Privacy](#privacy). For the macOS runtime (install, permissions, private mode),
see [Computer use on macOS](computer-use-macos.md).

## Off by default

Four things must all agree before a session starts. The first failure wins, in this order:

1. **The flag.** `computerUse` is an experimental flag, off by default (Settings › Labs, see
   [Feature flags](feature-flags.md)). Off: no card, no `/api/runs/:id/computer-use*` routes, no runtime started.
2. **Team policy.** `computerUse.enabled` can switch computer use off for a project; a policy can never switch it on
   ([Team policy](team-policy.md)).
3. **Stop all.** The kill switch (below) must be clear.
4. **The guardrail set.** Its `computerUse.allowed` must not be `false`, and for an attended session
   `computerUse.realDesktop` must be `true`.

**Real desktop opt-in.** Controlling this computer's real desktop is a second, separate opt-in in
Settings › Computer use, and it needs an acknowledgement first. A native install is **not sandboxed**: the agent
acts with your account, on your screen, with your apps open. Turn it on only on a machine and in a session you are
willing to watch.

**Stop all.** One button (`POST /api/computer-use/kill`) latches a halt file at `<worca home>/computer-use/HALT`, so
every process sees it, then kills every live runtime. It works when the flag is off. While halted no session starts
until you clear it in Settings › Computer use.

## Attended vs unattended

An **attended** session drives the real desktop of the machine worca runs on, with a person able to watch, review,
take over and stop. It needs the real-desktop opt-in and a guardrail set with `realDesktop: true`.

An **unattended** session runs in a sandbox with its own display, so it never touches the real desktop and does not
need the real-desktop opt-in. It needs that sandbox to be set up for the run; without one it refuses with "Unattended
computer use needs a sandbox with a display". This page covers worca's side only; the sandbox and its image are not
documented here.

See [Computer use in a sandbox](computer-use-sandbox.md) for the setup, limits and differences.

## Guardrail block reference

A guardrail set may carry a `computerUse` block ([Guardrails](guardrails.md)). Fields you leave out take these
defaults (`CU_GUARDRAIL_DEFAULTS`):

| Field | Default | Meaning |
|---|---|---|
| `allowed` | `true` | `false`: no session may start under this set. |
| `realDesktop` | `false` | `true`: attended sessions may drive the real desktop. |
| `allowApps` | `[]` | When non-empty, only these app ids may be acted on; any other app is denied. |
| `denyApps` | the credential apps | App ids that are always denied (below). |
| `reviewApps` | `[]` | Actions in these apps open a review. |
| `denyActions` | `[]` | Action kinds that are always denied. |
| `reviewActions` | `['open-app']` | Action kinds that open a review. |
| `pauseWords` | `send`, `submit`, `delete`, `delete forever`, `empty trash`, `pay`, `purchase`, `buy`, `transfer`, `publish`, `post` | A target element or typed text matching one pauses before the action. |
| `pauseBeforeMs` | `3000` (0–30000) | The pause before a `pauseWords` action. |
| `reviewTimeoutMs` | `30000` (5000–30000) | How long a review waits before its timeout default applies. |
| `privateAppRequired` | `false` | `true`: the card must name one app (one-app private mode). |
| `maxActions` | `200` (1–2000) | Actions per session. |
| `maxMinutes` | `15` (1–120) | Session length. |
| `budgetUsd` | `2` (0.1–100) | Spend cap per session. |

The default `denyApps` are the credential apps: Keychain Access, Passwords, 1Password (both), Bitwarden, LastPass and
KeePassXC. Lists hold at most 100 entries of at most 200 characters. Action kinds must be known kinds; numbers are
clamped to the ranges above.

**Strict (the `secure` preset)** carries `computerUse: { allowed: false }`: it refuses computer use outright.
Normal and Permissive carry no block, so the defaults apply (and `realDesktop` stays off).

**Union rules.** When several sets apply to one run, their blocks are combined so the result is never looser than any
one of them: `allowed` and `realDesktop` need **every** set to agree; `denyApps`, `reviewApps`, `denyActions`,
`reviewActions` and `pauseWords` are the union; `allowApps` is the intersection of the non-empty lists (empty lists
say nothing); `privateAppRequired` is on if any set has it; `pauseBeforeMs` is the largest; `reviewTimeoutMs`,
`maxActions`, `maxMinutes` and `budgetUsd` are the smallest. A card may only narrow a set, never widen it: its app,
action, minutes and budget are capped by the set, and by what the run has left under its own cap.

## Review pauses

An action can be held for a person's answer in two ways. Both open a `review.request` the run page shows as a card
with **Go ahead** and **Cancel**.

- **A pause before sends and deletes.** When a `pauseWords` entry matches the target element's name or the text about
  to be typed, the review opens with `countdownMs = pauseBeforeMs` and `onTimeout = pauseOnTimeout` (`proceed`). If
  nobody answers, the action goes ahead when the countdown ends; a person can cancel during it.
- **A hold for approval.** An action whose kind is in `reviewActions` (by default `open-app`) or whose app is in
  `reviewApps` opens a review with `countdownMs = reviewTimeoutMs` and `onTimeout = reviewOnTimeout` (`cancel`). If
  nobody answers, it is cancelled.

Anything else the policy rejects is a **hard deny**, with no review: an action in `denyApps` or `denyActions`, or in
an app outside a non-empty `allowApps`, is decided `deny` with `by: 'policy'` and the matching `rule`.

A review closes as `proceed`, `cancel`, `timeout-proceed`, `timeout-cancel` or `run-stopped`, and is recorded on the
action. A run waiting on a review counts as waiting on a person.

## Takeover and hand-back

**Take over** (on the run page) pauses the agent and gives the person the mouse and keyboard; the session state is
`taken-over`. Typing and clicking are the person's own and are not recorded as agent actions. **Hand back** returns
control, with an optional note (up to 500 characters) the model reads. **Steer** sends the running agent a new
instruction (up to 2000 characters); **Stop** ends the session (the status becomes stopped). Steer text that looks
like a password or token is refused (`goalSecret`): take over and type it yourself.

Session states: `preflight`, `starting`, `running`, `review`, `taken-over`, `stopping`, `ended`.

## Cost

A session is metered and booked into the run's cost as a *Computer use* line, with a cap that is the smallest of the
card's budget, the guardrail set's and what the run has left. A model with no list price never starts. See
[Costs](costs.md#computer-use).

## Privacy

**What is stored** (in the run log and the `actions` artifact):

- one *action record* per proposed action: its kind, the app, the target element's role and name, a point, the
  arguments (scrubbed, below), the verdict and who decided it, any review, the outcome, timings and error;
- counters (actions proposed, done, denied, cancelled, failed; frames sent, audio seconds, session seconds, dollars);
- the model's own text (what it says it is doing), at most 280 characters in the snapshot, with secrets redacted.

**Never stored:** video, images or screenshots, audio, the person's own voice transcript, typed secrets, API keys. A
record is rejected if any string in it is long or looks like base64 or a `data:` URI.

The privacy rules, in plain words:

1. Your API key is never written anywhere (settings keep only a `${VAR}` or vault reference), and any string that
   holds it is redacted before it is logged or sent to the browser.
2. No frame, screenshot, audio or video is saved, in any file.
3. What you say aloud is never kept as a transcript; only the model's own words are.
4. Text typed into a secure (password) field is stored as its length only.
5. Text typed into the card's private app is stored as its length only.
6. Anything typed that looks like a token or password is stored as its length only.
7. A URL opened by the agent is stored without its query string or fragment.
8. A goal or steer that looks like a secret is refused before it reaches the model.

The credential apps are always on the deny list. Secure fields are redacted by the runtime
(`redactSecureFields: true`).

## REST and WebSocket reference

All routes but Stop all sit behind the flag (off: 404). `:id` is the run id; an optional `executionId` in the body
picks one session when a run has several.

| Route | Does |
|---|---|
| `GET /api/runs/:id/computer-use` | `{ snapshot, records }`: the live session, or the kept records of an ended run (last 200). |
| `POST /api/runs/:id/computer-use/review` | `{ reviewId, decision: 'proceed' \| 'cancel' }`. 409 `stale-review` when it already closed. |
| `POST /api/runs/:id/computer-use/takeover` | Take over. 202. |
| `POST /api/runs/:id/computer-use/handback` | `{ note? }`. 202. 409 `not-taken-over`. |
| `POST /api/runs/:id/computer-use/steer` | `{ text }`. 202. 422 `goalSecret`. |
| `POST /api/runs/:id/computer-use/stop` | `{ reason? }`. 202. |
| `POST /api/computer-use/kill` | Stop all. Not behind the flag. `{ killed }`. |
| `POST /api/computer-use/clear-halt` | Clear Stop all. |
| `GET /api/computer-use/status` | `{ flag, realDesktop, halted, haltedAt, live, runtime }`. |

A control route on a run with no live session answers 409 `not-live`.

**WebSocket.** The server sends `{ type: 'cu', ev, runId, … }` frames. `ev` is one of:

| `ev` | Payload |
|---|---|
| `state` | `snapshot`: `sid`, `nodeId`, `executionId`, `mode`, `provider`, `model`, `state`, `endStatus`, `startedAt`, `review`, `takenOver`, `counts`, `usage`, `usd`, `budgetUsd`, `lastSay`. |
| `action` | `record`: the action record. |
| `review` | `review`: `reviewId`, `actionId`, `reason`, `countdownMs`, `onTimeout`, `deadline` (epoch ms), `action`. |
| `review-resolved` | `reviewId`, `outcome`, `by`. |
| `takeover` | `cause`, `at`. |
| `handback` | none. |
| `usage` | `usd`, `budgetUsd`, `usage`: `framesSent`, `audioSeconds`, `sessionSeconds`. |
| `say` | `role`, `text`. |
| `error` | `kind`, `message`, `fatal`. |

A socket that connects mid-session gets one replayed `state` frame. The run list in the `hello` frame carries, for a
run with a session, `computerUse: { state, review, takenOver }`.

## The runtime contract additions

Worca sends the runtime these policy fields in addition to the ones the runtime already took:

| Field | Value | Meaning |
|---|---|---|
| `reviewApps` | the set's `reviewApps` | Actions in these apps open a review. |
| `reviewTimeoutMs` | the set's `reviewTimeoutMs` | The countdown of an approval review. |
| `reviewOnTimeout` | `cancel` | What an approval review does when nobody answers. |
| `pauseOnTimeout` | `proceed` | What a pause-before-send does when nobody answers. |
| `redactSecureFields` | `true` | Text typed into a secure field is never reported. |

Semantics: a `reviewWords` match (worca sends the set's `pauseWords`) on the target element name or typed text opens
`review.request` with `countdownMs = pauseBeforeMs` and `onTimeout = pauseOnTimeout`. A `reviewActions` kind or a
`reviewApps` app opens `review.request` with `countdownMs = reviewTimeoutMs` and `onTimeout = reviewOnTimeout`
(`cancel`). `denyApps`, `denyActions` and anything outside a non-empty `allowApps` is a hard deny (`deny`,
`by: 'policy'`, with the matching `rule`).
