#!/usr/bin/env node
// docker/computer-use/build-e2b.mjs
// Build worca's computer-use desktop E2B template (docker/computer-use/desktop.Dockerfile) through the E2B API.
// Needs the optional `e2b` package and a reachable E2B API — never run by tests or CI. Not shipped in the package.
//
//   E2B_API_KEY=… npm run e2b:build-desktop -- [--name worca-cu-desktop] [--cpu 2] [--memory-mb 4096] [--no-cache]
import { pathToFileURL } from 'node:url';
import { renderDesktopDockerfile, pinnedCuRuntime, DESKTOP_E2B_TEMPLATE } from '../../src/core/computer-use/sandbox/desktop-image.mjs';

export function parseArgs(argv) {
  const o = { name: DESKTOP_E2B_TEMPLATE, cpuCount: 2, memoryMB: 4096, skipCache: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; const v = () => argv[++i];
    if (a === '--name') o.name = v();
    else if (a === '--cpu') o.cpuCount = Number(v());
    else if (a === '--memory-mb') o.memoryMB = Number(v());
    else if (a === '--no-cache') o.skipCache = true;
    else throw new Error(`e2b:build-desktop: unknown option ${a}`);
  }
  if (!Number.isInteger(o.cpuCount) || o.cpuCount < 1) throw new Error('e2b:build-desktop: --cpu must be a positive integer');
  if (!Number.isInteger(o.memoryMB) || o.memoryMB % 2) throw new Error('e2b:build-desktop: --memory-mb must be an even integer');
  return o;
}

export async function buildTemplate({ sdk, name, cpuCount, memoryMB, skipCache = false, conn, log = console.log }) {
  const { Template, defaultBuildLogger } = sdk;
  const tpl = Template().fromDockerfile(renderDesktopDockerfile());
  return Template.build(tpl, name, { ...conn, cpuCount, memoryMB, skipCache,
    onBuildLogs: defaultBuildLogger ? defaultBuildLogger() : (e) => log(String(e?.message ?? e)) });
}

async function main() {
  let o; try { o = parseArgs(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exit(2); }
  if (!process.env.E2B_API_KEY) { console.error('e2b:build-desktop: E2B_API_KEY is not set'); process.exit(2); }
  let sdk; try { sdk = await import('e2b'); } catch { console.error('e2b:build-desktop: the optional "e2b" package is missing (npm install e2b@2.67.1)'); process.exit(1); }
  const conn = { apiKey: process.env.E2B_API_KEY, ...(process.env.E2B_API_URL ? { apiUrl: process.env.E2B_API_URL } : {}) };
  console.log(`e2b:build-desktop: ${o.name} (cu-runtime@${pinnedCuRuntime().version}, ${o.cpuCount} vCPU, ${o.memoryMB} MB) via ${conn.apiUrl || 'E2B Cloud'}`);
  const info = await buildTemplate({ sdk, ...o, conn });
  console.log(`e2b:build-desktop: done — template ${info.name || o.name} (${info.templateId}, build ${info.buildId})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((err) => { console.error(`e2b:build-desktop: ${err?.message || err}`); process.exit(1); });
