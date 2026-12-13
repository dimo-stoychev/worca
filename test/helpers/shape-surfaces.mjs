// test/helpers/shape-surfaces.mjs — Shaper small runs: readers of a run's painted state. The walks of the 16-run
// feature's group (walkWorld and its page, sidebar and head readers) left in plan 08, slice 08-8b, which takes the feature
// out of the run groups; the Runs list row reader and the dot and label reads stay for the cases that remain.
import { buildRunsModel, renderRunsList } from '../../ui/public/runs-list.mjs';

export const NOW = Date.parse('2026-11-21T12:00:00Z');

/** The painted dot's signature: its `is-…` classes (the pulse included) and its symbol. */
export function dotSig(dot) {
  if (!dot) return null;
  const classes = [...dot.classList].filter((c) => c.startsWith('is-')).sort().join(' ');
  return dot.dataset.symbol ? `${classes} symbol:${dot.dataset.symbol}` : classes;
}

/** Every `title` and `aria-label` of `el` and what it holds. */
export const labelsOf = (el) => [el, ...el.querySelectorAll('[title], [aria-label]')]
  .flatMap((x) => [x.getAttribute('title'), x.getAttribute('aria-label')]).filter(Boolean);

/** Slice 9: the feature's own Runs list row of one Runs list group item (as app.js runsGroupItem maps a group): its sub line's text
 *  and tooltip, and the element. */
export function rowLine(doc, item) {
  const history = item.members.filter((m) => m.pipelineId)
    .map((m) => ({ id: m.pipelineId, projectKey: 'k', title: m.pipelineId, status: m.run.status, run: { status: m.run.status } }));
  const host = doc.createElement('div');
  doc.body.append(host);
  host.append(...renderRunsList(doc, buildRunsModel({ history, groups: [item], now: NOW })));
  const el = host.querySelector(`.runs-item[data-row-key="chain:${item.id}"] > a.runs-row > .runs-row-sub`);
  return { text: el?.textContent ?? null, title: el?.getAttribute('title') ?? null, el };
}
