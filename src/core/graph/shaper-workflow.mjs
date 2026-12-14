// src/core/graph/shaper-workflow.mjs
// The shipped Shaper workflow. Seeded by schema V115 as a v2 row (INSERT OR IGNORE), so a person who edits or
// deletes it keeps their choice; refreshed on later bumps only while the stored shape is one worca shipped
// (SHAPER_SHIPPED_FINGERPRINTS), exactly like the Presentation seed.
//
//   Task ─┬─▶ Split ──split──▶ Plan (once per brief, in waves) ──plan (a signal)──▶ Sweep ──index──▶ End
//         ├──────────task─────▲                                                     ▲ ▲
//         │          └───────────────────────────split──────────────────────────────┘ │
//         └──────────────────────────────────task──────────────────────────────────────┘
import { deepFreeze } from './builtin-workflows.mjs';
import { presentationGraphFingerprint } from './presentation-workflow.mjs';

export const SHAPER_WORKFLOW_ID = 'wf_plans';

export const GRAPH_SHAPER_WORKFLOW = deepFreeze({
  id: SHAPER_WORKFLOW_ID,
  name: 'Shaper',
  version: 2,
  domain: 'coding',
  createdAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
  nodes: [
    { id: 'n_task', kind: 'task', x: 40, y: 200, config: {} },
    { id: 'n_split', kind: 'agent', key: 'planSizer', x: 320, y: 200, config: { askQuestions: true } },
    { id: 'n_plan', kind: 'agent', key: 'planWriter', x: 600, y: 200, config: {} },
    { id: 'n_sweep', kind: 'agent', key: 'planSweep', x: 880, y: 200, config: { askQuestions: true, awaitAll: true } },
    { id: 'n_end', kind: 'end', x: 1160, y: 200, config: {} },
  ],
  wires: [
    { id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_split', port: 'task' } },
    { id: 'w2', from: { node: 'n_task', port: 'task' }, to: { node: 'n_plan', port: 'task' } },
    { id: 'w3', from: { node: 'n_split', port: 'split' }, to: { node: 'n_plan', port: 'brief' } },
    { id: 'w4', from: { node: 'n_plan', port: 'plan' }, to: { node: 'n_sweep', port: 'plans' } },
    { id: 'w5', from: { node: 'n_split', port: 'split' }, to: { node: 'n_sweep', port: 'split' } },
    { id: 'w6', from: { node: 'n_task', port: 'task' }, to: { node: 'n_sweep', port: 'task' } },
    { id: 'w7', from: { node: 'n_sweep', port: 'index' }, to: { node: 'n_end', port: 'result' } },
  ],
});

/** Same structural fingerprint as the Presentation seed: sorted node ids + sorted wire ids. */
export const shaperGraphFingerprint = presentationGraphFingerprint;

/** Every shape this workflow has been SHIPPED as before the current one, newest last. Empty: the first shape is the
 *  constant above. When the shape changes, append the OUTGOING fingerprint here and bump SCHEMA_VERSION. */
export const SHAPER_SHIPPED_FINGERPRINTS = Object.freeze([]);
