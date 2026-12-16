// test/fixtures/group-row-states.mjs — a group row (built through the real groupRow) for every state of board 5 and the
// stopped one of board 1, with the words each must give. Shared by the words test, the DOM tests and
// tools/verify-group-row-cdp.mjs. It reuses the rows of test/fixtures/group-card-states.mjs.
import { GROUP_CARD_STATES, NOW } from './group-card-states.mjs';

export { NOW };
export const ROW_TIME = '15:35';
export const rowAt = (iso) => (iso ? '18:00' : '');
const byKey = Object.fromEntries(GROUP_CARD_STATES.map((s) => [s.key, s]));
const W = '2 runs wait';

const make = (key, board, from, expect) => {
  const s = byKey[from];
  return { key, board, kind: s.kind, row: s.row, item: s.row, now: NOW, activityMs: NOW - 20 * 60e3, expect };
};

export const GROUP_ROW_STATES = [
  make('first-works', 5, 'first-works', { lead: 'Run 1 of 5', rest: ['Rename anchors to moments'] }),
  make('later-works', 5, 'later-works', { lead: 'Run 3 of 5', rest: ['Heading and first lines'] }),
  make('asks', 5, 'asks', { lead: 'Run 2 asks you', rest: ['Should anchors keep their old ids?'] }),
  make('failed', 5, 'failed', { lead: 'Run 3 failed', rest: [W, ROW_TIME] }),
  make('stopped', 5, 'stopped', { lead: 'Run 3 was stopped', rest: [W, ROW_TIME] }),
  make('paused', 5, 'paused', { lead: 'Paused at run 3', rest: ['usage limit, goes on at 18:00'] }),
  make('ready', 5, 'ready', { lead: '5 runs done', rest: ['Ready to ship', ROW_TIME] }),
  make('in-review', 5, 'in-review', { lead: '5 runs done', rest: ['PR #1812 in review'] }),
  make('merged', 5, 'merged', { lead: '5 runs done', rest: ['Merged', ROW_TIME] }),
  make('twenty-runs', 5, 'line-20', { lead: 'Run 12 of 20', rest: ['Left track, one per message'] }),
  make('one-stopped', 5, 'one-stopped', { lead: 'Run 1 was stopped', rest: [ROW_TIME] }),
  make('two-runs', 5, 'line-2', { lead: 'Run 2 of 2', rest: ['Left track, one per message'] }),
  make('open', 5, 'later-works', { lead: 'Run 3 of 5', rest: ['Heading and first lines'] }),
  // Kind twins
  make('failed-chain', 5, 'failed-chain', { lead: 'Run 3 failed', rest: [W, ROW_TIME] }),
  make('asks-user', 5, 'asks-user', { lead: 'Run 2 asks you', rest: ['Should anchors keep their old ids?'] }),
  make('ready-user', 5, 'ready-user', { lead: '3 runs done', rest: ['Ready to ship', ROW_TIME] }),
  make('ready-sequence', 5, 'ready-sequence', { lead: '5 runs done', rest: ['Ready to ship', ROW_TIME] }),
  make('paused-sequence', 5, 'paused-sequence', { lead: 'Paused at run 3', rest: ['usage limit, goes on at 18:00'] }),
];
