// The stat tiles: a row of `div.rd-stats > div > b + span`, the value above its label, drawn by the feature page's
// Overview card (ui/public/shape/overview-card.mjs). The run pages draw none: their Time, Cost and Changes are the
// Progress card's numerals (ui/public/run-overview.mjs, run page restyle run 06). Pure DOM over the given `doc`, no
// globals and no work at import.

/** tiles: [{ value: string | Node, label, cls?, title?, href? }] -> div.rd-stats, or null when there is none. */
export function statTiles(doc, tiles) {
  if (!tiles.length) return null;
  const row = doc.createElement('div');
  row.className = 'rd-stats';
  for (const { value, label, cls, title, href } of tiles) {
    const t = doc.createElement('div');
    const b = doc.createElement('b');
    if (cls) b.className = cls;
    if (typeof value === 'string') b.textContent = value; else b.appendChild(value);
    const sm = doc.createElement('span');
    sm.textContent = label;
    if (href) {
      // The tile opens the diff, like the Overview's "Open the diff" (audit F-22).
      const a = doc.createElement('a');
      a.className = 'rd-stat-link';
      a.href = href;
      a.appendChild(b);
      t.append(a, sm);
    } else {
      t.append(b, sm);
    }
    if (title) t.title = title;
    row.append(t);
  }
  row.dataset.n = String(row.childElementCount);
  return row;
}
