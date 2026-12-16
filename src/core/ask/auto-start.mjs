// src/core/ask/auto-start.mjs — chat flow C5 (docs/chat.md): the starter. "Worca presses Start" on a card the chat
// proposed in the person's own turn: the same stored card, the same doors a click uses (POST /api/run's handler and the
// sequence card's door), as the person (D2). `verdict` is C2's verdict with this chat's starts of the last hour;
// `start` calls the door. Every dep is injected (ui/server.mjs builds them); this module reads no store itself.
import { runBodyFromCard } from '../../shared/run-card-body.mjs';
import { RUN_START_LIMITS, runStartVerdict } from '../../shared/chat-run-start.mjs';
import { SEQUENCE_CARD_TYPE } from './sequence-proposal.mjs';

const HOUR_MS = 3_600_000;
const REFUSED = 'Not started by itself: ';
/** The sequence door's lock (ui/routes/runs/run-sequences.mjs): another start of the card is under way. */
const SEQUENCE_LOCK = 'This card is being started.';
const FILE_GONE = 'An attached file is no longer in this chat.';
const TOO_LONG = 'it took too long';
const TIMED_OUT = Symbol('timed out');

const errText = (err) => (err && err.message ? String(err.message) : String(err));

/**
 * The requirements a run card carries when the person starts it (the browser's requirementsForCard,
 * ui/public/ask-panel.mjs, on stored rows): the `seq` of each `feature` block of the nearest user row above the card's
 * reply, without duplicates. A row a voice merge replaced (`supersededBy`) is not shown, so it is skipped. Pure; the
 * requirements flag is the caller's (the browser checks it first). → Array<{ seq }>
 */
export function cardRequirements(messages, cardId) {
  if (cardId == null || !Array.isArray(messages)) return [];
  const rows = messages.filter((r) => !(r && r.supersededBy));
  const at = rows.findIndex((r) => r && Array.isArray(r.blocks) && r.blocks.some((b) => b && b.kind === 'card' && b.id === cardId));
  for (let i = at - 1; i >= 0; i -= 1) {
    if (!rows[i] || rows[i].role !== 'user') continue;
    const blocks = Array.isArray(rows[i].blocks) ? rows[i].blocks : [];
    const seqs = [...new Set(blocks.filter((b) => b && b.kind === 'feature' && Number.isInteger(b.seq)).map((b) => b.seq))];
    return seqs.map((seq) => ({ seq }));
  }
  return [];
}

/** The door's answer, or TIMED_OUT once `ms` passed (the door keeps going: a late 2xx flips the card itself, C4). A door
 *  that throws at once rejects. The timer never outlives the answer. */
function within(call, ms) {
  let timer = null;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
  const door = new Promise((resolve) => resolve(call()));
  return Promise.race([door, late]).finally(() => clearTimeout(timer));
}

/**
 * @param {{ startRun: ({ body, viewer, extrasFiles }) => Promise<{ status: number, body: any }>,
 *   startSequence: ({ threadId, cardId, actor, actorSource }) => Promise<{ status: number, body: any }>,
 *   patchCard: (threadId, cardId, patch) => object | null,  // flipCard; null: the block is not stored
 *   findCard: (threadId, cardId) => object | null,          // the stored block, re-read
 *   attachmentFiles: (threadId, ids) => Array<{ id, name, path }> | null,   // null: one is gone
 *   requirementsOf: (threadId, cardId) => Array<{ seq: number }>,
 *   now?: () => number }} deps
 * @returns {{ verdict: (a: { threadId, card, input?, mode, origin, channel?, readOutside?, tries? }) => object,
 *   start: (a: { threadId, cardId, tool?, card, viewer?, actor?, actorSource?, signal? }) => Promise<{ started: boolean, code?: string }> }}
 */
export function createAutoStarter(deps = {}) {
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  /** threadId → the times of this chat's tries in the last hour. In memory: a restart forgets it (a rate limit). */
  const tried = new Map();

  function lastHour(threadId) {
    const t = now();
    const kept = (tried.get(threadId) || []).filter((at) => t - at < HOUR_MS);
    if (kept.length) tried.set(threadId, kept); else tried.delete(threadId);
    return kept;
  }

  /** C2's verdict. Synchronous: a `now` is counted at once, before any start is awaited, since the proposals of one
   *  reply are handled side by side. */
  function verdict({ threadId, card, input, mode, origin, channel = false, readOutside = false, tries = 0 } = {}) {
    const hour = lastHour(threadId);
    const confirm = input && typeof input === 'object' ? input.confirm : undefined;
    const v = runStartVerdict({ mode, origin, channel, confirm, card, readOutside, tries, triesThisHour: hour.length });
    if (v.start === 'now') tried.set(threadId, [...hour, now()]);
    return v;
  }

  const patch = (threadId, cardId, p) => { try { deps.patchCard(threadId, cardId, p); } catch { /* nothing more to write */ } };
  const stillProposed = (threadId, cardId) => {
    try { const found = deps.findCard(threadId, cardId); return Boolean(found && found.block && found.block.state === 'proposed'); } catch { return false; }
  };
  /** C4's refusal: the card keeps the door's sentence, only while it is still proposed. A click or a Decline that won the
   *  race (or the sequence door's lock, `lost`) leaves the rest to the winner: then only `starting` is cleared. */
  function refuse(threadId, cardId, error, { lost = false } = {}) {
    if (!lost && stillProposed(threadId, cardId)) patch(threadId, cardId, { starting: null, held: { code: 'refused', why: `${REFUSED}${error}` } });
    else patch(threadId, cardId, { starting: null });
    return { started: false, code: 'refused' };
  }

  /** Start a stored card by itself. Never throws; never resends with a consent (syncPolicy, confirmAttachedRunning,
   *  allowUnguardedEngine are the person's); every path that does not end started clears `starting`. */
  async function start({ threadId, cardId, card, viewer = null, actor = null, actorSource = null, signal = null } = {}) {
    try {
      if (signal && signal.aborted) { patch(threadId, cardId, { starting: null }); return { started: false, code: 'stopped' }; }
      const c = card && typeof card === 'object' ? card : {};
      const sequence = c.type === SEQUENCE_CARD_TYPE;
      let call;
      if (sequence) call = () => deps.startSequence({ threadId, cardId, actor, actorSource });
      else {
        const body = runBodyFromCard(c, { threadId, cardId });
        if (!body) { patch(threadId, cardId, { starting: null }); return { started: false, code: 'needs' }; }
        // What a click adds (ui/public/chat/run-proposal-card.mjs), from the server's own data.
        const ids = Array.isArray(c.attachments) ? c.attachments.filter((a) => a && a.id).map((a) => a.id) : [];
        let extrasFiles = null;
        if (ids.length) {
          const files = deps.attachmentFiles(threadId, ids);
          if (!Array.isArray(files)) return refuse(threadId, cardId, FILE_GONE);
          extrasFiles = files;
        }
        if (!c.source) {
          const reqs = deps.requirementsOf(threadId, cardId);
          if (Array.isArray(reqs) && reqs.length) body.requirements = reqs;
        }
        call = () => deps.startRun({ body, viewer, extrasFiles });
      }
      const answer = await within(call, RUN_START_LIMITS.startMs);
      if (answer === TIMED_OUT) return refuse(threadId, cardId, TOO_LONG);
      const status = answer ? answer.status : undefined;
      if (Number.isInteger(status) && status >= 200 && status <= 299) return { started: true };   // the door flipped the card
      const b = answer && answer.body;
      const error = b && typeof b.error === 'string' && b.error ? b.error : `request failed (${status})`;
      return refuse(threadId, cardId, error, { lost: sequence && status === 409 && error === SEQUENCE_LOCK });
    } catch (err) {
      return refuse(threadId, cardId, errText(err));
    }
  }

  return { verdict, start };
}

/**
 * The two turn deps (turn.mjs `startVerdict`, `autoStart`) for one turn, with what the server knows when the turn starts:
 * who started it, the setting (read at each proposal), the chat's channel, whether the chat read outside text before
 * this reply, and the person a start acts as (`actorSource`: the identity source that named them). The reply's own reads
 * come in as `readOutside`.
 */
export function turnStartDeps(starter, { threadId, origin, mode, channel = false, outsideBefore = false, viewer = null, actor = null, actorSource = null } = {}) {
  return {
    startVerdict: (a = {}) => starter.verdict({ ...a, threadId, origin, channel,
      mode: typeof mode === 'function' ? mode() : mode, readOutside: Boolean(a.readOutside) || Boolean(outsideBefore) }),
    autoStart: (a = {}) => starter.start({ ...a, threadId, viewer, actor, actorSource }),
  };
}
