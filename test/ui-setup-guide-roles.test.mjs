// test/ui-setup-guide-roles.test.mjs — the setup guide's fifth step, Roles (ui/public/setup-assistant/step-roles.mjs):
// the three choices, the job rows with their model menus and effort track, and Pictures (pictures.mjs, under the three choices). Ported from the
// old dialog's rows (test/ui-setup-assistant.test.mjs, line numbers in each name's comment) with the new markup; the
// role menus are the shared model picker (ui/public/models/model-picker.mjs), opened from `button.sg-role-pick`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_SERVICES } from '../src/shared/image-services.mjs';
import { roleEmptyLabel } from '../ui/public/engine-settings-view.mjs';
import {
  open, reply, check, SETTINGS, PROVIDERS, BROKER, CATALOG, STEPS3, COPILOT_ROUTES,
} from './helpers/setup-guide-rig.mjs';

const card = (h, _harness, role) => h.$(`.sg-job[data-job="${role}"]`);
const trigger = (h, harness, role) => h.$(`button.sg-role-pick[data-value="${harness}.${role}"]`);
const modelText = (h, harness, role) => trigger(h, harness, role).querySelector('.sg-role-model').textContent;
const sourceText = (h, harness, role) => trigger(h, harness, role).querySelector('.sg-role-source').textContent;
/** The choice on screen, and the words of the three. */
const chosen = (h) => h.$('.sg-opt[data-on]')?.dataset.mode;
const choices = (h) => h.$$('.sg-opt').map((o) => o.querySelector('.sg-opt-name').firstChild.textContent);
const roles = (h) => h.state().answers.models.modelRoles;

/** The open model menu (appended to <body>, outside the dialog). */
const menu = (h) => h.doc.querySelector('.mdl-pick-pop');
/** The open menu's model and choice rows: [{ label, group }] where group is the sub-group head above it ('' when none). */
function menuRows(h) {
  const out = []; let group = '';
  for (const n of menu(h).children) {
    if (n.classList.contains('ask-pop-subgroup')) { group = n.textContent; continue; }
    if (n.classList.contains('ask-model-item')) out.push({ label: n.querySelector('.ask-model-name').textContent, group, node: n });
  }
  return out;
}
/** Every model row the menu offers: the main pane, then More models when there is one (the menu is left on main). */
async function allRows(h) {
  const rows = menuRows(h);
  const more = menu(h).querySelector('.ask-more-models');
  if (!more) return rows;
  more.click(); await h.settle();
  const rest = menuRows(h);
  menu(h).querySelector('.ask-pane-back').click(); await h.settle();
  return [...rows, ...rest];
}
/** Open `anchor`'s menu and pick the row named `label` (in `group` when given), on whichever pane holds it. */
async function pick(h, anchor, label, group) {
  await h.click(anchor);
  assert.ok(menu(h), 'the menu opened');
  const find = () => menuRows(h).find((r) => r.label === label && (group == null || r.group === group));
  let row = find();
  if (!row) {
    const more = menu(h).querySelector('.ask-more-models');
    if (more) { more.click(); await h.settle(); row = find(); }
  }
  assert.ok(row, `no menu row ${label}${group ? ` in ${group}` : ''}`);
  row.node.click(); await h.settle();
  assert.equal(menu(h), null, 'a pick closes the menu');
}
/** The effort of a job row: the track's words, the picked one ('Default' when none is), and how to pick another. */
function effort(node) {
  const box = node.querySelector('.sg-effort');
  if (!box) return null;
  assert.ok(box.firstElementChild.matches('.ic.sg-effort-icon'), 'the track leads with the effort gauge');
  assert.equal(box.querySelector('.sg-track > .sg-stop').textContent, 'Default', 'Default is the first stop on the track');
  assert.ok(box.querySelector('.sg-track > .sg-track-dash'), 'a dashed link from Default to the lowest effort');
  const stops = [...box.querySelectorAll('.sg-stop:not(.sg-stop-default)')];
  const on = box.querySelector('input:checked').closest('label');
  return { words: stops.map((l) => l.textContent), on: on.textContent, past: stops.filter((l) => 'past' in l.dataset).map((l) => l.textContent), fill: box.querySelector('.sg-track').style.getPropertyValue('--f') };
}
async function setEffort(h, node, word) {
  const r = [...node.querySelectorAll('.sg-effort label')].find((l) => l.textContent === word).querySelector('input');
  r.focus(); r.checked = true; r.dispatchEvent(new h.window.Event('change', { bubbles: true })); await h.settle();
}

const ROLE_DEFAULTS = { claude: { deep: { model: 'claude-opus-5-5' }, everyday: { model: 'claude-haiku-5-5' }, quick: { model: 'claude-haiku-5-5' } } };
const harnesses = (engines) => check('harnesses', 'warn', { label: 'Engines', facts: { engines } });

const ENGINES2 = (names) => ({ checks: [check('claude', 'ok'), harnesses(names.map((name) => ({ name, ready: true }))), check('git', 'ok')] });

test('Roles is about the harness runs start on: its mark and name by the title with Change; no line about the others', async () => {
  const settings = { ...SETTINGS, runEngine: 'codex', modelRoles: { claude: { deep: { model: 'claude-opus-5-5' } }, codex: { deep: { cliDecides: true } }, copilot: { quick: { cliDecides: true } } } };
  const h = await open({ entry: 'rerun', settings, detect: ENGINES2(['claude', 'codex', 'copilot']) });
  try {
    await h.nav('roles');
    assert.equal(h.title(), 'Choose preferred models for each job');
    assert.equal(h.$('.sg-run-tag').dataset.harness, 'codex');
    assert.equal(h.$('.sg-run-name').textContent, 'OpenAI Codex');
    assert.equal(h.$('.sg-role-others'), null, 'the other harnesses get no line');
    await h.click('.sg-run-change');
    assert.equal(h.step(), 'harness');
  } finally { h.close(); }
  const one = await open({ entry: 'rerun', settings: { ...SETTINGS, uiLevel: 'expert' } });
  try {
    await one.nav('roles');
    assert.equal(one.$('.sg-run-change'), null, 'one harness: nothing to change to');
    assert.equal(one.$('.sg-role-others'), null);
    await one.nav('models');
    assert.equal(one.$('.sg-run-tag'), null, 'only on Roles');
  } finally { one.close(); }
});

test('the three choices: Worca’s picks by default; one model for everything; each job; going back brings back what a choice held', async () => {
  const settings = { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, claudeAuth: 'signed-in' };
  const h = await open({ entry: 'first', settings });
  const picks = { deep: { model: 'claude-opus-5-5' }, everyday: { model: 'claude-haiku-5-5' }, quick: { model: 'claude-haiku-5-5' } };
  try {
    await h.nav('roles');
    assert.deepEqual(choices(h), ['Worca’s picks', 'One model for everything', 'Choose for each job']);
    assert.equal(chosen(h), 'worca');
    assert.deepEqual(h.$$('.sg-picks-item').map((n) => [...n.querySelectorAll('.sg-picks-role, .sg-picks-model')].map((x) => x.textContent).join('|')), ['Opus 5.5|Deep thinking', 'Haiku 5.5|Everyday tasks', 'Haiku 5.5|Quick jobs']);
    // No effort in Worca's picks: each says the harness picks it, as the job rows' Default does.
    assert.deepEqual(h.$$('.sg-picks-item .sg-picks-effort').map((b) => `${b.textContent}|${b.title}`),
      ['Default|Claude picks the effort', 'Default|Claude picks the effort', 'Default|Claude picks the effort'].map((x) => x.replace('Claude', h.$$('.sg-picks-effort')[0].title.split(' picks')[0])));
    assert.equal(h.$$('.sg-picks-item > .sg-picks-foot > .sg-picks-effort > .ic').length, 3, 'each pick: its effort in a foot band, led by the gauge');
    assert.equal(h.$('.sg-picks-effort').getAttribute('aria-label'), 'Effort: Default');
    assert.equal(h.$('.sg-role-pick'), null, 'no menus until one is asked for');
    assert.deepEqual(roles(h).claude, picks);
    // One model: it starts on the everyday one; the model and the effort go to every job.
    await h.rolesMode('one');
    assert.equal(chosen(h), 'one');
    assert.equal(modelText(h, 'claude', 'one'), 'Haiku 5.5');
    await pick(h, trigger(h, 'claude', 'one'), 'Opus 5.5');
    await setEffort(h, card(h, 'claude', 'one'), 'High');
    const all = { model: 'claude-opus-5-5', effort: 'high' };
    assert.deepEqual(roles(h).claude, { deep: all, everyday: all, quick: all });
    await h.click(trigger(h, 'claude', 'one'));
    assert.deepEqual(menuRows(h).slice(0, 1).map((r) => r.label), ['Opus 5.5'], 'never empty: no "No model set" and no "Let … decide"');
    assert.equal(/Effort/.test(menu(h).textContent), false, 'the track sets the effort, not the menu');
    await h.click(trigger(h, 'claude', 'one'));
    await h.nav('review');
    assert.equal(h.$('.sg-review tr[data-step="roles"] .sg-review-value').textContent, 'Opus 5.5 at High for everything');
    await h.nav('roles');
    assert.equal(chosen(h), 'one', 'the answers say which choice it is');
    // Each job starts from what is on screen. Worca's picks bring the picks back, and the first choice its own.
    await h.rolesMode('each');
    assert.equal(chosen(h), 'each');
    assert.equal(h.$$('.sg-job[data-job]').length, 3);
    await pick(h, trigger(h, 'claude', 'quick'), 'Haiku 5.5');
    const each = structuredClone(roles(h).claude);
    await h.rolesMode('worca');
    assert.deepEqual(roles(h).claude, picks);
    await h.rolesMode('one');
    assert.deepEqual(roles(h).claude, { deep: all, everyday: all, quick: all });
    await h.rolesMode('each');
    assert.deepEqual(roles(h).claude, each);
  } finally { h.close(); }
  // Cursor: no picks of Worca's and no models listed, so it decides and the other two are off, with the reason.
  const cur = await open({ entry: 'rerun', settings: { ...SETTINGS, runEngine: 'cursor' }, detect: ENGINES2(['claude', 'cursor']) });
  try {
    await cur.nav('roles');
    assert.deepEqual(choices(cur), ['Let Cursor decide', 'One model for everything', 'Choose for each job']);
    assert.equal(chosen(cur), 'worca');
    assert.deepEqual(cur.$$('.sg-opt-radio').map((r) => r.disabled), [false, true, true]);
    assert.equal(cur.$('.sg-opt[data-mode="one"] .sg-opt-line').textContent, 'Worca lists no Cursor models yet. You can add them later in Models.');
  } finally { cur.close(); }
  // Claude Code signed out: its picks cannot run yet, so nothing is saved for the roles.
  const out = await open({ entry: 'first', settings: { ...settings, claudeAuth: 'signed-out' } });
  try {
    await out.nav('roles');
    assert.equal(chosen(out), 'worca');
    assert.equal(out.$('.sg-opt[data-mode="worca"] .sg-opt-line').textContent, 'These run once Claude Code is signed in. Until then, pick a model you have below.');
    assert.equal(out.$('.sg-opt[data-mode="worca"] .badge.green'), null, 'not recommended while it cannot run');
    assert.deepEqual(roles(out).claude || {}, {});
  } finally { out.close(); }
});

// :2640 UI part (#1450)
test('job rows: Worca’s default preselected (#1450) reads Built in · Worca’s default; Let {name} decide; the empty label from roleEmptyLabel', async () => {
  const settings = { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, claudeAuth: 'signed-in', modelRoles: { claude: { quick: { cliDecides: true } } } };
  const h = await open({ entry: 'first', settings });
  try {
    await h.nav('roles');
    assert.equal(chosen(h), 'each', 'a saved Let … decide is not one of Worca’s picks');
    assert.deepEqual(h.$$('.sg-job-name').map((n) => n.textContent), ['Deep thinking', 'Everyday tasks', 'Quick jobs']);
    assert.deepEqual(h.$$('.sg-job-sub').map((n) => n.textContent), ['Plans and reviews', 'Code and Chat answers', 'Short helper calls']);
    assert.equal(modelText(h, 'claude', 'deep'), 'Opus 5.5');
    assert.equal(sourceText(h, 'claude', 'deep'), 'Built in · Worca’s default');
    assert.equal(modelText(h, 'claude', 'quick'), 'Let Claude Code decide', 'a saved Let … decide is kept');
    assert.equal(sourceText(h, 'claude', 'quick'), 'The harness picks');
    // Another built-in reads "Built in"; the menu offers Let Claude Code decide over Worca's default.
    await h.click(trigger(h, 'claude', 'deep'));
    assert.equal(trigger(h, 'claude', 'deep').getAttribute('aria-expanded'), 'true');
    const items = [...menu(h).querySelectorAll('.ask-model-item .ask-model-name')].map((n) => n.textContent);
    assert.deepEqual(items.slice(0, 2), ['No model set', 'Let Claude Code decide']);
    await h.click(trigger(h, 'claude', 'deep'));   // a second press closes it
    assert.equal(menu(h), null);
    await pick(h, trigger(h, 'claude', 'deep'), 'Haiku 5.5');
    assert.deepEqual(roles(h).claude.deep, { model: 'claude-haiku-5-5' });
    assert.equal(sourceText(h, 'claude', 'deep'), 'Built in');
    // Clear it: the empty label is roleEmptyLabel's.
    await pick(h, trigger(h, 'claude', 'deep'), 'No model set');
    assert.equal(roles(h).claude.deep, undefined);
    assert.equal(modelText(h, 'claude', 'deep'), 'No model');
    assert.equal(sourceText(h, 'claude', 'deep'), roleEmptyLabel('claude', 'deep', { roleDefaults: ROLE_DEFAULTS, claudeAuth: 'signed-in', catalog: CATALOG }).label);
    assert.equal(sourceText(h, 'claude', 'deep'), "Worca's default (Opus 5.5)");
  } finally { h.close(); }
  // Claude signed out: nothing is preselected and an empty role's jobs stop; Let … decide is offered and picked.
  const so = await open({ entry: 'first', settings: { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, claudeAuth: 'signed-out' } });
  try {
    await so.nav('roles');
    await so.rolesMode('each');
    assert.equal(modelText(so, 'claude', 'everyday'), 'No model');
    assert.equal(sourceText(so, 'claude', 'everyday'), 'Pick one, or its jobs stop');
    await pick(so, trigger(so, 'claude', 'everyday'), 'Let Claude Code decide');
    assert.deepEqual(roles(so).claude.everyday, { cliDecides: true });
    assert.equal(modelText(so, 'claude', 'everyday'), 'Let Claude Code decide');
  } finally { so.close(); }
  // No defaults known: the harness decides, so an empty role already says it.
  const none = await open({ entry: 'rerun' });
  try {
    await none.nav('roles');
    assert.equal(choices(none)[0], 'Let Claude Code decide');
    await none.rolesMode('each');
    assert.equal(modelText(none, 'claude', 'deep'), 'Let Claude Code decide');
    await none.click(trigger(none, 'claude', 'deep'));
    assert.equal(menuRows(none).filter((r) => /decide/.test(r.label)).length, 1, 'said once');
  } finally { none.close(); }
});

test('effort: after a model; Default clears it; the picked model\'s own efforts, else the harness\'s ENGINE_EFFORTS; the track fills up to the pick', async () => {
  const sonnet = { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', custom: false, efforts: ['low', 'medium', 'high'] };
  const h = await open({ entry: 'rerun', routes: { '/api/config': reply({ models: [...CATALOG, sonnet] }) } });
  try {
    await h.nav('roles');
    await h.rolesMode('each');
    const deep = () => card(h, 'claude', 'deep');
    assert.equal(effort(deep()), null);
    assert.equal(deep().querySelector('.sg-effort-none').textContent, 'Pick a model to set the effort.');
    await pick(h, trigger(h, 'claude', 'deep'), 'Haiku 5.5');
    assert.deepEqual(effort(deep()), { words: ['Medium', 'High', 'X-high', 'Max'], on: 'Default', past: [], fill: '0' }, 'a model with no efforts of its own: the harness\'s');
    await setEffort(h, deep(), 'X-high');
    assert.deepEqual(roles(h).claude.deep, { model: 'claude-haiku-5-5', effort: 'xhigh' });
    assert.equal(effort(deep()).on, 'X-high');
    assert.deepEqual(effort(deep()).past, ['Medium', 'High']);
    assert.equal(Number(effort(deep()).fill).toFixed(2), '0.67');
    assert.equal(h.doc.activeElement.dataset.value, 'claude.deep:xhigh', 'the repaint keeps the focus on the track');
    await pick(h, trigger(h, 'claude', 'deep'), 'Opus 5.5');
    assert.deepEqual(roles(h).claude.deep, { model: 'claude-opus-5-5', effort: 'xhigh' }, 'a new model that takes the effort keeps it');
    await setEffort(h, deep(), 'Default');
    assert.deepEqual(roles(h).claude.deep, { model: 'claude-opus-5-5' }, 'Default clears it');
    await setEffort(h, deep(), 'Max');
    await pick(h, trigger(h, 'claude', 'deep'), 'Sonnet 5.5');
    assert.deepEqual(roles(h).claude.deep, { model: 'claude-sonnet-5-5' }, 'a new model without that effort drops it');
    assert.deepEqual(effort(deep()).words, ['Medium', 'High'], 'the picked model\'s own efforts');
  } finally { h.close(); }
});

// :2080 (changed: the skip is on Roles, the old "Models" step)
test('Copilot: Skip on Roles drops picked imports; a status-0 poll is tried again', async () => {
  const h = await open({ routes: { ...COPILOT_ROUTES(['throw', reply({ ok: true, login: 'jdoe' })]), '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.goTo('models');
    await h.click('.sg-cp-signin');
    assert.equal(h.$('.mv-cp-code').textContent, 'ABCD-1234');
    await h.flush(); await h.flush();
    assert.equal(h.log.filter((r) => r.url.startsWith('/api/providers/copilot/login/')).length, 2, 'the unreachable poll was re-armed');
    assert.match(h.$('.sg-copilot').textContent, /Connected as @jdoe/);
    await h.nav('roles');
    await h.rolesMode('each');
    await pick(h, trigger(h, 'claude', 'deep'), 'Claude Opus 5.5', 'GitHub Copilot');
    assert.deepEqual(h.state().answers.access.importModels, ['claude-opus-5-5'], 'a pick of a model still to import imports it');
    assert.equal(sourceText(h, 'claude', 'deep'), 'GitHub Copilot');
    assert.equal(h.$('.sg-second').textContent, 'Use saved values');
    await h.click('.sg-second');
    assert.deepEqual(h.state().answers.access.importModels, []);
    assert.equal(h.step(), 'roles', 'Use saved values stays on the step');
    await h.nav('review');
    await h.click('.sg-primary');
    const body = h.applies()[0].body;
    assert.equal(body.access.copilot.signIn, true);
    assert.equal(body.access.copilot.importModels, undefined);
    assert.equal(body.models, undefined);
  } finally { h.close(); }
});

// :1051 and the import part of :1170
test('Copilot models still to import show (Copilot) in the menus; old snapshots are left out; a repeated name shows its id; a pick imports', async () => {
  const copilot = { connected: true, accountType: 'individual', login: 'jdoe' };
  const models = [
    { id: 'gpt-6-sol', name: 'GPT-6 Sol', api: 'responses', catalogId: 'copilot-gpt-6-sol', inCatalog: false, pickerEnabled: true },
    { id: 'gpt-4o-2024-05-13', name: 'GPT-4o', api: 'chat', catalogId: 'copilot-gpt-4o-2024-05-13', inCatalog: false, pickerEnabled: false },
    { id: 'gpt-5.6-a', name: 'GPT-5.6', api: 'responses', catalogId: 'copilot-gpt-5.6-a', inCatalog: false, pickerEnabled: true },
    { id: 'gpt-5.6-b', name: 'GPT-5.6', api: 'responses', catalogId: 'copilot-gpt-5.6-b', inCatalog: false, pickerEnabled: true },
  ];
  const h = await open({ entry: 'rerun', providers: { ...PROVIDERS, copilot },
    routes: { '/api/providers/copilot/models': reply({ models }), '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.nav('roles');   // Roles asks for the list itself when Models was never opened
    await h.rolesMode('each');
    assert.equal(h.log.filter((r) => r.url === '/api/providers/copilot/models').length, 1);
    await h.click(trigger(h, 'claude', 'deep'));
    const rows = await allRows(h);
    const copilotRows = rows.filter((r) => r.group === 'GitHub Copilot').map((r) => r.label);
    // The picker names a model without its " (Copilot)" suffix (modelName): the group head says GitHub Copilot.
    assert.ok(copilotRows.includes('GPT-6 Sol'), copilotRows.join(' | '));
    // More models lists the rest of the family under no head (one group there).
    const labels = rows.map((r) => r.label);
    assert.ok(labels.includes('GPT-5.6 · gpt-5.6-a') && labels.includes('GPT-5.6 · gpt-5.6-b'), 'a repeated name shows its id');
    assert.equal(rows.some((r) => r.label.startsWith('GPT-4o')), false, 'not in GitHub\'s picker: left out');
    assert.equal(rows.filter((r) => r.group === 'Claude sign-in').some((r) => /GPT/.test(r.label)), false, 'none under the Claude sign-in');
    await h.click(trigger(h, 'claude', 'deep'));
    await pick(h, trigger(h, 'claude', 'deep'), 'GPT-5.6 · gpt-5.6-b');
    assert.equal(modelText(h, 'claude', 'deep'), 'GPT-5.6 · gpt-5.6-b');
    assert.equal(sourceText(h, 'claude', 'deep'), 'GitHub Copilot');
    await h.nav('review');
    await h.click('.sg-primary');
    const body = h.applies().at(-1).body;
    assert.deepEqual(body.access.copilot.importModels, ['gpt-5.6-b']);
    assert.equal(body.models.modelRoles.claude.deep.model, 'copilot-gpt-5.6-b');
  } finally { h.close(); }
});

// Chat has no row here: it follows Everyday tasks unless a model of its own is saved, which stays (Models › Jobs changes it).
test('Chat: a saved model of its own is kept, sent nowhere, and named on Review', async () => {
  const settings = { ...SETTINGS, askModels: { claude: { model: 'claude-opus-5-5' } }, modelRoles: { claude: { everyday: { model: 'claude-haiku-5-5' } } } };
  const h = await open({ entry: 'rerun', settings, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.nav('roles');
    assert.equal(h.$('.sg-chat-row'), null);
    await h.rolesMode('each');
    await pick(h, trigger(h, 'claude', 'deep'), 'Haiku 5.5');
    await h.nav('review');
    assert.match(h.$('.sg-review tr[data-step="roles"] .sg-review-line').textContent, /Chat Opus 5\.5/);
    await h.click('.sg-primary');
    assert.equal(h.applies()[0].body.models.askModels, undefined);
  } finally { h.close(); }
});

// :2515 (the Review half is Task 10's)
test('an unmapped team role says none of your sources offer it on Roles', async () => {
  const TEAM_FILE = { file: { found: true, ok: true, path: '~/.worca-cc/team-setup.json', hash: 'aaaa', warnings: [],
    unmapped: [{ harness: 'claude', role: 'deep', upstream: 'claude-opus-5-5', line: 'None of your sources offer it.' }],
    values: { models: { modelRoles: { claude: { quick: { model: 'claude-haiku-5-5' } } } } }, keys: ['models.modelRoles.claude.quick'] }, homes: [] };
  // With the person's own Deep thinking model, the line says it is kept.
  const mine = await open({ entry: 'first', team: TEAM_FILE, settings: { ...SETTINGS, modelRoles: { claude: { deep: { model: 'claude-sonnet-5-5' } } } } });
  try {
    await mine.nav('roles');
    assert.deepEqual(mine.$$('.sg-role-team').map((p) => p.textContent), ['Your team named claude-opus-5-5 for Deep thinking. None of your sources offer it. Your pick is kept.']);
    // The team filled Quick jobs: the team line, and the row's Team chip.
    const teamLine = mine.$('.sg-team-line');
    assert.ok(teamLine);
    assert.equal(teamLine.querySelector('.badge.team').textContent, 'Team');
    assert.equal(teamLine.textContent, 'Team Your team recommends these roles.');
    assert.equal(card(mine, 'claude', 'quick').querySelector('.badge.team').textContent, 'Team');
    assert.equal(card(mine, 'claude', 'deep').querySelector('.badge.team'), null);
  } finally { mine.close(); }
  // Without one, nothing is "kept" (ux-2-1); a team that filled no role draws no team line.
  const team = { ...TEAM_FILE, file: { ...TEAM_FILE.file, values: { work: { uiLevel: 'advanced' } }, keys: ['work.uiLevel'] } };
  const none = await open({ entry: 'first', team });
  try {
    await none.nav('roles');
    assert.equal(none.$('.sg-role-team').textContent, 'Your team named claude-opus-5-5 for Deep thinking. None of your sources offer it.');
    assert.equal(none.$('.sg-team-line'), null);
  } finally { none.close(); }
});

/** A guide on Roles, where Pictures sits under the three choices. */
async function openPictures(opts) {
  const h = await open({ entry: 'rerun', ...opts });
  await h.nav('roles');
  assert.equal(h.step(), 'roles');
  return h;
}

test('Pictures on Roles: Set up opens the form; the service seg fills the preset; Test picture posts the on-screen fields; Save PATCHes the picturesBody now, refreshes the saved providers and keeps Roles on screen; broker shows the key page', async () => {
  const saved = { ...PROVIDERS, images: { configured: true, service: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'my-model', price: 0.05, keyMasked: 'sk-…0001' } };
  const tests = [reply({ ok: true, w: 1024, h: 1536, ms: 2400 }), reply({ ok: false, message: 'The service refused the key.' })];
  const h = await openPictures({ routes: {
    '/api/images/test': (_o, n) => tests[n - 1], '/api/providers/images': reply(saved),
  } });
  try {
    const pics = () => h.$('.sg-pictures');
    assert.equal(pics().querySelector('.sg-extra-name').textContent, 'Pictures');
    assert.equal(pics().querySelector('.badge.grey').textContent, 'Off');
    assert.equal(pics().querySelector('.sg-pic-line').textContent, 'Draws pictures for your designs');
    assert.equal(pics().querySelector('.sg-pic-form'), null, 'folded until Set up');
    await h.click(pics().querySelector('button.sg-pic-open'));
    assert.equal(pics().querySelector('button.sg-pic-open'), null, 'the form is open: its own Cancel closes it');
    const segWords = () => [...pics().querySelectorAll('.sg-pic-service button')].map((b) => b.textContent);
    assert.deepEqual(segWords(), ['OpenAI', 'xAI', 'OpenRouter', 'Other']);
    assert.deepEqual([...pics().querySelectorAll('.sg-pic-service button')].map((b) => b.dataset.value), Object.keys(IMAGE_SERVICES));
    const pressed = () => pics().querySelector('.sg-pic-service button[aria-pressed="true"]').dataset.value;
    const model = () => pics().querySelector('select.sg-pic-model');
    const price = () => pics().querySelector('input.sg-pic-price');
    const url = () => pics().querySelector('input.sg-pic-url');
    assert.equal(pressed(), 'openai');
    assert.equal(model().value, 'gpt-image-2.6-flare');
    assert.deepEqual([...model().options].map((o) => o.textContent), [...IMAGE_SERVICES.openai.models, 'Type a model id']);
    assert.equal(price().value, '0.04');
    assert.equal(url(), null, 'Base URL is Other\'s only');
    assert.ok(pics().querySelector('input.sg-pic-key'));
    await h.click(pics().querySelector('.sg-pic-service button[data-value="xai"]'));
    assert.equal(pressed(), 'xai');
    assert.equal(model().value, 'grok-imagine-image-2.0');
    await h.click(pics().querySelector('.sg-pic-service button[data-value="other"]'));
    assert.equal(model(), null, 'no list: a typed id');
    assert.ok(pics().querySelector('input.sg-pic-model-id'));
    assert.equal(price().value, '');
    assert.ok(url(), 'Other shows the Base URL');
    await h.click(pics().querySelector('.sg-pic-service button[data-value="openai"]'));
    await h.pick(model(), '__other__');
    await h.type(pics().querySelector('input.sg-pic-model-id'), 'my-model');
    await h.type(price(), '0.05');
    await h.type(pics().querySelector('input.sg-pic-key'), 'sk-new');
    const want = { service: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'my-model', price: 0.05, apiKey: 'sk-new' };
    await h.click(pics().querySelector('button.sg-pic-test'));
    const posts = h.log.filter((r) => r.url === '/api/images/test');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].method, 'POST');
    assert.deepEqual(posts[0].body, want, 'the fields on screen');
    assert.equal(pics().querySelector('.sg-pic-result').textContent, 'Test picture made · 1024×1536 in 2 s');
    assert.equal(pics().querySelector('.sg-pic-result').classList.contains('err'), false);
    await h.click(pics().querySelector('button.sg-pic-test'));
    assert.equal(pics().querySelector('.sg-pic-result').textContent, 'The service refused the key.');
    assert.ok(pics().querySelector('.sg-pic-result').classList.contains('err'));
    assert.equal(h.state().picturesSaved, false);
    assert.deepEqual([...pics().querySelectorAll('.sg-pic-actions button')].map((b) => b.textContent), ['Cancel', 'Test picture', 'Save'], 'the way out first, the primary last');
    await h.click(pics().querySelector('button.sg-pic-save'));
    const patches = h.log.filter((r) => r.url === '/api/providers/images');
    assert.equal(patches.length, 1);
    assert.equal(patches[0].method, 'PATCH');
    assert.deepEqual(patches[0].body, want);
    assert.equal(h.state().picturesSaved, true, 'saved ahead of any later Apply');
    assert.deepEqual(h.state().saved.providers, saved, 'the saved providers are the answer');
    assert.equal(pics().querySelector('.sg-pic-form'), null, 'saved: the form folds');
    assert.equal(pics().querySelector('.sg-pic-line').textContent, 'my-model · OpenAI');
    assert.equal(pics().querySelector('.badge.grey'), null);
    assert.equal(h.applies().length, 0, 'Apply never writes Pictures');
    assert.equal(h.step(), 'roles');
    // Change: the saved values, the masked key kept unless typed.
    await h.click(pics().querySelector('button.sg-pic-open'));
    assert.equal(pics().querySelector('button.sg-pic-open'), null);
    assert.equal(pics().querySelector('input.sg-pic-key').value, 'sk-…0001');
    assert.equal(pics().querySelector('input.sg-pic-model-id').value, 'my-model', 'a saved id off the list is a typed one');
    await h.click(pics().querySelector('.sg-pic-service button[data-value="xai"]'));
    assert.equal(pics().querySelector('input.sg-pic-key').value, '', 'another address: the saved key does not go along');
    await h.click(pics().querySelector('.sg-pic-service button[data-value="openai"]'));
    assert.equal(pics().querySelector('input.sg-pic-key').value, 'sk-…0001', 'the saved service brings its key back');
    assert.equal(pics().querySelector('input.sg-pic-model-id').value, 'my-model');
    await h.click(pics().querySelector('button.sg-pic-save'));
    assert.equal('apiKey' in h.log.filter((r) => r.url === '/api/providers/images')[1].body, false, 'the masked key is kept');
    // Cancel drops what was typed.
    await h.click(pics().querySelector('button.sg-pic-open'));
    await h.type(price(), '9');
    await h.click(pics().querySelector('button.sg-pic-cancel'));
    assert.equal(pics().querySelector('.sg-pic-form'), null);
    await h.click(pics().querySelector('button.sg-pic-open'));
    assert.equal(price().value, '0.05');
  } finally { h.close(); }
  // A failed save keeps the form open with the server's words.
  const bad = await openPictures({ routes: { '/api/providers/images': reply({ error: 'Enter a price; 0 for a free server' }, 400) } });
  try {
    await bad.click('.sg-pictures button.sg-pic-open');
    await bad.click('.sg-pictures button.sg-pic-save');
    assert.equal(bad.$('.sg-pictures .sg-pic-result').textContent, 'Enter a price; 0 for a free server');
    assert.ok(bad.$('.sg-pictures .sg-pic-form'));
    assert.equal(bad.state().picturesSaved, false);
  } finally { bad.close(); }
  // The credential broker keeps the key: the key page line, no key field.
  const br = await openPictures({ providers: { ...BROKER('set'), images: { configured: true, service: 'openai', model: 'gpt-image-2.6-flare', keyMasked: 'sk-…0001', settable: false } },
    routes: { '/api/images/test': reply({ ok: true, w: 1, h: 1, ms: 1 }) } });
  try {
    await br.click('.sg-pictures button.sg-pic-open');
    assert.equal(br.$('.sg-pictures input.sg-pic-key'), null);
    await br.click('.sg-pictures .sg-pic-service button[data-value="xai"]');
    await br.click('.sg-pictures button.sg-pic-test');
    assert.equal('apiKey' in br.log.find((r) => r.url === '/api/images/test').body, false, 'the broker keeps the key: none is ever sent');
    const note = br.$('.sg-pictures .sg-broker');
    assert.match(note.textContent, /^Keys are kept by the credential broker\. Add this one on its key page\./);
    assert.equal(note.querySelector('a').getAttribute('href'), 'https://keys.acme.example/');
  } finally { br.close(); }
});

test('Pictures: a second Test picture press while one is out posts nothing', async () => {
  let release; const held = new Promise((r) => { release = r; });
  const h = await openPictures({ routes: { '/api/images/test': () => held.then(() => reply({ ok: true, w: 1, h: 1, ms: 10 })) } });
  try {
    await h.click('.sg-pictures button.sg-pic-open');
    const test = () => h.$('.sg-pictures button.sg-pic-test');
    await h.click(test());
    assert.equal(test().textContent, 'Testing…');
    assert.equal(test().disabled, true);
    assert.equal(h.$('.sg-pictures button.sg-pic-save').disabled, true);
    test().dispatchEvent(new h.window.Event('click'));   // a plain event reaches a disabled button too
    await h.settle();
    assert.equal(h.log.filter((r) => r.url === '/api/images/test').length, 1);
    release(); await h.settle();
    assert.equal(test().disabled, false);
    assert.equal(h.$('.sg-pictures .sg-pic-result').textContent, 'Test picture made · 1×1 in 1 s');
  } finally { h.close(); }
});

test('OpenAI-compatible picks are in the role menus under their source, by their catalog id', async () => {
  const h = await open({ entry: 'rerun', providers: { ...PROVIDERS, openai: { configured: true, baseUrl: 'http://localhost:11434/v1' } },
    routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    // What Models › OpenAI-compatible › Find models leaves behind: the endpoint's rows and the ids picked from them.
    h.state().openaiModels = h.state().openaiKnown = [{ id: 'qwen3-coder:30b', catalogId: 'openai-qwen3-coder-30b', name: 'qwen3-coder:30b', inCatalog: false, importable: true }];
    h.state().answers.access.openaiImportModels = ['qwen3-coder:30b'];
    await h.nav('roles');
    await h.rolesMode('each');
    await h.click(trigger(h, 'claude', 'everyday'));
    const row = (await allRows(h)).find((r) => r.label === 'qwen3-coder:30b');
    assert.ok(row, 'the pick is offered');
    await h.click(trigger(h, 'claude', 'everyday'));
    await pick(h, trigger(h, 'claude', 'everyday'), 'qwen3-coder:30b');
    assert.deepEqual(roles(h).claude.everyday, { model: 'openai-qwen3-coder-30b' });
    assert.equal(sourceText(h, 'claude', 'everyday'), 'OpenAI-compatible');
  } finally { h.close(); }
});

// :2515, the Review half (T10)
test('an unmapped team role says none of your sources offer it on Review', async () => {
  const TEAM_FILE = { file: { found: true, ok: true, path: '~/.worca-cc/team-setup.json', hash: 'aaaa', warnings: [],
    unmapped: [{ harness: 'claude', role: 'deep', upstream: 'claude-opus-5-5', line: 'None of your sources offer it.' }],
    values: { work: { uiLevel: 'advanced' } }, keys: ['work.uiLevel'] }, homes: [] };
  // With the person's own Deep thinking model, the line says it is kept.
  const mine = await open({ entry: 'first', team: TEAM_FILE, settings: { ...SETTINGS, modelRoles: { claude: { deep: { model: 'claude-sonnet-5-5' } } } } });
  try {
    await mine.nav('review');
    const line = mine.$('.sg-review-unmapped');
    assert.equal(line.querySelector('strong').textContent, 'Deep thinking · claude-opus-5-5.');
    assert.equal(line.textContent, 'Deep thinking · claude-opus-5-5. None of your sources offer it. Your pick is kept.');
    assert.equal(mine.$$('.sg-review-unmapped').length, 1);
  } finally { mine.close(); }
  // Without one, nothing is "kept" (ux-2-1).
  const none = await open({ entry: 'first', team: TEAM_FILE });
  try {
    await none.nav('review');
    assert.equal(none.$('.sg-review-unmapped').textContent, 'Deep thinking · claude-opus-5-5. None of your sources offer it.');
  } finally { none.close(); }
});

// T10
test('Pick another from Ready opens the role\'s picker', async () => {
  const steps = [{ id: 'role-test.claude.deep', label: 'Deep thinking · Claude' }, { id: 'role-test.claude.everyday', label: 'Everyday tasks · Claude' }];
  const h = await open({ entry: 'rerun', deps: { finishSetup: async () => ({ missing: [] }) }, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps }, 202) } });
  try {
    h.state().answers.models.modelRoles.claude = { deep: { model: 'claude-opus-5-5' }, everyday: { model: 'claude-haiku-5-5' } };
    await h.nav('review');
    await h.click('.sg-primary');
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', result: { id: 'role-test.claude.everyday', state: 'failed', line: 'No answer.' } });
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', result: { id: 'role-test.claude.deep', state: 'ok', line: 'Answered.' } });
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: 'role-test.claude.everyday' });
    await h.settle();
    assert.equal(h.step(), 'ready');
    assert.equal(h.$('.sg-ready-role[data-role="deep"] .sg-pick-another'), null, 'a role that answered has no Pick another');
    const reads = () => h.log.filter((c) => c.url === '/api/settings').length;
    const before = reads();
    await h.click('.sg-ready-role[data-role="everyday"] .sg-pick-another');
    assert.equal(h.step(), 'roles');
    // As every way back from a finished setup (backToGuide): the answers are read again from what is saved, so Review
    // never marks what this Apply saved as Changed again; the role's menu still opens after that read.
    assert.equal(reads(), before + 1, 'Pick another reads the saved settings again first');
    assert.ok(menu(h), 'the role\'s menu is open');
    assert.equal(trigger(h, 'claude', 'everyday').getAttribute('aria-expanded'), 'true', 'Everyday tasks\' menu, not another role\'s');
    assert.equal(trigger(h, 'claude', 'deep').getAttribute('aria-expanded'), 'false');
    assert.equal(h.state().openRole, null, 'the request is used once');
    const picked = menuRows(h).find((r) => r.label === 'Opus 5.5');
    assert.ok(picked, 'the menu offers the catalog');
    picked.node.click(); await h.settle();
    assert.deepEqual(roles(h).claude.everyday, { model: 'claude-opus-5-5' });
  } finally { h.close(); }
});

// One model for everything has one menu, so Pick another opens that one; Worca's picks open the job rows.
test('Pick another from Ready: the one menu of One model for everything; Choose for each job over Worca’s picks', async () => {
  const run = async (claude, value) => {
    const steps = [{ id: 'role-test.claude.deep', label: 'Deep thinking · Claude' }];
    const settings = { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, claudeAuth: 'signed-in', modelRoles: { claude } };
    const h = await open({ entry: 'rerun', settings, deps: { finishSetup: async () => ({ missing: [] }) }, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps }, 202) } });
    try {
      h.state().answers.work.pipelineCostLimitUsd = 7;
      await h.nav('review');
      await h.click('.sg-primary');
      h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', result: { id: 'role-test.claude.deep', state: 'failed', line: 'No answer.' } });
      h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: 'role-test.claude.deep' });
      await h.settle();
      await h.click('.sg-ready-role[data-role="deep"] .sg-pick-another');
      assert.equal(h.step(), 'roles');
      assert.ok(menu(h), `${value}: the menu is open`);
      assert.equal(h.$(`button.sg-role-pick[data-value="${value}"]`).getAttribute('aria-expanded'), 'true');
    } finally { h.close(); }
  };
  const one = { model: 'claude-opus-5-5', effort: 'high' };
  await run({ deep: one, everyday: one, quick: one }, 'claude.one');
  await run(Object.fromEntries(Object.entries(ROLE_DEFAULTS.claude)), 'claude.deep');
});
