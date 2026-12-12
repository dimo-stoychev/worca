// test/docs-secrets.test.mjs — docs/secrets.md covers the vault's 11 topics, the three statements the owner asked for,
// the four commands, and the pages that point to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const doc = read('docs/secrets.md');

test('one ## section per topic, the 11 topics', () => {
  const headings = doc.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
  assert.deepEqual(headings, [
    'How the vault starts', 'Backends', 'The macOS Keychain access prompt', 'Export and downgrade',
    'The one-time message', 'Terminal-only commands', 'A locked store', 'A lost key item and `worca secrets reset`',
    'What file theft does and does not cover', 'The accepted risk of an older vault file', 'The WSL2 DPAPI path',
    'The vault setting', 'With the other setups',
  ]);
  assert.match(doc, /unverified on real hardware/);
  assert.match(doc, /When the vault is on and no vault file exists, export checks the OS store for a leftover key item, bounded by\s+the store time limit/);
});

test('the three owner statements and the four commands', () => {
  const flat = doc.replace(/\s+/g, ' ');
  assert.ok(flat.includes('The migration first proves the OS store with a test record'));
  assert.ok(flat.includes('The migration never writes a secret back into a JSON file on its own'));
  assert.ok(flat.includes('The only two ways back to config-file storage are `worca secrets export` and turning the vault off in the settings file, which covers new keys only'));
  for (const c of ['worca secrets export', 'worca secrets ack', 'worca secrets status --check', 'worca secrets reset']) assert.ok(flat.includes(c), c);
});

test('secrets.md says "while the vault is in use"; storage.md, feature-flags.md and SECURITY.md link it; the flag is listed as graduated', () => {
  assert.match(doc, /While the vault is in use \(it is on, or a vault file is left from a migration\)/);
  const flags = read('docs/feature-flags.md');
  assert.match(flags, /\]\(secrets\.md\)/);
  assert.match(flags, /`secretVault` has graduated into a setting \(`secretVault\.enabled`, default on\)/);
  assert.doesNotMatch(flags, /^\| `secretVault` \|/m);
  assert.match(read('docs/storage.md'), /\]\(secrets\.md\)/);
  assert.match(read('SECURITY.md'), /\]\(docs\/secrets\.md\)/);
  for (const name of ['worca-vault.enc', 'worca-vault.key', 'worca-vault.migrate.lock', 'secrets-notice.json']) assert.ok(read('docs/storage.md').includes(name), name);
});

test('the limits of the shared settings.json and of an install with remote access are stated', () => {
  const doc = readFileSync(new URL('../docs/secrets.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.match(doc, /Another Worca home \(a second install, or `WORCA_HOME` set\) shares the file but cannot read those references/);
  assert.match(doc, /Changing the Worca root folder is refused while the current folder.s vault holds a key/);
  assert.match(doc, /An install with remote access moves nothing/);
});
