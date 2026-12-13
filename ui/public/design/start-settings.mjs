// ui/public/design/start-settings.mjs — the gear of a new design: Lead and Builders models, Build fast and Pictures.
// The Chat home's armed format chip (chat/design-format.mjs) builds it here, and every gear of one page shares ONE
// in-memory session state: a pick made on one is what the next shows when it is built, in the same page session.
// Nothing is persisted (no localStorage, no server write). Nothing runs when this file loads.

import { createComposerSettings, createPicturesRow } from './composer-settings.mjs';
import { createModelPills } from './model-pills.mjs';
import { startModelsUrl } from './library.mjs';
import { makeSwitch } from '../switch.mjs';
import { DESIGN_FAST_DEFAULT, DESIGN_FAST_LABEL, DESIGN_PICTURES_DEFAULT } from '../../../src/shared/design-names.mjs';

const LIMITS_URL = '/api/design/limits';
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

const fresh = () => ({ fast: DESIGN_FAST_DEFAULT, pictures: DESIGN_PICTURES_DEFAULT, models: null });
let session = fresh();

/** Tests: the session state back to its defaults. */
export function _resetDesignStartSettings() { session = fresh(); }

/**
 * @param {{doc: Document, win: Window, fetch: Function, projectKey?: string|null, mode?: string}} o
 * @returns {{el: HTMLElement, picks: () => ({lead?: object, builder?: object}|null), fast: () => boolean,
 *   pictures: () => boolean|undefined, engine: () => string|null, setProject: (key: string|null) => void, destroy: () => void}}
 */
export function createDesignStartSettings({ doc, win, fetch: fetchFn, projectKey = null, mode = 'up' }) {
  const make = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let project = projectKey;
  let destroyed = false;
  // The gear: the models on the engine a design made now would build on (the project's or the Default engine), Build
  // fast (on for a new design) and Pictures.
  const settings = createComposerSettings({ doc, win, mode, onOpen: () => { void pics.load().then((c) => { if (c) settings.reposition(); }); } });
  const pills = createModelPills({ doc, win, fetch: fetchFn, mode: 'beside', parent: settings.panel,
    url: () => startModelsUrl(project), seed: session.models,
    onChange: () => { session.models = { engine: pills.engine(), ...pills.picks() }; } });
  const sw = makeSwitch(doc, { label: 'Build fast', checked: session.fast, rowClass: 'dz-fast', inputClass: 'dz-fast-input' });
  const capEl = make('span', 'dz-fast-cap dz-fast-n', DESIGN_FAST_LABEL);
  capEl.hidden = !sw.input.checked;
  sw.row.append(capEl);
  sw.input.addEventListener('change', () => { capEl.hidden = !sw.input.checked; session.fast = sw.input.checked; });
  const pics = createPicturesRow({ doc, fetch: fetchFn, checked: session.pictures });
  pics.input.addEventListener('change', () => { session.pictures = pics.input.checked; });
  settings.fill(pills.el, settings.divider(), sw.row, pics.el);
  void pills.load();
  void pics.load();

  /** P8 (M6): the crew Build fast allows on this server, asked once per gear. An answer without whole `fast` and
   *  `calm` numbers, or none, leaves DESIGN_FAST_LABEL. */
  async function loadLimits() {
    let body = null;
    try {
      const res = await fetchFn(LIMITS_URL);
      body = res.ok ? await res.json() : null;
    } catch {
      body = null;
    }
    if (destroyed || !isObject(body) || !Number.isInteger(body.fast) || !Number.isInteger(body.calm)) return;
    capEl.textContent = `up to ${body.fast}`;
  }
  void loadLimits();

  return {
    el: settings.el,
    picks: () => pills.picks(),
    fast: () => sw.input.checked,
    /** `undefined` until the Pictures row knows the image service is set up: the design then decides, as it always did. */
    pictures: () => (pics.ready() ? pics.input.checked : undefined),
    engine: () => pills.engine(),
    setProject(key) {
      if ((key || null) === project) return;
      project = key || null;
      void pills.load();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      pills.destroy();
      settings.destroy();
    },
  };
}
