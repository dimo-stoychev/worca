// test/ask-auto-start.test.mjs — chat flow C5: the starter. "Worca presses Start" on a stored card through the same
// doors a click uses, as the person; it never resends with a consent, never throws, and every path that does not end in
// a started card clears `starting` (C4). All its deps are fakes; the clock is the test's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutoStarter, cardRequirements, turnStartDeps } from '../src/core/ask/auto-start.mjs';
import { runBodyFromCard } from '../src/shared/run-card-body.mjs';

const TID = 'ask_00a0c0de';
const CID = 'card_00a0c0de';
const OUTSIDE_WHY = 'This chat read a web page or another outside source, so it asks first.';
const LIMIT_WHY = 'Several runs were started from this chat already, so this one asks first.';
const RUN_CARD = Object.freeze({ brief: 'Add roles', workflowId: 'wf_default', title: 'Roles', projectKey: 'shop-1a2b3c4d',
  projectDir: '/p/shop', sourceBranch: 'main', named: [] });
const SEQ_CARD = Object.freeze({ type: 'run-sequence', title: 'Team accounts', projectKey: 'shop-1a2b3c4d', projectDir: '/p/shop',
  workflowId: 'wf_default', sourceBranch: 'main', pr: { open: null, mode: 'one' }, named: [],
  members: [{ position: 1, title: 'Roles', brief: 'Add roles', dependsOn: [] }] });
const held = (why) => ({ starting: null, held: { code: 'refused', why: `Not started by itself: ${why}` } });

/** The starter over fakes: the stored block, the doors, the patches, the attachment and requirement readers. */
function rig({ door = async () => ({ status: 202, body: { runId: 'run_1' } }), seqDoor = async () => ({ status: 201, body: { id: 'seq_000000000001' } }),
  files = (ids) => ids.map((id) => ({ id, name: `${id}.txt`, path: `/h/ask/${TID}/att/${id}` })), reqs = [], now } = {}) {
  const calls = { run: [], seq: [], patches: [], files: [], reqs: [] };
  const box = { block: { kind: 'card', id: CID, state: 'proposed', card: RUN_CARD, starting: true } };
  const starter = createAutoStarter({
    startRun: (a) => { calls.run.push(a); return door(a, box); },
    startSequence: (a) => { calls.seq.push(a); return seqDoor(a, box); },
    patchCard: (threadId, cardId, patch) => {
      calls.patches.push(patch);
      if (threadId !== TID || cardId !== CID) return null;
      box.block = { ...box.block, ...patch };
      return box.block;
    },
    findCard: (threadId, cardId) => (threadId === TID && cardId === CID ? { message: { id: 'msg_1' }, block: box.block } : null),
    attachmentFiles: (threadId, ids) => { calls.files.push([threadId, ids]); return files(ids); },
    requirementsOf: (threadId, cardId) => { calls.reqs.push([threadId, cardId]); return reqs; },
    ...(now ? { now } : {}),
  });
  const start = (over = {}) => starter.start({ threadId: TID, cardId: CID, tool: 'propose_run', card: RUN_CARD, viewer: 'pat', actor: 'pat', ...over });
  return { starter, start, calls, box };
}
const tick = () => new Promise((r) => setImmediate(r));

test('it calls the run door with the card\'s body, the viewer, the attachments and the requirements of the person\'s message, and hands over no startedBy', async () => {
  const card = { ...RUN_CARD, attachments: [{ id: 'att_00000001', name: 'spec.md', bytes: 10, kind: 'text' }, { name: 'no id' }] };
  const { start, calls } = rig({ reqs: [{ seq: 1 }, { seq: 3 }] });
  assert.deepEqual(await start({ card }), { started: true });
  assert.equal(calls.run.length, 1);
  const [a] = calls.run;
  assert.deepEqual(Object.keys(a).sort(), ['body', 'extrasFiles', 'viewer'], 'no startedBy, no actor');
  assert.deepEqual(a.body, { ...runBodyFromCard(card, { threadId: TID, cardId: CID }), requirements: [{ seq: 1 }, { seq: 3 }] });
  assert.equal(a.body.askThreadId, TID);
  assert.equal(a.body.askCardId, CID);
  assert.equal(a.viewer, 'pat');
  assert.deepEqual(a.extrasFiles, [{ id: 'att_00000001', name: 'att_00000001.txt', path: `/h/ask/${TID}/att/att_00000001` }]);
  assert.deepEqual(calls.files, [[TID, ['att_00000001']]]);
  assert.deepEqual(calls.reqs, [[TID, CID]]);
  assert.ok(!JSON.stringify(a).includes('startedBy'));
  assert.equal(calls.seq.length, 0);
});

test('no attachments: extrasFiles is null; requirements the dep does not give (the flag off answers []) are not sent; a card with a source sends none', async () => {
  const plain = rig({ reqs: [] });
  await plain.start();
  assert.equal(plain.calls.run[0].extrasFiles, null);
  assert.equal(Object.hasOwn(plain.calls.run[0].body, 'requirements'), false, 'the dep answered [] (the requirements flag off)');
  const sourced = rig({ reqs: [{ seq: 2 }] });
  const card = { ...RUN_CARD, brief: '', source: { type: 'plugin', plugin: 'jira', sourceId: 'jira', taskId: 'PROJ-1' } };
  await sourced.start({ card });
  assert.equal(Object.hasOwn(sourced.calls.run[0].body, 'requirements'), false);
  assert.deepEqual(sourced.calls.reqs, [], 'never asked for a card with a source');
  assert.deepEqual(sourced.calls.run[0].body.source, { type: 'plugin', plugin: 'jira', sourceId: 'jira', taskId: 'PROJ-1' });
});

test('cardRequirements: the feature seqs of the nearest user row above the card\'s reply', () => {
  const feature = (seq) => ({ kind: 'feature', seq, id: `req_${seq}`, title: `R${seq}` });
  const card = (id) => ({ kind: 'card', id, state: 'proposed', card: {} });
  const rows = [
    { role: 'user', text: 'one', blocks: [feature(1)] },
    { role: 'assistant', text: '', blocks: [card('card_a')] },
    { role: 'user', text: 'two', blocks: [feature(2), { kind: 'text', text: 'x' }, feature(3), feature(2), { kind: 'feature', seq: 'x' }] },
    { role: 'user', text: 'merged away', supersededBy: 'msg_9', blocks: [feature(9)] },
    { role: 'assistant', text: '', blocks: [{ kind: 'text', text: 'thinking' }] },
    { role: 'assistant', text: '', blocks: [{ kind: 'text', text: 'a' }, card('card_b')] },
    { role: 'user', text: 'three', blocks: null },
    { role: 'assistant', text: '', blocks: [card('card_c')] },
    { role: 'assistant', text: '', blocks: { kind: 'card', id: 'card_d' } },
  ];
  assert.deepEqual(cardRequirements(rows, 'card_a'), [{ seq: 1 }]);
  assert.deepEqual(cardRequirements(rows, 'card_b'), [{ seq: 2 }, { seq: 3 }], 'deduplicated; a row a voice merge replaced is skipped');
  assert.deepEqual(cardRequirements(rows, 'card_c'), [], 'the nearest user row has none: it stops there');
  assert.deepEqual(cardRequirements(rows, 'card_d'), [], 'not an array of blocks');
  assert.deepEqual(cardRequirements(rows, 'card_none'), []);
  assert.deepEqual(cardRequirements(rows, null), []);
  assert.deepEqual(cardRequirements(null, 'card_a'), []);
});

test('200: started, and the starter writes nothing (the door flipped the card)', async () => {
  for (const status of [200, 201, 202, 299]) {
    const { start, calls } = rig({ door: async () => ({ status, body: {} }) });
    assert.deepEqual(await start(), { started: true }, String(status));
    assert.deepEqual(calls.patches, [], String(status));
  }
});

test('403 keeps the card with Not started by itself: total cost limit reached', async () => {
  const { start, calls, box } = rig({ door: async () => ({ status: 403, body: { error: 'total cost limit reached', budget: {} } }) });
  assert.deepEqual(await start(), { started: false, code: 'refused' });
  assert.deepEqual(calls.patches, [held('total cost limit reached')]);
  assert.equal(box.block.starting, null);
  assert.deepEqual(box.block.held, { code: 'refused', why: 'Not started by itself: total cost limit reached' });
  // A door that names no error says its status.
  const bare = rig({ door: async () => ({ status: 500, body: null }) });
  await bare.start();
  assert.deepEqual(bare.calls.patches, [held('request failed (500)')]);
  const branch = rig({ door: async () => ({ status: 400, body: { error: 'Pick a source branch', code: 'source-branch-required' } }) });
  await branch.start();
  assert.deepEqual(branch.calls.patches, [held('Pick a source branch')]);
});

test('a 409 on a card a click already started writes no held', async () => {
  const { start, calls, box } = rig({ door: async (_a, b) => {
    b.block = { ...b.block, state: 'started', runId: 'run_click' };   // the click won the race
    return { status: 409, body: { error: 'card is no longer proposed (started)' } };
  } });
  assert.deepEqual(await start(), { started: false, code: 'refused' });
  assert.deepEqual(calls.patches, [{ starting: null }]);
  assert.equal(box.block.held, undefined);
  assert.equal(box.block.state, 'started');
  // A Decline that won the race is no longer proposed either.
  const declined = rig({ door: async (_a, b) => { b.block = { ...b.block, state: 'dismissed' }; return { status: 409, body: { error: 'card is dismissed' } }; } });
  await declined.start();
  assert.deepEqual(declined.calls.patches, [{ starting: null }]);
});

test('the sequence door\'s lock answer writes no held', async () => {
  const { start, calls, box } = rig({ seqDoor: async () => ({ status: 409, body: { error: 'This card is being started.' } }) });
  assert.deepEqual(await start({ card: SEQ_CARD }), { started: false, code: 'refused' });
  assert.deepEqual(calls.patches, [{ starting: null }]);
  assert.equal(box.block.state, 'proposed', 'the card still reads proposed: the winner\'s own answer decides the rest');
  assert.equal(box.block.held, undefined);
  // Any other refusal of the sequence door holds the card.
  const other = rig({ seqDoor: async () => ({ status: 400, body: { error: 'The branch dev does not exist in acme-web.' } }) });
  await other.start({ card: SEQ_CARD });
  assert.deepEqual(other.calls.patches, [held('The branch dev does not exist in acme-web.')]);
});

test('it never sends a consent: the door\'s overridable refusals are refusals, asked once', async () => {
  for (const answer of [
    { status: 409, body: { error: 'the attached run is running', code: 'RUN_IN_PROGRESS' } },
    { status: 409, body: { error: 'the base diverged', code: 'sync-diverged', choices: ['merge', 'reset'] } },
    { status: 409, body: { error: 'this engine cannot hold the guardrails', code: 'engine-refused', overridable: true } },
    { status: 409, body: { error: 'Normal cannot run on this engine', code: 'GUARDRAILS_CARD_ENGINE' } },
  ]) {
    const { start, calls } = rig({ door: async () => answer });
    await start();
    assert.equal(calls.run.length, 1, answer.body.code);
    for (const k of ['syncPolicy', 'confirmAttachedRunning', 'allowUnguardedEngine']) assert.equal(Object.hasOwn(calls.run[0].body, k), false, k);
    assert.deepEqual(calls.patches, [held(answer.body.error)], answer.body.code);
  }
});

test('a door that throws is a refusal, and the starter never throws, not even when a patch throws', async () => {
  const sync = rig({ door: () => { throw new Error('boom'); } });
  assert.deepEqual(await sync.start(), { started: false, code: 'refused' });
  assert.deepEqual(sync.calls.patches, [held('boom')]);
  const async_ = rig({ door: async () => { throw new Error('the server went away'); } });
  await async_.start();
  assert.deepEqual(async_.calls.patches, [held('the server went away')]);
  const seq = rig({ seqDoor: async () => { throw new Error('createRunSequence failed'); } });
  await seq.start({ card: SEQ_CARD });
  assert.deepEqual(seq.calls.patches, [held('createRunSequence failed')]);
  // Every dep throws: start still resolves.
  const broken = createAutoStarter({
    startRun: () => { throw new Error('a'); }, startSequence: () => { throw new Error('b'); },
    patchCard: () => { throw new Error('c'); }, findCard: () => { throw new Error('d'); },
    attachmentFiles: () => { throw new Error('e'); }, requirementsOf: () => { throw new Error('f'); },
  });
  assert.deepEqual(await broken.start({ threadId: TID, cardId: CID, card: RUN_CARD }), { started: false, code: 'refused' });
  assert.deepEqual(await broken.start({ threadId: TID, cardId: CID, card: { ...RUN_CARD, attachments: [{ id: 'att_1' }] } }), { started: false, code: 'refused' });
  assert.deepEqual(await broken.start({ threadId: TID, cardId: CID, card: SEQ_CARD }), { started: false, code: 'refused' });
  assert.deepEqual(await broken.start({ threadId: TID, cardId: CID, card: { brief: 'x', projectKey: 'k' } }), { started: false, code: 'needs' });
});

test('a door that does not answer in time is a refusal; its late answer writes nothing more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let answer;
  const { start, calls } = rig({ door: () => new Promise((r) => { answer = r; }) });
  let out = null;
  const p = start().then((v) => { out = v; });
  await tick();
  t.mock.timers.tick(120_000 - 1);
  await tick();
  assert.equal(out, null, 'still waiting one millisecond before the limit');
  assert.deepEqual(calls.patches, []);
  t.mock.timers.tick(1);
  await p;
  assert.deepEqual(out, { started: false, code: 'refused' });
  assert.deepEqual(calls.patches, [held('it took too long')]);
  answer({ status: 202, body: { runId: 'late' } });   // the door's own flip starts the card and clears held (C4)
  await tick();
  assert.deepEqual(calls.patches, [held('it took too long')]);
});

test('a door that answers in time, or throws, leaves no timer behind', async () => {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const set = [];
  const cleared = [];
  globalThis.setTimeout = (fn, ms, ...args) => { const h = realSet(fn, ms, ...args); if (ms === 120_000) set.push(h); return h; };
  globalThis.clearTimeout = (h) => { cleared.push(h); return realClear(h); };
  try {
    const ok = rig();
    assert.deepEqual(await ok.start(), { started: true });
    const thrown = rig({ door: async () => { throw new Error('boom'); } });
    await thrown.start();
  } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
  assert.equal(set.length, 2, 'one limit timer per door call');
  for (const h of set) assert.ok(cleared.includes(h), 'each is cleared once the door answered');
});

test('a Stop before the door starts nothing', async () => {
  const ac = new AbortController();
  ac.abort();
  const { start, calls, box } = rig();
  assert.deepEqual(await start({ signal: ac.signal }), { started: false, code: 'stopped' });
  assert.deepEqual(calls.run, []);
  assert.deepEqual(calls.seq, []);
  assert.deepEqual(calls.patches, [{ starting: null }]);
  assert.equal(box.block.held, undefined);
  // A signal not aborted (or a press, which has none) goes on.
  const live = rig();
  assert.deepEqual(await live.start({ signal: new AbortController().signal }), { started: true });
});

test('a sequence card goes to the sequence door, as the person', async () => {
  const { start, calls } = rig();
  assert.deepEqual(await start({ card: SEQ_CARD, actor: 'pat', actorSource: 'access' }), { started: true });
  assert.deepEqual(calls.seq, [{ threadId: TID, cardId: CID, actor: 'pat', actorSource: 'access' }]);
  assert.deepEqual(calls.run, []);
  assert.deepEqual(calls.patches, []);
});

test('the turn hands the sequence door the source it was given beside the actor (#1898)', async () => {
  const { starter, calls } = rig();
  const deps = turnStartDeps(starter, { threadId: TID, origin: 'person', mode: 'auto', viewer: 'pat', actor: 'pat', actorSource: 'access' });
  assert.deepEqual(await deps.autoStart({ cardId: CID, card: SEQ_CARD }), { started: true });
  assert.deepEqual(calls.seq, [{ threadId: TID, cardId: CID, actor: 'pat', actorSource: 'access' }]);
  const bare = rig();
  await turnStartDeps(bare.starter, { threadId: TID, origin: 'person', mode: 'auto', actor: 'local' }).autoStart({ cardId: CID, card: SEQ_CARD });
  assert.deepEqual(bare.calls.seq, [{ threadId: TID, cardId: CID, actor: 'local', actorSource: null }]);
});

test('a gone attachment holds the card with An attached file is no longer in this chat.', async () => {
  const { start, calls, box } = rig({ files: () => null });
  const card = { ...RUN_CARD, attachments: [{ id: 'att_00000001', name: 'spec.md' }] };
  assert.deepEqual(await start({ card }), { started: false, code: 'refused' });
  assert.deepEqual(calls.run, []);
  assert.deepEqual(calls.patches, [held('An attached file is no longer in this chat.')]);
  assert.equal(box.block.held.why, 'Not started by itself: An attached file is no longer in this chat.');
});

test('a card with no folder (a guard: C2 already keeps it) starts nothing: needs', async () => {
  const { start, calls } = rig();
  assert.deepEqual(await start({ card: { brief: 'x', projectKey: 'shop-1a2b3c4d' } }), { started: false, code: 'needs' });
  assert.deepEqual(calls.run, []);
  assert.deepEqual(calls.patches, [{ starting: null }]);
});

test('verdict: C2\'s verdict with the input\'s confirm and the chat\'s starts of the last hour', () => {
  const { starter } = rig();
  const v = (over = {}) => starter.verdict({ threadId: TID, card: RUN_CARD, input: {}, mode: 'auto', origin: 'person', channel: false, readOutside: false, tries: 0, ...over });
  assert.deepEqual(v({ input: { confirm: ' Deletes the orders table ' } }), { start: 'card', code: 'confirm', why: 'Deletes the orders table' });
  assert.deepEqual(v({ input: undefined, mode: 'ask' }), { start: 'card', code: 'setting', why: '' });
  assert.deepEqual(v({ readOutside: true }), { start: 'card', code: 'outside', why: OUTSIDE_WHY });
  assert.deepEqual(v({ origin: 'run-event' }), { start: 'card', code: 'event', why: '' });
  assert.deepEqual(v({ channel: true }), { start: 'card', code: 'channel', why: '' });
  assert.deepEqual(v(), { start: 'now' });
});

test('four proposals handled side by side: three start, the fourth is a card (the try is counted before the start)', async () => {
  const waiting = [];
  const { starter, calls } = rig({ door: () => new Promise((r) => waiting.push(r)) });
  // The turn's own count (`_startTries`) goes up at each `now`, before any start is awaited.
  let tries = 0;
  const verdicts = [];
  const starts = [];
  for (let i = 0; i < 4; i += 1) {
    const v = starter.verdict({ threadId: TID, card: RUN_CARD, input: {}, mode: 'auto', origin: 'person', channel: false, readOutside: false, tries });
    verdicts.push(v);
    if (v.start === 'now') { tries += 1; starts.push(starter.start({ threadId: TID, cardId: CID, card: RUN_CARD, viewer: 'pat' })); }
  }
  assert.deepEqual(verdicts.map((x) => x.start), ['now', 'now', 'now', 'card']);
  assert.deepEqual(verdicts[3], { start: 'card', code: 'limit', why: LIMIT_WHY });
  await tick();
  assert.equal(calls.run.length, 3, 'three doors asked while none has answered');
  for (const r of waiting) r({ status: 202, body: {} });
  assert.deepEqual(await Promise.all(starts), [{ started: true }, { started: true }, { started: true }]);
  // The chat's hour counts each try at the verdict too: 7 more in other replies make 10, the 11th is a card.
  const hourly = [];
  for (let i = 0; i < 8; i += 1) hourly.push(starter.verdict({ threadId: TID, card: RUN_CARD, mode: 'auto', origin: 'person', tries: 0 }).start);
  assert.deepEqual(hourly, ['now', 'now', 'now', 'now', 'now', 'now', 'now', 'card']);
});

test('the 11th start in an hour is a card, and the first after the hour starts', () => {
  let t = Date.parse('2026-12-05T10:00:00.000Z');
  const { starter } = rig({ now: () => t });
  const v = (threadId = TID) => starter.verdict({ threadId, card: RUN_CARD, input: {}, mode: 'auto', origin: 'person', channel: false, readOutside: false, tries: 0 });
  const first = t;
  for (let i = 0; i < 10; i += 1) { assert.deepEqual(v(), { start: 'now' }, `start ${i + 1}`); t += 60_000; }
  assert.deepEqual(v(), { start: 'card', code: 'limit', why: LIMIT_WHY }, 'the 11th');
  assert.deepEqual(v('ask_00b0b0b0'), { start: 'now' }, 'another chat has its own hour');
  t = first + 3_599_999;
  assert.deepEqual(v(), { start: 'card', code: 'limit', why: LIMIT_WHY }, 'the first start is not yet an hour old: still counted');
  t = first + 3_600_000;
  assert.deepEqual(v(), { start: 'now' }, 'the first start left the hour');
  assert.deepEqual(v(), { start: 'card', code: 'limit', why: LIMIT_WHY }, 'and the hour is full again');
  // A card verdict is no try.
  t += 7_200_000;
  for (let i = 0; i < 12; i += 1) starter.verdict({ threadId: TID, card: RUN_CARD, mode: 'ask', origin: 'person' });
  assert.deepEqual(v(), { start: 'now' });
});
