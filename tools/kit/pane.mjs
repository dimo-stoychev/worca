// tools/kit/pane.mjs — runs inside each /kit iframe (and is imported by render.mjs for the names). A cell shows a
// hover, focus or active look by carrying `.kit-hover`, `.kit-focus` or `.kit-active`; this module makes those classes
// look like the real state by mirroring the app's own rules (plan D10): every style rule whose selector holds `:hover`,
// `:focus`, `:focus-visible` or `:active` gets a copy with the pseudo-class swapped for the class (same specificity),
// inserted right after the original, so the mirror never wins over a later rule it did not beat before. @media,
// @container and other grouping rules are walked through. No CSS is copied by hand.

export const PSEUDO = Object.freeze([
  { name: 'hover', class: 'kit-hover' },
  { name: 'focus', class: 'kit-focus' },
  { name: 'active', class: 'kit-active' },
].map((p) => Object.freeze(p)));

const CLASS_OF = { hover: 'kit-hover', focus: 'kit-focus', 'focus-visible': 'kit-focus', active: 'kit-active' };
// `:focus-within`, `:hovered` and the like are other names: the lookahead stops at '-', a word character and '('.
const STATE = ':(hover|focus-visible|focus|active)(?![-\\w(])';

/** The comma-separated parts of a selector list, not splitting inside () or []. */
function splitTop(sel) {
  const out = []; let depth = 0; let at = 0;
  for (let i = 0; i < sel.length; i += 1) {
    const ch = sel[i];
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && !depth) { out.push(sel.slice(at, i)); at = i + 1; }
  }
  out.push(sel.slice(at));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** The mirror of a selector list: only the parts that hold a state, each with the class in place of the state; null when none does. */
export function mirrorSelector(selectorText) {
  const parts = splitTop(String(selectorText)).filter((p) => new RegExp(STATE).test(p));
  if (!parts.length) return null;
  return parts.map((p) => p.replace(new RegExp(STATE, 'g'), (_, name) => `.${CLASS_OF[name]}`)).join(', ');
}

/**
 * Mirrors the state rules of a stylesheet or grouping rule (anything with `cssRules` and `insertRule`), walking nested
 * groups. A rule the browser refuses to take stays unmirrored. Returns how many rules were mirrored.
 */
export function mirrorRules(group) {
  const list = group.cssRules;
  let count = 0;
  for (let i = list.length - 1; i >= 0; i -= 1) {   // backwards, so an insert never moves a rule not yet visited
    const rule = list[i];
    if (rule.selectorText !== undefined) {
      const mirror = mirrorSelector(rule.selectorText);
      if (!mirror) continue;
      try { group.insertRule(`${mirror}{${rule.style.cssText}}`, i + 1); count += 1; } catch { /* left as it is */ }
    } else if (rule.cssRules?.length) count += mirrorRules(rule);
  }
  return count;
}

/** Mirrors every readable stylesheet of a document and records the count on <html data-kit-mirrored>. */
export function startPane(doc = document) {
  let count = 0;
  for (const sheet of doc.styleSheets) {
    try { count += mirrorRules(sheet); } catch { /* a sheet from another origin cannot be read */ }
  }
  doc.documentElement.dataset.kitMirrored = String(count);
  return count;
}

if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-kit-pane')) {
  if (document.readyState === 'complete') startPane(document);
  else window.addEventListener('load', () => startPane(document));
}
