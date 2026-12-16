// ui/public/chat/home.mjs — the Chat home: what the Chat page shows while the open chat has no messages. The hero
// ("What should worca <verb>?") wraps P1's hero slot — the composer lives there and P1 re-parents it; this module only
// animates the move (home-flip.mjs) — followed by the feature block (home-features.mjs: tabs, cards, More actions) and
// the run presets. It works only while it is on screen: a VISIT starts when the Chat section shows with
// chat-page[data-view="home"] and ends when either changes. Data comes from deps (app.js); findFollowingThread is the
// one fetch of its own. The stack starts at the top of the host, under a spacer the stylesheet sizes (chat-shell.css
// `.chat-home::before`).
import { createHeroTitle } from './home-verbs.mjs';
import { createFeatureBlock } from './home-features.mjs';
import { createHeroFlip } from './home-flip.mjs';
import { createHomePresets } from './home-presets.mjs';

export const FOLLOW_SCAN_MAX = 8;        // chat snapshots findFollowingThread may read per click

/** The chat that follows a run: GET /api/ask/threads, then the snapshots (their runLinks) of the chats that link a
 *  run — those whose followed run waits on you or is live first — reading at most `max`. null when none matches. */
export async function findFollowingThread(fetchFn, ref, { max = FOLLOW_SCAN_MAX } = {}) {
  const runId = ref && ref.runId;
  const pipelineId = ref && ref.pipelineId;
  if (!runId && !pipelineId) return null;
  let threads = [];
  try {
    const res = await fetchFn('/api/ask/threads?limit=50');
    if (!res || !res.ok) return null;
    const body = await res.json();
    threads = Array.isArray(body && body.threads) ? body.threads : [];
  } catch { return null; }
  const rank = (t) => (t.waiting ? 2 : t.tracking ? 1 : 0);
  const candidates = threads
    .filter((t) => t && typeof t.id === 'string' && Number(t.runLinks) > 0)
    .sort((a, b) => rank(b) - rank(a))          // stable: newest-updated first within a rank (the list's own order)
    .slice(0, Math.max(0, max));
  for (const t of candidates) {
    try {
      const res = await fetchFn(`/api/ask/threads/${encodeURIComponent(t.id)}`);
      if (!res || !res.ok) continue;
      const body = await res.json();
      const links = Array.isArray(body && body.runLinks) ? body.runLinks : [];
      if (links.some((l) => l && ((runId && l.runId === runId) || (pipelineId && l.pipelineId === pipelineId)))) return t.id;
    } catch { /* the next chat */ }
  }
  return null;
}

const arr = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);

/**
 * @param {{ doc: Document, host: HTMLElement, heroSlot?: HTMLElement|null, deps: object, storage?: Storage|null,
 *   timers?: { setInterval, clearInterval, setTimeout, clearTimeout } }} o
 * @returns {{ update(data?): void, showDesign(opts?: { designs?: boolean }): void, pushDesignFrame(f: object): void,
 *   onHello(): void, armFlip(): boolean, setDesignVerb(on: boolean): void, destroy(): void }}
 */
export function createChatHome({ doc, host, heroSlot = null, deps, timers = null, storage = null }) {
  const win = doc.defaultView || globalThis;
  // The hero's clock. app.js passes unref'd timers: under node:test a jsdom window's own timer keeps the process alive.
  const clock = timers && typeof timers.setInterval === 'function' ? timers : win;
  const page = host.closest('[data-chat-page]');
  const section = host.closest('section[data-view="chat"]');
  const st = { visiting: false, visit: 0 };

  const hero = createHeroTitle({ doc, win, clock });   // "What should worca <verb>?", the verb turning on a visit
  const title = hero.el;
  host.insertBefore(title, heroSlot && heroSlot.parentNode === host ? heroSlot : host.firstChild);

  const features = createFeatureBlock({
    doc, storage, timers: clock,   // the designs list's loading line and reloads run on the same unref'd timers
    deps,
    getRuns: () => {
      let r = null;
      try { r = typeof deps.runs === 'function' ? deps.runs() : null; } catch { r = null; }
      return { live: arr(r && r.live), finished: arr(r && r.finished) };
    },
  });
  const body = doc.createElement('div');
  body.className = 'chat-home-body';
  // Settings › Presets is Advanced (docs/ui-levels.md): Simple's "N more…" opens New run's picker, which lists all.
  const presetsUi = createHomePresets({
    doc, onUse: (id) => { if (typeof deps.usePreset === 'function') deps.usePreset(id); },
    onMore: () => deps.navigate((typeof deps.level === 'function' ? deps.level() : 'expert') === 'simple' ? '#new' : '#settings/presets'),
  });
  body.append(features.el, presetsUi.el);
  host.appendChild(body);
  const flip = createHeroFlip({ doc, win, page, parts: () => [title, features.el, presetsUi.el] });
  // The More menu and the run pickers are position:fixed: a scroll of the home (its own scroll box) would leave them
  // floating away from their card.
  const onHomeScroll = () => features.closeMenu();
  host.addEventListener('scroll', onHomeScroll, { passive: true });

  // ---- data (every answer is dropped when the visit it was asked in is over) -------------------------------------
  let presets = null;
  function paintPresets() { presetsUi.render({ presets: presets?.presets || [], target: presets?.target || null, workflowNames: presets?.workflowNames ?? null }); }
  async function loadPresets(token) {
    let got = null;
    try { got = typeof deps.presets === 'function' ? await deps.presets() : null; } catch { got = null; }
    if (token !== st.visit) return;
    presets = got && Array.isArray(got.presets) ? got : { presets: [], target: null };
    paintPresets();
  }
  async function loadFlags(token) {
    let got = null;
    try { got = typeof deps.flags === 'function' ? await deps.flags() : null; } catch { got = null; }
    if (token !== st.visit || !got) return;
    features.setFlags(got);
  }
  // The person's pinned workflows (src/shared/home-pins.mjs) and the workflow list: the More menu's Pinned section.
  async function loadPins(token) {
    let pins = null;
    let list = null;
    try { pins = typeof deps.pins === 'function' ? await deps.pins() : null; } catch { pins = null; }
    try { list = typeof deps.workflows === 'function' ? await deps.workflows() : null; } catch { list = null; }
    if (token !== st.visit) return;
    features.setPins({ ...(Array.isArray(pins) ? { pins } : {}), ...(list && Array.isArray(list.list) ? { workflows: list.list.filter((w) => w && typeof w.id === 'string') } : {}) });
  }

  // ---- visits ----------------------------------------------------------------------------------------------------
  function visible() {
    if (page && page.dataset.view !== 'home') return false;
    if (section && (section.hidden || section.classList.contains('hidden'))) return false;
    return true;
  }
  function visit() {
    st.visiting = true;
    hero.start();
    const token = ++st.visit;
    presets = null;
    void loadFlags(token);
    void loadPins(token);
    void loadPresets(token);
    features.loadDesigns();   // the designs list, when it shows (Design in front, open)
  }
  function leave() {
    st.visiting = false;
    hero.stop();
    st.visit += 1;
    features.closeMenu();
  }
  function sync() {
    const v = visible();
    if (v && !st.visiting) visit();
    else if (!v && st.visiting) leave();
  }
  const mo = typeof win.MutationObserver === 'function' ? new win.MutationObserver(sync) : null;
  if (mo && page) mo.observe(page, { attributes: true, attributeFilter: ['data-view'] });
  if (mo && section) mo.observe(section, { attributes: true, attributeFilter: ['class', 'hidden'] });
  sync();

  return {
    /** update({ flags? }): the switches changed (the design flag with them). `flags` are the More menu's; anything else is a no-op. */
    update(data) {
      if (!data || typeof data !== 'object') return;
      if (data.flags) features.setFlags(data.flags);
      if (typeof deps.designOn === 'function') features.setDesignOn(deps.designOn());
      if (st.visiting) features.loadDesigns();   // the flag back on: an open list shows, loaded
    },
    /** The Design tab in front; `{ designs: true }` opens the list (neither stored). Loaded at once on a visited home;
     *  before the visit (an address that runs this ahead of the observer's records) the visit loads it, once. */
    showDesign(opts) {
      features.showDesign(opts);
      if (st.visiting) features.loadDesigns();
    },
    /** A design-* frame (live tiles); dropped while the home is not visited (the visit reads the list anew). */
    pushDesignFrame(f) { if (st.visiting) features.pushDesignFrame(f); },
    /** A hello (the socket is back): the designs list again, on a visited home. */
    onHello() { if (st.visiting) features.loadDesigns(); },
    /** The intent add-on's transformSend (every Ask send): a send from the home arms the hero → dock glide. */
    armFlip() { return !!page && page.dataset.view === 'home' && flip.arm(); },
    /** A design format is set: the hero names it ("What should worca design?"); null gives the rotation back. */
    setDesignVerb(on) { hero.setVerb(on ? 'design' : null); },
    destroy() {
      if (mo) mo.disconnect();
      host.removeEventListener('scroll', onHomeScroll);
      leave();
      flip.destroy();
      features.destroy();
      title.remove();
      body.remove();
    },
  };
}
