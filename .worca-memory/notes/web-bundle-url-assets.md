---
name: web-bundle-url-assets
description: Read before importing any asset with Vite `?url` in web/ (workers, worklets, wasm, models) or wiring a library that takes asset folders.
paths: web/**
updated: 2026-12-15T12:49:21.995Z
author: Denislav Prinov
---

**A plain `?url` import can be inlined as a `data:` url in the build, and the shell CSP refuses it.** Vite inlines
any asset under `build.assetsInlineLimit` (4 KB). On 2026-12-15 the vad-web worklet (`vad.worklet.bundle.min.js`) came
out as `data:text/javascript;base64,...`. The shell CSP (`script-src 'self' 'wasm-unsafe-eval'`, `src/core/index-html.mjs`
`SHELL_CSP`) refuses a worker or worklet module from `data:`. Vitest and the dev server serve assets unbuilt and never
inline, so every jsdom test stays green.
- Import such assets as `?url&no-inline` (`vite/client` types it). Unbuilt, the url keeps a `?no-inline` query.
- Pin it with a source scan (`test/web-vendor.test.mjs` "the voice assets are never inlined").
- Prove it with a scratch build: call `build()` from `node_modules/vite/dist/node/index.js` with the aliases from
  `web/vite.config.ts`, the module as `rollupOptions.input`, and `outDir` in the run's scratch folder. Then grep the
  chunk for `data:`. `npm run build:web` only reaches what `boot.tsx` imports.

**Emitted assets have hashed names** (`/web/assets/<name>-<hash>.<ext>`). A library that takes a FOLDER and appends
fixed file names cannot find them:
- onnxruntime-web `env.wasm.wasmPaths` takes the file form `{ mjs, wasm }` instead.
- vad-web 0.0.31 overwrites `wasmPaths` inside `MicVAD.new`, so set it in `ortConfig`.
- vad-web's `baseAssetPath + <name>` works with `<asset url>#`: the fixed name lands in the fragment.
  `web/src/vendor/voice.ts` shows the pattern.
