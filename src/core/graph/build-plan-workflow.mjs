// src/core/graph/build-plan-workflow.mjs
// The shipped Build a plan workflow (plan 03 C8, README S15). Seeded by schema V113 as a v2 row (INSERT OR IGNORE), so
// a user who edits or deletes it keeps their choice; refreshed on later bumps only while the stored shape is one worca
// shipped (BUILD_PLAN_SHIPPED_FINGERPRINTS), exactly like the Presentation seed.
//
//   Task (seeds the plan store) ─plan─▶ Decompose ─tasks─▶ implementer ─done─▶ reviewer ─pass─▶ End
//        ├──────────────────────────plan──────────────────────▲                  ▲  └─review (≤3)─▶ implementer.fix
//        └──────────────────────────plan─────────────────────────────────────────┘
//
// The Task step's `planStoreSeed` is what makes it take a plan (src/shared/graph/takes-plan.mjs): the task document IS
// the plan, so there is no planner. The decomposer starts from the tasks the plan lists and hands each to its own
// implementer, wired as the Provided Plan seed wires its own. The first shape's five wires keep their ids (w6 and w7
// are the decompose step's): a loop budget is stored by wire id (a project's config_workflow_wires, a run's overlay),
// so the review loop stays w4. No code outside this file and its seed lines names it.
import { deepFreeze } from './builtin-workflows.mjs';
import { presentationGraphFingerprint } from './presentation-workflow.mjs';

export const BUILD_PLAN_WORKFLOW_ID = 'wf_build_plan';

export const GRAPH_BUILD_PLAN_WORKFLOW = deepFreeze({
  id: BUILD_PLAN_WORKFLOW_ID,
  name: 'Build a plan',
  version: 2,
  domain: 'coding',
  createdAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
  nodes: [
    { id: 'n_task', kind: 'task', x: 40, y: 200, config: { planStoreSeed: true } },
    { id: 'n_decompose', kind: 'agent', key: 'decomposer', x: 320, y: 200, config: {} },
    { id: 'n_impl', kind: 'agent', key: 'implementer', x: 600, y: 200, config: {} },
    { id: 'n_review', kind: 'agent', key: 'reviewer', x: 880, y: 200, config: {} },
    { id: 'n_end', kind: 'end', x: 1160, y: 200, config: {} },
  ],
  wires: [
    { id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_impl', port: 'plan' } },
    { id: 'w2', from: { node: 'n_task', port: 'task' }, to: { node: 'n_review', port: 'plan' } },
    { id: 'w3', from: { node: 'n_impl', port: 'done' }, to: { node: 'n_review', port: 'done' } },
    { id: 'w4', from: { node: 'n_review', port: 'review' }, to: { node: 'n_impl', port: 'fix' }, config: { maxCycles: 3 } },
    { id: 'w5', from: { node: 'n_review', port: 'pass' }, to: { node: 'n_end', port: 'result' } },
    { id: 'w6', from: { node: 'n_task', port: 'task' }, to: { node: 'n_decompose', port: 'plan' } },
    { id: 'w7', from: { node: 'n_decompose', port: 'tasks' }, to: { node: 'n_impl', port: 'task' } },
  ],
});

/** Same structural fingerprint as the Presentation seed: sorted node ids + sorted wire ids. */
export const buildPlanGraphFingerprint = presentationGraphFingerprint;

/** Every shape this workflow has been SHIPPED as before the current one, newest last. When the shape changes, append
 *  the OUTGOING fingerprint here and bump SCHEMA_VERSION (the procedure is the one presentation-workflow.mjs
 *  documents): an install still holding an unedited older shape is refreshed on the bump, an edited or deleted one is
 *  left alone. */
export const BUILD_PLAN_SHIPPED_FINGERPRINTS = Object.freeze([
  // The first shape (plan 03 C8): task → implementer ⇄ reviewer → End, with no decompose step.
  'n_end,n_impl,n_review,n_task|w1,w2,w3,w4,w5',
]);
