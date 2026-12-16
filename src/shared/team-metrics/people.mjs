// src/shared/team-metrics/people.mjs
// Who a team record belongs to. PURE: no I/O, no node: imports. One person can be on the branch under several actors:
// a git user name (a laptop, the CLI), `HASH@shared` (a shared instance), an older spelling without a key. joinPeople
// names the one actor they all count under, so By person, Cost and the Timeline agree.

const SHARED_RE = /^([0-9a-f]{16})@shared$/;
const text = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
export const lowName = (v) => text(v).toLowerCase();
const allLower = (s) => (s === s.toLowerCase() ? 1 : 0);

/** Union-find over string ids. */
export function unionFind() {
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(x) !== r) { const next = parent.get(x); parent.set(x, r); x = next; }
    return r;
  };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); };
  return { find, union, has: (x) => parent.has(x) };
}

/** The key a person's runs group under, or null (no actor). */
export const personOf = (r) => (typeof r?.actor === 'string' && r.actor ? r.person || r.actor : null);

/** The name shown for that key: the joined person's, else the name this instance knows, else the actor. */
export const personLabelOf = (r) => (personOf(r) ? r.person || (typeof r.actorName === 'string' && r.actorName) || r.actor : null);

/**
 * A new array: a record whose person is better known under another actor of theirs gains `person` (that actor); every
 * other record is the same object. Records with the same person key are one person, and so are records with the same
 * git name (case and spacing aside), as in the Timeline. Pass every record of the scope, not a date range, so a row
 * does not change with the range. `person` is display state: one found on a record is dropped.
 */
export function joinPeople(records) {
  const uf = unionFind();
  const nodeOf = new Map();   // actor string + key → a node of its group
  const idOf = (r) => `${r.actor}\u0000${typeof r.actorKey === 'string' ? r.actorKey : ''}`;
  const named = (r) => typeof r?.actor === 'string' && !!r.actor.trim();
  for (const r of records) {
    if (!named(r)) continue;
    const shared = SHARED_RE.exec(r.actor);
    const key = typeof r.actorKey === 'string' && r.actorKey ? r.actorKey : shared ? shared[1] : null;
    // A `HASH@shared` is no name. The address this instance knows for it is: an older record may still carry it.
    const name = !shared ? lowName(r.actor) : typeof r.actorName === 'string' && r.actorName.includes('@') ? lowName(r.actorName) : null;
    const node = key ? `k:${key}` : `n:${name}`;
    uf.find(node);
    if (key && name) uf.union(node, `n:${name}`);
    nodeOf.set(idOf(r), node);
  }
  const groups = new Map();   // root → actor → runs
  for (const r of records) {
    if (!named(r)) continue;
    const root = uf.find(nodeOf.get(idOf(r)));
    if (!groups.has(root)) groups.set(root, new Map());
    const g = groups.get(root);
    g.set(r.actor, (g.get(r.actor) || 0) + 1);
  }
  // A name before an address before a hash; then the most used spelling, a capitalised one, the alphabet.
  const kind = (a) => (SHARED_RE.test(a) ? 2 : a.includes('@') ? 1 : 0);
  const best = new Map([...groups].map(([root, g]) => [root, [...g].sort((a, b) => kind(a[0]) - kind(b[0]) || b[1] - a[1]
    || allLower(a[0]) - allLower(b[0]) || (a[0] < b[0] ? -1 : 1))[0][0]]));
  return records.map((r) => {
    if (!r) return r;
    const person = named(r) ? best.get(uf.find(nodeOf.get(idOf(r)))) : null;
    if (person && person !== r.actor) return { ...r, person };
    if (!('person' in r)) return r;
    const { person: _drop, ...rest } = r;
    return rest;
  });
}
