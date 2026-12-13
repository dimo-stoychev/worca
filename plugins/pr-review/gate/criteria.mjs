import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { globToRegExp } from './glob.mjs';

export const CRITERIA_FILES = ['gate.json', 'areas.json', 'tripwires.json'];
export const DEFAULTS_DIR = fileURLToPath(new URL('../criteria/', import.meta.url));

const MAX_BYTES = 256 * 1024;
const MAX_PATTERN = 500;
const LENSES = ['security', 'core', 'tests', 'design', 'gates'];
const ROLES = ['security', 'core', 'tests', 'design'];
const FLAGS = new Set(['i', 'm', 's', 'u']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;

function unknownKeys(o, allowed, where, errors) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${where}unknown key "${k}"`);
}

function globList(v, label, errors) {
  if (!Array.isArray(v) || !v.every(isStr)) {
    errors.push(`${label} must be a list of globs`);
    return;
  }
  for (const g of v) {
    try {
      globToRegExp(g);
    } catch {
      errors.push(`${label}: "${g}" is not a valid glob`);
    }
  }
}

function compile(source, flags, label, errors) {
  if (typeof source !== 'string' || !source) {
    errors.push(`${label} must be a non-empty regular expression`);
    return null;
  }
  if (source.length > MAX_PATTERN) {
    errors.push(`${label} is longer than ${MAX_PATTERN} characters`);
    return null;
  }
  try {
    return new RegExp(source, flags);
  } catch {
    errors.push(`${label} is not a valid regular expression`);
    return null;
  }
}

function checkGate(o, e) {
  unknownKeys(o, ['version', 'skip', 'size', 'liveCheck', 'reviewers', 'questions'], '', e);
  const { skip, size, liveCheck, reviewers, questions } = o;
  if (!isObj(skip)) e.push('"skip" is required');
  else {
    unknownKeys(skip, ['docsOnly', 'paths', 'maxChangedLines'], 'skip: ', e);
    if (typeof skip.docsOnly !== 'boolean') e.push('skip: "docsOnly" must be true or false');
    globList(skip.paths, 'skip: "paths"', e);
    if (!Number.isInteger(skip.maxChangedLines) || skip.maxChangedLines < 0) e.push('skip: "maxChangedLines" must be a whole number, 0 or more');
  }
  if (!isObj(size)) e.push('"size" is required');
  else {
    unknownKeys(size, ['ignore', 'bands'], 'size: ', e);
    globList(size.ignore, 'size: "ignore"', e);
    if (!Array.isArray(size.bands) || size.bands.length === 0) e.push('size: "bands" must be a non-empty list');
    else {
      let prev = 0;
      size.bands.forEach((b, i) => {
        const last = i === size.bands.length - 1;
        const at = `size: band ${i + 1}`;
        if (!isObj(b) || !isStr(b.name)) return e.push(`${at}: "name" is required`);
        unknownKeys(b, ['name', 'max'], `${at}: `, e);
        if (last) {
          if ('max' in b) e.push(`${at}: the last band has no "max"`);
        } else if (!Number.isFinite(b.max) || b.max <= prev) e.push(`${at}: "max" must be a number above the previous band`);
        else prev = b.max;
      });
    }
  }
  if (!isObj(liveCheck)) e.push('"liveCheck" is required');
  else {
    unknownKeys(liveCheck, ['paths', 'ignore'], 'liveCheck: ', e);
    globList(liveCheck.paths, 'liveCheck: "paths"', e);
    globList(liveCheck.ignore, 'liveCheck: "ignore"', e);
  }
  if (!isObj(reviewers)) e.push('"reviewers" is required');
  else {
    unknownKeys(reviewers, ROLES, 'reviewers: ', e);
    for (const [role, r] of Object.entries(reviewers)) {
      if (!ROLES.includes(role)) continue;
      if (!isObj(r)) {
        e.push(`reviewers: "${role}" must be an object`);
        continue;
      }
      unknownKeys(r, ['always', 'paths'], `reviewers: ${role}: `, e);
      if ('always' in r && typeof r.always !== 'boolean') e.push(`reviewers: ${role}: "always" must be true or false`);
      if ('paths' in r) globList(r.paths, `reviewers: ${role}: "paths"`, e);
    }
  }
  if (!Array.isArray(questions)) e.push('"questions" must be a list');
  else {
    questions.forEach((q, i) => {
      const at = `question ${i + 1}${isObj(q) && q.id ? ` ("${q.id}")` : ''}`;
      if (!isObj(q)) return e.push(`${at}: must be an object`);
      unknownKeys(q, ['id', 'lens', 'when', 'unless', 'text'], `${at}: `, e);
      if (!isStr(q.id)) e.push(`${at}: "id" is required`);
      else if (questions.slice(0, i).some((x) => isObj(x) && x.id === q.id)) e.push(`${at}: "id" is used twice`);
      if (!LENSES.includes(q.lens)) e.push(`${at}: "lens" must be one of ${LENSES.join(', ')}`);
      if (!isStr(q.text)) e.push(`${at}: "text" is required`);
      globList(q.when, `${at}: "when"`, e);
      if ('unless' in q) globList(q.unless, `${at}: "unless"`, e);
    });
  }
}

function checkAreas(o, e) {
  unknownKeys(o, ['version', 'areas', 'sensitive'], '', e);
  if (!Array.isArray(o.areas)) e.push('"areas" must be a list');
  else {
    o.areas.forEach((a, i) => {
      const at = `area ${i + 1}${isObj(a) && a.id ? ` ("${a.id}")` : ''}`;
      if (!isObj(a)) return e.push(`${at}: must be an object`);
      unknownKeys(a, ['id', 'paths'], `${at}: `, e);
      if (!isStr(a.id)) e.push(`${at}: "id" is required`);
      else if (a.id === 'code') e.push(`${at}: "code" is the name for files no area claims`);
      else if (o.areas.slice(0, i).some((x) => isObj(x) && x.id === a.id)) e.push(`${at}: "id" is used twice`);
      globList(a.paths, `${at}: "paths"`, e);
    });
    for (const need of ['docs', 'tests']) {
      if (!o.areas.some((a) => isObj(a) && a.id === need)) e.push(`the "${need}" area is required`);
    }
  }
  if (!Array.isArray(o.sensitive)) e.push('"sensitive" must be a list');
  else {
    o.sensitive.forEach((s, i) => {
      const at = `sensitive ${i + 1}`;
      if (!isObj(s)) return e.push(`${at}: must be an object`);
      unknownKeys(s, ['paths', 'why'], `${at}: `, e);
      globList(s.paths, `${at}: "paths"`, e);
      if (!isStr(s.why)) e.push(`${at}: "why" is required`);
    });
  }
}

function checkTripwires(o, e) {
  unknownKeys(o, ['version', 'tripwires'], '', e);
  if (!Array.isArray(o.tripwires)) return e.push('"tripwires" must be a list');
  const ids = new Set();
  o.tripwires.forEach((t, i) => {
    const at = `tripwire ${i + 1}${isObj(t) && t.id ? ` ("${t.id}")` : ''}: `;
    if (!isObj(t)) return e.push(`${at}must be an object`);
    unknownKeys(t, ['id', 'lens', 'severity', 'pattern', 'flags', 'paths', 'skipPaths', 'ignore', 'rule', 'perFile', 'inComments'], at, e);
    if (!isStr(t.id)) e.push(`${at}"id" is required`);
    else if (ids.has(t.id)) e.push(`${at}"id" is used twice`);
    else ids.add(t.id);
    if (!LENSES.includes(t.lens)) e.push(`${at}"lens" must be one of ${LENSES.join(', ')}`);
    if (t.severity !== 'strong' && t.severity !== 'check') e.push(`${at}"severity" must be "strong" or "check"`);
    if (!isStr(t.rule)) e.push(`${at}"rule" is required`);
    let flags = '';
    if ('flags' in t) {
      if (typeof t.flags !== 'string' || [...t.flags].some((c) => !FLAGS.has(c)) || new Set(t.flags).size !== t.flags.length) {
        e.push(`${at}"flags" may only use i, m, s, u`);
      } else flags = t.flags;
    }
    compile(t.pattern, flags, `${at}"pattern"`, e);
    if ('ignore' in t) compile(t.ignore, flags, `${at}"ignore"`, e);
    for (const k of ['paths', 'skipPaths']) if (k in t) globList(t[k], `${at}"${k}"`, e);
    for (const k of ['perFile', 'inComments']) if (k in t && typeof t[k] !== 'boolean') e.push(`${at}"${k}" must be true or false`);
  });
}

const CHECKS = { 'gate.json': checkGate, 'areas.json': checkAreas, 'tripwires.json': checkTripwires };

export function validateCriteria(name, obj) {
  const check = CHECKS[name];
  if (!check) return { ok: false, errors: [`${name}: not a criteria file`] };
  const errors = [];
  if (!isObj(obj)) return { ok: false, errors: [`${name}: must be a JSON object`] };
  if (obj.version !== 1) errors.push('"version" must be 1');
  check(obj, errors);
  if (errors.length) return { ok: false, errors: errors.map((m) => `${name}: ${m}`) };
  const value = structuredClone(obj);
  if (name === 'tripwires.json') {
    // Regexes are compiled here once; non-enumerable, so the data still serialises as it was written.
    value.tripwires.forEach((t) => {
      Object.defineProperty(t, 're', { value: new RegExp(t.pattern, t.flags || '') });
      if (t.ignore) Object.defineProperty(t, 'ignoreRe', { value: new RegExp(t.ignore, t.flags || '') });
    });
  }
  return { ok: true, value };
}

// Reads <base>:<path> from git's object store, never the working tree. null = not on that base.
function gitShow({ cwd, base, path }) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', 'show', `${base}:${path}`], {
    cwd,
    encoding: 'utf8',
    maxBuffer: MAX_BYTES * 2,
  });
  if (r.error && r.error.code === 'ENOBUFS') return 'x'.repeat(MAX_BYTES + 1);
  if (r.error) throw r.error;
  if (r.status !== 0) {
    if (/does not exist in|exists on disk, but not in|bad revision|unknown revision/.test(r.stderr || '')) return null;
    throw new Error((r.stderr || '').trim() || `git exited ${r.status}`);
  }
  return r.stdout;
}

export { gitShow as readBaseFile };

function loadDefault(defaultsDir, name) {
  const r = validateCriteria(name, JSON.parse(readFileSync(join(defaultsDir, name), 'utf8')));
  if (!r.ok) throw new Error(`the plugin's default ${name} is not valid: ${r.errors[0]}`);
  return r.value;
}

export function loadCriteria({ cwd, base, dir, defaultsDir = DEFAULTS_DIR, exec = gitShow }) {
  const criteria = {};
  const sources = {};
  const warnings = [];
  const folder = String(dir || '').replace(/^(?:\.\/)+/, '').replace(/\/+/g, '/').replace(/\/+$/, '');
  if (!folder || folder.startsWith('/') || folder.startsWith('-') || folder.includes('\\') || folder.split('/').some((s) => s === '..' || s === '.')) {
    throw new Error('criteria folder must be a relative folder inside the repository');
  }
  for (const file of CRITERIA_FILES) {
    const key = file.replace(/\.json$/, '');
    const path = `${folder}/${file}`;
    let text;
    try {
      text = exec({ cwd, base, path });
    } catch (err) {
      warnings.push(`${path} on ${base} could not be read (${err.message}); the plugin's default was used`);
      text = null;
    }
    let value = null;
    if (text !== null && text !== undefined) {
      let problem = null;
      if (Buffer.byteLength(text) > MAX_BYTES) problem = 'larger than 256 KiB';
      else {
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch (err) {
          problem = `not valid JSON: ${err.message}`;
        }
        if (!problem) {
          const r = validateCriteria(file, parsed);
          if (r.ok) value = r.value;
          else problem = r.errors[0];
        }
      }
      if (problem) warnings.push(`${path} on ${base} is not valid (${problem}); the plugin's default was used`);
    }
    if (value) {
      criteria[key] = value;
      sources[key] = 'project';
    } else {
      criteria[key] = loadDefault(defaultsDir, file);
      sources[key] = 'default';
    }
  }
  return { criteria, sources, warnings };
}
