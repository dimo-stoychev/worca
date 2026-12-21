// tools/kit/jig.mjs — the one module `?jig=1` adds to the shell (src/core/dev-kit.mjs withJig puts its tag first in
// <head>). It runs before /app.js does, and everything it needs to run first happens here, synchronously: no top-level
// await, so its capture listeners sit ahead of the app's. The other kit files are imported by absolute URL
// (/kit/…, the fixed allowlist of tools/kit/server.mjs); the outside rules are fetched later, when the inspector first arms.
import { describe } from '/kit/describe.mjs';
import { COMPONENTS } from '/kit/registry.mjs';
import { createInspector } from '/kit/inspect.mjs';
import { createDock } from '/kit/dock.mjs';

const loadRules = () => fetch('/kit/outside-look.json', { cache: 'no-store' }).then((r) => {
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}).then((j) => j.rules);

createInspector({ win: window, describe, components: COMPONENTS, loadRules });
createDock({ win: window });
