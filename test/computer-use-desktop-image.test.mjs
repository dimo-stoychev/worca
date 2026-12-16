// test/computer-use-desktop-image.test.mjs — the unattended computer-use desktop image (docker/computer-use/,
// src/core/computer-use/sandbox/desktop-image.mjs): placeholders, the runtime pin, the image name and its overrides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DESKTOP_DOCKERFILE, DESKTOP_IMAGE_REPO, DESKTOP_E2B_TEMPLATE, pinnedCuRuntime, renderDesktopDockerfile,
  desktopBaseVersion, desktopImageName, desktopEnvironment } from '../src/core/computer-use/sandbox/desktop-image.mjs';

const TEXT = readFileSync(fileURLToPath(DESKTOP_DOCKERFILE), 'utf8');
const PIN = pinnedCuRuntime();

test('render fills every placeholder with the pin', () => {
  const out = renderDesktopDockerfile();
  assert.doesNotMatch(out, /\{\{/);
  assert.ok(out.includes(PIN.version) && out.includes(PIN.integrity.x64) && out.includes(PIN.integrity.arm64));
  assert.throws(() => renderDesktopDockerfile({ text: `${TEXT}\nRUN echo {{NOPE}}` }), /NOPE/);
});

test('the pin is well formed and follows the darwin runtime version', () => {
  for (const a of ['x64', 'arm64']) assert.match(PIN.integrity[a], /^sha512-[A-Za-z0-9+/]{86}==$/);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const darwin = pkg.optionalDependencies?.['@worca/computer-use-darwin-arm64'];
  if (darwin) assert.equal(PIN.version, darwin);
  else {
    const m = new URL('../src/core/computer-use/runtime-bin-manifest.json', import.meta.url);
    if (existsSync(m)) assert.equal(PIN.version, JSON.parse(readFileSync(m, 'utf8')).version);
  }
});

test('a bad runtime pin throws naming the field', () => {
  const ok = { version: '1.2.3', integrity: PIN.integrity };
  assert.throws(() => renderDesktopDockerfile({ pin: { ...ok, version: 'latest' } }), /runtime\.json: version is not pinned/);
  assert.throws(() => renderDesktopDockerfile({ pin: { ...ok, integrity: { ...PIN.integrity, arm64: 'sha512-short' } } }), /runtime\.json: integrity\.arm64 is not pinned/);
  assert.throws(() => renderDesktopDockerfile({ pin: { ...ok, integrity: { x64: PIN.integrity.x64 } } }), /integrity\.arm64 is not pinned/);
});

test('the image name follows the instructions, not the comments', () => {
  const base = desktopBaseVersion();
  assert.match(base, new RegExp(`^cu-runtime@${PIN.version.replace(/\./g, '\\.')}\\+desktop@[0-9a-f]{12}$`));
  assert.equal(desktopBaseVersion({ text: `# a comment\n${TEXT}` }), base);
  assert.notEqual(desktopBaseVersion({ text: `${TEXT}\nRUN true` }), base);
  assert.match(desktopImageName(), new RegExp(`^${DESKTOP_IMAGE_REPO}:[0-9a-f]{12}$`));
  assert.notEqual(desktopImageName(desktopBaseVersion({ text: `${TEXT}\nRUN true` })), desktopImageName());
});

test('the Dockerfile is single-stage with no build context', () => {
  const out = renderDesktopDockerfile();
  assert.doesNotMatch(out, /^\s*(COPY|ADD)\b/mi);
  assert.equal(out.split('\n').filter((l) => /^\s*FROM\b/i.test(l)).length, 1);
});

test('desktopEnvironment honours the overrides and rejects an invalid image ref', () => {
  assert.deepEqual(desktopEnvironment('docker', {}), { name: desktopImageName(), source: 'default' });
  assert.deepEqual(desktopEnvironment('docker', { WORCA_DOCKER_CU_IMAGE: 'acme/desk:1' }), { name: 'acme/desk:1', source: 'env' });
  assert.equal(desktopEnvironment('docker', { WORCA_DOCKER_CU_IMAGE: '--privileged' }).source, 'default');
  assert.deepEqual(desktopEnvironment('e2b', {}), { name: DESKTOP_E2B_TEMPLATE, source: 'default' });
  assert.deepEqual(desktopEnvironment('e2b', { WORCA_E2B_CU_TEMPLATE: 'mine' }), { name: 'mine', source: 'env' });
});

test('the image creates the runtime dir for uid 1000 and the app map the runtime reads', () => {
  const out = renderDesktopDockerfile();
  assert.match(out, /install -d -o user -g user -m 0755 \/run\/worca-cu/);
  assert.match(out, /\/opt\/worca-cu\/apps\.json/);
  assert.match(out, /"chromium":"\/usr\/bin\/chromium"/);
});
