// src/shared/old-shaper-card.mjs — which stored chat cards are the old Shaper's (plan 08, D14; plan 05, 05-7). The chat
// panel and the chat's closed-line card draw such a card as one closed line with no button, and the moment track gives
// it no status: it asks the person for nothing. One answer for every reader.

/** A proposal with Shaper fields (`shape` or `nudge`) from before the four-line card. A started one is still its run's
 *  progress card: callers ask this only of a proposal that is not its run. */
export const closedProposal = (card) => !!card && !card.type && (card.shape != null || card.nudge != null);

/** A Changes card that lands in a feature (a featureId, or a next-plan / extra-run landing). */
export const featureChanges = (card) => !!card && (card.featureId != null
  || (!!card.landing && (card.landing.kind === 'next-plan' || card.landing.kind === 'extra-run')));

/** A stored block whose card is an old Shaper proposal or an old feature Changes card. */
export function oldShaperCard(block) {
  const card = (block && block.card) || null;
  if (!card) return false;
  return card.type === 'changes' ? featureChanges(card) : closedProposal(card);
}
