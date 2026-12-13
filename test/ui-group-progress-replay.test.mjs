// test/ui-group-progress-replay.test.mjs — spec §5.4 (group card plan): a group page shows the card's line of runs; over the recorded replay the group fraction never goes down. (The chat's large run card,
// which drew the same bars, left in chat flow plan C18: the chat shows a run as one line.)
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { groupModel } from '../src/shared/run-model.mjs';
import { buildGroupPage, paintGroupPage } from '../ui/public/group-page.mjs';
import { REPLAY_FRAMES, NOW } from './helpers/run-states.mjs';

const trackDom = useDomRelease(afterEach);

test('§5.4 group replay: the line of runs and the Runs tab follow the replay, and the group fraction is monotonic', () => {
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const done = { status: 'done', endReached: true };
  const waiting = { ticket: { status: 'scheduled', after: { index: 2 } } };
  const memo = {};
  const gmemo = {};
  let row = null;
  const page = buildGroupPage(doc);
  const deps = { onAction: () => {}, onTab: () => {}, mountQuestion: () => {}, mountDecisions: () => {}, logsHref: () => '#' };
  let last = { group: -1 };
  let frames = 0;
  for (const [i, f] of REPLAY_FRAMES.entries()) {
    if (f.status !== 'running') continue;                        // the running frames: the member is the current run
    const model = groupModel({ kind: 'chain', title: 'Run tags', members: [done, { ...f, memo }, waiting], memo: gmemo }, { now: NOW });
    row = { kind: 'chain', groupKind: 'chain', groupId: 'g_1', title: 'Run tags', model, count: model.count.text,
      members: model.members.map((m, k) => ({ position: k + 1, title: `Slice ${k + 1}`, href: '#runs', model: m })) };
    paintGroupPage(page, { row, project: '', tab: 'runs', now: NOW }, deps);
    const dots = page.querySelectorAll('.gcard-line .rl-runs-dot');
    assert.equal(dots.length, 3, `frame ${i}: the card's line of runs has one dot per member`);
    assert.equal(page.querySelectorAll('.gruns-row').length, 3, `frame ${i}: the Runs tab lists the three members`);
    assert.match(page.querySelector('.gcard-title').textContent, /^Run 2\b/, `frame ${i}: the headline names the current run`);
    const gw = model.progress.fraction * 100;
    assert.ok(gw >= last.group - 1e-9, `frame ${i}: the group fraction never decreases`);
    last = { group: gw };
    frames += 1;
  }
  assert.ok(frames >= 20, 'the replay drove at least 20 running frames');
});
