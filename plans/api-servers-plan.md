# API servers: implementation plan

Connect a REST API to worca's agents without writing an MCP server. An `api` server is a definition in the MCP
registry (base URL, sign-in, the calls agents may use); worca runs it through one built-in stdio program, the
**API bridge**. Everything after the definition is the registry as it is: sets, secrets per set, Test, copy names,
deny rules in pipelines, every engine.

Proposal and mockups: [API servers](https://claude.ai/artifact/JG9rzUzutrCessVyztduFt) (19 Nov 2026).

## Decisions

| Question | Decision |
| --- | --- |
| Where | Upstream `dev`, behind a feature flag once there is UI |
| Bridge | Worca's own (`src/core/mcp/api-bridge.mjs`), no new dependency |
| Sign-in in Phase 1 | Bearer, API key (header or query), basic; OAuth client credentials added after review (the bridge fetches and renews the token) |
| Tools that change data | Allowed, unticked by default in the wizard, `destructiveHint` set |
| A tool that failed its test | Saved with `off: true` in the definition |
| Tool limit | 40 hard (validator), a warning from 15 (wizard) |
| Who may define one | Manual servers only; plugins and team policy later, under a plugin API of their own |

## How a spawn starts an API server

1. Every resolve (`resolveRegistry`) and every Test (`viewContext`) writes the definition file of each `api` server
   in its catalog: `<WORCA_HOME>/mcp-api/<digest>.json`, the definition's canonical JSON named by `defDigest`
   (`src/core/mcp/api-defs.mjs`). A definition holds no secret.
2. `materializeCopy` resolves the fields and runs the http branch's URL and header checks unchanged.
3. It returns a launcher stdio entry:
   `node launch.mjs --copy <name> --env WORCA_API_URL,WORCA_API_H0,… -- node api-bridge.mjs --def <file> --digest <sha>`.
   The base URL and each header (`Name: value`) are declared env; secrets are `${MCPSECRET_…}` refs, never argv.
4. The launcher hands the bridge only the keep-list and its declared env, as for every stdio copy; on Codex
   `scopeLauncherEnv` prefixes it per copy.
5. The bridge checks the file against the digest, serves `tools/list` from it, and makes one HTTP request per
   `tools/call`.

Why a file: Windows caps a process's environment at 32,767 characters and Codex shares one environment between
all servers. Why `mcp-api/` beside `mcp/`: under agent isolation stdio servers run as the agent user, who may
traverse worca's home but never read `mcp/` (secrets.json); `mcp-api/` alone joins the shared group, read-only
(0710 folder, 0640 files), as plugin code does.

## The definition

An `api` definition is an http definition plus `tools`. The sign-in is `headers` and `url` as hand-added http
servers already write it, so every secret-placement rule applies unchanged:

- Bearer: `headers: { "Authorization": { "field": "token", "prefix": "Bearer " } }`
- API key header: `headers: { "X-API-Key": { "field": "key" } }`
- API key query: `url: ["https://h/api?api_key=", { "field": "key" }]`
- Basic: `basic: { "user": { "field": "username" }, "password": { "field": "password" } }`; the bridge sends `Authorization: Basic <base64 of user:password>` (changed after review: nobody types base64)

```json
{
  "type": "api",
  "description": "Test lab booking",
  "url": [{ "field": "host", "prefix": "https://" }, "/api/v2"],
  "headers": { "Authorization": { "field": "token", "prefix": "Bearer " } },
  "fields": [
    { "key": "host", "label": "Lab host", "required": true },
    { "key": "token", "label": "Bearer token", "secret": true, "required": true }
  ],
  "tools": [{
    "name": "find_bookings",
    "description": "Find bookings of a test bench in a period.",
    "method": "GET",
    "path": "/bookings",
    "input": { "bench": { "type": "string", "in": "query", "required": true } },
    "keep": ["id", "bench", "start", "end", "owner.name"],
    "changesData": false
  }]
}
```

Rules (`src/core/mcp/api-definition.mjs`): 1–40 tools; names `^[a-z][a-z0-9_]{0,47}$`, unique; a description of at
most 1,024 characters; methods GET, POST, PUT, PATCH, DELETE, HEAD; a path starting with `/`, no `?`, `#` or dot
segments, every `{name}` an input `"in": "path"` and back; at most 50 inputs (`in`: path, query, header, body;
default query for GET, HEAD and DELETE, else body); no header input that replaces the definition's headers,
`Authorization`, `Cookie` or `Content-Type`; at most 50 `keep` paths; `changesData` defaults to false for GET and
HEAD only; at least one tool on; the whole definition at most 64 KB. The literal secret screen reads tool
descriptions, paths, defaults and enums.

## The bridge

- Newline-delimited JSON-RPC, no SDK (the `mock-connector.mjs` pattern).
- `tools/list`: the tools that are not off; JSON Schema from `input` (`additionalProperties: false`); annotations
  `readOnlyHint`/`destructiveHint` from `changesData`, `openWorldHint: true`.
- Requests: path inputs through `encodeURIComponent` (`.` and `..` refused); query lists repeat the key; body inputs
  as one JSON object (a lone object input named `body` is the whole body); the base URL's own query kept.
- 30 s per call; redirects followed only on the same origin, at most 3, so the sign-in never leaves the API's host.
- Responses: at most 2 MB read; JSON trimmed by `keep` (a lone `data`/`items`/`results`… list unwrapped); at most
  32 KB to the model, with a note when cut. Non-2xx is `isError` with the status and a 500-character excerpt.
- Every text that leaves the bridge has the header values and the base URL's query values replaced by `••••`.
- `useEnvProxy()` at start: corporate proxies and a hosted instance's egress policy apply.

## Pull requests

1. **`api` type, definition files and the bridge** (this PR). Backend only: `api-definition.mjs`, `api-trim.mjs`,
   `api-defs.mjs`, `api-bridge.mjs`; the `api` branch of `materializeCopy`; chat refuses to add or edit an API server
   (it sees no tools) and the Edit definition form refuses one (it would drop the tools). Done when a hand-written
   definition (`POST /api/mcp/servers`) passes Test and an agent calls it.
2. **Import from OpenAPI 3, Swagger 2 and curl.** `src/core/mcp/api-import.mjs`, `api-curl.mjs`,
   `POST /api/mcp/api/import` (file, link, curl) returning operations and a draft definition. `$ref` resolution
   local only, depth and cycle limits, 5 MB and 2,000 operations; read-only operations pre-picked.
   The route sits behind the `apiServers` flag (experimental, off) from this PR on; a URL is fetched only for a person
   (https, or http to this machine; 20 s, 5 MB, 3 redirects, no credentials).
3. **Connect an API wizard** (screens 1–4 of the proposal), behind a feature flag: the button and API badge on
   Connectors › Servers, the three steps, a token meter, `probe` with one `tools/call` and
   `POST /api/mcp/sets/:id/members/:serverId/call` for per-tool tests.
4. **Docs and the flag on**: an "API servers" section in `docs/mcp-servers.md`.

Later: Chat drafts API servers (a spec-reading chat tool, `propose_mcp_change` for `api`); code tools on the Scripts
runtime; Export as plugin with `mcpServers` accepting `type: "api"` under a new plugin API.

## Risks

- **Write tools in Chat.** Chat has no guardrails, for every MCP server: a registry-wide per-tool filter is tracked
  separately. Here, write tools start off and carry `destructiveHint`.
- **Specs that lie or do not import cleanly.** Per-tool tests, failing tools saved off; the importer reports what it
  skipped.
- **Sign-in methods outside Phase 1** (mTLS, NTLM, Kerberos, interactive OAuth): out of scope, stated in the docs.
- **Hosted instances** usually cannot reach company-internal APIs; the feature mostly serves local and on-prem
  installs.
