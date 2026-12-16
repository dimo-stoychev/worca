// src/core/run-activity.mjs — what a step does now (chat flow plan C7). The server's live entry of a run keeps the
// newest tool line per execution (`→ Read src/a.mjs`, the run harness's debug line for a tool call), so a card beside
// the chat can say what an agent is doing for a run this browser tab does not hold. A helper's line (`sub: true`)
// carries its parent's executionId: it never replaces the agent's own last call (the run page's live line skips it
// too), and is kept beside it, under the helper's name (`subs`), so the chat's agents line can say what each helper
// does. A resumed run is a new live entry, so its activity starts empty. Pure: no clock.
import { helperLabelOf } from '../shared/run-card.mjs';

/** The most executions an entry keeps a line for; a new one past it drops the oldest. */
export const ACTIVITY_MAX = 64;
/** The most helpers one execution keeps a line for; a new one past it drops the one quiet longest. */
export const SUB_ACTIVITY_MAX = 16;

const ARROW = '→ ';

/** A helper's name, from its line's source (`implementer ▸ Explore the tests`); '' for a line with none. */
export const subLabelOf = helperLabelOf;

/**
 * Keep one tool line on `entry.activity` (a Map, newest last). Ignored with no executionId. A helper's line is kept
 * under its parent's execution and the helper's name; one with no name is dropped.
 * @param {object} entry the server's live entry of a run
 * @param {{executionId?:string, text?:string, desc?:string, ts?:*, sub?:boolean, source?:string}} line
 */
export function noteActivity(entry, { executionId, text, desc = '', ts, sub = false, source = '' } = {}) {
  if (!entry || typeof entry !== 'object') return;
  if (typeof executionId !== 'string' || !executionId) return;
  const raw = typeof text === 'string' ? text : '';
  const said = { text: raw.startsWith(ARROW) ? raw.slice(ARROW.length) : raw, desc: typeof desc === 'string' ? desc : '', at: ts ?? null };
  if (!(entry.activity instanceof Map)) entry.activity = new Map();
  const map = entry.activity;
  const had = map.get(executionId) || null;
  if (sub) {
    const label = subLabelOf(source);
    if (!label) return;
    const subs = had && had.subs instanceof Map ? had.subs : new Map();
    subs.delete(label);
    subs.set(label, said);
    while (subs.size > SUB_ACTIVITY_MAX) subs.delete(subs.keys().next().value);
    // A helper that speaks before its agent's first call: the agent's own line stays empty.
    map.delete(executionId);
    map.set(executionId, { ...(had || { text: '', desc: '', at: null }), subs });
  } else {
    // Written again, an execution is the newest: the cut drops the one that has been quiet longest.
    map.delete(executionId);
    map.set(executionId, had && had.subs ? { ...said, subs: had.subs } : said);
  }
  while (map.size > ACTIVITY_MAX) map.delete(map.keys().next().value);
}

/**
 * The entry's activity as plain data, for a route or a snapshot. An execution with helpers' lines carries `subs`.
 * @param {object} entry
 * @returns {Object<string, {text:string, desc:string, at:*, subs?:Object<string, {text:string, desc:string, at:*}>}>}
 */
export function activityOf(entry) {
  const out = {};
  const map = entry && entry.activity instanceof Map ? entry.activity : null;
  if (!map) return out;
  for (const [id, v] of map) {
    out[id] = { text: v.text, desc: v.desc, at: v.at };
    if (v.subs instanceof Map && v.subs.size) {
      out[id].subs = {};
      for (const [label, s] of v.subs) out[id].subs[label] = { text: s.text, desc: s.desc, at: s.at };
    }
  }
  return out;
}
