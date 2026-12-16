// ui/public/setup-assistant/step-welcome.mjs — the setup guide's first step, Welcome (boards 02, 15, 16, 22, 23, 24).
// What a harness and a provider are, what the machine check found, the team item, and one list of what needs a look.
// Every item's and row's words come from welcomeFindings (answers.mjs); the team item switches the answers through
// teamSwitch. Pure DOM over the guide's context (guide.mjs GuideCtx).
import { markTile, markUrl } from '../models/brand-marks.mjs';
import { infoTip } from '../bridge-view.mjs';
import { welcomeFindings, teamSwitch } from './answers.mjs';
import { el as make, button as makeButton, badge, commandBox } from './ui.mjs';

const FAILED_BODY = 'Worca continues without it. Every step still works; nothing is filled in for you.';
/** Found items with a mark of the icon pack that no brand-marks table names: the pack's own file. */
const PACK_MARKS = Object.freeze({ ollama: 'ollama', gh: 'github' });
/** Found items the pack has no file for: a plain tile with the house icon. */
const GLYPH_MARKS = Object.freeze({ git: 'git', docker: 'cube', e2b: 'cloud', proxyEnv: 'globe' });
/** Welcome's found groups, in order: the title and its ⓘ (what the two words the next steps use mean). */
const FOUND_GROUPS = Object.freeze([
  { id: 'harness', title: 'Harnesses', line: 'Do the coding work', tip: 'A harness is the coding tool that does the work, like Claude Code or Codex. You choose which ones Worca uses next.' },
  { id: 'provider', title: 'Model providers', line: 'Give the harnesses models', tip: 'A provider gives a harness its models: a subscription, an API key or a local server. You add them on Models.' },
  { id: 'tool', title: 'Tools', line: 'Used by your runs', tip: '' },
]);

/**
 * A small mark tile for a found item or card: the harness's, Anthropic's for the API key, the pack's own file for
 * Ollama and GitHub; null when the pack has none. Decorative: the item's text names it.
 */
function markFor(doc, key, size) {
  if (key.startsWith('harness.')) return markTile(doc, { kind: 'harness', key: key.slice('harness.'.length), size });
  if (key === 'apiKey') return markTile(doc, { kind: 'provider', key: 'anthropic', size });
  if (Object.hasOwn(GLYPH_MARKS, key)) return markTile(doc, { kind: 'glyph', key: GLYPH_MARKS[key], size });
  if (key.startsWith('timeout.') && size === 'sm') return markTile(doc, { kind: 'glyph', key: 'alert', size });
  if (!Object.hasOwn(PACK_MARKS, key)) return null;
  return packTile(doc, PACK_MARKS[key], size);
}
/** markTile's markup for a pack file it has no table entry for (span.mdl-mark > img, alt empty). */
function packTile(doc, slug, size) {
  const tile = doc.createElement('span');
  tile.className = size === 'md' ? 'mdl-mark' : `mdl-mark ${size}`;
  const img = doc.createElement('img');
  img.setAttribute('src', markUrl(slug)); img.setAttribute('alt', '');
  tile.append(img);
  return tile;
}

/** Paint Welcome's body. Returns the step's nodes as one fragment, so each section sits in the body's own gap. */
export function paintWelcome(ctx) {
  const { doc, S } = ctx;
  const el = (tag, cls, text) => make(doc, tag, cls, text);
  const btn = (text, cls, on) => makeButton(doc, text, cls, on);
  const out = doc.createDocumentFragment();
  const findings = welcomeFindings(S.detect);

  // ── Found on this machine: a row per group (harnesses, providers, tools), each title with its ⓘ ──
  const panel = el('div', 'sg-found-panel');
  for (const g of FOUND_GROUPS) {
    const items = findings.found.filter((f) => f.group === g.id);
    const team = g.id === 'tool' ? teamItem(ctx, el, btn) : null;
    if (!items.length && !team) continue;
    const row = el('div', 'sg-found-row'); row.dataset.group = g.id;
    // The harness tiles' words: the name, and a grey line under it.
    const head = el('div', 'sg-found-head');
    const name = el('div', 'sg-found-name-row');
    name.append(el('h3', 'sg-tile-name', g.title));
    if (g.tip) name.append(infoTip(doc, g.title, g.tip));
    head.append(name, el('span', 'sg-tile-line', g.line));
    const list = el('ul', 'sg-found');
    for (const f of items) {
      const li = el('li', 'sg-found-item'); li.dataset.key = f.key;
      if (f.title) li.title = f.title;
      const mark = markFor(doc, f.key, 'sm');
      if (mark) li.append(mark);
      li.append(el('span', 'sg-found-name', f.text));
      list.append(li);
    }
    if (team) list.append(team);
    row.append(head, list);
    panel.append(row);
  }
  if (panel.children.length) {
    const group = el('div', 'sg-found-group');
    group.append(el('h3', 'sg-section-title', 'Found on this machine'), panel);
    out.append(group);
  }

  // ── Couldn't check this machine (no detect answer) ──
  // Each card's button carries its card's key, so the repaint after a check puts the focus back on the one pressed.
  const recheckBtn = (key) => {
    const b = btn(S.claudeChecking ? 'Checking…' : 'Check again', 'btn btn-sm sg-look-act', () => { void checkAgain(ctx, b); });
    b.disabled = !!S.claudeChecking; b.dataset.value = key;
    return b;
  };
  if (findings.failed) {
    const list = el('div', 'sg-list');
    list.append(lookRow(doc, el, { key: 'detect', title: 'Couldn’t check this machine', body: FAILED_BODY, optional: false }, recheckBtn('detect')));
    out.append(list);
  }
  if (S.welcomeCheckLine) out.append(el('p', 'hint err sg-check-line', S.welcomeCheckLine));

  // ── Needs a look ──
  if (findings.look.length) {
    const group = el('div', 'sg-look-group');
    const rows = el('div', 'sg-list');
    group.append(el('h3', 'sg-section-title', 'Needs a look'), rows);
    for (const c of findings.look) {
      const act = c.action === 'network'
        ? btn('Set up proxy', 'btn btn-sm sg-look-act', () => setUpProxy(ctx))
        : recheckBtn(c.key);
      rows.append(lookRow(doc, el, c, act));
    }
    out.append(group);
  }
  return out;
}

/** One row: a mark, the title with its one badge, the body, the command to copy and the action button. */
function lookRow(doc, el, c, act) {
  const card = el('div', 'sg-look-card'); card.dataset.key = c.key;
  card.append(markFor(doc, c.key, 'md') || markTile(doc, { kind: 'glyph', key: 'alert' }));
  const main = el('div', 'sg-look-main');
  const head = el('div', 'sg-look-head');
  head.append(el('span', 'sg-look-title', c.title), c.optional ? badge(doc, 'grey', 'Optional') : badge(doc, 'amber', 'Check'));
  main.append(head, el('p', 'sg-look-body', c.body));
  card.append(main);
  if (c.command) card.append(commandBox(doc, c.command));
  card.append(act);
  return card;
}

/**
 * The team item. On a first start with a team record the shell keeps the answers with it (`on`) and without it
 * (`off`): "Using your team’s setup · Undo" while the team's values are in use, else "Your team shares a setup ·
 * Use it". Other entries never switch; they only report a team setup the check found, or a policy home's.
 */
function teamItem(ctx, el, btn) {
  const { S } = ctx;
  const sets = S.teamSets;   // the shell keeps both sets on a first start with a team record only
  const teamRow = (S.detect?.checks || []).find((c) => c?.id === 'teamSetup');
  const foundLine = teamRow?.state === 'ok' ? String(teamRow.line || '') : '';
  if (sets) {
    const using = (S.answers?.found?.team || []).length > 0 || !(sets.on?.found?.team || []).length;
    const li = el('li', 'sg-found-item sg-team'); li.dataset.key = 'team';
    if (foundLine) li.title = foundLine;
    li.append(el('span', 'sg-team-line', using ? 'Using your team’s setup' : 'Your team shares a setup'),
      btn(using ? 'Undo' : 'Use it', 'btn btn-sm sg-team-switch', () => ctx.edit((a) => { teamSwitch(a, sets.on, sets.off, !using); })));
    return li;
  }
  const homes = S.teamHomes || [];
  const line = foundLine || (homes.length ? `Your team policy recommends a setup (${homes.map((x) => x.home).join(', ')}).` : '');
  if (!line) return null;
  const li = el('li', 'sg-found-item sg-team-info'); li.dataset.key = 'team'; li.title = line;
  li.append(el('span', 'sg-found-name', 'Team setup'), badge(ctx.doc, 'team', 'Team'));
  return li;
}

/** "Set up proxy": Network, with Corporate proxy picked (an edit like any other: a passing Test no longer counts). */
function setUpProxy(ctx) {
  ctx.edit((a) => { a.network.mode = 'proxy'; }, { untest: ctx.S.answers.network.mode !== 'proxy', repaint: false });
  ctx.goTo('network');
}

/** Check again: the machine check once more (the shell's recheck replaces S.detect and repaints); a failure says why. */
async function checkAgain(ctx, b) {
  if (ctx.S.claudeChecking) return;
  // In place, like the button: a repaint would replace the pressed button while it is busy.
  ctx.set({ welcomeCheckLine: '' }, { repaint: false });
  b.closest('.sg-body')?.querySelector('.sg-check-line')?.remove();
  const ok = await ctx.flows.recheck({ button: b });
  if (!ok) ctx.set({ welcomeCheckLine: ctx.S.claudeChecked });
}
