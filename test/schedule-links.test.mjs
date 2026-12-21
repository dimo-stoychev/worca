// test/schedule-links.test.mjs
// The Schedules page's hash links: one place builds `#schedules/t:<id>` / `#schedules/s:<id>` and reads them back,
// so the Runs list, search, chat and app.js never spell the route by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleHref, parseScheduleParam, SCHEDULE_ROUTE } from '../ui/public/scheduled-runs/schedule-links.mjs';

test('scheduleHref: series wins, then ticket, then the page; ids are encoded', () => {
  assert.equal(SCHEDULE_ROUTE, 'schedules');
  assert.equal(scheduleHref({ ticketId: 't_1', scheduleId: 'sch_0badbeef' }), '#schedules/s:sch_0badbeef');
  assert.equal(scheduleHref({ scheduleId: 'sch_0badbeef' }), '#schedules/s:sch_0badbeef');
  assert.equal(scheduleHref({ ticketId: 'abc-123' }), '#schedules/t:abc-123');
  assert.equal(scheduleHref({ ticketId: null, scheduleId: null }), '#schedules');
  assert.equal(scheduleHref(), '#schedules');
  assert.equal(scheduleHref({ ticketId: 'a b/c' }), '#schedules/t:a%20b%2Fc');
  assert.equal(scheduleHref({ scheduleId: 'x?y' }), '#schedules/s:x%3Fy');
});

test('parseScheduleParam: empty, activity, once, repeating, t:, s:, a bad id, a stranger word', () => {
  const none = { open: null, done: false, legacy: false };
  assert.deepEqual(parseScheduleParam(''), none);
  assert.deepEqual(parseScheduleParam(undefined), none);
  assert.deepEqual(parseScheduleParam(null), none);
  assert.deepEqual(parseScheduleParam('activity'), { open: null, done: true, legacy: true });
  assert.deepEqual(parseScheduleParam('once'), { open: null, done: false, legacy: true });
  assert.deepEqual(parseScheduleParam('repeating'), { open: null, done: false, legacy: true });
  assert.deepEqual(parseScheduleParam('t:abc_DEF-123'), { open: { kind: 'ticket', id: 'abc_DEF-123' }, done: false, legacy: false });
  assert.deepEqual(parseScheduleParam('s:sch_0badbeef'), { open: { kind: 'series', id: 'sch_0badbeef' }, done: false, legacy: false });
  // An encoded id that decodes to a valid one is read back (what scheduleHref writes).
  assert.deepEqual(parseScheduleParam('t:ab%2Dc'), { open: { kind: 'ticket', id: 'ab-c' }, done: false, legacy: false });
  for (const bad of ['t:', 's:', 't:a b', 't:a/b', `t:${'x'.repeat(81)}`, 'x:abc', 't:%E0%A4%A', 's:<img>']) {
    assert.deepEqual(parseScheduleParam(bad), { open: null, done: false, legacy: true }, bad);
  }
  assert.deepEqual(parseScheduleParam(`t:${'x'.repeat(80)}`).open, { kind: 'ticket', id: 'x'.repeat(80) });
  assert.deepEqual(parseScheduleParam('stranger'), { open: null, done: false, legacy: true });
});
