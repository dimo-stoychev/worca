import test from 'node:test';
import assert from 'node:assert/strict';
import { proposalChips, shownChips } from '../src/shared/run-card-chips.mjs';
import { PROJECT_CARD, MODELS_CARD } from './fixtures/run-proposal-card.mjs';

const DEFAULTS = { engine: 'claude', execEnv: 'local', guardrails: 'normal', prOpen: 'draft' };
const LABELS = {
  engine: (n) => ({ claude: 'Claude Code', codex: 'Codex' }[n] || n),
  execEnv: (n) => ({ local: 'Local', e2b: 'E2B sandbox' }[n] || n),
  guardrails: (id) => ({ normal: 'Normal', secure: 'Strict', permissive: 'Permissive' }[id] || id),
  agent: (id) => ({ n_impl: 'Implementer', n_rev: 'Reviewer' }[id] || id),
};
const chips = (card, defaults = DEFAULTS) => proposalChips(card, defaults, LABELS);
const one = (card, defaults) => { const c = chips(card, defaults); assert.equal(c.length, 1, JSON.stringify(c)); return c[0]; };

test('no chip at the defaults: engine claude, env local, guardrails normal, no PR named', () => {
  assert.deepEqual(chips(PROJECT_CARD), []);
  assert.deepEqual(chips({ ...PROJECT_CARD, engine: 'claude', execEnv: 'local', named: ['engine', 'execEnv', 'guardrails'] }), []);
});

test('the table of C8: icon, exact label, title', () => {
  assert.deepEqual(one({ ...PROJECT_CARD, engine: 'codex', named: ['engine'] }), { key: 'engine', icon: 'terminal', label: 'Codex' });
  assert.deepEqual(one({ ...PROJECT_CARD, execEnv: 'e2b', named: ['execEnv'] }), { key: 'execEnv', icon: 'cube', label: 'E2B sandbox' });
  assert.deepEqual(one({ ...PROJECT_CARD, guardrailsId: 'secure', named: ['guardrails'] }), { key: 'guardrails', icon: 'shield', label: 'Strict guardrails' });
  assert.deepEqual(one(MODELS_CARD), { key: 'models', icon: 'model', label: '2 custom models',
    title: 'Implementer: claude-opus-5-5 · Reviewer: claude-opus-5-5' });
  assert.deepEqual(one({ ...PROJECT_CARD, nodes: { n_impl: { model: 'gpt-5' } }, named: ['models'] }),
    { key: 'models', icon: 'model', label: '1 custom model', title: 'Implementer: gpt-5' });
  assert.deepEqual(one({ ...PROJECT_CARD, pr: { open: 'none' }, named: ['pr'] }), { key: 'pr', icon: 'pull-request', label: 'No PR' });
  assert.equal(one({ ...PROJECT_CARD, pr: { open: 'ready' }, named: ['pr'] }).label, 'PR ready for review');
  assert.equal(one({ ...PROJECT_CARD, pr: { open: 'draft' }, named: ['pr'] }, { ...DEFAULTS, prOpen: 'none' }).label, 'Draft PR');
  assert.deepEqual(one({ ...PROJECT_CARD, attachments: [{ id: 'att_1', name: 'mockup.png' }, { id: 'att_2', name: 'notes.md' }], named: ['attachments'] }),
    { key: 'attachments', icon: 'attach', label: '2 files', title: 'mockup.png, notes.md' });
  assert.equal(one({ ...PROJECT_CARD, attachments: [{ id: 'att_1', name: 'a.md' }], named: ['attachments'] }).label, '1 file');
  assert.deepEqual(one({ ...PROJECT_CARD, tags: ['kind:spike', 'team:web'], named: ['tags'] }),
    { key: 'tags', icon: 'tag', label: '2 tags', title: 'kind:spike, team:web' });
  assert.equal(one({ ...PROJECT_CARD, tags: ['kind:spike'], named: ['tags'] }).label, '1 tag');
  assert.deepEqual(one({ ...PROJECT_CARD, preset: { id: 'rp_1', name: 'Nightly dependency bumps for iOS' }, named: ['preset'] }),
    { key: 'preset', icon: 'layers', label: 'Preset Nightly dependency bump…', title: 'Nightly dependency bumps for iOS' });
  assert.equal(one({ ...PROJECT_CARD, preset: { id: 'rp_1', name: 'Night' }, named: ['preset'] }).label, 'Preset Night');
});

// 05-4 (plan 05 C12, Δ3): a plan's files join the attachments row: one "<n> files" chip, the names in its title.
test('a plan\'s files join the files chip, beside the attachments the card named', () => {
  const plan = { from: 'run', name: 'p1t1-plan.md', run: '3f9a1c2e', path: 'p1t1-plan.md', files: ['team-accounts.fig'] };
  assert.deepEqual(one({ ...PROJECT_CARD, plan }), { key: 'attachments', icon: 'attach', label: '1 file', title: 'team-accounts.fig' });
  assert.deepEqual(one({ ...PROJECT_CARD, plan: { ...plan, files: ['a.fig', 'b.png'] }, attachments: [{ id: 'att_1', name: 'notes.md' }], named: ['attachments'] }),
    { key: 'attachments', icon: 'attach', label: '3 files', title: 'notes.md, a.fig, b.png' });
  assert.deepEqual(chips({ ...PROJECT_CARD, plan: { ...plan, files: [] } }), [], 'a plan with no files: no chip');
  assert.deepEqual(chips({ ...PROJECT_CARD, plan: { from: 'text', name: 'plan.md', first: 'Do it.', text: 'Do it.' } }), [], 'no files list');
});

test('only named keys make chips; an old card is read through namedOf', () => {
  assert.deepEqual(chips({ ...PROJECT_CARD, engine: 'codex', named: ['pr'] }), [], 'a value the card did not name');
  assert.equal(one({ ...PROJECT_CARD, engine: 'codex' }).label, 'Codex', 'an old card with no named list');
});

test('a Permissive default counts as normal', () => {
  const permissive = { ...DEFAULTS, guardrails: 'permissive' };
  assert.deepEqual(chips({ ...PROJECT_CARD, guardrailsId: 'normal', named: ['guardrails'] }, permissive), []);
  assert.equal(one({ ...PROJECT_CARD, guardrailsId: 'permissive', named: ['guardrails'] }, permissive).label, 'Permissive guardrails');
});

test('a named setting equal to the default is no chip', () => {
  const card = { ...PROJECT_CARD, engine: 'codex', execEnv: 'e2b', guardrailsId: 'secure', pr: { open: 'none' }, named: ['engine', 'execEnv', 'guardrails', 'pr'] };
  assert.deepEqual(chips(card, { engine: 'codex', execEnv: 'e2b', guardrails: 'secure', prOpen: 'none' }), []);
  assert.deepEqual(chips(card).map((c) => c.key), ['engine', 'execEnv', 'guardrails', 'pr'], 'the table\'s order');
});

test('five chips show three and +2 with the other two in title', () => {
  const card = { ...PROJECT_CARD, engine: 'codex', execEnv: 'e2b', guardrailsId: 'secure', pr: { open: 'none' }, tags: ['a:b'],
    named: ['engine', 'execEnv', 'guardrails', 'pr', 'tags'] };
  const all = chips(card);
  assert.equal(all.length, 5);
  assert.deepEqual(shownChips(all), [...all.slice(0, 3), { key: 'more', label: '+2', title: 'No PR, 1 tag' }]);
  assert.deepEqual(shownChips(all.slice(0, 3)), all.slice(0, 3), 'three fit');
  assert.deepEqual(shownChips(all, 4).map((c) => c.label), ['Codex', 'E2B sandbox', 'Strict guardrails', 'No PR', '+1']);
  assert.deepEqual(shownChips([]), []);
});
