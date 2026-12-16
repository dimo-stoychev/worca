// test/chat-moments.test.mjs — the chat's moments (ui/public/chat/moments.mjs): which rows make a moment and how its heading,
// description and status read, the track's geometry and keys, and the track's DOM (jsdom with stubbed layout).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { MOMENT_CARD_TYPES, NOT_MOMENT_CARD_TYPES, turnsOf, momentTitle, momentDescription, cardStatus, momentStatus, currentMoment, stackShift, trackRoom,
  momentKeyAction, stepTarget, mountMomentTrack } from '../ui/public/chat/moments.mjs';
import { cardTypeNames } from '../src/core/house-brief.mjs';
import { RUN_STATES } from '../src/shared/run-model.mjs';
import { INTENT_LEADS } from '../src/shared/intent-leads.mjs';

const page = new JSDOM('<!doctype html><html><body></body></html>').window.document;
const node = (html = '<div></div>') => { const t = page.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };
const runEl = (state, text) => node(`<div class="ask-card ask-rc"><div class="run-status" data-state="${state}" data-text="${text}"></div></div>`);

// ---- the card types ---------------------------------------------------------------------------------------------

/** Every card type the app declares: what the repo's own scanner finds, plus the type constants of a file that
 *  registers a chat card. The track's own file is left out: it must not vouch for itself. */
function declaredCardTypes() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const found = new Set();
  for (const dir of ['src', 'ui']) {
    for (const rel of readdirSync(`${root}${dir}`, { recursive: true })) {
      const path = `${dir}/${String(rel).replaceAll('\\', '/')}`;
      if (!/\.(mjs|js)$/.test(path) || /\/(node_modules|vendor)\//.test(path)) continue;
      if (path === 'ui/public/chat/moments.mjs' || path === 'src/core/house-brief.mjs') continue;
      const text = readFileSync(`${root}${path}`, 'utf8');
      for (const type of cardTypeNames(text)) found.add(type);
      if (text.includes('registerChatCard(')) for (const m of text.matchAll(/\b[A-Z_]+_TYPE = '([\w-]+)'/g)) found.add(m[1]);
    }
  }
  return [...found].sort();
}

test('every card type the app declares is marked a moment card or not, once', () => {
  assert.deepEqual([...MOMENT_CARD_TYPES].filter((type) => NOT_MOMENT_CARD_TYPES.has(type)), [], 'in both lists');
  assert.deepEqual([...MOMENT_CARD_TYPES, ...NOT_MOMENT_CARD_TYPES].sort(), declaredCardTypes(),
    'add a new card type to MOMENT_CARD_TYPES or NOT_MOMENT_CARD_TYPES in ui/public/chat/moments.mjs, and drop a removed one');
});

// ---- moments: the rules ------------------------------------------------------------------------------------------

const urow = (id, text, blocks = []) => ({ id, role: 'user', text, blocks, status: null, createdAt: 't' });
const arow = (id, text, over = {}) => ({ id, role: 'assistant', text, blocks: [], status: 'done', createdAt: 't', ...over });
const srow = (id, blocks = []) => ({ id, role: 'system', text: '', blocks, status: null, createdAt: 't' });
const eventRow = (id) => urow(id, '[worca event] proposal applied', [{ kind: 'notice', text: 'Applied', synthetic: true }]);
const turn = (rows, user = urow('u1', 'q')) => ({ key: `m:${user.id}`, user, rows });
const block = (id, type, state, over = {}) => ({ kind: 'card', id, state, card: { ...(type ? { type } : {}), ...over } });
const status = (b, el = node()) => cardStatus({ block: b, el });

test('turnsOf: one turn per message you sent', () => {
  const rows = [srow('s0'), urow('u1', 'one'), arow('a1', 'first'), eventRow('e1'), arow('a2', 'second'), srow('s1'), urow('u2', 'two'), arow('a3', 'third')];
  const turns = turnsOf(rows);
  assert.deepEqual(turns.map((t) => [t.key, t.user.id]), [['m:u1', 'u1'], ['m:u2', 'u2']]);
  assert.deepEqual(turns[0].rows.map((r) => r.id), ['a1', 'e1', 'a2', 's1'], 'the reply, the event turn, its reply and the card posted out of turn');
  assert.deepEqual(turns[1].rows.map((r) => r.id), ['a3']);
  assert.equal(turns.some((t) => t.rows.some((r) => r.id === 's0')), false, 'a row before your first message is in no moment');
  assert.deepEqual(turnsOf([]), []);
  assert.deepEqual(turnsOf([srow('s0'), arow('a1', 'hello')]), [], 'a chat with no message of yours has no moment');
});

test('momentTitle: your own words on one line', () => {
  assert.equal(momentTitle(urow('u', 'Fix it.\nNow')), 'Fix it.');
  assert.equal(momentTitle(urow('u', '\n\n  Fix   the \t login  \nplease')), 'Fix the login');
});

test('momentTitle: an intent lead and a leading quote are dropped', () => {
  assert.equal(momentTitle(urow('u', `${INTENT_LEADS.run}\n\nPaginate the search`)), 'Paginate the search');
  assert.equal(momentTitle(urow('u', '> From the plan:\n> use a cursor\n\nWhy a cursor?')), 'Why a cursor?');
  assert.equal(momentTitle(urow('u', `${INTENT_LEADS.run}\n\n> use a cursor\n\nWhy?`)), 'Why?');
});

test('momentTitle: with no words: the file\'s name, then the quote\'s first line, then "Message"', () => {
  const file = (name) => ({ kind: 'attachment', name });
  assert.equal(momentTitle(urow('u', '', [{ kind: 'where', label: 'Runs' }, file('spec.pdf'), file('b.png')])), 'spec.pdf');
  assert.equal(momentTitle(urow('u', '> use a cursor\n> and a limit', [file('spec.pdf')])), 'spec.pdf', 'a file comes before the quote');
  assert.equal(momentTitle(urow('u', '> use a cursor\n> and a limit')), 'use a cursor');
  assert.equal(momentTitle(urow('u', '> From the plan:\n> use a cursor')), 'use a cursor');
  assert.equal(momentTitle(urow('u', '')), 'Message');
  assert.equal(momentTitle(urow('u', INTENT_LEADS.metrics)), 'Message', 'a lead alone is no words of yours');
  assert.equal(momentTitle({ id: 'u', role: 'user' }), 'Message');
});

test('momentDescription: the reply\'s first words, as plain text on one line', () => {
  const t = turn([arow('a1', '`GET /contacts` filters **the whole** table.\n\nWant a run?')]);
  assert.equal(momentDescription(t), 'GET /contacts filters the whole table. Want a run?');
  assert.equal(momentDescription(turn([arow('a1', '```js\nconst a = 1;\n```\n\n- one\n- two')])), 'const a = 1; one two', 'a reply that is only code and a list');
});

test('momentDescription: a table, a task list and struck text read as plain words', () => {
  assert.equal(momentDescription(turn([arow('a1', '| Name | Status |\n|---|---|\n| api | ok |\n| web | down |')])), 'Name Status api ok web down');
  assert.equal(momentDescription(turn([arow('a1', 'Here is the comparison:\n\n| Option | Pros |\n|:---|---:|\n| A | fast |\n\nPick one.')])),
    'Here is the comparison: Option Pros A fast Pick one.');
  assert.equal(momentDescription(turn([arow('a1', 'Option | Pros\n--- | ---\nA | fast')])), 'Option Pros A fast', 'a table with no outer pipes');
  assert.equal(momentDescription(turn([arow('a1', 'Run `ls | wc -l` or a | b.\n\n```sh\ncat x | sort\n```')])), 'Run ls | wc -l or a | b. cat x | sort',
    'a pipe outside a table is what the line says');
  assert.equal(momentDescription(turn([arow('a1', '- [ ] one\n- [x] two\n* [X] three')])), 'one two three');
  assert.equal(momentDescription(turn([arow('a1', 'Use ~~the old~~ the new one.')])), 'Use the old the new one.');
});

test('momentDescription: cut at 320 characters', () => {
  assert.equal(momentDescription(turn([arow('a1', 'x'.repeat(400))])), 'x'.repeat(320));
});

test('momentDescription: the first reply that has text; the row being streamed reads the live text', () => {
  assert.equal(momentDescription(turn([arow('a1', ''), eventRow('e1'), arow('a2', 'second')])), 'second');
  assert.equal(momentDescription(turn([arow('a1', 'first'), eventRow('e1'), arow('a2', 'second')])), 'first', 'an event turn\'s reply never takes the first one\'s place');
  const streaming = turn([arow('a1', '', { status: 'streaming' })]);
  assert.equal(momentDescription(streaming, { live: { messageId: 'a1', text: 'so *far*' }, busy: true, last: true }), 'so far');
  assert.equal(momentDescription(turn([eventRow('e1')])), '', 'a row nobody typed is no reply');
});

test('momentDescription: with no reply text: Working…, the error words, Stopped., or nothing', () => {
  const streaming = turn([arow('a1', '', { status: 'streaming' })]);
  assert.equal(momentDescription(streaming, { live: { messageId: 'a1', text: '' }, busy: true, last: false }), 'Working…', 'the live row is one of its rows');
  assert.equal(momentDescription(turn([]), { live: null, busy: true, last: true }), 'Working…', 'the last turn of a busy chat');
  assert.equal(momentDescription(turn([]), { live: { messageId: 'zz', text: '' }, busy: true, last: false }), '', 'another turn is the busy one');
  const failed = (over) => turn([arow('a1', '', { status: 'error', ...over })]);
  assert.equal(momentDescription(failed({ blocks: [{ kind: 'notice', text: 'The endpoint was unreachable.\nTry again.', errorClass: 'network' }], errorMessage: 'ECONNREFUSED' })),
    'The endpoint was unreachable.');
  assert.equal(momentDescription(failed({ errorMessage: '\nboom  happened\nstack' })), 'boom happened');
  assert.equal(momentDescription(failed({})), 'This turn ended with an error.');
  assert.equal(momentDescription(turn([arow('a1', '', { status: 'stopped' })])), 'Stopped.');
  assert.equal(momentDescription(turn([arow('a1', '')])), '', 'a turn that was all cards');
  assert.equal(momentDescription(turn([])), '');
});

test('cardStatus: run: tone follows .run-status data-state, line is its data-text', () => {
  const tones = { 'needs-you': 'wait', failed: 'fail', ready: 'ok', 'in-review': 'ok', merged: 'ok', working: 'other', paused: 'other', stopped: 'other' };
  for (const [state, tone] of Object.entries(tones)) {
    const s = status(block('c1', 'progress', 'tracked', { title: 'Add search' }), runEl(state, `${state} line`));
    assert.deepEqual([s.tone, s.name, s.line], [tone, 'Add search', `${state} line`], state);
    assert.deepEqual(s.mark, { state, ...RUN_STATES[state] }, state);
  }
});

test('cardStatus: run: a finished run whose PR status is unknown is not marked as ready', () => {
  const el = node('<div class="ask-card ask-rc"><div class="run-status" data-state="ready" data-pr-unknown="true" data-text="Finished · PR status unknown"></div></div>');
  const s = status(block('b', 'progress', 'tracked', { title: 'Add search' }), el);
  assert.deepEqual([s.tone, s.line, s.mark.word, s.mark.dot, s.mark.icon], ['other', 'Finished · PR status unknown', 'Finished', 'grey', 'none']);
});

test('cardStatus: run: before the first paint the line is the kind word, tone other, no mark', () => {
  for (const el of [node(), null]) {
    const s = status(block('c1', 'progress', 'tracked', {}), el);
    assert.deepEqual([s.name, s.line, s.tone, s.mark], ['Run', 'Run', 'other', null]);
  }
  const f = status(block('c1', 'progress', 'tracked', { title: 'Run 1', feature: { title: 'Billing' } }));
  assert.deepEqual([f.name, f.line], ['Billing', 'Feature']);
});

test('cardStatus: run: a started or failed-with-runId run proposal (no card type) is the run card', () => {
  // Plan 05 (C10): the proposal's one line, `.rpc-line[data-line="started"]`, carries the run's state and words too.
  const lineEl = (state, text) => node(`<article class="rpc-card" data-state="started"><p class="rpc-line" data-line="started" data-state="${state}" data-text="${text}"></p></article>`);
  for (const el of [runEl('working', 'Working · Plan'), lineEl('working', 'Working · Plan')]) {
    for (const b of [block('c1', null, 'started', { title: 'Add search' }), { ...block('c1', null, 'failed', { title: 'Add search' }), runId: 'r1' }]) {
      const s = status(b, el);
      assert.deepEqual([s.name, s.line, s.tone], ['Add search', 'Working · Plan', 'other'], b.state);
    }
  }
  const failed = status(block('c1', null, 'started', { title: 'Add search' }), lineEl('failed', 'Failed'));
  assert.deepEqual([failed.tone, failed.line, failed.mark && failed.mark.state], ['fail', 'Failed', 'failed']);
  // A Declined line is no run line.
  const declined = node('<article class="rpc-card"><p class="rpc-line" data-line="dismissed" data-text="Declined"></p></article>');
  const p = status(block('c1', null, 'started', { title: 'Add search' }), declined);
  assert.deepEqual([p.line, p.tone], ['Run', 'other']);
});

test('cardStatus (05-5, C15): a started run-sequence card is its line: the sequence word, the title, its mark', () => {
  const line = (state, text) => node(`<article class="rpc-card rpc-seq" data-state="started"><p class="rpc-line" data-line="started" data-state="${state}" data-text="${text}"></p></article>`);
  const b = { ...block('s1', 'run-sequence', 'started', { title: 'Team invites and billing' }), sequenceId: 'seq_0123456789ab' };
  const rows = [['working', 'Working', 'other', 'working'], ['needs-you', 'Needs you', 'wait', 'needs-you'], ['stopped', 'Stopped', 'fail', 'failed'],
    ['done', '', 'ok', 'ready'], ['canceled', 'Canceled', 'other', 'stopped']];
  for (const [state, word, tone, mark] of rows) {
    const s = status(b, line(state, word));
    assert.deepEqual([s.name, s.line, s.tone, s.mark && s.mark.state], ['Team invites and billing', word || 'Runs', tone, mark], state);
  }
  const unread = status(b, node());
  assert.deepEqual([unread.line, unread.tone, unread.mark], ['Runs', 'other', null]);
  const proposed = status(block('s1', 'run-sequence', 'proposed', { title: 'Team invites and billing' }));
  assert.deepEqual([proposed.tone, proposed.line], ['wait', 'Waiting for you']);
  assert.equal(status(block('s1', 'run-sequence', 'dismissed', { title: 'x' })), null);
});

test('cardStatus: a waiting card always reads "Waiting for you" with the needs-you dot', () => {
  const types = [null, 'pull-request', 'run-stop', 'changes', 'metrics', 'policy', 'proxy', 'away', 'schedule', 'model',
    'web', 'clone', 'project', 'workspace', 'actions', 'mcp', 'workflow', 'agent-draft', 'script-draft', 'script-approval', 'scope-switch', 'environment',
    'workflow-build'];
  for (const type of types) {
    const s = status(block('c1', type, 'proposed', { summary: `About ${type}` }));
    assert.deepEqual([s && s.tone, s && s.line, s && s.mark && s.mark.state], ['wait', 'Waiting for you', 'needs-you'], String(type));
  }
  const q = status(block('c1', 'question', 'proposed', { question: 'Which database?' }));
  assert.deepEqual([q.tone, q.name, q.line, q.mark.state], ['wait', 'Which database?', 'Waiting for you', 'needs-you']);
});

test('cardStatus (chat flow C4): a starting card is not "Waiting for you": it reads as a started line does', () => {
  const lineEl = (seq) => node(`<article class="rpc-card${seq ? ' rpc-seq' : ''}" data-state="starting"><p class="rpc-line" data-line="started" data-state="starting" data-text="Starting"></p></article>`);
  const run = status({ ...block('c1', null, 'proposed', { title: 'Add search' }), starting: true }, lineEl(false));
  assert.deepEqual([run.tone, run.name, run.line, run.mark && run.mark.state], ['other', 'Add search', 'Starting', 'starting']);
  const bare = status({ ...block('c1', null, 'proposed', { title: 'Add search' }), starting: true }, node());
  assert.deepEqual([bare.tone, bare.line], ['other', 'Run'], 'before its line is drawn it still waits for nobody');
  const seq = status({ ...block('s1', 'run-sequence', 'proposed', { title: 'Team invites and billing' }), starting: true }, lineEl(true));
  assert.deepEqual([seq.tone, seq.name, seq.line], ['other', 'Team invites and billing', 'Starting']);
  // A typed card read with its block: starting never waits.
  const q = status({ ...block('c1', 'question', 'proposed', { question: 'Which database?' }), starting: true });
  assert.notEqual(q.tone, 'wait');
  // A cleared key is stored as null: the card waits again (held, or the setting is ask).
  for (const b of [{ ...block('c1', null, 'proposed', { title: 'x' }), starting: null, held: { code: 'refused', why: 'No' } },
    { ...block('s1', 'run-sequence', 'proposed', { title: 'x' }), starting: null }]) {
    assert.deepEqual([status(b).tone, status(b).line], ['wait', 'Waiting for you'], b.id);
  }
  // A turn whose only card Worca is starting has no waiting tick.
  const turn = { key: 'm:u1', user: { id: 'u1', role: 'user', text: 'x' }, rows: [{ id: 'a1', role: 'assistant', text: 'ok', blocks: [
    { ...block('c1', null, 'proposed', { title: 'Add search' }), starting: true }] }] };
  const s = momentStatus(turn, { cardEl: () => lineEl(false) });
  assert.deepEqual([s.tone, s.text], ['other', 'Add search · Starting']);
});

test('sequence-stop is a moment card type: it waits for you under its member\'s title, then says the answer', () => {
  assert.equal(MOMENT_CARD_TYPES.has('sequence-stop'), true);
  const card = { sequenceId: 'seq_0a1b2c3d', position: 2, title: 'Invites', reason: 'failed', waiting: 2, alsoSkips: [] };
  const open = status(block('c1', 'sequence-stop', 'proposed', card));
  assert.deepEqual([open.tone, open.name, open.line, open.mark.state], ['wait', 'Invites', 'Waiting for you', 'needs-you']);
  const skipped = status(block('c1', 'sequence-stop', 'applied', { ...card, result: { verb: 'skip', at: 't' } }));
  assert.deepEqual([skipped.tone, skipped.name, skipped.line, skipped.mark], ['ok', 'Invites', 'Skipped', null]);
  const retried = status(block('c1', 'sequence-stop', 'applied', { ...card, result: { verb: 'retry' } }));
  assert.deepEqual([retried.tone, retried.line], ['ok', 'Retried']);
  // Answered elsewhere: the sequence was no longer stopped when this card was pressed. Nothing was done here.
  const none = status(block('c1', 'sequence-stop', 'applied', { ...card, result: { verb: 'none' } }));
  assert.deepEqual([none.tone, none.line, none.mark], ['other', 'No longer stopped', null]);
  assert.equal(status(block('c1', 'sequence-stop', 'applied', { ...card, title: '' })).name, 'Run sequence');
  // Chat flow C15: a growth stop's Retry plans again; Build anyway builds the open plans.
  assert.equal(status(block('c1', 'sequence-stop', 'applied', { ...card, grow: true, result: { verb: 'retry' } })).line, 'Planning again');
  assert.equal(status(block('c1', 'sequence-stop', 'applied', { ...card, grow: true, result: { verb: 'build' } })).line, 'Building anyway');
});

test('cardStatus: names: the card\'s own title, else its kind word', () => {
  assert.equal(status(block('c1', null, 'proposed', { brief: 'Add search\nand more' })).name, 'Add search');
  assert.equal(status(block('c1', 'model', 'proposed', { summary: 'About model' })).name, 'About model');
  assert.equal(status(block('c1', 'model', 'applied', {})).name, 'Proposal');
  assert.equal(status(block('c1', 'workflow-build', 'proposed', { name: 'Review loop' })).name, 'Review loop');
  assert.equal(status(block('c1', 'workflow-build', 'saved', {})).name, 'Plan');
  assert.equal(status(block('c1', 'question', 'answered', {})).name, 'Question');
});

test('cardStatus: a card that is done keeps its kind word, with no time', () => {
  for (const state of ['applied', 'saved', 'started', 'scheduled', 'answered']) {
    const s = status(block('c1', 'model', state, {}));
    assert.deepEqual([s.tone, s.line, s.mark], ['ok', 'Proposal', null], state);
  }
  assert.deepEqual([status(block('c1', null, 'scheduled', { title: 'Nightly' })).tone, status(block('c1', null, 'scheduled', { title: 'Nightly' })).line], ['ok', 'Proposal']);
  assert.equal(status(block('c1', 'clone', 'cloning', {})).tone, 'other');
  const plan = status(block('c1', 'workflow-build', 'saved', {}));
  assert.deepEqual([plan.tone, plan.line, plan.mark], ['ok', 'Plan', null]);
});

test('cardStatus: question: Answered after, Not answered when closed', () => {
  const b = status(block('c1', 'question', 'answered', {}));
  assert.deepEqual([b.tone, b.line, b.mark.state], ['ok', 'Answered', 'ready']);
  const c = status(block('c1', 'question', 'closed', {}));
  assert.deepEqual([c.tone, c.line, c.mark], ['other', 'Not answered', null]);
});

test('cardStatus: a proposed run-question card waits: Waiting for you; answered reads Answered (plan 06)', () => {
  assert.equal(MOMENT_CARD_TYPES.has('run-question'), true);
  const w = status(block('c1', 'run-question', 'proposed', { summary: 'A question from Split' }));
  assert.deepEqual([w.tone, w.name, w.line, w.mark.state], ['wait', 'A question from Split', 'Waiting for you', 'needs-you']);
  for (const by of ['you', 'elsewhere']) {
    const b = status(block('c1', 'run-question', 'answered', { summary: 'A question from Split', by }));
    assert.deepEqual([b.tone, b.name, b.line, b.mark.state], ['ok', 'A question from Split', 'Answered', 'ready'], by);
  }
  const c = status(block('c1', 'run-question', 'closed', { summary: 'A question from Split', reason: 'paused' }));
  assert.deepEqual([c.tone, c.line, c.mark], ['other', 'Not answered', null]);
  assert.equal(status(block('c1', 'run-question', 'proposed', {})).name, 'Question');
});

test('cardStatus: a card in a failed state reads Failed', () => {
  const a = status(block('c1', 'clone', 'failed', { summary: 'Clone repo' }));
  assert.deepEqual([a.tone, a.name, a.line, a.mark.state], ['fail', 'Clone repo', 'Failed', 'failed']);
  assert.equal(status(block('c1', null, 'failed', { title: 'Nightly' })).tone, 'fail', 'a run proposal that failed with no run');
});

test('cardStatus: the result holds a tone, a name, the state words and a mark, nothing else', () => {
  assert.deepEqual(Object.keys(status(block('c1', 'model', 'proposed', { summary: 'x' }))).sort(), ['line', 'mark', 'name', 'tone']);
  assert.deepEqual(Object.keys(status(block('c1', 'progress', 'tracked', {}), runEl('ready', 'Ready'))).sort(), ['line', 'mark', 'name', 'tone']);
});

test('the old Shaper cards (ship, route, req-change) are closed lines, never moments; changes stays one (plan 08, 08-6)', () => {
  for (const type of ['ship', 'route', 'req-change']) {
    assert.equal(MOMENT_CARD_TYPES.has(type), false, type);
    assert.equal(NOT_MOMENT_CARD_TYPES.has(type), true, type);
  }
  assert.equal(MOMENT_CARD_TYPES.has('changes'), true);
});

test('cardStatus: an old Shaper card drawn as a closed line waits for nobody (plan 08, D14): no status, no needs-you tick', () => {
  for (const over of [{ shape: { perspectives: ['product'] } }, { nudge: { size: 'large' } }]) {
    for (const state of ['proposed', 'failed']) {
      assert.equal(status(block('c1', null, state, { title: 'Fix login', ...over })), null, `${Object.keys(over)[0]} ${state}`);
    }
  }
  for (const over of [{ featureId: 3 }, { landing: { kind: 'next-plan' } }, { landing: { kind: 'extra-run' } }]) {
    assert.equal(status(block('c1', 'changes', 'proposed', { title: 'Invites', ...over })), null, JSON.stringify(over));
  }
  // The live ones still wait: a plain proposal, and a Changes card of a plain run (a round or a follow-up).
  assert.equal(status(block('c1', null, 'proposed', { title: 'Fix login' })).line, 'Waiting for you');
  for (const kind of ['round', 'follow-up']) {
    assert.equal(status(block('c1', 'changes', 'proposed', { title: 'x', landing: { kind } })).tone, 'wait', kind);
  }
  // A nudge card scheduled before the upgrade is a plain pending run (review cycle 2, M1): a status like any scheduled card.
  assert.deepEqual(status(block('c1', null, 'scheduled', { title: 'Fix login', nudge: { size: 'large' } })),
    status(block('c1', null, 'scheduled', { title: 'Fix login' })));
  assert.notEqual(status(block('c1', null, 'scheduled', { title: 'Fix login' })), null);
  // A started old proposal is still its run: its run's status.
  assert.equal(status(block('c1', null, 'started', { title: 'Fix login', shape: {} }), runEl('ready', 'Ready')).line, 'Ready');
  // The turn's status skips it: a closed old card next to a done card reads the done card.
  const turn = { key: 'm:u1', user: { id: 'u1', role: 'user', text: 'x' }, rows: [{ id: 'a1', role: 'assistant', text: 'ok', blocks: [
    block('c1', null, 'proposed', { title: 'Old', shape: {} }), block('c2', 'model', 'applied', { summary: 'Model' })] }] };
  const s = momentStatus(turn, { cardEl: () => node() });
  assert.notEqual(s && s.tone, 'wait');
});

test('cardStatus: receipts, files, commands, design cards and an unknown type give null', () => {
  for (const type of [...NOT_MOMENT_CARD_TYPES, 'something-new']) {
    for (const state of ['proposed', 'failed']) assert.equal(status(block('c1', type, state, { title: 'x' })), null, `${type} ${state}`);
  }
});

test('cardStatus: declined, dismissed and superseded cards give null', () => {
  for (const type of [null, 'progress', 'question', 'model', 'workflow-build']) {
    for (const state of ['declined', 'dismissed', 'superseded']) assert.equal(status(block('c1', type, state, { title: 'x' })), null, `${type} ${state}`);
  }
});

const cardsTurn = (...blocks) => turn([arow('a1', 'ok', { blocks })]);
const everyEl = { cardEl: () => node() };
const APPLIED = block('c1', 'model', 'applied', { summary: 'Add a model' });
const QUESTION = block('c2', 'question', 'proposed', { question: 'Which database?' });
const FAILED = block('c3', 'clone', 'failed', { summary: 'Clone repo' });

test('momentStatus: a waiting card comes first, then a failed one, then the last card', () => {
  const w = momentStatus(cardsTurn(APPLIED, FAILED, QUESTION), everyEl);
  assert.deepEqual([w.tone, w.text, w.line, w.mark.state], ['wait', 'Which database? · Waiting for you', 'Waiting for you', 'needs-you']);
  const f = momentStatus(cardsTurn(FAILED, APPLIED), everyEl);
  assert.deepEqual([f.tone, f.text, f.line, f.mark.state], ['fail', 'Clone repo · Failed', 'Failed', 'failed']);
  const l = momentStatus(cardsTurn(APPLIED, block('c4', 'workflow-build', 'saved', { name: 'Review loop' })), everyEl);
  assert.deepEqual([l.tone, l.text, l.line, l.mark], ['ok', 'Review loop · Plan', 'Plan', null]);
  assert.deepEqual(Object.keys(w).sort(), ['line', 'mark', 'text', 'tone']);
});

test('momentStatus: a waiting card beats a failed reply; a failed reply alone reads Failed', () => {
  const both = momentStatus(turn([arow('a1', '', { status: 'error', blocks: [QUESTION] })]), everyEl);
  assert.deepEqual([both.tone, both.text], ['wait', 'Which database? · Waiting for you']);
  const only = momentStatus(turn([arow('a1', '', { status: 'error' })]), everyEl);
  assert.deepEqual([only.tone, only.text, only.line, only.mark.state], ['fail', 'Failed', 'Failed', 'failed']);
  const after = momentStatus(turn([arow('a1', 'ok', { blocks: [APPLIED] }), arow('a2', '', { status: 'error' })]), everyEl);
  assert.deepEqual([after.tone, after.text], ['fail', 'Failed'], 'a failure comes before a card that is done');
});

test('momentStatus: a run card reads its live state', () => {
  const run = block('r1', 'progress', 'tracked', { title: 'Paginate the search endpoint' });
  const s = momentStatus(cardsTurn(run), { cardEl: (id) => (id === 'r1' ? runEl('ready', 'Ready') : null) });
  assert.deepEqual([s.tone, s.text, s.mark.state], ['ok', 'Paginate the search endpoint · Ready', 'ready']);
});

test('momentStatus: cards are read in the order their row draws them, over every row of the turn', () => {
  const tail = block('c1', 'model', 'applied', { summary: 'tail' });
  const inline = { ...block('c2', 'model', 'applied', { summary: 'inline' }), textAt: 3 };
  assert.equal(momentStatus(turn([arow('a1', 'answer', { blocks: [tail, inline] })]), everyEl).text, 'tail · Proposal', 'the cards inside the answer come first');
  const posted = block('c5', 'model', 'applied', { summary: 'posted' });
  assert.equal(momentStatus(turn([arow('a1', 'answer', { blocks: [tail, inline] }), eventRow('e1'), srow('s1', [posted])]), everyEl).text, 'posted · Proposal');
});

test('momentStatus: a card with no element is absent; no card and no failure gives null', () => {
  assert.equal(momentStatus(cardsTurn(QUESTION), { cardEl: () => null }), null);
  assert.equal(momentStatus(cardsTurn(block('c1', 'model', 'declined', {}), block('c2', 'receipt', 'applied', {})), everyEl), null);
  assert.equal(momentStatus(turn([arow('a1', 'ok')]), everyEl), null);
  assert.equal(momentStatus(turn([]), everyEl), null);
});

// ---- geometry and keys -------------------------------------------------------------------------------------------

test('currentMoment: the last message at or above 80px under the top of the view', () => {
  const offsets = [0, 300, 600, 900];
  const at = (scrollTop, list = offsets) => currentMoment(list, { scrollTop, clientHeight: 200, scrollHeight: 1100 });
  assert.equal(at(0), 0);
  assert.equal(at(230), 1, '300 <= 230 + 80');
  assert.equal(at(219), 0, '300 > 219 + 80');
  assert.equal(at(600), 2);
  assert.equal(at(900), 3, 'the end of the chat: the last moment');
  assert.equal(at(0, [400, 700]), 0, 'none qualifies: the first');
  assert.equal(at(0, []), -1);
  assert.equal(currentMoment(offsets, { scrollTop: 100, clientHeight: 200, scrollHeight: 1100, lead: 200 }), 1, 'the line is a parameter');
});

test('stackShift: a short stack is centred; a long one keeps the current tick in the middle, its ends at the edges', () => {
  assert.deepEqual(stackShift({ count: 7, at: 5, height: 400 }), { y: 158, above: false, below: false });
  assert.deepEqual(stackShift({ count: 100, at: 50, height: 400 }), { y: -406, above: true, below: true });
  assert.deepEqual(stackShift({ count: 100, at: 0, height: 400 }), { y: 0, above: false, below: true });
  assert.deepEqual(stackShift({ count: 100, at: 99, height: 400 }), { y: -800, above: true, below: false });
  assert.deepEqual(stackShift({ count: 100, at: -1, height: 400 }), { y: 0, above: false, below: true }, 'no current tick: the start');
});


const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const room = (over = {}) => trackRoom({ winWidth: 1200, convoRect: rect(100, 50, 1000, 700), scrollerRect: rect(100, 102, 1000, 560),
  colRect: rect(220, 102, 760, 2000), dockTop: 662, ...over });

test('trackRoom: 10px from the conversation\'s left edge, from the transcript\'s top to the dock\'s top', () => {
  assert.deepEqual(room(), { show: true, left: 10, top: 52, height: 560 });
});

test('trackRoom hides at 760px, when the column leaves no room on its left, or the height is too small', () => {
  assert.deepEqual(room({ winWidth: 760 }), { show: false });
  assert.equal(room({ winWidth: 761 }).show, true);
  assert.deepEqual(room({ colRect: rect(151, 102, 760, 2000) }), { show: false }, '51px: no room for 10 + 30 + 12');
  assert.equal(room({ colRect: rect(152, 102, 760, 2000) }).show, true);
  assert.deepEqual(room({ dockTop: 102 + 47 }), { show: false });
  assert.equal(room({ dockTop: 102 + 48 }).height, 48);
});

test('momentKeyAction: [ and ] only, never in a field or with a modifier', () => {
  assert.equal(momentKeyAction({ key: '[' }), 'prev');
  assert.equal(momentKeyAction({ key: ']' }), 'next');
  assert.equal(momentKeyAction({ key: '[', inField: true }), null);
  for (const m of ['metaKey', 'ctrlKey', 'altKey']) assert.equal(momentKeyAction({ key: ']', [m]: true }), null, m);
  assert.equal(momentKeyAction({ key: 'a' }), null);
});

test('stepTarget: from the line it is given (mid), -1 past either end', () => {
  const offsets = [0, 300, 600, 900];
  const view = { mid: 400, top: 300, bottom: 500 };
  assert.equal(stepTarget(offsets, { ...view, dir: 1, last: null }), 2);
  assert.equal(stepTarget(offsets, { ...view, dir: -1, last: null }), 1);
  assert.equal(stepTarget(offsets, { mid: 950, top: 850, bottom: 1050, dir: 1, last: null }), -1);
  assert.equal(stepTarget(offsets, { mid: 0, top: 0, bottom: 100, dir: -1, last: null }), -1);
});

test('stepTarget: the last jump leads while it is on screen, and the line rules once it is not', () => {
  const offsets = [0, 40, 600, 900];
  assert.equal(stepTarget(offsets, { mid: 100, top: 0, bottom: 200, dir: 1, last: 0 }), 1);
  assert.equal(stepTarget(offsets, { mid: 100, top: 0, bottom: 200, dir: -1, last: 1 }), 0);
  assert.equal(stepTarget(offsets, { mid: 100, top: 0, bottom: 200, dir: -1, last: 0 }), -1);
  assert.equal(stepTarget(offsets, { mid: 700, top: 600, bottom: 800, dir: 1, last: 0 }), 3);
});

// ---- the track's DOM ---------------------------------------------------------------------------------------------

const opened = [];
afterEach(() => { for (const t of opened.splice(0)) { t.track.destroy(); t.window.close(); } });

/** A chat in a 200px scrollport: one sent message at each of `offsets` (content px), each with a reply. The track is
 *  560px tall (the transcript's top at 102 to the dock's top at 662), 110px from the window's left edge. */
function rig(offsets = [0, 300, 900], { winWidth = 1200, scrollHeight = 1000 } = {}) {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>');
  const doc = window.document;
  Object.defineProperty(window, 'innerWidth', { value: winWidth, writable: true, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, writable: true, configurable: true });
  const observers = [];
  window.ResizeObserver = class { constructor(cb) { this.cb = cb; this.targets = []; this.disconnected = false; observers.push(this); }
    observe(t) { this.targets.push(t); } disconnect() { this.disconnected = true; this.targets = []; } };
  const host = doc.body.appendChild(doc.createElement('div'));
  const scroller = host.appendChild(doc.createElement('div'));
  const column = scroller.appendChild(doc.createElement('div'));
  const dock = host.appendChild(doc.createElement('div'));
  const layout = { dockTop: 662, scrollHeight, colLeft: 220, measured: 0 };
  host.getBoundingClientRect = () => rect(100, 50, 1000, 700);
  scroller.getBoundingClientRect = () => rect(100, 102, 1000, 560);
  column.getBoundingClientRect = () => rect(layout.colLeft, 102, 760, 1000);
  dock.getBoundingClientRect = () => rect(100, layout.dockTop, 1000, 88);
  Object.defineProperty(scroller, 'scrollHeight', { get: () => layout.scrollHeight, configurable: true });
  Object.defineProperty(scroller, 'clientHeight', { value: 200, configurable: true });
  const writes = [];
  let top = 0;
  Object.defineProperty(scroller, 'scrollTop', { get: () => top, set: (v) => { writes.push(v); top = v; }, configurable: true });
  const rows = [];
  const rowEls = new Map();
  const cardEls = new Map();
  const chat = { live: null, busy: false, clock: 0 };
  /** One more sent message at `offset`, with its reply (`reply: null` for none; `over` goes on the reply row). */
  const say = (offset, { text = null, reply = undefined, over = {} } = {}) => {
    const n = rows.filter((r) => r.role === 'user').length;
    const user = { id: `u${n}`, role: 'user', text: text === null ? `message ${n}` : text, blocks: [], status: null, createdAt: 't' };
    const el = column.appendChild(doc.createElement('div'));
    const at = { offset };
    el.getBoundingClientRect = () => { layout.measured += 1; return rect(220, 102 + at.offset - top, 760, 20); };
    rowEls.set(user.id, el);
    rows.push(user);
    const answer = reply === null ? null : { id: `a${n}`, role: 'assistant', text: reply === undefined ? `reply ${n}` : reply, blocks: [], status: 'done', createdAt: 't', ...over };
    if (answer) rows.push(answer);
    return { user, answer, el, at };
  };
  /** A card block on `row`, with an element the panel would show it in. */
  const addCard = (row, b, el = doc.createElement('div')) => { row.blocks.push(b); cardEls.set(b.id, column.appendChild(el)); return el; };
  const said = offsets.map((o) => say(o));
  const rafQueue = [];
  const revealed = [];
  const track = mountMomentTrack({ doc, win: window, host, scroller, column, dock, rows: () => rows, rowEl: (id) => rowEls.get(id) || null,
    cardEl: (id) => cardEls.get(id) || null, live: () => chat.live, busy: () => chat.busy, reveal: (el) => revealed.push(el),
    now: () => chat.clock, raf: (fn) => rafQueue.push(fn) });
  track.el.getBoundingClientRect = () => rect(110, 102, 40, 560);
  const flush = () => { while (rafQueue.length) rafQueue.shift()(); };
  const t = { window, doc, host, scroller, column, track, rows, rowEls, cardEls, chat, said, layout, observers, rafQueue, revealed, writes, flush, say, addCard,
    repaint: () => { track.refresh(); flush(); },
    scrollTo: (v) => { top = v; track.paintCurrent(); },
    ticks: () => [...track.el.querySelectorAll('button.chat-moment')],
    names: () => [...track.el.querySelectorAll('button.chat-moment')].map((b) => b.getAttribute('aria-label')),
    current: () => [...track.el.querySelectorAll('button.chat-moment')].findIndex((b) => b.getAttribute('aria-current') === 'true'),
    stops: () => [...track.el.querySelectorAll('button.chat-moment')].map((b) => b.tabIndex),
    near: () => [...track.el.querySelectorAll('button.chat-moment')].map((b) => b.dataset.near ?? null),
    view: () => track.el.querySelector('.chat-moments-view'),
    stack: () => track.el.querySelector('.chat-moments-stack'),
    card: () => track.el.querySelector('.chat-moment-card'),
    part: (name) => track.el.querySelector(`.chat-moment-${name}`),
    over: (n) => n.dispatchEvent(new window.Event('pointerover', { bubbles: true })),
    leave: () => track.el.dispatchEvent(new window.Event('pointerleave')),
    arrow: (k) => { const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); doc.activeElement.dispatchEvent(e); return e; } };
  opened.push(t);
  t.repaint();
  return t;
}
const steps = (n, by = 100) => Array.from({ length: n }, (_, i) => i * by);
const QUESTION_CARD = { kind: 'card', id: 'c1', state: 'proposed', card: { type: 'question', question: 'Which database?' } };

test('the track: a group named "Chat moments" at the left edge, one named tick per sent message, one card', () => {
  const t = rig();
  const el = t.track.el;
  assert.equal(el.parentNode, t.host);
  assert.deepEqual([el.className, el.getAttribute('role'), el.getAttribute('aria-label'), el.hidden], ['chat-moments', 'group', 'Chat moments', false]);
  assert.deepEqual([el.style.left, el.style.top, el.style.height], ['10px', '52px', '560px']);
  assert.equal(t.view().parentNode, el);
  assert.equal(t.stack().parentNode, t.view());
  const ticks = t.ticks();
  assert.ok(ticks.every((b) => b.parentNode === t.stack()));
  assert.deepEqual(t.names(), ['message 0', 'message 1', 'message 2'], 'a tick is named by its heading');
  assert.deepEqual(ticks.map((b) => [b.type, b.dataset.key, b.dataset.tone ?? null]), [['button', 'm:u0', null], ['button', 'm:u1', null], ['button', 'm:u2', null]]);
  assert.equal(t.stack().style.transform, 'translateY(262px)', 'three ticks, 12px apart, centred in 560px');
  assert.ok(ticks.every((b) => !b.style.top), 'the stack is even: no tick is placed by its offset');
  assert.equal(el.querySelector('.chat-moments-line, .chat-moments-band'), null, 'no hairline and no band');
  const cards = el.querySelectorAll('.pp-pop.chat-moment-card');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].parentNode, el, 'a fixed box: never inside the clipped view or the shifted stack');
  assert.equal(cards[0].getAttribute('role'), 'tooltip');
  assert.equal(t.track.cardOpen(), false);
});

test('fewer than 2 moments hides the track, and so does a narrow window or a column with no room on its left', () => {
  assert.equal(rig([0]).track.el.hidden, true);
  assert.equal(rig([]).track.el.hidden, true);
  const t = rig([0, 300], { winWidth: 760 });
  assert.equal(t.track.el.hidden, true);
  assert.equal(t.track.step(1), false, 'a hidden track does not step');
  t.window.innerWidth = 1200;
  t.repaint();
  assert.equal(t.track.el.hidden, false);
  t.layout.colLeft = 151;
  t.repaint();
  assert.equal(t.track.el.hidden, true, '51px left of the column');
  t.layout.colLeft = 152;
  t.repaint();
  assert.equal(t.track.el.hidden, false);
});

test('a message whose row is not on the page has no tick', () => {
  const t = rig([0, 300, 900]);
  t.rowEls.delete('u1');
  t.repaint();
  assert.deepEqual(t.names(), ['message 0', 'message 2']);
});

test('a row nobody typed and a card posted out of turn add no tick', () => {
  const t = rig([0, 300]);
  t.rows.push({ id: 'e1', role: 'user', text: '[worca event] applied', blocks: [{ kind: 'notice', text: 'Applied', synthetic: true }], status: null },
    { id: 'a9', role: 'assistant', text: 'Applied it.', blocks: [], status: 'done' }, { id: 's1', role: 'system', text: '', blocks: [], status: null });
  t.repaint();
  assert.deepEqual(t.names(), ['message 0', 'message 1']);
});

test('refresh coalesces to one frame', () => {
  const t = rig();
  t.track.refresh(); t.track.refresh(); t.track.refresh();
  assert.equal(t.rafQueue.length, 1);
});

test('the current tick follows the scroll and is the tab stop', () => {
  const t = rig([0, 300, 600, 900], { scrollHeight: 1100 });
  assert.deepEqual([t.current(), t.stops()], [0, [0, -1, -1, -1]]);
  t.scrollTo(230);
  assert.deepEqual([t.current(), t.stops()], [1, [-1, 0, -1, -1]], 'the second message is 70px under the top of the view');
  assert.equal(t.track.el.querySelectorAll('[aria-current]').length, 1);
  t.scrollTo(219);
  assert.equal(t.current(), 0);
  t.scrollTo(900);
  assert.deepEqual([t.current(), t.stops()], [3, [-1, -1, -1, 0]], 'the end of the chat: the last moment');
  assert.deepEqual(t.writes, [], 'the track never writes scrollTop');
});

test('a scroll measures nothing: it uses the offsets the last repaint kept', () => {
  const t = rig([0, 300, 600, 900], { scrollHeight: 1100 });
  const before = t.layout.measured;
  t.scrollTo(230); t.scrollTo(600); t.scrollTo(0);
  assert.equal(t.layout.measured, before);
  t.said[1].at.offset = 200;                                       // the transcript changed above it
  t.scrollTo(130);
  assert.equal(t.current(), 0, 'not seen until a repaint');
  t.repaint();
  assert.equal(t.current(), 1);
});

test('a tick click reveals its message row', () => {
  const t = rig();
  t.ticks()[2].click();
  assert.deepEqual(t.revealed, [t.said[2].el]);
  assert.deepEqual(t.writes, [], 'the panel does the scroll');
});

test('a jump holds its moment current for 900ms', () => {
  const t = rig([0, 300, 600, 900], { scrollHeight: 1100 });
  t.scrollTo(900);
  assert.equal(t.current(), 3);
  t.ticks()[1].click();
  assert.equal(t.current(), 1, 'at once');
  t.chat.clock = 100;
  t.scrollTo(850);                                                  // the smooth scroll, on its way up
  assert.equal(t.current(), 1);
  t.chat.clock = 899;
  t.scrollTo(900);
  assert.equal(t.current(), 1);
  t.chat.clock = 900;
  t.scrollTo(900);
  assert.equal(t.current(), 3, 'the scroll rules again');
});

test('a long jump holds its moment past 900ms while the view still closes in on it', () => {
  const t = rig(steps(40), { scrollHeight: 4200 });
  t.scrollTo(4000);
  assert.equal(t.current(), 39);
  t.ticks()[2].click();                                             // the message at 200: 3800px up
  for (const [clock, top] of [[400, 3200], [899, 2400], [900, 2300], [1200, 900], [1450, 260]]) {
    t.chat.clock = clock;
    t.scrollTo(top);
    assert.equal(t.current(), 2, `at ${clock}ms the smooth scroll is still on its way`);
  }
  t.chat.clock = 1500;
  t.scrollTo(176);                                                  // arrived: 24px under the top
  assert.equal(t.current(), 2);
  t.chat.clock = 1600;
  t.scrollTo(1000);                                                 // the reader scrolls on
  assert.equal(t.current(), 10, 'the scroll rules again');
});

test('a hold past 900ms ends when the reader turns away, and never lasts past 3s', () => {
  const t = rig(steps(40), { scrollHeight: 4200 });
  t.scrollTo(4000);
  t.ticks()[2].click();
  t.chat.clock = 950;
  t.scrollTo(2000);
  assert.equal(t.current(), 2);
  t.chat.clock = 1000;
  t.scrollTo(2600);                                                 // away from the message
  assert.equal(t.current(), 26, 'released at once');
  t.ticks()[2].click();
  t.chat.clock = 1000 + 2999;
  t.scrollTo(2000);
  assert.equal(t.current(), 2);
  t.chat.clock = 1000 + 3000;
  t.scrollTo(1900);                                                 // still closing in, but the cap is the cap
  assert.equal(t.current(), 19);
});

test('a focused tick removed mid-repaint throws nothing (Chrome fires focusout as it removes it)', () => {
  const t = rig();
  const errors = [];
  t.window.addEventListener('error', (e) => { errors.push(String(e.error || e.message)); e.preventDefault(); });
  const tick = t.ticks()[1];
  tick.focus();
  const remove = tick.remove.bind(tick);
  tick.remove = () => { tick.dispatchEvent(new t.window.FocusEvent('focusout', { bubbles: true })); remove(); };
  const other = (i) => {                                            // another chat: every row is new
    const el = t.column.appendChild(t.doc.createElement('div'));
    el.getBoundingClientRect = () => rect(220, 102 + i * 300, 760, 20);
    t.rowEls.set(`n${i}`, el);
    return { id: `n${i}`, role: 'user', text: `other ${i}`, blocks: [], status: null };
  };
  t.rows.splice(0, t.rows.length, other(0), other(1), other(2));
  t.repaint();
  assert.deepEqual(errors, []);
  assert.deepEqual(t.names(), ['other 0', 'other 1', 'other 2']);
  assert.equal(t.track.cardOpen(), false);
});

test('pointing at a tick grows its neighbours and opens the card', () => {
  const t = rig(steps(7), { scrollHeight: 1100 });
  const ticks = t.ticks();
  ticks[2].getBoundingClientRect = () => rect(110, 300, 40, 12);
  t.over(ticks[2]);
  assert.deepEqual(t.near(), ['2', '1', '0', '1', '2', null, null]);
  assert.equal(t.track.cardOpen(), true);
  assert.ok(t.card().classList.contains('is-open'));
  assert.equal(t.part('title').textContent, 'message 2');
  assert.equal(t.part('desc').textContent, 'reply 2');
  assert.deepEqual([t.part('desc').hidden, t.part('status').hidden], [false, true], 'no card in the turn: no status line');
  assert.deepEqual([t.card().style.left, t.card().style.top], ['156px', '306px'], '46px right of the track\'s left edge, centred on the tick (jsdom gives the card no height)');
  t.over(ticks[5]);
  assert.deepEqual(t.near(), [null, null, null, '2', '1', '0', '1']);
  assert.equal(t.part('title').textContent, 'message 5');
  assert.ok(t.ticks().every((n, i) => n === ticks[i]), 'the same buttons');
  t.leave();
  assert.equal(t.track.cardOpen(), false);
  assert.equal(t.card().classList.contains('is-open'), false);
  assert.deepEqual(t.near(), [null, null, null, null, null, null, null]);
});

test('the card stays 8px inside the window', () => {
  const t = rig();
  const tick = t.ticks()[0];
  Object.defineProperty(t.card(), 'offsetHeight', { value: 100, configurable: true });
  tick.getBoundingClientRect = () => rect(110, 20, 40, 12);
  t.over(tick);
  assert.equal(t.card().style.top, '8px');
  t.leave();
  tick.getBoundingClientRect = () => rect(110, 780, 40, 12);
  t.over(tick);
  assert.equal(t.card().style.top, '692px', '800 - 100 - 8');
});

test('focus shows the card, focusout hides it; Esc dismisses the card once', () => {
  const t = rig();
  t.ticks()[0].focus();
  assert.equal(t.track.cardOpen(), true);
  assert.deepEqual(t.near(), ['0', '1', '2']);
  t.ticks()[0].blur();
  assert.equal(t.track.cardOpen(), false);
  t.over(t.ticks()[0]);
  assert.equal(t.track.dismiss(), true);
  assert.equal(t.track.cardOpen(), false);
  assert.equal(t.track.dismiss(), false);
});

test('the card\'s status line names the waiting card and the tick is amber', () => {
  const t = rig();
  t.addCard(t.said[1].answer, QUESTION_CARD);
  t.repaint();
  assert.deepEqual(t.ticks().map((b) => b.dataset.tone ?? null), [null, 'wait', null]);
  assert.deepEqual(t.names(), ['message 0', 'message 1, Waiting for you', 'message 2'], 'colour is never the only signal');
  t.over(t.ticks()[1]);
  assert.equal(t.part('status').hidden, false);
  assert.equal(t.part('status').textContent, 'Which database? · Waiting for you');
  assert.equal(t.part('status').querySelector('.status-dot').dataset.state, 'needs-you');
  t.over(t.ticks()[0]);
  assert.equal(t.part('status').hidden, true);
  assert.equal(t.part('status').textContent, '');
});

test('a card that is done adds its line and leaves the tick its colour; a run card reads its live state', () => {
  const t = rig();
  const el = t.addCard(t.said[0].answer, { kind: 'card', id: 'r1', state: 'tracked', card: { type: 'progress', title: 'Paginate the search endpoint' } });
  el.innerHTML = '<div class="run-status" data-state="working" data-text="Working · Plan"></div>';
  t.repaint();
  assert.deepEqual([t.ticks()[0].dataset.tone ?? null, t.names()[0]], [null, 'message 0']);
  el.firstChild.dataset.state = 'ready';
  el.firstChild.dataset.text = 'Ready';
  t.over(t.ticks()[0]);
  assert.equal(t.part('status').textContent, 'Paginate the search endpoint · Ready');
  assert.equal(t.part('status').querySelector('.status-dot').dataset.state, 'ready');
});

test('a failed reply: a red tick named Failed, the error words as the description', () => {
  const t = rig([0, 300]);
  Object.assign(t.said[1].answer, { text: '', status: 'error', blocks: [{ kind: 'notice', text: 'The endpoint was unreachable.', errorClass: 'network' }] });
  t.repaint();
  assert.equal(t.ticks()[1].dataset.tone, 'fail');
  assert.equal(t.names()[1], 'message 1, Failed');
  t.over(t.ticks()[1]);
  assert.equal(t.part('desc').textContent, 'The endpoint was unreachable.');
  assert.equal(t.part('status').textContent, 'Failed');
  assert.equal(t.part('status').querySelector('.status-dot').dataset.state, 'failed');
});

test('a turn with no reply text shows no description line', () => {
  const t = rig([0, 300]);
  t.said[0].answer.text = '';
  t.repaint();
  t.over(t.ticks()[0]);
  assert.deepEqual([t.part('desc').hidden, t.part('desc').textContent], [true, '']);
});

/** The reply of message `i` counts every read of its text. */
function countReads(t, i) {
  const count = { n: 0 };
  const row = { ...t.said[i].answer };
  Object.defineProperty(row, 'text', { get() { count.n += 1; return 'counted reply'; }, enumerable: true, configurable: true });
  t.rows[t.rows.indexOf(t.said[i].answer)] = row;
  t.said[i].answer = row;
  return count;
}

test('a repaint reads no reply text', () => {
  const t = rig();
  const reads = countReads(t, 1);
  for (let i = 0; i < 10; i += 1) t.repaint();
  t.scrollTo(100);
  assert.equal(reads.n, 0);
  t.over(t.ticks()[1]);
  assert.ok(reads.n >= 1, 'the card reads it when it opens');
  assert.equal(t.part('desc').textContent, 'counted reply');
});

test('an open card reads its reply again only when its turn changed', () => {
  const t = rig();
  const reads = countReads(t, 1);
  t.repaint();
  t.over(t.ticks()[1]);
  const opened1 = reads.n;
  assert.ok(opened1 >= 1);
  for (let i = 0; i < 5; i += 1) t.repaint();
  assert.equal(reads.n, opened1, 'nothing changed: nothing read');
  const at = t.rows.indexOf(t.said[1].answer);
  t.rows[at] = { ...t.said[1].answer, text: 'a new reply' };          // the model replaces a row it updates
  t.repaint();
  assert.equal(t.part('desc').textContent, 'a new reply');
});

test('a streamed reply fills the open card', () => {
  const t = rig([0, 300]);
  const last = t.say(600, { reply: '', over: { status: 'streaming' } });
  t.chat.live = { messageId: last.answer.id, text: '' };
  t.chat.busy = true;
  t.repaint();
  assert.equal(t.ticks().length, 3, 'the tick is there when the message is');
  t.over(t.ticks()[2]);
  assert.equal(t.part('desc').textContent, 'Working…');
  t.chat.live.text = 'Here it **comes**';
  t.repaint();
  assert.equal(t.part('desc').textContent, 'Here it comes');
  t.chat.live.text += ', more of it';
  t.repaint();
  assert.equal(t.part('desc').textContent, 'Here it comes, more of it');
});

test('a long chat shifts the stack around the current tick and fades the far ends', () => {
  const t = rig(steps(100), { scrollHeight: 10100 });
  const y = () => t.stack().style.transform;
  assert.deepEqual([t.current(), y(), t.view().dataset.more], [0, 'translateY(0px)', 'below']);
  t.scrollTo(5000);
  assert.deepEqual([t.current(), y(), t.view().dataset.more], [50, 'translateY(-326px)', 'above below'], '280 - (50 × 12 + 6)');
  t.scrollTo(9900);
  assert.deepEqual([t.current(), y(), t.view().dataset.more], [99, 'translateY(-640px)', 'above'], 'the last tick at the bottom edge');
  const short = rig();
  assert.equal(short.view().hasAttribute('data-more'), false, 'a stack that fits fades nowhere');
});

test('the shift holds still under the pointer', () => {
  const t = rig(steps(100), { scrollHeight: 10100 });
  t.scrollTo(5000);
  t.over(t.ticks()[48]);
  t.scrollTo(8000);
  assert.equal(t.current(), 80, 'the dark tick still follows the scroll');
  assert.equal(t.stack().style.transform, 'translateY(-326px)', 'the ticks stay under the pointer');
  t.repaint();
  assert.equal(t.stack().style.transform, 'translateY(-326px)');
  t.leave();
  assert.equal(t.stack().style.transform, 'translateY(-640px)', '280 - (80 × 12 + 6) is past the end: the last tick at the bottom edge');
});

test('an arrow key moves focus, the card and the shift', () => {
  const t = rig(steps(100), { scrollHeight: 10100 });
  t.ticks()[0].focus();
  assert.equal(t.part('title').textContent, 'message 0');
  assert.equal(t.arrow('ArrowDown').defaultPrevented, true);
  assert.equal(t.doc.activeElement, t.ticks()[1]);
  assert.equal(t.part('title').textContent, 'message 1');
  assert.deepEqual(t.stops().slice(0, 3), [-1, 0, -1], 'the focused tick is the tab stop');
  for (let i = 0; i < 39; i += 1) t.arrow('ArrowDown');
  assert.equal(t.doc.activeElement, t.ticks()[40]);
  assert.equal(t.stack().style.transform, 'translateY(-206px)', '280 - (40 × 12 + 6): the focused tick in the middle');
  assert.equal(t.current(), 0, 'the view did not move');
  t.arrow('ArrowUp');
  assert.equal(t.doc.activeElement, t.ticks()[39]);
  t.ticks()[0].focus();
  t.arrow('ArrowUp');
  assert.equal(t.doc.activeElement, t.ticks()[0], 'stops at the first');
  t.ticks()[99].focus();
  t.arrow('ArrowDown');
  assert.equal(t.doc.activeElement, t.ticks()[99], 'stops at the last');
  assert.deepEqual(t.writes, []);
});

test('ticks are keyed: a kept moment keeps its button, its focus and its card', () => {
  const t = rig();
  const before = t.ticks();
  t.repaint();
  assert.ok(t.ticks().every((n, i) => n === before[i]), 'nothing changed: the same buttons');
  before[1].focus();
  t.say(950);
  t.layout.scrollHeight = 2000;
  t.repaint();
  const after = t.ticks();
  assert.equal(after.length, 4);
  assert.ok(before.every((n, i) => after[i] === n));
  assert.equal(t.doc.activeElement, after[1]);
  assert.equal(t.track.cardOpen(), true);
  assert.equal(t.part('title').textContent, 'message 1');
  t.rows.splice(t.rows.indexOf(t.said[1].user), 2);                 // the message and its reply are gone
  t.repaint();
  assert.deepEqual(t.ticks(), [after[0], after[2], after[3]]);
  assert.equal(t.track.cardOpen(), false, 'the card goes with its moment');
});

test('step goes to the next and previous moment from the 80px line, and from the last jump', () => {
  const t = rig([0, 40, 600, 900]);
  assert.equal(t.track.step(1), true);
  assert.equal(t.revealed.at(-1), t.said[2].el, 'the first message under the line (80)');
  assert.equal(t.track.step(-1), true);
  assert.equal(t.revealed.at(-1), t.said[1].el, 'the view did not move: the last one above the line');
  assert.equal(t.track.step(-1), true);
  assert.equal(t.revealed.at(-1), t.said[0].el, 'from the last jump, still on screen');
  assert.equal(t.track.step(-1), false, 'nothing before the first');
  assert.equal(t.track.step(1), true);
  assert.equal(t.revealed.at(-1), t.said[1].el);
  assert.deepEqual(t.writes, []);
});

test('a data-state change or a host resize refreshes', async () => {
  const t = rig();
  const ro = t.observers[0];
  assert.deepEqual(ro.targets, [t.host, t.scroller, t.column]);
  const el = t.addCard(t.said[0].answer, QUESTION_CARD);
  await new Promise((r) => setTimeout(r, 0));
  t.flush();
  assert.equal(t.ticks()[0].dataset.tone, 'wait', 'a new card: the MutationObserver asked for a refresh');
  t.said[0].answer.blocks[0] = { ...QUESTION_CARD, state: 'answered' };
  el.setAttribute('data-state', 'answered');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.rafQueue.length, 1, 'a data-state change asks for one too');
  t.flush();
  assert.equal(t.ticks()[0].dataset.tone ?? null, null);
  t.layout.dockTop = 462;
  ro.cb([]);
  t.flush();
  assert.equal(t.track.el.style.height, '360px', 'the ResizeObserver asked for a refresh');
});

test('destroy removes the track and disconnects both observers', async () => {
  const t = rig();
  t.track.destroy();
  assert.equal(t.track.el.isConnected, false);
  assert.equal(t.observers[0].disconnected, true);
  t.column.appendChild(t.doc.createElement('span')).setAttribute('data-state', 'x');
  await new Promise((r) => setTimeout(r, 0));
  t.track.refresh();
  assert.equal(t.rafQueue.length, 0);
});

test('mounts without ResizeObserver or MutationObserver', () => {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>');
  const doc = window.document;
  const div = () => doc.body.appendChild(doc.createElement('div'));
  const track = mountMomentTrack({ doc, win: { innerWidth: 1200 }, host: div(), scroller: div(), column: div(), dock: div(),
    rows: () => [], rowEl: () => null, cardEl: () => null, live: () => null, busy: () => false, reveal() {}, now: () => 0, raf: (fn) => fn() });
  track.refresh();
  assert.equal(track.el.hidden, true);
  track.destroy();
  window.close();
});

test('message text is never markup', () => {
  const t = rig([0, 300]);
  t.said[0].user.text = '<img src=x onerror=alert(1)>';
  t.said[0].answer.text = '<b>bold</b> <script>alert(2)</script>';
  t.addCard(t.said[0].answer, { kind: 'card', id: 'c9', state: 'proposed', card: { type: 'model', summary: '<i>sneaky</i>' } });
  t.rows[0] = { ...t.said[0].user };                                 // a new row object, as the model makes one
  t.repaint();
  t.over(t.ticks()[0]);
  assert.equal(t.card().querySelector('img, b, i, script'), null);
  assert.equal(t.part('title').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(t.part('desc').textContent, '<b>bold</b> <script>alert(2)</script>');
  assert.equal(t.part('status').textContent, '<i>sneaky</i> · Waiting for you');
  assert.equal(t.names()[0], '<img src=x onerror=alert(1)>, Waiting for you');
});
