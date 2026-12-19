// src/shared/run-sequence-words.mjs — the words of a stopped run sequence's one message (plan 04 C8, README S17), shared
// by the server (the notice, the chat's context line, the channel text) and the browser (the stop card). Pure.
// A sequence that grows (chat flow C15) stops at its planning run for one of four reasons of its own; growStopText gives
// every reader that stop's one sentence, and buildMembersOf the runs a person counts.

import { reviewReasonShown } from './reviewer-stop-words.mjs';

/** The stop reasons of a growing sequence: its planning run is done and its plans did not become runs (C15). */
export const GROW_STOP_REASONS = Object.freeze(['open-plans', 'no-plans', 'too-many', 'refused']);

/** True for a stop of a growing sequence's growth (one of GROW_STOP_REASONS). */
export function isGrowStop(stop) {
  return !!stop && GROW_STOP_REASONS.includes(stop.reason);
}

/** “{title}” failed · “{title}” was stopped (by the reviewer: {reason}, when it was) · “{title}” could not start, and the four growth stops' heads. */
export function sequenceStopHead({ title, reason, reviewReason } = {}) {
  const t = `“${title ?? ''}”`;
  if (reason === 'stopped') {
    const why = reviewReasonShown(reviewReason);
    return why ? `${t} was stopped by the reviewer: ${why}` : `${t} was stopped`;
  }
  if (reason === 'not-started') return `${t} could not start`;
  if (reason === 'open-plans') return `${t} has plans with open points`;
  if (reason === 'no-plans') return `${t} wrote no plans`;
  if (reason === 'too-many') return `${t} wrote too many plans`;
  if (reason === 'refused') return `The plans of ${t} could not be queued`;
  return `${t} failed`;
}

/**
 * A growth stop's one sentence (C15), from a SequenceView or a run group of kind sequence (`grow`, `stop`, `members`):
 * {title} is the planning run's, {n} `grow.plans`, {k} and {titles} `grow.open`. '' when the stop is not a growth stop.
 */
export function growStopText(view) {
  const v = view && typeof view === 'object' ? view : {};
  const g = v.grow && typeof v.grow === 'object' ? v.grow : {};
  const stop = v.stop && typeof v.stop === 'object' ? v.stop : null;
  const reason = stop ? stop.reason : g.reason;
  if (!GROW_STOP_REASONS.includes(reason)) return '';
  const members = Array.isArray(v.members) ? v.members : [];
  const first = members.find((m) => m && m.plans) || members[0] || null;
  const t = `“${(stop && stop.title) ?? (first && first.title) ?? ''}”`;
  const text = typeof g.text === 'string' ? g.text : '';
  if (reason === 'open-plans') {
    const open = (Array.isArray(g.open) ? g.open : []).filter((p) => p && typeof p === 'object');
    const n = Number.isInteger(g.plans) && g.plans >= 0 ? g.plans : 0;
    return `${t} has ${n} plans. ${open.length} still have open points: ${open.map((p) => String(p.title ?? '')).join(', ')}. Build anyway, or plan again.`;
  }
  if (reason === 'no-plans') return `${t} wrote no plans: ${text}`;
  if (reason === 'too-many') return `${t}: ${text}`;
  return `The plans of ${t} could not be queued: ${text}`;
}

/** The runs a person counts in a sequence: every member but a growing sequence's planning run (`plans: true`). */
export function buildMembersOf(view) {
  const members = view && Array.isArray(view.members) ? view.members : [];
  return members.filter((m) => m && !m.plans);
}

/**
 * The number a person reads for a member ("Run k", "## k."): a growing sequence numbers its build runs from 1 and its
 * planning run has none (null); a plain sequence's member keeps its position. `view` is a SequenceView or a run group
 * row of kind sequence (`grow`, `members`); `member` one of its members. A view is growing when it carries a `grow` or
 * a planning member.
 */
export function memberRunNumber(view, member) {
  if (!member || member.plans) return null;
  const members = view && Array.isArray(view.members) ? view.members : [];
  if (!(view && view.grow) && !members.some((m) => m && m.plans)) return Number.isInteger(member.position) ? member.position : null;
  const k = buildMembersOf(view).indexOf(member);
  return k < 0 ? null : k + 1;
}

/** How many runs wait after the stopped one. */
export function sequenceStopLine(waiting) {
  const n = Number.isInteger(waiting) && waiting > 0 ? waiting : 0;
  if (n === 0) return 'It was the last run.';
  if (n === 1) return '1 run after it is waiting.';
  return `${n} runs after it are waiting.`;
}

/** What Skip would also leave out, or '' when it leaves out nothing else. */
export function sequenceStopAlso(alsoSkips) {
  const titles = Array.isArray(alsoSkips) ? alsoSkips.filter((t) => typeof t === 'string' && t) : [];
  return titles.length ? `Skip also leaves out: ${titles.join(', ')}.` : '';
}

/** The answered card's word, before the member's title. `none`: the sequence was no longer stopped. */
export const SEQUENCE_VERB_DONE = Object.freeze({ retry: 'Retried', skip: 'Skipped', cancel: 'Canceled the rest', build: 'Building anyway',
  none: 'No longer stopped' });

/** The answered card's word for `verb`, or null for an unknown one. A Retry on a growth stop (the card's `grow`) plans
 *  again: "Planning again". */
export function sequenceVerbWord(verb, { grow = false } = {}) {
  if (typeof verb !== 'string' || !Object.hasOwn(SEQUENCE_VERB_DONE, verb)) return null;
  return grow && verb === 'retry' ? 'Planning again' : SEQUENCE_VERB_DONE[verb];
}
