// tools/kit/render.mjs — draws the library as HTML for /kit (plan Step 3a). Pure: no file access, no DOM.
//   renderKit({ components, specimens, pseudo }) → the body of one pane: a section per registry component, then a
//     section per specimen (the feature surfaces of the old theme fixture, specimens.mjs).
//   paneDocument({ theme, body }) → one theme's document; pageDocument({ components, specimens }) → the page that
//     frames both themes, with a tab per component and per feature surface, grouped by kind (kitTabs).
// A component section holds its name, purpose, owner files and builder, then its cells in named rows: one row per
// variant (its sizes, then its hover, focus and active, which the pane mirrors, pane.mjs), then a row each for the
// shapes, the tones, the states and the fixed examples. A row's name says what its cells share; a cell's caption says
// only what sets it apart in the row (a size, a pseudo state, a shape).
// Every cell has its own `.kit-body`, so a primary button never shares a parent with another. A cell label has at most
// three words. Registry text is escaped; a specimen's markup is the repo's own and goes in as it is.
// Each cell carries `data-kit-opts` ("variant=primary size=small", "pseudo=hover", "example=pill,_soft"): what it shows.
import { PSEUDO } from './pane.mjs';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ESC[ch]);

/** A cell label: the parts joined, punctuation dropped, cut to three words. */
export function label(...parts) {
  return parts.filter(Boolean).join(' ').replace(/[,;:]/g, '').split(/\s+/).filter(Boolean).slice(0, 3).join(' ');
}

const GROUPS = [['variants', 'variant'], ['sizes', 'size'], ['shapes', 'shape'], ['tones', 'tone'], ['states', 'state']];
const BARE = new Set(['disabled', 'open', 'checked', 'hidden', 'readonly', 'required']);
const attr = (name) => (BARE.has(name) ? ` ${name}` : ` ${name}="true"`);

/**
 * Fills a template (`{class}` `{attrs}` `{label}` `{icon:NAME}`). A class written in the template itself that belongs to
 * a group in which this cell chose another entry (a default tone, say) is dropped, so the chosen one is not outvoted.
 */
function fill(component, template, { classes, attrs, text, chosen }) {
  const overridden = new Set();
  for (const [key, one] of GROUPS) if (chosen[one]?.class) for (const e of component[key] ?? []) if (e.class) overridden.add(e.class);
  const body = template.replace(/class="([^"]*)"/, (_, value) => {
    const literal = value.split(/\s+/).filter((t) => t && !overridden.has(t) || t === '{class}');
    return `class="${literal.join(' ')}"`;
  });
  return body
    .replace(/\{class\}/g, esc([...new Set(classes)].join(' ')))
    .replace(/\{attrs\}/g, attrs)
    .replace(/\{label\}/g, esc(text))
    .replace(/\{icon:([\w-]+)\}/g, (_, n) => `<span class="ic ico-${esc(n)}" aria-hidden="true"></span>`);
}

function cell(component, { group, opts, caption, html }) {
  return `<figure class="kit-cell" data-kit-group="${esc(group)}" data-kit-opts="${esc(opts.join(' '))}">`
    + `<div class="kit-body">${html}</div><figcaption class="kit-label">${esc(label(caption))}</figcaption></figure>`;
}

/** One named row: its lines of cells (a variant's sizes on one line, its hover, focus and active on the next). */
const row = (name, lines) => `<div class="kit-row" data-kit-row="${esc(name)}"><div class="kit-row-name">${esc(name)}</div>`
  + `<div class="kit-row-cells">${lines.filter((l) => l.length).map((l) => `<div class="kit-line">${l.join('')}</div>`).join('')}</div></div>`;

/** The rows of a component: `[{ name, lines: [[cell]] }]`, in reading order. */
function componentRows(c, pseudo) {
  const base = c.base[0];
  const dflt = (list) => (list?.length ? list[0] : null);
  const draw = (group, chosen, { extraClasses = [], extraOpts = [], attrs = '', parts, caption }) => {
    const entries = Object.values(chosen).filter(Boolean);
    const opts = [...Object.entries(chosen).filter(([, e]) => e).map(([k, e]) => `${k}=${e.name}`), ...extraOpts];
    const text = label(...(parts ?? entries.map((e) => e.name))) || 'default';
    const classes = [base, ...entries.map((e) => e.class), ...extraClasses].filter(Boolean);
    return cell(c, { group, opts: opts.length ? opts : ['default'], caption: caption || text,
      html: fill(c, c.example, { classes, attrs, text, chosen }) });
  };
  const rows = [];
  if (c.example) {
    const V = c.variants?.length ? c.variants : [null];
    const S = c.sizes?.length ? c.sizes : [null];
    const v0 = dflt(c.variants); const s0 = dflt(c.sizes);
    for (const v of V) {
      const sizes = S.map((s) => draw('variant', { variant: v, size: s }, { caption: s?.name ?? 'default' }));
      const states = pseudo.map((p) => draw('pseudo', { variant: v }, { extraClasses: [p.class], extraOpts: [`pseudo=${p.name}`], parts: [v?.name ?? 'default', p.name], caption: p.name }));
      rows.push({ name: v?.name ?? (c.sizes?.length ? 'sizes' : 'default'), lines: [sizes, states] });
    }
    rows.push({ name: 'shapes', lines: [(c.shapes ?? []).map((e) => draw('shape', { variant: v0, size: s0, shape: e }, { parts: [e.name] }))] });
    rows.push({ name: 'tones', lines: [(c.tones ?? []).map((e) => draw('tone', { variant: v0, size: s0, tone: e }, { parts: [e.name] }))] });
    rows.push({ name: 'states', lines: [(c.states ?? []).map((e) => draw('state', { variant: v0, size: s0, state: e }, { attrs: (e.attrs ?? []).map(attr).join(''), parts: [e.name] }))] });
  }
  rows.push({ name: 'examples', lines: [(c.examples ?? []).map((ex) => cell(c, { group: 'example', opts: [`example=${label(ex.name).replace(/ /g, '_')}`], caption: ex.name, html: ex.html }))] });
  return rows.filter((r) => r.lines.some((l) => l.length));
}

function componentSection(c, pseudo) {
  const owner = c.css.map(esc).join(', ');
  const builder = c.builder ? `${esc(c.builder.file)} › ${esc(c.builder.export)}` : 'none yet';
  const find = [c.name, c.id, ...c.base].join(' ').toLowerCase();
  return `<section class="kit-section" id="kit-${esc(c.id)}" data-kit-component="${esc(c.id)}" data-kit-name="${esc(find)}">`
    + `<header class="kit-head"><h2 class="kit-name">${esc(c.name)}</h2><p class="kit-purpose">${esc(c.purpose)}</p>`
    + `<dl class="kit-meta"><dt>Kind</dt><dd>${esc(c.kind)}</dd><dt>Owner</dt><dd>${owner}</dd><dt>Builder</dt><dd>${builder}</dd></dl></header>`
    + `<div class="kit-rows">${componentRows(c, pseudo).map((r) => row(r.name, r.lines)).join('')}</div></section>`;
}

function specimenSection(s) {
  return `<section class="kit-section kit-specimen" id="kit-specimen-${esc(s.id)}" data-kit-specimen="${esc(s.id)}" data-kit-name="${esc(`${s.name} ${s.id}`.toLowerCase())}">`
    + `<header class="kit-head"><h2 class="kit-name">${esc(s.name)}</h2><p class="kit-purpose">${esc(s.note)}</p></header>`
    + `<div class="kit-specimen-body">${s.html}</div></section>`;
}

export function renderKit({ components, specimens = [], pseudo = PSEUDO }) {
  const parts = components.map((c) => componentSection(c, pseudo));
  if (specimens.length) parts.push('<h2 class="kit-divider">Feature surfaces</h2>', ...specimens.map(specimenSection));
  return parts.join('\n');
}

const head = (extra) => `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kit</title>${extra}`;

/** One theme's document: the app's stylesheet, the kit's, and the module that mirrors the state rules. Unknown theme → light. */
export function paneDocument({ theme, body }) {
  const t = theme === 'dark' ? 'dark' : 'light';
  return `<!doctype html><html lang="en" class="kit-root" data-theme="${t}" data-kit-pane><head>${head('<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/kit/kit.css"><script type="module" src="/kit/pane.mjs"></script>')}</head>`
    + `<body class="kit-pane">${body}</body></html>`;
}

/** The groups of the tab bar, in order: one per component kind, then the feature surfaces (the specimens). */
export const KIT_GROUPS = Object.freeze([
  { id: 'control', name: 'Controls' }, { id: 'field', name: 'Fields' }, { id: 'chip', name: 'Chips and badges' },
  { id: 'mark', name: 'Marks' }, { id: 'text', name: 'Text' }, { id: 'surface', name: 'Surfaces' },
  { id: 'specimen', name: 'Feature surfaces' },
]);

/**
 * `[{ id, name, tabs: [{ id, name }] }]`: the tab bar. A tab's `id` is its section's id in the panes (`kit-button`,
 * `kit-specimen-runs`). A kind the groups do not name goes last under its own name; an empty group is left out.
 */
export function kitTabs({ components = [], specimens = [] } = {}) {
  const groups = KIT_GROUPS.map((g) => ({ ...g, tabs: [] }));
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const c of components) {
    if (!byId.has(c.kind)) { const g = { id: c.kind, name: c.kind, tabs: [] }; groups.push(g); byId.set(c.kind, g); }
    byId.get(c.kind).tabs.push({ id: `kit-${c.id}`, name: c.name });
  }
  for (const s of specimens) byId.get('specimen').tabs.push({ id: `kit-specimen-${s.id}`, name: s.name });
  return groups.filter((g) => g.tabs.length);
}

function tabBar(groups) {
  if (!groups.length) return '';
  const top = groups.map((g, i) => `<button type="button" role="tab" class="kit-tab kit-group-tab" id="kit-group-${esc(g.id)}" data-kit-group-tab="${esc(g.id)}" aria-selected="${i === 0}">`
    + `${esc(g.name)} <span class="kit-count">${g.tabs.length}</span></button>`).join('');
  const rows = groups.map((g, i) => `<div class="kit-items" role="tablist" aria-label="${esc(g.name)}" data-kit-items="${esc(g.id)}"${i === 0 ? '' : ' hidden'}>`
    + g.tabs.map((t, j) => `<button type="button" role="tab" class="kit-tab kit-item-tab" data-kit-tab="${esc(t.id)}" aria-selected="${i === 0 && j === 0}">${esc(t.name)}</button>`).join('')
    + '</div>').join('');
  return `<nav class="kit-tabs"><div class="kit-groups" role="tablist" aria-label="Groups">${top}</div>${rows}</nav>`;
}

/** The /kit page: the filter, the tab bar and one same-origin iframe per theme. */
export function pageDocument({ components = [], specimens = [] } = {}) {
  const frame = (t) => `<iframe class="kit-frame" title="${t === 'dark' ? 'Dark' : 'Light'} theme" src="/kit/pane?theme=${t}"></iframe>`;
  return `<!doctype html><html lang="en" class="kit-root"><head>${head('<link rel="stylesheet" href="/kit/kit.css"><script type="module" src="/kit/page.mjs"></script>')}</head>`
    + '<body class="kit-page"><header class="kit-bar"><div class="kit-bar-row"><h1 class="kit-title">Kit</h1>'
    + '<label class="kit-filter-label">Filter <input id="kit-filter" class="kit-filter" type="search" placeholder="Name, across all tabs" autocomplete="off"></label></div>'
    + `${tabBar(kitTabs({ components, specimens }))}</header>`
    + `<main class="kit-frames">${frame('light')}${frame('dark')}</main></body></html>`;
}
