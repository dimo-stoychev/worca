// src/shared/graph/leaves-plans.mjs — which workflows leave plans (chat flow C16). No imports: safe in every core module
// and in the browser. A workflow leaves plans when one of its nodes has an output file of the name the caller hands
// (the plan index's, which lives in a core module a shared file may not import). The caller also hands the reader of a
// node's output file names (its ports). Nothing here reads a workflow's id or a step's name. A script step's files are
// only seen when the caller's reader knows scripts.

/**
 * @param {object} template  a workflow template ({ nodes: [...] })
 * @param {{ outputFilesOf?: (node: object) => string[], fileName?: string }} opts
 * @returns {boolean} true when a node of the workflow has an output file named `fileName`. Never throws.
 */
export function workflowLeavesPlans(template, { outputFilesOf, fileName } = {}) {
  const nodes = template && typeof template === 'object' ? template.nodes : null;
  if (!Array.isArray(nodes) || typeof outputFilesOf !== 'function' || typeof fileName !== 'string' || !fileName) return false;
  return nodes.some((node) => {
    if (!node || typeof node !== 'object') return false;
    let files = null;
    try { files = outputFilesOf(node); } catch { files = null; }
    return Array.isArray(files) && files.includes(fileName);
  });
}
