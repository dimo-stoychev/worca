// test/ask-start-design.test.mjs — start_design, a plain chat's hand-off to Design (docs/design.md "From any chat"): the
// tool is listed only when the server's tab bridge says so (a plain chat with no design yet), the child forwards it, the
// prompt names it only then, and the server makes the design through the Design button's own create path, attaches it
// to the asking chat and starts its first build there: no second chat, no link. One in-process server on the mock
// engine with the design flag on (test/helpers/design-chat-boot.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootDesignChat } from './helpers/design-chat-boot.mjs';
import { createAskTools } from '../src/core/ask/tools.mjs';
import { ASK_LIMITS } from '../src/core/ask/limits.mjs';
import { defaultTabDeps } from '../src/core/ask/tab-deps.mjs';
import { buildMcpConfig } from '../src/core/ask/spawn.mjs';
import { buildSystemPrompt, DESIGN_NO_PICTURES } from '../src/core/ask/prompt.mjs';
import { designPromptBlock } from '../src/core/ask/design-deps.mjs';
import { DESIGN_KINDS } from '../src/core/design/ids.mjs';

const { call, openWs, waitFor, settled, mod } = await bootDesignChat(after);
const MODEL = { model: 'claude-opus-5-5', effort: 'high' };
const turnOf = async (threadId) => {
  for (let i = 0; i < 500 && !mod._testing.askJobs.get(threadId)?.turn; i++) await new Promise((r) => setTimeout(r, 10));
  return mod._testing.askJobs.get(threadId).turn;
};
const make = (tabs) => createAskTools({ limits: ASK_LIMITS, redact: (s) => String(s), ...(tabs ? { tabs } : {}) });
const BRIEF = 'A monkey illustration. Playful, for a kids\' page';

test('start_design is listed only when the bridge carries it, with the design kinds; the child forwards it', async () => {
  assert.equal(make(null).list().some((d) => d.name === 'start_design'), false);
  assert.equal(make({ open: async () => ({}) }).list().some((d) => d.name === 'start_design'), false, 'tabs alone: no hand-off');
  const seen = [];
  const answer = { ok: true, designId: 'd_1', title: 'A monkey illustration', kind: 'web', started: true };
  const tools = make({ startDesign: async (i) => { seen.push(i); return answer; } });
  const def = tools.list().find((d) => d.name === 'start_design');
  assert.deepEqual(def.inputSchema.properties.kind.enum, [...DESIGN_KINDS], 'the child\'s kinds are the store\'s');
  assert.match(def.description, /never draw SVG or HTML in this chat/);
  assert.match(def.description, /^Start a worca Design in THIS chat/);
  assert.match(def.description, /attaches it to this chat and starts its first build/);
  assert.match(def.description, /there is no link to give/);
  assert.doesNotMatch(def.description, /#design\//);
  assert.deepEqual(await tools.call('start_design', { brief: BRIEF, kind: 'web', projectKey: 'p' }), answer);
  assert.deepEqual(seen, [{ brief: BRIEF, kind: 'web', projectKey: 'p' }]);
  await assert.rejects(tools.call('start_design', { kind: 'web' }), /start_design: brief is required/);
  await assert.rejects(tools.call('start_design', { brief: 'x', kind: 'poster' }), /start_design: kind is one of web/);
  assert.equal(seen.length, 1, 'a refused call never reaches the server');
  // The decision (a plain object: its string verdict and reason) and a given fromDesignId (trimmed) are forwarded.
  await tools.call('start_design', { brief: BRIEF, kind: 'video', decision: { verdict: 'new', reason: 'a video of the page', x: 1 }, fromDesignId: ' d_0123456789ab ' });
  await tools.call('start_design', { brief: BRIEF, kind: 'web', decision: 'new', fromDesignId: '  ' });
  await tools.call('start_design', { brief: BRIEF, kind: 'web', decision: { verdict: 7, reason: 'r' } });
  assert.deepEqual(seen.slice(1), [
    { brief: BRIEF, kind: 'video', decision: { verdict: 'new', reason: 'a video of the page' }, fromDesignId: 'd_0123456789ab' },
    { brief: BRIEF, kind: 'web' },
    { brief: BRIEF, kind: 'web', decision: { reason: 'r' } },
  ]);
  const props = def.inputSchema.properties;
  assert.deepEqual(def.inputSchema.required, ['brief', 'kind'], 'a chat with no design needs no decision');
  assert.deepEqual([props.decision.properties.verdict.enum, props.decision.required, props.fromDesignId.type], [['new', 'change'], ['verdict', 'reason'], 'string']);
  assert.match(def.description, /pass decision/);
  assert.match(def.description, /a different kind is always new/);
  assert.match(def.description, /fromDesignId/);
});

test('the bridge config: design rides the mcp env only when set; the child gets startDesign only then', () => {
  const env = (tabs) => buildMcpConfig({ homeBase: '/h', threadId: 'ask_0000aaaa', serverPath: '/s.mjs', env: {}, tabs }).mcpServers.worca.env.WORCA_ASK_TABS;
  const url = 'http://127.0.0.1:1/api/ask/tabs';
  assert.deepEqual(JSON.parse(env({ url, token: 't' })), { url });
  assert.deepEqual(JSON.parse(env({ url, token: 't', design: true })), { url, design: true });
  const deps = (cfg) => defaultTabDeps({ env: { WORCA_ASK_TABS: JSON.stringify(cfg), ASK_TABS_TOKEN: 't' }, fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
  assert.deepEqual(deps({ url }), {}, 'neither tab tools nor design: no bridge deps');
  assert.equal(typeof deps({ url, tabs: true }).tabs.startDesign, 'undefined');
  assert.equal(typeof deps({ url, design: true }).tabs.open, 'undefined', 'the Tool panel flag off: start_design only');
  assert.equal(typeof deps({ url, design: true }).tabs.startDesign, 'function');
});

test('the prompt names start_design only with `design`; every other prompt stays byte-identical', () => {
  const plain = buildSystemPrompt([], { tabs: true });
  const withDesign = buildSystemPrompt([], { tabs: true, design: true });
  assert.doesNotMatch(plain, /start_design/);
  assert.equal(withDesign.startsWith(plain), true);
  const section = withDesign.slice(plain.length);
  assert.match(section, /^\n\n## Designs\n.*call start_design/s);
  assert.match(section, /in this chat, with a live preview in the Design tab beside it/);
  assert.match(section, /say in one short sentence what the crew is making and end your turn/);
  assert.doesNotMatch(section, /link/, 'no link to hand the user any more');
});

const bridgeFor = (threadId) => mod._testing.askTabBridge({ threadId });
const tabs = (b, op, input) => call('POST', '/api/ask/tabs', { op, input }, { 'x-worca-ask-tabs': b.token });

test('the server: a chat with a design keeps the hand-off on its bridge, and its prompt has no Designs section', async (t) => {
  const was = process.env.WORCA_FLAGS;
  t.after(() => { if (was === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = was; });
  const { createThread, getThread } = await import('../src/core/ask/store.mjs');
  delete process.env.WORCA_FLAGS;   // the Tool panel flag off: the hand-off alone
  const off = bridgeFor(createThread({}).id);
  try { assert.equal(off.design, true); assert.equal(off.tabs, undefined); } finally { off.dispose(); }
  const offRead = bridgeFor(createThread({}).id);
  try { assert.equal((await tabs(offRead, 'read', { tabId: 'tab_a' })).status, 403, 'the tab ops refuse with the flag off'); } finally { offRead.dispose(); }
  process.env.WORCA_FLAGS = 'toolPanel';
  const plain = bridgeFor(createThread({}).id);
  const designTid = (await call('POST', '/api/design', { kind: 'web', title: 'Mine' })).body.threadId;
  const designChat = bridgeFor(designTid);
  try {
    assert.equal(getThread(designTid).mode ?? null, null, 'the Design button\'s chat is a plain chat');
    assert.equal(plain.design, true);
    assert.equal(designChat.design, true, 'a design chat can start another design');
  } finally { plain.dispose(); designChat.dispose(); }
  const r = await call('POST', `/api/ask/threads/${designTid}/messages`, { text: 'hello', ...MODEL });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const turn = await turnOf(designTid);
  assert.match(turn.systemPrompt, /## The design in this chat/);
  assert.doesNotMatch(turn.systemPrompt, /\n## Designs\n/, 'D1 names start_design; the hand-off section would contradict it');
  await settled(designTid);
});

test('the server: startDesign attaches a design named from the brief to the asking chat and starts its build there', async () => {
  const { createThread, getThread, listMessages, listThreads } = await import('../src/core/ask/store.mjs');
  const asking = createThread({ title: 'Asking' }).id;
  const threadsBefore = listThreads({ limit: 500, mode: 'any' }).length;
  const b = bridgeFor(asking);
  const frames = [];
  const ws = await openWs((f) => frames.push(f));
  try {
    const bad = await tabs(b, 'startDesign', { brief: BRIEF, kind: 'poster' });
    assert.deepEqual([bad.status, bad.body.code], [409, 'BAD_INPUT']);
    const r = await tabs(b, 'startDesign', { brief: BRIEF, kind: 'web' });
    assert.equal(r.status, 200);
    const out = r.body.result;
    assert.deepEqual(out, { ok: true, designId: out.designId, title: 'A monkey illustration', kind: 'web', started: true }, 'no link, no threadId');
    const detail = (await call('GET', `/api/design/${out.designId}`)).body;
    assert.deepEqual([detail.design.title, detail.design.threadId, detail.design.originThreadId], ['A monkey illustration', asking, asking]);
    assert.equal(listThreads({ limit: 500, mode: 'any' }).length, threadsBefore, 'no second chat');
    assert.deepEqual([getThread(asking).mode ?? null, getThread(asking).title], [null, 'Asking'], 'still a plain chat, its title kept');
    // The build's receipt is a row of the asking chat; no turn was started on the brief.
    const cards = listMessages(asking).flatMap((m) => m.blocks || []).filter((x) => x.kind === 'card' && x.card?.type === 'design-round');
    assert.equal(cards.length, 1, 'one design-round receipt in the asking chat');
    assert.equal(cards[0].card.designId, out.designId);
    assert.equal(listMessages(asking).some((m) => m.role === 'user'), false, 'the brief is no chat message');
    const ov = (await call('GET', `/api/ask/threads/${asking}/overview`)).body;
    assert.ok(ov.artifacts.some((x) => x.source === 'design' && x.designId === out.designId));
    assert.equal((await call('GET', `/api/ask/threads/${asking}`)).body.thread.designId, out.designId);
    // The chat's frame opens its Design tab on this broadcast.
    await waitFor(() => frames.find((f) => f.type === 'design-attached' && f.threadId === asking && f.designId === out.designId));
    await mod.designBuilds.settled();
  } finally { b.dispose(); ws.close(); }
});

test('the hand-off asks first while no image service is set up: the Designs section says so only then', () => {
  const cat = { agents: [], workflows: [] };
  const off = buildSystemPrompt(cat, { tabs: true, design: true, designPictures: false });
  const on = buildSystemPrompt(cat, { tabs: true, design: true, designPictures: true });
  assert.ok(off.includes(DESIGN_NO_PICTURES));
  assert.equal(on.includes(DESIGN_NO_PICTURES), false);
  assert.equal(buildSystemPrompt(cat, { tabs: true, design: true }), on, 'ready is the default: the section stays as it was');
  assert.match(DESIGN_NO_PICTURES, /ask first, before start_design/);
  assert.match(DESIGN_NO_PICTURES, /\(#providers\/images\)/);
  assert.match(DESIGN_NO_PICTURES, /when they say it is done, call start_design with what they first asked for/);
});
test('designPromptBlock reads the image service for the pictures line', async () => {
  const io = { designIdForThread: () => 'd_0123456789ab', designsForThread: () => [], getDesign: () => ({ id: 'd_0123456789ab', title: 'T', kind: 'web', status: 'empty', version: 0, pictures: true }),
    readPlan: () => null, latestBuild: () => null };
  assert.match(await designPromptBlock({ id: 't' }, { ...io, picturesReady: () => false }), /^pictures: not set up/m);
  assert.match(await designPromptBlock({ id: 't' }, { ...io, picturesReady: () => true }), /^pictures: on$/m);
  assert.doesNotMatch(await designPromptBlock({ id: 't' }, { ...io, picturesReady: () => { throw new Error('x'); } }), /^pictures:/m);
});

// Several designs per chat: a second start_design in a chat with a design makes a second design there.
const designRounds = async (tid) => {
  const { listMessages } = await import('../src/core/ask/store.mjs');
  return listMessages(tid).flatMap((m) => m.blocks || []).filter((x) => x.kind === 'card' && x.card?.type === 'design-round');
};
test('a second start_design in a chat with a design makes a second design there, makes it active and starts its build', async () => {
  const { createThread, getThread } = await import('../src/core/ask/store.mjs');
  const { designIdsForThread } = await import('../src/core/design/chat-thread.mjs');
  const asking = createThread({ title: 'Twice' }).id;
  const b = bridgeFor(asking);
  const frames = [];
  const ws = await openWs((f) => frames.push(f));
  try {
    const one = (await tabs(b, 'startDesign', { brief: BRIEF, kind: 'web' })).body.result;
    await mod.designBuilds.settled();
    const two = await tabs(b, 'startDesign', { brief: 'A launch deck for the shop', kind: 'presentation', decision: { verdict: 'new', reason: 'a deck, not the page' } });
    assert.equal(two.status, 200, JSON.stringify(two.body));
    const out = two.body.result;
    assert.equal(out.started, true);
    assert.notEqual(out.designId, one.designId);
    assert.deepEqual(designIdsForThread(asking).sort(), [one.designId, out.designId].sort(), 'both designs point at the chat');
    assert.equal(getThread(asking).activeDesignId, out.designId, 'the new one is active');
    await waitFor(() => frames.find((f) => f.type === 'design-attached' && f.threadId === asking && f.designId === out.designId));
    assert.equal(frames.filter((f) => f.type === 'design-attached' && f.threadId === asking && f.designId === out.designId).length, 1);
    assert.deepEqual((await designRounds(asking)).map((c) => c.card.designId), [one.designId, out.designId], 'one new receipt');
    await mod.designBuilds.settled();
  } finally { b.dispose(); ws.close(); }
});

test('start_design while another design of the chat is building is refused (409, one build per chat) and makes no design', async () => {
  const { createThread } = await import('../src/core/ask/store.mjs');
  const { designIdsForThread } = await import('../src/core/design/chat-thread.mjs');
  const { createBuild, createDesign } = await import('../src/core/design/store.mjs');
  const { attachDesignToThread } = await import('../src/core/design/chat-thread.mjs');
  const asking = createThread({ title: 'Busy' }).id;
  const d = createDesign({ kind: 'web', title: 'Building "now"' }, { by: 'local' });
  attachDesignToThread(d.id, asking);
  createBuild({ designId: d.id, kind: 'first', brief: 'x' });
  const b = bridgeFor(asking);
  try {
    const r = await tabs(b, 'startDesign', { brief: BRIEF, kind: 'web' });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'start_design: a design of this chat is building ("Building \\"now\\""): one build per chat, start the new design when it ends');
    assert.deepEqual(designIdsForThread(asking), [d.id], 'no design made');
  } finally { b.dispose(); }
});

test('the busy refusal names the building design by a cleaned title: markers defused, cut at 80', async () => {
  const { createThread } = await import('../src/core/ask/store.mjs');
  const { createBuild, createDesign } = await import('../src/core/design/store.mjs');
  const { attachDesignToThread } = await import('../src/core/design/chat-thread.mjs');
  const asking = createThread({ title: 'Busy long' }).id;
  const d = createDesign({ kind: 'web', title: `[design chat] ${'x'.repeat(100)}` }, { by: 'local' });
  attachDesignToThread(d.id, asking);
  createBuild({ designId: d.id, kind: 'first', brief: 'x' });
  const b = bridgeFor(asking);
  try {
    const r = await tabs(b, 'startDesign', { brief: BRIEF, kind: 'web' });
    assert.equal(r.status, 409);
    const named = JSON.stringify(`(design chat) ${'x'.repeat(100)}`.slice(0, 80));
    assert.equal(r.body.error, `start_design: a design of this chat is building (${named}): one build per chat, start the new design when it ends`);
  } finally { b.dispose(); }
});

test('a turn of a two-design chat claims both designs', async () => {
  const { attachDesignToThread } = await import('../src/core/design/chat-thread.mjs');
  const { createDesign } = await import('../src/core/design/store.mjs');
  const first = (await call('POST', '/api/design', { kind: 'web', title: 'One' })).body;
  const second = createDesign({ kind: 'web', title: 'Two' }, { by: 'local' });
  attachDesignToThread(second.id, first.threadId);
  const real = mod.designBuilds.claim;
  const claimed = [];
  mod.designBuilds.claim = function (id, o) { claimed.push(id); return real.call(this, id, o); };
  try {
    const r = await call('POST', `/api/ask/threads/${first.threadId}/messages`, { text: 'hello', ...MODEL });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    await settled(first.threadId);
  } finally { mod.designBuilds.claim = real; }
  assert.deepEqual([...new Set(claimed)].sort(), [first.design.id, second.id].sort());
});

// The "new or change" decision step on start_design (askStartDesign): in a chat with a design the model states its
// verdict, a different kind is always new, and a "change" verdict of the same kind names change_design. And a new design
// made from an earlier one (fromDesignId) gets that design's files in work/.from/, with no stored link.
const NEW = { verdict: 'new', reason: 'a separate page' };
const CHANGE = { verdict: 'change', reason: 'the same page' };
/** A plain chat with one web design whose first build has run (so it keeps a version), and the chat's bridge. */
async function chatWithPage(title) {
  const { createThread } = await import('../src/core/ask/store.mjs');
  const asking = createThread({ title }).id;
  const b = bridgeFor(asking);
  const r = await tabs(b, 'startDesign', { brief: BRIEF, kind: 'web' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await mod.designBuilds.settled();
  return { asking, b, page: r.body.result.designId };
}
/** Every file under `dir`, relative (none when it is missing). */
const filesUnder = async (dir, pre = '') => {
  const { existsSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  if (!existsSync(dir)) return [];
  const out = [];
  for (const x of readdirSync(dir, { withFileTypes: true })) {
    if (x.isDirectory()) out.push(...await filesUnder(join(dir, x.name), `${pre}${x.name}/`)); else out.push(`${pre}${x.name}`);
  }
  return out.sort();
};

test('start_design in a chat with a design: no decision, a bad one, or "change" of the same kind is refused and makes nothing', async () => {
  const { designIdsForThread } = await import('../src/core/design/chat-thread.mjs');
  const { asking, b, page } = await chatWithPage('Decide');
  try {
    const refused = [
      [{ brief: BRIEF, kind: 'web' }, 'BAD_INPUT', 'start_design: decision is required: {verdict: "new" or "change", reason}'],
      [{ brief: BRIEF, kind: 'web', decision: { verdict: 'new' } }, 'BAD_INPUT', 'start_design: decision.reason is required: say in a few words why this is a new design or a change'],
      [{ brief: BRIEF, kind: 'web', decision: CHANGE }, 'REFUSED', `start_design: decision.verdict is "change": call change_design to change the active design ${page}`],
    ];
    for (const [input, code, error] of refused) {
      const r = await tabs(b, 'startDesign', input);
      assert.deepEqual([r.status, r.body.code, r.body.error], [409, code, error]);
    }
    assert.deepEqual(designIdsForThread(asking), [page], 'nothing made');
  } finally { b.dispose(); }
});

test('the kind rule: a video with the verdict "change" in a chat with a web page is a new design, made active', async () => {
  const { getThread } = await import('../src/core/ask/store.mjs');
  const { designIdsForThread } = await import('../src/core/design/chat-thread.mjs');
  const { getDesign } = await import('../src/core/design/store.mjs');
  const { asking, b, page } = await chatWithPage('Kind rule');
  try {
    const r = await tabs(b, 'startDesign', { brief: 'A short film of the page', kind: 'video', decision: CHANGE });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const film = r.body.result.designId;
    assert.deepEqual(designIdsForThread(asking).sort(), [page, film].sort());
    assert.equal(getThread(asking).activeDesignId, film);
    assert.equal(getDesign(film).kind, 'video');
    await mod.designBuilds.settled();
  } finally { b.dispose(); }
});

test('fromDesignId: another chat\'s design or one with nothing built is refused and makes nothing; a blank one is none', async () => {
  const { designIdsForThread, attachDesignToThread } = await import('../src/core/design/chat-thread.mjs');
  const { createDesign } = await import('../src/core/design/store.mjs');
  const { designWorkDir } = await import('../src/core/design/paths.mjs');
  const { existsSync } = await import('node:fs');
  const { join } = await import('node:path');
  const elsewhere = await chatWithPage('Elsewhere');
  elsewhere.b.dispose();
  const { asking, b, page } = await chatWithPage('From');
  try {
    let r = await tabs(b, 'startDesign', { brief: BRIEF, kind: 'web', decision: NEW, fromDesignId: elsewhere.page });
    assert.deepEqual([r.status, r.body.code, r.body.error], [409, 'BAD_INPUT', 'start_design: fromDesignId must be a design of this chat']);
    const empty = createDesign({ kind: 'web', title: 'Nothing yet' }, { by: 'local' });
    attachDesignToThread(empty.id, asking);   // the active design now: nothing built
    r = await tabs(b, 'startDesign', { brief: BRIEF, kind: 'web', decision: NEW, fromDesignId: empty.id });
    assert.deepEqual([r.status, r.body.code, r.body.error], [409, 'BAD_INPUT', `start_design: fromDesignId ${empty.id} has nothing built yet: start without it`]);
    assert.deepEqual(designIdsForThread(asking).sort(), [page, empty.id].sort(), 'nothing made');
    r = await tabs(b, 'startDesign', { brief: BRIEF, kind: 'web', decision: NEW, fromDesignId: '' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(existsSync(join(designWorkDir(r.body.result.designId), '.from')), false, 'a blank fromDesignId is none');
    await mod.designBuilds.settled();
  } finally { b.dispose(); }
});

test('fromDesignId: the new design\'s work/.from/ holds the source\'s kept version, its first brief names it, and no link is stored', async () => {
  const { getDesign, latestBuild } = await import('../src/core/design/store.mjs');
  const { listVersions } = await import('../src/core/design/versions.mjs');
  const { designWorkDir, versionDir } = await import('../src/core/design/paths.mjs');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { b, page } = await chatWithPage('Made from');
  try {
    const n = listVersions(page).at(-1)?.n;
    assert.ok(n, 'the page keeps a version');
    const kept = await filesUnder(versionDir(page, n));
    assert.ok(kept.length > 0);
    const sourceBefore = getDesign(page);
    const plainB = (await tabs(b, 'startDesign', { brief: 'A plain second page', kind: 'web', decision: NEW })).body.result.designId;
    await mod.designBuilds.settled();
    const r = await tabs(b, 'startDesign', { brief: 'A second page in the same look', kind: 'web', decision: NEW, fromDesignId: page });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const made = r.body.result.designId;
    assert.deepEqual(r.body.result, { ok: true, designId: made, title: r.body.result.title, kind: 'web', started: true });
    const from = join(designWorkDir(made), '.from');
    assert.deepEqual(await filesUnder(from), kept, 'the whole kept version');
    for (const f of kept) assert.deepEqual(readFileSync(join(from, f)), readFileSync(join(versionDir(page, n), f)), f);
    assert.match(latestBuild(made).brief, /^A second page in the same look\n\nBuilt on the design "A monkey illustration" \(web\): its files are in \.from\/ in the source folder/);
    assert.deepEqual(Object.keys(getDesign(made)).sort(), Object.keys(getDesign(plainB)).sort(), 'no field for a link');
    assert.deepEqual(getDesign(page), sourceBefore, 'the source row is unchanged');
    await mod.designBuilds.settled();
  } finally { b.dispose(); }
});

test('designPromptBlock shows the latest round when it stopped unfinished, and never a finished one', async () => {
  const io = (b) => ({ designIdForThread: () => 'd_0123456789ab', designsForThread: () => [], getDesign: () => ({ id: 'd_0123456789ab', title: 'T', kind: 'web', status: 'done', version: 2 }),
    readPlan: () => null, latestBuild: () => b, picturesReady: () => true });
  const stalled = await designPromptBlock({ id: 't' }, io({ id: 'b_1', round: 2, status: 'error', reason: 'turn-limit' }));
  assert.match(stalled, /^build: none running$\n^unfinished build: b_1 error \(round 2\) · reason turn-limit/m);
  assert.doesNotMatch(await designPromptBlock({ id: 't' }, io({ id: 'b_1', round: 2, status: 'done', reason: null })), /unfinished/);
});

test('the tool description names the card the user can allow on, never the sidebar', () => {
  const def = make({ startDesign: async () => ({}) }).list().find((d) => d.name === 'start_design');
  assert.match(def.description, /worca then puts a card in this chat where they can allow it/);
  assert.doesNotMatch(def.description, /sidebar/i);
});

test('thread-cards.mjs words its refusal without the sidebar', async () => {
  const { readFileSync } = await import('node:fs');
  assert.doesNotMatch(readFileSync(new URL('../ui/routes/chat/thread-cards.mjs', import.meta.url), 'utf8'), /sidebar/i);
});
