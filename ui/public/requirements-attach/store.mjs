// Attached-feature list for one composer (New run or Chat). Pure state:
// immutable snapshots, a hard cap, and sessionStorage persistence. No DOM.

export const MAX_ATTACHED = 10;

const EMPTY_SCOPE = Object.freeze({ pinned: false, projectKey: null, workspaceId: null, label: '' });

const isItem = (v) => v !== null && typeof v === 'object' && Number.isInteger(v.seq);

const cloneItems = (items) => items.map((i) => ({ ...i }));
const cloneScope = (s) => ({ ...s });

/** A stored or handed-in `{items, scope}` made safe: valid items only, one per seq, at most MAX_ATTACHED, and a
 *  whole scope. Anything else gives the empty list. */
export function normalizeAttached(value) {
  const seen = new Set();
  const items = [];
  for (const it of Array.isArray(value?.items) ? value.items : []) {
    if (!isItem(it) || seen.has(it.seq)) continue;
    seen.add(it.seq);
    items.push({ ...it });
  }
  const scope =
    value?.scope && typeof value.scope === 'object'
      ? { ...EMPTY_SCOPE, ...value.scope }
      : cloneScope(EMPTY_SCOPE);
  return { items: items.slice(0, MAX_ATTACHED), scope };
}

function restore(storage, key) {
  const empty = { items: [], scope: cloneScope(EMPTY_SCOPE) };
  let raw;
  try {
    raw = storage?.getItem(key);
  } catch {
    return empty;
  }
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) return empty;
    return normalizeAttached(parsed);
  } catch {
    return empty;
  }
}

export function createAttachStore({ storage, key }) {
  let state = restore(storage, key);
  const subscribers = new Set();

  const snapshot = () => ({ items: cloneItems(state.items), scope: cloneScope(state.scope) });

  function commit(next) {
    state = next;
    try {
      storage?.setItem(key, JSON.stringify(state));
    } catch {
      // Persistence is best-effort (quota, private mode); in-memory state stays authoritative.
    }
    for (const fn of [...subscribers]) fn(snapshot());
  }

  return {
    get: snapshot,

    add(incoming) {
      const have = new Set(state.items.map((i) => i.seq));
      const fresh = [];
      for (const it of incoming ?? []) {
        if (!isItem(it) || have.has(it.seq)) continue;
        have.add(it.seq);
        fresh.push({ ...it });
      }
      if (state.items.length + fresh.length > MAX_ATTACHED) return { ok: false, reason: 'limit' };
      if (fresh.length) commit({ ...state, items: [...state.items, ...fresh] });
      return { ok: true };
    },

    remove(seq) {
      if (!state.items.some((i) => i.seq === seq)) return;
      commit({ ...state, items: state.items.filter((i) => i.seq !== seq) });
    },

    clear() {
      commit({ ...state, items: [] });
    },

    setStatuses(map) {
      const patch = map ?? {};
      commit({
        ...state,
        items: state.items.map((it) => {
          const p = patch[it.seq];
          if (p === undefined || p === null) return { ...it };
          return typeof p === 'string' ? { ...it, status: p } : { ...it, ...p };
        }),
      });
    },

    setScope(scope) {
      commit({ ...state, scope: { ...EMPTY_SCOPE, ...scope } });
    },

    /** Another composer's set takes this one's place: items and scope together, in one notification. */
    replace(next) {
      commit(normalizeAttached(next));
    },

    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
}
