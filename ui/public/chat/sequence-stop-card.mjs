// ui/public/chat/sequence-stop-card.mjs — a stopped run sequence's one message in the chat (plan 04 C9, README S17, S26).
// The raised chat card (.rpc-card): the stop's mark (stateMark, painted with the widget cards' dots), its head and line
// (src/shared/run-sequence-words.mjs), what Skip also leaves out, then "Cancel the rest" (quiet, at the left), "Skip" and
// "Retry" (the primary, last). A press posts the card's ids to the sequence's verb route; the route flips the card, and
// its frame redraws it as one line: "Retried · {title}". Built from the block and the card ctx alone (CONTRACT §2).
// A growing sequence (chat flow C15): a growth stop's card (`grow`) says its one sentence (`text`) and answers as the
// group page's head does: Cancel the rest, Plan again, and Build anyway for open plans; a stop of its planning run
// (`planning`) offers no Skip. Neither says how many runs wait: none does yet. A card told while the build workflow could
// not take the plans (`noRetry`) offers only Cancel the rest: a new planning run would stop the same way.
import { isGrowStop, sequenceStopAlso, sequenceStopHead, sequenceStopLine, sequenceVerbWord, SEQUENCE_VERB_DONE } from '../../../src/shared/run-sequence-words.mjs';
import { reviewReasonText } from '../../../src/shared/reviewer-stop-words.mjs';
import { stateMark } from '../../../src/shared/chat-widgets/view.mjs';
import { paintStatusDot } from '../status-dot.mjs';
import { MARK_DOTS } from './widget-card.mjs';

export const SEQUENCE_STOP_TYPE = 'sequence-stop';
/** Left to right (D11): the quiet one alone at the left, Retry the primary at the right. */
const VERBS = Object.freeze([['cancel', 'Cancel the rest', 'btn btn-sm btn-quiet'], ['skip', 'Skip', 'btn btn-sm'], ['retry', 'Retry', 'btn btn-sm btn-primary']]);
const PLANNING_VERBS = Object.freeze([VERBS[0], VERBS[2]]);
/** A growth stop's answers; Build anyway (the primary) only for open plans. */
const growVerbs = (reason) => (reason === 'open-plans'
  ? [VERBS[0], ['retry', 'Plan again', 'btn btn-sm'], ['build', 'Build anyway', 'btn btn-sm btn-primary']]
  : [VERBS[0], ['retry', 'Plan again', 'btn btn-sm btn-primary']]);

function make(doc, tag, cls, text) {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}

/** The server's refusal words, else the error's own. */
async function refusalOf(res) {
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string' && body.error) return body.error;
  } catch { /* no body */ }
  return `The request failed (${res.status}).`;
}

/** The answered card: one line, the answer's word and the member's title. */
function answeredLine(doc, block, card) {
  const verb = card.result && Object.hasOwn(SEQUENCE_VERB_DONE, card.result.verb) ? card.result.verb : 'none';
  const root = make(doc, 'div', 'ask-card-stub ask-seqstop-stub');
  root.dataset.chatSeqStop = String(block.state || '');
  root.append(make(doc, 'span', 'ask-seqstop-word', sequenceVerbWord(verb, { grow: !!card.grow })), ' · ', make(doc, 'span', 'ask-seqstop-title', card.title || ''));
  return root;
}

/**
 * @param {{ id: string, state: string, card: { sequenceId: string, title: string, reason: string, waiting: number, alsoSkips: string[], reviewReason?: string, result?: { verb: string } } }} block
 * @param {{ doc: Document, fetch: Function, threadId: () => string|null }} ctx
 * @returns {{ el: HTMLElement }}
 */
export function buildSequenceStopCard(block, ctx) {
  const doc = ctx.doc;
  const card = block.card || {};
  const state = String(block.state || '');
  if (state !== 'proposed') return { el: answeredLine(doc, block, card) };
  const root = make(doc, 'div', `rpc-card ask-seqstop is-${state}`);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Run sequence stopped');
  root.dataset.chatSeqStop = state;
  const head = make(doc, 'div', 'ask-seqstop-head');
  const dot = doc.createElement('span');
  // C9: the mark is stateMark's — failed for a failure or a run that never started, stopped for a stop; the words are C8's.
  const { mark } = stateMark(card.reason === 'stopped' ? 'stopped' : 'failed');
  paintStatusDot(dot, MARK_DOTS[mark]);
  const grown = !!card.grow && isGrowStop(card);
  const why = typeof card.reviewReason === 'string' ? card.reviewReason : '';
  const said = grown && typeof card.text === 'string' && card.text ? card.text : sequenceStopHead({ title: card.title || '', reason: card.reason, reviewReason: why });
  const text = make(doc, 'span', 'ask-seqstop-text', said);
  if (!grown && card.reason === 'stopped' && reviewReasonText(why)) { head.dataset.by = 'reviewer'; text.title = said; }
  head.append(dot, text);
  root.append(head);
  if (!grown && !card.planning) {
    root.append(make(doc, 'div', 'ask-seqstop-line', sequenceStopLine(card.waiting)));
    const also = sequenceStopAlso(card.alsoSkips);
    if (also) root.append(make(doc, 'div', 'ask-seqstop-also', also));
  }
  const err = make(doc, 'div', 'ask-card-err');
  err.setAttribute('aria-live', 'polite');
  root.append(err);
  const actions = make(doc, 'div', 'ask-seqstop-actions');
  const verbs = card.noRetry && (grown || card.planning) ? [VERBS[0]] : grown ? growVerbs(card.reason) : card.planning ? PLANNING_VERBS : VERBS;
  const buttons = verbs.map(([verb, label, cls]) => {
    const b = make(doc, 'button', cls, label);
    b.type = 'button';
    b.dataset.seqVerb = verb;
    return b;
  });
  let busy = false;
  const lock = (on) => { busy = on; for (const b of buttons) b.disabled = on; };
  const press = async (verb) => {
    if (busy) return;
    lock(true);
    err.textContent = '';
    let refusal = '';
    try {
      const res = await ctx.fetch(`/api/run-sequences/${encodeURIComponent(card.sequenceId || '')}/${verb}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ askThreadId: ctx.threadId(), askCardId: block.id }),
      });
      if (!res || !res.ok) refusal = res ? await refusalOf(res) : 'The request failed.';
    } catch (e) {
      refusal = String((e && e.message) || e || 'The request failed.');
    }
    // A success needs no repaint: the route flips the card and its ask-message frame redraws it.
    if (refusal) { err.textContent = refusal; lock(false); }
  };
  for (const b of buttons) b.addEventListener('click', () => { void press(b.dataset.seqVerb); });
  actions.append(buttons[0], make(doc, 'span', 'ask-seqstop-spacer'), ...buttons.slice(1));
  root.append(actions);
  return { el: root };
}
