#!/usr/bin/env node
// Loopback server for the spike fixture page: GET / serves targets.html, POST /hit appends one JSON line to
// out/hits.jsonl. Bound to 127.0.0.1 only. `node fixtures/serve.mjs [--port N]` (default 8765).
import { createServer } from 'node:http';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'out');

export function startServe({ port = 8765, outDir = OUT } = {}) {
  mkdirSync(outDir, { recursive: true });
  const page = readFileSync(join(HERE, 'targets.html'));
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/hit') {
      let body = '';
      req.on('data', (c) => { if (body.length < 4096) body += c; });
      req.on('end', () => {
        try { appendFileSync(join(outDir, 'hits.jsonl'), `${JSON.stringify({ ...JSON.parse(body), recvAt: Date.now() })}\n`); } catch { /* malformed beacon: drop */ }
        res.writeHead(204).end();
      });
      return;
    }
    if (req.method === 'GET' && (req.url === '/' || req.url === '/targets.html')) { res.writeHead(200, { 'content-type': 'text/html' }).end(page); return; }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port');
  const server = await startServe({ port: i > 0 ? Number(process.argv[i + 1]) : 8765 });
  console.log(`spike fixture on http://127.0.0.1:${server.address().port}/ -> out/hits.jsonl`);
}
