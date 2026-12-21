// tools/kit/server.mjs — the /kit routes and the jig tag. Loaded by src/core/dev-kit.mjs when WORCA_KIT is on, and
// given what it needs: it never imports ui/server.mjs (that file awaits this one at the top level), and nothing
// here calls worcaHome() at load. The router answers GET/HEAD for a fixed set of paths; every other /kit/* is a
// 404 text/plain, and the kit files are served from a fixed allowlist, never from a path built from the request.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SHELL_CSP } from '../../src/core/index-html.mjs';
import { COMPONENTS } from './registry.mjs';
import { SPECIMENS } from './specimens.mjs';
import { renderKit, paneDocument, pageDocument } from './render.mjs';
import { PSEUDO } from './pane.mjs';
import { cssRules } from './css-rules.mjs';
import { LOOK, BOX, isLibraryFile, declarations } from './look-rules.mjs';

/** The files `/kit/<name>` serves, by name: one allowlist. A name whose file is not written yet answers 404. */
export const KIT_FILES = Object.freeze({
  'registry.mjs': 'text/javascript; charset=utf-8',
  'describe.mjs': 'text/javascript; charset=utf-8',
  'pane.mjs': 'text/javascript; charset=utf-8',
  'page.mjs': 'text/javascript; charset=utf-8',
  'jig.mjs': 'text/javascript; charset=utf-8',
  'inspect.mjs': 'text/javascript; charset=utf-8',
  'dock.mjs': 'text/javascript; charset=utf-8',
  'kit.css': 'text/css; charset=utf-8',
});

/** The jig's tag, inserted straight after `<head>`: a module placed first in <head> registers its listeners before the app's. */
export const JIG_TAG = '<script type="module" src="/kit/jig.mjs"></script>';

// The shell's policy, except that the kit's own panes may frame each other.
const KIT_CSP = SHELL_CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'");
const KIT_DIR = fileURLToPath(new URL('.', import.meta.url));
const LOOK_PROP = (name) => LOOK.test(name) || BOX.test(name);

/**
 * Every rule of feature CSS (a part outside the library files) that sets a look property: `{ rules: [{ file, line,
 * selector, media, props }] }`, `props` being `{ property: value }`. The jig lists the ones whose selector matches the element.
 */
export function outsideLook(parts) {
  const rules = [];
  for (const part of parts) {
    if (isLibraryFile(part.file)) continue;
    for (const r of cssRules(part.text, { file: part.file })) {
      const props = {};
      for (const [name, value] of declarations(r.body)) if (LOOK_PROP(name)) props[name] = value;
      if (Object.keys(props).length) rules.push({ file: part.file, line: r.line, selector: r.sel, media: r.media, props });
    }
  }
  return { rules };
}

/**
 * `{ router, withJig(html) }`. `express` makes the router; `readStyleParts()` returns the stylesheet parts of
 * /style.css as `[{ file, text }]` (file relative to the repo, as `ui/public/…`).
 */
export function createKit({ express, readStyleParts }) {
  const router = express.Router({ caseSensitive: true });
  const kitHeaders = (res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', KIT_CSP);
    res.set('X-Frame-Options', 'SAMEORIGIN');
  };
  const send = (res, type, body) => { res.set('Content-Type', type); return res.send(body); };
  const notFound = (res) => send(res.status(404), 'text/plain; charset=utf-8', 'Not found');

  router.use((req, res) => {
    kitHeaders(res);
    const get = req.method === 'GET' || req.method === 'HEAD';
    const p = req.path;
    if (!get) return notFound(res);
    if (p === '/' || p === '') return send(res, 'text/html; charset=utf-8', pageDocument({ components: COMPONENTS, specimens: SPECIMENS }));
    if (p === '/pane') {
      const theme = req.query.theme === 'dark' ? 'dark' : 'light';
      return send(res, 'text/html; charset=utf-8', paneDocument({ theme, body: renderKit({ components: COMPONENTS, specimens: SPECIMENS, pseudo: PSEUDO }) }));
    }
    if (p === '/outside-look.json') {
      try { return send(res, 'application/json; charset=utf-8', JSON.stringify(outsideLook(readStyleParts()))); }
      catch (err) { return send(res.status(500), 'text/plain; charset=utf-8', `stylesheet unavailable: ${err && err.message ? err.message : err}`); }
    }
    const name = p.slice(1);
    if (Object.hasOwn(KIT_FILES, name)) {
      let text;
      try { text = readFileSync(`${KIT_DIR}${name}`, 'utf8'); } catch { return notFound(res); }
      return send(res, KIT_FILES[name], text);
    }
    return notFound(res);
  });

  const withJig = (html) => html.replace('<head>', `<head>${JIG_TAG}`);
  return { router, withJig };
}
