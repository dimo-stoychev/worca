// ui/public/scheduled-runs/schedule-calendar.mjs
// The Schedules page's "Any day" month calendar, as DOM: the view (schedules-view.mjs) owns when it opens and closes
// and what a pick does; this module draws one month from `pageModel(...).calendar` and moves the focus inside it.
//
//   paintCalendar(aside, month, { onPick(dayKey), onClose() })
//     month = { title, days: [{ key, n, label, today, other, picked, done, bad, will }] }   (35 or 42 cells, Monday first)
//   focusCalendar(aside)   focus the roving cell (the picked day, else today, else the month's first day)

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const STEP = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

const cells = (aside) => [...aside.querySelectorAll('.sx-cal-day')];

/** Make `cell` the one cell in the grid's tab order. */
function rove(aside, cell) {
  for (const c of cells(aside)) c.tabIndex = c === cell ? 0 : -1;
}

/** The cell that holds the grid's tab stop. */
function rovingCell(aside) {
  const all = cells(aside);
  return all.find((c) => c.tabIndex === 0) || all[0] || null;
}

export function focusCalendar(aside) {
  const cell = rovingCell(aside);
  if (cell) cell.focus();
  return cell;
}

export function paintCalendar(aside, month, { onPick = () => {}, onClose = () => {} } = {}) {
  const days = (month && month.days) || [];
  const grid = el('div', 'sx-cal-grid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', (month && month.title) || 'Month');
  for (const wd of WEEKDAYS) {
    const head = el('span', 'sx-cal-wd', wd);
    head.setAttribute('aria-hidden', 'true');
    grid.append(head);
  }
  for (const d of days) {
    const b = el('button', `day-cell sx-cal-day${d.today ? ' is-today' : ''}${d.other ? ' is-other' : ''}`);
    b.type = 'button';
    b.dataset.day = d.key;
    b.setAttribute('aria-label', d.label);
    b.setAttribute('aria-pressed', d.picked ? 'true' : 'false');
    if (d.today) b.setAttribute('aria-current', 'date');
    b.tabIndex = -1;
    const dots = el('span', 'sx-cal-dots');
    dots.setAttribute('aria-hidden', 'true');
    if (d.done) dots.append(el('i', 'is-done'));
    if (d.bad) dots.append(el('i', 'is-bad'));
    for (let i = 0; i < (d.will || 0); i++) dots.append(el('i', 'is-will'));
    b.append(el('span', '', String(d.n)), dots);
    b.addEventListener('click', () => onPick(d.key));
    grid.append(b);
  }

  const legend = el('div', 'sx-cal-legend');
  const item = (cls, text) => {
    const s = el('span');
    const mark = el('i', cls);
    mark.setAttribute('aria-hidden', 'true');
    s.append(mark, text);
    return s;
  };
  legend.append(item('sx-legend-dot', 'Will start'), item('sx-legend-dot is-done', 'Finished'), item('sx-legend-bar', 'Problem'));

  aside.replaceChildren(el('h2', '', (month && month.title) || ''), grid, legend);
  const start = days.findIndex((d) => d.picked);
  const today = days.findIndex((d) => d.today);
  const first = days.findIndex((d) => !d.other);
  const all = cells(aside);
  rove(aside, all[start >= 0 ? start : today >= 0 ? today : Math.max(0, first)] || null);

  // One keydown listener per aside, however often it is painted: it reads the live cells.
  aside.__sxCal = { onClose };
  if (!aside.__sxCalKeys) {
    aside.__sxCalKeys = true;
    aside.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        aside.__sxCal.onClose();
        return;
      }
      const list = cells(aside);
      const at = list.indexOf(e.target);
      if (at < 0) return;
      let to = null;
      if (Object.hasOwn(STEP, e.key)) to = at + STEP[e.key];
      else if (e.key === 'Home') to = at - (at % 7);
      else if (e.key === 'End') to = at - (at % 7) + 6;
      if (to == null) return;
      e.preventDefault();
      const cell = list[Math.max(0, Math.min(list.length - 1, to))];
      rove(aside, cell);
      cell.focus();
    });
  }
}
