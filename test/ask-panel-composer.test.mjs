// test/ask-panel-composer.test.mjs — composer, attachments, send/stop
// (spec §10.6, §7.3 client mirror). jsdom has no DataTransfer — files are
// injected with defineProperty(input,'files') (probed working under jsdom 29).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { makePanel, key } from './helpers/ask-panel-harness.mjs';
import { stampFrames } from './helpers/ask-frames.mjs';
import { checkRows } from './helpers/rows.mjs';
import { registerComposerAddon, _resetChatExtensions } from '../ui/public/chat/extensions.mjs';

const TID = 'ask_00000001';
const MID = 'askm_00000001';

function apiHandler(calls = {}) {
  return (url, opts) => {
    const method = (opts.method || 'GET').toUpperCase();
    if (url === '/api/ask/threads' && method === 'POST') {
      return { ok: true, status: 201, json: async () => ({ thread: { id: TID, title: null, createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} } }) };
    }
    if (url === `/api/ask/threads/${TID}/messages` && method === 'POST') {
      if (calls.messages) return calls.messages(url, opts);
      return { ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID }) };
    }
    if (url === `/api/ask/threads/${TID}/stop` && method === 'POST') {
      calls.stopped = (calls.stopped || 0) + 1;
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
}

function injectFiles(ctx, files) {
  const input = ctx.doc.querySelector('.ask-composer input[type="file"]');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new ctx.window.Event('change', { bubbles: true }));
}

const mkFile = (ctx, name, content, lastModified = 1000) => new ctx.window.File([content], name, { type: 'text/plain', lastModified });

test('ask-panel-composer: attach → chip; send posts base64 attachments and the picker model', async () => {
  const bodies = [];
  const calls = {
    messages: (url, opts) => { bodies.push(JSON.parse(opts.body)); return { ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID }) }; },
  };
  const ctx = makePanel({ fetchHandler: apiHandler(calls), getPageContext: () => ({ view: 'new' }) });
  ctx.panel.open();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'hello world')]);
  await ctx.tick();
  await ctx.tick();
  const chip = ctx.doc.querySelector('.ask-chip');
  assert.ok(chip);
  assert.match(chip.textContent, /notes\.md/);
  ctx.doc.querySelector('textarea.ask-input').value = 'summarize the notes';
  ctx.doc.querySelector('[data-ask-send]').click();
  await ctx.tick();
  await ctx.tick();
  await ctx.tick();
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].text, 'summarize the notes');
  assert.equal(bodies[0].model, 'claude-opus-5-5');
  assert.equal(bodies[0].effort, 'high');
  // P4: No project declares itself (no page target); the browser's zone rides along for scheduled runs
  assert.deepEqual(bodies[0].context, { view: 'new', pinned: false, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  assert.equal(bodies[0].attachments.length, 1);
  assert.equal(bodies[0].attachments[0].name, 'notes.md');
  assert.equal(bodies[0].attachments[0].dataBase64, Buffer.from('hello world').toString('base64'));
  // 202 aftermath: optimistic user row, cleared composer, header untouched, stored thread
  ctx.flush();
  assert.match(ctx.doc.querySelector('.ask-msg-user').textContent, /summarize the notes/);
  assert.equal(ctx.doc.querySelector('textarea.ask-input').value, '');
  assert.equal(ctx.doc.querySelector('.ask-chip'), null, 'chips cleared after send');
  assert.equal(ctx.doc.querySelector('.ask-title').textContent, 'New chat',
    'no provisional title from the prompt — the header waits for the ask-title frame');
  assert.equal(ctx.storage.getItem('worca-cc.ask.thread'), TID);
  assert.deepEqual(ctx.wsSends.at(-1), { type: 'subscribe', threadId: TID });
});

test('ask-panel-composer: attachment chips — a re-pick of the same file replaces its chip, bad extension/oversize rejected inline, × removes, at most 8', async () => {
  await checkRows([
    { name: 'ask-panel-composer: dedupe by name — newest wins, one chip', run: async () => {
      const ctx = makePanel({ fetchHandler: apiHandler() });
      ctx.panel.open();
      injectFiles(ctx, [mkFile(ctx, 'a.md', 'first')]);
      await ctx.tick(); await ctx.tick();
      injectFiles(ctx, [mkFile(ctx, 'a.md', 'first')]);
      await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelectorAll('.ask-chip').length, 1);
    } },
    { name: 'ask-panel-composer: a re-picked file keeps its chip\'s position', run: async () => {
      const ctx = makePanel({ fetchHandler: apiHandler() });
      ctx.panel.open();
      injectFiles(ctx, [mkFile(ctx, 'a.md', 'first')]);
      await ctx.tick(); await ctx.tick();
      injectFiles(ctx, [mkFile(ctx, 'b.md', 'second')]);
      await ctx.tick(); await ctx.tick();
      injectFiles(ctx, [mkFile(ctx, 'a.md', 'first')]);
      await ctx.tick(); await ctx.tick();
      assert.deepEqual([...ctx.doc.querySelectorAll('.ask-chip .ask-chip-name')].map((n) => n.textContent), ['a.md', 'b.md']);
    } },
    { name: 'ask-panel-composer: a chip\'s name has New run\'s tooltip: name and size', run: async () => {
      const ctx = makePanel({ fetchHandler: apiHandler() });
      ctx.panel.open();
      injectFiles(ctx, [mkFile(ctx, 'notes.md', 'twelve bytes'), mkFile(ctx, 'empty.md', '')]);
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      assert.deepEqual([...ctx.doc.querySelectorAll('.ask-chip .ask-chip-name')].map((n) => n.title), ['notes.md · 12 B', 'empty.md · 0 B']);
    } },
    { name: 'ask-panel-composer: bad extension and oversize rejected inline; the × removes a chip', run: async () => {
      const ctx = makePanel({ fetchHandler: apiHandler() });
      ctx.panel.open();
      injectFiles(ctx, [mkFile(ctx, 'evil.exe', 'x')]);
      await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelectorAll('.ask-chip').length, 1, 'evil.exe attaches as a generic file');
      injectFiles(ctx, [mkFile(ctx, 'big.md', 'x'.repeat(100 * 1024 * 1024 + 1))]);
      await ctx.tick(); await ctx.tick();
      assert.match(ctx.doc.querySelector('.ask-composer-msg').textContent, /attachment over 104857600 bytes: big\.md/);
      injectFiles(ctx, [mkFile(ctx, 'ok.md', 'fine')]);
      await ctx.tick(); await ctx.tick();
      assert.ok(ctx.doc.querySelector('.ask-chip'));
      for (const x of [...ctx.doc.querySelectorAll('.ask-chip .ask-chip-x')]) x.click();
      assert.equal(ctx.doc.querySelector('.ask-chip'), null);
    } },
    { name: 'ask-panel-composer: at most 8 attachments', run: async () => {
      const ctx = makePanel({ fetchHandler: apiHandler() });
      ctx.panel.open();
      injectFiles(ctx, Array.from({ length: 9 }, (_, i) => mkFile(ctx, `f${i}.md`, 'x')));
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelectorAll('.ask-chip').length, 8);
      assert.match(ctx.doc.querySelector('.ask-composer-msg').textContent, /at most 8 attachments per message/);
    } },
  ]);
});

test('ask-panel-composer: accepted kinds — png (thumbnail chip), pdf, .html/.htm as text; the binary cap is 100 MB; the file input advertises them', async () => {
  await checkRows([
    { name: 'ask-panel-composer (#398): png accepted with a thumbnail chip, pdf accepted, binary cap is 100 MB', run: async () => {
      const ctx = makePanel({ fetchHandler: apiHandler() });
      ctx.panel.open();
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
      injectFiles(ctx, [new ctx.window.File([pngBytes], 'shot.png', { type: 'image/png' })]);
      await ctx.tick(); await ctx.tick();
      const chip = ctx.doc.querySelector('.ask-chip');
      assert.ok(chip, 'a png is accepted by the composer');
      assert.match(chip.textContent, /shot\.png/);
      const thumb = chip.querySelector('img.ask-chip-thumb');
      assert.ok(thumb, 'image chips carry a thumbnail');
      assert.ok(thumb.src.startsWith('data:image/png;base64,'), 'thumbnail is a data URI of the bytes just read');
      injectFiles(ctx, [new ctx.window.File(['%PDF-1.7 fake'], 'spec.pdf', { type: 'application/pdf' })]);
      await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelectorAll('.ask-chip').length, 2, 'pdf accepted too');
      assert.equal(ctx.doc.querySelectorAll('.ask-chip img.ask-chip-thumb').length, 1, 'no thumbnail on a pdf chip');
      injectFiles(ctx, [new ctx.window.File([new Uint8Array(100 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })]);
      await ctx.tick(); await ctx.tick();
      assert.match(ctx.doc.querySelector('.ask-composer-msg').textContent, /attachment over 104857600 bytes: big\.png/);
      // the file input has no accept filter
      assert.equal(ctx.doc.querySelector('.ask-composer input[type="file"]').hasAttribute('accept'), false);
    } },
    { name: 'ask-panel-composer: .html and .htm are accepted as text attachments; the file input has no accept filter', run: async () => {
      const bodies = [];
      const calls = {
        messages: (url, opts) => { bodies.push(JSON.parse(opts.body)); return { ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID }) }; },
      };
      const ctx = makePanel({ fetchHandler: apiHandler(calls) });
      ctx.panel.open();
      injectFiles(ctx, [new ctx.window.File(['<p>hi</p>'], 'page.html', { type: 'text/html' }), new ctx.window.File(['<p>old</p>'], 'OLD.HTM', { type: 'text/html' })]);
      await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelectorAll('.ask-chip').length, 2, 'both HTML files become chips');
      assert.equal(ctx.doc.querySelectorAll('.ask-chip img.ask-chip-thumb').length, 0, 'no thumbnail: HTML is a text kind');
      ctx.doc.querySelector('textarea.ask-input').value = 'read it';
      ctx.doc.querySelector('[data-ask-send]').click();
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      assert.deepEqual(bodies[0].attachments.map((a) => [a.name, a.dataBase64]),
        [['page.html', Buffer.from('<p>hi</p>').toString('base64')], ['OLD.HTM', Buffer.from('<p>old</p>').toString('base64')]]);
    } },
  ]);
});

test('ask-panel-composer: Enter sends, Shift+Enter does not', async () => {
  const bodies = [];
  const calls = { messages: (url, opts) => { bodies.push(JSON.parse(opts.body)); return { ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID }) }; } };
  const ctx = makePanel({ fetchHandler: apiHandler(calls) });
  ctx.panel.open();
  const input = ctx.doc.querySelector('textarea.ask-input');
  input.value = 'hello';
  const shift = key(ctx.window, input, 'Enter', { shiftKey: true });
  assert.equal(shift.defaultPrevented, false, 'Shift+Enter keeps the native newline');
  assert.equal(bodies.length, 0);
  const plain = key(ctx.window, input, 'Enter');
  assert.equal(plain.defaultPrevented, true);
  await ctx.tick(); await ctx.tick(); await ctx.tick();
  assert.equal(bodies.length, 1);
});

test('ask-panel-composer: a 409 or 413 body renders verbatim and the composer keeps the text', async () => {
  await checkRows([
    { name: 'ask-panel-composer: a 409 body renders verbatim and the composer keeps the text', run: async () => {
      const calls = { messages: () => ({ ok: false, status: 409, json: async () => ({ error: 'thread is being deleted' }) }) };
      const ctx = makePanel({ fetchHandler: apiHandler(calls) });
      ctx.panel.open();
      ctx.doc.querySelector('textarea.ask-input').value = 'try again later';
      ctx.doc.querySelector('[data-ask-send]').click();
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelector('.ask-composer-msg').textContent, 'thread is being deleted');
      assert.equal(ctx.doc.querySelector('textarea.ask-input').value, 'try again later', 'text preserved on failure');
    } },
    { name: 'ask-panel-composer: a 409 "turn in flight" (another turn won the chat) queues the message instead', run: async () => {
      const calls = { messages: () => ({ ok: false, status: 409, json: async () => ({ error: 'turn in flight' }) }) };
      const ctx = makePanel({ fetchHandler: apiHandler(calls) });
      ctx.panel.open();
      ctx.doc.querySelector('textarea.ask-input').value = 'try again later';
      ctx.doc.querySelector('[data-ask-send]').click();
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelector('.ask-composer-msg').hidden, true, 'no error line');
      assert.equal(ctx.doc.querySelector('textarea.ask-input').value, '');
      assert.deepEqual([...ctx.doc.querySelectorAll('[data-ask-queue-item] .ask-queue-text')].map((b) => b.textContent), ['try again later']);
    } },
    { name: 'ask-panel-composer: a 413 body renders verbatim', run: async () => {
      const calls = { messages: () => ({ ok: false, status: 413, json: async () => ({ error: 'attachments over 104857600 bytes per message' }) }) };
      const ctx = makePanel({ fetchHandler: apiHandler(calls) });
      ctx.panel.open();
      ctx.doc.querySelector('textarea.ask-input').value = 'big send';
      ctx.doc.querySelector('[data-ask-send]').click();
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelector('.ask-composer-msg').textContent, 'attachments over 104857600 bytes per message');
    } },
  ]);
});

test('ask-panel-composer: streaming swaps send→stop; stop POSTs; done swaps back', async () => {
  const calls = {};
  const ctx = makePanel({ fetchHandler: apiHandler(calls) });
  ctx.panel.open();
  ctx.doc.querySelector('textarea.ask-input').value = 'hello';
  ctx.doc.querySelector('[data-ask-send]').click();
  await ctx.tick(); await ctx.tick(); await ctx.tick();
  const bare = [{ type: 'ask-start', userMessageId: 'askm_u0000001', model: 'm', effort: 'high', startedAt: 't' }];
  for (const f of stampFrames(bare, { threadId: TID, messageId: MID })) ctx.panel.pushServerFrame(f);
  ctx.flush();
  assert.equal(ctx.doc.querySelector('[data-ask-send]').hidden, true);
  assert.equal(ctx.doc.querySelector('[data-ask-stop]').hidden, false);
  ctx.doc.querySelector('[data-ask-stop]').click();
  await ctx.tick();
  assert.equal(calls.stopped, 1, 'stop POSTed');
  const doneBare = [{ type: 'ask-done', text: 'ok', blocks: [], usage: { input: 1, output: 1, cacheRead: 0, cacheCreation: 0 }, costUsd: 0, durationMs: 5, model: 'm', status: 'stopped', reason: 'user', threadTotals: { costUsd: 0, input: 1, output: 1, cacheRead: 0, cacheCreation: 0, turns: 1, agents: 0 } }];
  ctx.panel.pushServerFrame({ ...doneBare[0], threadId: TID, messageId: MID, seq: 2 });
  ctx.flush();
  assert.equal(ctx.doc.querySelector('[data-ask-send]').hidden, false);
  assert.equal(ctx.doc.querySelector('[data-ask-stop]').hidden, true);
});

test('ask-panel-composer: the user echo replaces the optimistic row (no duplicate) and its 202 attachment ids give the thumbnail without blocking a new upload', async () => {
  await checkRows([
    { name: 'ask-panel-composer: the user echo replaces the optimistic row (no duplicate)', run: async () => {
      const ctx = makePanel({ fetchHandler: apiHandler() });
      ctx.panel.open();
      ctx.doc.querySelector('textarea.ask-input').value = 'echo me';
      ctx.doc.querySelector('[data-ask-send]').click();
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      ctx.flush();
      assert.equal(ctx.doc.querySelectorAll('.ask-msg-user').length, 1);
      ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: { id: 'askm_u0000001', threadId: TID, seq: 1, role: 'user', text: 'echo me', blocks: [], status: null, reason: null, model: null, effort: null, usage: null, costUsd: null, durationMs: null, createdAt: 't' } });
      ctx.flush();
      assert.equal(ctx.doc.querySelectorAll('.ask-msg-user').length, 1, 'upsert by id, not append');
    } },
    { name: 'ask-panel-composer (#398): the 202 attachment rows give the echo its ids — thumbnail now, and earlier uploads never block a new one', run: async () => {
    // #398: the sender's own tab must show the thumbnail right away — the 202 body
    // carries the store-minted id, and no later frame re-sends the row.
      const calls = {
        messages: () => ({ ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID,
          attachments: [{ id: 'att_00000001', name: 'shot.png', bytes: 24 * 1024 * 1024, kind: 'image', mime: 'image/png' }] }) }),
      };
      const ctx = makePanel({ fetchHandler: apiHandler(calls) });
      ctx.panel.open();
      injectFiles(ctx, [new ctx.window.File(['not really a png'], 'shot.png', { type: 'image/png' })]);
      await ctx.tick(); await ctx.tick();
      ctx.doc.querySelector('textarea.ask-input').value = 'look at this';
      ctx.doc.querySelector('[data-ask-send]').click();
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      ctx.flush();
      const img = ctx.doc.querySelector('.ask-msg-user img.ask-attachment-thumb');
      assert.ok(img, 'the echo renders the thumbnail without waiting for a broadcast or reload');
      assert.ok(img.src.endsWith(`/api/ask/threads/${TID}/attachments/att_00000001`));
      // the cap is per message, not per thread: the 24 MB already sent does not
      // count against the next message's files
      injectFiles(ctx, [new ctx.window.File(['still not a png'], 'more.png', { type: 'image/png' })]);
      await ctx.tick(); await ctx.tick();
      assert.equal(ctx.doc.querySelectorAll('.ask-chip').length, 1, 'the new file is accepted');
    } },
  ]);
});

test('ask-panel-composer: the composer clears when the echo of its own send lands, not only at the 202', async () => {
  await checkRows([
    { name: 'ask-panel-composer: the echo carrying this send\'s sendId clears the composer while the 202 is still out; text typed after it survives the 202', run: async () => {
      // The server broadcasts the user row, then assembles the prompt before it answers 202 (seconds on Windows):
      // the bubble must not sit beside the same text still in the composer.
      const bodies = [];
      let answer;
      const calls = { messages: (url, opts) => { bodies.push(JSON.parse(opts.body)); return new Promise((r) => { answer = r; }); } };
      const ctx = makePanel({ fetchHandler: apiHandler(calls) });
      ctx.panel.open();
      injectFiles(ctx, [mkFile(ctx, 'notes.md', 'hello world')]);
      await ctx.tick(); await ctx.tick();
      const input = ctx.doc.querySelector('textarea.ask-input');
      input.value = 'evaluate the tests';
      ctx.doc.querySelector('[data-ask-send]').click();
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      assert.equal(bodies.length, 1);
      assert.match(bodies[0].sendId, /^[A-Za-z0-9_-]{1,64}$/, 'the send carries an id for its echo');
      assert.equal(input.value, 'evaluate the tests', 'nothing echoed yet: the draft stays');
      ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, sendId: bodies[0].sendId, message: { id: 'askm_u0000001', threadId: TID, seq: 1, role: 'user', text: 'evaluate the tests', blocks: [], status: null, reason: null, model: null, effort: null, usage: null, costUsd: null, durationMs: null, createdAt: 't' } });
      ctx.flush();
      assert.equal(input.value, '', 'the bubble is in: the composer is empty');
      assert.equal(ctx.doc.querySelector('.ask-chip'), null, 'its files went with it');
      assert.equal(ctx.doc.querySelectorAll('.ask-msg-user').length, 1);
      input.value = 'next thought';
      answer({ ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID }) });
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      ctx.flush();
      assert.equal(input.value, 'next thought', 'the 202 leaves what was typed after the echo');
      assert.equal(ctx.doc.querySelectorAll('.ask-msg-user').length, 1, 'no duplicate bubble');
    } },
    { name: 'ask-panel-composer: another tab\'s echo (no or another sendId) leaves the composer alone', run: async () => {
      const bodies = [];
      let answer;
      const calls = { messages: (url, opts) => { bodies.push(JSON.parse(opts.body)); return new Promise((r) => { answer = r; }); } };
      const ctx = makePanel({ fetchHandler: apiHandler(calls) });
      ctx.panel.open();
      const input = ctx.doc.querySelector('textarea.ask-input');
      input.value = 'same words';
      ctx.doc.querySelector('[data-ask-send]').click();
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      const row = (id) => ({ id, threadId: TID, seq: 1, role: 'user', text: 'same words', blocks: [], status: null, reason: null, model: null, effort: null, usage: null, costUsd: null, durationMs: null, createdAt: 't' });
      ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: row('askm_u0000009') });
      ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, sendId: `${bodies[0].sendId}x`, message: row('askm_u0000008') });
      ctx.flush();
      assert.equal(input.value, 'same words');
      answer({ ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID }) });
      await ctx.tick(); await ctx.tick(); await ctx.tick();
      assert.equal(input.value, '', 'the 202 still clears it');
    } },
  ]);
});

// ---- the queue (messages sent while a reply runs), ArrowUp history ------------------------------------------------
const START = (uid = 'askm_u0000001') => ({ type: 'ask-start', userMessageId: uid, model: 'm', effort: 'high', startedAt: 't' });
const DONE = (status = 'done') => ({ type: 'ask-done', text: 'ok', blocks: [], usage: null, costUsd: 0, durationMs: 5, model: 'm', status, threadTotals: {} });

/** A panel with one sent message and its turn streaming. `posted` collects every /messages body. */
async function streamingPanel({ messages } = {}) {
  const posted = [];
  let n = 0;
  const calls = {
    messages: messages || ((url, opts) => {
      posted.push(JSON.parse(opts.body));
      n += 1;
      return { ok: true, status: 202, json: async () => ({ userMessageId: `askm_u000000${n}`, assistantMessageId: `askm_0000000${n}` }) };
    }),
  };
  const ctx = makePanel({ fetchHandler: apiHandler(calls) });
  ctx.panel.open();
  const input = ctx.doc.querySelector('textarea.ask-input');
  input.value = 'first';
  key(ctx.window, input, 'Enter');
  await ctx.tick(); await ctx.tick(); await ctx.tick();
  let seq = 0;
  const push = (bare, mid = MID) => { seq += 1; ctx.panel.pushServerFrame({ ...bare, threadId: TID, messageId: mid, seq }); ctx.flush(); };
  push(START());
  return { ctx, input, posted, push, calls };
}
const typeAndEnter = async (ctx, input, text) => {
  input.value = text;
  input.dispatchEvent(new ctx.window.Event('input', { bubbles: true }));
  key(ctx.window, input, 'Enter');
  await ctx.tick(); await ctx.tick();
  ctx.flush();
};
const cards = (ctx) => [...ctx.doc.querySelectorAll('[data-ask-queue-item]')];
const settle = async (ctx) => { await ctx.tick(); await ctx.tick(); await ctx.tick(); ctx.flush(); };

test('ask-panel-composer: queue — sends during a reply are queued (max 3), shown oldest nearest the input; Send disabled when full', async () => {
  const { ctx, input, posted } = await streamingPanel();
  assert.equal(posted.length, 1);
  await typeAndEnter(ctx, input, 'second');
  await typeAndEnter(ctx, input, 'third');
  await typeAndEnter(ctx, input, 'fourth');
  assert.equal(posted.length, 1, 'nothing POSTed while the reply runs');
  assert.equal(input.value, '', 'a queued message leaves the input');
  const texts = cards(ctx).map((c) => c.querySelector('.ask-queue-text').textContent);
  assert.deepEqual(texts, ['fourth', 'third', 'second'], 'newest on top, oldest last (nearest the input)');
  assert.match(cards(ctx)[2].querySelector('.ask-queue-text').getAttribute('aria-label'), /Queued message 1 of 3, sends next/);
  const send = ctx.doc.querySelector('[data-ask-send]');
  assert.equal(send.disabled, true);
  assert.match(ctx.doc.querySelector('.ask-queue-note').textContent, /Queue full/);
  await typeAndEnter(ctx, input, 'fifth');
  assert.equal(cards(ctx).length, 3, 'the cap holds');
  assert.equal(input.value, 'fifth', 'a refused draft stays in the input');
  assert.match(ctx.doc.querySelector('.sr-only[aria-live="polite"]').textContent, /Queue full/);
});

test('ask-panel-composer: queue — a clean ask-done sends the oldest item, then the next on the next done', async () => {
  const { ctx, input, posted, push } = await streamingPanel();
  await typeAndEnter(ctx, input, 'second');
  await typeAndEnter(ctx, input, 'third');
  push(DONE());
  await settle(ctx);
  assert.deepEqual(posted.map((b) => b.text), ['first', 'second']);
  assert.deepEqual(cards(ctx).map((c) => c.querySelector('.ask-queue-text').textContent), ['third']);
  push(START('askm_u0000002'), 'askm_00000002');
  push(DONE(), 'askm_00000002');
  await settle(ctx);
  assert.deepEqual(posted.map((b) => b.text), ['first', 'second', 'third']);
  assert.equal(cards(ctx).length, 0);
  assert.equal(ctx.doc.querySelector('[data-ask-queue]').hidden, true);
});

test('ask-panel-composer: queue — ask-error and a Stop-button stop pause it; Resume queue sends', async () => {
  for (const ending of ['error', 'stop']) {
    const { ctx, input, posted, push } = await streamingPanel();
    await typeAndEnter(ctx, input, 'second');
    if (ending === 'error') push({ type: 'ask-error', message: 'boom' });
    else { ctx.doc.querySelector('[data-ask-stop]').click(); await ctx.tick(); push({ ...DONE('stopped'), reason: 'user' }); }
    await settle(ctx);
    assert.equal(posted.length, 1, `${ending}: no auto-send`);
    const resume = ctx.doc.querySelector('[data-ask-queue-resume]');
    assert.equal(resume.hidden, false);
    assert.match(ctx.doc.querySelector('.ask-queue-note').textContent, /paused/i);
    resume.click();
    await settle(ctx);
    assert.deepEqual(posted.map((b) => b.text), ['first', 'second']);
  }
});

test('ask-panel-composer: queue — × removes an item; clicking its text edits it in place', async () => {
  const { ctx, input, posted, push } = await streamingPanel();
  await typeAndEnter(ctx, input, 'second');
  await typeAndEnter(ctx, input, 'third');
  cards(ctx).find((c) => c.textContent.includes('second')).querySelector('.ask-queue-x').click();
  assert.deepEqual(cards(ctx).map((c) => c.querySelector('.ask-queue-text').textContent), ['third']);
  cards(ctx)[0].querySelector('.ask-queue-text').click();
  assert.equal(ctx.doc.activeElement, cards(ctx)[0].querySelector('textarea.ask-queue-edit'), 'the text turns into a field');
  assert.equal(input.value, '', 'the composer is left alone');
  key(ctx.window, ctx.doc.activeElement, 'Escape');
  cards(ctx)[0].querySelector('.ask-queue-x').click();
  assert.equal(cards(ctx).length, 0);
  assert.equal(ctx.doc.activeElement, input, 'the last card gone: focus goes to the input');
  push(DONE());
  await ctx.tick(); await ctx.tick();
  assert.equal(posted.length, 1, 'an emptied queue sends nothing');
});

const editField = (ctx) => ctx.doc.querySelector('textarea.ask-queue-edit');
const pen = (card) => card.querySelector('.ask-queue-pen');
const typeInto = (ctx, ta, text) => { ta.value = text; ta.dispatchEvent(new ctx.window.Event('input', { bubbles: true })); };

test('ask-panel-composer: queue edit — the pencil edits in place; Enter saves and the item keeps its place, files and quote', async () => {
  const { ctx, input, posted, push } = await streamingPanel();
  await typeAndEnter(ctx, input, 'second');
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'hello world')]);
  await ctx.tick(); await ctx.tick();
  ctx.panel.setQuote({ text: 'the quoted line' });
  await typeAndEnter(ctx, input, 'third');
  await typeAndEnter(ctx, input, 'fourth');
  const card = cards(ctx)[1];                                                   // 'third', in the middle
  assert.equal(pen(card).getAttribute('aria-label'), 'Edit queued message 2');
  pen(card).click();
  const ta = editField(ctx);
  assert.ok(card.contains(ta) && card.classList.contains('is-editing'));
  assert.equal(ta.value, 'third');
  assert.equal(ctx.doc.activeElement, ta);
  assert.equal(ta.getAttribute('aria-label'), 'Edit queued message 2');
  assert.equal(pen(card).getAttribute('aria-label'), 'Save queued message 2', 'the pencil becomes Save');
  typeInto(ctx, ta, 'third, reworded');
  assert.equal(key(ctx.window, ta, 'Enter', { shiftKey: true }).defaultPrevented, false, 'Shift+Enter is a new line');
  key(ctx.window, ta, 'Enter');
  assert.equal(editField(ctx), null);
  assert.deepEqual(cards(ctx).map((c) => c.querySelector('.ask-queue-text').textContent), ['fourth', 'third, reworded', 'second']);
  assert.equal(cards(ctx)[1], card, 'the same card, same place');
  assert.equal(card.querySelector('.ask-queue-meta').textContent, '1 file · quote');
  assert.equal(ctx.doc.activeElement, card.querySelector('.ask-queue-text'), 'focus back on the card text');
  assert.equal(ctx.doc.querySelector('.sr-only[aria-live="polite"]').textContent, 'Queued message updated');
  push(DONE());
  await settle(ctx);
  push(START('askm_u0000002'), 'askm_00000002');
  push(DONE(), 'askm_00000002');
  await settle(ctx);
  assert.deepEqual(posted.map((b) => b.text), ['first', 'second', '> the quoted line\n\nthird, reworded']);
  assert.equal(posted[2].attachments[0].name, 'notes.md');
});

test('ask-panel-composer: queue edit — the Save button saves; Escape and an unchanged blur cancel', async () => {
  const { ctx, input } = await streamingPanel();
  await typeAndEnter(ctx, input, 'second');
  const [card] = cards(ctx);
  pen(card).click();
  typeInto(ctx, editField(ctx), 'changed');
  key(ctx.window, editField(ctx), 'Escape');
  assert.equal(editField(ctx), null);
  assert.equal(card.querySelector('.ask-queue-text').textContent, 'second', 'Escape keeps the old text');
  assert.equal(ctx.doc.activeElement, card.querySelector('.ask-queue-text'));
  pen(card).click();
  editField(ctx).blur();
  assert.equal(editField(ctx), null, 'blur without a change closes the field');
  assert.equal(card.querySelector('.ask-queue-text').textContent, 'second');
  pen(card).click();
  typeInto(ctx, editField(ctx), 'via the button');
  pen(card).click();
  assert.equal(editField(ctx), null);
  assert.equal(card.querySelector('.ask-queue-text').textContent, 'via the button');
  assert.equal(pen(card).getAttribute('aria-label'), 'Edit queued message 1');
});

test('ask-panel-composer: queue edit — saving empty text removes the item like ×', async () => {
  const { ctx, input } = await streamingPanel();
  await typeAndEnter(ctx, input, 'second');
  await typeAndEnter(ctx, input, 'third');
  pen(cards(ctx)[0]).click();                                                   // 'third'
  typeInto(ctx, editField(ctx), '   ');
  key(ctx.window, editField(ctx), 'Enter');
  assert.deepEqual(cards(ctx).map((c) => c.querySelector('.ask-queue-text').textContent), ['second']);
  assert.equal(ctx.doc.activeElement, cards(ctx)[0].querySelector('.ask-queue-text'), 'focus moves to the neighbour card');
  assert.equal(ctx.doc.querySelector('.sr-only[aria-live="polite"]').textContent, 'Removed from the queue');
});

test('ask-panel-composer: queue edit — the first item does not drain while edited; saving sends it once idle', async () => {
  const { ctx, input, posted, push } = await streamingPanel();
  await typeAndEnter(ctx, input, 'second');
  await typeAndEnter(ctx, input, 'third');
  pen(cards(ctx)[1]).click();                                                   // 'second', the next to send
  push(DONE());
  await settle(ctx);
  assert.equal(posted.length, 1, 'the edited item waits');
  assert.equal(cards(ctx).length, 2);
  typeInto(ctx, editField(ctx), 'second, edited');
  key(ctx.window, editField(ctx), 'Enter');
  await settle(ctx);
  assert.deepEqual(posted.map((b) => b.text), ['first', 'second, edited'], 'the save drains it');
  assert.deepEqual(cards(ctx).map((c) => c.querySelector('.ask-queue-text').textContent), ['third']);
});

test('ask-panel-composer: queue edit — the item being sent cannot be edited; a focused card that is sent hands focus to the input', async () => {
  let release = null;
  const posted = [];
  let n = 0;
  const messages = (url, opts) => {
    posted.push(JSON.parse(opts.body));
    n += 1;
    const id = n;
    const reply = { ok: true, status: 202, json: async () => ({ userMessageId: `askm_u000000${id}`, assistantMessageId: `askm_0000000${id}` }) };
    if (id === 2) return new Promise((r) => { release = () => r(reply); });
    return reply;
  };
  const { ctx, input, push } = await streamingPanel({ messages });
  await typeAndEnter(ctx, input, 'second');
  await typeAndEnter(ctx, input, 'third');
  await typeAndEnter(ctx, input, 'fourth');
  cards(ctx)[1].querySelector('.ask-queue-x').click();                         // 'third' goes: focus to a neighbour
  const second = cards(ctx)[1];
  assert.equal(ctx.doc.activeElement, second.querySelector('.ask-queue-text'));
  push(DONE());                                                                 // drains 'second': its POST hangs
  await settle(ctx);
  assert.ok(second.classList.contains('is-sending'));
  assert.equal(pen(second).disabled, true, 'no edit while sending');
  assert.equal(second.querySelector('.ask-queue-text').disabled, true);
  pen(second).click(); second.querySelector('.ask-queue-text').click();
  assert.equal(editField(ctx), null);
  assert.equal(ctx.doc.activeElement, input, 'a focused card that turns to sending hands focus to the input');
  release();
  await settle(ctx);
  assert.equal(cards(ctx).length, 1);
  assert.notEqual(ctx.doc.activeElement, ctx.doc.body, 'the sent card took no focus with it');
  assert.equal(ctx.doc.activeElement, input);
});

test('ask-panel-composer: queue — a repaint keeps the cards it already shows (only a new card plays the entry animation)', async () => {
  const { ctx, input, push } = await streamingPanel();
  await typeAndEnter(ctx, input, 'second');
  const [second] = cards(ctx);
  assert.ok(second.classList.contains('is-entering'), 'a new card enters');
  second.dispatchEvent(new ctx.window.Event('animationend'));
  assert.equal(second.classList.contains('is-entering'), false, 'the entry class leaves once played');
  await typeAndEnter(ctx, input, 'third');
  await typeAndEnter(ctx, input, 'fourth');
  let now = cards(ctx);
  assert.equal(now[2], second, 'enqueueing keeps the existing card element');
  assert.equal(second.classList.contains('is-entering'), false, 'a kept card does not replay the entry animation');
  assert.ok(now[0].classList.contains('is-entering'));
  const third = now[1];
  third.querySelector('.ask-queue-x').click();                                  // remove the middle one
  now = cards(ctx);
  assert.equal(now.length, 2);
  assert.equal(now[1], second, 'removing a card keeps the others');
  assert.equal(ctx.doc.activeElement, now[1].querySelector('.ask-queue-text'), 'focus moves to a neighbour card');
  push(DONE());                                                                 // drain: the oldest shows as sending
  assert.equal(cards(ctx)[1], second);
  assert.ok(second.classList.contains('is-sending'), 'the same card flips to sending');
  assert.equal(second.querySelector('.ask-queue-x').disabled, true);
  await settle(ctx);
  assert.equal(cards(ctx).length, 1);
  assert.match(cards(ctx)[0].querySelector('.ask-queue-text').getAttribute('aria-label'), /Queued message 1 of 1, sends next: fourth/);
});

test('ask-panel-composer: queue — the input keeps a fixed accessible name while a suggestion fills the placeholder', async () => {
  const { input } = await streamingPanel();
  assert.equal(input.getAttribute('aria-label'), 'Message Chat');
});

test('ask-panel-composer: queue — an item drained while the reply already finished before the POST answered still drains the next', async () => {
  let release = null;
  const posted = [];
  let n = 0;
  const messages = (url, opts) => {
    posted.push(JSON.parse(opts.body));
    n += 1;
    const id = n;
    const reply = { ok: true, status: 202, json: async () => ({ userMessageId: `askm_u000000${id}`, assistantMessageId: `askm_0000000${id}` }) };
    if (id === 2) return new Promise((r) => { release = () => r(reply); });
    return reply;
  };
  const { ctx, input, push } = await streamingPanel({ messages });
  await typeAndEnter(ctx, input, 'second');
  await typeAndEnter(ctx, input, 'third');
  push(DONE());                                                                 // drains 'second': its POST hangs
  await settle(ctx);
  assert.equal(posted.length, 2);
  push(START('askm_u0000002'), 'askm_00000002');                                 // its turn runs and ends first
  push(DONE(), 'askm_00000002');
  release();
  await settle(ctx); await settle(ctx);
  assert.deepEqual(posted.map((b) => b.text), ['first', 'second', 'third'], 'the finish seen mid-drain sends the next');
});

test('ask-panel-composer: queue — an item snapshots its attachments and quote; the card shows the file count', async () => {
  const { ctx, input, posted, push } = await streamingPanel();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'hello world')]);
  await ctx.tick(); await ctx.tick();
  ctx.panel.setQuote({ text: 'the quoted line' });
  await typeAndEnter(ctx, input, 'about this');
  const [card] = cards(ctx);
  assert.equal(card.querySelector('.ask-queue-meta').textContent, '1 file · quote');
  assert.equal(ctx.doc.querySelector('.ask-chip'), null, 'the composer chips moved into the queued item');
  push(DONE());
  await settle(ctx);
  const body = posted[1];
  assert.equal(body.attachments.length, 1);
  assert.equal(body.attachments[0].name, 'notes.md');
  assert.equal(body.attachments[0].dataBase64, Buffer.from('hello world').toString('base64'));
  assert.match(body.text, /^> the quoted line\n\nabout this$/);
});

test('ask-panel-composer: queue — a 409 "turn in flight" on a drained send keeps the item first for the next done', async () => {
  const posted = [];
  let n = 0;
  const messages = (url, opts) => {
    n += 1;
    if (n === 2) return { ok: false, status: 409, json: async () => ({ error: 'turn in flight' }) };
    posted.push(JSON.parse(opts.body));
    return { ok: true, status: 202, json: async () => ({ userMessageId: `askm_u000000${n}`, assistantMessageId: `askm_0000000${n}` }) };
  };
  const { ctx, input, push } = await streamingPanel({ messages });
  await typeAndEnter(ctx, input, 'second');
  push(DONE());
  await settle(ctx);
  assert.equal(cards(ctx).length, 1, 'the 409 kept the item');
  assert.equal(ctx.doc.querySelector('[data-ask-queue-resume]').hidden, true, 'not paused: it waits for the next finish');
  // The event turn that won the race streams and finishes in this chat.
  push(START('askm_uevent01'), 'askm_event001');
  push(DONE(), 'askm_event001');
  await settle(ctx);
  assert.deepEqual(posted.map((b) => b.text), ['first', 'second']);
  assert.equal(cards(ctx).length, 0);
});

test('ask-panel-composer: Send shows next to Stop only while the input has text during a reply', async () => {
  const { ctx, input } = await streamingPanel();
  const send = ctx.doc.querySelector('[data-ask-send]');
  assert.equal(send.hidden, true);
  input.value = 'x';
  input.dispatchEvent(new ctx.window.Event('input', { bubbles: true }));
  assert.equal(send.hidden, false);
  assert.equal(send.getAttribute('aria-label'), 'Add to queue');
  assert.equal(send.dataset.tip, 'Add to queue');
  assert.equal(ctx.doc.querySelector('[data-ask-stop]').hidden, false);
});

/** A panel whose chat already holds three sent messages: each send's 202 adds the local user row; each turn finishes. */
async function panelWithHistory() {
  const { ctx, input, push } = await streamingPanel();           // 'first' sent, its turn streaming
  push(DONE());
  await ctx.tick();
  let i = 1;
  for (const t of ['two', 'three']) {
    i += 1;
    await typeAndEnter(ctx, input, t);
    await ctx.tick();
    push(START(`askm_u000000${i}`), `askm_0000000${i}`);
    push(DONE(), `askm_0000000${i}`);
    await ctx.tick();
  }
  return { ctx, input };
}

test('ask-panel-composer: ArrowUp walks back through this chat\'s sent messages, ArrowDown forward, then the draft returns; Escape restores the draft', async () => {
  const { ctx, input } = await panelWithHistory();               // sent: 'first', 'two', 'three'
  input.value = 'draft'; input.selectionStart = input.selectionEnd = 0;                // caret at the very start
  let e = key(ctx.window, input, 'ArrowUp');
  assert.equal(e.defaultPrevented, true);
  assert.equal(input.value, 'three');
  key(ctx.window, input, 'ArrowUp'); assert.equal(input.value, 'two');
  key(ctx.window, input, 'ArrowUp'); assert.equal(input.value, 'first');
  key(ctx.window, input, 'ArrowUp'); assert.equal(input.value, 'first', 'stays on the oldest');
  key(ctx.window, input, 'ArrowDown'); assert.equal(input.value, 'two');
  key(ctx.window, input, 'ArrowDown'); key(ctx.window, input, 'ArrowDown');
  assert.equal(input.value, 'draft', 'past the newest: the draft');
  input.selectionStart = input.selectionEnd = 0;                                       // (a native ArrowUp puts it there)
  key(ctx.window, input, 'ArrowUp'); key(ctx.window, input, 'ArrowUp');
  e = key(ctx.window, input, 'Escape');
  assert.equal(e.defaultPrevented, true);
  assert.equal(input.value, 'draft');
  input.value = ''; input.selectionStart = input.selectionEnd = 0;
  key(ctx.window, input, 'ArrowUp');
  assert.equal(input.value, 'three', 'an empty input recalls too');
});

test('ask-panel-composer: arrows are not hijacked mid multi-line text, nor ArrowDown when not walking history', async () => {
  const { ctx, input } = await panelWithHistory();
  input.value = 'line one\nline two'; input.selectionStart = input.selectionEnd = 14;   // caret on line two
  assert.equal(key(ctx.window, input, 'ArrowUp').defaultPrevented, false);
  assert.equal(input.value, 'line one\nline two');
  input.selectionStart = input.selectionEnd = 3;                                      // first line
  assert.equal(key(ctx.window, input, 'ArrowDown').defaultPrevented, false, 'ArrowDown never starts a walk');
  assert.equal(key(ctx.window, input, 'ArrowUp', { shiftKey: true }).defaultPrevented, false, 'Shift+ArrowUp selects');
  assert.equal(key(ctx.window, input, 'Escape').defaultPrevented, false, 'Escape outside a walk is untouched');
});

test('ask-panel-composer: ArrowUp in a draft with no typed newline moves the caret (it may wrap), unless the caret is at the start', async () => {
  const { ctx, input } = await panelWithHistory();
  const long = 'a long single paragraph that wraps over several visual lines in the narrow dock '.repeat(3).trim();
  for (const at of [40, long.length]) {                                                // mid-paragraph, and the end
    input.value = long; input.selectionStart = input.selectionEnd = at;
    assert.equal(key(ctx.window, input, 'ArrowUp').defaultPrevented, false, `caret at ${at}: native caret move`);
    assert.equal(input.value, long, `caret at ${at}: the draft is untouched`);
  }
  input.selectionStart = 0; input.selectionEnd = 5;                                    // a selection from the start
  assert.equal(key(ctx.window, input, 'ArrowUp').defaultPrevented, false);
  input.selectionStart = input.selectionEnd = 0;
  assert.equal(key(ctx.window, input, 'ArrowUp').defaultPrevented, true, 'at the start: the walk begins');
  assert.equal(input.value, 'three');
  key(ctx.window, input, 'Escape');
  assert.equal(input.value, long, 'Escape brings the draft back');
});

// ---- one draft per chat (text, files, quote), saved for a reload -----------------------------------------------------
const CHAT_A = 'ask_0000000a';
const CHAT_B = 'ask_0000000b';
const reply = (status, body = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const chatRow = (id) => ({ id, title: id, createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} });
const taken202 = () => reply(202, { userMessageId: 'askm_u0000001', assistantMessageId: MID });
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };
const idle = async (ctx) => { for (let i = 0; i < 6; i += 1) await ctx.tick(); ctx.flush(); };
const box = (ctx) => ctx.doc.querySelector('textarea.ask-input');
const typeIn = (ctx, text) => { box(ctx).value = text; box(ctx).dispatchEvent(new ctx.window.Event('input', { bubbles: true })); };
const shown = (ctx) => box(ctx).value;
const fileNames = (ctx) => [...ctx.doc.querySelectorAll('.ask-composer .ask-chip-name')].map((n) => n.textContent);
const quoteShown = (ctx) => ctx.doc.querySelector('.ask-composer .ask-chip-quote-t')?.textContent ?? null;
const goTo = async (ctx, id) => { ctx.panel.open({ threadId: id }); await idle(ctx); };
const newChat = async (ctx) => { ctx.doc.querySelector('.chat-head [data-ask-new-btn]').click(); await idle(ctx); };
const pressSend = async (ctx) => { ctx.doc.querySelector('[data-ask-send]').click(); await idle(ctx); };
const savedTexts = (ctx) => Object.fromEntries(Object.entries(JSON.parse(ctx.storage.getItem('worca-cc.ask.drafts') || '{}')).map(([k, v]) => [k, v.text]));
const attachFile = async (ctx, name) => { injectFiles(ctx, [mkFile(ctx, name, 'x')]); await idle(ctx); };

/**
 * A panel over two stored chats (CHAT_A, CHAT_B) and the chat a first send creates (TID), opened on `open`
 * (`{ threadId }`; null = a bare open). `hold(method, url)` may answer a promise the call waits on;
 * `messages(url, body)` and `load(id)` replace the message POST's and a chat load's answers.
 */
async function draftRig({ open = { threadId: CHAT_A }, hold, messages, load, storage, deps } = {}) {
  const posted = [];
  const ctx = makePanel({ storage, deps, fetchHandler: async (url, opts) => {
    const method = (opts.method || 'GET').toUpperCase();
    await hold?.(method, url);
    if (url === '/api/ask/threads' && method === 'POST') return reply(201, { thread: chatRow(TID) });
    if (/\/messages$/.test(url) && method === 'POST') {
      posted.push({ url, body: JSON.parse(opts.body) });
      return messages ? messages(url, posted.at(-1).body) : taken202();
    }
    const id = url.match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})$/)?.[1];
    if (id && method === 'GET') return load?.(id) || reply(200, { thread: chatRow(id), messages: [], attachments: [], runLinks: [], inFlight: null });
    return reply(200);
  } });
  ctx.panel.open(open || undefined);
  await idle(ctx);
  return Object.assign(ctx, { posted });
}
/** Holds the first call matching `method url` until the returned gate opens. */
const holding = (method, url) => {
  const g = gate();
  let used = false;
  g.hold = (m, u) => { if (used || m !== method || u !== url) return undefined; used = true; return g.wait; };
  return g;
};

test('switching chats: each chat shows its own draft', async () => {
  const ctx = await draftRig();
  typeIn(ctx, 'for A');
  await goTo(ctx, CHAT_B);
  assert.equal(shown(ctx), '', 'B has no draft');
  assert.equal(ctx.doc.querySelector('[data-ask-send]').hidden, false);
  typeIn(ctx, 'for B');
  await goTo(ctx, CHAT_A);
  assert.equal(shown(ctx), 'for A');
  await newChat(ctx);
  assert.equal(shown(ctx), '', 'New chat shows no chat\'s text');
  await goTo(ctx, CHAT_B);
  assert.equal(shown(ctx), 'for B');
  typeIn(ctx, '');
  await goTo(ctx, CHAT_A);
  await goTo(ctx, CHAT_B);
  assert.equal(shown(ctx), '', 'an emptied composer stays empty');
  assert.deepEqual(savedTexts(ctx), { [CHAT_A]: 'for A' });
});

test('New chat keeps its own draft across switches', async () => {
  const ctx = await draftRig({ open: null });
  typeIn(ctx, 'new idea');
  await goTo(ctx, CHAT_A);
  assert.equal(shown(ctx), '');
  typeIn(ctx, 'for A');
  await newChat(ctx);
  assert.equal(shown(ctx), 'new idea');
  await goTo(ctx, CHAT_B);
  await goTo(ctx, null);
  assert.equal(shown(ctx), 'new idea');
});

test('files and quote stay with their chat; New chat starts without them', async () => {
  const ctx = await draftRig();
  await attachFile(ctx, 'a.md');
  ctx.panel.setQuote({ text: 'quoted in A' });
  await goTo(ctx, CHAT_B);
  assert.deepEqual([fileNames(ctx), quoteShown(ctx)], [[], null]);
  await attachFile(ctx, 'b.md');
  await newChat(ctx);
  assert.deepEqual([fileNames(ctx), quoteShown(ctx)], [[], null]);
  await goTo(ctx, CHAT_A);
  assert.deepEqual([fileNames(ctx), quoteShown(ctx)], [['a.md'], 'quoted in A']);
  ctx.doc.querySelector('.ask-composer .ask-chip-quote .ask-chip-x').click();
  await goTo(ctx, CHAT_B);
  assert.deepEqual([fileNames(ctx), quoteShown(ctx)], [['b.md'], null]);
  await goTo(ctx, CHAT_A);
  assert.deepEqual([fileNames(ctx), quoteShown(ctx)], [['a.md'], null], 'a removed quote stays removed');
});

test('a chat\'s draft survives a reload; New chat\'s draft survives a reload; files and quote are gone after a reload', async () => {
  const ctx = await draftRig({ open: null });
  typeIn(ctx, 'new idea');
  await goTo(ctx, CHAT_A);
  typeIn(ctx, 'for A');
  await attachFile(ctx, 'a.md');
  ctx.panel.setQuote({ text: 'quoted' });
  await checkRows([
    { name: 'routed to the chat', run: async () => {
      const again = await draftRig({ storage: ctx.storage, open: { threadId: CHAT_A } });
      assert.deepEqual([shown(again), fileNames(again), quoteShown(again)], ['for A', [], null]);
    } },
    { name: 'routed home: New chat\'s own', run: async () => {
      const again = await draftRig({ storage: ctx.storage, open: { threadId: null } });
      assert.equal(shown(again), 'new idea');
    } },
    { name: 'a bare open restores the stored chat and its draft', run: async () => {
      ctx.storage.setItem('worca-cc.ask.thread', CHAT_A);
      const again = await draftRig({ storage: ctx.storage, open: null });
      assert.equal(shown(again), 'for A');
      assert.deepEqual(savedTexts(again), { new: 'new idea', [CHAT_A]: 'for A' });
    } },
    { name: 'a bare open with no stored chat: New chat\'s own', run: async () => {
      ctx.storage.removeItem('worca-cc.ask.thread');
      const again = await draftRig({ storage: ctx.storage, open: null });
      assert.equal(shown(again), 'new idea');
    } },
  ]);
});

test('leaving the page saves what the composer holds; a destroyed panel writes nothing', async () => {
  const ctx = await draftRig();
  box(ctx).value = 'typed with no input event';
  ctx.window.dispatchEvent(new ctx.window.Event('pagehide'));
  assert.deepEqual(savedTexts(ctx), { [CHAT_A]: 'typed with no input event' });
  const input = box(ctx);
  ctx.panel.destroy();
  input.value = 'after destroy';
  ctx.window.dispatchEvent(new ctx.window.Event('pagehide'));
  assert.deepEqual(savedTexts(ctx), { [CHAT_A]: 'typed with no input event' });
});

test('sending clears only that chat\'s draft', async () => {
  const ctx = await draftRig({ open: { threadId: CHAT_B } });
  typeIn(ctx, 'for B');
  await goTo(ctx, CHAT_A);
  typeIn(ctx, 'send me');
  await pressSend(ctx);
  assert.equal(ctx.posted[0].body.text, 'send me');
  assert.equal(shown(ctx), '');
  assert.deepEqual(savedTexts(ctx), { [CHAT_B]: 'for B' });
  await goTo(ctx, CHAT_B);
  assert.equal(shown(ctx), 'for B');
});

test('a queued message clears the draft (busy chat)', async () => {
  const ctx = await draftRig({ load: (id) => reply(200, { thread: chatRow(id), messages: [], attachments: [], runLinks: [], inFlight: { messageId: MID } }) });
  typeIn(ctx, 'wait your turn');
  await pressSend(ctx);
  assert.equal(ctx.doc.querySelector('[data-ask-queue-item] .ask-queue-text').textContent, 'wait your turn');
  assert.deepEqual([shown(ctx), savedTexts(ctx), ctx.posted.length], ['', {}, 0]);
});

test('a New chat draft follows the chat it creates; New chat is empty afterwards', async () => {
  await checkRows([
    { name: 'taken: nothing is left under either key', run: async () => {
      const ctx = await draftRig({ open: { threadId: null } });
      typeIn(ctx, 'first message');
      await pressSend(ctx);
      assert.deepEqual([shown(ctx), savedTexts(ctx)], ['', {}]);
      await newChat(ctx);
      assert.equal(shown(ctx), '');
    } },
    { name: 'refused after the create: the text and file stay under the new chat', run: async () => {
      const ctx = await draftRig({ open: { threadId: null }, messages: () => reply(429, { error: 'too many turns' }) });
      typeIn(ctx, 'first message');
      await attachFile(ctx, 'a.md');
      await pressSend(ctx);
      assert.equal(ctx.doc.querySelector('.ask-composer-msg').textContent, 'too many turns');
      assert.deepEqual([shown(ctx), savedTexts(ctx)], ['first message', { [TID]: 'first message' }]);
      await newChat(ctx);
      assert.deepEqual([shown(ctx), fileNames(ctx)], ['', []]);
      await goTo(ctx, TID);
      assert.deepEqual([shown(ctx), fileNames(ctx)], ['first message', ['a.md']]);
    } },
  ]);
});

test('a switch while the chat is created keeps the draft in New chat', async () => {
  const create = holding('POST', '/api/ask/threads');
  const ctx = await draftRig({ open: { threadId: null }, hold: create.hold });
  typeIn(ctx, 'first message');
  await pressSend(ctx);
  await goTo(ctx, CHAT_A);
  typeIn(ctx, 'for A');
  create.open();
  await idle(ctx);
  assert.equal(ctx.posted.length, 0, 'nothing was sent');
  assert.deepEqual([shown(ctx), savedTexts(ctx)], ['for A', { new: 'first message', [CHAT_A]: 'for A' }]);
  await newChat(ctx);
  assert.equal(shown(ctx), 'first message');
});

const POST_A = `/api/ask/threads/${CHAT_A}/messages`;

test('a switch during the send does not keep the sent text as that chat\'s draft', async () => {
  await checkRows([
    { name: 'the next chat has loaded', run: async () => {
      const post = holding('POST', POST_A);
      const ctx = await draftRig({ hold: post.hold });
      typeIn(ctx, 'send me');
      await pressSend(ctx);
      await goTo(ctx, CHAT_B);
      typeIn(ctx, 'for B');
      post.open();
      await idle(ctx);
      assert.deepEqual([shown(ctx), savedTexts(ctx)], ['for B', { [CHAT_B]: 'for B' }]);
      await goTo(ctx, CHAT_A);
      assert.equal(shown(ctx), '');
    } },
    { name: 'the user switched while the 202 body was read', run: async () => {
      const body = gate();
      const ctx = await draftRig({ messages: () => ({ ok: true, status: 202, json: async () => { await body.wait; return { userMessageId: 'askm_u0000001', assistantMessageId: MID }; } }) });
      typeIn(ctx, 'send me');
      await pressSend(ctx);
      await goTo(ctx, CHAT_B);
      typeIn(ctx, 'for B');
      body.open();
      await idle(ctx);
      assert.deepEqual([shown(ctx), savedTexts(ctx)], ['for B', { [CHAT_B]: 'for B' }]);
    } },
    { name: 'left and came back before the answer: the composer clears, its quote too', run: async () => {
      const post = holding('POST', POST_A);
      const ctx = await draftRig({ hold: post.hold });
      ctx.panel.setQuote({ text: 'quoted' });
      await attachFile(ctx, 'a.md');
      typeIn(ctx, 'send me');
      await pressSend(ctx);
      await goTo(ctx, CHAT_B);
      await goTo(ctx, CHAT_A);
      assert.equal(shown(ctx), 'send me', 'still unanswered');
      post.open();
      await idle(ctx);
      assert.deepEqual([shown(ctx), quoteShown(ctx), fileNames(ctx), savedTexts(ctx)], ['', null, [], {}]);
      await goTo(ctx, CHAT_B);
      await goTo(ctx, CHAT_A);
      assert.equal(shown(ctx), '');
    } },
    { name: 'a resync reloaded the chat before the answer: the composer clears', run: async () => {
      const post = holding('POST', POST_A);
      const ctx = await draftRig({ hold: post.hold });
      typeIn(ctx, 'send me');
      await pressSend(ctx);
      ctx.panel.onHello([]);
      await idle(ctx);
      post.open();
      await idle(ctx);
      assert.deepEqual([shown(ctx), savedTexts(ctx)], ['', {}]);
    } },
    { name: 'a refusal leaves the sent chat its draft', run: async () => {
      const post = holding('POST', POST_A);
      const ctx = await draftRig({ hold: post.hold, messages: () => reply(429, { error: 'too many turns' }) });
      typeIn(ctx, 'send me');
      await pressSend(ctx);
      await goTo(ctx, CHAT_B);
      post.open();
      await idle(ctx);
      assert.deepEqual([shown(ctx), savedTexts(ctx)], ['', { [CHAT_A]: 'send me' }]);
    } },
  ]);
});

test('a 202 and an echo that land while the next chat is still loading leave the incoming chat\'s draft intact, and drop the sent chat\'s record', async () => {
  await checkRows(['echo then 202', '202 alone'].map((name) => ({ name, run: async () => {
    const post = holding('POST', POST_A);
    const loadB = holding('GET', `/api/ask/threads/${CHAT_B}`);
    let holdB = false;
    const ctx = await draftRig({ open: { threadId: CHAT_B }, hold: (m, u) => post.hold(m, u) || (holdB ? loadB.hold(m, u) : undefined) });
    typeIn(ctx, 'for B');
    await attachFile(ctx, 'b.md');
    ctx.panel.setQuote({ text: 'B quote' });
    await goTo(ctx, CHAT_A);
    typeIn(ctx, 'send me');
    await pressSend(ctx);
    holdB = true;
    await goTo(ctx, CHAT_B);
    const incoming = () => [shown(ctx), fileNames(ctx), quoteShown(ctx)];
    assert.deepEqual(incoming(), ['for B', ['b.md'], 'B quote'], 'B\'s draft shows before its load answers');
    if (name === 'echo then 202') {
      const { sendId } = JSON.parse(ctx.fetchCalls.find((c) => c.url === POST_A).opts.body);
      ctx.panel.pushServerFrame({ type: 'ask-message', threadId: CHAT_A, sendId, message: { id: 'askm_u0000001', threadId: CHAT_A, seq: 1, role: 'user', text: 'send me', blocks: [], status: null, createdAt: 't' } });
      ctx.flush();
      assert.deepEqual(incoming(), ['for B', ['b.md'], 'B quote'], 'the echo');
      assert.deepEqual(savedTexts(ctx), { [CHAT_B]: 'for B' }, 'the echo settled A');
    }
    post.open();
    await idle(ctx);
    assert.deepEqual(incoming(), ['for B', ['b.md'], 'B quote'], 'the 202');
    assert.deepEqual(savedTexts(ctx), { [CHAT_B]: 'for B' });
    loadB.open();
    await idle(ctx);
    assert.deepEqual(incoming(), ['for B', ['b.md'], 'B quote'], 'B loaded');
  } })));
});

test('text typed into the sent chat after the switch is kept', async () => {
  const post = holding('POST', POST_A);
  const ctx = await draftRig({ hold: post.hold });
  typeIn(ctx, 'send me');
  await pressSend(ctx);
  await goTo(ctx, CHAT_B);
  await goTo(ctx, CHAT_A);
  typeIn(ctx, 'and the next one');
  await goTo(ctx, CHAT_B);
  post.open();
  await idle(ctx);
  assert.deepEqual(savedTexts(ctx), { [CHAT_A]: 'and the next one' });
  await goTo(ctx, CHAT_A);
  assert.equal(shown(ctx), 'and the next one');
});

test('a "turn in flight" refusal that lands while the next chat loads queues for the sender and leaves the incoming draft', async () => {
  const post = holding('POST', POST_A);
  const loadB = holding('GET', `/api/ask/threads/${CHAT_B}`);
  let holdB = false;
  const ctx = await draftRig({ open: { threadId: CHAT_B }, messages: () => reply(409, { error: 'turn in flight' }), hold: (m, u) => post.hold(m, u) || (holdB ? loadB.hold(m, u) : undefined) });
  typeIn(ctx, 'for B');
  await goTo(ctx, CHAT_A);
  typeIn(ctx, 'send me');
  await pressSend(ctx);
  holdB = true;
  await goTo(ctx, CHAT_B);
  post.open();
  await idle(ctx);
  assert.deepEqual([shown(ctx), savedTexts(ctx)], ['for B', { [CHAT_B]: 'for B' }], 'A\'s message is queued, not a draft too');
  loadB.open();
  await idle(ctx);
  assert.equal(shown(ctx), 'for B');
});

test('a switch while an add-on decides: the incoming chat keeps its draft and gets nothing sent', async (t) => {
  t.after(() => _resetChatExtensions());
  await checkRows([true, false].map((answer) => ({ name: answer ? 'the add-on takes it' : 'it does not', run: async () => {
    _resetChatExtensions();
    const decide = gate();
    registerComposerAddon({ id: 'slow', mount: () => ({ beforeSend: async () => { await decide.wait; return answer; } }) });
    const ctx = await draftRig({ open: { threadId: CHAT_B } });
    typeIn(ctx, 'for B');
    await goTo(ctx, CHAT_A);
    typeIn(ctx, 'for A');
    await pressSend(ctx);
    await goTo(ctx, CHAT_B);
    decide.open();
    await idle(ctx);
    assert.equal(ctx.posted.length, 0);
    assert.equal(shown(ctx), 'for B');
    assert.deepEqual(savedTexts(ctx), answer ? { [CHAT_B]: 'for B' } : { [CHAT_A]: 'for A', [CHAT_B]: 'for B' });
  } })));
});

test('an add-on that takes the send, a voice transcript and sendQuoted update the stored draft', async (t) => {
  t.after(() => _resetChatExtensions());
  const reloaded = async (ctx) => shown(await draftRig({ storage: ctx.storage }));
  await checkRows([
    { name: 'an add-on took it', run: async () => {
      _resetChatExtensions();
      registerComposerAddon({ id: 'take', mount: () => ({ beforeSend: () => true }) });
      const ctx = await draftRig();
      typeIn(ctx, 'a direction');
      await pressSend(ctx);
      assert.deepEqual([shown(ctx), savedTexts(ctx), await reloaded(ctx)], ['', {}, '']);
      _resetChatExtensions();
    } },
    { name: 'a voice transcript', run: async () => {
      let hooks = null;
      const ctx = await draftRig({ deps: { createVoice: (h) => { hooks = h; return { active: () => false, start() {}, stop() {}, preload() {}, destroy() {} }; } } });
      ctx.doc.querySelector('[data-ask-mic]').click();
      hooks.onTranscript('spoken words', { autoSend: false });
      assert.equal(await reloaded(ctx), 'spoken words');
    } },
    { name: 'sendQuoted over a draft', run: async () => {
      const ctx = await draftRig();
      typeIn(ctx, 'my draft');
      ctx.panel.sendQuoted({ quote: { text: 'q' }, text: 'go deeper' });
      assert.equal(await reloaded(ctx), 'my draft\ngo deeper');
    } },
    { name: 'sendQuoted into an empty composer, refused', run: async () => {
      const ctx = await draftRig({ messages: () => reply(429, { error: 'no' }) });
      ctx.panel.sendQuoted({ quote: { text: 'q' }, text: 'go deeper' });
      await idle(ctx);
      assert.equal(await reloaded(ctx), 'go deeper');
    } },
  ]);
});

test('a first open adds what was written to the hidden composer to the stored draft of the chat that opens', async () => {
  await checkRows([
    { name: 'New chat', open: undefined, key: 'new' },
    { name: 'a stored chat', open: { threadId: CHAT_A }, key: CHAT_A },
  ].map(({ name, open, key: owner }) => ({ name, run: async () => {
    const before = await draftRig({ open: { threadId: owner === 'new' ? null : owner } });
    typeIn(before, 'typed before the reload');
    const ctx = makePanel({ storage: before.storage, fetchHandler: (url) => (url === `/api/ask/threads/${CHAT_A}`
      ? reply(200, { thread: chatRow(CHAT_A), messages: [], attachments: [], runLinks: [], inFlight: null }) : reply(200)) });
    ctx.panel.appendToComposer('from a page');
    ctx.panel.open(open);
    await idle(ctx);
    const both = 'typed before the reload\nfrom a page';
    assert.equal(shown(ctx), both);
    assert.deepEqual(savedTexts(ctx), { [owner]: both });
  } })));
});

test('a first open with only a file added before it keeps the stored text', async () => {
  const before = await draftRig({ open: { threadId: null } });
  typeIn(before, 'typed before the reload');
  const ctx = makePanel({ storage: before.storage, fetchHandler: () => reply(200) });
  await attachFile(ctx, 'early.md');
  ctx.panel.open();
  await idle(ctx);
  assert.deepEqual([shown(ctx), fileNames(ctx)], ['typed before the reload', ['early.md']]);
  assert.deepEqual(savedTexts(ctx), { new: 'typed before the reload' });
});

test('text typed while the next chat loads stays that chat\'s draft when its load fails', async () => {
  let fails = true;
  const loadB = holding('GET', `/api/ask/threads/${CHAT_B}`);
  const ctx = await draftRig({ hold: loadB.hold, load: (id) => {
    if (id !== CHAT_B || !fails) return null;
    fails = false;
    return reply(500);
  } });
  typeIn(ctx, 'for A');
  await goTo(ctx, CHAT_B);
  typeIn(ctx, 'written under B');
  loadB.open();
  await idle(ctx);
  assert.equal(shown(ctx), 'for A', 'A never shows what was typed for B');
  assert.deepEqual(savedTexts(ctx), { [CHAT_A]: 'for A', [CHAT_B]: 'written under B' });
  await goTo(ctx, CHAT_B);
  assert.equal(shown(ctx), 'written under B');
});

test('a failed switch gives the draft back', async () => {
  await checkRows([
    { name: 'a 500', run: async () => reply(500) },
    { name: 'offline', run: async () => { throw new TypeError('Failed to fetch'); } },
  ].map(({ name, run: fail }) => ({ name, run: async () => {
    const ctx = await draftRig({ load: (id) => (id === CHAT_B ? fail() : null) });
    typeIn(ctx, 'for A');
    await goTo(ctx, CHAT_B);
    assert.equal(shown(ctx), 'for A');
    assert.deepEqual(savedTexts(ctx), { [CHAT_A]: 'for A' });
  } })));
});

test('a resync keeps what is typed', async () => {
  const ctx = await draftRig();
  typeIn(ctx, 'half a thought');
  await attachFile(ctx, 'a.md');
  const loads = () => ctx.fetchCalls.filter((c) => c.url === `/api/ask/threads/${CHAT_A}`).length;
  const before = loads();
  ctx.panel.onHello([]);
  await idle(ctx);
  assert.equal(loads(), before + 1);
  assert.deepEqual([shown(ctx), fileNames(ctx)], ['half a thought', ['a.md']]);
});

test('switching during a history walk keeps the real draft', async () => {
  const sent = { id: 'askm_u0000001', threadId: CHAT_A, seq: 1, role: 'user', text: 'earlier message', blocks: [], status: null, createdAt: 't' };
  const ctx = await draftRig({ load: (id) => (id === CHAT_A ? reply(200, { thread: chatRow(id), messages: [sent], attachments: [], runLinks: [], inFlight: null }) : null) });
  typeIn(ctx, 'real draft');
  const walk = () => { box(ctx).selectionStart = box(ctx).selectionEnd = 0; key(ctx.window, box(ctx), 'ArrowUp'); };
  walk();
  assert.equal(shown(ctx), 'earlier message');
  assert.deepEqual(savedTexts(ctx), { [CHAT_A]: 'real draft' }, 'the walked message is never saved');
  await goTo(ctx, CHAT_B);
  await goTo(ctx, CHAT_A);
  assert.equal(shown(ctx), 'real draft');
  walk();
  assert.equal(shown(ctx), 'earlier message', 'a walk starts over');
});

test('a history walk never leaves a stale draft behind', async () => {
  const sent = { id: 'askm_u0000001', threadId: CHAT_A, seq: 1, role: 'user', text: 'earlier message', blocks: [], status: null, createdAt: 't' };
  const load = (id) => (id === CHAT_A ? reply(200, { thread: chatRow(id), messages: [sent], attachments: [], runLinks: [], inFlight: null }) : null);
  const walking = async (o = {}) => {
    const ctx = await draftRig({ load, ...o });
    typeIn(ctx, 'real draft');
    box(ctx).selectionStart = box(ctx).selectionEnd = 0;
    key(ctx.window, box(ctx), 'ArrowUp');
    assert.equal(shown(ctx), 'earlier message');
    return ctx;
  };
  await checkRows([
    { name: 'the walked message is sent: the composer and the draft are empty', run: async () => {
      const ctx = await walking();
      await pressSend(ctx);
      assert.deepEqual([shown(ctx), savedTexts(ctx)], ['', {}]);
    } },
    { name: 'an append ends the walk: what shows is the draft', run: async () => {
      const ctx = await walking();
      ctx.panel.appendToComposer('and this');
      assert.deepEqual(savedTexts(ctx), { [CHAT_A]: 'earlier message\nand this' });
      await goTo(ctx, CHAT_B);
      await goTo(ctx, CHAT_A);
      assert.equal(shown(ctx), 'earlier message\nand this');
    } },
    { name: 'no walk starts while the next chat loads', run: async () => {
      const loadB = holding('GET', `/api/ask/threads/${CHAT_B}`);
      const ctx = await draftRig({ load, hold: loadB.hold });
      await goTo(ctx, CHAT_B);
      assert.equal(key(ctx.window, box(ctx), 'ArrowUp').defaultPrevented, false);
      assert.equal(shown(ctx), '', 'the chat being left lends B none of its messages');
    } },
  ]);
});

test('the next chat\'s empty composer is not offered the suggestion of the chat being left', async () => {
  const loadB = holding('GET', `/api/ask/threads/${CHAT_B}`);
  const ctx = await draftRig({ hold: loadB.hold });
  for (const f of stampFrames([
    { type: 'ask-start', userMessageId: 'askm_u0000001', model: 'm', effort: 'high', startedAt: 't' },
    { type: 'ask-done', text: 'Done.', blocks: [], usage: null, costUsd: 0, durationMs: 1, model: 'm', status: 'done' },
  ], { threadId: CHAT_A, messageId: MID })) ctx.panel.pushServerFrame(f);
  ctx.panel.pushServerFrame({ type: 'ask-suggestion', threadId: CHAT_A, messageId: MID, text: 'Open a PR' });
  ctx.flush();
  assert.equal(box(ctx).placeholder, 'Open a PR', 'precondition');
  await goTo(ctx, CHAT_B);
  assert.notEqual(box(ctx).placeholder, 'Open a PR');
  assert.equal(key(ctx.window, box(ctx), 'Tab').defaultPrevented, false);
  assert.deepEqual([shown(ctx), savedTexts(ctx)], ['', {}]);
});

test('a file still being read when the chat changes lands in the draft it was added to', async () => {
  const read = gate();
  const ctx = await draftRig({ open: { threadId: CHAT_B } });
  await attachFile(ctx, 'b.md');
  await goTo(ctx, CHAT_A);
  await attachFile(ctx, 'first.md');
  const slow = mkFile(ctx, 'slow.md', 'x');
  Object.defineProperty(slow, 'arrayBuffer', { value: () => read.wait.then(() => new Uint8Array([1]).buffer) });
  injectFiles(ctx, [slow, mkFile(ctx, 'after.md', 'y')]);
  await goTo(ctx, CHAT_B);
  read.open();
  await idle(ctx);
  assert.deepEqual(fileNames(ctx), ['b.md']);
  await goTo(ctx, CHAT_A);
  assert.deepEqual(fileNames(ctx), ['first.md', 'slow.md', 'after.md']);
});

test('a file still being read when its chat is deleted leaves no draft behind', async () => {
  await checkRows([
    { name: 'the chat on screen is deleted', frame: { type: 'ask-history-cleared', threadIds: [CHAT_A] }, then: null, left: {} },
    { name: 'a chat that is not on screen is deleted', frame: { type: 'ask-history-cleared', threadIds: [CHAT_A] }, then: CHAT_B, left: {} },
    { name: 'every chat is cleared', frame: { type: 'ask-history-cleared' }, then: CHAT_B, left: {} },
  ].map(({ name, frame, then, left }) => ({ name, run: async () => {
    const read = gate();
    const ctx = await draftRig();
    const slow = mkFile(ctx, 'slow.md', 'x');
    Object.defineProperty(slow, 'arrayBuffer', { value: () => read.wait.then(() => new Uint8Array([1]).buffer) });
    injectFiles(ctx, [slow]);
    if (then) await goTo(ctx, then);
    ctx.panel.pushServerFrame(frame);
    await idle(ctx);
    read.open();
    await idle(ctx);
    assert.deepEqual([fileNames(ctx), savedTexts(ctx)], [[], left]);
  } })));
});

test('clearing every chat keeps a file New chat is still reading', async () => {
  const read = gate();
  const ctx = await draftRig({ open: { threadId: null } });
  const slow = mkFile(ctx, 'slow.md', 'x');
  Object.defineProperty(slow, 'arrayBuffer', { value: () => read.wait.then(() => new Uint8Array([1]).buffer) });
  injectFiles(ctx, [slow]);
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared' });
  await idle(ctx);
  read.open();
  await idle(ctx);
  assert.deepEqual(fileNames(ctx), ['slow.md']);
});

test('sendQuoted waiting on a loading chat sends nothing once the person has moved on', async () => {
  const loadB = holding('GET', `/api/ask/threads/${CHAT_B}`);
  const ctx = await draftRig({ hold: loadB.hold });
  typeIn(ctx, 'for A');
  await goTo(ctx, CHAT_B);
  ctx.panel.sendQuoted({ quote: { text: 'q' }, text: 'go deeper' });
  await goTo(ctx, CHAT_A);
  loadB.open();
  await idle(ctx);
  assert.equal(ctx.posted.length, 0, 'A\'s draft is never sent for the person');
  assert.equal(shown(ctx), 'for A');
  await goTo(ctx, CHAT_B);
  assert.deepEqual([shown(ctx), quoteShown(ctx)], ['go deeper', 'q']);
});

test('a throwing storage still switches drafts', async () => {
  const deny = () => { throw new Error('denied'); };
  const ctx = await draftRig({ storage: { getItem: deny, setItem: deny, removeItem: deny } });
  typeIn(ctx, 'for A');
  await goTo(ctx, CHAT_B);
  assert.equal(shown(ctx), '');
  typeIn(ctx, 'for B');
  await goTo(ctx, CHAT_A);
  assert.equal(shown(ctx), 'for A');
});

test('ask-panel-composer: two different files with one name both ride the message', async () => {
  const bodies = [];
  const calls = {
    messages: (url, opts) => { bodies.push(JSON.parse(opts.body)); return { ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID }) }; },
  };
  const ctx = makePanel({ fetchHandler: apiHandler(calls), getPageContext: () => ({ view: 'new' }) });
  ctx.panel.open();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'one', 1000)]);
  await ctx.tick(); await ctx.tick();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'two!', 2000)]);
  await ctx.tick(); await ctx.tick();
  assert.equal(ctx.doc.querySelectorAll('.ask-chip').length, 2);
  ctx.doc.querySelector('textarea.ask-input').value = 'go';
  ctx.doc.querySelector('[data-ask-send]').click();
  await ctx.tick(); await ctx.tick(); await ctx.tick();
  assert.deepEqual(bodies[0].attachments.map((a) => [a.name, a.dataBase64]),
    [['notes.md', Buffer.from('one').toString('base64')], ['notes-2.md', Buffer.from('two!').toString('base64')]]);
});

function bodiesRig() {
  const bodies = [];
  const calls = { messages: (url, opts) => { bodies.push(JSON.parse(opts.body)); return { ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', assistantMessageId: MID }) }; } };
  const ctx = makePanel({ fetchHandler: apiHandler(calls) });
  ctx.panel.open();
  return { ctx, bodies };
}
const send = async (ctx, text = 'go') => {
  ctx.doc.querySelector('textarea.ask-input').value = text;
  ctx.doc.querySelector('[data-ask-send]').click();
  for (let i = 0; i < 4; i += 1) await ctx.tick();
};

test('two files of one name get their own chip names, remove labels and thumbnail alt text, and are sent under them', async () => {
  const { ctx, bodies } = bodiesRig();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'a', 1)]);
  await ctx.tick(); await ctx.tick();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'b', 2)]);
  await ctx.tick(); await ctx.tick();
  const png = (t) => new ctx.window.File(['not really a png'], 'shot.png', { type: 'image/png', lastModified: t });
  injectFiles(ctx, [png(1)]);
  await ctx.tick(); await ctx.tick();
  injectFiles(ctx, [png(2)]);
  await ctx.tick(); await ctx.tick();
  assert.deepEqual(fileNames(ctx), ['notes.md', 'notes-2.md', 'shot.png', 'shot-2.png']);
  const labels = [...ctx.doc.querySelectorAll('.ask-composer .ask-chip-x')].map((x) => x.getAttribute('aria-label'));
  assert.deepEqual(labels, ['Remove notes.md', 'Remove notes-2.md', 'Remove shot.png', 'Remove shot-2.png']);
  assert.deepEqual([...ctx.doc.querySelectorAll('.ask-composer img.ask-chip-thumb')].map((i) => i.alt), ['shot.png', 'shot-2.png']);
  await send(ctx);
  assert.deepEqual(bodies[0].attachments.map((a) => a.name), ['notes.md', 'notes-2.md', 'shot.png', 'shot-2.png']);
});

test('removing a chip keeps the other chips\' names', async () => {
  const { ctx } = bodiesRig();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'a', 1)]);
  await ctx.tick(); await ctx.tick();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'b', 2)]);
  await ctx.tick(); await ctx.tick();
  ctx.doc.querySelector('.ask-composer .ask-chip-x').click();
  assert.deepEqual(fileNames(ctx), ['notes-2.md']);
});

test('a file picked again after an edit replaces its earlier chip', async () => {
  const { ctx, bodies } = bodiesRig();
  const old = mkFile(ctx, 'notes.md', 'old', 1);
  injectFiles(ctx, [old]);
  await ctx.tick(); await ctx.tick();
  Object.defineProperty(old, 'slice', { value: () => ({ arrayBuffer: () => Promise.reject(new Error('NotReadableError')) }), configurable: true });
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'new', 2)]);
  for (let i = 0; i < 4; i += 1) await ctx.tick();
  assert.deepEqual(fileNames(ctx), ['notes.md']);
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'b', 3)]);
  for (let i = 0; i < 4; i += 1) await ctx.tick();
  assert.deepEqual(fileNames(ctx), ['notes.md', 'notes-2.md']);
  await send(ctx);
  assert.deepEqual(bodies[0].attachments, [
    { name: 'notes.md', dataBase64: Buffer.from('new').toString('base64') },
    { name: 'notes-2.md', dataBase64: Buffer.from('b').toString('base64') }]);
});

test('a kept draft restores its chips under the same names', async () => {
  const ctx = await draftRig();
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'a', 1)]); await idle(ctx);
  injectFiles(ctx, [mkFile(ctx, 'notes.md', 'b', 2)]); await idle(ctx);
  assert.deepEqual(fileNames(ctx), ['notes.md', 'notes-2.md']);
  await goTo(ctx, CHAT_B);
  await goTo(ctx, CHAT_A);
  assert.deepEqual(fileNames(ctx), ['notes.md', 'notes-2.md']);
});
