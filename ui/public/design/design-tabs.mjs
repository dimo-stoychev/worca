// ui/public/design/design-tabs.mjs — one Design tab per design (docs/design.md, "Several designs in one chat"): which
// tool panel tab a design of a chat shows in, and the tabs of designs that left the chat or were renamed. app.js wires
// it to its tool panel and tab model; every call is a no-op while either is missing.

/** @param {{ panel: () => object|null, model: () => object|null, memory?: object|null }} deps the live tool panel and tab model, or
 *  null; `memory` is design-memory.mjs's object (every call that uses it is a no-op without it) */
export function createDesignTabs({ panel, model, memory = null }) {
  /** The Design tabs of chat `threadId`, in the model's order. */
  const tabsOf = (m, threadId) => m.tabs().filter((t) => t.kind === 'design' && t.scope?.type === 'chat' && t.scope.id === threadId);
  const idOf = (t) => (typeof t?.state?.designId === 'string' && t.state.designId) || null;
  return {
    /** Design `designId` of chat `threadId` comes forward in its own tab: the tab that holds it, else one with no design
     *  yet (it takes this one), else a new tab holding `{designId, title}`. → the tab, or null. */
    async show(threadId, designId, title) {
      const p = panel();
      const m = p ? model() : null;   // asked only once the panel is up (app.js makes the model before it)
      if (!p || !m) return null;
      const list = tabsOf(m, threadId);
      const picked = list.find((t) => idOf(t) === designId) || list.find((t) => !idOf(t)) || null;
      return p.openIn('design', { type: 'chat', id: threadId }, { designId, ...(typeof title === 'string' && title ? { title } : {}) },
        { match: picked ? (t) => t.id === picked.id : null });
    },
    /** A Design tab of chat `threadId` holding design `designId` is in the model. */
    has(threadId, designId) {
      const m = panel() ? model() : null;
      return !!m && tabsOf(m, threadId).some((t) => idOf(t) === designId);
    },
    /** The chat mounted design `designId`: does its Design tab open itself? Only with nothing remembered of it (no seen marker
     *  and no tab of it in the chat): then it opens, as `show`. A remembered design leaves the panel as the person left it
     *  (the panel's own follow restores open or closed and the front tab), except that a head switch hands the front
     *  over: another design's Design tab in front brings this design's tab forward (opened when the panel is open,
     *  focused only when it is closed, never opening it). → 'opened' | 'front' | 'kept'. */
    async remember(threadId, designId, title) {
      const p = panel();
      const m = p ? model() : null;
      if (!p || !m) return 'kept';
      const ours = tabsOf(m, threadId).find((t) => idOf(t) === designId) || null;
      const remembered = !!ours || !!memory?.seen(threadId, designId);
      memory?.markSeen(threadId, designId);
      if (!remembered) { await this.show(threadId, designId, title); return 'opened'; }
      const s = typeof p.stateIn === 'function' ? p.stateIn({ type: 'chat', id: threadId }) : null;
      const f = s?.front;
      // Another design's tab in front, or none selected while this design has a tab (its neighbour just closed): ours comes forward.
      const other = f ? f.kind === 'design' && !!idOf(f) && idOf(f) !== designId : !!ours;
      if (!s || !other) return 'kept';
      if (s.open) { await this.show(threadId, designId, title); return 'opened'; }
      if (ours) { await p.focusTab(ours.id); return 'front'; }
      return 'kept';
    },
    /** Chat `threadId`'s designs are `designs` ({id, title}): a tab of a design not among them closes, except `keep`
     *  (the active design, whose tab shows it); a renamed one takes its new title. A tab with no design is left alone.
     *  An empty list does nothing unless `cleared` (a thread answer without designs reads as an empty list).
     *  A closed tab that was in front would hand over to its neighbour, whose design the neighbour then asks to make
     *  active: `keep`'s tab comes forward in the same task instead (never opening the panel or taking the keyboard focus:
   *  the closes leave the focus where the person is typing),
     *  so a delete elsewhere makes no other design active (D-6). → the ids of the tabs it closed. */
    sync(threadId, designs, { keep = null, cleared = false } = {}) {
      const p = panel();
      const m = p ? model() : null;   // asked only once the panel is up (app.js makes the model before it)
      if (!p || !m) return [];
      const list = Array.isArray(designs) ? designs.filter((d) => d && typeof d.id === 'string') : [];
      if (!list.length && !cleared) return [];
      const closed = [];
      const front = typeof p.view === 'function' ? m.active?.(p.view())?.id || null : null;
      let keepTab = null;
      const byId = new Map(list.map((d) => [d.id, d]));
      for (const t of tabsOf(m, threadId)) {
        const id = idOf(t);
        if (!id) continue;
        if (keep && id === keep) keepTab = t;
        const d = byId.get(id);
        if (!d) {
          if (id !== keep) { closed.push(t.id); void p.closeTab(t.id, { focus: false }); }
          continue;
        }
        if (typeof d.title === 'string' && d.title && d.title !== t.state.title) p.setTabState(t.id, { title: d.title });
      }
      if (keepTab && front && closed.includes(front)) void p.focusTab(keepTab.id);
      memory?.keepInChat(threadId, list.length ? [...list.map((d) => d.id), keep].filter(Boolean) : []);
      return closed;
    },
  };
}
