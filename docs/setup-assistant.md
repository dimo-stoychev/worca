# Setup assistant

The setup assistant is a guide: it checks the machine, asks seven steps of questions, then applies every answer at
once. This page starts with the first launch, then describes the server API the guide uses and the guide itself.

Inside the guide the coding tool that does the work is a **harness** (Claude Code, OpenAI Codex, Cursor, …), and a
provider gives it models. Settings › Engines calls a harness an engine.

## First launch

On a fresh install the guide opens before the welcome. Its seven steps are **Welcome**, **Network**, **Harness**,
**Models**, **Roles**, **Preferences** and **Review**; **Applying** and **Ready** follow them as screens.

- **Welcome** says in one line what a harness and a provider are, then lists what it found on
  this machine: the ready harnesses (Claude Code, and "not signed in" when it is not), Ollama and its models, Git,
  GitHub (the GitHub CLI, signed in), Docker (running), an E2B key, an Anthropic API key, the proxy in your
  environment, and "{check} couldn’t check in time" for a check that ran out of time. Under **Needs a look** comes
  one list of what it could not use: no direct connection (with **Set up proxy**), a team setup that was not used,
  the GitHub CLI not installed or not signed in (`gh auth login`), Git not installed, and Docker not running or not
  installed. Each row has a command to copy where one applies and **Check again**; Git and Docker are
  **Optional**. When your team shares a setup, a team item says "Using your team’s setup" with **Undo**. Nothing
  missing is an error: it is what the guide asks about next, and the check fills a field only when that field is
  empty. Click **Start** to go on.
- **Network** is skipped on a first start when the machine reaches Anthropic directly and no proxy is set in its
  environment; the steps at the top then leave it out. Otherwise pick **Direct** or **Corporate proxy**. With a proxy, click **Test** before **Continue**;
  Direct needs no test.
- **Harness**: pick the harnesses you want to use. **Runs start here** marks the one runs start on, and **Start runs
  here** on another moves it. **How to fix** and **Not on this machine** show the commands for the rest.
- **Models**: every provider is one row with its model count. Claude Code's built-in models come with its sign-in.
  **Add a provider** connects GitHub Copilot, an OpenAI-compatible server or an Anthropic-compatible gateway, for
  Claude Code only. A new provider starts with no models added: tick the ones you want, or search for them.
- **Roles**: keep **Worca’s picks**, use one model for everything, or choose a model and effort for Deep thinking,
  Everyday tasks and Quick jobs. Below them, **Pictures**: the image model for your designs. It is optional and off
  until you set it up. **Set up** opens its form; **Test picture** tries it and **Save** saves it at once
  (`PATCH /api/providers/images`).
- **Preferences**: the interface level, where agents run, the spending limits and the AI helpers. All of them can
  be changed later in Settings.
- **Review** lists what will be saved. Click **Apply** (the button reads **Finish** when nothing changed). Ready then
  says whether every model answered its test call, and **Finish** takes you to Chat. When the jobs' models change,
  Apply tests every job, not only the changed ones: each with the model runs will use, Worca's pick where none is set.

**Skip all** closes the guide and goes to the welcome; if you changed an answer it asks "Discard changes?" first. To
come back, open Settings › General › Setup assistant and click **Run setup**.

That card, first in General, also shows your setup at a glance: the harness runs start on, the network (Direct or
the proxy address), and the model and effort of each job, with the same marks as the guide.

## Server API

Every route below refuses an agent caller under agent isolation with 403 `SETUP_AGENT_BLOCKED`.

### `GET /api/setup/detect`

Checks the machine and answers within about 3 seconds:

```json
{ "checks": [{ "id": "claude", "label": "Claude Code", "state": "ok", "line": "Claude Code is installed and signed in.",
               "facts": { "installed": true, "auth": "signed-in" } }], "ms": 412, "platform": "darwin" }
```

There is one row per check, always in this order: `claude`, `git`, `gh`, `proxyEnv`, `direct`, `harnesses`,
`ollama`, `apiKey`, `docker`, `e2b`, `teamSetup`. `state` is `ok`, `warn` or `no`, and `line` is one
plain-words sentence. Some rows also carry `facts`: the proxy host for `proxyEnv`, the engines for `harnesses`,
the model count for `ollama`, `up` / `missing` / `down` for `docker`, `configured` for `e2b`. The answer's
`platform` is the server's `process.platform` (`darwin`, `win32`, `linux`, …); Welcome uses it to show an install
command (`brew install gh`, `winget install --id GitHub.cli`, and the same for Git and Docker; none on Linux).

- `claude` carries `facts: { installed, auth }` on every answer: `auth` is `signed-in`, `signed-out` or `unknown`,
  and `null` when Claude Code is not found. A signed-out row also names the folder it checked (`configDirectory`).
- `gh` (GitHub CLI) is `ok` when the GitHub CLI is installed and signed in, `warn` when it is installed but not
  signed in (`gh auth token` for `GH_HOST`, else github.com), and `no` when it is not installed, with
  `facts: { installed, signedIn }`. `?recheck=1` runs `gh --version` again.
- The `harnesses` row counts the ready engines in its `line`; each `facts.engines[]` entry carries its own short
  `line` (at most 160 characters; the full `reason` is kept), plus `cause` (`missing`, `cli` or `signin`) and
  `broker: true` when the engine's readiness gave them. The guide's Harness step reads them: a `missing` engine is
  a row under **Not on this machine** with its install command, any other engine that is not ready is a "Not ready"
  card whose **How to fix** shows its line and command.
- Each check has 2.5 seconds; the engines check has 10, since its first run starts every engine's CLI. A check that takes longer is `warn` with "Couldn't check this in time." and `timedOut: true`, and a
  check that fails is `warn` with "Couldn't check this." (no `timedOut`).
- `proxyEnv` shows `host:port` only, never a proxy login. `apiKey` says whether `ANTHROPIC_API_KEY` is set,
  never its value.
- `docker` asks the Local sandbox backend for its status (`docker version`, then a count of its containers). It
  never starts Docker. It has 5 seconds. `e2b` reads `E2B_API_KEY` and whether the `e2b` package is installed,
  with no network call; its line names the server (E2B Cloud, or the host of `E2B_API_URL` / `E2B_DOMAIN`),
  never the key.
- The `claude` row and the Getting started "Connect Claude Code" tick come from the same detection, so they
  always agree.
- `?recheck=1` skips the remembered answers.

### `POST /api/setup/apply`

The body must be JSON (any other content type gets 415 `JSON_REQUIRED`). Its fields are grouped: `network` is
the guide's Network step, `access` its Models step, `models` its Roles step, and `work` its Harness step
(`runEngine`) and Preferences step (the rest):

```json
{
  "network": { "networkProxy": { "enabled": true, "upstream": "proxy.acme.example:8080", "auth": "auto" },
               "login": { "domain": "ACME", "user": "jdoe", "password": "…" } },
  "access":  { "copilot": { "accountType": "ghe-com", "enterpriseHost": "acme.ghe.com", "signIn": true, "importModels": ["gpt-5.5"] },
               "openai": { "baseUrl": "http://127.0.0.1:8080/v1", "apiKey": "…", "importModels": ["qwen3"] },
               "anthropic": { "baseUrl": "https://llm.acme.example", "apiKey": "…" } },
  "models":  { "modelRoles": { "claude": { "everyday": { "model": "claude-sonnet-5-5" } } }, "askModels": { "claude": { "model": "claude-opus-5-5", "effort": "high" } }, "testRoles": true },
  "work":    { "uiLevel": "simple", "pipelineCostLimitUsd": 5, "totalCostLimitUsd": 50, "costLimitResetPeriod": "weekly",
               "autoGeneratePrDescription": true, "smartNaming": { "suggestTitle": true }, "runEngine": "claude",
               "execEnv": "docker" },
  "fromStep": "copilot-signin"
}
```

Every group and field is optional. The apply runs in three phases:

1. **Check.** Every group is checked before anything is saved. An invalid value answers 400
   `{ error, field }`, where `field` is the body path (for example `work.pipelineCostLimitUsd`). Nothing is
   written and nothing runs.
2. **Save.** `settings.json` is written once, and only the settings whose stored value changes are written.
   The 202 answer lists them in `written`. When another tab changed one of those settings since the check,
   the answer is 409 `SETTINGS_CHANGED` and nothing is written.
3. **Run.** The side effects run in this order: `proxy-swap`, `proxy-login`, `copilot-signin`,
   `copilot-import`, `openai-import`, then one `role-test.<engine>.<role>` per role. The guide sends the
   `network` group on its own, from **Continue** on Network (see below), so `proxy-swap` and `proxy-login` run
   then, and its final Apply starts at `copilot-signin`.

`access.copilot.enterpriseHost` is the GHE.com tenant host, only with `accountType` `ghe-com` (sent or saved). It follows the rule of Models › Providers (see [models.md](models.md#providers)); a missing or invalid host is a 400 on `access.copilot.enterpriseHost`. A change that moves Copilot to another GitHub host signs it out in the same save, so the dialog never sends one for a saved sign-in or a saved tenant, and a change that would move a stored sign-in is a 400 on `access.copilot` with `code` `COPILOT_HOST_MOVE`.

`models.askModels` is Chat's model per engine (the `askModels` setting): the guide has no Chat setting and leaves it as saved, and `null` clears it so Chat follows the Everyday tasks role again. Like a role, it may name a model this apply imports; unlike a role it is not tested (`testRoles` tests roles only).

The answer to a valid apply is 202 `{ id, written, steps: [{ id, label }] }`. Progress then arrives on the
WebSocket, one frame per step:

```json
{ "type": "setup-apply", "id": "stp_…", "result": { "id": "copilot-signin", "label": "GitHub Copilot sign-in", "state": "ok", "line": "Signed in to GitHub Copilot." } }
```

A final frame `{ "type": "setup-apply", "id": "stp_…", "done": true, "ok": true, "retry": null }` ends the
run. `GET /api/setup/apply/:id` returns the same results for polling (`done`, `ok`, `retry`, `results`)
for an hour after the run.

A result's `state` is `ok`, `failed`, `skipped` or `refused`:

- **failed**: the run stops at the first failed step. That row and the final frame carry `retry` set to the
  step's id, and every later step is `skipped`. Settings saved in phase 2 stay saved.
- **Retry**: send the same body again with `fromStep` set to that id. The steps before it are reported
  `skipped` ("Done before; not run again."). A `fromStep` that names no step in this setup is a 400 on
  `fromStep`.
- **refused**: with the credential broker on (`WORCA_BROKER_URL`), Worca does not store a provider API key
  or a Copilot sign-in. Each one becomes a `refused` row whose line points at the broker's key page, and
  nothing is stored for it. The rest of the apply still saves and runs, and a refusal never sets `retry`.

Only one apply runs at a time. A second POST while one runs answers 409 `SETUP_RUNNING` with the running
apply's `id`.

### `GET /api/setup/team`

The team setup this machine can see, in two parts:

- `file`: the [team setup file](#team-setup). `{ found: false, path }` when there is none;
  `{ found: true, ok: false, path, field, error }` when it was refused; otherwise
  `{ found: true, ok: true, path, source, warnings, hash, values, keys, unmapped }`.
- `homes`: one entry per cached team policy home that sets any team setup field:
  `{ home, hash, values, keys, unmapped }`.

`values` is the part of a `POST /api/setup/apply` body the team setup stands for (`models.modelRoles` and
`work`), with each role mapped to a model this machine can run. `keys` lists the apply-body paths the team
filled. `unmapped` lists the roles no source here offers: `{ harness, role, upstream, line }`, where `line` is
"None of your sources offer it." `hash` changes when, and only when, a team setup field changes.

`GET /api/setup/team?homes=1` answers `{ homes: [{ home, hash, keys }] }` only, where `keys` are the policy
keys present. It reads no model catalog and runs no sign-in check. The account menu uses it.

### `POST /api/setup/team/draft`

Builds a team setup draft from the saved settings and answers `{ doc, text, warnings }`. Only the model roles
and the work settings are read: never `networkProxy`, `providers` or a proxy login. A role on a model that only
this machine knows is left out with a warning, such as
"models.roles.claude.deep: my-local-model is not a model every machine knows; left out".

### Contracts for the guide

- **A new proxy must pass a test first.** Run `POST /api/proxy/test` on the new proxy upstream; that test
  records the pass. The test takes the login typed on Network as `login: { domain, user, password }`, and the
  pass counts only for that account: an apply whose `network.login` names another account (or none, against a
  saved one) is refused. Otherwise Apply answers 400 `{ field: 'network.networkProxy', code: 'UNTESTED' }` and
  saves nothing. When the proxy settings are already saved (a `proxy-swap` retry), the test is not needed
  again.
- **Network applies on Continue.** The guide posts `{ network: { networkProxy, login } }` alone when **Continue**
  leaves Network with values that differ from the saved ones, and opens Harness only once that apply
  succeeded. The proxy is then live before Models, so the Copilot calls there (`/api/providers/copilot/…`) go
  through it: a proxy turned on at runtime starts the local proxy and re-installs Worca's fetch dispatcher (D8).
  This is one of three exceptions to "nothing is saved before Apply" (the others are **Sign in with GitHub**, below,
  and the Pictures **Save** on Roles); every other group waits for Apply. The guide
  then reloads the saved values, so its final Apply carries no `network` group.
- **Sign in to Copilot before Apply.** Apply never starts the Copilot device flow. The guide runs it
  through `/api/providers/copilot/login` first, and Apply's `copilot-signin` step only checks the stored
  token. **Sign in with GitHub** first saves the plan and the GHE.com host (`PATCH /api/providers/copilot`)
  when they differ from the saved ones, because the device flow reads the saved Copilot config; the save
  stays if the guide is closed. Every save and sign-out the guide sends names the one sign-in it may drop
  (`agreedSignOut`, `null` for none), and the server refuses to drop another with 409
  `COPILOT_SIGN_IN_CHANGED`.
- A saved proxy login only works with NTLMv2. A `network.login` while the proxy login is Basic or Digest is a
  400 on `network.login`.

## The guide

`ui/public/setup-assistant/guide.mjs` builds the guide: the dialog, its state, the navigation and the flows. Each
step is painted by its own module beside it (`step-welcome.mjs`, `step-network.mjs`, `step-harness.mjs`,
`step-models.mjs` with `copilot-flow.mjs`, `step-roles.mjs`, `step-preferences.mjs`, `step-review.mjs`, and
`screen-apply.mjs` for Applying and Ready, with `pictures.mjs`); `answers.mjs` holds the pure rules (answers, gates, Review's rows and
the apply body). Every open loads the saved values first (`/api/settings`, `/api/proxy/status`, `/api/providers`,
`/api/config`) plus `GET /api/setup/detect`, `GET /api/setup/team` and `GET /api/security/posture`. Detection fills
a field only when the saved value is empty, and only on a first start.

The guide is a 920 px card. Its head holds a nav of the steps (every step can be clicked at any time; all of them are
disabled while an apply runs), the step's title, and, when your team has a recommended setup, a tag
with its notice. A title says what to do, so a step has no subtitle
and no "Step N of 7". On a first start that skips Network, the nav leaves Network out until it has been opened. The
foot holds the way out on the left (**Skip all** on a first start, else **Cancel**), and on the right the status
line, the second button, **Back** (not on Welcome) and the primary button: **Start** on Welcome, **Continue** on
Network to Preferences, **Apply** on Review (**Finish** when nothing changed). Once an answer changed, the way out
asks "Discard changes?" (Keep editing / Discard), like Escape; untouched it closes at once.

On Network to Preferences a second button appears only when it does something **Continue** does not. Both labels
put the step back to its saved values:

- **Skip step** while **Continue** is blocked; it then moves on.
- **Use saved values** when the step differs from what is saved (the rows Review marks **Changed**).
- No second button when the step is as saved and **Continue** is open.

| Step | Title | What it asks | What it writes |
|---|---|---|---|
| Welcome | Start with what’s on this machine | Nothing. One line on harness and provider, what the machine check found, the **Needs a look** list (each row with a command and **Check again**, which reads `GET /api/setup/detect?recheck=1`), and the team item ("Using your team’s setup" with **Undo**, or "Your team shares a setup" with **Use it**). When the check gave no answer: "Couldn’t check this machine" with **Check again**. | nothing |
| Network | Connect this machine to the internet | Skipped on a first start when the check found a working direct connection and no proxy in the environment (Review's **Change** still opens it). Otherwise **Direct** or **Corporate proxy**: host and port (**Auto-detect** fills them in from the system settings, see [Auto-detect](network-proxy.md#auto-detect)), login mode, account and password (NTLMv2 only), the hosts that go direct, and under **More: timeouts and local proxy port** the timeouts (filled in with their defaults) and the local proxy port. **Reset to defaults** puts the login mode, the no-proxy hosts, the local port and the timeouts back. A proxy found in `HTTPS_PROXY` on a first start shows as one "Found in your environment" line with **Change**. **Continue** saves and applies these values at once (only when they changed), with its progress inline. | `network`, on **Continue** |
| Harness | Choose the harnesses you want to use | Which harnesses to use: a card per installed harness. Its top picks it; the strip under it says **Ready** or **Not ready**, and **Runs start here**, **Start runs here** or "Not used". **How to fix** lists every harness that is not ready with its line and sign-in command. **Not on this machine** is one closed row; open, it lists the rest with their install commands. Each list has **Check again**. | `work.runEngine` |
| Models | Add models from your providers | One row per provider, with its account or address and its count ("18 models", "2 of 12 added", or **Choose models** / **Sign in** while it waits). One row is open at a time; the one that waits opens by itself. **Built in to {harness}** holds its sign-in (Claude Code: `claude`, then `/logout` and `/login`; **Check again** reads it past the cache). **Add a provider** offers the rest, for Claude Code only: **GitHub Copilot**, **OpenAI-compatible** and **Anthropic-compatible**. Copilot shows the plan (Individual, Business, Enterprise or **GHE.com tenant**, which adds a required **GHE.com host**, see [Copilot on a GHE.com tenant](#copilot-on-a-ghecom-tenant)), the device sign-in, **Use another account**, and a checklist of its models. OpenAI-compatible takes an address and a key; **Find models** lists the server's models (`GET /api/providers/openai/models`) in the same checklist. Nothing is ticked at first; Apply imports the ticked ones. Anthropic-compatible takes an address and a key. The search field covers every model of every row, and ticks work in its results. **Remove** takes a provider off again before it is saved, unless a role uses one of its models. **Keys are saved** offers the secret vault (**In files** / **In the vault**). With the credential broker on, keys and the Copilot sign-in stay on the broker's key page, and **Check again** re-checks the Copilot sign-in. | `access` |
| Roles | Choose preferred models for each job | The roles of the harness runs start on (named beside the title, with **Change**): the roles of Models › Jobs, which every step, helper job, Chat and the workspace scan follow (see [models.md](models.md#model-roles)). Three choices: **Worca’s picks** (the defaults; "Let {harness} decide" where Worca has none), **One model for everything**, and **Choose for each job** (Deep thinking, Everyday tasks, Quick jobs). The last two take a model and an effort; **Default** leaves the effort to the model. A Copilot or OpenAI-compatible model picked here is imported by Apply. One line says what the other picked harnesses use; Models › Jobs changes those, and Chat's own model. | `models` |
| Preferences | Set how you want to work | **Interface** (Simple, Advanced, Expert, and one line on what the picked one adds), **Where agents run** (Local, Docker, E2B: the default execution environment, `execEnv`; a tile that is not available here is disabled with the reason, a saved choice stays offered; in a container, the hardened box or a hosted Worca the instance's posture from `GET /api/security/posture` instead; the link **Which setup fits you?** opens [Choose a setup](choose-a-setup.md)), **Spending limits** ("No limit" with **Set a limit**, else per run, total, and when the total resets) and **AI helpers** (Smart run names: the Labs flag `smartRunNaming` with both suggestions, disabled when `WORCA_FLAGS` locks it; AI-written PR descriptions). | `work` (all but `runEngine`), `flags` (`smartRunNaming`) |
| Review | Check your choices and apply them | One row each for Network, Harness, Models, Roles and Preferences. A row that differs from the saved value carries **Changed**, a team value **Team**, and **Change** jumps back. With changed roles, "Test models after applying" sits above Apply (on by default): the tests run on Applying, once the network, sign-ins and imports are saved. A re-run lists only the changed rows, plus Network (or Models) as **Saved** once it was saved ahead of Apply. | nothing: **Apply** posts the answers |
| Applying | Applying your setup | One row per apply step, filled from the `setup-apply` frames (or the poll). | — |
| Ready | Worca is ready, Almost ready or Setup saved | See [Ready](#ready) below. | — |

**No models added yet** is not a gate: with a provider connected and nothing ticked, the status line says "No Copilot
models added yet." and **Continue** works.

**The gates.** The primary button stays disabled while its step's gate holds, and the status line beside it gives
the reason, word for word:

| Step | Reason |
|---|---|
| Network | "Test the connection to continue" (a corporate proxy without a passing test); "Type the proxy password again to retry" (a retry that needs the password) |
| Harness | "Pick a harness to go on" |
| Models | "Enter your GHE.com tenant, like acme.ghe.com"; "Switch and sign in, or cancel the switch, to continue"; "Sign in to GitHub Copilot to continue"; "Enter the server address"; "{Harness} has no models yet. Connect a provider or sign in." |

**The Network gate.** With a corporate proxy picked, **Continue** stays disabled until **Test** passes for exactly
the host, port, login mode, direct hosts and account on screen. **Test** sends the typed domain, user and
password with it, so a fresh install behind an NTLM proxy passes before anything is saved; editing any of them
needs a new test. A pass counts for 9 minutes, under the server's 10-minute window. This holds for the saved
proxy on a re-run too: **Skip step** is the way past Network without a test, and it keeps the saved values. A
result that needs a login says "Check the account and password."

**In a container.** With the egress sidecar the login lives there, not in Worca's box
([network-proxy.md → Worca in a container](network-proxy.md#worca-in-a-container)). Network works the same way.
The server forwards the Test, the settings and the login to the sidecar. The password is held in memory for
that one call. A line under the password says that the sidecar holds the login. **More: timeouts** has the timeouts
only: the sidecar has no local proxy port. "Found in your environment" never shows the sidecar itself; the
form starts with the proxy the sidecar uses. When the operator manages the login (`WORCA_EGRESS_LOGIN_FILE`),
Network shows three lines instead of the form: that the operator manages the login, who is logged in, and the
state. **Continue** needs no Test there, and the apply changes nothing on the network.

**Continue on Network.** After a passing test (or with Direct), **Continue** posts the network group alone and shows
its rows inline on Network. Harness opens only when it succeeded; the password is dropped right after the 202.
A failure stays on Network with the failed step's line and offers **Retry** from that step (asking for the
password again when the login step still has to run), **Back** or **Skip step**. An apply refused with `UNTESTED`
stays on Network too. Values that match the saved ones post nothing, so on a re-run **Continue** just moves on.
Once saved, the guide says so in one line ("The corporate proxy is saved and on."), Review lists Network as
**Saved** rather than **Changed**, and closing the guide with **Skip all** keeps it. When nothing else changed,
Review offers **Finish**.

**Re-run.** Settings › General › Setup assistant › **Run setup** opens the guide with the saved values
in every field. Only the changed groups and fields are sent, and a cleared role is sent as `null`. With nothing
changed, Review says "No changes to apply. Your current setup is kept." and offers **Finish**, which posts
nothing. A first start with nothing to change shows **Finish** too and posts nothing.

**Fix-it links.** The Network proxy card's **Fix in setup assistant** (shown while the proxy needs a login) opens
the guide on Network. The **Sign in** button of a GitHub Copilot group on Models › Catalogue (and Add model's, when
Copilot cannot list its models) opens it on Models with Copilot switched on. A fix-it run closes back to the
page it came from.

**Applying and Retry.** The first unfinished row shows a spinner with "Working…". Each finished row shows Done,
Failed, Skipped or Refused and its line. A failed step that names a retry shows **Close**, "What ran before the
failed step stays saved." and **Retry**, which resends the same answers from that step. The guide keeps no secret
after the 202. The network group normally runs from Continue on Network; when an Apply still carries it (a fix-it
run that went straight to Review), a retry at `proxy-swap` or `proxy-login` reopens Network and asks for the proxy
password again. A failed job without a retry, or a job Worca lost track of, shows **Close** and **Back to review**.
A job that finished with a refused row stops on Applying with "A refused step is not an error: the rest is saved."
and **Continue**, which opens Ready. A job that finished OK, or where only role tests failed, goes straight to
Ready.

### Ready

The last screen, after an Apply that finished or a **Finish** with nothing to apply. When the job ends, the guide
asks the app's `finishSetup()`, which posts `{ setupFinished: true }` to `/api/onboarding`, then reads
`/api/onboarding?recheck=1` (a fresh Claude sign-in). Its title and subtitle say how it went:

- **Worca is ready**: "Every model answered a test call.", or "Your setup is saved. The models were not tested."
  when no role test ran.
- **Almost ready**: "One model did not answer its test call." (or "{n} models did not answer their test calls.")
  when only role tests failed. Each role row says **Works** (it replied to a test message) or **Did not answer**; one that did not answer has
  **Try again**, which re-sends the kept answers from that role's test (`fromStep` `role-test.<engine>.<role>`),
  and **Pick another**, which opens Roles with that role's menu open.
- **Setup saved**: "Sign in to a model provider to start running." when no provider is signed in.

Below them: the run harness with its model count and sources, its roles, and a summary of the internet route, the
interface, where agents run and the spending limits. The foot holds:

- **Share as team setup** after an Apply, except on a first start that has a provider signed in; else, on a first
  start, **Open Settings**, which closes the guide and opens Settings. Other entries get no third button.
- **Back**, which reloads the saved values and returns to Review.
- **Finish**. On a first start it closes the guide and goes to Chat (`#chat`). A re-run, a fix-it run and a team
  review close in place: a re-run that applied something ends on the welcome's three doors, a fix-it run returns
  to its page, and a team review marks the notice seen.

Escape on Ready closes the guide too. `onClose(how, { applied, next, readyShown, finishing })` carries the hash to
open (`next`: `#chat` from a first start's Finish, `#settings` from Open Settings), whether a ready screen painted,
and whether `finishSetup` was still being asked. A first start shows the welcome only when no ready screen did.

### Copilot on a GHE.com tenant

**Sign in with GitHub** runs the device flow on the host picked on Models, and the code box, the link and the
waiting line name that host. The server signs in on the saved host, so the guide saves the account type and host
first, ahead of Apply, as Models › Providers does:

- A missing or invalid host shows an error on the field. Nothing is saved and no sign-in starts.
- While Copilot is signed in, a pick that moves it to another GitHub host (a plan to a tenant, a tenant to a plan,
  or one tenant to another) asks first (**Switch and sign in** / **Cancel**), because a sign-in belongs to one GitHub
  host. It asks again when another account or host is signed in by the time you answer. **Cancel** sends nothing and
  puts the saved plan and host back. **Continue** stays blocked until you answer.
- A saved host stays saved when you close the guide or skip the step. The step says so, and Review marks Models
  **Saved** when nothing else about it changed.
- Apply never signs you out. It sends no change that would move a saved sign-in or a saved tenant to another host,
  and Worca refuses one that would move a stored sign-in, such as one made in another tab meanwhile. The guide then
  reads the settings again and returns to Models.

With the credential broker on, the key page owns the sign-in and the guide shows no plan or host.

## Team setup

A team setup is a team policy document limited to the Setup fields: the model roles (`models.roles`), the
interface level, AI-written PR descriptions, Smart run names, the coding agent, Sync before run and Wait for the
network (`setup.*`), plus the spend limits (`cost.pipelineLimitUsd`, `cost.totalLimitUsd`, `cost.resetPeriod`)
and `models.hideBuiltins`. It comes from a team policy home (see [Team policy](team-policy.md#team-setup)) or
from a file.

**The file.** Worca looks for `~/.worca-cc/team-setup.json`, or the path in `WORCA_TEAM_SETUP`. A URL there is
refused: Worca reads a team setup only from a file on this machine. The file is at most 64 KB. Any other field is
dropped with a warning. Tags are dropped too: they come from the project's team policy (`runs.tagDimensions`,
`runs.enforceTags`).

**Refused files.** A team setup never carries network settings, model sources, keys, tokens or passwords. A
file that carries one, by key name or by a value that looks like a key, is refused whole, with the field named:
"A team setup never carries network settings: “networkProxy”. Remove it and try again." Welcome shows the
refusal as a **Needs a look** card, "Team setup was not used", with the reason and the file's path.

**Welcome's team item** shows only when there is a team setup to report: the file it found, or else a team policy
home that recommends one ("Your team policy recommends a setup (…)"). On a first start with a team setup it reads
"Using your team’s setup" with **Undo**, which puts back the values the team filled (and you did not change since);
**Use it** brings them back. With no team setup, the item is left out: a team setup is optional, so its absence is
not a finding. The detect answer still carries the `teamSetup` row either way.

**In the guide.** On a first start, the file's values fill only the answers that are blank, and each Review
row they filled carries a **Team** chip. A team role that no source on this machine offers shows "None of your
sources offer it." on Roles and on Review.

**The account-menu notice.** When a team policy home's Setup fields change, the account menu shows "Your team
updated the recommended setup · Review". Review lists only the rows that differ from what is saved, and nothing
changes before **Apply**. When nothing differs, Review says "Your setup already matches your team's
recommendation." and offers **Finish**. The notice hides once that review ends with Apply then
**Finish** on Ready, or with **Finish** on Review; closing the guide any other way (**Cancel**, **Skip all**) keeps it.

**Share as team setup.** After a successful Apply, **Share as team setup** downloads `team-setup.json` from
your saved settings ([`POST /api/setup/team/draft`](#post-apisetupteamdraft)). It has no network settings,
model sources or keys, and its roles name upstream models (`claude-opus-5-5`), so each machine maps them to its
own source.

**`worca setup --from FILE [--yes]`.** Applies a team setup file with one settings write. It asks one question
for each of these that the file leaves out: Interface level, Coding agent, Per-run limit ($), Total limit ($),
Reset, AI-written PR descriptions, the Deep thinking, Everyday tasks and Quick jobs models, and last Where agents
run (`local`, `docker` or `e2b`; `local` clears the default). Enter keeps the current value. A role the file names but no source here serves counts as set. Then it prints one line per changed
setting (one per changed sub-key for Sync before run, Wait for the network and Smart run names) and asks
`Apply these changes? [y/N]`; anything but yes exits 1 with "Nothing changed.". `--yes` asks nothing. A
refused file exits 2 and names the field. It never changes the network or model access: use the setup assistant
or `worca proxy` for those.
