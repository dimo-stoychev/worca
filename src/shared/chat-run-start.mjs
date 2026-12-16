// src/shared/chat-run-start.mjs — chat flow C2 (docs/chat.md): whether Worca starts a proposal the chat made by itself
// ("Worca presses Start", D1, D2) or posts its card for the person (D3). The verdict reads the setting, the chat's
// channel, who started the turn, the chat's own confirm, whether the chat read outside content, the card and the
// counts; the first match wins. Also: which tools answer with text from outside, which run reads count, the chat's
// mark, and what a card needs from the person. Pure, browser-safe.
import { cardTarget } from './run-card-body.mjs';

/** `settings.chat.runStart` (C1): 'auto' (the default) starts by itself, 'ask' always posts the card. */
export const RUN_START_MODES = Object.freeze(['auto', 'ask']);

/** perTurn: tries in one reply; perChatPerHour: tries in one chat in the last hour; confirm: the longest confirm line
 *  kept; startMs: how long the starter waits for the door (C5). */
export const RUN_START_LIMITS = Object.freeze({ perTurn: 3, perChatPerHour: 10, confirm: 120, startMs: 120_000 });

/** The Worca tools whose answer is text from outside: a web page, a search, a browser tab, a tracker's issue, a
 *  command's output, another MCP server's list, and the tools that answer with another server's text (a provider, a
 *  proxy, a model list, the team's server). `open_tab` is judged by its input (toolReadsOutside). */
export const OUTSIDE_TOOLS = Object.freeze([
  'web_fetch', 'web_search', 'read_tab', 'screenshot_tab', 'find_tasks', 'get_task', 'run_command', 'wait_for', 'read_output',
  'list_blocks', 'test_script', 'discover_mcp_servers',
  'test_provider', 'test_network_proxy', 'list_copilot_models', 'list_endpoint_models', 'get_team_metrics',
  'list_team_metrics_runs', 'get_team_policy',
]);

const WORCA_PREFIX = 'mcp__worca__';
/** An engine's own tools that read only what the chat may read anyway. Any other engine tool counts (its web and shell
 *  tools are denied today; if one ever runs, it counts). */
const ENGINE_INSIDE = new Set(['Read', 'Grep', 'Glob', 'ToolSearch', 'Skill', 'Task', 'Agent', 'TodoWrite']);
/** An engine's own listings of the chat's MCP servers (codex.mjs metaTools): names, not another server's text. */
const ENGINE_LISTING_RE = /__(list_mcp_resources|list_mcp_resource_templates)$/;
/** open_tab kinds that show the person's own files or terminal; a browser tab, or an input with no readable kind
 *  (a stored input cut at 2,048 characters), counts. */
const OPEN_TAB_INSIDE = new Set(['files', 'terminal']);

const OUTSIDE_WHY = 'This chat read a web page or another outside source, so it asks first.';
const LIMIT_WHY = 'Several runs were started from this chat already, so this one asks first.';

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Whether a tool call, by its full name and input, reads text from outside (C2). */
export function toolReadsOutside(fullName, input = {}) {
  const name = typeof fullName === 'string' ? fullName : '';
  if (name.startsWith(WORCA_PREFIX)) {
    const tool = name.slice(WORCA_PREFIX.length);
    if (tool === 'open_tab') return !(isObject(input) && OPEN_TAB_INSIDE.has(input.kind));
    return OUTSIDE_TOOLS.includes(tool);
  }
  if (name.startsWith('mcp__')) return !ENGINE_LISTING_RE.test(name);
  return !ENGINE_INSIDE.has(name);
}

/** The Worca tools that answer with a run's own text (its task, progress, files, changes or diff comments), each with
 *  the input keys that name its run, first non-empty wins (the order of tools.mjs `str(input.runId) || str(input.id)`).
 *  Such a read counts as outside when the run's task came from outside (runRowFromOutside). */
export const RUN_READER_TOOLS = Object.freeze({
  get_run: Object.freeze(['id']), track_run: Object.freeze(['id']), get_run_diff: Object.freeze(['id']),
  list_diff_comments: Object.freeze(['id']),
  get_run_progress: Object.freeze(['runId', 'id']), read_run_artifact: Object.freeze(['runId', 'id']),
});

/** The run a run reader names, by its full tool name and input → string | null (any other tool, or no id). */
export function runReaderId(fullName, input = {}) {
  const name = typeof fullName === 'string' ? fullName : '';
  if (!name.startsWith(WORCA_PREFIX) || !isObject(input)) return null;
  const tool = name.slice(WORCA_PREFIX.length);
  if (!Object.hasOwn(RUN_READER_TOOLS, tool)) return null;
  for (const key of RUN_READER_TOOLS[tool]) {
    const v = typeof input[key] === 'string' ? input[key].trim() : '';
    if (v) return v;
  }
  return null;
}

/** The Worca tools that copy a run's files into the chat (show_files: `read_attachment` then returns the text), each
 *  with the input lists whose items name a run by `runId`. */
export const RUN_COPY_TOOLS = Object.freeze({ show_files: Object.freeze(['files', 'runArtifacts']) });

/** The tool name without the Worca prefix, or null for any other tool. */
const worcaTool = (fullName) => (typeof fullName === 'string' && fullName.startsWith(WORCA_PREFIX) ? fullName.slice(WORCA_PREFIX.length) : null);

/** Whether this tool reads or copies a run's text (a run reader or a run copy). */
const readsRuns = (fullName) => {
  const tool = worcaTool(fullName);
  return tool != null && (Object.hasOwn(RUN_READER_TOOLS, tool) || Object.hasOwn(RUN_COPY_TOOLS, tool));
};

/** Every run a tool call reads or copies, by its full tool name and input → string[] (unique; [] for any other tool).
 *  A run copy's ids are taken as show_files takes them: any truthy value through String(), then trimmed (an array id
 *  ['x'] reads 'x'; nothing checks the input against the schema). */
export function runReaderIds(fullName, input = {}) {
  const one = runReaderId(fullName, input);
  if (one) return [one];
  const tool = worcaTool(fullName);
  if (tool == null || !Object.hasOwn(RUN_COPY_TOOLS, tool) || !isObject(input)) return [];
  const ids = new Set();
  for (const key of RUN_COPY_TOOLS[tool]) {
    for (const item of Array.isArray(input[key]) ? input[key] : []) {
      const v = isObject(item) ? item.runId : null;
      const id = v ? String(v).trim() : '';
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

/** A run's task came from outside when its source is a tracker task or a Git event automation. */
export const OUTSIDE_SOURCE_TYPES = Object.freeze(['plugin', 'github', 'azure']);
/** ...or when it was started by Watch PR, whose task quotes reviewers' comments and check logs from the forge. */
export const OUTSIDE_STARTERS = Object.freeze(['pr-watch']);
/** How many rerun or round links runRowFromOutside follows at most. */
export const RUN_LINK_HOPS = 4;

/** A row's own verdict, without its links. */
const rowOutside = (row) => OUTSIDE_SOURCE_TYPES.includes(row.source_type) || OUTSIDE_STARTERS.includes(row.started_by);

/** The ids a row links back to: the run it reruns, the run it is a round of (`branch.roundOf.pipelineId`), then the run
 *  whose conflicts it resolves (`branch.resolves.runId`: its task embeds that run's own, while its roundOf names round
 *  1). A stored branch is JSON text. */
function runLinks(row) {
  const out = [];
  if (typeof row.rerun_of === 'string' && row.rerun_of) out.push(row.rerun_of);
  let branch = row.branch;
  if (typeof branch === 'string') { try { branch = JSON.parse(branch); } catch { branch = null; } }
  if (!isObject(branch)) return out;
  const of = isObject(branch.roundOf) ? branch.roundOf.pipelineId : null;
  if (typeof of === 'string' && of) out.push(of);
  const resolves = isObject(branch.resolves) ? branch.resolves.runId : null;
  if (typeof resolves === 'string' && resolves) out.push(resolves);
  return out;
}

/**
 * Whether a pipelines row's task came from outside (C2): a tracker task, a Git event or Watch PR, or a rerun or a round
 * of one, its links looked up with `rowOf(id)` (at most RUN_LINK_HOPS lookups; a cycle stops). Without `rowOf` only
 * the row itself is judged. A throw from `rowOf` propagates: the caller fails closed. → boolean
 */
export function runRowFromOutside(row, rowOf = null) {
  if (!isObject(row)) return false;
  if (rowOutside(row)) return true;
  if (typeof rowOf !== 'function') return false;
  const queue = runLinks(row);
  const seen = new Set([row.id]);
  let hops = 0;
  while (queue.length > 0 && hops < RUN_LINK_HOPS) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    hops += 1;
    const r = rowOf(id);
    if (!isObject(r)) continue;
    if (rowOutside(r)) return true;
    queue.push(...runLinks(r));
  }
  return false;
}

/** Whether this chat read outside content before: its mark (C4), or a tool block of a reply stored before the mark
 *  existed whose name and stored input count, or a stored run read or copy whose run `runFromOutside(id)` judges
 *  outside (a throw counts; each id is asked once; a run read whose stored input was cut at 2,048 characters names no
 *  run and counts). */
export function threadReadOutside(thread, messages, { runFromOutside = null } = {}) {
  if (thread && thread.readOutside) return true;
  const judged = new Set();
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || !Array.isArray(m.blocks)) continue;
    for (const b of m.blocks) {
      if (!b || b.kind !== 'tool') continue;
      if (toolReadsOutside(b.name, b.input)) return true;
      if (typeof runFromOutside !== 'function' || !readsRuns(b.name)) continue;
      if (isObject(b.input) && b.input._truncated) return true;
      for (const id of runReaderIds(b.name, b.input)) {
        if (judged.has(id)) continue;
        judged.add(id);
        try { if (runFromOutside(id) === true) return true; } catch { return true; }
      }
    }
  }
  return false;
}

/** A card that waits for the person: proposed, and not being started by Worca (a cleared `starting` stays as null). */
export function cardAwaitsPerson(block) {
  return Boolean(block) && block.state === 'proposed' && !block.starting;
}

/** What a card needs from the person before anything runs: a warning line, a schedule of any kind, or a project whose
 *  folder is not known (what makes runBodyFromCard answer null). → null | { code }. A sequence card reads the same. */
export function cardNeedsPerson(card) {
  const c = isObject(card) ? card : {};
  if (c.warning || c.sourceWarning || (Array.isArray(c.warnings) && c.warnings.length > 0)) return { code: 'warning' };
  if (isObject(c.schedule)) return { code: 'schedule' };
  const target = cardTarget(c);
  if (target !== 'none' && target !== 'workspace' && !c.projectDir) return { code: 'folder' };
  return null;
}

const asCard = (code, why = '') => ({ start: 'card', code, why });

/**
 * C2's verdict, first match: the setting, a chat channel, a turn the person did not start ('press' is a widget
 * button press of the person's own turn), the chat's confirm, outside content, the card's needs, the counts.
 * → { start: 'now' } | { start: 'card', code, why } (`why` is the card's extra line; '' draws none).
 */
export function runStartVerdict({ mode, origin, channel = false, confirm = '', card, readOutside = false, tries = 0, triesThisHour = 0 } = {}) {
  if (mode !== 'auto') return asCard('setting');
  if (channel) return asCard('channel');
  if (origin !== 'person' && origin !== 'press') return asCard('event');
  if (typeof confirm === 'string' && confirm !== '') return asCard('confirm', confirm.trim().slice(0, RUN_START_LIMITS.confirm));
  if (readOutside) return asCard('outside', OUTSIDE_WHY);
  const needs = cardNeedsPerson(card);
  if (needs) return asCard(needs.code);
  if (tries >= RUN_START_LIMITS.perTurn || triesThisHour >= RUN_START_LIMITS.perChatPerHour) return asCard('limit', LIMIT_WHY);
  return { start: 'now' };
}
