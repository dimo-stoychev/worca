// src/shared/graph/steps.mjs — a run's workflow steps in the graph's own order, and each loop wire's real sender and
// target. Pure: it reads a v2 manifest (`stepper`) and nothing else, so the server, History and the browser share it.
//
// A step is an agent or a script card (KEYED_KINDS). Every other card (Task, End, AND, OR, Combine, or a kind this
// file does not know) is a helper card: never a step, walked through to the steps it joins.
import { rankNodes } from './layout.mjs';
import { KEYED_KINDS } from './constants.mjs';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * The graph a v2 manifest carries: its nodes (null entries dropped), a lookup by id, and the wires that count (both
 * ends name an existing node), in manifest order. Null for anything that is not a v2 manifest.
 * @param {object} stepper
 * @returns {{nodes:object[], byId:Map<string,object>, wires:object[], allWires:object[]}|null}
 */
function graphOf(stepper) {
  if (!(stepper && stepper.version === 2 && stepper.graph && Array.isArray(stepper.graph.nodes))) return null;
  const nodes = stepper.graph.nodes.filter((n) => n && typeof n === 'object' && !Array.isArray(n) && typeof n.id === 'string');
  // Of two nodes with one id (the validator refuses them), the first counts, as in the validator and the run's decor.
  const byId = new Map();
  for (const n of nodes) if (!byId.has(n.id)) byId.set(n.id, n);
  const allWires = Array.isArray(stepper.graph.wires) ? stepper.graph.wires.filter(Boolean) : [];
  const wires = allWires.filter((w) => w.from && w.to && byId.has(w.from.node) && byId.has(w.to.node));
  return { nodes, byId, wires, allWires };
}

const isStep = (n) => !!n && KEYED_KINDS.includes(n.kind);

/**
 * For each loop-fed node, the longest chain of loop-fed nodes leading into it, counted in nodes, over counted wires of
 * either kind. Loop-fed nodes that feed each other round a cycle form one group (a strongly connected component, found
 * by Tarjan's walk), and every node of a group gets one depth: the longest chain into the group plus the group's other
 * nodes. A chain through an earlier group counts all of that group's nodes. With no cycle this is the longest chain,
 * no node twice; inside a cycle the nodes tie. Each node and wire is visited once, never every path: chains of
 * diamonds double their paths at each stage.
 * @param {Set<string>} fed the loop-fed node ids
 * @param {Map<string,object[]>} inWires each node's counted in-wires, a wire into itself aside
 * @returns {Map<string,number>} the depth of every loop-fed id
 */
function chainDepths(fed, inWires) {
  // Each loop-fed node's loop-fed senders, one entry per wire.
  const senders = new Map();
  for (const id of fed) senders.set(id, inWires.get(id).map((w) => w.from.node).filter((f) => fed.has(f)));
  // Tarjan over the sender edges, with a stack of its own in place of recursion. A group closes only after every group
  // that sends it work, so `groups` comes out senders first.
  const index = new Map();
  const low = new Map();
  const open = [];
  const onOpen = new Set();
  const groupOf = new Map();
  const groups = [];
  const enter = (id) => { index.set(id, index.size); low.set(id, index.get(id)); open.push(id); onOpen.add(id); };
  for (const root of fed) {
    if (index.has(root)) continue;
    enter(root);
    const work = [[root, 0]];
    while (work.length) {
      const top = work[work.length - 1];
      const v = top[0];
      const from = senders.get(v);
      if (top[1] < from.length) {
        const u = from[top[1]++];
        if (!index.has(u)) { enter(u); work.push([u, 0]); }
        else if (onOpen.has(u)) low.set(v, Math.min(low.get(v), index.get(u)));
        continue;
      }
      work.pop();
      if (work.length) { const p = work[work.length - 1][0]; low.set(p, Math.min(low.get(p), low.get(v))); }
      if (low.get(v) !== index.get(v)) continue;
      const group = [];
      let u;
      do { u = open.pop(); onOpen.delete(u); groupOf.set(u, groups.length); group.push(u); } while (u !== v);
      groups.push(group);
    }
  }
  // The longest chain over the groups, senders first: `through[g]` counts the chain into group g and all g's nodes.
  const through = [];
  const depth = new Map();
  groups.forEach((group, g) => {
    let into = 0;
    for (const v of group) {
      for (const u of senders.get(v)) if (groupOf.get(u) !== g) into = Math.max(into, through[groupOf.get(u)]);
    }
    for (const v of group) depth.set(v, into + group.length - 1);
    through[g] = into + group.length;
  });
  return depth;
}

/**
 * The agent and script steps, left to right. Order is the graph's: the rank over forward wires, ties by the authored
 * position top to bottom, then left to right, then id. A step fed only by loop wires (a fix step a review sends work
 * to) sits just before the earliest step that sends it work, so the loop still points back; a chain of them behind one
 * sender keeps its order, a column each, and a cycle of them shares one. `col` is 0-based; steps that can run side by
 * side share one.
 * @param {object} stepper a v2 manifest
 * @returns {{id:string, col:number}[]}
 */
export function stepOrder(stepper) {
  const g = graphOf(stepper);
  if (!g) return [];
  const { nodes, byId, wires, allWires } = g;
  const loopWireIds = new Set(allWires.filter((w) => w.loop).map((w) => w.id));
  const ranks = rankNodes({ nodes, wires: allWires }, { loopWireIds });
  // Always a number: `rankNodes` keeps plain-object ranks, so an id such as `__proto__` (V2 refuses it) reads the
  // prototype, and every node behind it NaN.
  const rank = (id) => num(ranks[id]);

  // Every counted in-wire of a node, a wire into itself aside.
  const inWires = new Map(nodes.map((n) => [n.id, []]));
  for (const w of wires) if (w.from.node !== w.to.node) inWires.get(w.to.node).push(w);

  // Loop-fed: the least fixed point of "every in-wire is a loop wire or comes from a loop-fed node".
  const fed = new Set();
  for (let added = true; added;) {
    added = false;
    for (const n of nodes) {
      const ins = inWires.get(n.id);
      if (fed.has(n.id) || !ins.length) continue;
      if (ins.every((w) => w.loop || fed.has(w.from.node))) { fed.add(n.id); added = true; }
    }
  }

  // The smallest rank among the senders behind a loop-fed node, walked back through loop-fed nodes, each node once
  // (a loop wire out of a loop-fed node is walked through, never the anchor). Null when no sender is reached.
  const anchor = (id) => {
    const seen = new Set([id]);
    const stack = [id];
    let best = null;
    while (stack.length) {
      for (const w of inWires.get(stack.pop())) {
        const from = w.from.node;
        if (seen.has(from)) continue;
        seen.add(from);
        if (fed.has(from)) stack.push(from);
        else if (best === null || rank(from) < best) best = rank(from);
      }
    }
    return best;
  };
  // The longest chain of loop-fed nodes leading into each one (a cycle of them shares one depth).
  const depth = chainDepths(fed, inWires);
  const maxRank = nodes.reduce((m, n) => Math.max(m, rank(n.id)), 0);
  const key = (id) => {
    if (!fed.has(id)) return rank(id);
    const at = anchor(id);
    const d = depth.get(id) / 1000;
    return at === null ? maxRank + 1 + d : at - 0.5 + d;
  };

  const steps = nodes.filter(isStep).map((n) => ({ n, k: key(n.id) }));
  steps.sort((a, b) => a.k - b.k || num(a.n.y) - num(b.n.y) || num(a.n.x) - num(b.n.x)
    || (a.n.id < b.n.id ? -1 : a.n.id > b.n.id ? 1 : 0));
  // Columns over the kept steps only: a new one each time the key changes.
  let col = 0;
  return steps.map((s, i) => {
    if (i > 0 && s.k !== steps[i - 1].k) col += 1;
    return { id: s.n.id, col };
  });
}

/**
 * Each loop wire with the real steps that send and receive work through it. A loop wire can leave or enter a helper
 * card (an OR valve): `senders` walks back from its `from` and `targets` forward from its `to` through helper cards,
 * depth-first in wire order, until each path reaches an agent or a script. Each list holds a step once, in the order
 * first reached; a self-loop has the step in both; an id that names no node is dropped. Spans follow wire order.
 * @param {object} stepper a v2 manifest
 * @returns {{wireId:string, from:string, fromPort:string, to:string, senders:string[], targets:string[],
 *   maxCycles:number|null, onExhausted:string|null}[]}
 */
export function loopSpans(stepper) {
  const g = graphOf(stepper);
  if (!g) return [];
  const { byId, wires, allWires } = g;
  const ends = (id, dir, seen) => {
    if (seen.has(id)) return [];
    seen.add(id);
    if (!byId.has(id)) return [];
    if (isStep(byId.get(id))) return [id];
    return wires.filter((w) => (dir === 'out' ? w.from.node : w.to.node) === id)
      .flatMap((w) => ends(dir === 'out' ? w.to.node : w.from.node, dir, seen));
  };
  return allWires.filter((w) => w.loop && w.from && w.to).map((w) => ({
    wireId: w.id,
    from: w.from.node,
    fromPort: w.from.port,
    to: w.to.node,
    senders: ends(w.from.node, 'in', new Set()),
    targets: ends(w.to.node, 'out', new Set()),
    maxCycles: w.maxCycles ?? null,
    onExhausted: w.onExhausted ?? null,
  }));
}
