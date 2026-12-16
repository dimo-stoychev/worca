// streamHandle closes the FileHandle on every path, so garbage collection never has to: since Node 26 a handle GC
// closes is fatal (ERR_INVALID_STATE), which killed the UI server at boot when a design preview's client went away.
// Each case runs in a child with --expose-gc and forces GC after the response is gone; a leaked handle exits non-zero.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpDir } from './helpers/tmp.mjs';

const HELPER = fileURLToPath(new URL('../src/core/stream-handle.mjs', import.meta.url));

const CHILD = `
import { open } from 'node:fs/promises';
import http from 'node:http';
import { streamHandle } from ${JSON.stringify(HELPER)};
const [file, scenario] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = http.createServer(async (req, res) => {
  const fh = await open(file);
  const { size } = await fh.stat();
  // 'gone-before': the client left while the route awaited, so the response is destroyed when streaming starts.
  if (scenario === 'gone-before') await new Promise((r) => (res.destroyed ? r() : res.once('close', r)));
  streamHandle(fh, res, { start: 0, end: size - 1 });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();
for (let i = 0; i < 20; i++) {
  const req = http.get({ host: '127.0.0.1', port, path: '/' }, (res) => {
    if (scenario === 'full') res.resume();
    else res.once('data', () => req.destroy());       // 'mid-stream': gone after the first chunk
  });
  req.on('error', () => {});
  if (scenario === 'gone-before') setTimeout(() => req.destroy(), 20);
}
await wait(800);
for (let i = 0; i < 5; i++) { globalThis.gc(); await wait(60); }
server.close();
console.log('survived');
`;

for (const scenario of ['gone-before', 'mid-stream', 'full']) {
  test(`streamHandle leaves no FileHandle for GC to close (${scenario})`, () => {
    const dir = tmpDir('stream-handle-');
    try {
      const file = join(dir, 'asset.bin');
      writeFileSync(file, Buffer.alloc(8 * 1024 * 1024, 7));       // larger than the socket buffers: a real backlog
      const script = join(dir, 'child.mjs');
      writeFileSync(script, CHILD);
      const r = spawnSync(process.execPath, ['--expose-gc', script, file, scenario], { encoding: 'utf8', timeout: 30_000 });
      assert.equal(r.status, 0, `child failed:\n${r.stderr}`);
      assert.match(r.stdout, /survived/);
      assert.doesNotMatch(r.stderr, /closed during garbage collection/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
