import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  keyHue, tagGroups, tagLineModel, chooseValue, parseTagQuery, nearKey, matchesTagFilter, filterGroups,
} from '../src/shared/tag-groups.mjs';
import { labelHue } from '../src/shared/run-labels.mjs';

const dims = [
  { key: 'team', label: 'Team', values: ['web', 'api'], required: true },
  { key: 'client', label: 'Client', values: [], required: false },
];
const vocab = { keys: [{ key: 'client' }, { key: 'zone' }, { key: 'area' }], values: { client: [{ value: 'acme' }, { value: 'globex' }], zone: [{ value: 'eu' }] } };

test('keyHue is the label hue of the key', () => assert.equal(keyHue('client'), labelHue('client')));

test('tagGroups: Settings order then used keys A–Z; open rules', () => {
  const g = tagGroups({ dims, vocab, runTags: ['client:acme'] });
  assert.deepEqual(g.map((x) => x.key), ['team', 'client', 'area', 'zone']);
  assert.deepEqual(g.map((x) => x.source), ['settings', 'settings', 'used', 'used']);
  const by = Object.fromEntries(g.map((x) => [x.key, x]));
  assert.equal(by.team.open, true, 'required and missing');
  assert.equal(by.client.open, true, 'has a value');
  assert.equal(by.zone.open, false);
  assert.equal(by.client.current, 'acme');
  assert.equal(by.team.current, null);
});

test('listed values vs values in use; an off-list current value is still listed', () => {
  const g = Object.fromEntries(tagGroups({ dims, vocab, runTags: ['client:initech', 'team:old'] }).map((x) => [x.key, x]));
  assert.equal(g.team.listed, true);
  assert.deepEqual(g.team.values, ['web', 'api', 'old']);
  assert.equal(g.client.listed, false);
  assert.deepEqual(g.client.values, ['acme', 'globex', 'initech']);
});

test('bare key: a group with bare and no value row removes it', () => {
  const g = tagGroups({ dims: [], vocab: null, runTags: ['legacy'] });
  assert.equal(g[0].key, 'legacy');
  assert.equal(g[0].bare, true);
  assert.equal(g[0].open, true);
  assert.deepEqual(chooseValue(['legacy'], 'legacy', null), { change: { remove: 'legacy' }, next: [] });
});

test('tagLineModel: order, divider, empty, flag off', () => {
  const m = tagLineModel({ tags: ['zone:eu', 'client:acme'], labels: ['hot'], required: ['team'], labelsOn: true, keyOrder: ['team', 'client'] });
  assert.deepEqual(m.keyed.map((k) => k.key), ['client', 'zone']);
  assert.deepEqual(m.missing, ['team']);
  assert.deepEqual(m.free, ['hot']);
  assert.equal(m.divider, true);
  assert.equal(m.empty, false);
  const off = tagLineModel({ tags: [], labels: ['hot'], required: [], labelsOn: false, keyOrder: [] });
  assert.deepEqual(off, { keyed: [], missing: [], free: [], empty: true, divider: false });
  assert.equal(tagLineModel({ tags: [], labels: ['a'], required: [], labelsOn: true, keyOrder: [] }).divider, false);
});

test('chooseValue: set, replace, remove', () => {
  assert.deepEqual(chooseValue(['client:acme'], 'client', 'globex'), { change: { set: 'client:globex' }, next: ['client:globex'] });
  assert.deepEqual(chooseValue(['client:acme', 'team:web'], 'client', 'acme'), { change: { remove: 'client' }, next: ['team:web'] });
  assert.deepEqual(chooseValue([], 'client', 'acme').next, ['client:acme']);
});

test('nearKey: one match, ties give null, a prefix', () => {
  assert.equal(nearKey('clent', ['client', 'team']), 'client');
  assert.equal(nearKey('cli', ['client', 'team']), 'client');
  assert.equal(nearKey('tean', ['team', 'teas']), null);
  assert.equal(nearKey('zzzzzz', ['client']), null);
  assert.equal(nearKey('ab', ['xy']), null);
});

test('parseTagQuery: each kind', () => {
  const groups = tagGroups({ dims, vocab, runTags: [] });
  const ctx = { groups, labels: ['hot'], labelsOn: true };
  assert.deepEqual(parseTagQuery('  ', ctx), { kind: 'empty' });
  assert.deepEqual(parseTagQuery('Hot', ctx), { kind: 'word', word: 'hot', create: false });
  assert.deepEqual(parseTagQuery('cold', ctx), { kind: 'word', word: 'cold', create: true });
  assert.equal(parseTagQuery('cold', { ...ctx, labelsOn: false }).create, false);
  assert.equal(parseTagQuery('cold', { ...ctx, labels: Array.from({ length: 50 }, (_, i) => `l${i}`) }).create, false);
  const bad = parseTagQuery('x'.repeat(40), ctx);
  assert.equal(bad.create, false);
  assert.ok(bad.problem);
  assert.deepEqual(parseTagQuery('client:', ctx), { kind: 'key', key: 'client', value: '', offer: 'none' });
  assert.deepEqual(parseTagQuery('client:ac', ctx), { kind: 'key', key: 'client', value: 'ac', offer: 'add' });
  assert.deepEqual(parseTagQuery('client:acme', ctx), { kind: 'key', key: 'client', value: 'acme', offer: 'none' });
  assert.deepEqual(parseTagQuery('team:zz', ctx), { kind: 'key', key: 'team', value: 'zz', offer: 'notListed' });
  assert.deepEqual(parseTagQuery('clent:x', ctx), { kind: 'unknownKey', key: 'clent', near: 'client' });
  assert.deepEqual(parseTagQuery('qqqq:x', ctx), { kind: 'unknownKey', key: 'qqqq', near: null });
});

test('matchesTagFilter: key any value, value exact, AND across keys, OR within', () => {
  const run = ['client:acme', 'team:web', 'legacy'];
  assert.equal(matchesTagFilter(run, []), true);
  assert.equal(matchesTagFilter(run, ['client']), true);
  assert.equal(matchesTagFilter(run, ['zone']), false);
  assert.equal(matchesTagFilter(run, ['client:acme']), true);
  assert.equal(matchesTagFilter(run, ['client:globex', 'client:acme']), true);
  assert.equal(matchesTagFilter(run, ['client:acme', 'team:api']), false);
  assert.equal(matchesTagFilter(run, ['client:acme', 'team']), true);
  assert.equal(matchesTagFilter(run, ['legacy']), true);
  assert.equal(matchesTagFilter(undefined, ['client']), false);
});

test('filterGroups: dims plus keys seen on rows; chosen opens', () => {
  const g = filterGroups({ dims, rows: [{ tags: ['zone:eu', 'client:acme'] }, { tags: [] }], chosen: ['zone:eu', 'extra'] });
  assert.deepEqual(g.map((x) => x.key), ['team', 'client', 'extra', 'zone']);
  const by = Object.fromEntries(g.map((x) => [x.key, x]));
  assert.equal(by.zone.open, true);
  assert.equal(by.client.open, false);
  assert.deepEqual(by.client.values, ['acme']);
});
