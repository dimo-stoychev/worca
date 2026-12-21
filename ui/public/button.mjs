// ui/public/button.mjs — the one button builder (docs/design-system.md › Button). It makes a `.btn` from named options and
// accepts only what the registry knows (BUTTON_OPTIONS equals tools/kit/registry.mjs; test/ui-builders.test.mjs requires
// it, because ui/public cannot import the registry). `hook` takes layout classes only. Pure DOM: `doc` first, text as
// textContent, so a label never becomes markup.
import { icon } from './icons.mjs';

const CLASS = Object.freeze({
  variant: { secondary: '', primary: 'btn-primary', quiet: 'btn-quiet', danger: 'btn-danger' },
  size: { medium: '', small: 'btn-sm', large: 'btn-lg' },
  shape: { rect: '', icon: 'btn-icon', block: 'btn-block', pill: 'btn-pill' },
  tone: { neutral: '', soft: 'btn-soft', accent: 'btn-accent' },
});

/** What each option accepts: the registry's names for the button's variants, sizes, shapes and tones. */
export const BUTTON_OPTIONS = Object.freeze(Object.fromEntries(Object.entries(CLASS).map(([k, m]) => [k, Object.freeze(Object.keys(m))])));

/** The classes the button owns; a `hook` may not name one. */
export const BUTTON_CLASSES = Object.freeze(new Set(['btn', 'btn-ic', 'btn-spin', 'run-ic', 'ic', 'is-busy', 'is-done', 'is-danger', 'is-picked',
  ...Object.values(CLASS).flatMap((m) => Object.values(m).filter(Boolean))]));

const known = (key, value) => {
  if (!Object.hasOwn(CLASS[key], value)) throw new RangeError(`button: unknown ${key} "${value}" (${BUTTON_OPTIONS[key].join(', ')})`);
  return CLASS[key][value];
};

function hookClasses(hook) {
  const list = (Array.isArray(hook) ? hook : String(hook ?? '').split(/\s+/)).filter(Boolean);
  for (const c of list) if (BUTTON_CLASSES.has(c)) throw new RangeError(`button: hook "${c}" is a library class; use an option instead`);
  return list;
}

/**
 * @param {Document} doc
 * @param {object} o
 * @param {string} [o.label]       the visible text (in its own span)
 * @param {string} [o.ariaLabel]   required without a label
 * @param {string} [o.variant]     secondary (default) | primary | quiet | danger
 * @param {string} [o.size]        medium (default) | small | large
 * @param {string|string[]} [o.shape]  rect (default) | icon | block | pill, or a list of them
 * @param {string} [o.tone]        neutral (default) | soft | accent
 * @param {string} [o.icon]        an icons.mjs name, drawn before the label
 * @param {string} [o.href]        makes an `<a class="btn">`
 * @param {boolean} [o.pressed]    aria-pressed
 * @param {boolean} [o.disabled]
 * @param {boolean} [o.danger]     the red text of a quiet button (`is-danger`); no other variant takes it
 * @param {string|string[]} [o.hook]   layout classes the screen reads; a library class throws
 * @param {Record<string,string>} [o.data]  data-*
 * @param {(e: Event) => void} [o.onClick]
 * @returns {HTMLButtonElement|HTMLAnchorElement}
 */
export function makeButton(doc, { label, ariaLabel, variant = 'secondary', size = 'medium', shape = 'rect', tone = 'neutral',
  icon: iconName, href, pressed, disabled = false, danger = false, hook, data = {}, onClick } = {}) {
  const hasLabel = label != null && label !== '';
  if (!hasLabel && !iconName) throw new RangeError('button: needs a label or an icon');
  if (!hasLabel && !ariaLabel) throw new RangeError('button: an icon-only button needs an ariaLabel');
  const shapes = (Array.isArray(shape) ? shape : [shape]).map((s) => [s, known('shape', s)]);
  const picked = new Set(shapes.map(([s]) => s));
  const classes = ['btn', known('variant', variant), known('size', size), known('tone', tone)];
  if (!hasLabel) picked.add('icon');
  if (picked.has('pill') && size !== 'medium') throw new RangeError('button: a pill replaces the size; leave size at medium');
  // pill first, then the rest, whatever order the caller wrote
  for (const s of ['pill', 'block', 'icon']) if (picked.has(s)) classes.push(CLASS.shape[s]);
  if (danger) {
    if (variant !== 'quiet') throw new RangeError('button: danger is the red text of a quiet button; use variant "danger" for a red fill');
    classes.push('is-danger');
  }
  classes.push(...hookClasses(hook));

  const b = doc.createElement(href != null ? 'a' : 'button');
  b.className = classes.filter(Boolean).join(' ');
  if (href != null) b.setAttribute('href', href); else b.type = 'button';
  if (iconName) b.append(icon(doc, iconName, 16, 'ic'));
  if (hasLabel) {
    const t = doc.createElement('span');
    t.textContent = String(label);
    b.append(t);
  }
  if (ariaLabel) b.setAttribute('aria-label', ariaLabel);
  if (pressed != null) b.setAttribute('aria-pressed', String(!!pressed));
  if (disabled) {
    if (href != null) { b.setAttribute('aria-disabled', 'true'); b.setAttribute('tabindex', '-1'); } else b.disabled = true;
  }
  for (const [k, v] of Object.entries(data)) b.dataset[k] = v;
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
