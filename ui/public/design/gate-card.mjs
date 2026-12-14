// ui/public/design/gate-card.mjs — the design-gate card: a chat's start_design was refused because the design's engine
// needs the person's OK (ui/routes/chat/thread-cards.mjs postDesignGateCard). The card is a row of the chat with one
// line and Review…, which opens the same consent dialog a new design opens (engine-gate-dialog.mjs), in place.
// Allow and Use Claude post to the cards route, which re-runs the start from the card's own stored fields; Cancel (Escape,
// a backdrop click) closes the dialog only, so the card stays and the person can come back; Not now posts `cancel`.
// Nothing runs when this file loads.

import { buildChatReceipt } from '../chat/question.mjs';
import { openEngineGateDialog } from './engine-gate-dialog.mjs';
import { kindWord } from './library.mjs';

const GATE_CODES = Object.freeze(['engine-gated', 'engine-refused']);
const RECEIPTS = Object.freeze({ started: 'Design started', canceled: 'Not started', replaced: 'Replaced by a newer request' });

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The line a gate card shows with Design off (the route answers 404 then, so nothing here can be pressed). */
export const DESIGN_GATE_OFF_LINE = 'A design waiting for your OK';

/**
 * @param {object} block  the card block: { id, state, card: { kind, engine, label, overridable, reasons, notes, ... } }
 * @param {{ doc: Document, postCard: (block: object, body: object) => Promise<object>, announce?: (text: string) => void,
 *   enabled?: () => boolean }} ctx
 * @returns {{ el: HTMLElement, handle: { blockChanged: (b: object) => void }, dispose: () => void }}
 */
export function buildDesignGateCard(block, ctx) {
  const doc = ctx.doc;
  const el = doc.createElement('div');
  el.className = 'dsc-card-host dsc-gate';
  el.dataset.designCard = String(block.id);
  let cur = block;
  let busy = false;
  let dialog = null;

  const make = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function closeDialog() { if (dialog) { dialog.close(); dialog = null; } }

  function paint() {
    const card = isObject(cur.card) ? cur.card : {};
    if (typeof ctx.enabled === 'function' && !ctx.enabled()) {
      el.replaceChildren(buildChatReceipt(doc, DESIGN_GATE_OFF_LINE));
      return;
    }
    if (cur.state !== 'gated') {
      closeDialog();
      el.replaceChildren(buildChatReceipt(doc, RECEIPTS[cur.state] || RECEIPTS.canceled));
      return;
    }
    const label = typeof card.label === 'string' && card.label ? card.label : String(card.engine || 'This engine');
    const line = make('div', 'ask-card-note', `${label} needs your OK to build this ${kindWord(card.kind).toLowerCase()}`);
    const err = make('div', 'ask-card-err');
    err.setAttribute('role', 'alert');
    const actions = make('div', 'ask-mcard-actions');
    const review = make('button', 'btn btn-sm btn-primary', 'Review…');
    review.type = 'button';
    review.dataset.dsGateReview = '';
    const notNow = make('button', 'btn btn-sm btn-quiet ask-card-not-now', 'Not now');
    notNow.type = 'button';
    notNow.dataset.dsGateNotNow = '';
    actions.append(review, notNow);
    el.replaceChildren(line, err, actions);

    const lock = (on) => { busy = on; review.disabled = on; notNow.disabled = on; };
    const say = (text) => { err.textContent = text; if (text && typeof ctx.announce === 'function') ctx.announce(text); };

    // One press at a time: a second one while a post is out does nothing.
    const post = async (body) => {
      if (busy) return;
      lock(true);
      say('');
      try {
        await ctx.postCard(cur, body);
        lock(false);
      } catch (e) {
        lock(false);
        const gate = e && e.status === 409 && isObject(e.body) && GATE_CODES.includes(e.body.code) ? e.body : null;
        if (gate) { open(gate); return; }
        say((e && e.message) || 'Could not start the design. Nothing was changed.');
      }
    };

    function open(gate = card) {
      closeDialog();
      const engine = typeof gate.engine === 'string' && gate.engine ? gate.engine : card.engine;
      const reasons = Array.isArray(gate.reasons) && gate.reasons.length ? gate.reasons : [typeof gate.error === 'string' ? gate.error : ''];
      dialog = openEngineGateDialog({
        doc,
        label: typeof gate.label === 'string' && gate.label ? gate.label : engine,
        overridable: gate.overridable === true,
        reasons,
        notes: gate.notes,
        onAllow: () => { dialog = null; void post({ decision: 'allow', engine }); },
        ...(engine !== 'claude' ? { onClaude: () => { dialog = null; void post({ decision: 'claude' }); } } : {}),
        onCancel: () => { dialog = null; },
      });
    }

    review.addEventListener('click', () => { if (!busy) open(); });
    notNow.addEventListener('click', () => { void post({ decision: 'cancel' }); });
  }

  paint();
  return {
    el,
    handle: { blockChanged(b) { cur = b; paint(); } },
    dispose() { closeDialog(); },
  };
}
