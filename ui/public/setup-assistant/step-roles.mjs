// ui/public/setup-assistant/step-roles.mjs — the setup guide's fifth step, Roles, for the harness runs start on.
// Three choices: Worca's picks (or the harness decides, where Worca has none), one model for everything, or a model and
// an effort for each job. The chosen one is outlined and holds its own rows. Models are picked in the shared menu
// (models/model-picker.mjs), the effort on a track with a stop per level. Other harnesses keep what they have: Models ›
// Jobs changes them, Chat's own model and the rest. The answers change through ctx.edit, which also keeps the Copilot
// imports in step (syncImports). Pure DOM over the guide's context (guide.mjs GuideCtx).
import { openModelPicker, pickLabel, splitForPicker } from '../models/model-picker.mjs';
import { markTile, modelMark } from '../models/brand-marks.mjs';
import { roleEmptyLabel, ENGINE_EFFORTS } from '../engine-settings-view.mjs';
import { icon } from '../icons.mjs';
import { effortsOn, connectionOf, PROVIDER_LABELS } from '../../../src/shared/connections.mjs';
import { ROLE_LABELS, ROLE_SUBS, MODEL_ROLES, CLI_DECIDES, isCliDecides, decidesLabel } from '../../../src/shared/model-roles.mjs';
import { harnessShort, runHarness, pendingCopilotModels, rolesMode, worcaRoles, hasWorcaPicks, picksNeedSignIn, EFFORT_LABELS } from './answers.mjs';
import { el as make, button as makeButton, badge } from './ui.mjs';
import { picturesRow } from './pictures.mjs';

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Whether the guide is still on screen (a request answered after a close paints nothing). */
const live = (doc) => !!doc.getElementById('setup-modal');

/** Paint Roles' body: the team line, the three choices, the team models no source offers, the other harnesses. */
export function paintRoles(ctx) {
  const { doc, S } = ctx;
  const el = (tag, cls, text) => make(doc, tag, cls, text);
  const btn = (text, cls, on) => makeButton(doc, text, cls, on);
  const a = S.answers.access;
  // Copilot connected: its models still to import are in the menus. Roles asks for the list when Models never did.
  if (a.copilot && a.copilotConnected && !S.copilotModels.length && !S.copilotModelsAsked) {
    void Promise.resolve(ctx.flows.copilot.loadModels()).then(() => {
      if (S.step === 'roles' && S.copilotModels.length && live(doc)) ctx.repaint();
    });
  }
  const h = runHarness(S.answers);
  const catalog = pickerCatalog(S);
  const view = { ctx, doc, S, el, btn, h, catalog, mode: modeOf(S, h), short: harnessShort(h), picks: hasWorcaPicks(h, S.saved),
    offered: splitForPicker(catalog, h).primary };
  // Ready's "Pick another" (S.openRole, "<harness>.<role>"): that role's menu open.
  if (S.openRole) queueMicrotask(() => openRequested(view));

  const out = doc.createDocumentFragment();
  if ((S.answers.found?.team || []).some((k) => k.startsWith('models.'))) {
    const line = el('p', 'hint sg-team-line');
    line.append(badge(doc, 'team', 'Team'), doc.createTextNode(' Your team recommends these roles.'));
    out.append(line);
  }
  const list = el('div', 'sg-opts'); list.setAttribute('role', 'radiogroup'); list.setAttribute('aria-label', 'Models for each job');
  list.append(worcaChoice(view), oneChoice(view), eachChoice(view));
  out.append(list);
  // Pictures: the one more job, optional and off until set up. It saves at once (Save), not with Apply.
  out.append(picturesRow(ctx));
  // A team role no source here serves; "Your pick is kept." only when there is a pick to keep (ux-2-1).
  for (const u of (S.answers.found?.unmapped || []).filter((x) => (x?.harness || 'claude') === h)) {
    const p = el('p', 'hint sg-role-team');
    p.append(el('strong', 'sg-role-team-name', `Your team named ${u.upstream} for ${ROLE_LABELS[u.role] || u.role}.`),
      doc.createTextNode(` None of your sources offer it.${S.answers.models.modelRoles?.[h]?.[u.role]?.model ? ' Your pick is kept.' : ''}`));
    out.append(p);
  }
  return out;
}

/**
 * The menus' catalog: /api/config's models, the Copilot models still to import and the OpenAI-compatible picks. What was
 * ticked on Models is the person's own (custom 'global', as it is once Apply imported it), so the menu's first list has it.
 */
function pickerCatalog(S) {
  const a = S.answers.access;
  const rows = [...(Array.isArray(S.saved?.catalog) ? S.saved.catalog : [])];
  const has = (id) => rows.some((m) => m?.id === id);
  const ticked = (p) => (a.pickedImports || []).some((id) => id === p.upstream.model || `copilot-${id}` === p.id);
  if (a.copilot) for (const p of pendingCopilotModels(S.copilotModels)) if (!has(p.id)) rows.push(ticked(p) ? { ...p, custom: 'global' } : p);
  if (a.openai) {
    for (const id of a.openaiImportModels || []) {
      const row = (S.openaiKnown || []).find((m) => m?.id === id);
      const catalogId = row?.catalogId || id;
      if (!has(catalogId)) rows.push({ id: catalogId, label: row?.name || id, custom: 'global', upstream: { provider: 'openai', api: null, model: id } });
    }
  }
  return rows;
}

// ── the choice on screen ──

const rolesKey = (S, h) => JSON.stringify(S.answers.models.modelRoles?.[h] || {});
/**
 * The choice on screen: what the answers stand for (rolesMode), or the one the person pressed while the answers are
 * still the ones it was pressed with ("Choose for each job" starts on Worca's picks, which read as the first choice).
 */
function modeOf(S, h) {
  const asked = S.rolesPick;
  return asked && asked.h === h && asked.key === rolesKey(S, h) ? asked.mode : rolesMode(S.answers, S.saved, h);
}
/** Change this harness's roles and keep `mode` on screen. */
function change(view, mode, mutate) {
  const { ctx, S, h } = view;
  ctx.edit((x) => { mutate((x.models.modelRoles[h] ||= {}), x); S.rolesPick = { h, mode, key: rolesKey(S, h) }; });
}
/** Press a choice. What the one before it held is kept, so going back to it brings it back. */
function choose(view, mode) {
  const { S, h } = view;
  if (mode === view.mode) return;
  const kept = ((S.rolesKept ||= {})[h] ||= {});
  kept[view.mode] = structuredClone(S.answers.models.modelRoles?.[h] || {});
  change(view, mode, (_roles, x) => {
    x.models.modelRoles[h] = mode === 'worca' ? worcaRoles(h, S.saved) : structuredClone(kept[mode] || (mode === 'one' ? oneRoles(view) : kept[view.mode]));
  });
}
/** One model for everything starts on the everyday model, else any role's, else the first one the menu offers. */
function oneRoles({ S, h, offered }) {
  const now = S.answers.models.modelRoles?.[h] || {};
  const from = [now.everyday, now.deep, now.quick].find((v) => v?.model) || { model: S.saved?.settings?.roleDefaults?.[h]?.everyday?.model || offered[0]?.id };
  return Object.fromEntries(MODEL_ROLES.map((r) => [r, { ...from }]));
}

/** A choice: a radio with its words, outlined while chosen, with its own rows under them. */
function choice(view, mode, title, line, { recommended = false, off = '', body = null } = {}) {
  const { doc, el } = view;
  const on = view.mode === mode;
  const box = el('div', 'sg-opt'); box.dataset.mode = mode; if (on) box.dataset.on = '';
  const label = el('label', 'sg-opt-head');
  const radio = el('input', 'sg-opt-radio'); radio.type = 'radio'; radio.name = 'sg-roles-mode'; radio.value = mode; radio.dataset.value = mode;
  radio.checked = on; radio.disabled = !!off && !on;
  radio.addEventListener('change', () => { if (radio.checked) choose(view, mode); });
  const text = el('span', 'sg-opt-text');
  const name = el('span', 'sg-opt-name', title);
  if (recommended) name.append(' ', badge(doc, 'green', 'Recommended'));
  text.append(name, el('span', 'sg-opt-line', off || line));
  if (off) box.dataset.off = '';
  label.append(radio, text);
  box.append(label);
  if (body) box.append(body);
  return box;
}
const offLine = ({ offered, short }) => (offered.length ? '' : `Worca lists no ${short} models yet. You can add them later in Models.`);

function worcaChoice(view) {
  const { doc, S, el, h, catalog, picks, short } = view;
  if (!picks) return choice(view, 'worca', decidesLabel(short), `${short} picks the model, and Worca can’t know which one runs.`, { recommended: true });
  const strip = el('div', 'sg-picks');
  for (const r of MODEL_ROLES) {
    const pick = S.saved.settings.roleDefaults[h][r]; const id = pick.model;
    const m = catalog.find((x) => x?.id === id);
    const cell = el('div', 'sg-picks-item'); cell.dataset.role = r;
    // A tile as Settings' summary: the model in bold on top, the job in grey under it, the effort in a foot band.
    const text = el('span', 'sg-picks-text');
    text.append(el('span', 'sg-picks-model sg-tile-name', m?.label || id), el('span', 'sg-picks-role sg-tile-line', ROLE_LABELS[r]));
    const top = el('div', 'sg-picks-top'); top.append(modelMark(doc, markOf(m || { id }), 'md'), text);
    // The effort, as the job rows below name it: a pick that sets none runs at the harness's own default.
    const word = pick.effort ? EFFORT_LABELS[pick.effort] || pick.effort : 'Default';
    const eff = el('span', 'sg-picks-effort');
    const g = icon(doc, 'gauge', 14); g.setAttribute('aria-hidden', 'true');
    eff.append(g, doc.createTextNode(word));
    eff.title = pick.effort ? `${word} effort` : `${short} picks the effort`; eff.setAttribute('aria-label', `Effort: ${word}`);
    const foot = el('div', 'sg-picks-foot'); foot.append(eff);
    cell.append(top, foot);
    strip.append(cell);
  }
  return choice(view, 'worca', 'Worca’s picks', picksNeedSignIn(h, S.saved) ? 'These run once Claude Code is signed in. Until then, pick a model you have below.'
    : 'A strong model for planning, a fast one for small jobs.', { recommended: !picksNeedSignIn(h, S.saved), body: strip });
}

function oneChoice(view) {
  const { S, h } = view;
  const off = offLine(view);
  let body = null;
  if (view.mode === 'one') {
    const v = S.answers.models.modelRoles?.[h]?.everyday || null;
    const all = (value) => change(view, 'one', (roles) => { for (const r of MODEL_ROLES) roles[r] = { ...value }; });
    body = jobRows(view, [{ key: 'one', name: 'Every job', value: v,
      onPick: (next) => { if (next?.model) all(withModel(next.model, v, h, view.catalog)); },
      onEffort: (e) => { if (v?.model) all(e ? { model: v.model, effort: e } : { model: v.model }); } }]);
  }
  return choice(view, 'one', 'One model for everything', 'The same model and effort for planning, everyday work and small jobs.', { off, body });
}

function eachChoice(view) {
  const { S, h } = view;
  const off = offLine(view);
  let body = null;
  if (view.mode === 'each') {
    body = jobRows(view, MODEL_ROLES.map((r) => {
      const v = S.answers.models.modelRoles?.[h]?.[r] || null;
      return { key: r, name: ROLE_LABELS[r], sub: ROLE_SUBS[r], role: r, value: v, team: (S.answers.found?.team || []).includes(`models.modelRoles.${h}.${r}`),
        onPick: (next) => change(view, 'each', (roles) => {
          if (!next) delete roles[r];
          else if (isCliDecides(next)) roles[r] = { ...CLI_DECIDES };
          else roles[r] = withModel(next.model, v, h, view.catalog);
        }),
        onEffort: (e) => { if (v?.model) change(view, 'each', (roles) => { roles[r] = e ? { model: v.model, effort: e } : { model: v.model }; }); } };
    }));
  }
  return choice(view, 'each', 'Choose for each job', 'Set the model and effort for planning, everyday work and small jobs.', { off, body });
}

// ── the job rows: the job, its model, its effort ──

function jobRows(view, jobs) {
  const { doc, el } = view;
  const box = el('div', 'sg-jobs');
  const head = el('div', 'sg-job sg-job-head'); head.setAttribute('aria-hidden', 'true');
  head.append(el('span', null, 'Job'), el('span', null, 'Model'), el('span', null, 'Effort'));
  box.append(head);
  for (const j of jobs) {
    const row = el('div', 'sg-job'); row.dataset.job = j.key;
    const what = el('div', 'sg-job-text');
    const name = el('span', 'sg-job-name', j.name);
    if (j.team) name.append(' ', badge(doc, 'team', 'Team'));
    what.append(name);
    if (j.sub) what.append(el('span', 'sg-job-sub', j.sub));
    row.append(what, modelButton(view, j), effortTrack(view, j));
    box.append(row);
  }
  return box;
}

/** The model button: the model's mark, its name over where it comes from. It opens the shared menu. */
function modelButton(view, j) {
  const { ctx, doc, S, btn, el, h, catalog } = view;
  const own = j.value;
  const st = S.saved?.settings || {};
  const empty = roleEmptyLabel(h, j.role || 'everyday', { roleDefaults: isRecord(st.roleDefaults) ? st.roleDefaults : null, claudeAuth: st.claudeAuth || 'unknown', catalog, own });
  const decide = decidesLabel(view.short);
  let label; let source; let mark = null;
  if (own?.model) {
    const pl = pickLabel(own, catalog);
    label = pl.text; source = pl.missing ? '' : sourceOf(pl.model, own.model === empty.dflt);
    if (pl.model) mark = modelMark(doc, markOf(pl.model), 'md');
  } else if (isCliDecides(own) || !(empty.dflt || empty.refuses)) {
    label = decide; source = 'The harness picks'; mark = markTile(doc, { kind: 'harness', key: h });
  } else { label = 'No model'; source = empty.dflt ? empty.label : 'Pick one, or its jobs stop'; }
  // One model for everything is never empty. Elsewhere an empty role means "the harness decides", or Worca's default.
  const clearLabel = j.key === 'one' ? '' : empty.decide ? 'No model set' : decide;
  const b = btn(null, 'sg-role-pick', () => {
    openModelPicker({ doc, win: ctx.win, anchor: b, catalog, engine: h, value: own ?? null, clearLabel,
      decideLabel: j.key !== 'one' && empty.decide ? decide : '', modelOnly: true, effortRow: false, onPick: j.onPick });
  });
  b.dataset.value = `${h}.${j.key}`;
  b.dataset.saField = `models.modelRoles.${h}.${j.key}`;   // an apply 400 marks it (the shell's markField)
  b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-label', `${j.name} model: ${label}`);
  const words = el('span', 'sg-role-words');
  words.append(el('span', 'sg-role-model', label));
  if (source) words.append(el('span', 'sg-role-source', source));
  if (mark) b.append(mark);
  b.append(words, icon(doc, 'chevron-down', 14, 'ic sg-role-chev'));
  return b;
}

/** Where a picked model comes from, as the button's second line. */
function sourceOf(entry, defaulted) {
  const c = connectionOf(entry);
  if (c.kind === 'provider') return PROVIDER_LABELS[c.provider] || c.provider;
  if (c.kind === 'env') return 'Custom endpoint';
  return defaulted ? 'Built in · Worca’s default' : 'Built in';
}
/** A catalog row as the mark helper reads it (/api/config rows carry `upstreamModel`, not `upstream`). */
const markOf = (m) => ({ ...m, upstream: m.upstream || (m.upstreamModel ? { model: m.upstreamModel } : undefined) });

/** The efforts a pick of `modelId` offers on `h`: the model's own (effortsOn), else the harness's. */
function effortsFor(modelId, h, catalog) {
  const entry = modelId ? catalog.find((m) => m?.id === modelId) : null;
  const own = entry ? effortsOn(entry, h) : [];
  return own.length ? own : [...(ENGINE_EFFORTS[h] || [])];
}
/** A model pick, keeping the effort it had when the new model offers it. */
function withModel(model, cur, h, catalog) {
  return { model, ...(cur?.effort && effortsFor(model, h, catalog).includes(cur.effort) ? { effort: cur.effort } : {}) };
}

/**
 * The effort: a track with a stop per level, filled up to the one picked, and Default beside it (not on it: Worca does
 * not know which level a model's own default is). Radios, so the arrow keys move along it.
 */
function effortTrack(view, j) {
  const { doc, el, h, catalog } = view;
  const v = j.value?.model ? j.value : null;
  const list = effortsFor(v?.model, h, catalog);
  if (!list.length) return el('span', 'hint sg-effort-none', 'No effort setting');
  if (!v) return el('span', 'hint sg-effort-none', 'Pick a model to set the effort.');
  const at = list.indexOf(v.effort);
  const box = el('div', 'sg-effort'); box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', `${j.name} effort`);
  const radio = (e, cls) => {
    const label = el('label', cls);
    const r = el('input', 'sg-effort-radio'); r.type = 'radio'; r.name = `sg-effort-${j.key}`; r.value = e; r.dataset.value = `${h}.${j.key}:${e || 'default'}`;
    r.checked = (v.effort || '') === e;
    r.addEventListener('change', () => { if (r.checked) j.onEffort(e); });
    label.append(r, el('span', 'sg-effort-word', e ? EFFORT_LABELS[e] || e : 'Default'));
    return label;
  };
  // Default is the track's first stop. Its link to the lowest effort is dashed: the model's own default is not
  // necessarily less effort. The solid line, and its fill up to the pick, start at the lowest effort.
  const track = el('div', 'sg-track');
  track.style.setProperty('--n', String(list.length + 1));
  track.style.setProperty('--f', String(at > 0 ? at / (list.length - 1) : 0));
  const dash = el('span', 'sg-track-dash'); dash.setAttribute('aria-hidden', 'true');
  const dflt = radio('', 'sg-stop sg-stop-default'); dflt.title = 'The model’s own default: not necessarily less effort';
  track.append(dash, dflt);
  list.forEach((e, i) => { const stop = radio(e, 'sg-stop'); if (i < at) stop.dataset.past = ''; track.append(stop); });
  const lead = icon(doc, 'gauge', 18); lead.classList.add('sg-effort-icon'); lead.setAttribute('aria-hidden', 'true');
  box.append(lead, track);
  return box;
}

/** Ready's "Pick another": that role's menu open (the one button there is while one model does everything). */
function openRequested(view) {
  const { ctx, doc, S, h } = view;
  const want = S.openRole;
  if (!want || S.step !== 'roles' || !live(doc)) return;
  const role = String(want).split('.')[1];
  if (view.mode === 'worca') S.rolesPick = { h, mode: 'each', key: rolesKey(S, h) };
  ctx.set({ openRole: null });
  const key = `${h}.${view.mode === 'one' ? 'one' : role}`;
  [...doc.querySelectorAll('#setup-modal button.sg-role-pick')].find((b) => b.dataset.value === key)?.click();
}

