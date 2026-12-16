// ui/public/design/view.mjs — the Design page (behind the design flag): the view app.js routes to. `#design` draws
// nothing here: app.js sends it to the Chat home (#chat) with the Design tab in front and Your designs open
// (chat/home-features.mjs). A design opens as its chat on the Chat page (studio.mjs, docs/design.md "In the chat"):
// `#design/<id>` hands the id to `openDesign`, which routes there. Nothing here runs at load time: no window,
// document or timers until mountDesignView is called, and mount and leave start none.

/** A design id as P2 mints it; anything else on `#design/…` goes back to `#design`. */
const DESIGN_ID = /^d_[0-9a-f]{12}$/;

/**
 * Mount the page. `route(p)` moves the hash (`''` is `#design`) and `openDesign(id)` opens a design's chat; without
 * `openDesign`, `#design/<id>` goes back to `#design`. The mount also sets `win.__design` (the proof hook, as
 * `window.__wfv`).
 * @param {{win?: Window, route?: (p: string) => void, openDesign?: (id: string) => unknown}} [deps]
 */
export function mountDesignView(deps = {}) {
  const { win, route, openDesign } = deps;
  let shown = false;

  const view = {
    /** `''` draws and fetches nothing (app.js shows the Chat home's Your designs); a design id opens its chat; anything else goes
     *  back to `#design`. */
    async show(param = '') {
      const id = typeof param === 'string' ? param : '';
      shown = true;
      if (id !== '' && DESIGN_ID.test(id) && typeof openDesign === 'function') {
        await openDesign(id);
        return;
      }
      if (id !== '') route?.('');
    },
    leave() {
      if (!shown) return;
      shown = false;
    },
    destroy() {
      view.leave();
      if (win && win.__design?.view === view) delete win.__design;
    },
  };
  if (win) win.__design = { view };
  return view;
}
