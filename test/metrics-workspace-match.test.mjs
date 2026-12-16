// test/metrics-workspace-match.test.mjs
// matchesWorkspace: id first (a rename must not orphan history; two same-named workspaces of
// different teammates must not pool), name fallback for records written before workspaceId.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { matchesWorkspace } from '../src/shared/team-metrics/workspace-match.mjs';

const ws = { id: 'wks-iot-0123abcd', name: 'IoT Platform' };
const rec = (t) => ({ kind: 'workspace', workspace: 'IoT Platform', ...t });

test('matchesWorkspace: id first both ways, case-insensitive name fallback, never a project/missing/identity-less target', async () => {
  await checkRows([
    { name: 'id wins over the name in both directions', run: () => {
      assert.equal(matchesWorkspace(rec({ workspaceId: ws.id, workspace: 'Renamed Platform' }), ws), true, 'renamed: id still matches');
      assert.equal(matchesWorkspace(rec({ workspaceId: 'wks-other-0000ffff' }), ws), false, 'same name, another workspace: excluded');
    } },
    { name: 'records without an id fall back to a case-insensitive name match', run: () => {
      assert.equal(matchesWorkspace(rec({}), ws), true);
      assert.equal(matchesWorkspace(rec({ workspace: 'iot platform' }), ws), true);
      assert.equal(matchesWorkspace(rec({ workspaceId: null, workspace: 'Other WS' }), ws), false);
      assert.equal(matchesWorkspace(rec({ workspaceId: '' }), ws), true, 'an empty id counts as absent');
    } },
    { name: 'never matches a project record, a missing target, or a workspace without identity', run: () => {
      assert.equal(matchesWorkspace({ kind: 'project', project: 'acme/x' }, ws), false);
      assert.equal(matchesWorkspace(null, ws), false);
      assert.equal(matchesWorkspace(rec({}), { id: '', name: '' }), false);
    } },
  ]);
});
