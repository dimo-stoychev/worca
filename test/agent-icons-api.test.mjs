// test/agent-icons-api.test.mjs — /api/agent-icons: the one installation-wide custom icon store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { checkRows } from './helpers/rows.mjs';
import { GENERAL_ICONS } from '../src/shared/graph/icon-gallery.mjs';
import { ICON_IMAGE_MAX_BYTES } from '../src/shared/graph/agent-icon.mjs';

useTempHome(after);

let srv, base, homeDir, prevHome, prevHeader, prevProxies;
const JSONH = { 'Content-Type': 'application/json' };

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-agenticons-'));
  prevHome = process.env.WORCA_HOME;
  prevHeader = process.env.WORCA_IDENTITY_HEADER;
  prevProxies = process.env.WORCA_IDENTITY_TRUSTED_PROXIES;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_IDENTITY_HEADER = 'x-test-user';
  process.env.WORCA_IDENTITY_TRUSTED_PROXIES = '127.0.0.1,::1';   // the in-process server's callers are loopback
  const mod = await import('../ui/server.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  if (prevHeader === undefined) delete process.env.WORCA_IDENTITY_HEADER; else process.env.WORCA_IDENTITY_HEADER = prevHeader;
  if (prevProxies === undefined) delete process.env.WORCA_IDENTITY_TRUSTED_PROXIES; else process.env.WORCA_IDENTITY_TRUSTED_PROXIES = prevProxies;
  await rm(homeDir, { recursive: true, force: true });
});

const as = (user) => (user ? { 'x-test-user': user } : {});
const list = async (user) => (await (await fetch(`${base}/api/agent-icons`, { headers: as(user) })).json()).icons;
const add = (body, user) => fetch(`${base}/api/agent-icons`, { method: 'POST', headers: { ...JSONH, ...as(user) }, body: JSON.stringify(body) });
const remove = (id, user) => fetch(`${base}/api/agent-icons/${encodeURIComponent(id)}`, { method: 'DELETE', headers: as(user) });

// ── fixtures: PNG / APNG builders (CRC-correct) ───────────────────────────────
const enc = (s) => new TextEncoder().encode(s);
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data = new Uint8Array(0)) => {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(enc(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const SIG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ihdr = (w = 16, h = 8) => {
  const d = new Uint8Array(13);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); d[8] = 8; d[9] = 6;
  return chunk('IHDR', d);
};
const png = (...extra) => cat(SIG, ihdr(), ...extra, chunk('IDAT', Uint8Array.from([1, 2, 3])), chunk('IEND'));
const apng = () => cat(SIG, ihdr(), chunk('acTL', new Uint8Array(8)), chunk('IDAT', Uint8Array.from([1])), chunk('IEND'));
const pngOfLength = (len) => png(chunk('tEXt', new Uint8Array(len - (png().length + 12))));
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const fileBody = (name, bytes, fileName = 'icon.png', mime = 'image/png') => ({ name, fileName, mime, dataBase64: b64(bytes) });
const markup = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${inner}</svg>`;
const ring = (r) => markup(`<circle cx="12" cy="12" r="${r}"/>`);

const refusedWith = async (res, status, code) => {
  assert.equal(res.status, status);
  const body = await res.json();
  assert.equal(body.code, code);
  assert.equal(typeof body.error, 'string');
  assert.ok(body.error.length > 0);
  assert.equal(typeof body.error, 'string', 'the body is { error, code }, not a nested object');
};

test('add: markup and file answer 201 with the entry; a missing name is refused', async () => {
  await checkRows([
    { name: 'markup -> 201, glyph entry', run: async () => {
      const r = await add({ name: 'Ring', markup: ring(7) }, 'alice');
      assert.equal(r.status, 201);
      const { icon, duplicate } = await r.json();
      assert.equal(duplicate, false);
      assert.match(icon.id, /^ci_[0-9a-f]{12}$/);
      assert.equal(icon.kind, 'glyph');
      assert.equal(icon.name, 'Ring');
      assert.equal(icon.addedBy, 'alice');
      assert.ok(icon.svg.includes('r="7"'));
    } },
    { name: 'png file -> 201, image entry with a data URL', run: async () => {
      const r = await add(fileBody('Pixel', png()), 'alice');
      assert.equal(r.status, 201);
      const { icon } = await r.json();
      assert.equal(icon.kind, 'image');
      assert.ok(icon.dataUrl.startsWith('data:image/png;base64,'));
    } },
    { name: 'a PNG named .jpg is still a PNG (the content decides)', run: async () => {
      const r = await add(fileBody('Jpgish', png(chunk('tEXt', enc('k\0v'))), 'a.jpg', 'image/jpeg'), 'alice');
      assert.equal(r.status, 201);
    } },
    { name: 'no name -> 400 NAME_REQUIRED', run: async () => refusedWith(await add({ markup: ring(3) }), 400, 'NAME_REQUIRED') },
    { name: 'blank name -> 400 NAME_REQUIRED', run: async () => refusedWith(await add({ name: '   ', markup: ring(3) }), 400, 'NAME_REQUIRED') },
  ]);
});

test('every refusal answers 400 with its code and leaves the gallery unchanged', async () => {
  const before = await list();
  const cases = [
    ['jpeg bytes -> ICON_TYPE', fileBody('x', Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]), 'a.jpg', 'image/jpeg'), 'ICON_TYPE'],
    ['a GIF named .png -> ICON_TYPE', fileBody('x', enc('GIF89a\x01\x00\x01\x00'), 'a.png', 'image/png'), 'ICON_TYPE'],
    ['102401 decoded bytes -> ICON_TOO_BIG', fileBody('x', pngOfLength(ICON_IMAGE_MAX_BYTES + 1)), 'ICON_TOO_BIG'],
    ['animated PNG -> ICON_ANIMATED', fileBody('x', apng()), 'ICON_ANIMATED'],
    ['svg with <script> -> ICON_UNSAFE', fileBody('x', enc('<svg viewBox="0 0 24 24"><script>1</script></svg>'), 'a.svg', 'image/svg+xml'), 'ICON_UNSAFE'],
    ['markup with <script> -> ICON_UNSAFE', { name: 'x', markup: markup('<script>alert(1)</script>') }, 'ICON_UNSAFE'],
    ['garbage markup -> ICON_UNREADABLE', { name: 'x', markup: 'not svg at all' }, 'ICON_UNREADABLE'],
    ['empty file -> ICON_UNREADABLE', { name: 'x', fileName: 'a.png', dataBase64: '' }, 'ICON_UNREADABLE'],
    ['bad base64 -> ICON_UNREADABLE', { name: 'x', fileName: 'a.png', dataBase64: '@@@' }, 'ICON_UNREADABLE'],
    ['neither markup nor file -> ICON_UNREADABLE', { name: 'x' }, 'ICON_UNREADABLE'],
    ['too detailed markup -> ICON_TOO_COMPLEX', { name: 'x', markup: markup(`<path d="${'M1 1L2 2'.repeat(300)}"/>`) }, 'ICON_TOO_COMPLEX'],
  ];
  await checkRows(cases.map(([name, body, code]) => ({ name, run: async () => refusedWith(await add(body), 400, code) })));
  assert.deepEqual(await list(), before);
});

test('the 100 KB cap is on the decoded length: 102400 ok, 102401 refused', async () => {
  const ok = await add(fileBody('Edge', pngOfLength(ICON_IMAGE_MAX_BYTES)));
  assert.equal(ok.status, 201);
  const big = await add(fileBody('Edge+1', pngOfLength(ICON_IMAGE_MAX_BYTES + 1)));
  await refusedWith(big, 400, 'ICON_TOO_BIG');
});

test('duplicates yield one entry: sequential, concurrent, and against general / built-in icons', async () => {
  const startCount = (await list()).length;
  const first = await (await add({ name: 'Dup', markup: ring(5) })).json();
  assert.equal(first.duplicate, false);
  const second = await add({ name: 'Other name', markup: ring(5) });
  assert.equal(second.status, 200);
  const dup = await second.json();
  assert.equal(dup.duplicate, true);
  assert.equal(dup.source, 'custom');
  assert.equal(dup.icon.id, first.icon.id);
  assert.equal(dup.icon.name, 'Dup', 'the existing name is kept');
  assert.equal((await list()).length, startCount + 1);

  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => add({ name: `Race ${i}`, markup: ring(9) })));
  const bodies = await Promise.all(results.map((r) => r.json()));
  assert.equal(bodies.filter((b) => !b.duplicate).length, 1);
  assert.equal(new Set(bodies.map((b) => b.icon.id)).size, 1);
  assert.equal((await list()).length, startCount + 2);

  const gen = GENERAL_ICONS[0];
  const g = await add({ name: 'Copy of general', markup: gen.svg });
  assert.equal(g.status, 200);
  const gb = await g.json();
  assert.equal(gb.duplicate, true);
  assert.equal(gb.source, 'general');
  assert.equal(gb.icon.id, `gen:${gen.name}`);

  const { agents } = await (await fetch(`${base}/api/agents`)).json();
  const builtin = agents.find((a) => a.origin === 'builtin' && a.icon);
  const b = await add({ name: 'Copy of built-in', markup: builtin.icon });
  assert.equal(b.status, 200);
  const bb = await b.json();
  assert.equal(bb.duplicate, true);
  assert.ok(['builtin', 'general'].includes(bb.source));
  assert.equal((await list()).length, startCount + 2, 'neither copy was stored');
});

test('everyone sees it, anyone can remove it', async () => {
  const added = await (await add({ name: 'Shared', markup: ring(11) }, 'alice')).json();
  const seen = (await list('bob')).find((i) => i.id === added.icon.id);
  assert.ok(seen);
  assert.equal(seen.addedBy, 'alice');
  const r = await remove(added.icon.id, 'bob');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { removed: true });
  assert.ok(!(await list('alice')).some((i) => i.id === added.icon.id));
});

test('remove refusals: built-in and general are 409, unknown and malformed are 404', async () => {
  await checkRows([
    { name: 'agent:* -> 409 ICON_BUILTIN', run: async () => refusedWith(await remove('agent:planner'), 409, 'ICON_BUILTIN') },
    { name: 'gen:* -> 409 ICON_BUILTIN', run: async () => refusedWith(await remove('gen:user'), 409, 'ICON_BUILTIN') },
    { name: 'unknown ci_ id -> 404 NOT_FOUND', run: async () => refusedWith(await remove('ci_000000000000'), 404, 'NOT_FOUND') },
    { name: 'malformed id -> 404', run: async () => assert.equal((await remove('nope')).status, 404) },
  ]);
});

test('removal never touches an agent that uses the icon; usedBy counts those agents', async () => {
  const entry = (await (await add({ name: 'Used', markup: ring(4) })).json()).icon;
  assert.equal((await list()).find((i) => i.id === entry.id).usedBy, 0);
  const meta = {
    metaVersion: 2, displayName: 'Icon User', description: 'uses a custom icon', color: 'green',
    runnerType: 'producer', order: 77, icon: entry.svg,
    inputs: [{ id: 'plan', type: 'md' }], outputs: [{ id: 'review', type: 'md', filename: 'icon-user.md' }],
  };
  const c = await fetch(`${base}/api/agents`, { method: 'POST', headers: JSONH, body: JSON.stringify({ meta, markdown: '# Agent: Icon User\n' }) });
  assert.equal(c.status, 201);
  assert.equal((await list()).find((i) => i.id === entry.id).usedBy, 1);

  const { userAgentsDir } = await import('../src/core/agent-registry.mjs');
  const sidecar = join(userAgentsDir(), 'iconUser.meta.json');
  const bytes = await readFile(sidecar);
  assert.equal((await remove(entry.id)).status, 200);
  assert.deepEqual(await readFile(sidecar), bytes, 'the sidecar is byte-identical');
  await fetch(`${base}/api/agents/iconUser`, { method: 'DELETE' });
});

test('a corrupt index.json reads as an empty gallery, and the next add repairs it', async () => {
  const dir = join(homeDir, '.worca-cc', 'agent-icons');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'index.json'), '{ not json');
  const r = await fetch(`${base}/api/agent-icons`);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).icons, []);
  assert.equal((await add({ name: 'After', markup: ring(2) })).status, 201);
  assert.equal((await list()).length, 1);
});
