// The project's own description of how to build and start its app for the Evidence job.
// Read from the base branch (never the PR head), like the gate's criteria.
import { readBaseFile } from '../../gate/criteria.mjs';

const MAX_BYTES = 256 * 1024;
const PATH_RE = /^[A-Za-z0-9/#?=&._-]{0,200}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function unknownKeys(obj, allowed, where, errors) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) errors.push(`${where}: unknown key "${k}"`);
}

function checkPath(p, where, errors) {
  if (typeof p !== 'string' || !PATH_RE.test(p)) errors.push(`${where}: must match ${PATH_RE}`);
}

function checkMs(v, where, errors) {
  if (!Number.isInteger(v) || v < 1) errors.push(`${where}: must be a positive integer`);
}

function checkRoutePaths(list, where, errors) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 20) { errors.push(`${where}: must list 1 to 20 paths`); return; }
  list.forEach((p, i) => checkPath(p, `${where}[${i}]`, errors));
}

export function validateEvidenceConfig(obj) {
  const errors = [];
  if (!isObj(obj)) return { ok: false, errors: ['evidence.json must be an object'] };
  unknownKeys(obj, ['version', 'setup', 'start', 'url', 'readyPath', 'timeouts', 'routes', 'allowStatus', 'functional', 'nonfunctional', 'performance'], 'evidence.json', errors);
  if (obj.version !== 1) errors.push('version: must be 1');
  const setup = obj.setup ?? '';
  if (typeof setup !== 'string') errors.push('setup: must be a string');
  if (typeof obj.start !== 'string' || !obj.start.trim()) errors.push('start: a command is required');
  const url = obj.url ?? 'http://127.0.0.1:{port}/';
  if (typeof url !== 'string') errors.push('url: must be a string');
  else {
    let host = null;
    try { host = new URL(url.replace('{port}', '1')).hostname; } catch { /* reported below */ }
    if (host !== '127.0.0.1' && host !== 'localhost') errors.push('url: the host must be 127.0.0.1 or localhost');
  }
  const readyPath = obj.readyPath ?? '/';
  checkPath(readyPath, 'readyPath', errors);

  const t = obj.timeouts ?? {};
  const timeouts = { setupMs: 600000, readyMs: 60000, checksMs: 600000 };
  if (!isObj(t)) errors.push('timeouts: must be an object');
  else {
    unknownKeys(t, Object.keys(timeouts), 'timeouts', errors);
    for (const k of Object.keys(timeouts)) {
      if (t[k] !== undefined) { checkMs(t[k], `timeouts.${k}`, errors); timeouts[k] = t[k]; }
    }
  }

  let routes = [];
  if (!Array.isArray(obj.routes) || obj.routes.length < 1 || obj.routes.length > 20) errors.push('routes: must list 1 to 20 entries');
  else {
    routes = obj.routes.map((r, i) => {
      if (!isObj(r)) { errors.push(`routes[${i}]: must be an object`); return r; }
      unknownKeys(r, ['path', 'selector', 'name'], `routes[${i}]`, errors);
      checkPath(r.path, `routes[${i}].path`, errors);
      if (r.selector !== undefined && typeof r.selector !== 'string') errors.push(`routes[${i}].selector: must be a string`);
      if (r.name !== undefined && (typeof r.name !== 'string' || !r.name.trim())) errors.push(`routes[${i}].name: must be a non-empty string`);
      return { ...r, selector: r.selector ?? 'body' };
    });
  }

  const allowStatus = obj.allowStatus ?? [];
  if (!Array.isArray(allowStatus)) errors.push('allowStatus: must be a list');
  else allowStatus.forEach((a, i) => {
    if (!isObj(a)) { errors.push(`allowStatus[${i}]: must be an object`); return; }
    unknownKeys(a, ['method', 'pathPattern', 'status'], `allowStatus[${i}]`, errors);
    if (a.method !== undefined && typeof a.method !== 'string') errors.push(`allowStatus[${i}].method: must be a string`);
    if (typeof a.pathPattern !== 'string') errors.push(`allowStatus[${i}].pathPattern: must be a string`);
    else { try { new RegExp(a.pathPattern); } catch { errors.push(`allowStatus[${i}].pathPattern: not a valid pattern`); } }
    if (!Number.isInteger(a.status)) errors.push(`allowStatus[${i}].status: must be an integer`);
  });

  const functional = obj.functional ?? {};
  if (!isObj(functional)) errors.push('functional: must be an object');
  else {
    unknownKeys(functional, ['command'], 'functional', errors);
    if (functional.command !== undefined && typeof functional.command !== 'string') errors.push('functional.command: must be a string');
  }

  const firstRoute = routes[0] && typeof routes[0].path === 'string' ? routes[0].path : '/';
  const secondRoute = routes.slice(0, 2).map((r) => r && r.path).filter((p) => typeof p === 'string');

  const nf = obj.nonfunctional ?? {};
  const nonfunctional = { enabled: true, routes: [firstRoute], widths: [1280, 375] };
  if (!isObj(nf)) errors.push('nonfunctional: must be an object');
  else {
    unknownKeys(nf, ['enabled', 'routes', 'widths'], 'nonfunctional', errors);
    if (nf.enabled !== undefined) { if (typeof nf.enabled !== 'boolean') errors.push('nonfunctional.enabled: must be a boolean'); else nonfunctional.enabled = nf.enabled; }
    if (nf.routes !== undefined) { checkRoutePaths(nf.routes, 'nonfunctional.routes', errors); nonfunctional.routes = nf.routes; }
    if (nf.widths !== undefined) {
      if (!Array.isArray(nf.widths) || nf.widths.length < 1 || nf.widths.length > 6 || new Set(nf.widths).size !== nf.widths.length || nf.widths.some((w) => !Number.isInteger(w) || w < 200 || w > 4000)) errors.push('nonfunctional.widths: 1 to 6 distinct integers between 200 and 4000');
      else nonfunctional.widths = nf.widths;
    }
  }

  const pf = obj.performance ?? {};
  const performance = { enabled: true, routes: secondRoute.length ? secondRoute : [firstRoute], reps: 3, compareBase: false };
  if (!isObj(pf)) errors.push('performance: must be an object');
  else {
    unknownKeys(pf, ['enabled', 'routes', 'reps', 'compareBase'], 'performance', errors);
    if (pf.enabled !== undefined) { if (typeof pf.enabled !== 'boolean') errors.push('performance.enabled: must be a boolean'); else performance.enabled = pf.enabled; }
    if (pf.routes !== undefined) { checkRoutePaths(pf.routes, 'performance.routes', errors); performance.routes = pf.routes; }
    if (pf.reps !== undefined) { if (!Number.isInteger(pf.reps) || pf.reps < 1 || pf.reps > 10) errors.push('performance.reps: an integer from 1 to 10'); else performance.reps = pf.reps; }
    if (pf.compareBase !== undefined) { if (typeof pf.compareBase !== 'boolean') errors.push('performance.compareBase: must be a boolean'); else performance.compareBase = pf.compareBase; }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { version: 1, setup, start: obj.start, url, readyPath, timeouts, routes, allowStatus, functional, nonfunctional, performance },
  };
}

// { config } | { missing: true } | { invalid: reason }. Reads <criteriaDir>/evidence.json on `base`.
export function loadEvidenceConfig({ cwd, base, criteriaDir, exec = readBaseFile }) {
  const folder = String(criteriaDir || '').replace(/^(?:\.\/)+/, '').replace(/\/+/g, '/').replace(/\/+$/, '');
  if (!folder || folder.startsWith('/') || folder.startsWith('-') || folder.includes('\\') || folder.split('/').some((s) => s === '..' || s === '.')) {
    return { invalid: 'criteria folder must be a relative folder inside the repository' };
  }
  const path = `${folder}/evidence.json`;
  let text;
  try {
    text = exec({ cwd, base, path });
  } catch (err) {
    return { invalid: `${path} on ${base} could not be read (${err.message})` };
  }
  if (text === null || text === undefined) return { missing: true };
  if (Buffer.byteLength(text) > MAX_BYTES) return { invalid: `${path} is larger than 256 KiB` };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { invalid: `${path} is not valid JSON: ${err.message}` };
  }
  const r = validateEvidenceConfig(parsed);
  if (!r.ok) return { invalid: `${path} is not valid: ${r.errors[0]}` };
  return { config: r.value };
}
