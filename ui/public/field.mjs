// ui/public/field.mjs — the one form-field builder (docs/design-system.md › Field): a `.field` row with its label, the
// input, select (in `.select-wrap`) or textarea, and an optional hint. FIELD_OPTIONS' sizes equal the registry's (test/
// ui-builders.test.mjs requires it); `hook` takes layout classes only. Errors go through `fieldError` (feedback.mjs), which
// finds the row by its `.field` class. Pure DOM: `doc` first, textContent only.

const KINDS = Object.freeze(['text', 'number', 'select', 'textarea']);
const SIZES = Object.freeze({ medium: '', 'small-input': 'input-sm', 'small-select': 'select-sm' });

/** What each option accepts: the field kinds the builder makes, and the registry's sizes. */
export const FIELD_OPTIONS = Object.freeze({ kind: KINDS, size: Object.freeze(Object.keys(SIZES)) });

/** The classes the field owns; a `hook` may not name one. */
export const FIELD_CLASSES = Object.freeze(new Set(['input', 'select', 'textarea', 'select-wrap', 'select-fit', 'input-sm', 'select-sm', 'field-invalid', 'field-clear', 'input-strong', 'select-strong', 'textarea-lg', 'hint-box']));

let seq = 0;
const make = (doc, tag, cls, text) => {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/**
 * @param {Document} doc
 * @param {object} o
 * @param {'text'|'number'|'select'|'textarea'} o.kind
 * @param {string} [o.label]      the visible label
 * @param {string} [o.ariaLabel]  names the input when there is no label
 * @param {string|number} [o.value]
 * @param {Array<string|{value: string, label: string}>} [o.options]  for a select
 * @param {string} [o.size]       medium (default) | small-input | small-select
 * @param {string} [o.hint]
 * @param {string|string[]} [o.hook]  layout classes on the row; a library class throws
 * @param {Record<string,string>} [o.data]  data-* on the input
 * @returns {{ row: HTMLDivElement, input: HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement, setHint: (text: string) => void }}
 */
export function makeField(doc, { kind, label, ariaLabel, value, options = [], size = 'medium', hint, hook, data = {} } = {}) {
  if (!KINDS.includes(kind)) throw new RangeError(`field: unknown kind "${kind}" (${KINDS.join(', ')})`);
  if (!Object.hasOwn(SIZES, size)) throw new RangeError(`field: unknown size "${size}" (${FIELD_OPTIONS.size.join(', ')})`);
  const fits = kind === 'select' ? 'small-select' : 'small-input';
  if (size !== 'medium' && size !== fits) throw new RangeError(`field: size "${size}" does not fit a ${kind} field (use ${fits})`);
  if (!label && !ariaLabel) throw new RangeError('field: needs a label or an ariaLabel');
  const extra = (Array.isArray(hook) ? hook : String(hook ?? '').split(/\s+/)).filter(Boolean);
  for (const c of extra) if (FIELD_CLASSES.has(c)) throw new RangeError(`field: hook "${c}" is a library class; use an option instead`);

  const id = `fld-${++seq}`;
  const row = make(doc, 'div', ['field', ...extra].join(' '));
  const cls = [kind === 'select' ? 'select' : kind === 'textarea' ? 'textarea' : 'input', SIZES[size]].filter(Boolean).join(' ');
  let input;
  if (kind === 'select') {
    input = make(doc, 'select', cls);
    for (const o of options) {
      const opt = make(doc, 'option', '', typeof o === 'string' ? o : o.label);
      opt.value = typeof o === 'string' ? o : o.value;
      input.append(opt);
    }
  } else if (kind === 'textarea') {
    input = make(doc, 'textarea', cls);
  } else {
    input = make(doc, 'input', cls);
    input.type = kind;
  }
  input.id = id;
  if (value != null) input.value = String(value);
  if (ariaLabel) input.setAttribute('aria-label', ariaLabel);
  for (const [k, v] of Object.entries(data)) input.dataset[k] = v;
  if (label) {
    const l = make(doc, 'label', '', label);
    l.htmlFor = id;
    row.append(l);
  }
  if (kind === 'select') {
    const wrap = make(doc, 'span', 'select-wrap');
    wrap.append(input);
    row.append(wrap);
  } else row.append(input);

  let hintEl = null;
  // aria-describedby may also carry a fieldError's id: touch only the hint's own token.
  const describe = (on) => {
    const rest = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter((t) => t && t !== `${id}-hint`);
    const all = on ? [`${id}-hint`, ...rest] : rest;
    if (all.length) input.setAttribute('aria-describedby', all.join(' ')); else input.removeAttribute('aria-describedby');
  };
  const setHint = (text) => {
    if (!text) {
      hintEl?.remove();
      hintEl = null;
      describe(false);
      return;
    }
    if (!hintEl) {
      hintEl = make(doc, 'span', 'hint');
      hintEl.id = `${id}-hint`;
      row.append(hintEl);
      describe(true);
    }
    hintEl.textContent = text;
  };
  setHint(hint);
  return { row, input, setHint };
}
