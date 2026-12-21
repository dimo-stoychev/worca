// The developer kit (/kit and ?jig=1): loaded only when WORCA_KIT is on and `kitDir/server.mjs` exists. The kit's code
// lives in tools/kit, which the package does not ship, so a published install gets null here and the server answers
// /kit like any unknown route. Names no server code and never calls worcaHome() (several suites import the server
// with no WORCA_HOME).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { envFlag } from './model-env.mjs';
import { readPartsManifest } from './public-assets.mjs';

/**
 * `{ router, withJig(html) }` of the kit, or null when `WORCA_KIT` is off (unset, "", "0", "false"; read from
 * process.env, once, by the caller at start), `kitDir/server.mjs` is missing, or loading it or building the kit throws
 * (logged once). `deps` goes to the kit's `createKit` (`{ express, readStyleParts }`).
 */
export async function loadDevKit({ kitDir, deps = {}, log = (line) => console.error(line) } = {}) {
  if (!envFlag('WORCA_KIT')) return null;
  const file = path.join(kitDir, 'server.mjs');
  if (!fs.existsSync(file)) return null;
  try {
    const mod = await import(pathToFileURL(file).href);
    return mod.createKit(deps);
  } catch (err) {
    log(`[kit] not loaded: ${err && err.message ? err.message : err}`);
    return null;
  }
}

/** The stylesheet parts of /style.css, in order, as `[{ file: 'ui/public/<part>', text }]`; [] on a tree that is not split. */
export function stylePartsOf(publicDir) {
  const manifest = readPartsManifest(publicDir);
  return (manifest ? manifest.css : []).map((rel) => ({ file: `ui/public/${rel}`, text: fs.readFileSync(path.join(publicDir, rel), 'utf8') }));
}
