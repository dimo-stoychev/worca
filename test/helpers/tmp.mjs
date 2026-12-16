// test/helpers/tmp.mjs
// A temp folder that is removed when the test process exits. `npm test` already gives the whole suite its own
// TMPDIR and removes it at the end (tools/test.mjs suiteTmp); this covers a file run on its own with `node --test`,
// where macOS would otherwise keep every folder in $TMPDIR for days. Use it where a test or fixture makes a folder
// and nothing else owns its cleanup. A file that fails keeps its folders, named on stderr, for a look at what the
// test left.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made = new Set();
let hooked = false;

/** mkdtempSync(join(tmpdir(), prefix)), removed with everything in it when the process exits cleanly. */
export function tmpDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.add(dir);
  if (!hooked) {
    hooked = true;
    process.once('exit', (code) => {
      if (code) { console.error(`tmpDir: kept for the failed run: ${[...made].join(' ')}`); return; }
      for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ }
    });
  }
  return dir;
}
