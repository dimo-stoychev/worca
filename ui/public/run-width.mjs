// ui/public/run-width.mjs — the run screen's one narrow rule (run page restyle, S2): the layout follows the container,
// not the window. The stylesheets ask the `rd` container (`.rd,.hd{container:rd / inline-size}`, runs/run-card.css);
// where JavaScript must know, it reads the same width here, so the two cannot disagree.

/** A run screen narrower than this is narrow. */
export const RUN_NARROW_W = 760;

/**
 * Whether the run screen `el` (`.rd` or `.hd`, no padding of its own) is narrow: a width above 0 and below 760px.
 * Null, or a width of 0 (a hidden screen; jsdom always reads 0), counts as wide.
 * @param {Element|null} el
 * @returns {boolean}
 */
export function runScreenNarrow(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return false;
  const w = el.getBoundingClientRect().width;
  return w > 0 && w < RUN_NARROW_W;
}
