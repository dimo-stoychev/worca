// ui/public/tool-design.mjs — the tool panel's Design tab (docs/design.md, "In the chat"): a design chat's stage
// (preview, builds, agents, pictures, Export) beside its chat. The stage belongs to the chat's design studio
// (design/studio.mjs), which app.js keeps for the chat's ACTIVE design; this kind only lends it the tab's host. Its
// icon and + row show on a design chat only, and it needs no project folder (most designs have No project).
// One Design tab per design: a tab keeps its design in `state.designId` (and its title), and shows the studio's stage
// only when that is its design. Bringing another design's tab forward asks the chat to make that design the active one
// (`onFocus`); the chat then rebuilds its studio and `ready` gives the tab the stage.

export const DESIGN_ONLY = 'Only a design chat has a design.';
export const DESIGN_GONE = 'This design is no longer in this chat.';
const COULD_NOT = 'Could not open this design.';

/** `studioFor(threadId)` → the open design chat's studio (designId, attachStage/detachStage), or null. The panel can
 *  mount the tab before the chat's studio exists (a design chat opened with its panel open): the tab waits, and
 *  `ready(threadId)` (app.js, once the studio is made) gives it the stage when it is the tab of the studio's design.
 *  `onFocus(threadId, designId)` → Promise<{ok:true} | {ok:false, code?, error?}>: make that design the chat's active
 *  one (app.js → the ask panel's focusDesign). */
export function createDesignKind({ doc, studioFor, onFocus = null }) {
  const studioOf = (scope) => (scope && scope.type === 'chat' ? studioFor(scope.id) : null);
  let waiting = null;   // { tab, host }: a mounted tab that shows no stage (its chat has no studio yet, or another design)
  let shown = null;     // { tab, host, studio }: the mounted tab whose host holds that studio's stage
  let api = null;       // the panel's kind api of the last mount (setTabState)
  const idOf = (tab) => (typeof tab?.state?.designId === 'string' && tab.state.designId) || null;
  const titleOf = (tab) => (typeof tab?.state?.title === 'string' && tab.state.title) || 'Design';

  /** docs/design-system.md: the empty line, with an optional button. */
  function line(host, head, why, button = null) {
    const el = doc.createElement('div');
    el.className = 'empty-line';
    const t = doc.createElement('span');
    t.className = 'el-t';
    t.textContent = head;
    el.append(t);
    if (why) {
      const w = doc.createElement('span');
      w.textContent = why;
      el.append(w);
    }
    if (button) el.append(button);
    host.replaceChildren(el);
  }
  const opening = (w) => line(w.host, `Opening ${titleOf(w.tab)}…`, '');
  /** A tab with no design yet takes the studio's: its design and title. */
  function stamp(tab, studio) {
    const title = typeof studio.title === 'string' && studio.title ? studio.title : null;
    api?.setTabState?.(tab.id, { designId: studio.designId, ...(title ? { title } : {}) });
  }
  function attach(tab, host, studio) {
    waiting = null;
    shown = { tab, host, studio };
    return studio.attachStage(host);
  }
  /** Ask the chat to make the waiting tab's design the active one; a refusal says why and offers to ask again. */
  async function focus(w) {
    const designId = idOf(w.tab);
    let r = null;
    try { r = onFocus ? await onFocus(w.tab.scope.id, designId) : { ok: false, code: 'NOT_HERE' }; } catch (e) { r = { ok: false, error: e?.message }; }
    if (waiting !== w || r?.ok) return;   // the tab left, or the chat follows (ready gives the stage)
    if (r?.code === 'NOT_IN_CHAT') { line(w.host, 'No design here', DESIGN_GONE); return; }
    const again = doc.createElement('button');
    again.type = 'button';
    again.className = 'btn';
    again.textContent = 'Show this design';
    again.addEventListener('click', () => {
      if (waiting !== w) return;
      opening(w);
      void focus(w);
    });
    line(w.host, titleOf(w.tab), (typeof r?.error === 'string' && r.error) || COULD_NOT, again);
  }

  return {
    kind: 'design', label: 'Design', icon: 'design', order: 5,
    strip: true, onlyWhenAvailable: true, folderless: true,
    unavailable: (view) => (studioOf(view && view.side) ? null : DESIGN_ONLY),
    title: (tab) => titleOf(tab),
    /** The tab the Design icon shows among the kind's tabs in view: the studio's design's, else one with no design yet,
     *  else a new one ('fresh'); null with no studio (the panel's newest). */
    pick(candidates) {
      const list = Array.isArray(candidates) ? candidates : [];
      const studio = list.map((t) => studioOf(t.scope)).find(Boolean) || null;
      if (!studio) return null;
      const mine = list.filter((t) => studioOf(t.scope) === studio);
      return mine.find((t) => idOf(t) === studio.designId) || mine.find((t) => !idOf(t)) || 'fresh';
    },
    mount(tab, host, kindApi) {
      if (kindApi) api = kindApi;
      const studio = studioOf(tab.scope);
      if (!studio) {
        waiting = { tab, host };
        line(host, 'No design here', DESIGN_ONLY);
        return undefined;
      }
      const want = idOf(tab);
      if (!want) stamp(tab, studio);
      if (!want || want === studio.designId) return attach(tab, host, studio);
      // Another design of the chat: it becomes the active one, unless the panel showed another tab in this same task
      // (a chat opening brings its active design's tab forward: that never asks).
      const w = { tab, host };
      waiting = w;
      shown = null;
      opening(w);
      queueMicrotask(() => { if (waiting === w) void focus(w); });
      return undefined;
    },
    unmount(tab) {
      if (waiting && waiting.tab.id === tab.id) waiting = null;
      if (shown && shown.tab.id === tab.id) {
        const { studio } = shown;
        shown = null;
        studio.detachStage();   // the studio it held, which a rebuild may have replaced already
      }
    },
    /** The design chat `threadId` has its studio now (it opened, or its active design changed): a tab of it on screen
     *  takes the stage only when it is the tab of the studio's design, or has no design yet. Any other design's tab
     *  shows that it waits for its design and asks for nothing: a new design never takes another design's tab. */
    ready(threadId) {
      const w = waiting && waiting.tab.scope?.id === threadId ? waiting : (shown && shown.tab.scope?.id === threadId ? shown : null);
      const studio = w ? studioOf(w.tab.scope) : null;
      if (!studio || (w === shown && shown.studio === studio)) return;   // the studio it shows already
      const want = idOf(w.tab);
      if (want && want !== studio.designId) {
        shown = null;
        waiting = { tab: w.tab, host: w.host };
        opening(waiting);
        return;
      }
      if (!want) stamp(w.tab, studio);
      w.host.replaceChildren();
      void attach(w.tab, w.host, studio);
    },
  };
}
