// ui/public/activity-menu.mjs — the top bar's Activity button and its one panel: Needs you (dense rows), Recent, then
// "See all activity". The button carries one badge (activity-model.mjs badgeState): the amber Needs you count, else a
// neutral count of activity newer than the seen marker. Rows are links: a click or Enter opens the run and closes the
// panel. side-flyout.mjs places it ('down', under the button) and closes it (the shared Escape stack, an outside
// click, focus leaving), keeping aria-expanded. Opening writes the seen marker (SEEN_KEY, ms); a refresh never does,
// except the very first one on a fresh install, which starts the marker at "now" so the badge reads 0.
//
//   const menu = createActivityMenu({ doc, win, button, badge, pop, getCounts, getRuns, navigate, storage, now });
//   menu.refresh()   the badge (every updateNavCounts) and, while open, the list
//   menu.seenAt()    the marker (ms), null until the first refresh or open
//
// getCounts() → { needs, fresh } (activityModel(...).counts, built by app.js with menu.seenAt()); getRuns() → { live,
// history, active, designs, groups } (the full items, read only while open); navigate(hash) routes.
import { createFlyout } from './side-flyout.mjs';
import { activityModel, badgeState, SEEN_KEY, SECTION_EMPTY } from './activity-model.mjs';
import { icon } from './icons.mjs';

export function createActivityMenu({
  doc = globalThis.document, win = globalThis.window, button, badge, pop,
  getCounts, getRuns, navigate, storage = null, now = () => Date.now(),
}) {
  const ui = { sig: '', seen: null };
  const make = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function readSeen() {
    if (ui.seen != null) return ui.seen;
    let v = null;
    try { v = storage ? Number(storage.getItem(SEEN_KEY)) : null; } catch { v = null; }
    if (Number.isFinite(v) && v > 0) ui.seen = v;
    return ui.seen;
  }
  function writeSeen(ms) {
    ui.seen = ms;
    try { if (storage) storage.setItem(SEEN_KEY, String(ms)); } catch { /* storage off: the marker lives in memory */ }
  }

  const needsH = make('h3', 'activity-sec-h', 'Needs you');
  needsH.id = 'activity-needs-h';
  const needsSec = make('section', 'activity-sec');
  needsSec.setAttribute('aria-labelledby', needsH.id);
  const recentH = make('h3', 'activity-sec-h', 'Recent');
  recentH.id = 'activity-recent-h';
  const recentSec = make('section', 'activity-sec is-recent');
  recentSec.setAttribute('aria-labelledby', recentH.id);
  const seeAll = make('a', 'activity-foot-link', 'See all activity');
  seeAll.setAttribute('href', '#runs');
  const foot = make('div', 'activity-foot');
  foot.append(seeAll);
  pop.replaceChildren(needsSec, recentSec, foot);

  const fly = createFlyout({ doc, win, trigger: button, menu: pop, mode: 'down', onOpen: opened });

  function needEl(r) {
    const a = make('a', 'activity-row');
    a.setAttribute('href', r.href);
    a.dataset.key = r.key;
    const top = make('span', 'activity-row-top');
    const pill = make('span', 'activity-pill', r.pill.text);
    pill.dataset.tone = r.pill.tone;
    top.append(make('span', 'activity-row-title', r.title), pill);
    const sub = make('span', 'activity-row-sub');
    if (r.project) sub.append(make('span', 'activity-row-project', r.project));
    if (r.meta) {
      const meta = make('span', 'activity-row-meta', r.meta);
      meta.title = r.meta;
      sub.append(meta);
    }
    a.append(top, sub);
    return a;
  }
  function recentEl(r) {
    const a = make('a', 'activity-recent-row');
    a.setAttribute('href', r.href);
    a.dataset.key = r.key;
    a.append(icon(doc, r.icon, 14, 'activity-recent-ic'), make('span', 'activity-recent-t', r.text), make('span', 'activity-recent-time', r.time));
    return a;
  }
  const links = () => [...pop.querySelectorAll('.activity-row, .activity-recent-row, .activity-foot-link')];

  /** Paint the sections. A repaint that changes no row leaves the DOM alone; a focused row keeps focus across one that does. */
  function render() {
    const m = activityModel({ ...getRuns(), now: now(), seenAt: readSeen() });
    const sig = JSON.stringify([m.needs.map((r) => [r.key, r.href, r.title, r.project, r.pill.text, r.meta]), m.recent.map((r) => [r.key, r.href, r.icon, r.text, r.time])]);
    if (sig === ui.sig) return;
    ui.sig = sig;
    const a = doc.activeElement;
    const focused = a && pop.contains(a) ? a.dataset.key || 'foot' : '';
    needsSec.replaceChildren(needsH, ...(m.needs.length ? m.needs.map(needEl) : [make('p', 'activity-empty', SECTION_EMPTY.needs)]));
    recentSec.replaceChildren(recentH, ...(m.recent.length ? m.recent.map(recentEl) : [make('p', 'activity-empty', SECTION_EMPTY.recent)]));
    if (focused) (links().find((x) => (x.dataset.key || 'foot') === focused) || seeAll).focus();
  }

  function opened() {
    ui.sig = '';
    writeSeen(now());
    render();
    refresh();
    fly.reposition();
  }

  pop.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = links();
    const i = list.indexOf(doc.activeElement);
    const to = e.key === 'ArrowDown' ? i + 1 : i - 1;
    e.preventDefault();
    if (to >= 0 && to < list.length) list[to].focus();
  });
  // A row or the link: close, then route. A pointer close lets go of focus, a keyboard one (Enter: e.detail 0) hands it
  // back to the button. A modified click is the browser's.
  pop.addEventListener('click', (e) => {
    const t = e.target.closest('.activity-row, .activity-recent-row, .activity-foot-link');
    if (!t || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    fly.close(e.detail === 0 ? {} : { blur: true });
    navigate(t.getAttribute('href'));
  });
  // A keyboard open lands on the first row or link (createFlyout focuses menu items; this panel has links).
  button.addEventListener('click', (e) => {
    if (e.detail === 0 && fly.isOpen()) (links()[0] || seeAll).focus();
  });

  function refresh() {
    if (readSeen() == null) writeSeen(now());   // a fresh install: nothing is new yet
    const b = badgeState(getCounts());
    badge.textContent = b.text;
    badge.hidden = !b.n;
    if (b.tone) badge.dataset.tone = b.tone; else delete badge.dataset.tone;
    if (b.title) button.title = b.title; else button.removeAttribute('title');
    if (fly.isOpen()) render();
  }

  return {
    refresh, seenAt: readSeen,
    open: (o) => fly.open(o), close: (o) => fly.close(o), isOpen: () => fly.isOpen(),
  };
}
