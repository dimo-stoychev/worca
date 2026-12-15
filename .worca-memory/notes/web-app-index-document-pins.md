---
name: web-app-index-document-pins
description: Traps when a plan puts the Vite web app (web/) into the legacy shell's index document or swaps the served document; checked at 3f21a02f5 (2026-12-15)
paths: src/core/read-index-html.mjs, src/core/index-html.mjs, web/vite.config.ts, test/web-build.test.mjs, test/ui-index-theme.test.mjs
updated: 2026-12-15T12:06:55.981Z
author: Denislav Prinov
---
**`readIndexHtml()` is the document every jsdom test boots.** `src/core/read-index-html.mjs:10` returns the raw parts
assembly (no option but `publicDir`); `test/helpers/shared-app-boot.mjs:211`, `run-page-boot.mjs:22`,
`chat-panel-boot.mjs:29` and `test/ui-index-theme.test.mjs` call it directly (208 test files import it). A plan that
makes it prefer `web/dist/index.html` "when the dist exists" breaks every app boot the moment CI builds the dist. Keep it
on the legacy assembly while `ui/public` exists; serve the React document through a separate reader that `sendIndex`
(`ui/server.mjs:2323`) picks.

**Pins that go red when the Vite config or the `<html>` tag changes** (a refine cycle found both unnamed):
- `test/web-build.test.mjs:20` deep-equals `Object.keys(server.proxy).sort()` to exactly `/api, /src/shared,
  /style.css, /vendor, /ws` and `rollupOptions.input` keys to `['boot']`; `:35` requires exact versions for every web
  devDependency and `files` to hold `web/dist/`.
- `test/ui-index-theme.test.mjs:72` matches the live `<html>` tag against a regex allowing only `data-level`,
  `data-flags`, `data-git` after `data-theme`; `:32-41` requires every `<script>` to have `src="/…"` and an empty body
  (Vite's `<script type="module" crossorigin src="/web/assets/…">` passes; any inline script fails).

**Vite facts (8.4.x, plugin-react 6.3.1, react-dom 19.3.1):** the root is the repo root (`web/vite.config.ts`), so an
HTML entry `web/index.html` is written to `web/dist/web/index.html` (rename it in `generateBundle`); a plugin-emitted
asset is keyed in the manifest by `originalFileNames[0]`, else `_<basename>`; lazy-chunk CSS is injected as a
`<link rel="stylesheet">` by `__vitePreload` (CSP-safe), but the entry's own `css[]` must be linked by the server;
`createRoot(el).render()` empties `el` on first commit with no warning. TypeScript 7.0.2 has no `baseUrl` (TS5102):
`paths` are relative to the tsconfig. Node strip-only mode refuses `enum`, parameter properties and runtime namespaces,
resolves no alias, no extensionless path and no `.tsx`.

**Page entry functions are not only called from `showView`.** WS handlers in `ui/public/app.js` call them gated on
`currentView()` (`loadStatsView` `:1855`/`:1928`, `loadTeamMetricsView` `:2047`, `loadTeamPolicyView` `:2067`), and
`showView` has ~20 hash-less callers. A React takeover of a page must guard those callers too, or a `*-changed` frame
repaints legacy DOM into the React-owned section.
