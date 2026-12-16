// ui/public/chat/changes-card.mjs — the "Changes to …" proposal card (type 'changes'). Chrome: .ask-mcard.
// Plan 08 (C5, 08-3): moved from ui/public/shape/changes-card.mjs, which keeps the feature's wording and wraps
// buildChangesChatCard with it.
const errorOf = (e) => String((e && e.body && e.body.error) || (e && e.message) || e || 'Something went wrong');
const APPLIED = {
  round: (r) => `Round ${r.round} started · ${r.pr ? `push it to update PR #${r.pr}` : "it reports into the run's card"}`,
  'next-plan': (r) => `Added to Run ${r.index}'s plan`,
  'extra-run': (r) => `Run ${r.index} added`,
  'follow-up': (r) => (r.index ? `Run ${r.index} added` : 'Follow-up started'),
};

export function renderChangesCard(doc, { state, card }, { onStart, onNotNow }) {
  const h = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const l = card.landing;
  if (state === 'declined') { const s = h('div', 'ask-card-stub ask-actcard-stub', `Not now: ${l.title}`); s.dataset.changesCard = 'declined'; return s; }
  const root = h('div', `ask-card ask-mcard ask-changescard is-${state}`);
  root.dataset.changesCard = state; root.dataset.landing = l.kind;
  const head = h('div', 'ask-mcard-head');
  head.append(h('span', 'ask-mcard-kind', 'Changes'), h('span', 'ask-mcard-title', l.title));
  const body = h('div', 'ask-mcard-body');
  root.append(head, body);
  if (state === 'applied') { body.appendChild(h('div', 'ask-changescard-done', (APPLIED[l.kind] || (() => 'Done'))(card.result || {}))); return root; }
  body.appendChild(h('blockquote', 'ask-changescard-quote', card.text));
  // Shaper requirements s3 (3.C): a shipped feature with agreed requirements updates them before it plans.
  const first = card.requirementsFirst && Number.isInteger(card.requirementsFirst.count) ? card.requirementsFirst.count : 0;
  if (first) body.appendChild(h('div', 'ask-changescard-first', firstLine(first, false)));
  if (l.kind === 'round') body.appendChild(h('div', 'ask-changescard-where', [`Branch ${l.target.sourceBranch}`, l.target.pr && l.target.pr.number ? `PR #${l.target.pr.number}` : ''].filter(Boolean).join(' · ')));
  const err = h('div', 'ask-card-err'); err.setAttribute('aria-live', 'polite');
  const actions = h('div', 'ask-mcard-actions');
  actions.appendChild(h('span', 'ask-card-actions-spacer'));
  const nn = h('button', 'btn btn-sm btn-quiet ask-card-not-now', 'Not now'); nn.type = 'button';
  const go = h('button', 'btn btn-sm btn-primary', l.start); go.type = 'button';
  const lock = (on) => { nn.disabled = on; go.disabled = on; };
  const act = (fn) => async () => { lock(true); err.textContent = ''; try { await fn(); } catch (e) { err.textContent = errorOf(e); lock(false); } };
  nn.addEventListener('click', act(onNotNow));
  go.addEventListener('click', act(onStart));            // success stays locked: the flip frame rebuilds the card (Ship card rule)
  actions.append(nn, go);
  root.append(err, actions);
  return root;
}

/** The "first" line: today's words, or (slice 12, D18) the story-criteria words for a marked feature with the flag on. */
function firstLine(n, criteria) {
  return criteria
    ? `Criteria first: the ${n} agreed ${n === 1 ? 'criterion is' : 'criteria are'} updated before the plan.`
    : `Requirements first: the ${n} agreed ${n === 1 ? 'requirement is' : 'requirements are'} updated before the plan.`;
}

/** The chat card. `criteriaOn(card)` → Promise<boolean> is the feature's wording (the Shaper's wrapper passes it with
 *  its flag on). None: today's line is drawn at once. One: the line is inserted at its place once it resolves, in the
 *  criteria words when it answers true and today's otherwise, so its words never swap on screen. */
export function buildChangesChatCard(block, ctx, { criteriaOn = null } = {}) {
  const card = { ...(block.card || {}), result: block.card && block.card.result };
  const state = block.state === 'applied' || block.state === 'declined' ? block.state : 'proposed';
  const el = renderChangesCard(ctx.doc, { state, card }, {
    onStart: () => ctx.postCard(block, { verb: 'start' }),
    onNotNow: () => ctx.postCard(block, { verb: 'not-now' }),
  });
  const line = el.querySelector('.ask-changescard-first');
  if (line && typeof criteriaOn === 'function') {
    const parent = line.parentNode;
    const next = line.nextSibling;
    line.remove();
    Promise.resolve(criteriaOn(card)).catch(() => false).then((on) => {
      line.textContent = firstLine(card.requirementsFirst.count, on === true);
      parent.insertBefore(line, next && next.parentNode === parent ? next : null);
    });
  }
  return { el };
}
