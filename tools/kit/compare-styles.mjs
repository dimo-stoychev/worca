// tools/kit/compare-styles.mjs — npm run verify:styles. Proves a CSS change moved no pixel: the page keeps its DOM and
// swaps the assembled stylesheet of a git ref for the current one, and every computed property of every element and
// ::before / ::after is compared, light and dark, at 1280 and 390 px, with hover and focus forced. Rules a browser run
// cannot reach (pointer: coarse, forced colours, print, short windows) are compared as rule text and order.
//   node tools/kit/compare-styles.mjs --base <git ref> [--pairs <file>]
//   --pairs <file>: [{ name, before, after }] markup; `before` is drawn on the old sheet and `after` on the new one, at
//   rest, hovered, focused, disabled and held. Without --base the old sheet is the current one (markup change only).
// The pure logic is exported and unit-tested (test/kit-compare-styles.test.mjs); the page walk runs in Chrome.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cssRules } from './css-rules.mjs';

export const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
export const PAIR_STATES = ['rest', 'hover', 'focus', 'disabled', 'held'];
const REF = /^[A-Za-z0-9_][\w./~^@{}-]*$/;
const UNREACHABLE = /pointer|hover|forced-colors|print|prefers-contrast|(?:min|max)-(?:height|aspect-ratio)|orientation/;

export function parseArgs(argv) {
  const out = { base: null, pairs: null };
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    if (flag !== '--base' && flag !== '--pairs') throw new Error(`unknown argument ${argv[i]}`);
    const value = inline ?? (argv[i + 1]?.startsWith('--') ? undefined : argv[++i]);
    if (value === undefined || value === '') throw new Error(`${flag} needs a value`);
    if (flag === '--base' && !REF.test(value)) throw new Error(`--base: not a git ref: ${value}`);
    out[flag.slice(2)] = value;
  }
  return out;
}

export function parsePairs(text) {
  let list;
  try { list = JSON.parse(text); } catch { throw new Error('pairs file is not JSON'); }
  if (!Array.isArray(list)) throw new Error('pairs file must be an array of { name, before, after }');
  const seen = new Set();
  list.forEach((p, i) => {
    if (!p || typeof p !== 'object' || ['name', 'before', 'after'].some((k) => typeof p[k] !== 'string')) throw new Error(`pair ${i}: name, before and after must be strings`);
    if (seen.has(p.name)) throw new Error(`duplicate pair name "${p.name}"`);
    seen.add(p.name);
  });
  return list;
}

/** The stylesheet the server sends: the manifest's css parts joined with '' (src/core/public-assets.mjs#assemble). */
export function assembleCss(partsJson, readPart) {
  const css = JSON.parse(partsJson).css;
  if (!Array.isArray(css) || !css.length) throw new Error('parts.json has no css parts');
  return css.map(readPart).join('');
}

/** Pseudo states and pseudo-elements dropped, so the selector can be matched on an element at rest. */
export function stripStates(sel) {
  const state = '(?::(?:hover|active|focus-visible|focus-within|focus)|::?(?:before|after|placeholder|marker|selection|file-selector-button))+';
  return sel.replace(new RegExp(`(^|[\\s>+~(,])${state}`, 'g'), '$1*').replace(new RegExp(state, 'g'), '').trim() || '*';
}

const splitTop = (sel) => { const out = []; let depth = 0; let at = 0;
  for (let i = 0; i < sel.length; i += 1) { if ('([' .includes(sel[i])) depth += 1; else if (')]'.includes(sel[i])) depth -= 1; else if (sel[i] === ',' && !depth) { out.push(sel.slice(at, i)); at = i + 1; } }
  return [...out, sel.slice(at)].map((s) => s.trim()).filter(Boolean); };
const ruleKey = (r) => `${r.media}\0${r.sel}\0${r.body.replace(/\s+/g, ' ').trim()}`;

/** Selectors (states stripped) of every rule that changed, appeared, vanished, or sits in a different order against another rule. */
export function changedSelectors(baseCss, curCss) {
  const a = cssRules(baseCss); const b = cssRules(curCss);
  const ka = a.map(ruleKey); const kb = b.map(ruleKey);
  const inB = new Map(); kb.forEach((k, i) => { if (!inB.has(k)) inB.set(k, []); inB.get(k).push(i); });
  const inA = new Set(ka);
  const hit = new Set(); const common = [];                            // common: [base index, current index] pairs, in base order
  ka.forEach((k, i) => { const q = inB.get(k); if (q?.length) common.push([i, q.shift()]); else hit.add(a[i]); });
  kb.forEach((k, i) => { if (!inA.has(k)) hit.add(b[i]); });
  const pos = common.map((c) => c[1]); const n = pos.length;
  const prefix = []; let max = -1; for (let i = 0; i < n; i += 1) { prefix[i] = max; max = Math.max(max, pos[i]); }
  let min = Infinity; for (let i = n - 1; i >= 0; i -= 1) { if (pos[i] < prefix[i] || pos[i] > min) hit.add(b[pos[i]]); min = Math.min(min, pos[i]); }
  return [...new Set([...hit].flatMap((r) => splitTop(r.sel).map(stripStates)))];
}

/** Rules a browser pass cannot reach, as ordered text: one entry per position where the two sequences differ. */
export function unreachableDiff(baseCss, curCss) {
  const seq = (css) => cssRules(css).filter((r) => UNREACHABLE.test(r.media)).map((r) => ({ media: r.media.replace(/@media\s*/g, '').trim(), text: `${r.media} ${r.sel}{${r.body.replace(/\s+/g, ' ').trim()}}` }));
  const a = seq(baseCss); const b = seq(curCss); const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i]?.text !== b[i]?.text) out.push({ media: (a[i] ?? b[i]).media, base: a[i]?.text ?? null, cur: b[i]?.text ?? null });
  }
  return out;
}

/** Two { key: { prop: value } } snapshots → every property that differs, and every element on one side only. */
export function diffMaps(a, b) {
  const out = [];
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (!a[key] || !b[key]) { out.push({ key, prop: '(element)', before: a[key] ? 'present' : 'missing', after: b[key] ? 'present' : 'missing' }); continue; }
    for (const prop of [...new Set([...Object.keys(a[key]), ...Object.keys(b[key])])].sort()) {
      if (a[key][prop] !== b[key][prop]) out.push({ key, prop, before: a[key][prop], after: b[key][prop] });
    }
  }
  return out;
}

/** The index of the first element of each distinct class set. `els`: [{ i, cls }]. */
export function onePerClassSet(els) {
  const seen = new Set(); const out = [];
  for (const { i, cls } of els) { const k = cls.split(/\s+/).filter(Boolean).sort().join(' '); if (!seen.has(k)) { seen.add(k); out.push(i); } }
  return out;
}

export function formatDiffs(diffs, limit = 40) {
  if (!diffs.length) return 'no differences';
  const lines = []; let last = null; let shown = 0;
  for (const d of diffs) {
    if (shown >= limit) break;
    if (d.where !== last) { lines.push(`${d.where}:`); last = d.where; }
    lines.push(`  ${d.key} ${d.prop}: ${d.before} -> ${d.after}`); shown += 1;
  }
  if (diffs.length > shown) lines.push(`… ${diffs.length - shown} more not shown`);
  return lines.join('\n');
}

// ---- the browser side ------------------------------------------------------------------------------------------------
/** Installed once per page load (page.evaluate runs outside the page CSP). `__cs.compare` returns the differing values. */
const PAGE_KIT = `(css) => {
  if (window.__cs) return;
  const link = document.querySelector('link[rel=stylesheet][href="/style.css"]');
  const base = document.createElement('style'); base.textContent = css; link.after(base); base.sheet.disabled = true;
  const calm = document.createElement('style'); calm.id = 'cs-calm'; calm.textContent = '*,*::before,*::after{transition:none!important}';
  document.head.append(calm);
  const use = (old) => { link.sheet.disabled = old; base.sheet.disabled = !old; };   // sheet.disabled is synchronous; link.disabled reloads
  const PSEUDO = ['::before', '::after'];
  const names = [...getComputedStyle(document.documentElement)];
  const nodes = (roots) => { const out = []; const walk = (el, path) => { out.push([path, el]); [...el.children].forEach((c, i) => walk(c, path + '>' + i + c.tagName)); };
    roots.forEach((r, n) => walk(r, n + r.tagName)); return out; };
  const generated = (el, p) => { const c = getComputedStyle(el, p).content; return c !== 'none' && c !== 'normal'; };
  const snap = (list, extra) => { const out = {};
    for (const [key, el] of list) { for (const p of ['', ...PSEUDO]) { if (p && !extra.has(key + p)) continue; const cs = getComputedStyle(el, p); out[key + p] = names.map((n) => cs.getPropertyValue(n)); } }
    return out; };
  window.__cs = {
    names, use, calm,
    snapshot: (roots, old) => { use(old); const list = nodes(roots); const extra = new Set();
      for (const [k, el] of list) for (const p of PSEUDO) if (generated(el, p)) extra.add(k + p);
      return { list, extra, values: snap(list, extra) }; },
    compare(roots, finish) {
      const gen = new Set();
      for (const old of [true, false]) { use(old); for (const [k, el] of nodes(roots)) for (const p of PSEUDO) if (generated(el, p)) gen.add(k + p); }
      const list = nodes(roots); const out = [];
      const settle = () => finish && document.getAnimations().forEach((a) => { try { a.finish(); } catch { a.cancel(); } });
      use(true); settle(); const a = snap(list, gen);
      use(false); settle(); const b = snap(list, gen);
      for (const key of Object.keys(a)) names.forEach((n, i) => { if (a[key][i] !== b[key][i]) out.push({ key, prop: n, before: a[key][i], after: b[key][i] }); });
      return { count: out.length, diffs: out.slice(0, 200), elements: list.length };
    },
    asMaps(roots, old) { const s = this.snapshot(roots, old); const o = {};
      for (const [k, v] of Object.entries(s.values)) { o[k] = {}; names.forEach((n, i) => { o[k][n] = v[i]; }); }
      return o; },
    pick(sels) { const els = []; document.querySelectorAll('[data-cs-pick]').forEach((e) => e.removeAttribute('data-cs-pick'));
      sels.forEach((s) => { try { document.querySelectorAll(s).forEach((e) => els.push(e)); } catch { /* a selector this engine rejects */ } });
      const seen = new Set(); const out = [];
      els.forEach((e) => { const k = [...e.classList].sort().join(' ') + '|' + e.tagName; if (seen.has(k)) return; seen.add(k); e.setAttribute('data-cs-pick', String(out.length)); out.push(out.length); });
      return out; },
    root: (sel) => [...document.querySelectorAll(sel)],
  };
}`;

const COMPARE = (sel, finish) => `(() => window.__cs.compare(window.__cs.root(${JSON.stringify(sel)}), ${finish}))()`;

async function force(cdp, selector, states) {
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
  for (const nodeId of nodeIds) await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states });
  return async () => { for (const nodeId of nodeIds) await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => {}); };
}

const SETTINGS_TABS = ['general', 'tags', 'presets', 'runs', 'automations', 'experimental', 'ask', 'guardrails', 'memory'];
const pagesFor = (s) => [
  { name: '#new', hash: '#new', view: 'new' }, { name: '#runs (finished run open)', hash: `#history/${s.projectKey}/${s.pipelineId}`, view: 'runs', sub: '.run-state-word' },
  { name: '#runs', hash: '#runs', view: 'runs' }, { name: '#schedules', hash: '#schedules', view: 'schedules' }, { name: '#new/schedule', hash: '#new/schedule' },
  { name: '#projects', hash: '#projects', view: 'projects' }, { name: '#workspaces', hash: '#workspaces', view: 'workspaces' },
  { name: '#workflows', hash: '#workflows', view: 'workflows' }, { name: '#requirements', hash: '#requirements', view: 'requirements' },
  ...SETTINGS_TABS.map((t) => ({ name: `#settings/${t}`, hash: t === 'general' ? '#settings' : `#settings/${t}`, view: 'settings' })),
  { name: '#models', hash: '#models', view: 'models' }, { name: '#marketplace', hash: '#marketplace', view: 'marketplace' },
  { name: '#connectors', hash: '#connectors', view: 'connectors' }, { name: '#stats', hash: '#stats', view: 'stats' },
  { name: 'open chat', hash: `#chat/${s.threadId}`, view: 'chat', sub: '[data-chat-page][data-view="thread"]' },
];

function gitShow(root, ref, rel) {
  return execFileSync('git', ['-C', root, 'show', `${ref}:${rel}`], { encoding: 'utf8', maxBuffer: 64 << 20 });
}

async function main() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const args = parseArgs(process.argv.slice(2));
  if (!args.base && !args.pairs) throw new Error('usage: verify:styles --base <git ref> [--pairs <file>]');
  const pairs = args.pairs ? parsePairs(readFileSync(args.pairs, 'utf8')) : [];
  const { startTarget } = await import('../parity/launch.mjs');
  const { openBrowser, newPage, go } = await import('../parity/flows.mjs');
  const { seed } = await import('../parity/seed.mjs');
  const t = await startTarget({ kind: 'tree', ref: root });          // a temporary HOME of its own
  const browser = await openBrowser();
  const diffs = []; const note = (m) => console.log(m);
  try {
    const curCss = await (await fetch(`${t.base}/style.css`)).text();
    const baseCss = args.base ? assembleCss(gitShow(root, args.base, 'ui/public/parts.json'), (rel) => gitShow(root, args.base, `ui/public/${rel}`)) : curCss;
    const ids = await seed(t);
    await fetch(`${t.base}/api/flags`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requirements: true }) });   // #requirements is a Labs page
    const changed = changedSelectors(baseCss, curCss);
    note(`base ${args.base ?? '(current)'}: ${changed.length} selectors in changed rules`);
    for (const u of unreachableDiff(baseCss, curCss)) diffs.push({ where: 'rule text', key: `@media ${u.media}`, prop: 'rule', before: u.base ?? '(none)', after: u.cur ?? '(none)' });
    const page = await newPage(browser, t);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const post = (body) => fetch(`${t.base}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const passes = [...['light', 'dark'].flatMap((theme) => VIEWPORTS.map((vp) => ({ theme, vp, motion: false }))), { theme: 'light', vp: VIEWPORTS[0], motion: true }];
    for (const { theme, vp, motion } of passes) {
      await post({ theme, uiLevel: 'expert' });
      await page.setViewportSize(vp);
      await page.emulateMedia({ reducedMotion: motion ? 'no-preference' : 'reduce' });
      if (args.base) for (const p of pagesFor(ids)) {
        const where = `${theme} ${vp.width}${motion ? ' motion' : ''} ${p.name}`;
        await go(page, p.hash, p.view, p.sub);
        await page.evaluate(`(${PAGE_KIT})(${JSON.stringify(baseCss)})`);
        await page.evaluate(`window.__cs.calm.disabled = ${motion}`);
        const r = await page.evaluate(COMPARE('html', motion));
        for (const d of r.diffs) diffs.push({ where, ...d });
        if (r.count > r.diffs.length) diffs.push({ where, key: '…', prop: `${r.count - r.diffs.length} more`, before: '', after: '' });
        const picks = await page.evaluate(`window.__cs.pick(${JSON.stringify(changed)})`);
        for (const i of picks.slice(0, 120)) for (const states of [['hover'], ['focus', 'focus-visible']]) {
          const off = await force(cdp, `[data-cs-pick="${i}"]`, states);
          const h = await page.evaluate(COMPARE(`[data-cs-pick="${i}"]`, motion));
          await off();
          for (const d of h.diffs) diffs.push({ where: `${where} (${states[0]})`, ...d });
        }
        note(`${where}: ${r.elements} elements, ${picks.length} forced`);
      }
      if (pairs.length && !motion && vp === VIEWPORTS[0]) {
        await go(page, '#new', 'new');
        await page.evaluate(`(${PAGE_KIT})(${JSON.stringify(baseCss)})`);
        for (const pair of pairs) for (const state of PAIR_STATES) {
          const draw = async (markup, old) => {
            await page.evaluate(async ([m, st]) => { document.getElementById('cs-pair')?.remove(); const d = document.createElement('div'); d.id = 'cs-pair'; d.innerHTML = m;
              if (st === 'disabled') d.querySelectorAll('button,input,select,textarea,fieldset').forEach((e) => { e.disabled = true; });
              if (st === 'held') d.querySelectorAll('button,[role=button]').forEach((e) => e.setAttribute('aria-pressed', 'true'));
              document.body.append(d); void d.offsetWidth; await document.fonts.ready; }, [markup, state]);   // a glyph's font loads on first use
            const off = ['hover', 'focus'].includes(state) ? await force(cdp, '#cs-pair, #cs-pair *', state === 'hover' ? ['hover'] : ['focus', 'focus-visible']) : async () => {};
            const maps = await page.evaluate(`window.__cs.asMaps(window.__cs.root('#cs-pair'), ${old})`);
            await off();
            return maps;
          };
          const before = await draw(pair.before, true); const after = await draw(pair.after, false);
          for (const d of diffMaps(before, after)) diffs.push({ where: `pair ${pair.name} ${state} ${theme}`, ...d });
        }
      }
    }
  } finally { await browser.close(); await t.stop(); }
  console.log(formatDiffs(diffs, 60));
  process.exitCode = diffs.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(`verify:styles: ${e.message}`); process.exit(2); });
}
