// ui/public/setup-assistant/ui.mjs — the setup guide's small DOM builders, shared by the shell and the step painters.
// Pure DOM: every builder takes the document, and text always goes in as text (never markup).
import { copyButton, copyFromButton } from '../copy-button.mjs';

/** `<tag class=cls>text</tag>`; `text` null leaves it empty. */
export function el(doc, tag, cls, text) {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
/** A `type=button` button that runs `onClick`. */
export function button(doc, text, cls, onClick) {
  const b = el(doc, 'button', cls, text);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
/** A `.badge` chip in one of the house tones (green, amber, grey, red, team). */
export function badge(doc, tone, text) { return el(doc, 'span', `badge ${tone}`, text); }


/**
 * A copyable command: the command as `code`, then an icon-only copy button ("Copy command"). Icon-only on purpose: a
 * labelled copy button would make the command its `.btn` text, and a long install command fails the button audit.
 */
export function commandBox(doc, command) {
  const box = el(doc, 'div', 'sg-command');
  const text = el(doc, 'code', 'sg-command-text', command);
  const copy = copyButton(doc, { name: 'Copy command' });
  copy.addEventListener('click', () => { void copyFromButton(copy, command); });
  box.append(text, copy);
  return box;
}

/** The finished states of an apply row and their chips. */
const STATE_BADGE = Object.freeze({ ok: ['green', 'Done'], failed: ['red', 'Failed'], skipped: ['grey', 'Skipped'], refused: ['amber', 'Refused'] });
/**
 * One apply step as a row: `li.sg-row[data-step][data-state]`. `row` is the job's `{ id, label, line }`; `state` is
 * its state ('pending' | 'running' | 'ok' | 'failed' | 'skipped' | 'refused'). A running row shows a spinner and
 * "Working…", a waiting one a dot, a finished one its chip; the server's line sits under the label. Drawn by
 * Network's inline save and by Applying.
 */
export function resultRow(doc, row, state = row.state) {
  const li = el(doc, 'li', 'sg-row'); li.dataset.step = row.id; li.dataset.state = state;
  let mark;
  if (STATE_BADGE[state]) mark = badge(doc, STATE_BADGE[state][0], STATE_BADGE[state][1]);
  else if (state === 'running') {
    mark = el(doc, 'span', 'sg-row-busy');
    const spin = el(doc, 'span', 'mk-phase-spin'); spin.setAttribute('aria-hidden', 'true');
    mark.append(spin, doc.createTextNode('Working…'));
  } else { mark = el(doc, 'span', 'mk-phase-dot'); mark.setAttribute('aria-label', 'Waiting'); }
  const main = el(doc, 'div', 'sg-row-main');
  main.append(el(doc, 'div', 'sg-row-name', row.label));
  if (row.line) main.append(el(doc, 'div', 'sg-row-line', row.line));
  li.append(mark, main);
  return li;
}
