// ui/public/scheduled-runs/schedule-links.mjs
// The Schedules page's hash links, in one module of their own: the Runs list, global search, the chat cards and
// app.js build and read them here, so none of them imports the page's view (runs-list.mjs is imported by
// schedule-sheet.mjs, which the view imports).
//
//   #schedules                 the page
//   #schedules/t:<ticketId>    one one-off, chain member or chain head, opened in place
//   #schedules/s:<scheduleId>  one series, opened in place
//   #schedules/activity | once | repeating   old tab links: they land on the page (activity goes to Done)

export const SCHEDULE_ROUTE = 'schedules';

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/** The link to one item: a series (or any occurrence of one) by its schedule id, else a ticket, else the page. */
export function scheduleHref({ ticketId = null, scheduleId = null } = {}) {
  if (scheduleId) return `#${SCHEDULE_ROUTE}/s:${encodeURIComponent(scheduleId)}`;
  if (ticketId) return `#${SCHEDULE_ROUTE}/t:${encodeURIComponent(ticketId)}`;
  return `#${SCHEDULE_ROUTE}`;
}

/** The part after `#schedules/` as what the page should show. A word it does not know is an old link: the page. */
export function parseScheduleParam(param) {
  const p = String(param ?? '');
  if (!p) return { open: null, done: false, legacy: false };
  if (p === 'activity') return { open: null, done: true, legacy: true };
  const m = /^([ts]):(.+)$/.exec(p);
  if (m) {
    let id = null;
    try { id = decodeURIComponent(m[2]); } catch { id = null; }
    if (id && ID_RE.test(id)) return { open: { kind: m[1] === 't' ? 'ticket' : 'series', id }, done: false, legacy: false };
  }
  return { open: null, done: false, legacy: true };
}
