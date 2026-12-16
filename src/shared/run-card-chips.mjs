// src/shared/run-card-chips.mjs — the chips of a run proposal card (plan 05, C8; README S10): a setting the proposal
// named whose value differs from the default of the moment, in Worca's own words. Worked out when the card is
// painted; at most three show. Pure.
import { namedOf } from './run-card-body.mjs';

const PR_WORDS = Object.freeze({ none: 'No PR', draft: 'Draft PR', ready: 'PR ready for review' });
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** A card start never runs Permissive it did not pick (cardGuardrails): a Permissive default reads as Normal. */
const guardrailsDefault = (id) => (id === 'permissive' ? 'normal' : id);

/**
 * @param {object} card  the stored card
 * @param {{engine:string, execEnv:string, guardrails:string, prOpen:string}} defaults  the values of the moment
 * @param {{engine:Function, execEnv:Function, guardrails:Function, agent:Function}} labels  Worca's words for a value
 * @returns {Array<{key:string, icon:string, label:string, title?:string}>}  in the order of C8's table
 */
export function proposalChips(card, defaults = {}, labels = {}) {
  if (!card || typeof card !== 'object') return [];
  const named = new Set(namedOf(card));
  const word = (fn, v) => (typeof fn === 'function' ? fn(v) : v);
  const out = [];
  if (named.has('engine') && card.engine && card.engine !== defaults.engine) {
    out.push({ key: 'engine', icon: 'terminal', label: word(labels.engine, card.engine) });
  }
  if (named.has('execEnv') && card.execEnv && card.execEnv !== defaults.execEnv) {
    out.push({ key: 'execEnv', icon: 'cube', label: word(labels.execEnv, card.execEnv) });
  }
  if (named.has('guardrails') && card.guardrailsId && card.guardrailsId !== guardrailsDefault(defaults.guardrails)) {
    out.push({ key: 'guardrails', icon: 'shield', label: `${word(labels.guardrails, card.guardrailsId)} guardrails` });
  }
  if (named.has('models') && card.nodes && typeof card.nodes === 'object') {
    const picks = Object.entries(card.nodes).filter(([, p]) => p && typeof p.model === 'string' && p.model);
    if (picks.length) {
      out.push({ key: 'models', icon: 'model', label: count(picks.length, 'custom model', 'custom models'),
        title: picks.map(([id, p]) => `${word(labels.agent, id)}: ${p.model}`).join(' · ') });
    }
  }
  const prOpen = card.pr && typeof card.pr.open === 'string' ? card.pr.open : '';
  if (named.has('pr') && prOpen && prOpen !== defaults.prOpen) {
    out.push({ key: 'pr', icon: 'pull-request', label: PR_WORDS[prOpen] || prOpen });
  }
  // The files the run is given: the attachments the card named, then its plan's files (plan 05 C12), in one chip.
  const files = named.has('attachments') && Array.isArray(card.attachments)
    ? card.attachments.filter(Boolean).map((a) => String(a.name ?? a.id ?? '')) : [];
  const plan = card.plan && typeof card.plan === 'object' ? card.plan : null;
  if (plan && Array.isArray(plan.files)) files.push(...plan.files.filter((f) => typeof f === 'string' && f));
  if (files.length) {
    out.push({ key: 'attachments', icon: 'attach', label: count(files.length, 'file', 'files'), title: files.join(', ') });
  }
  const tags = Array.isArray(card.tags) ? card.tags.filter((t) => typeof t === 'string') : [];
  if (named.has('tags') && tags.length) {
    out.push({ key: 'tags', icon: 'tag', label: count(tags.length, 'tag', 'tags'), title: tags.join(', ') });
  }
  if (named.has('preset') && card.preset && typeof card.preset === 'object') {
    const name = String(card.preset.name || card.preset.id || '');
    out.push({ key: 'preset', icon: 'layers', label: `Preset ${clip(name, 24)}`, title: name });
  }
  return out;
}

/** At most `max` chips; over that, the first `max` and a "+N" chip naming the rest in its tooltip. */
export function shownChips(chips, max = 3) {
  const all = Array.isArray(chips) ? chips : [];
  if (all.length <= max) return all.slice();
  const rest = all.slice(max);
  return [...all.slice(0, max), { key: 'more', label: `+${rest.length}`, title: rest.map((c) => c.label).join(', ') }];
}
