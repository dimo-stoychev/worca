// ui/public/setup-assistant/step-models.mjs — the setup guide's fourth step, Models.
// One search over every provider's models, and one row per provider: what it is on the left, the account or address and
// how many models are added on the right. An open row holds its connection and its checklist. "Add a provider" opens the
// ones that are not connected. Only Claude Code takes models from providers, so a harness that brings its own shows its
// built-in row alone. "Keys are saved" sits under the rows. The Copilot flows are copilot-flow.mjs (ctx.flows.copilot),
// Check again and Find models the shell's; the answers change through ctx.edit. Pure DOM over the guide's context
// (guide.mjs GuideCtx).
import { markTile, modelMark } from '../models/brand-marks.mjs';
import { renderCopilotSignIn } from '../bridge-view.mjs';
import { icon } from '../icons.mjs';
import { docsLink } from '../docs-links.mjs';
import { GHE_COM_ACCOUNT_TYPE, copilotBlockHost } from '../../../src/shared/ghe-host.mjs';
import { claudeCheckedWhere } from '../../../src/shared/claude-sign-in.mjs';
import { SETTINGS_KEYS_IN_FILE_TEXT } from '../../../src/shared/secret-vault-view.mjs';
import {
  harnessModels, harnessModelCount, featuredModels, builtInModels, harnessName, modelsTab, signInCommand, pendingCopilotModels, copilotHostMove,
  safeHttpUrl, OLLAMA_OPENAI_URL, namedImports,
} from './answers.mjs';
import { HOST_FIELD } from './copilot-flow.mjs';
import { el as make, button as makeButton, badge, commandBox } from './ui.mjs';

/** The most ids one import list holds (the server's limit, src/core/setup/apply.mjs). */
const MAX_PICKS = 200;
const COPILOT_PLANS = Object.freeze([['individual', 'Individual'], ['business', 'Business'], ['enterprise', 'Enterprise'], [GHE_COM_ACCOUNT_TYPE, 'GHE.com tenant']]);
const PROVIDERS = Object.freeze(['copilot', 'openai', 'anthropic']);
const PROVIDER_NAMES = Object.freeze({ copilot: 'GitHub Copilot', openai: 'OpenAI-compatible', anthropic: 'Anthropic-compatible' });
const IN_USE = 'In use on Roles';
/** Models on one page of a checklist: four rows of three columns, so an open row never makes the step scroll. */
const PAGE_SIZE = 12;
const CAP_LINE = '200 models at most.';
const EXPIRED_LINE = 'The device code expired. Start the sign-in again.';
const ONLY_CLAUDE = 'These providers work with Claude Code only. Your other harnesses use their own models.';
const NO_CLAUDE = 'Other providers work with Claude Code only. Pick it on Harness to add one.';
const KEYS_TITLE = 'Keys are saved';

const checkOf = (detect, id) => (detect?.checks || []).find((c) => c?.id === id);
/** Every model id a role or the Chat answer names: such a model is never dropped from an import list. */
const roleNamed = (answers) => new Set([
  ...Object.values(answers.models?.modelRoles || {}).flatMap((h) => Object.values(h || {}).map((v) => v?.model)),
  answers.models?.askModel?.model,
].filter(Boolean));

/** Paint Models' body: the search with Add a provider, the rows (or what the search found), then Keys are saved. */
export function paintModels(ctx) {
  const { doc, S } = ctx;
  const el = (tag, cls, text) => make(doc, tag, cls, text);
  const btn = (text, cls, on) => makeButton(doc, text, cls, on);
  const a = S.answers.access;
  const flow = ctx.flows.copilot;
  // Copilot connected (here or on the key page): its models are fetched once per connection.
  if (a.copilot && a.copilotConnected && !S.copilotModels.length && !S.copilotModelsAsked) void flow.loadModels();
  const { tabs } = modelsTab(S.answers, null, ctx.tabOpts());
  const claude = tabs.includes('claude');
  const view = { ctx, doc, S, a, el, btn, flow, named: roleNamed(S.answers),
    gctx: { saved: S.saved, detect: S.detect, catalog: S.saved?.catalog || [], copilotModels: S.copilotModels, openaiModels: S.openaiKnown } };

  // Claude Code's own models with the providers; without it, each picked harness's own. A harness that Continue waits
  // for (no models yet) always has its row, so what blocks is on screen.
  const noModels = (h) => harnessModelCount(h, S.answers, view.gctx, { hidden: h !== 'claude' }) === 0 && ['claude', 'codex', 'copilot'].includes(h);
  const builtIns = claude ? ['claude', ...tabs.filter((h) => h !== 'claude' && noModels(h))] : tabs;
  const rows = [...builtIns.map((h) => builtInRow(view, h, noModels(h))),
    ...(claude ? PROVIDERS.filter((p) => a[p]).map((p) => providerRow(view, p)) : [])];
  const open = openKey(view, rows);

  const out = doc.createDocumentFragment();
  const list = el('div', 'sg-list sg-provs');
  for (const r of rows) list.append(rowNode(view, r, r.key === open));
  const found = el('div', 'sg-found-models pick-scroll');
  const total = rows.reduce((n, r) => n + r.rows.length, 0);

  // ── the search, and Add a provider ──
  const bar = el('div', 'sg-find-bar');
  const box = el('div', 'sg-search');
  const search = el('input', 'input sg-model-search'); search.type = 'search'; search.value = String(S.modelQuery || '');
  search.placeholder = total === 1 ? 'Search 1 model' : total ? `Search ${total} models` : 'Search models'; search.setAttribute('aria-label', 'Search models');
  box.append(icon(doc, 'search', 16), search);
  bar.append(box);
  const rest = claude ? PROVIDERS.filter((p) => !a[p]) : [];
  if (rest.length) {
    const add = btn(S.addProvider ? 'Close' : 'Add a provider', 'btn sg-add-provider', () => ctx.set({ addProvider: !S.addProvider }));
    add.setAttribute('aria-expanded', String(!!S.addProvider));
    bar.append(add);
  }
  if (total || rest.length) out.append(bar);
  if (rest.length && S.addProvider) {
    const tiles = el('div', 'sg-add-tiles');
    for (const p of rest) {
      const t = btn(null, 'sg-add-tile', () => connect(view, p)); t.dataset.value = p;
      const text = el('span', 'sg-line-text'); text.append(el('span', 'sg-line-name', PROVIDER_NAMES[p]), el('span', 'sg-line-sub', aboutLine(view, p)));
      t.append(markTile(doc, { kind: 'provider', key: p }), text);
      tiles.append(t);
    }
    out.append(tiles);
  }
  // Typing swaps the rows for the matches in place: the search keeps its focus and caret.
  const paintFound = () => {
    const q = String(S.modelQuery || '').trim();
    list.hidden = !!q; found.hidden = !q;
    found.replaceChildren(...(q ? foundNodes(view, rows, q) : []));
  };
  search.addEventListener('input', () => { ctx.set({ modelQuery: search.value }, { repaint: false }); paintFound(); });
  keepScroll(S, found, 'found');
  paintFound();
  out.append(list, found);
  if (!claude) out.append(el('p', 'hint sg-only-claude', NO_CLAUDE));
  else if (tabs.length > 1) out.append(el('p', 'hint sg-only-claude', ONLY_CLAUDE));
  const keys = vaultChoiceView(doc, { vault: S.detect?.vault, value: a.vault, onPick: (v) => ctx.edit((x) => { x.access.vault = v; }) });
  if (keys) out.append(keys);
  return out;
}

/** A repaint rebuilds a list: put it back where it was scrolled to. */
function keepScroll(S, node, key) {
  const kept = (S.listTop ||= {});
  node.addEventListener('scroll', () => { kept[key] = node.scrollTop; });
  const top = kept[key];
  if (top) queueMicrotask(() => { node.scrollTop = top; });
}

/** Connect a provider: its row opens, and nothing is added yet. */
function connect(view, name) {
  const { ctx, S } = view;
  ctx.set({ addProvider: false, openProvider: name, modelQuery: '' }, { repaint: false });
  ctx.edit((x) => {
    x.access[name] = true;
    // Ollama found by the check: its address is known, so connecting fills it.
    if (name === 'openai' && ollamaHere(S) && !x.access.openaiUrl) x.access.openaiUrl = OLLAMA_OPENAI_URL;
  });
}

// ── the rows ──

/**
 * The open row: the one a refused field sits in, else the one opened (or closed, '') by hand, else the first that waits
 * for something: a sign-in, an address, models to choose. That one stays open once it has them (guide.mjs forgets it
 * when the step is left).
 */
function openKey({ S, a }, rows) {
  const has = (key) => rows.some((r) => r.key === key);
  const field = /^access\.(\w+)\./.exec(S.errField || '')?.[1];
  if (has(field)) return field;
  if (S.openProvider === '' || has(S.openProvider)) return S.openProvider;
  const key = a.copilot && !a.copilotConnected && has('copilot') ? 'copilot'
    : a.openai && !String(a.openaiUrl || '').trim() && has('openai') ? 'openai' : rows.find((r) => r.blocks || r.todo)?.key;
  if (key) S.openProvider = key;
  return key || '';
}

/** A provider: its row and, open, its body. */
function rowNode(view, r, open) {
  const { ctx, doc, el, btn } = view;
  const box = el('div', `sg-provider${r.key === 'copilot' ? ' sg-copilot' : ''}`); box.dataset.provider = r.key;
  const id = `sg-prov-${r.key.replace(/[^a-z]+/gi, '-')}`;
  const head = btn(null, 'sg-list-head sg-src', () => ctx.set({ openProvider: open ? '' : r.key }));
  head.dataset.value = r.key; head.setAttribute('aria-expanded', String(open));
  if (open) head.setAttribute('aria-controls', id);
  const text = el('span', 'sg-line-text');
  text.append(el('span', 'sg-line-name', r.name), el('span', 'sg-line-sub', r.line));
  // One pill per row: what it gives (18 models, 2 of 23 added) or, amber, what to do (Sign in, Choose models, Add an
  // address). The account and the address are in the open row, so the head names no state of its own.
  head.append(r.mark, text);
  // The count keeps its place on every row, so the list reads down one column.
  const count = el('span', 'sg-count');
  if (r.todo) { count.dataset.todo = ''; count.textContent = r.todo; }
  else if (r.count != null) count.append(el('b', null, String(r.count)), ` ${r.of != null ? `of ${r.of} added` : r.count === 1 ? 'model' : 'models'}`);
  else count.dataset.empty = '';
  head.append(count, icon(doc, open ? 'chevron-up' : 'chevron-down', 16, 'ic sg-chev'));
  box.append(head);
  if (!open) return box;
  const body = el('div', 'sg-prov-body'); body.id = id;
  body.append(...r.body());
  if (r.kind && r.rows.length) body.append(...checklist(view, r));
  box.append(body);
  return box;
}

/** The models a provider's checklist and the search offer, with how many of them are added. */
function tally(view, kind) {
  const rows = pickRows(view, kind);
  const mine = new Set(view.a[pickKey(kind)] || []);
  const isOn = (r) => !!r.fixed || mine.has(r.id);
  return { rows, isOn, added: rows.filter(isOn).length };
}

/**
 * "Built in to {name}": the harness's own models and their sign-in. Usable: the featured names and how many; else how
 * to sign in. The sign-in steps say what to run in a terminal and check again past the cache.
 */
function builtInRow(view, h, blocks) {
  const { doc, S, el } = view;
  const isClaude = h === 'claude';
  const row = isClaude ? checkOf(S.detect, 'claude') : null;
  const all = builtInModels(view.gctx.catalog, h, { hidden: !isClaude });
  const usable = harnessModels(h, S.answers, view.gctx, { hidden: !isClaude }).some((m) => m.source === 'built-in');
  const signedIn = isClaude ? (!row || row.state === 'ok') : !blocks;
  const unknown = isClaude && !!row && (row.facts?.auth === 'unknown' || row.state === 'warn');
  const featured = featuredModels(view.gctx.catalog, h, S.saved?.settings?.roleDefaults).map((m) => m.label || m.id);
  const more = all.length - featured.length;
  const names = !featured.length ? 'Picks its own models' : more > 0 ? `${featured.join(', ')} and ${more} more` : joinNames(featured);
  const body = () => {
    const box = el('div', 'sg-signin');
    if (isClaude) {
      box.append(el('p', 'sg-signin-line', signedIn ? 'To switch accounts, run claude in a terminal, then /logout and /login. Then check again here.'
        : 'Run claude, then /login, in a terminal. Then check again here.'));
    } else box.append(el('p', 'sg-signin-line', signedIn ? `${harnessName(h)} runs on its own sign-in.` : 'Sign in once in a terminal. Then check again here.'));
    // As Copilot's connected line: the words on the left, the command and Check again on the right of the same line.
    const bar = el('div', 'sg-signin-actions');
    const command = isClaude ? 'claude' : signInCommand(h);
    if (command) bar.append(commandBox(doc, command));
    bar.append(recheckButton(view));
    box.append(bar);
    // Signed out: say which config folder the CLI read; a server with another HOME reads another sign-in.
    const dir = isClaude ? row?.facts?.configDirectory : null;
    if (!signedIn && dir) box.append(el('p', 'hint sg-claude-where', claudeCheckedWhere(dir)));
    if (S.claudeChecked) box.append(el('p', 'hint sg-claude-checked', S.claudeChecked));
    return [box];
  };
  return { key: `builtin.${h}`, name: `Built in to ${harnessName(h)}`, mark: markTile(doc, { kind: 'harness', key: h, size: 'lg' }),
    line: usable || !isClaude ? names : unknown ? 'Worca couldn’t tell whether it is signed in.' : 'Its own models come with a sign-in. Optional.',
    blocks, count: usable && all.length ? all.length : null, todo: usable ? '' : 'Sign in', kind: null, body,
    rows: usable ? all.map((m) => ({ id: m.id, catalogId: m.id, name: m.label || m.id, fixed: 'builtin', blocked: '' })) : [] };
}
/** "A, B and C". */
const joinNames = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
/** Check again: "Checking…" and disabled while the shell's detect is out; the pressed button keeps the focus. */
function recheckButton(view) {
  const { S, btn, ctx } = view;
  const b = btn(S.claudeChecking ? 'Checking…' : 'Check again', 'btn btn-sm sg-recheck', (e) => { void ctx.flows.recheck({ button: e.currentTarget }); });
  b.disabled = !!S.claudeChecking;
  return b;
}

const ollamaHere = (S) => checkOf(S.detect, 'ollama')?.state === 'ok';
/** What a provider is, in one line. */
function aboutLine({ S }, name) {
  if (name === 'copilot') return 'Models from your Copilot plan';
  if (name === 'openai') return `Any server with the OpenAI API${ollamaHere(S) ? '. Ollama found here.' : ''}`;
  return 'Any gateway with the Anthropic API';
}

/** Copilot, OpenAI-compatible or Anthropic-compatible, connected. */
function providerRow(view, name) {
  const { doc, S, a } = view;
  const r = { key: name, kind: name === 'anthropic' ? null : name, name: PROVIDER_NAMES[name], line: aboutLine(view, name),
    mark: markTile(doc, { kind: 'provider', key: name, size: 'lg' }), rows: [], count: null, todo: '' };
  if (name === 'copilot') {
    if (!a.copilotConnected) r.todo = 'Sign in';
    r.body = () => copilotBody(view);
  } else {
    if (!String(a[`${name}Url`] || '').trim()) r.todo = 'Add an address';
    r.body = () => endpointBody(view, name);
  }
  if (r.todo || name === 'anthropic') return r;
  const t = tally(view, name);
  Object.assign(r, t);
  if (t.rows.length) { if (t.added) { r.count = t.added; r.of = t.rows.length; } else r.todo = 'Choose models'; }
  else {
    // Nothing was listed yet: what the catalogue already has from it.
    const have = view.gctx.catalog.filter((m) => m?.bridged === name).length;
    if (have) r.count = have;
  }
  return r;
}

/** The credential broker's note: what it keeps, and its key page when that is an http(s) address. */
function brokerNote(view, text, linkText) {
  const { el, S } = view;
  const p = el('p', 'hint sg-broker', text);
  const href = safeHttpUrl(S.saved.providers?.broker?.keyPage);
  if (href) {
    const link = el('a', 'link', linkText); link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer';
    p.append(' ', link);
  }
  return p;
}

/** A labelled field whose input carries its apply field (markField). */
function field(view, label, control, saField, cls) {
  const { el } = view;
  const f = el('div', `field sg-field ${cls}`);
  control.dataset.saField = saField;
  control.id = `sg-${saField.replace(/[^a-z0-9]+/gi, '-')}`;
  const l = el('label', null, label); l.htmlFor = control.id;
  f.append(l, control);
  return f;
}
function textInput(view, type, value, onValue, attrs = {}) {
  const i = view.el('input', 'input'); i.type = type; i.value = value ?? '';
  for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v);
  i.addEventListener('input', () => onValue(i.value));
  return i;
}

/**
 * Remove a provider that this guide added and nothing is saved for: it sends nothing then (a code on screen goes with
 * it). Never while a role or Chat names one of its imports ("In use on Roles"): the Apply would name a model it does
 * not import. A saved provider has no Remove: Models › Providers removes it.
 */
function removeButton(view, name) {
  const { ctx, btn, S } = view;
  const pv = S.saved?.providers || {};
  if (name === 'copilot' ? view.a.copilotConnected : pv[name]?.configured) return null;
  const inUse = () => namedImports(S.answers, name, S.openaiKnown).length > 0;
  const b = btn('Remove', 'btn btn-sm sg-provider-close', () => {
    if (inUse()) return;
    if (name === 'copilot') { if (S.cpBusy) return; view.flow.cancel(); ctx.set({ cpSwitch: false }, { repaint: false }); }
    ctx.set({ openProvider: '' }, { repaint: false });
    ctx.edit((x) => { x.access[name] = false; });
  });
  b.dataset.value = name; b.setAttribute('aria-label', `Remove ${PROVIDER_NAMES[name]}`);
  if (inUse()) { b.disabled = true; b.title = IN_USE; }
  return b;
}

/** OpenAI-compatible or Anthropic-compatible, open: the address, the key and, for OpenAI-compatible, Find models. */
function endpointBody(view, name) {
  const { ctx, S, a, el, btn } = view;
  const broker = !!S.saved.providers?.broker?.enabled; const pv = S.saved.providers || {};
  const out = [];
  const typed = (key) => (v) => ctx.edit((x) => { x.access[key] = v; }, { repaint: false });
  const row = el('div', 'sg-provider-row');
  const find = name === 'openai' ? btn(S.openaiFinding ? 'Finding…' : 'Find models', 'btn sg-find', () => { void ctx.flows.findOpenaiModels(); }) : null;
  // Typing repaints only the foot (the field keeps its caret): Find models follows the address in place.
  const typedUrl = (v) => {
    typed(`${name}Url`)(v);
    if (find) find.disabled = !!S.openaiFinding || !String(v || '').trim();
  };
  row.append(field(view, 'Address', textInput(view, 'url', a[`${name}Url`], typedUrl,
    { placeholder: name === 'openai' ? 'http://localhost:11434/v1' : 'https://llm.example.com', spellcheck: 'false' }), `access.${name}.baseUrl`, 'sg-url'));
  if (!broker) {
    const key = textInput(view, 'password', a[`${name}Key`], typed(`${name}Key`), { autocomplete: 'off', placeholder: pv[name]?.keyMasked || 'API key, or ${VAR}' });
    key.classList.add('sg-key');
    row.append(field(view, 'API key', key, `access.${name}.apiKey`, 'sg-key-field'));
  }
  if (find) { find.disabled = !!S.openaiFinding || !String(a.openaiUrl || '').trim(); row.append(find); }
  const remove = removeButton(view, name);
  if (remove) { remove.classList.remove('btn-sm'); row.append(remove); }
  out.push(row);
  if (!broker && pv[name]?.keyMasked) out.push(el('p', 'hint sg-key-saved', 'A key is saved. Type a new one to replace it.'));
  if (broker) out.push(brokerNote(view, 'Keys are kept by the credential broker. Add this one on its key page.', 'Open the key page'));
  if (name === 'openai' && S.openaiLine) out.push(el('p', 'hint err sg-find-line', S.openaiLine));
  return out;
}

// ── GitHub Copilot ──

/** The ask a move shows: where the account goes, and why it is signed out. `to` is null while the typed host is not valid yet. */
const moveTitle = (m) => `Switch to ${m.to || 'your GHE.com tenant'}?`;
const moveLine = (a, m) => `This signs you out of GitHub Copilot${a.copilotLogin ? ` (@${a.copilotLogin})` : ''}, because the sign-in belongs to ${m.from || 'your GHE.com tenant'}.`;

/** One row of the Copilot card: a badge, a title and a line, then its buttons. */
function cpRow(view, mark, title, line, cls = '') {
  const { el } = view;
  const li = el('li', `sg-row${cls ? ` ${cls}` : ''}`);
  const main = el('div', 'sg-row-main');
  main.append(el('div', 'sg-row-name', title));
  if (line) main.append(el('div', 'sg-row-line', line));
  li.append(...(mark ? [mark] : []), main);
  return li;
}

/** GitHub Copilot, open: the plan and Sign in while signed out, else the account with Change plan and Use another account. */
function copilotBody(view) {
  const { ctx, doc, S, a, el, btn, flow } = view;
  const broker = !!S.saved.providers?.broker?.enabled; const pv = S.saved.providers || {};
  const out = [];
  if (broker) {
    out.push(brokerNote(view, 'The Copilot sign-in is kept by the credential broker.', 'Open key page'));
    const li = a.copilotConnected
      ? cpRow(view, badge(doc, 'green', 'OK'), 'GitHub Copilot is signed in on the key page.')
      : cpRow(view, badge(doc, 'amber', 'Check'), 'Sign in on the key page, then come back here.', S.cpChecked);
    if (!a.copilotConnected) {
      const again = btn('Check again', 'btn btn-sm sg-cp-recheck', () => { void flow.recheck(); });
      again.disabled = !!S.cpChecking; li.append(again);
    }
    const list = el('ul', 'sg-rows sg-cp'); list.append(li);
    const remove = removeButton(view, 'copilot'); if (remove) li.append(remove);
    out.push(list);
    return out;
  }
  const moved = copilotHostMove(S.saved, S.answers);
  const on = copilotBlockHost(pv.copilot);   // where a sign-in lives: the saved host
  const signIn = () => {
    const go = btn('Sign in with GitHub', 'btn btn-sm sg-cp-signin', () => { void flow.signIn(); });
    go.disabled = !!S.cpFlow || !!S.cpBusy;
    return go;
  };
  const canSignIn = !a.copilotConnected && !S.cpFlow?.error;
  // The plan: always while signed out; once connected after Change plan, or while a move asks.
  if (!a.copilotConnected || S.cpPlanOpen || moved) {
    const tenant = a.copilotAccount === GHE_COM_ACCOUNT_TYPE;
    // A pick changes what a pending sign-in is bound to, so a code on screen (or a save in flight) is dropped first.
    const seg = el('div', 'seg sg-cp-plans'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Plan');
    for (const [v, t] of COPILOT_PLANS) {
      const b = btn(t, null, () => {
        if (v === a.copilotAccount) return;
        flow.cancel(); ctx.set({ cpSwitch: false }, { repaint: false });
        ctx.edit((x) => { x.access.copilotAccount = v; });
      });
      b.dataset.value = v; b.setAttribute('aria-pressed', String(v === a.copilotAccount));
      seg.append(b);
    }
    const bar = el('div', 'sg-provider-actions'); bar.append(seg);
    const remove = removeButton(view, 'copilot');
    if (!tenant && canSignIn) bar.append(signIn());
    if (remove) bar.append(remove);
    out.push(bar);
    if (tenant) {
      // Typing repaints only when it dropped a code or flipped the "moved" state: a repaint on every key would swap the
      // Sign in and Switch buttons between a press and its click. Otherwise the ask's title follows in place.
      const host = textInput(view, 'text', a.copilotHost, (v) => {
        const wasMoved = !!copilotHostMove(S.saved, S.answers);
        ctx.edit((x) => { x.access.copilotHost = v; }, { repaint: false });
        if (flow.cancel() || !!copilotHostMove(S.saved, S.answers) !== wasMoved) ctx.repaint();
        else {
          const m = copilotHostMove(S.saved, S.answers); const t = host.closest('.sg-prov-body')?.querySelector('.sg-cp-move-title');
          if (m && t) t.textContent = moveTitle(m);
        }
      }, { placeholder: 'acme.ghe.com', autocomplete: 'off', spellcheck: 'false' });
      host.classList.add('sg-cp-host');
      const row = el('div', 'sg-provider-row');
      row.append(field(view, 'GHE.com host', host, HOST_FIELD, 'sg-cp-host-field'));
      if (canSignIn) { const go = signIn(); go.classList.remove('btn-sm'); row.append(go); }
      out.push(row, el('p', 'hint sg-cp-host-hint', 'Your tenant. Sign-in, models and quota then use it.'));
    }
  }
  if (!on) out.push(el('p', 'hint sg-cp-nohost', 'No valid GHE.com host is saved.'));
  const savedLine = S.cpSavedHost && on === S.cpSavedHost ? `GitHub Copilot is saved on ${S.cpSavedHost}.` : '';
  if (savedLine) out.push(el('p', 'hint sg-cp-saved', `${savedLine} It stays saved if you close setup.`));
  if (a.copilotConnected) {
    // A plan or host that moves the sign-in to another GitHub host asks first (the server signs the account out in the
    // same write); otherwise Use another account: sign out, then the device sign-in starts here.
    const li = cpRow(view, null, `Connected as @${a.copilotLogin || 'github'}${on ? ` · ${on}` : ''}`, null, 'sg-cp-on');
    if (!S.cpPlanOpen && !moved) li.append(btn('Change plan', 'btn btn-sm sg-cp-plan', () => ctx.set({ cpPlanOpen: true })));
    if (!S.cpSwitch && !moved) li.append(btn('Use another account', 'btn btn-sm sg-cp-switch', () => ctx.set({ cpSwitch: true })));
    const list = el('ul', 'sg-rows sg-cp'); list.append(li);
    if (moved) {
      const ask = cpRow(view, badge(doc, 'amber', 'Check'), moveTitle(moved), moveLine(a, moved), 'sg-cp-move');
      ask.querySelector('.sg-row-name').classList.add('sg-cp-move-title');
      const go = btn('Switch and sign in', 'btn btn-sm sg-cp-move-go', () => { void flow.move(); });
      go.disabled = !!S.cpBusy;
      // The save is already out once busy: Cancel could not send nothing, so it waits for the answer.
      const cancel = btn('Cancel', 'btn btn-sm sg-cp-move-cancel', () => { flow.cancelMove(); });
      cancel.disabled = !!S.cpBusy;
      ask.append(go, cancel);
      list.append(ask);
    } else if (S.cpSwitch) {
      const ask = cpRow(view, badge(doc, 'amber', 'Check'), 'Sign out of GitHub Copilot?', 'Models bridged through Copilot stop working until you sign in again.', 'sg-cp-ask');
      const go = btn('Sign out and sign in again', 'btn btn-sm sg-cp-switch-go', () => { void flow.signOut(); });
      go.disabled = !!S.cpBusy;
      ask.append(go, btn('Cancel', 'btn btn-sm sg-cp-switch-cancel', () => ctx.set({ cpSwitch: false })));
      list.append(ask);
    }
    out.push(list);
  } else if (S.cpFlow?.error) {
    // The device code expired or was refused: say so, and start over.
    const expired = /expire/i.test(S.cpFlow.error);
    const li = cpRow(view, badge(doc, 'red', 'Not signed in'), expired ? EXPIRED_LINE : S.cpFlow.error, null, 'sg-cp-failed');
    li.append(btn('Start again', 'btn btn-sm sg-cp-again', () => { flow.cancel(); void flow.signIn(); }));
    const list = el('ul', 'sg-rows sg-cp-fail'); list.append(li); out.push(list);
  } else if (S.cpFlow) {
    // The device box polls by itself (copilot-flow.mjs): its Cancel drops the code.
    const box = renderCopilotSignIn(S.cpFlow, { doc, bordered: true });
    box.querySelector('.mv-cp-cancel')?.addEventListener('click', () => { flow.cancel(); ctx.repaint(); });
    out.push(box);
  }
  return out;
}

// ── the models of a provider (Copilot and OpenAI-compatible) ──

/**
 * The rows a checklist offers: `{ id (what the pick stores), catalogId, name, fixed ('catalog' | 'role' | null), blocked, gone }`.
 * Copilot: the models GitHub's own picker shows, picked by id without `copilot-`; OpenAI-compatible: the endpoint's rows,
 * picked by their plain id, then the picks this address did not list (`gone`), so a pick never leaves the screen.
 */
function pickRows(view, kind) {
  const { S, a, named } = view;
  if (kind === 'copilot') {
    const pending = pendingCopilotModels(S.copilotModels);
    return S.copilotModels.filter((m) => m && m.pickerEnabled !== false).map((m) => {
      // Inside the Copilot row the "(Copilot)" suffix says nothing; a name that repeats keeps its model id.
      const label = m.inCatalog ? (m.name || m.id) : (pending.find((p) => p.id === m.catalogId)?.label || m.name || m.id).replace(/ \(Copilot\)$/, '');
      const fixed = m.inCatalog ? 'catalog' : named.has(m.catalogId) ? 'role' : null;
      return { id: String(m.catalogId || '').replace(/^copilot-/, '') || m.id, catalogId: m.catalogId, name: label, fixed, blocked: '' };
    });
  }
  const row = (m, gone = false) => ({ id: m.id, catalogId: m.catalogId || m.id, name: m.name || m.id,
    fixed: m.inCatalog ? 'catalog' : named.has(m.catalogId || m.id) && (a.openaiImportModels || []).includes(m.id) ? 'role' : null,
    blocked: m.importable === false ? (m.blocked || 'Cannot be imported') : '', gone });
  // By name, as Copilot's list comes from the server: a server lists its models in no order of its own.
  const listed = S.openaiModels.filter(Boolean).sort((x, y) => String(x.name || x.id).localeCompare(String(y.name || y.id), undefined, { numeric: true }));
  const lost = (a.openaiImportModels || []).filter((id) => !listed.some((m) => m.id === id));
  return [...listed.map((m) => row(m)), ...lost.map((id) => row({ ...((S.openaiKnown || []).find((m) => m?.id === id) || { id }), inCatalog: false }, true))];
}
/** The list the checklist's picks are written to. */
const pickKey = (kind) => (kind === 'copilot' ? 'pickedImports' : 'openaiImportModels');

/** What the picks of `kind` can still do: write them, and how many more fit under the server's limit. */
function picks(view, kind) {
  const { ctx, a } = view;
  const key = pickKey(kind);
  const { rows } = tally(view, kind);
  // What counts toward the cap: every id the import would carry (Copilot's sum includes the role picks).
  const total = () => (kind === 'copilot' ? new Set([...(a[key] || []), ...rows.filter((r) => r.fixed === 'role').map((r) => r.id)]).size : (a[key] || []).length);
  const write = (list) => ctx.edit((x) => { x.access[key] = list; });
  return {
    full: total() >= MAX_PICKS,
    toggle: (id, on) => write(on ? [...(a[key] || []), id] : (a[key] || []).filter((x) => x !== id)),
    addAll: (list) => {
      const next = [...(a[key] || [])]; let room = MAX_PICKS - total();
      for (const r of list) {
        if (room <= 0) break;
        if (r.fixed || r.blocked || next.includes(r.id)) continue;
        next.push(r.id); room--;
      }
      write(next);
    },
    // Clear keeps what a role or Chat names (its row stays ticked, "In use on Roles"): for Copilot syncImports adds
    // those back on its own; an OpenAI-compatible pick is only imported while it is in this list.
    clear: () => write(kind === 'copilot' ? [] : rows.filter((r) => r.fixed === 'role').map((r) => r.id)),
  };
}

/** One model: its tick, mark and name; on the right why its tick cannot change. */
function modelRow(view, kind, r, { on, full }) {
  const { doc, el } = view;
  const li = el('li', 'sg-pick-row'); li.dataset.id = r.catalogId || r.id;
  const mark = () => modelMark(doc, { id: r.catalogId || r.id, label: r.name }, 'sm');
  if (!kind) {
    const line = el('div', 'sg-pick-label');
    line.append(mark(), el('span', 'sg-pick-name', r.name), el('span', 'sg-pick-why', 'Included'));
    li.append(line);
    return li;
  }
  const label = el('label', 'sg-pick-label');
  const cb = el('input', 'sg-pick-cb'); cb.type = 'checkbox';
  cb.value = r.id; cb.dataset.value = `${kind}:${r.id}`; cb.checked = on;
  cb.disabled = !!r.fixed || !!r.blocked || (full && !on);
  if (r.fixed === 'role') label.title = IN_USE;
  else if (r.fixed === 'catalog') label.title = 'Already in the catalogue';
  else if (r.blocked) label.title = r.blocked;
  cb.addEventListener('change', () => picks(view, kind).toggle(r.id, cb.checked));
  label.append(cb, mark(), el('span', 'sg-pick-name', r.name));
  const why = r.fixed === 'role' ? IN_USE : r.blocked || (r.gone ? 'Not at this address' : '');
  if (why) label.append(el('span', 'sg-pick-why', why));
  li.append(label);
  return li;
}

/** An open row's models: how many are added (or what to do while none is), the ticks, then a foot: the pager on the
 *  left, Add all and Clear on the right. */
function checklist(view, r) {
  const { S, el, btn } = view;
  const kind = r.kind; const p = picks(view, kind);
  const { rows, isOn, added } = tally(view, kind);
  const bar = el('div', 'sg-pick-bar'); bar.dataset.kind = kind;
  const words = el('div', 'sg-pick-words');
  const name = PROVIDER_NAMES[kind];
  let acts;
  const all = btn(added ? 'Add all' : `Add all ${rows.length}`, 'btn btn-sm sg-pick-all', () => p.addAll(rows));
  all.dataset.value = kind; all.setAttribute('aria-label', `Add all models from ${name}`); all.disabled = p.full || rows.every((x) => isOn(x) || x.blocked);
  if (added) {
    words.append(el('span', 'sg-pick-title', `${added} of ${rows.length} models added`));
    const clear = btn('Clear', 'btn btn-sm sg-pick-clear', p.clear);
    clear.dataset.value = kind; clear.setAttribute('aria-label', `Clear models from ${name}`); clear.disabled = !rows.some((x) => isOn(x) && !x.fixed);
    bar.append(words);
    acts = [all, clear];
  } else {
    words.append(el('span', 'sg-pick-title', 'Tick the models you want to add'), el('span', 'hint sg-pick-none', 'None are added yet. You can also search for one above.'));
    bar.append(words);
    acts = [all];
  }
  // Up to three columns read top to bottom, a page at a time: no scroll of its own, so never one inside the step's.
  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const page = Math.min(Math.max(0, S.pickPage?.[kind] || 0), Math.max(0, pages - 1));
  const list = el('ul', 'sg-pick-list'); list.dataset.kind = kind;
  for (const x of rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) list.append(modelRow(view, kind, x, { on: isOn(x), full: p.full }));
  const foot = el('div', 'sg-pick-foot'); foot.dataset.kind = kind;
  const end = el('div', 'sg-pick-acts'); end.append(...acts);
  foot.append(pages > 1 ? pagerNode(view, kind, page, rows.length) : el('span', 'sg-pager-none'), end);
  return [bar, list, foot, ...(p.full ? [el('p', 'hint sg-pick-cap', CAP_LINE)] : [])];
}

/** Under a checklist of more than one page, on the left: ‹ › to the page before and after, then which models show. */
function pagerNode(view, kind, page, total) {
  const { ctx, doc, S, el, btn } = view;
  const last = Math.ceil(total / PAGE_SIZE) - 1;
  const wrap = el('div', 'sg-pager'); wrap.dataset.kind = kind;
  const from = page * PAGE_SIZE + 1; const to = Math.min(total, from + PAGE_SIZE - 1);
  for (const [dir, ic, label, to2, off] of [['prev', 'chevron-left', 'Previous models', page - 1, page === 0], ['next', 'chevron', 'Next models', page + 1, page === last]]) {
    const b = btn('', 'btn btn-sm btn-icon sg-page', () => {
      ctx.set({ pickPage: { ...S.pickPage, [kind]: to2 } });
      // The repaint drops the pressed button: focus its new self, or the other one at either end.
      const again = (d) => doc.querySelector(`#setup-modal .sg-page[data-value="${kind}:${d}"]:not([disabled])`);
      (again(dir) || again(dir === 'prev' ? 'next' : 'prev'))?.focus({ preventScroll: true });
    });
    b.append(icon(doc, ic, 16)); b.dataset.value = `${kind}:${dir}`; b.setAttribute('aria-label', label); b.disabled = off;
    wrap.append(b);
  }
  wrap.append(el('span', 'hint sg-pager-at', `${from}–${to} of ${total}`));
  return wrap;
}

/** What the search found: a group per provider with its matches, or that nothing matches. */
function foundNodes(view, rows, q) {
  const { doc, el, btn } = view;
  const want = q.toLowerCase();
  const out = [];
  for (const r of rows) {
    const hits = r.rows.filter((m) => `${m.name} ${m.id}`.toLowerCase().includes(want));
    if (!hits.length) continue;
    const group = el('section', 'sg-group'); group.dataset.provider = r.key;
    const head = el('div', 'sg-group-head');
    const mark = r.kind ? markTile(doc, { kind: 'provider', key: r.kind, size: 'sm' }) : markTile(doc, { kind: 'harness', key: r.key.split('.')[1], size: 'sm' });
    head.append(mark, el('h3', 'sg-group-name', r.name), el('span', 'sg-group-count', hits.length === 1 ? '1 match' : `${hits.length} matches`));
    const p = r.kind ? picks(view, r.kind) : null;
    if (p && hits.some((m) => !r.isOn(m) && !m.blocked)) {
      const all = btn('Add all', 'btn btn-sm sg-found-all', () => p.addAll(hits));
      all.dataset.value = r.key; all.disabled = p.full; all.setAttribute('aria-label', `Add all matches from ${r.name}`);
      head.append(all);
    }
    const list = el('ul', 'sg-group-list');
    for (const m of hits) list.append(modelRow(view, r.kind, m, { on: r.kind ? r.isOn(m) : true, full: !!p?.full }));
    group.append(head, list);
    out.push(group);
  }
  if (!out.length) out.push(el('p', 'hint sg-pick-none', `No model matches “${q}”.`));
  return out;
}

// ── Keys are saved ──

/**
 * "Keys are saved": the secret vault choice (docs/secrets.md), or null when there is nothing to offer. Offered only on a
 * native install with the vault on, a key store that can be used and keys still in their files (detect `vault`): In
 * files (the default, nothing sent) or In the vault (Apply runs the key store's check, then moves them). With the vault
 * already on, one line says so. `value`: 'move' | undefined; `onPick(v)`.
 */
export function vaultChoiceView(doc, { vault, value, onPick } = {}) {
  if (!vault || vault.state === 'container' || ['disabled', 'unavailable', 'kept'].includes(vault.state)) return null;
  const el = (tag, cls, text) => make(doc, tag, cls, text);
  const box = el('section', 'sg-keys');
  // The title, with the docs link at the end of its line.
  const head = el('div', 'sg-keys-head');
  const more = el('span', 'hint sg-keys-docs');
  more.append(docsLink(doc, 'secrets', 'Secrets and the vault'));
  head.append(el('h3', 'sg-section-title', KEYS_TITLE), more);
  box.append(head);
  const text = (name, line, cls = '') => {
    const t = el('span', `sg-tile-text${cls}`);
    t.append(el('span', 'sg-tile-name', name), el('span', 'sg-tile-line sg-keys-line', line));
    return t;
  };
  if (!vault.offer) {
    // The vault is on: one card, as a provider row reads.
    const card = el('div', 'sg-keys-card');
    card.append(markTile(doc, { kind: 'glyph', key: 'lock', size: 'lg' }),
      text('Secret vault is on', `Saved keys are encrypted, with the key in ${vault.label}.${vault.settingsKeys === false ? ` ${SETTINGS_KEYS_IN_FILE_TEXT}` : ''}`));
    box.append(card);
    return box;
  }
  // Keys still in their files: two tiles, as the harness tiles pick, each saying what it does.
  const now = value === 'move' ? 'move' : 'keep';
  const n = vault.inFiles;
  const tiles = el('div', 'sg-tiles sg-keys-pick'); tiles.setAttribute('role', 'group'); tiles.setAttribute('aria-label', KEYS_TITLE);
  for (const [v, name, glyph, line] of [
    ['keep', 'In files', 'file', `${n} saved ${n === 1 ? 'secret stays in its file' : 'secrets stay in their files'}, readable only by your user.`],
    ['move', 'In the vault', 'lock', `Encrypted, with the key in ${vault.label}. Worca checks it first, then moves ${n === 1 ? 'it' : `all ${n}`}.`],
  ]) {
    const b = makeButton(doc, null, 'sg-tile sg-keys-tile', () => { if (v !== now) onPick?.(v === 'move' ? 'move' : undefined); });
    b.dataset.value = v; b.setAttribute('aria-pressed', String(v === now));
    const top = el('span', 'sg-keys-tile-top');
    const dot = el('span', 'sg-tile-dot'); dot.setAttribute('aria-hidden', 'true'); dot.append(icon(doc, 'check', 10));
    top.append(markTile(doc, { kind: 'glyph', key: glyph, size: 'lg' }), text(name, line), dot);
    b.append(top);
    tiles.append(b);
  }
  box.append(tiles);
  return box;
}
