// ui/routes/chat/widgets.mjs — feature "chat" (docs/chat.md): a chat's widget column (plan 01 C7, README S8). GET reads
// the column; POST folds or hides one widget; POST …/groups/:key folds or opens a run group (chat flow C11); POST
// …/buttons/:buttonId/press posts a button's proposal card (C10, S11), and starts it when C2 says so (chat flow C5); a
// press of a button whose card already spent the same proposal opens that card (chat flow D20).
// The owner check is the thread middleware's in ui/server.mjs. Every change, and only a change, sends
// `{ type: 'ask-widgets', threadId, rev }`: no payload, the page reads the column again.
import { getThread as askGetThread, findCard as askFindCard, listMessages as askListMessages, newAskId } from '../../../src/core/ask/store.mjs';
import { checkThreadProposal } from '../../../src/core/ask/proposal-check.mjs';
import { setPendingCardComments } from '../../../src/core/diff-comments.mjs';
import {
  ChatWidgetsError, GROUP_KEY_RE, readWidgetDoc, setWidgetFolded, setWidgetHidden, setGroupFolded, holdButton, setHoldState,
} from '../../../src/core/chat-widgets/store.mjs';
import { postPressRows, openCardsOfButton, spentCardOfButton } from '../../../src/core/chat-widgets/holds.mjs';
import { WIDGET_ID_RE } from '../../../src/shared/chat-widgets/check.mjs';
import { chatReadOutside } from '../../../src/core/ask/outside-runs.mjs';
import { conversationForThread } from '../../../src/core/chat/conversations.mjs';
import { chatPrefs } from '../../../src/core/settings.mjs';
import { actorOf } from '../../../src/core/identity.mjs';
import { askIdParam, askInFlight, askViewer, autoStarter, broadcast, flipCard } from '../../server.mjs';

const BAD_BODY = 'send { folded: true or false } or { hidden: true or false }';
const BAD_GROUP_BODY = 'send { folded: true or false }';
/** The presses being handled, `<thread>/<widget>/<button>`: a second press of the same button answers 409 `pressing`. */
const PRESSING = new Set();
/** The card states that still hold a button (S11); a hold on a card in any other state, or on a card that is gone, is stale. */
const HOLDING_STATES = new Set(['proposed', 'started', 'scheduled']);
/** Older cards of a button that a newer press supersedes (S10); a card Worca is starting is never one of them (C5). */
const SUPERSEDABLE = new Set(['proposed', 'dismissed']);

/** Whether the chat is bound to a chat app's conversation, as startAskTurn reads it; a failed read counts as bound. */
function chatBound(threadId) {
  try { return Boolean(conversationForThread(threadId)); } catch { return true; }
}

/** The thread of the request, or null once a 400 or 404 is answered. */
function threadOf(req, res) {
  const threadId = askIdParam(res, req.params.id, 'thread');
  if (!threadId) return null;
  if (!askGetThread(threadId)) { res.status(404).json({ error: 'thread not found' }); return null; }
  return threadId;
}

/** `{ folded: boolean }` or `{ hidden: boolean }`, exactly; else null. */
function changeOf(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || (keys[0] !== 'folded' && keys[0] !== 'hidden') || typeof body[keys[0]] !== 'boolean') return null;
  return { key: keys[0], value: body[keys[0]] };
}

export function register(app) {
app.get('/api/ask/threads/:id/widgets', (req, res) => {
  const threadId = threadOf(req, res);
  if (!threadId) return;
  const doc = readWidgetDoc(threadId);
  res.json({
    rev: doc.rev, widgets: doc.widgets, folded: doc.folded, hidden: doc.hidden.map((h) => h.id), holds: doc.holds,
    groupFold: doc.groupFold, writers: doc.writers,
  });
});

app.post('/api/ask/threads/:id/widgets/groups/:key', (req, res) => {
  const threadId = threadOf(req, res);
  if (!threadId) return;
  const key = req.params.key;
  if (typeof key !== 'string' || !GROUP_KEY_RE.test(key)) return res.status(400).json({ error: 'invalid group key' });
  const body = req.body;
  const ok = body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 1 && typeof body.folded === 'boolean';
  if (!ok) return res.status(400).json({ error: BAD_GROUP_BODY });
  let out;
  try {
    out = setGroupFolded(threadId, key, body.folded);
  } catch (e) {
    if (e instanceof ChatWidgetsError && e.code === 'NO_THREAD') return res.status(404).json({ error: 'thread not found' });
    throw e;
  }
  if (out.changed) broadcast({ type: 'ask-widgets', threadId, rev: out.doc.rev });
  res.json({ rev: out.doc.rev });
});

app.post('/api/ask/threads/:id/widgets/:widgetId', (req, res) => {
  const threadId = threadOf(req, res);
  if (!threadId) return;
  const widgetId = req.params.widgetId;
  if (typeof widgetId !== 'string' || !WIDGET_ID_RE.test(widgetId)) return res.status(400).json({ error: 'invalid widget id' });
  const change = changeOf(req.body);
  if (!change) return res.status(400).json({ error: BAD_BODY });
  let out;
  try {
    out = change.key === 'folded' ? setWidgetFolded(threadId, widgetId, change.value) : setWidgetHidden(threadId, widgetId, change.value);
  } catch (e) {
    if (e instanceof ChatWidgetsError && e.code === 'NO_THREAD') return res.status(404).json({ error: 'thread not found' });
    throw e;
  }
  if (out.error === 'gone') return res.status(409).json({ error: 'gone' });
  if (out.changed) broadcast({ type: 'ask-widgets', threadId, rev: out.doc.rev });
  res.json({ rev: out.doc.rev });
});

app.post('/api/ask/threads/:id/widgets/:widgetId/buttons/:buttonId/press', async (req, res) => {
  const threadId = askIdParam(res, req.params.id, 'thread');
  if (!threadId) return;
  const { widgetId, buttonId } = req.params;
  if (typeof widgetId !== 'string' || !WIDGET_ID_RE.test(widgetId)) return res.status(400).json({ error: 'invalid widget id' });
  if (typeof buttonId !== 'string' || !WIDGET_ID_RE.test(buttonId)) return res.status(400).json({ error: 'invalid button id' });
  if (!askGetThread(threadId)) return res.status(404).json({ error: 'thread not found' });
  const key = `${threadId}/${widgetId}/${buttonId}`;
  if (PRESSING.has(key)) return res.status(409).json({ error: 'pressing' });
  PRESSING.add(key);
  let starts = null;
  try {
    if (askInFlight(threadId)) return res.status(409).json({ error: 'busy' });
    const shown = (doc) => {
      const w = doc.widgets.find((x) => x.id === widgetId);
      return (w && Array.isArray(w.buttons) && w.buttons.find((b) => b && b.id === buttonId)) || null;
    };
    const doc = readWidgetDoc(threadId);
    const button = shown(doc);
    if (!button) return res.status(404).json({ error: 'no such button' });
    const hold = doc.holds[`${widgetId}/${buttonId}`];
    if (hold) {
      // Δ3: a hold whose card is gone, or no longer holds, is cleared and the press goes on as a fresh one.
      let found = null;
      try { found = askFindCard(threadId, hold.card); } catch { found = null; }
      if (found && HOLDING_STATES.has(found.block.state)) return res.json({ cardId: hold.card, open: true });
      setHoldState(threadId, hold.card, null);
    }
    // Chat flow D20: a card of this button that already started, is scheduled or is being started for this same
    // proposal is shown, as a hold's is; nothing is checked or started. A turn that sent the button back (a stale copy of
    // a widget whose button became its run's row) never makes it start a second run.
    const spent = spentCardOfButton(threadId, widgetId, buttonId, button.propose);
    if (spent) return res.json({ cardId: spent, open: true });
    const { tool, input } = button.propose;
    const r = await checkThreadProposal({ threadId, tool, input, cardId: newAskId('card'), viewer: askViewer(req), turn: null });
    if (!r.ok) return res.status(409).json({ error: 'refused', reason: r.errors.join('; ') });
    // From here no await: no turn and no other press can slip in before the hold (D9).
    if (askInFlight(threadId)) return res.status(409).json({ error: 'busy' });
    const nowDoc = readWidgetDoc(threadId);
    const now = shown(nowDoc);
    if (!now) return res.status(404).json({ error: 'no such button' });
    if (JSON.stringify(now.propose) !== JSON.stringify(button.propose)) return res.status(409).json({ error: 'changed' });
    // Chat flow D20 again after the await: an older card of this button may have been started meanwhile.
    const spentNow = spentCardOfButton(threadId, widgetId, buttonId, now.propose);
    if (spentNow) return res.json({ cardId: spentNow, open: true });
    const { cardId } = r;
    // C5 (C11): a button the person's own turn wrote is the person's Start; a button a woken turn wrote posts its card.
    const v = autoStarter.verdict({ threadId, card: r.card, input, mode: chatPrefs().runStart, channel: chatBound(threadId), tries: 0,
      origin: nowDoc.writers && nowDoc.writers[widgetId] === 'person' ? 'press' : 'event',
      readOutside: chatReadOutside(askGetThread(threadId), askListMessages(threadId)) });
    const startNow = v.start === 'now';
    const rows = postPressRows({ threadId, label: button.label, card: r.card, cardId, widgetId, buttonId, propose: now.propose,
      starting: startNow, held: v.start === 'card' && v.why ? { code: v.code, why: v.why } : null });
    if (input && Array.isArray(input.commentIds)) {
      try { setPendingCardComments(cardId, input.commentIds); } catch { /* comment metadata is never worth failing a press for */ }
    }
    const held = holdButton(threadId, widgetId, buttonId, cardId, startNow ? 'starting' : 'waiting');   // C4: no "Waiting for your answer" on a start
    for (const old of openCardsOfButton(threadId, widgetId, buttonId)) {
      if (old.id !== cardId && SUPERSEDABLE.has(old.state) && !old.starting) flipCard(threadId, old.id, { state: 'superseded', supersededBy: cardId });
    }
    broadcast({ type: 'ask-message', threadId, message: rows.user });
    broadcast({ type: 'ask-message', threadId, message: rows.assistant });
    if (held) broadcast({ type: 'ask-widgets', threadId, rev: readWidgetDoc(threadId).rev });
    res.json({ cardId });
    // After the answer and outside the PRESSING lock: the card's own state guards a second start.
    if (startNow) starts = { threadId, cardId, card: r.card, viewer: askViewer(req), actor: actorOf(req) };
  } finally {
    PRESSING.delete(key);
  }
  if (starts) void autoStarter.start(starts);
});
}
