// test/ui-setup-step-preferences.test.mjs — the Smart run names switch of the setup guide's Preferences step
// (ui/public/setup-assistant/step-preferences.mjs): what it shows, what it writes, what Apply sends, and its lock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { open, reply, SETTINGS } from './helpers/setup-guide-rig.mjs';

const SW = '.sg-body input.sg-smart-naming';
const openPrefs = async ({ routes = {}, ...opts } = {}) => {
  const h = await open({ entry: 'rerun', step: 'prefs', ...opts, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: [] }, 202), ...routes } });
  await h.nav('prefs');
  return h;
};
const posted = async (h) => {
  await h.nav('review');
  await h.click('.sg-primary');
  const w = h.applies().at(-1);
  return w ? (typeof w.body === 'string' ? JSON.parse(w.body) : w.body) : null;
};
const withFlag = (extra = {}) => ({ ...SETTINGS, flags: { smartRunNaming: true }, ...extra });

test('switch: off on a new home, on only with the flag and both suggestions', async () => {
  for (const [settings, checked] of [
    [SETTINGS, false],
    [withFlag(), true],
    [withFlag({ smartNaming: { suggestTitle: true, suggestBranch: false } }), false],
  ]) {
    const h = await openPrefs({ settings });
    try { assert.equal(h.$(SW).checked, checked); } finally { h.close(); }
  }
});

test('switch: on sets the flag and both suggestions; Apply sends both', async () => {
  const h = await openPrefs({ settings: withFlag({ smartNaming: { suggestTitle: true, suggestBranch: false } }) });
  try {
    await h.toggle(SW);
    assert.equal(h.state().answers.flags.smartRunNaming, true);
    assert.deepEqual(h.state().answers.work.smartNaming, { suggestTitle: true, suggestBranch: true });
  } finally { h.close(); }
  const n = await openPrefs();
  try {
    await n.toggle(SW);
    const body = await posted(n);
    assert.deepEqual(body.flags, { smartRunNaming: true });
    assert.equal(body.work?.smartNaming, undefined, 'both suggestions are saved on already');
  } finally { n.close(); }
});

test('switch: off sends the flag off and no suggestions', async () => {
  const h = await openPrefs({ settings: withFlag() });
  try {
    await h.toggle(SW);
    const body = await posted(h);
    assert.deepEqual(body.flags, { smartRunNaming: false });
    assert.equal(body.work?.smartNaming, undefined);
  } finally { h.close(); }
});

test('switch: on then off, or untouched, sends neither the flag nor the suggestions', async () => {
  const h = await openPrefs();
  try {
    await h.toggle(SW); await h.toggle(SW);
    assert.deepEqual(h.footButtons().includes('Apply'), false, 'nothing to apply');
    const body = await posted(h);
    assert.equal(body?.flags, undefined);
    assert.equal(body?.work?.smartNaming, undefined);
  } finally { h.close(); }
  const u = await openPrefs();
  try {
    const body = await posted(u);
    assert.equal(body?.flags, undefined);
    assert.equal(body?.work?.smartNaming, undefined);
  } finally { u.close(); }
});

test('switch: a flag locked by WORCA_FLAGS is disabled with the Labs wording', async () => {
  const h = await openPrefs({ routes: { '/api/flags': reply({ flags: [{ key: 'smartRunNaming', on: false, locked: true, source: 'env' }] }) } });
  try {
    assert.equal(h.$(SW).disabled, true);
    assert.match(h.$(SW).closest('.switch-row').textContent, /Locked by WORCA_FLAGS/);
  } finally { h.close(); }
});

test('switch: a locked row shows the note under the label, with the guide\'s lock class', async () => {
  const h = await openPrefs({ routes: { '/api/flags': reply({ flags: [{ key: 'smartRunNaming', on: false, locked: true, source: 'env' }] }) } });
  try {
    const row = h.$(SW).closest('.switch-row');
    const note = row.querySelector('.switch-why.sg-pref-lock');
    assert.equal(h.$(SW).disabled, true);
    assert.equal(row.title, 'Locked by WORCA_FLAGS');
    assert.ok(note, 'the note carries the guide class');
    assert.equal(note.hidden, false);
    assert.equal(note.textContent, 'Locked by WORCA_FLAGS');
    assert.deepEqual([...row.children].map((c) => c.className.split(' ')[0]), ['sw-input', 'switch', 'switch-label', 'switch-why']);
  } finally { h.close(); }
});

test('switch: an unlocked row has no note', async () => {
  const h = await openPrefs();
  try {
    const row = h.$(SW).closest('.switch-row');
    assert.equal(row.querySelector('.sg-pref-lock'), null);
    const why = row.querySelector('.switch-why');
    assert.equal(why.hidden, true);
    assert.equal(why.textContent, '');
    assert.equal(row.title, '');
    assert.equal(h.$(SW).disabled, false);
  } finally { h.close(); }
});

test('switch: the locked row\'s CSS puts the note in the label\'s column', () => {
  const css = readFileSync(new URL('../ui/public/setup-assistant/setup-wizard.css', import.meta.url), 'utf8');
  assert.match(css, /\.setup-card \.sg-pref-switch:has\(> \.sg-pref-lock\)\{[^}]*display:grid;[^}]*grid-template-columns:auto 1fr;/);
  assert.match(css, /\.setup-card \.sg-pref-lock\{[^}]*grid-column:2;/);
  assert.doesNotMatch(css, /\.setup-card [^{]*\.switch-why\{/, 'other switch rows keep their look');
});
