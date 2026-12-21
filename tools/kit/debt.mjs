// tools/kit/debt.mjs — the list of known look offenders (test/fixtures/ui-debt/), as `npm run ui:debt`.
//   (no flag)                   counts per feature
//   --init                      write the first list and start-counts.json; refuses when start-counts.json exists
//   --prune                     remove entries that are no longer in the code, and lower each folder's ceiling to what
//                               is left; never adds an entry and never raises a ceiling
//   --move <old.css> <new.css>  rename a file's entries (and their counts when the folder changes), after checking
//                               that each selector and property is in the new file
// The list only shrinks: a new offender is fixed, not added. start-counts.json holds `start` (what each folder began
// with, for the report) and `counts` (its ceiling: what is listed now, and only ever lowered by --prune), so a folder
// that was cleared cannot grow back up to its start. See docs/design-system.md › The rule.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPONENTS } from './registry.mjs';
import { LOOK_EXCEPTIONS } from './exceptions.mjs';
import { debtKey, findOffenders, inlineLooks, markupIndex } from './look-rules.mjs';

const START = 'start-counts.json';
/** The guide's own lists (field size overrides, solid pressed toggles, type scale…), read by test/ui-design-language.test.mjs. */
export const GUIDE = 'guide-rules.json';
const NOT_A_FOLDER = new Set([START, GUIDE]);
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'fonts', 'assets']);
const PUBLIC = 'ui/public';

/** The feature folder of a CSS file: `ui/public/runs/x.css` → `runs`, a part in the root → `_root`. */
export const folderOf = (file) => { const rest = file.replace(`${PUBLIC}/`, ''); return rest.includes('/') ? rest.split('/')[0] : '_root'; };

function scripts(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) scripts(full, out);
    else if (/\.(?:mjs|js|html)$/.test(name)) out.push(full);
  }
  return out;
}

/** Read the stylesheets (the parts of /style.css, in parts.json) and every script and page of ui/public. */
export function collect(root, exceptions = LOOK_EXCEPTIONS) {
  const pub = join(root, PUBLIC);
  const parts = JSON.parse(readFileSync(join(pub, 'parts.json'), 'utf8')).css;
  const sheets = parts.map((p) => ({ file: `${PUBLIC}/${p}`, text: readFileSync(join(pub, p), 'utf8') }));
  const files = scripts(pub).map((f) => ({ file: relative(root, f).split(sep).join('/'), text: readFileSync(f, 'utf8') }));
  const markup = markupIndex(files, COMPONENTS);
  const found = findOffenders({ sheets, markup, components: COMPONENTS, exceptions });
  return { ...found, local: [...found.local, ...inlineLooks(files)], sheets: sheets.length };
}

const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

/** `{ folder: { file: { selector: [property] } } }` from the listed folders on disk. */
export function readBaseline(dir) {
  const out = {};
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json') && !NOT_A_FOLDER.has(x)).sort()) out[f.slice(0, -5)] = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  return out;
}

/** The sorted entry keys (`file | selector | property`) of every listed folder. */
export function baselineKeys(dir) {
  const keys = [];
  for (const files of Object.values(readBaseline(dir))) for (const [file, sels] of Object.entries(files)) for (const [sel, props] of Object.entries(sels)) for (const p of props) keys.push(`${file} | ${sel} | ${p}`);
  return keys.sort();
}

const groupByFolder = (offenders) => {
  const out = {};
  for (const o of offenders) {
    const files = (out[folderOf(o.file)] ??= {}); const sels = (files[o.file] ??= {});
    (sels[o.selector] ??= []).push(`${o.property}: ${o.value}`);
  }
  for (const files of Object.values(out)) for (const [f, sels] of Object.entries(files)) { for (const s of Object.keys(sels)) sels[s].sort(); files[f] = sortObj(sels); }
  for (const [d, files] of Object.entries(out)) out[d] = sortObj(files);
  return sortObj(out);
};

/** One selector per line, so an added entry shows in review: `"<selector>": ["prop", …]`. */
const serialize = (files) => `{\n${Object.entries(files).map(([file, sels]) => ` ${JSON.stringify(file)}: {\n${Object.entries(sels)
  .map(([sel, props]) => `  ${JSON.stringify(sel)}: [${props.map((p) => JSON.stringify(p)).join(', ')}]`).join(',\n')}\n }`).join(',\n')}\n}\n`;

function writeFolders(dir, byFolder) {
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith('.json') && !NOT_A_FOLDER.has(f) && !byFolder[f.slice(0, -5)]) rmSync(join(dir, f));
  for (const [folder, files] of Object.entries(byFolder)) writeFileSync(join(dir, `${folder}.json`), serialize(files));
}

const total = (files) => Object.values(files).reduce((n, sels) => n + Object.values(sels).reduce((m, p) => m + p.length, 0), 0);
const readStart = (dir) => { const s = JSON.parse(readFileSync(join(dir, START), 'utf8')); return { ...s, start: s.start ?? s.counts }; };
const writeStart = (dir, s) => writeFileSync(join(dir, START), `${JSON.stringify({ commit: s.commit, start: sortObj(s.start), counts: sortObj(s.counts) }, null, 1)}\n`);
const copyCounts = (c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { ...v }]));

/** Move one entry's weight from `from` to `to` in a counts map: the total is kept, and never grows past what `from` had. */
function moveWeight(counts, from, to, kind) {
  const have = counts[from];
  const k = have && have[kind] > 0 ? kind : (have && have[kind === 'outside' ? 'local' : 'outside'] > 0 ? (kind === 'outside' ? 'local' : 'outside') : null);
  if (!k) return;
  have[k] -= 1;
  (counts[to] ??= { outside: 0, local: 0 })[k] += 1;
}

/**
 * Entries in the lists at `root` that the lists at the base commit `ref` did not hold: an entry added, swapped in for
 * another, or whose value was changed. Compared without the file name, so `--move` (a stylesheet renamed) adds
 * nothing. The guide's lists (guide-rules.json, test/fixtures/design-debt.json before it) are compared by list name.
 * `{ added: [...] }`, or `{ skip: reason }` when the base has no lists yet (the commit that made them).
 */
export function addedSinceBase(root, ref, git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 })) {
  const DIR = 'test/fixtures/ui-debt';
  let names;
  try { names = git(['ls-tree', '--name-only', `${ref}:${DIR}`]).split('\n').filter((n) => n.endsWith('.json')); } catch { return { skip: `${ref} has no ${DIR}` }; }
  const show = (path) => { try { return JSON.parse(git(['show', `${ref}:${path}`])); } catch { return null; } };
  const bag = new Map(); const take = (k) => { const n = bag.get(k) ?? 0; if (!n) return false; bag.set(k, n - 1); return true; };
  const put = (k) => bag.set(k, (bag.get(k) ?? 0) + 1);
  const each = (folderFiles, fn) => { for (const sels of Object.values(folderFiles)) for (const [sel, props] of Object.entries(sels)) for (const p of props) fn(`${sel} | ${p}`); };
  for (const n of names.filter((x) => !NOT_A_FOLDER.has(x))) each(show(`${DIR}/${n}`) ?? {}, put);
  const guideBase = show(`${DIR}/${GUIDE}`) ?? show('test/fixtures/design-debt.json') ?? {};
  for (const [kind, list] of Object.entries(guideBase)) if (Array.isArray(list)) for (const e of list) put(`${GUIDE} ${kind} | ${e}`);
  const added = [];
  for (const [, files] of Object.entries(readBaseline(join(root, DIR)))) each(files, (k) => { if (!take(k)) added.push(k); });
  const guide = existsSync(join(root, DIR, GUIDE)) ? JSON.parse(readFileSync(join(root, DIR, GUIDE), 'utf8')) : {};
  for (const [kind, list] of Object.entries(guide)) if (Array.isArray(list)) for (const e of list) if (!take(`${GUIDE} ${kind} | ${e}`)) added.push(`${GUIDE} ${kind} | ${e}`);
  return { added };
}

function head(root) {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

/** Run the tool. `root` is the repo root; `log` takes one line. Returns the exit code. */
export function runDebt(argv, { root = fileURLToPath(new URL('../..', import.meta.url)), log = console.log } = {}) {
  const dir = join(root, 'test/fixtures/ui-debt');
  const flag = argv[0];
  const now = collect(root);
  const nowKeys = new Set([...now.outside, ...now.local].map(debtKey));

  if (flag === '--init') {
    if (existsSync(join(dir, START))) { log(`refusing to overwrite: ${START} exists. The list is only ever shortened (--prune).`); return 1; }
    writeFolders(dir, groupByFolder([...now.outside, ...now.local]));
    const counts = {};
    for (const o of now.outside) { counts[folderOf(o.file)] ??= { outside: 0, local: 0 }; counts[folderOf(o.file)].outside += 1; }
    for (const o of now.local) { counts[folderOf(o.file)] ??= { outside: 0, local: 0 }; counts[folderOf(o.file)].local += 1; }
    writeStart(dir, { commit: head(root), start: copyCounts(counts), counts });
    log(`wrote ${Object.keys(counts).length} folders, ${now.outside.length + now.local.length} entries`);
    return 0;
  }

  const base = readBaseline(dir);
  if (flag === '--prune') {
    const kept = {}; let dropped = 0;
    for (const [folder, files] of Object.entries(base)) {
      for (const [file, sels] of Object.entries(files)) for (const [sel, props] of Object.entries(sels)) for (const p of props) {
        if (nowKeys.has(`${file} | ${sel} | ${p}`)) ((kept[folder] ??= {})[file] ??= {})[sel] = [...(kept[folder][file]?.[sel] ?? []), p].sort();
        else dropped += 1;
      }
    }
    writeFolders(dir, Object.fromEntries(Object.entries(kept).map(([d, f]) => [d, sortObj(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, sortObj(v)])))])));
    if (existsSync(join(dir, START))) {
      const start = readStart(dir); const kind = new Map([...now.outside.map((o) => [debtKey(o), 'outside']), ...now.local.map((o) => [debtKey(o), 'local'])]);
      const ceiling = {};
      for (const [folder, files] of Object.entries(kept)) for (const [file, sels] of Object.entries(files)) for (const [sel, props] of Object.entries(sels)) for (const p of props) {
        (ceiling[folder] ??= { outside: 0, local: 0 })[kind.get(`${file} | ${sel} | ${p}`)] += 1;
      }
      // Only ever lower: an entry added to the list by hand keeps its folder at the old ceiling, so the ceiling test still fails.
      for (const [folder, c] of Object.entries(ceiling)) {
        const was = start.counts[folder];
        if (!was) { delete ceiling[folder]; continue; }
        for (const k of ['outside', 'local']) c[k] = Math.min(c[k], was[k]);
      }
      writeStart(dir, { ...start, counts: ceiling });
    }
    log(`removed ${dropped} entries that are no longer in the code`);
    return 0;
  }

  if (flag === '--move') {
    const [oldPart, newPart] = [argv[1], argv[2]].map((p) => (p?.startsWith(PUBLIC) ? p : `${PUBLIC}/${p}`));
    if (!argv[1] || !argv[2]) { log('usage: ui:debt --move <old.css> <new.css>'); return 1; }
    const from = folderOf(oldPart); const to = folderOf(newPart);
    const entries = base[from]?.[oldPart];
    if (!entries) { log(`${oldPart} has no entries`); return 1; }
    const label = new Map([...now.outside.map((o) => [debtKey(o), 'outside']), ...now.local.map((o) => [debtKey(o), 'local'])]);
    const missing = [];
    for (const [sel, props] of Object.entries(entries)) for (const p of props) if (!nowKeys.has(`${newPart} | ${sel} | ${p}`)) missing.push(`${sel} { ${p} }`);
    if (missing.length) { log(`not moved: ${newPart} does not hold\n  ${missing.join('\n  ')}`); return 1; }
    delete base[from][oldPart]; if (!Object.keys(base[from]).length) delete base[from];
    ((base[to] ??= {})[newPart] ??= {});
    Object.assign(base[to][newPart], entries); base[to][newPart] = sortObj(base[to][newPart]); base[to] = sortObj(base[to]);
    writeFolders(dir, sortObj(base));
    if (from !== to) {
      const start = readStart(dir);
      for (const [sel, props] of Object.entries(entries)) for (const p of props) {
        const kind = label.get(`${newPart} | ${sel} | ${p}`) ?? 'outside';
        for (const counts of [start.start, start.counts]) moveWeight(counts, from, to, kind);
      }
      for (const counts of [start.start, start.counts]) if (counts[from] && !counts[from].outside && !counts[from].local) delete counts[from];
      writeStart(dir, start);
    }
    log(`moved ${oldPart} → ${newPart}`);
    return 0;
  }

  if (flag) { log('usage: ui:debt [--init | --prune | --move <old.css> <new.css>]'); return 1; }
  const start = existsSync(join(dir, START)) ? readStart(dir).start : {};
  const seen = new Set([...Object.keys(base), ...Object.keys(start)]);
  const count = (folder, kind) => [...now[kind]].filter((o) => folderOf(o.file) === folder).length;
  let sum = 0;
  for (const f of seen) { const o = count(f, 'outside'); const l = count(f, 'local'); sum += o + l; }
  for (const f of [...seen].sort()) {
    const o = count(f, 'outside'); const l = count(f, 'local'); const s = start[f];
    log(`${f.padEnd(18)} outside ${String(o).padStart(4)}  local ${String(l).padStart(4)}  total ${String(o + l).padStart(4)}  start ${s ? s.outside + s.local : 0}`);
  }
  log(`${'all'.padEnd(18)} total ${sum}  listed ${Object.values(base).reduce((n, f) => n + total(f), 0)}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = runDebt(process.argv.slice(2));
