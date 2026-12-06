// ui/public/side-quick.mjs — the sidebar's quick strip (#side-quick): Chat, Runs, Schedules and Workflows as icons under
// the logo row. It shows once the main menu has scrolled out of #side-scroll, so the four pages stay one click away
// while the chats fill the band. Its badges and its buttons' names mirror the menu's: app.js's painters write the menu
// by id, and sync() copies them over (ids stay unique). Pure DOM; app.js owns the listeners (paintSideEdges).

/** True once the menu's bottom has reached the band's scroll top (1px of slack). Non-finite input: false. */
export function quickStripShown({ scrollTop, menuBottom } = {}) {
  if (typeof scrollTop !== 'number' || typeof menuBottom !== 'number' || !Number.isFinite(scrollTop) || !Number.isFinite(menuBottom)) return false;
  return menuBottom <= scrollTop + 1;
}

/**
 * `strip` is #side-quick, `scroller` #side-scroll, `menu` its nav. paint() shows or hides the strip; sync() copies each
 * `[data-mirror="<id>"]` badge's `hidden` and text from that element, and each button's aria-label and title from the
 * menu row with the same data-nav (removed when the row has none). A missing source is skipped. No listeners.
 */
export function mountSideQuick({ doc, strip, scroller, menu }) {
  // The menu's bottom in the band's scroll coordinates. Measured from the two boxes, never from offsetTop: neither
  // .sidebar nor the band is positioned, so offsetTop counts from <body> (the logo row, and the strip once it shows),
  // which showed the strip ~84px late and flipped it near the boundary. The two boxes move together, so the strip's
  // own 36px never changes the answer.
  const menuBottom = () => menu.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top - (scroller.clientTop || 0) + scroller.scrollTop;
  function paint() {
    if (!strip || !scroller || !menu) return;
    strip.hidden = !quickStripShown({ scrollTop: scroller.scrollTop, menuBottom: menuBottom() });
  }
  function sync() {
    if (!strip) return;
    for (const b of strip.querySelectorAll('[data-mirror]')) {
      const src = doc.getElementById(b.dataset.mirror);
      if (!src) continue;
      if (b.hidden !== src.hidden) b.hidden = src.hidden;
      if (b.textContent !== src.textContent) b.textContent = src.textContent;
    }
    for (const btn of strip.querySelectorAll('button[data-nav]')) {
      const row = menu ? menu.querySelector(`button[data-nav="${btn.dataset.nav}"]`) : null;
      if (!row) continue;
      for (const attr of ['aria-label', 'title']) {
        const v = row.getAttribute(attr);
        if (v == null) btn.removeAttribute(attr);
        else if (btn.getAttribute(attr) !== v) btn.setAttribute(attr, v);
      }
    }
  }
  return { paint, sync, destroy() {} };
}
