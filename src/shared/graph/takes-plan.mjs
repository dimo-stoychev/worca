// src/shared/graph/takes-plan.mjs — which workflows take a plan (plan 03 C6, README S13). No imports: safe in the
// browser and in every core module. A workflow takes a plan when its Task step seeds the plan store
// (config.planStoreSeed, the flag the executor reads); Auto takes one by its stub's `auto: true`. Nothing here reads a
// workflow's id or a step's name.

/** True when a node of kind 'task' has `config.planStoreSeed === true`. Never throws. */
export function workflowTakesPlan(template) {
  const nodes = template && typeof template === 'object' ? template.nodes : null;
  if (!Array.isArray(nodes)) return false;
  return nodes.some((n) => !!n && n.kind === 'task' && !!n.config && n.config.planStoreSeed === true);
}

/** A run with a plan is accepted by Auto (`auto: true`, never its id) or a workflow that takes a plan. */
export function acceptsPlan(template) {
  return !!template && typeof template === 'object' && (template.auto === true || workflowTakesPlan(template));
}
