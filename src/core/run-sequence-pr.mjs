// src/core/run-sequence-pr.mjs — the body of a run sequence's one pull request (plan 04 C11, README S18, D15), 04-4.
// Pure: the caller hands in each finished run's summary (its last implementation review), or the reader that finds it. A growing
// sequence's planning run (chat flow C15, `plans: true`) holds none of the work: it has no section and is not counted.

import { memberRunNumber } from '../shared/run-sequence-words.mjs';

/** A summary is cut to this many characters, as the feature's one PR cuts each slice's. */
const SUMMARY_MAX = 600;

const FENCE = /^(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*(`{3,}(?!.*`)|~{3,})/;
const FENCE_CLOSE = /^[ \t>]*(`{3,}|~{3,})\s*$/;

/** `text` up to a code fence it never closes, so what follows it in a body (the issue line, the checklist) is not code. */
function beforeOpenFence(text) {
  let open = null;
  let at = 0;
  for (const line of text.split('\n')) {
    const mark = (open ? FENCE_CLOSE : FENCE).exec(line)?.[1];
    if (mark && !open) open = { mark, at };
    else if (mark && mark[0] === open.mark[0] && mark.length >= open.mark.length) open = null;
    at += line.length + 1;
  }
  return open ? text.slice(0, open.at) : text;
}

/** The cut of one run's summary: at most SUMMARY_MAX, no half of a surrogate pair at its end and no open code fence. */
function cutSummary(text) {
  return beforeOpenFence(String(text || '').trim().slice(0, SUMMARY_MAX).replace(/[\uD800-\uDBFF]$/, '')).trim();
}

/**
 * A finished run's summary: its last implementation review's, the highest cycle with one (as earlierSliceChanges reads it).
 * `readExtras(pipelineId)` is the reader; a read that fails or finds nothing is `''`.
 */
export function lastReviewSummary(readExtras, pipelineId) {
  try {
    const last = (readExtras(pipelineId)?.reviews || []).filter((v) => v.kind === 'impl' && v.summary).sort((a, b) => a.cycle - b.cycle).at(-1);
    return last ? last.summary : '';
  } catch { return ''; }
}

/** A run's summary as a pull request body carries it: trimmed and cut to 600 characters. */
export function runSummary(readExtras, pipelineId) {
  return cutSummary(lastReviewSummary(readExtras, pipelineId));
}

/** A run's branch is worth a pull request: a feature branch that is still kept. */
export function keptForPr(branch) {
  return !!(branch && branch.feature && branch.branchKept !== false);
}

/**
 * The member whose branch holds the sequence's work: the last by position that is done, has a run, is not a planning run
 * and kept its branch. `branchOf(run)` reads the run's branch.
 * @returns {object | null}
 */
export function sequencePrHead(members, branchOf) {
  const done = [...(members || [])].filter((m) => m.state === 'done' && m.run && !m.plans).sort((a, b) => a.position - b.position);
  return [...done].reverse().find((m) => keptForPr(branchOf(m.run))) || null;
}

/**
 * "This pull request holds the {n} runs of “{title}”, each built on the one before." then a section per member: its
 * summary when it finished, "Skipped." when it was skipped.
 * @param {{ title: string, members: Array<{ position: number, title: string, state: string }> }} view  a SequenceView
 * @param {Record<number, string>} [summaries]  by position
 * @returns {string}
 */
export function sequencePrBody(view, summaries = {}) {
  const members = [...(view.members || [])].filter((m) => !m.plans).sort((a, b) => a.position - b.position);
  const parts = [`This pull request holds the ${members.length} runs of “${view.title}”, each built on the one before.`];
  for (const m of members) {
    parts.push(`## ${memberRunNumber(view, m) ?? m.position}. ${m.title}`);
    const text = m.state === 'skipped' ? 'Skipped.' : cutSummary(summaries && summaries[m.position]);
    if (text) parts.push(text);
  }
  return parts.join('\n\n');
}
