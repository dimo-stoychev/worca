// ui/public/design/studio.mjs — a chat with a design on the Chat page (docs/design.md, "In the chat"). The chat stays a
// plain chat: its transcript draws the design's cards through `paintCard`, and the slot above its composer holds the
// design's dock (chat.mjs inline: the plan, the build's questions and feed; its pins, Point and gear join the chat's
// composer); the tool panel's
// Design tab holds its stage (stage.mjs: the preview, the HUD and agents, the deck rail or film bar, Export). The two
// halves share one picture log and one plan list. The stage lives only while its tab is on screen: `attachStage` builds
// it into the tab and opens it from a fresh GET, `detachStage` destroys it, as the Design page's studio did on a leave.
// Only the person's view settings (viewport, zoom and scroll, slide, film time, HUD) come back, from design-memory.mjs,
// after a version check; never the design's data. Nothing runs when this file loads.
import { LIVE_BUILD, pinLabel } from './stage-model.mjs';
import { createStage } from './stage.mjs';
import { createPlanList } from './plan-list.mjs';
import { designMoreMenu, kindWord, takeStart } from './library.mjs';
import { createDesignExport } from './export-dialog.mjs';
import { createPictureLog } from './pictures.mjs';
import { iconSvg } from '../icons.mjs';
import { closeMenus, toggleMenu } from '../workflows/menu.mjs';

/** The store's OPEN_BUILD_STATUSES: a build in one is open (a paused one too), and the store refuses a delete. */
const OPEN_BUILD = Object.freeze([...LIVE_BUILD, 'paused']);
const isObject = (v) => typeof v === 'object' && v !== null;
const enc = encodeURIComponent;

/**
 * @param {{doc: Document, win: Window, host: HTMLElement, designId: string, fetch: Function, sendWs?: Function,
 *   renderMarkdown?: Function, confirm?: Function, prompt?: Function, navigate?: (hash: string) => void,
 *   createChat: (o: object) => object, showStage?: () => Promise<unknown>, setTitle?: (title: string) => void,
 *   headSlot?: HTMLElement, setComposer?: (ext: object) => ({refresh: () => void, restore: (text: string) => void}|null),
 *   designs?: {id: string, title: string, kind: string}[], onSwitch?: (designId: string) => void}} deps
 *   `designs` are the chat's designs (oldest first); with two or more and `onSwitch`, the head's title of the design is a
 *   switch whose menu lists them, and picking another calls `onSwitch(id)`.
 *   `host` is the chat column's slot; `headSlot` sits beside the chat's title in its head and takes the design's kind and
 *   its ⋯ (All designs, Rename, Delete), so the chat keeps one head row; `showStage()` opens the tool panel's Design tab
 *   (it resolves once the stage is attached, or when it cannot be); `setTitle` repaints the Chat head after a Rename;
 *   `setComposer` hands the dock's pins, Point, gear and send to the Chat page's composer (ask-panel setComposerExt),
 *   which a design chat uses as every chat does.
 */
export function createDesignStudio({ doc, win, host, designId, fetch: fetchFn, sendWs = () => {}, renderMarkdown = null,
  confirm = null, prompt = null, navigate = () => {}, createChat, showStage = () => Promise.resolve(), setTitle = () => {}, headSlot = null,
  setComposer = null, onCards = () => {}, onDeleted = null, designs: designList = [], onSwitch = null, memory = null }) {
  const send = (msg) => { try { sendWs(msg); } catch { /* the socket is down: a hello re-subscribes */ } };
  const make = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (cls, text, attrs) => { const b = make('button', cls, text); b.type = 'button'; for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v); return b; };
  const pictures = createPictureLog({ designId });
  const planList = createPlanList({
    doc,
    onRetry: (sectionId) => withStage().then((stage) => (stage ? stage.resume({ sections: [sectionId] }) : Promise.reject(new Error('The design is not open')))),
    onDetails: (agentId) => { void withStage().then((stage) => stage?.showAgent(agentId)); },
  });
  const st = { destroyed: false, design: null, status: '', chat: null, more: null, stage: null, exp: null, stageHost: null,
    busy: false, opening: null, composer: null, designs: Array.isArray(designList) ? designList.slice() : [], kindEl: null, moreBtn: null,
    switchMenu: null, onPageHide: null };
  const root = make('div', 'dz-chat dz-chat-in-chat');
  host.replaceChildren(root);

  /** The stage, opening the Design tab first when it is not on screen (Point at the page, a plan row's Retry). */
  async function withStage() {
    if (st.stage) return st.stage;
    try { await showStage(); } catch { /* the panel could not open */ }
    if (st.opening) await st.opening;
    return st.stage;
  }

  async function loadDetail() {
    try {
      const res = await fetchFn(`/api/design/${enc(designId)}`);
      const detail = res.ok ? await res.json() : null;
      const design = isObject(detail) && isObject(detail.design) && detail.design.id === designId ? detail.design : null;
      return { status: res.status, detail: design ? detail : null, design };
    } catch {
      return { status: 0, detail: null, design: null };
    }
  }

  async function loadPictures() {
    let rows = null;
    try {
      const res = await fetchFn(`/api/design/${enc(designId)}/pictures`);
      rows = res.ok ? await res.json() : null;
    } catch { rows = null; }
    if (!st.destroyed && Array.isArray(rows)) pictures.load(rows);
  }

  function paintMissing(status) {
    if (status === 404) memory?.forget(designId);
    const line = make('div', 'empty-line is-err');   // docs/design-system.md: the error line
    line.setAttribute('role', 'alert');
    const acts = make('span', 'el-acts');
    if (status !== 404) {
      const retry = btn('btn btn-sm', 'Try again', { 'data-dz-retry': '' });
      retry.addEventListener('click', () => { void open(); });
      acts.append(retry);
    }
    const all = btn('btn btn-sm btn-quiet', 'All designs', { 'data-dz-all': '' });
    all.addEventListener('click', () => navigate('#design'));
    acts.append(all);
    line.append(make('span', 'el-t', status === 404 ? 'Design not found' : 'Could not load the design'), acts);
    root.replaceChildren(line);
  }

  /** The head's design facts: with two or more designs in the chat, a switch named after this design (its menu lists
   *  the chat's designs), then its kind as a quiet word, then ⋯ (All designs, Rename, Delete). */
  function paintHead(design) {
    st.kindEl = make('span', 'chat-head-kind', kindWord(design.kind));
    st.moreBtn = btn('btn btn-sm btn-quiet btn-icon chat-head-btn', null, { 'aria-label': 'More', title: 'More', 'data-dz-more': '' });
    st.moreBtn.innerHTML = iconSvg('more', 16);
    repaintHead();
    return st.moreBtn;
  }
  /** The head again: only the switch is new. The kind word and ⋯ (whose menu is bound to that button) stay in place. */
  function repaintHead() {
    if (!st.kindEl || st.destroyed || !headSlot) return;
    const sw = switchButton();
    if (st.kindEl.parentNode !== headSlot) { headSlot.replaceChildren(...(sw ? [sw] : []), st.kindEl, st.moreBtn); return; }
    for (const old of [...headSlot.querySelectorAll(':scope > [data-dz-switch]')]) old.remove();
    if (sw) headSlot.insertBefore(sw, st.kindEl);
  }
  /** The switch between the chat's designs, or null with fewer than two (a one-design chat's head is as before). */
  function switchButton() {
    if (st.designs.length < 2 || typeof onSwitch !== 'function' || !st.design) return null;
    const title = st.design.title || 'Untitled design';
    const b = btn('btn btn-sm btn-quiet chat-head-switch', null, { 'data-dz-switch': '', 'aria-haspopup': 'menu', 'aria-label': `Switch design: ${title}` });
    const icon = make('span', 'chat-head-switch-icon');
    icon.innerHTML = iconSvg('chevron-down', 14);
    b.append(make('span', 'chat-head-switch-label', title), icon);
    b.addEventListener('click', () => {
      const items = st.designs.map((d) => ({ label: d.title || 'Untitled design', hint: kindWord(d.kind), checked: d.id === designId,
        onSelect: () => { if (d.id !== designId) onSwitch(d.id); } }));
      st.switchMenu = toggleMenu({ doc, anchor: b, label: 'Designs in this chat', items });
    });
    return b;
  }

  async function open() {
    const { status, design } = await loadDetail();
    if (st.destroyed) return;
    if (!design) { paintMissing(status); return; }
    st.design = design;
    st.status = typeof design.status === 'string' ? design.status : '';
    const moreBtn = paintHead(design);
    const slot = make('div', 'dz-chat-slot');
    root.replaceChildren(slot);
    st.chat = createChat({
      doc, host: slot, design, fetch: fetchFn, sendWs: send, renderMarkdown, confirm,
      setPick: (on) => { if (st.stage) st.stage.setPick(on); else if (on) void withStage().then((stage) => stage?.setPick(true)); },
      onRestored: () => st.stage?.loadRunDoc(),
      planList,
      unpin: (pinId, path) => st.stage?.unpin(pinId, path),
      // An empty stage says the chat is reading the request, instead of showing a blank page.
      onBusy: (on) => { st.busy = !!on; st.stage?.setChatBusy(on); },
      // The first message a new design was made with (library.mjs startDesign) goes through the dock's own send, once.
      initial: takeStart(designId),
      pictures,
      // The Chat page draws the chat and sends (setComposer): the dock keeps the plan, the build, its live line and note.
      inline: !!setComposer,
      onCards,
      onComposerChange: () => st.composer?.refresh(),
      restore: (text) => st.composer?.restore(text),
    });
    if (setComposer && st.chat.composer) {
      st.composer = setComposer({ ...st.chat.composer }) || null;
    }
    try { onCards(); } catch { /* the Chat page's own trouble */ }   // the transcript's design cards, drawn before the dock was up
    st.more = designMoreMenu({
      doc, win, button: moreBtn, getDesign: () => st.design, fetch: fetchFn, confirm, prompt, navigate, library: true,
      buildLive: () => OPEN_BUILD.includes(st.status), onDeleted, onForget: (id) => memory?.forget(id),
      onRenamed: (row) => {
        if (typeof row.title !== 'string' || !row.title) return;
        st.design.title = row.title;
        st.designs = st.designs.map((d) => (d.id === designId ? { ...d, title: row.title } : d));
        setTitle(row.title);
        repaintHead();
      },
    });
    void loadPictures();
    if (st.stageHost) await buildStage(st.stageHost);
  }

  /** The stage into the Design tab: opened from a fresh GET, so a round that ended while the tab was away shows. */
  async function buildStage(stageHost) {
    if (!st.design || st.stage || st.destroyed) return;
    const el = make('section', 'dz-stage');
    el.setAttribute('aria-label', 'Stage');
    stageHost.replaceChildren(el);
    const stage = createStage({
      doc, win, host: el, design: st.design, fetch: fetchFn, sendWs: send, pictures,
      onPicked: (p) => { st.chat?.addPin?.({ ...p, label: pinLabel(stage.model(), p) }); },
      onPlan: (rows) => { planList.paint(rows); },
      onExport: () => st.exp?.toggle(),
    });
    st.stage = stage;
    st.exp = createDesignExport({ doc, win, fetch: fetchFn, getDesign: () => st.design, anchor: stage.exportSlot });
    st.exp.setReady(st.status === 'done');
    if (st.busy) stage.setChatBusy(true);
    const { detail, design } = await loadDetail();
    if (st.stage !== stage) return;
    if (design) { st.design = { ...st.design, ...design }; st.status = typeof design.status === 'string' ? design.status : st.status; st.exp.setReady(st.status === 'done'); }
    await stage.open(detail || { design: st.design });
    if (st.stage !== stage) return;
    // The view the person left, put back on the freshly opened stage; one for a design that changed since is dropped.
    const saved = memory?.viewOf(designId);
    if (saved && stage.restoreView(saved) === 'dropped') memory.dropView(designId);
    if (memory) {
      st.onPageHide = () => memory.saveView(designId, stage.viewState());
      win.addEventListener('pagehide', st.onPageHide);
    }
  }

  const ready = open();

  function detachStage() {
    st.stageHost = null;
    st.opening = null;
    const { stage, exp } = st;
    st.stage = null;
    st.exp = null;
    // A stage that never opened has no view (null): a quick switch cannot wipe a good saved one.
    if (stage) memory?.saveView(designId, stage.viewState());
    if (st.onPageHide) { win.removeEventListener('pagehide', st.onPageHide); st.onPageHide = null; }
    exp?.destroy();
    stage?.destroy();
  }

  return {
    designId,
    ready,
    /** The tool panel's Design tab mounted `stageHost`: the stage goes there. */
    attachStage(stageHost) {
      if (st.destroyed) return Promise.resolve();
      st.stageHost = stageHost;
      st.opening = ready.then(() => (st.stageHost === stageHost ? buildStage(stageHost) : null));
      return st.opening;
    },
    /** The Design tab left the screen: the stage goes, the chat stays. */
    detachStage,
    hasStage: () => !!st.stage,
    stage: () => st.stage,
    /** A design-* frame: this design's reach the picture log, the stage and the dock; the rest are dropped. */
    pushFrame(f) {
      if (st.destroyed || !isObject(f) || f.designId !== designId) return;
      // A picture lands in the log before the stage and the chat hear its frame, so both read it already counted.
      if (f.type === 'design-picture') pictures.push(f);
      st.stage?.pushFrame(f);
      st.chat?.pushDesignFrame?.(f);
      const status = f.type === 'design-build' ? f.status
        : f.type === 'design-snapshot' && isObject(f.build) && st.stage && f.buildId === st.stage.model().buildId ? f.build.status : null;
      if (typeof status === 'string') { st.status = status; st.exp?.setReady(status === 'done'); }
      else if (f.type === 'design-restored') st.exp?.setReady(true);
    },
    pushAskFrame(f) { st.chat?.pushAskFrame?.(f); },
    /** A design card of the chat's transcript: drawn by the dock once it is open, else false (the caller's fallback), as
     *  is a card of another design of the chat (the dock declines it). */
    paintCard(host, block) { if (!st.chat?.paintCard) return false; return st.chat.paintCard(host, block) !== false; },
    /** The chat's designs changed (a new one, a rename elsewhere): only the head's switch repaints. */
    setDesigns(list) {
      st.designs = Array.isArray(list) ? list.slice() : [];
      repaintHead();
    },
    dropCard(id) { st.chat?.dropCard?.(id); },
    repaintChat() { st.chat?.repaint?.(); },
    onHello(opts) {
      st.stage?.onHello(opts);
      st.chat?.onHello?.();
      pictures.gap();
      void loadPictures();
    },
    destroy() {
      if (st.destroyed) return;
      if (st.switchMenu?.el?.isConnected) closeMenus();
      st.destroyed = true;
      detachStage();
      st.chat?.destroy?.();
      st.more?.destroy();
      planList.destroy();
      headSlot?.replaceChildren();
      root.remove();
    },
  };
}
