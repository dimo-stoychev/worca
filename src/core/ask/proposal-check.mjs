// checkThreadProposal — a run proposal's check with or without a chat turn (05-1, C1; README S9).
// The chat turn (_onProposal), the check when a widget is written and a widget button's press all call it. It writes
// nothing: the caller adds the card. A turn's own values (scope, gate, time zone, sign-in answer) win over the stored
// thread's; with no turn the stored chat scope gates the target, always.
import { getThread as storeGetThread, listAttachments as storeListAttachments, findCard as storeFindCard, newAskId } from './store.mjs';
import { readWorkspace } from '../workspaces.mjs';
import { validateProposal } from './proposal.mjs';
import { validateRunSequence, SEQUENCE_CARD_TYPE } from './sequence-proposal.mjs';
import { scheduleDefaults as settingsScheduleDefaults } from '../settings.mjs';
import { lookupTask as sourceLookupTask } from './source-deps.mjs';
import { chatScopeOf, scopeRefusalText, targetInScope } from './scope.mjs';
import { effectiveTimeZone } from './schedule-spec.mjs';

/** The tools whose input is a proposal card: a run, and several runs in a row (05-5, C15). events.mjs keeps the same
 *  names for its hook (it imports no proposal module). */
export const PROPOSAL_TOOLS = Object.freeze(['propose_run', 'propose_run_sequence']);

const CARD_ID_RE = /^card_[0-9a-f]{8}$/;
const REPLACEABLE_STATES = new Set(['proposed', 'dismissed']);
const given = (v) => v !== undefined && v !== null && v !== '';

/** C3's words, shared by the parent's check and the MCP child's (tool-deps.mjs replacesCheck). */
export const REPLACES_ERRORS = Object.freeze({
  noTurn: "replaces is only for the chat's own proposals",
  badId: 'replaces must be the id of a proposal card in this chat (card_…)',
  notYours: (id) => `replaces: ${id} is not one of your proposals in this chat`,
  state: (id, state) => `replaces: ${id} is ${state}; propose without replaces`,
});

/** True for a refusal that came from `replaces` (each C3 error starts with the word): the parent then posts its notice
 *  only when the MCP child did not refuse, as for the scope. */
export function replacesRefused(r) {
  return !!r && r.ok === false && !r.outOfScope && Array.isArray(r.errors) && r.errors.length === 1
    && typeof r.errors[0] === 'string' && r.errors[0].startsWith('replaces');
}

/**
 * C3 rows 2 to 4, pure: the error for the input's `replaces`, or null (none given, or a proposed / dismissed run
 * proposal of this chat). `found` is the store's findCard answer for that id on this chat ({ message, block } | null).
 * A typed card other than a run sequence (05-5), a Shaper card (`shape`, `nudge`) and a card a widget button posted
 * (block `from`) are not the chat's. A card Worca is starting (C4 `starting`) reads as starting.
 */
export function replacesError(input, found) {
  const id = input && typeof input === 'object' ? input.replaces : undefined;
  if (!given(id)) return null;
  if (typeof id !== 'string' || !CARD_ID_RE.test(id)) return REPLACES_ERRORS.badId;
  const block = found && found.block;
  const card = block && block.card && typeof block.card === 'object' ? block.card : null;
  if (!card || (card.type && card.type !== SEQUENCE_CARD_TYPE) || card.shape || card.nudge || block.from) return REPLACES_ERRORS.notYours(id);
  // Chat flow C4: a card Worca is starting is not replaced (a cleared starting stays as null).
  if (block.starting) return REPLACES_ERRORS.state(id, 'starting');
  if (!REPLACEABLE_STATES.has(block.state)) return REPLACES_ERRORS.state(id, block.state);
  return null;
}

/**
 * @param {object} [readers]  each defaults to the real one; tests and the turn inject their own
 * @returns {{ checkThreadProposal: Function }}
 */
export function createProposalChecker({
  getThread = storeGetThread,
  listAttachments = storeListAttachments,
  findCard = storeFindCard,
  workspaceMemberKeys = async (id) => [...((await readWorkspace(id))?.projectKeys || [])],
  validate = { propose_run: validateProposal, propose_run_sequence: validateRunSequence },
  scheduleDefaults = settingsScheduleDefaults,
  lookupTask = sourceLookupTask,
  newCardId = () => newAskId('card'),
  now = Date.now,
} = {}) {
  /**
   * @param {{ threadId:string, tool:string, input:object, cardId?:string|null, viewer?:string|null,
   *   turn?:{ scope:object|null, gated:boolean, timeZone:string, claudeAuth?:string|null }|null }} args
   * @returns {Promise<{ok:true, card:object, cardId:string, notes?:string[]}|{ok:false, errors:string[], outOfScope?:true}>}
   */
  async function checkThreadProposal({ threadId, tool, input, cardId = null, viewer = null, turn = null }) {
    if (!PROPOSAL_TOOLS.includes(tool)) return { ok: false, errors: [`unknown proposal tool "${tool}"`] };
    const thread = getThread(threadId);
    if (!thread) return { ok: false, errors: ['chat not found'] };
    const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    // The scope and its gate (turn.mjs before 05-1): a turn's own, else the stored chat's, always gated.
    const scope = turn ? turn.scope || null : chatScopeOf(thread.context);
    const gated = turn ? !!turn.gated : true;
    const key = typeof raw.projectKey === 'string' ? raw.projectKey.trim() : '';
    const ws = typeof raw.workspaceId === 'string' ? raw.workspaceId.trim() : '';
    // noProject: true is never gated (noProject plus a key is validateProposal's tooManyTargets).
    const named = raw.noProject === true ? null : key ? { projectKey: key } : ws ? { workspaceId: ws } : null;
    if (gated && named) {
      let members = [];
      if (scope && scope.workspaceId && named.projectKey) {
        try { members = await workspaceMemberKeys(scope.workspaceId); } catch { members = []; }
      }
      if (!targetInScope(scope, named, members)) return { ok: false, errors: [scopeRefusalText(scope, named)], outOfScope: true };
    }
    // No target named: the scope's key; a gated chat with no scope proposes noProject.
    const inp = named || raw.noProject === true ? raw : scope ? { ...raw, ...scope } : gated ? { ...raw, noProject: true } : raw;
    // C3: replaces is the chat's own turn's alone, and names an open run proposal of this chat.
    if (given(raw.replaces)) {
      if (!turn) return { ok: false, errors: [REPLACES_ERRORS.noTurn] };
      let found = null;
      if (typeof raw.replaces === 'string' && CARD_ID_RE.test(raw.replaces)) {
        try { found = findCard(threadId, raw.replaces); } catch { found = null; }
      }
      const err = replacesError(raw, found);
      if (err) return { ok: false, errors: [err] };
    }
    const id = cardId || newCardId();
    // Today's fallbacks: a ledger or schedule-defaults failure never blocks the card.
    let attachments = [];
    try { attachments = listAttachments(threadId) || []; } catch { attachments = []; }
    let defaults = {};
    try { defaults = scheduleDefaults() || {}; } catch { defaults = {}; }
    try {
      const r = await validate[tool](inp, {
        cardId: id, attachments,
        timeZone: turn ? turn.timeZone : effectiveTimeZone(thread.context && thread.context.timeZone),
        nowMs: now(), scheduleDefaults: defaults, lookupTask,
        ...(turn && turn.claudeAuth ? { claudeAuth: turn.claudeAuth } : {}),
        ...(viewer ? { owner: viewer } : {}),
      });
      if (r && r.ok) return { ok: true, card: r.card, cardId: id, ...(Array.isArray(r.notes) && r.notes.length ? { notes: r.notes } : {}) };
      return { ok: false, errors: r && Array.isArray(r.errors) && r.errors.length ? r.errors : ['invalid proposal'] };
    } catch (err) {
      return { ok: false, errors: [String((err && err.message) || err)] };
    }
  }
  return { checkThreadProposal };
}

/** Bound to the real readers: the widget check and the press use it. */
export const { checkThreadProposal } = createProposalChecker();
