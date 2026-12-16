// ui/public/tag-line.mjs — the run page's tag line: one icon button, the run's key-cap chips, a dashed slot per missing
// mandatory key, a divider and the free tags. Pure DOM; `doc` is injected for jsdom. The model is src/shared/tag-groups.mjs.
import { icon } from './icons.mjs';
import { labelChip } from './label-picker.mjs';
import { missingSlot } from './tag-input.mjs';
import { keyHue } from '../../src/shared/tag-groups.mjs';

/** `span.label-chip.tag-kv`: the key in a cap (dot + key), then the value. A bare key is the cap alone. onRemove adds the ×. */
export function keyCapChip(doc, key, value, { onRemove = null } = {}) {
  const c = doc.createElement('span');
  c.className = 'label-chip tag-kv';
  c.title = value ? `${key}:${value}` : key;
  const cap = doc.createElement('span');
  cap.className = 'tag-kv-cap';
  const dot = doc.createElement('span');
  dot.className = `label-dot hue-${keyHue(key)}`;
  dot.setAttribute('aria-hidden', 'true');
  const k = doc.createElement('span');
  k.className = 'tag-kv-key';
  k.textContent = key;
  cap.append(dot, k);
  c.append(cap);
  if (value) {
    const v = doc.createElement('span');
    v.className = 'label-chip-t';
    v.textContent = value;
    c.append(v);
  }
  if (onRemove) {
    const x = doc.createElement('button');
    x.type = 'button';
    x.className = 'label-x';
    x.setAttribute('aria-label', `Remove ${c.title}`);
    x.append(icon(doc, 'x', 12));
    x.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onRemove(key, value); });
    c.append(x);
  }
  return c;
}

/**
 * Repaint `host` (a div.tag-line) from `model` (tagLineModel), only when the model changed. The icon button is made once
 * per host and kept, so focus and an open picker's anchor survive. onOpen({ focusKey? }) opens the picker.
 * disabled: { title } turns the button off (a run with no id yet).
 */
export function renderTagLine(doc, host, model, { onOpen, disabled = null } = {}) {
  host.hidden = false;
  let btn = host._tagBtn;
  if (!btn) {
    btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm btn-quiet tag-line-btn';
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', () => host._onOpen?.({}));
    host._tagBtn = btn;
    host.setAttribute('role', 'group');
    host.setAttribute('aria-label', 'Tags');
  }
  host._onOpen = onOpen;
  const sig = JSON.stringify([model, disabled]);
  if (host.dataset.sig === sig && btn.parentElement === host) return btn;
  host.dataset.sig = sig;
  btn.replaceChildren(icon(doc, 'tag', 14));
  if (model.empty) {
    btn.append('Add tags');
    btn.removeAttribute('aria-label');
    btn.removeAttribute('title');
  } else {
    btn.setAttribute('aria-label', 'Edit tags');
    btn.title = 'Edit tags';
  }
  btn.disabled = !!disabled;
  if (disabled?.title) btn.title = disabled.title;
  const nodes = [btn];
  for (const { key, value } of model.keyed) nodes.push(keyCapChip(doc, key, value));
  for (const k of model.missing) nodes.push(missingSlot(doc, k, { onClick: () => host._onOpen?.({ focusKey: k }) }));
  if (model.divider) {
    const sep = doc.createElement('span');
    sep.className = 'tag-line-sep';
    sep.setAttribute('aria-hidden', 'true');
    nodes.push(sep);
  }
  for (const l of model.free) nodes.push(labelChip(doc, l));
  host.replaceChildren(...nodes);
  return btn;
}
