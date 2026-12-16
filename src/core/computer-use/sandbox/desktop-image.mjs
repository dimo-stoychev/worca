// src/core/computer-use/sandbox/desktop-image.mjs
// The desktop image of an unattended computer-use session: docker/computer-use/desktop.Dockerfile at the Linux runtime
// pinned in docker/computer-use/runtime.json. One single-stage file with no context for both backends: Docker builds
// it on this machine the first time a session needs it, E2B builds it as a template (docker/computer-use/build-e2b.mjs).
// Node built-ins and docker-image.mjs's pure helpers only, like the backend's own image module.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isImageRef } from '../../exec-env/backends/docker-image.mjs';

export const DESKTOP_DOCKERFILE = new URL('../../../../docker/computer-use/desktop.Dockerfile', import.meta.url);
const RUNTIME_JSON = new URL('../../../../docker/computer-use/runtime.json', import.meta.url);
export const DESKTOP_IMAGE_REPO = 'worca-cu-desktop';
export const DESKTOP_E2B_TEMPLATE = 'worca-cu-desktop';

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const INTEGRITY_RE = /^sha512-[A-Za-z0-9+/]{86}==$/;

const readText = () => readFileSync(DESKTOP_DOCKERFILE, 'utf8');

/** The pinned Linux runtime: `{ version, integrity: { x64, arm64 } }`. Throws on a missing or malformed field. */
export function pinnedCuRuntime() {
  const bad = (field) => new Error(`docker/computer-use/runtime.json: ${field} is not pinned`);
  let j;
  try { j = JSON.parse(readFileSync(RUNTIME_JSON, 'utf8')); } catch { throw bad('version'); }
  return checkPin(j, bad);
}

function checkPin(pin, bad = (field) => new Error(`docker/computer-use/runtime.json: ${field} is not pinned`)) {
  if (typeof pin?.version !== 'string' || !SEMVER_RE.test(pin.version)) throw bad('version');
  for (const a of ['x64', 'arm64']) if (typeof pin.integrity?.[a] !== 'string' || !INTEGRITY_RE.test(pin.integrity[a])) throw bad(`integrity.${a}`);
  return { version: pin.version, integrity: { x64: pin.integrity.x64, arm64: pin.integrity.arm64 } };
}

/** The Dockerfile with its placeholders filled (throws on an unpinned runtime or an unfilled placeholder). */
export function renderDesktopDockerfile({ text = readText(), pin = pinnedCuRuntime() } = {}) {
  const p = checkPin(pin);
  const out = text
    .replaceAll('{{CU_RUNTIME_VERSION}}', p.version)
    .replaceAll('{{CU_RUNTIME_INTEGRITY_X64}}', p.integrity.x64)
    .replaceAll('{{CU_RUNTIME_INTEGRITY_ARM64}}', p.integrity.arm64);
  const left = /\{\{[A-Z0-9_]+\}\}/.exec(out);
  if (left) throw new Error(`desktop.Dockerfile: ${left[0]} is not filled`);
  return out;
}

/** What the image stands on: the runtime version and the Dockerfile's instructions (comments do not count). */
export function desktopBaseVersion({ text = readText(), pin = pinnedCuRuntime() } = {}) {
  const instructions = text.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() && !/^\s*#/.test(l)).join('\n');
  const base = createHash('sha256').update(instructions).digest('hex').slice(0, 12);
  return `cu-runtime@${checkPin(pin).version}+desktop@${base}`;
}

/** `worca-cu-desktop:<12 hex of the base version>`: an upgrade that moves the pin or the file names a new image. */
export function desktopImageName(baseVersion = desktopBaseVersion()) {
  return `${DESKTOP_IMAGE_REPO}:${createHash('sha256').update(baseVersion).digest('hex').slice(0, 12)}`;
}

/** The image (docker) or template (e2b) a session starts: an env override, else Worca's own. */
export function desktopEnvironment(kind, env = process.env) {
  if (kind === 'e2b') {
    const t = env.WORCA_E2B_CU_TEMPLATE;
    return t ? { name: t, source: 'env' } : { name: DESKTOP_E2B_TEMPLATE, source: 'default' };
  }
  const i = env.WORCA_DOCKER_CU_IMAGE;
  return isImageRef(i) ? { name: i, source: 'env' } : { name: desktopImageName(), source: 'default' };
}
