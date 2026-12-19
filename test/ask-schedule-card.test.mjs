// test/ask-schedule-card.test.mjs
// The pure half of a scheduled Ask card at fire time (#1567): which ticket owns it (a one-off by its run id, a
// series by its schedule id), the refusal a Start by hand gets, and the patch that moves a series card's time on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';

import { cardOwnedByTicket, cardFollowsSeries, cardFailsWithRun, cardStateRefusal, seriesCardTimePatch, followSeriesCard } from '../src/core/ask/schedule-card.mjs';

const oneOff = { state: 'scheduled', runId: 'tk-1', scheduleId: null };
const series = { state: 'scheduled', runId: null, scheduleId: 'sch_aaaa1111', scheduledFor: '2026-11-30T17:00:00.000Z' };
const occurrence = (id) => ({ id, scheduleId: 'sch_aaaa1111' });

test('a scheduled Ask card is owned by its one-off ticket or by any occurrence of the series it follows', async () => {
  await checkRows([
    { name: 'one-off: the ticket it was scheduled as, and no other', run: () => {
      assert.equal(cardOwnedByTicket(oneOff, { id: 'tk-1', scheduleId: null }), true);
      assert.equal(cardOwnedByTicket(oneOff, { id: 'tk-2', scheduleId: null }), false);
      assert.equal(cardOwnedByTicket(oneOff, occurrence('tk-1x')), false, 'a series ticket never owns a one-off card');
      assert.equal(cardFollowsSeries(oneOff, occurrence('tk-1x')), false);
    } },
    { name: 'series: every occurrence (timed or Run now), by the schedule id — the card carries no run id', run: () => {
      assert.equal(cardOwnedByTicket(series, occurrence('tk-a')), true);
      assert.equal(cardOwnedByTicket(series, occurrence('tk-b')), true, 'the second occurrence as well');
      assert.equal(cardFollowsSeries(series, occurrence('tk-b')), true);
      assert.equal(cardOwnedByTicket(series, { id: 'tk-a', scheduleId: 'sch_bbbb2222' }), false, 'another series');
      assert.equal(cardOwnedByTicket(series, { id: 'tk-a', scheduleId: null }), false, 'a one-off ticket');
    } },
    { name: 'only a scheduled card is anyone\'s; missing pieces answer false, never throw', run: () => {
      for (const state of ['proposed', 'started', 'failed', 'declined']) {
        assert.equal(cardOwnedByTicket({ ...series, state }, occurrence('tk-a')), false, state);
        assert.equal(cardOwnedByTicket({ ...oneOff, state }, { id: 'tk-1' }), false, state);
      }
      assert.equal(cardOwnedByTicket(null, occurrence('tk-a')), false);
      assert.equal(cardOwnedByTicket(series, null), false);
      assert.equal(cardFollowsSeries(undefined, undefined), false);
    } },
  ]);
});

test('cardFailsWithRun: only a card that is still this run\'s fails with it — read at fail time, so a resumed run decides the same', () => {
  assert.equal(cardFailsWithRun({ state: 'started', runId: 'tk-1', scheduleId: null }, 'tk-1'), true, 'a one-off the fire started is this run\'s card');
  assert.equal(cardFailsWithRun({ state: 'tracked' }, 'run-a'), true, 'a feature-run card follows one run through its link');
  assert.equal(cardFailsWithRun(series, 'tk-a'), false, 'following the series: one occurrence never fails it');
  assert.equal(cardFailsWithRun({ ...series, scheduledFor: null }, 'tk-a'), false, 'following a paused series');
  assert.equal(cardFailsWithRun({ state: 'proposed', runId: null, scheduleId: null }, 'tk-a'), false, 'the series was deleted while the occurrence ran: the card was handed back');
  // Review of PR #1575: the series was deleted, the card handed back and started by hand (run B); run A's error must
  // not write over run B's live card.
  assert.equal(cardFailsWithRun({ state: 'started', runId: 'run-b', scheduleId: null }, 'tk-a'), false, 'another run started the card since');
  assert.equal(cardFailsWithRun(oneOff, 'tk-1'), false, 'a one-off still waiting for its ticket');
  assert.equal(cardFailsWithRun({ state: 'failed', runId: 'tk-1' }, 'tk-1'), false, 'already failed');
  assert.equal(cardFailsWithRun({ state: 'started', runId: null }, null), false, 'no run id on either side');
  assert.equal(cardFailsWithRun(null, 'tk-1'), false, 'no card');
  assert.equal(cardFailsWithRun(undefined, 'tk-1'), false);
});

test('a Start by hand of a card that is not proposed is told its state, and a scheduled card the way on', () => {
  assert.equal(cardStateRefusal({ state: 'started' }), 'card is started');
  assert.equal(cardStateRefusal({ state: 'declined' }), 'card is declined');
  // A scheduled card is one line that opens Schedules, where Run now is: the refusal points there.
  assert.match(cardStateRefusal(oneOff), /^card is scheduled: .*Schedules to run it now.*cancel it there/);
  assert.match(cardStateRefusal(series), /^card is scheduled: .*repeating schedule.*Schedules to run it now or manage it/);
  for (const r of [cardStateRefusal(oneOff), cardStateRefusal(series)]) assert.doesNotMatch(r, /on the card/, 'the card has no Run now button');
});

test('seriesCardTimePatch: the card\'s time follows the series\' next occurrence, and only when it changed', async () => {
  const schedule = { id: 'sch_aaaa1111', nextRunAt: '2026-12-01T17:00:00.000Z' };
  await checkRows([
    { name: 'moved on → the patch; the same time → nothing to write', run: () => {
      assert.deepEqual(seriesCardTimePatch(series, schedule), { scheduledFor: '2026-12-01T17:00:00.000Z' });
      assert.equal(seriesCardTimePatch({ ...series, scheduledFor: '2026-12-01T17:00:00.000Z' }, schedule), null);
    } },
    { name: 'a paused or ended series has no next time: the card shows none (and only once)', run: () => {
      assert.deepEqual(seriesCardTimePatch(series, { ...schedule, nextRunAt: null }), { scheduledFor: null });
      assert.equal(seriesCardTimePatch({ ...series, scheduledFor: null }, { ...schedule, nextRunAt: null }), null);
    } },
    { name: 'not this series\' card, or no longer scheduled: untouched', run: () => {
      assert.equal(seriesCardTimePatch(series, { ...schedule, id: 'sch_bbbb2222' }), null);
      assert.equal(seriesCardTimePatch({ ...series, state: 'proposed' }, schedule), null, 'the series was deleted and the card handed back');
      assert.equal(seriesCardTimePatch(oneOff, schedule), null);
      assert.equal(seriesCardTimePatch(null, schedule), null);
      assert.equal(seriesCardTimePatch(series, null), null);
    } },
    { name: 'followSeriesCard: reads the series and its card through the deps, writes the patch once, and never throws', run: () => {
      const writes = [];
      const deps = {
        getSchedule: (id) => (id === 'sch_aaaa1111' ? { ...schedule, askThreadId: 'ask_t1', askCardId: 'card_1' } : null),
        findCard: (threadId, cardId) => (threadId === 'ask_t1' && cardId === 'card_1' ? { block: series } : null),
        flipCard: (threadId, cardId, patch) => writes.push([threadId, cardId, patch]),
      };
      assert.deepEqual(followSeriesCard(occurrence('tk-a'), deps), { scheduledFor: '2026-12-01T17:00:00.000Z' });
      assert.deepEqual(writes, [['ask_t1', 'card_1', { scheduledFor: '2026-12-01T17:00:00.000Z' }]]);
      assert.equal(followSeriesCard({ id: 'tk-1', scheduleId: null }, deps), null, 'a one-off ticket');
      assert.equal(followSeriesCard({ id: 'tk-z', scheduleId: 'sch_bbbb2222' }, deps), null, 'a series with no card');
      assert.equal(followSeriesCard(null, deps), null);
      assert.equal(writes.length, 1);
      const logged = [];
      assert.equal(followSeriesCard(occurrence('tk-a'), { ...deps, flipCard: () => { throw new Error('store closed'); }, log: (m) => logged.push(m) }), null);
      assert.match(logged[0], /ask series card follow failed: store closed/);
    } },
  ]);
});
