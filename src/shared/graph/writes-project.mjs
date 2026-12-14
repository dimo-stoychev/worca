// src/shared/graph/writes-project.mjs — does a run change the project? (07-3, C18.6, README S29)
// An agent declares `"writesProject": false` in its sidecar; the manifest's agent cell carries it (manifest.mjs).
// The question is asked of the run's own manifest, so a resumed run answers as it started. General: nothing here
// reads a workflow's id or name. Pure, no imports.

/** At most this many changed paths are named in the audit sentence; the rest are counted. */
export const NOT_WRITTEN_PATHS_MAX = 20;

/**
 * False only when the graph has at least one agent, every agent cell says `writesProject: false`, and no node is a
 * script (a script may write anything). True otherwise: no manifest, an empty graph, a cell without the key.
 * @param {object|null|undefined} manifest the run's stepper manifest ({ graph: { nodes } })
 * @returns {boolean}
 */
export function writesProjectOf(manifest) {
  const nodes = manifest && manifest.graph && Array.isArray(manifest.graph.nodes) ? manifest.graph.nodes : null;
  if (!nodes) return true;
  const agents = nodes.filter((n) => n && n.kind === 'agent');
  if (!agents.length) return true;
  if (nodes.some((n) => n && n.kind === 'script')) return true;
  return !agents.every((n) => n.writesProject === false);
}

/**
 * The audit sentence for files changed anyway by a run whose steps do not change the project.
 * @param {string[]} paths the changed paths (a rename's new path only)
 * @returns {string}
 */
export function notWrittenText(paths) {
  const list = Array.isArray(paths) ? paths : [];
  const n = list.length;
  const named = list.slice(0, NOT_WRITTEN_PATHS_MAX).join(', ');
  const rest = n > NOT_WRITTEN_PATHS_MAX ? ` and ${n - NOT_WRITTEN_PATHS_MAX} more` : '';
  const head = n === 1 ? '1 changed file was left uncommitted' : `${n} changed files were left uncommitted`;
  return `This run's steps do not change the project. ${head}: ${named}${rest}`;
}
