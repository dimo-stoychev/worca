// ui/public/computer-use-cost-line.mjs — the "Computer use" line of a step's cost (pure; no DOM).
// The money is already in the run total (booked through _recordCost); this only names it.

const mmss = (sec) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const usd2 = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const usd4 = (n) => `$${(Number(n) || 0).toFixed(4)}`;

/** @param cu step.cu (or a live snapshot with usd/budgetUsd/usage). @returns {{text:string,title:string}|null} */
export function cuCostLine(cu) {
  if (!cu || typeof cu !== 'object') return null;
  const u = cu.usage || {};
  const cap = cu.budgetUsd != null && Number.isFinite(Number(cu.budgetUsd)) ? `cap ${usd2(cu.budgetUsd)}` : 'no cap';
  const text = ['Computer use', cu.provider, cu.model, `${Number(u.framesSent) || 0} frames`, `${mmss(u.audioSeconds)} audio`,
    `${mmss(u.sessionSeconds)} session`, `${usd2(cu.usd)} / ${cap}`].filter(Boolean).join(' · ');
  // `parts` is priced on the server (graph/computer-use-runner.mjs): the browser holds no price table.
  const p = cu.parts;
  const title = cu.priced && p ? `Realtime ${usd4(p.realtime)} · Judge ${usd4(p.judge)}` : 'Not priced';
  return { text, title };
}
