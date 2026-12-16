// The Chat composer's drafts (ui/public/chat/composer-drafts.mjs): one record per chat and one for New chat. Text and
// attached features persist in storage; files and the quote stay in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComposerDrafts, DRAFTS_KEY, NEW_CHAT, MAX_DRAFTS } from '../ui/public/chat/composer-drafts.mjs';
import { MAX_ATTACHED } from '../ui/public/requirements-attach/store.mjs';

const fakeStorage = (seed = {}) => {
  const data = { ...seed };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
};
const stored = (storage) => JSON.parse(storage.data[DRAFTS_KEY] ?? '{}');
const UNSET = { pinned: false, projectKey: null, workspaceId: null, label: '' };
const EMPTY = { text: '', features: { items: [], scope: UNSET }, files: [], quote: null };
const P1 = { pinned: true, projectKey: 'p1', workspaceId: null, label: 'P1' };
const draft = (text, extra = {}) => ({ text, features: { items: [], scope: UNSET }, files: [], quote: null, ...extra });
const A = 'ask_0000000a';
const B = 'ask_0000000b';

test('the storage key, New chat\'s key and the cap', () => {
  assert.deepEqual([DRAFTS_KEY, NEW_CHAT, MAX_DRAFTS], ['worca-cc.ask.drafts', 'new', 50]);
});

test('an unknown or null key gives the empty draft, a fresh copy each time', () => {
  const d = createComposerDrafts({ storage: fakeStorage() });
  assert.deepEqual(d.get(A), EMPTY);
  assert.deepEqual(d.get(null), EMPTY);
  const one = d.get(A);
  one.features.items.push({ seq: 1 });
  one.files.push({ name: 'x' });
  assert.deepEqual(d.get(A), EMPTY);
});

test('text and features persist across instances; files and the quote do not', () => {
  const storage = fakeStorage();
  const a = createComposerDrafts({ storage, now: () => 1764400000000 });
  const quote = { text: 'quoted' };
  a.put(A, draft('hello', { features: { items: [{ seq: 5, title: 'F5' }], scope: P1 }, files: [{ name: 'n.md' }], quote }));
  assert.deepEqual(a.get(A), { text: 'hello', features: { items: [{ seq: 5, title: 'F5' }], scope: P1 }, files: [{ name: 'n.md' }], quote });
  assert.equal(a.get(A).quote, quote, 'the quote is handed back as put: a send knows its own quote by identity');
  assert.deepEqual(stored(storage), { [A]: { text: 'hello', features: { items: [{ seq: 5, title: 'F5' }], scope: P1 }, at: 1764400000000 } });
  const b = createComposerDrafts({ storage });
  assert.deepEqual(b.get(A), { text: 'hello', features: { items: [{ seq: 5, title: 'F5' }], scope: P1 }, files: [], quote: null });
  a.put(B, draft('plain'));
  assert.equal(Object.hasOwn(stored(storage)[B], 'features'), false, 'no items: features is left out');
});

test('an empty draft removes the entry, from storage and memory', () => {
  const storage = fakeStorage();
  const d = createComposerDrafts({ storage });
  d.put(A, draft('hello', { files: [{ name: 'n.md' }] }));
  d.put(A, draft('  \n ', { features: { items: [], scope: P1 } }));
  assert.deepEqual(stored(storage), {});
  assert.deepEqual(d.get(A), EMPTY);
});

test('a draft of files or a quote only is kept', () => {
  const storage = fakeStorage();
  const d = createComposerDrafts({ storage });
  d.put(A, draft('', { files: [{ name: 'n.md' }] }));
  d.put(B, draft('', { quote: { text: 'q' } }));
  assert.deepEqual(d.get(A).files, [{ name: 'n.md' }]);
  assert.deepEqual(d.get(B).quote, { text: 'q' });
});

test('move carries both parts and replaces the target; the source is gone', () => {
  const storage = fakeStorage();
  const d = createComposerDrafts({ storage });
  d.put(A, draft('old target', { files: [{ name: 'old.md' }] }));
  d.put(NEW_CHAT, draft('new text', { features: { items: [{ seq: 1 }], scope: P1 }, files: [{ name: 'new.md' }], quote: { text: 'q' } }));
  d.move(NEW_CHAT, A);
  assert.deepEqual(d.get(A), { text: 'new text', features: { items: [{ seq: 1 }], scope: P1 }, files: [{ name: 'new.md' }], quote: { text: 'q' } });
  assert.deepEqual(d.get(NEW_CHAT), EMPTY);
  assert.deepEqual(Object.keys(stored(storage)), [A]);
  d.move(NEW_CHAT, A);
  assert.deepEqual(d.get(A), EMPTY, 'moving nothing leaves nothing at the target');
});

test('drop removes one; dropMany removes those named', () => {
  const storage = fakeStorage();
  const d = createComposerDrafts({ storage });
  for (const k of [A, B, 'ask_0000000c']) d.put(k, draft(k, { files: [{ name: k }] }));
  d.drop(A);
  assert.deepEqual(d.get(A), EMPTY);
  d.dropMany([B]);
  assert.deepEqual(d.get(B), EMPTY);
  assert.deepEqual(Object.keys(stored(storage)), ['ask_0000000c']);
});

test('dropMany(null) drops every chat and keeps New chat\'s draft', () => {
  const storage = fakeStorage();
  const first = createComposerDrafts({ storage });
  first.put(B, draft('from an earlier visit'));
  const d = createComposerDrafts({ storage });
  d.put(A, draft('', { files: [{ name: 'a' }] }));
  d.put(NEW_CHAT, draft('keep me', { files: [{ name: 'n' }] }));
  d.dropMany(null);
  assert.deepEqual(Object.keys(stored(storage)), [NEW_CHAT]);
  assert.deepEqual(d.get(A), EMPTY);
  assert.deepEqual([d.get(NEW_CHAT).text, d.get(NEW_CHAT).files.length], ['keep me', 1]);
});

test('past the cap the oldest goes first, never the key just written', () => {
  const storage = fakeStorage();
  let t = 100;
  const d = createComposerDrafts({ storage, now: () => (t += 1) });
  for (let i = 0; i < MAX_DRAFTS; i += 1) d.put(`ask_${i}`, draft(`t${i}`, i === 0 ? { files: [{ name: 'f' }] } : {}));
  assert.equal(Object.keys(stored(storage)).length, 50);
  d.put('ask_last', draft('last'));
  assert.equal(Object.keys(stored(storage)).length, 50);
  assert.deepEqual(d.get('ask_0'), EMPTY, 'the oldest is gone, its files too');
  assert.equal(d.get('ask_1').text, 't1');
  t = 0;                                            // a clock that jumped back: the new write is the "oldest"
  d.put('ask_back', draft('back'));
  assert.equal(d.get('ask_back').text, 'back');
  assert.equal(Object.keys(stored(storage)).length, 50);
  assert.deepEqual(d.get('ask_1'), EMPTY);
});

test('reading skips what is not a draft, de-duplicates features and caps them', () => {
  const many = Array.from({ length: MAX_ATTACHED + 2 }, (_, i) => ({ seq: i + 1 }));
  const storage = fakeStorage({ [DRAFTS_KEY]: JSON.stringify({
    [A]: { text: 7, at: 1 },
    [B]: 'nope',
    ask_c: { text: 'ok', features: { items: [{ seq: 1 }, { seq: 1 }, { seq: 'x' }, null, ...many], scope: { pinned: true, projectKey: 'p1' } }, at: 2 },
    ask_d: { text: 'no features', features: 'bad', at: 3 },
  }) });
  const d = createComposerDrafts({ storage });
  assert.deepEqual(d.get(A), EMPTY);
  assert.deepEqual(d.get(B), EMPTY);
  assert.deepEqual(d.get('ask_c').features.items, many.slice(0, MAX_ATTACHED));
  assert.deepEqual(d.get('ask_c').features.scope, { ...UNSET, pinned: true, projectKey: 'p1' });
  assert.deepEqual(d.get('ask_d'), { ...EMPTY, text: 'no features' });
});

test('corrupt JSON or a non-object value never throws, and the next write repairs it', () => {
  for (const raw of ['{not json', 'null', '42', '"x"', '[1]']) {
    const storage = fakeStorage({ [DRAFTS_KEY]: raw });
    const d = createComposerDrafts({ storage });
    assert.deepEqual(d.get(A), EMPTY, raw);
    d.put(A, draft('hi'));
    assert.equal(d.get(A).text, 'hi', raw);
    assert.equal(stored(storage)[A].text, 'hi', raw);
  }
});

test('a throwing storage never throws: drafts are held in memory', () => {
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); } };
  const getters = { get getItem() { throw new Error('denied'); }, get setItem() { throw new Error('denied'); } };
  for (const storage of [throwing, getters, null, undefined]) {
    const d = createComposerDrafts({ storage });
    d.put(A, draft('a'));
    d.put(B, draft('b'));
    assert.deepEqual([d.get(A).text, d.get(B).text], ['a', 'b']);
    d.move(A, 'ask_c');
    assert.deepEqual([d.get(A).text, d.get('ask_c').text], ['', 'a']);
    d.drop(B);
    d.put(NEW_CHAT, draft('n'));
    d.dropMany(null);
    assert.deepEqual([d.get(B).text, d.get('ask_c').text, d.get(NEW_CHAT).text], ['', '', 'n']);
  }
});

test('a full storage (reads work, writes throw): the open tab sees its latest drafts, and they are written once there is room', () => {
  const storage = fakeStorage();
  const d = createComposerDrafts({ storage });
  d.put(A, draft('before'));
  d.put(B, draft('doomed'));
  const write = storage.setItem;
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  d.put(A, draft('after'));
  d.drop(B);
  assert.deepEqual([d.get(A).text, d.get(B).text], ['after', '']);
  storage.setItem = write;
  d.put('ask_c', draft('c'));
  assert.deepEqual(Object.entries(stored(storage)).map(([k, v]) => [k, v.text]).sort(), [[A, 'after'], ['ask_c', 'c']]);
});

test('two tabs writing different chats both survive (read, modify, write)', () => {
  const storage = fakeStorage();
  const one = createComposerDrafts({ storage });
  const two = createComposerDrafts({ storage });
  one.put(A, draft('a'));
  two.put(B, draft('b'));
  one.put(NEW_CHAT, draft('n'));
  two.drop('ask_nothing');
  assert.deepEqual(Object.keys(stored(storage)).sort(), [A, B, NEW_CHAT].sort());
  assert.equal(one.get(B).text, 'b');
});
