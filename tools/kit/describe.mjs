// tools/kit/describe.mjs — pure functions over the registry's component list (tools/kit/registry.mjs). The only home
// of both; the jig is served this file as it is. No imports, no file access.

const GROUPS = ['variants', 'sizes', 'shapes', 'tones'];
/** Part names too short or too common to mean the library on their own. */
const GENERIC_PARTS = new Set(['ic', 'n', 'num', 'ti', 'tb', 'tt', 'td']);

/**
 * Every class the registry names as a library class: base, variant, size, shape, tone and part classes.
 * `scoped` is true for a tone, variant or generic part that does not start with one of its component's base names
 * (`green`, `done`, `n`): it counts only in a compound that also holds a base class (a generic part also counts under a
 * base class to its left), so `.acc.green` or `.nstat.done` never reads as a Badge. A part with a name of its own
 * (`sw-input`, `opt-sub`, `tag-x`) is never scoped: it sits on a child of the component, so a base class would never
 * share its compound.
 * A state class (`on`, `is-busy`) is generic and never a library class. The first component to name a class owns it.
 */
export function libraryClasses(components) {
  const out = new Map();
  for (const c of components) {
    const add = (cls, role) => {
      if (!cls || out.has(cls)) return;
      const scoped = !c.base.some((b) => cls.startsWith(b)) && (role !== 'part' || GENERIC_PARTS.has(cls));
      out.set(cls, { component: c.id, role, scoped });
    };
    for (const b of c.base) add(b, 'base');
    for (const g of GROUPS) for (const e of c[g] ?? []) add(e.class, g.slice(0, -1));
    for (const p of c.parts ?? []) add(p, 'part');
  }
  return out;
}

/** The class tokens of a class string or list. */
const tokens = (classList) => (Array.isArray(classList) ? classList : String(classList).split(/\s+/)).filter(Boolean);

/**
 * `{ component, variant, size, shape, tone }` (names; the default entry's name when none of its classes is
 * present) for the component whose base class is in `classList`, or null when there is none.
 */
export function describe(classList, components) {
  const have = new Set(tokens(classList));
  const c = components.find((x) => x.base.some((b) => have.has(b)));
  if (!c) return null;
  const out = { component: c.id };
  for (const g of GROUPS) {
    const list = c[g] ?? [];
    const hit = list.find((e) => e.class && have.has(e.class)) ?? list.find((e) => e.class === '') ?? null;
    out[g.slice(0, -1)] = hit ? hit.name : null;
  }
  return out;
}
