// ui/public/chat/design-format.mjs — the Chat home's Design cards arm this composer add-on ({ id: 'design-format' },
// extensions.mjs): a removable chip naming the format (Page, Presentation, Pitch deck, Video, Document), the format's
// placeholder, and — on send — a design started through library.mjs startDesign (`start`, injected by app.js) instead
// of a chat message. The chip looks like the intent chip (intent.mjs) and is its mutual exclusion partner (app.js glue).
// The placeholder is owned and given back exactly as intent.mjs does, so another add-on's is never wiped.
import { registerComposerAddon } from './extensions.mjs';
import { homeIcon } from './home-icons.mjs';
import { KIND_ICONS } from '../design/library.mjs';

export const DESIGN_FORMAT_ADDON_ID = 'design-format';
export const DESIGN_FORMATS = Object.freeze({
  web: Object.freeze({ label: 'Page', placeholder: 'What is the page for, and who will read it?' }),
  presentation: Object.freeze({ label: 'Presentation', placeholder: 'What is the talk about, and who is it for?' }),
  pitch: Object.freeze({ label: 'Pitch deck', placeholder: 'Who is the deck for, and what should it ask for?' }),
  video: Object.freeze({ label: 'Video', placeholder: 'What should the film show, and who will watch it?' }),
  document: Object.freeze({ label: 'Document', placeholder: 'What should the document propose or specify?' }),
});

const known = (k) => typeof k === 'string' && Object.hasOwn(DESIGN_FORMATS, k);

/**
 * @param {{ start: (o: { kind: string, text: string, projectKey: string|null, files: object[], fast?: boolean, models?: object|null,
 *   pictures?: boolean, engine?: () => string|null }) => Promise<{ ok: boolean, id?: string, error?: string, canceled?: boolean }>,
 *   enabled?: () => boolean, settings?: (doc: Document, scope: { projectKey: string|null }) => object|null }} o
 *   `settings` builds a new design's gear (start-settings.mjs), shown in the composer's end slot (`ctx.endEl`, beside
 *   the model button) while a format is armed; its picks go to `start`. A host with no end slot gets no gear, and the
 *   start then uses the design's own defaults.
 */
export function createDesignFormatAddon({ start, enabled = () => true, settings = null }) {
  let current = null;
  let busy = false;
  const mounts = new Set();
  const subscribers = new Set();
  const changed = () => { for (const fn of [...subscribers]) { try { fn(); } catch { /* a subscriber never breaks the chip */ } } };

  function set(kind, { focus = true } = {}) {
    if (!known(kind) || !enabled()) return false;
    current = kind;
    for (const m of mounts) m.paint(focus);
    changed();
    return true;
  }
  function clear({ focus = false } = {}) {
    if (current == null) return;
    current = null;
    for (const m of mounts) m.paint(focus);
    changed();
  }

  function mount(leadEl, ctx = {}) {
    const doc = ctx.doc || leadEl.ownerDocument;
    const call = (name, ...args) => (typeof ctx[name] === 'function' ? ctx[name](...args) : undefined);
    const chip = doc.createElement('span');
    chip.className = 'chat-intent chat-design-format';
    const ic = doc.createElement('span');
    ic.className = 'chat-intent-ic';
    const label = doc.createElement('span');
    label.className = 'chat-intent-l';
    const x = doc.createElement('button');
    x.type = 'button';
    x.className = 'chat-intent-x';
    x.setAttribute('aria-label', 'Remove format');
    x.title = 'Remove format';
    x.appendChild(homeIcon(doc, 'x', 12));
    chip.append(ic, label, x);

    const composer = typeof leadEl.closest === 'function' ? leadEl.closest('.ask-composer') : null;
    const input = (composer && composer.querySelector('.ask-input')) || doc.querySelector('[data-chat-page] .ask-input');
    const page = (typeof leadEl.closest === 'function' && leadEl.closest('[data-chat-page]')) || doc.querySelector('[data-chat-page]');
    const onHome = () => !page || page.dataset.view === 'home';
    let shown = null;
    let mine = null;
    // A new design's gear while a format is armed: built on arm into the composer's end slot (beside the model),
    // destroyed on clear and on destroy. Each add and each drop asks the composer to refit its bar.
    let gear = null;
    let gearKey = null;
    const scopeKey = () => (call('scope') || {}).projectKey || null;
    function addGear() {
      const end = ctx.endEl;   // a getter, not a function: call() would skip it
      if (typeof settings !== 'function' || gear || !end || typeof end.appendChild !== 'function') return;
      gearKey = scopeKey();
      gear = settings(doc, { projectKey: gearKey }) || null;
      if (!gear) return;
      if (gear.el) end.appendChild(gear.el);
      call('refit');
    }
    function dropGear() {
      if (!gear) return;
      const g = gear;
      gear = null;
      try { g.destroy(); } catch { /* the gear's own trouble */ }
      if (g.el && typeof g.el.remove === 'function') g.el.remove();   // a destroy that threw before its own remove
      call('refit');
    }

    function own(text) { mine = text; call('setPlaceholder', text); }
    function release() {
      if (mine == null) return;
      const ours = !input || input.placeholder === mine;
      mine = null;
      if (ours) call('setPlaceholder', null);
    }
    function paint(focus) {
      if (current !== shown) {
        shown = current;
        if (current) {
          const f = DESIGN_FORMATS[current];
          chip.dataset.format = current;
          ic.innerHTML = KIND_ICONS[current];
          label.textContent = f.label;
          if (chip.parentNode !== leadEl) leadEl.appendChild(chip);
          addGear();
          own(f.placeholder);
          call('announce', f.label);
        } else {
          dropGear();
          chip.remove();
          delete chip.dataset.format;
          release();
        }
      }
      if (focus) call('focus');
    }
    x.addEventListener('click', () => clear({ focus: true }));
    const onKey = (e) => {
      if (e.key !== 'Backspace' || current == null || e.isComposing) return;
      if (!e.target || e.target.value !== '') return;
      e.preventDefault();
      clear();
    };
    if (input) input.addEventListener('keydown', onKey);
    // New chat (the head's [data-ask-new-btn]) is a trip to another chat: the format never follows it (intent.mjs does the same).
    const onNewChat = (e) => {
      const t = e.target;
      if (t && typeof t.closest === 'function' && t.closest('[data-ask-new-btn]')) clear();
    };
    if (page) page.addEventListener('click', onNewChat, true);

    const handle = {
      paint,
      update() {
        if (current != null && !onHome()) { clear(); return; }
        if (gear && scopeKey() !== gearKey) { gearKey = scopeKey(); gear.setProject(gearKey); }
      },
      async beforeSend(text) {
        if (current == null) return false;
        if (busy) return 'keep';
        busy = true;
        try {
          const scope = call('scope') || {};
          const files = call('attachedFileData') || [];
          const g = gear;   // the gate's dialog can answer after the chip went: the start keeps asking this gear
          const res = await start({ kind: current, text: String(text ?? '').trim(), projectKey: scope.projectKey || null, files,
            ...(g ? { fast: g.fast(), models: g.picks(), pictures: g.pictures(), engine: () => g.engine() } : {}) });
          if (res && res.ok) { call('clearAttachedFiles', files); clear(); return true; }
          if (res && res.canceled) return 'keep';
          call('announce', (res && res.error) || 'Could not create the design. Nothing changed.');
          return 'keep';
        } finally { busy = false; }
      },
      destroy() {
        dropGear();
        if (input) input.removeEventListener('keydown', onKey);
        if (page) page.removeEventListener('click', onNewChat, true);
        chip.remove();
        mounts.delete(handle);
      },
    };
    mounts.add(handle);
    if (current) paint(false);
    return handle;
  }

  function onChange(fn) { subscribers.add(fn); return () => { subscribers.delete(fn); }; }

  return { addon: Object.freeze({ id: DESIGN_FORMAT_ADDON_ID, mount }), set, clear, current: () => current, onChange };
}

/** Create the controller and register its add-on. app.js calls this right after installIntentAddon. */
export function installDesignFormatAddon(opts) {
  const ctl = createDesignFormatAddon(opts);
  registerComposerAddon(ctl.addon);
  return ctl;
}
