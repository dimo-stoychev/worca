// ui/public/source-branch-picker.mjs — the Fixed branch select of Settings › Chat › Chat runs: source branch: local branches
// and a "Remote only" group, living on the same line as the mode select. The list is read from GET /api/branches (fresh)
// the first time the select is shown and again when it is opened later: a project on another mode never asks for it.
import { SOURCE_BRANCH_TEXT, isFixedBranchName } from '../../src/shared/chat-source-branch.mjs';

/** Remote branch names with no local twin (the "Remote only" group). */
export function remoteOnlyNames(data) {
  const remote = data && data.remote && Array.isArray(data.remote.branches) ? data.remote : null;
  if (!remote) return [];
  const have = new Set(Array.isArray(data.branches) ? data.branches : []);
  return remote.branches.filter((b) => typeof b === 'string' && b && !have.has(b));
}

/**
 * Mount the branch select into `line` (the mode select's `.drow-control`), after the mode select's box.
 * `own` is the stored branch name (or null). Returns { select, read, setVisible, dirty }:
 * read() → the picked name or null; dirty() → the person changed it.
 */
const FRESH_MS = 45_000;   // the server answers a fresh read from its own fetch for this long

export function mountFixedBranchPicker(line, { projectDir, own = null, fetchFn = (url) => fetch(url), doc = line.ownerDocument, now = () => Date.now() } = {}) {
  const wrap = doc.createElement('div'); wrap.className = 'select-wrap';
  const select = doc.createElement('select'); select.className = 'select'; select.setAttribute('aria-label', 'Fixed branch');
  wrap.append(select); wrap.hidden = true; line.append(wrap);
  let changed = false;
  const option = (value, label) => { const o = doc.createElement('option'); o.value = value; o.textContent = label; return o; };
  const only = (text) => { select.replaceChildren(option('', text)); select.disabled = true; };
  only(SOURCE_BRANCH_TEXT.loading);
  let listed = null;   // the names last painted, as one string: an unchanged list is not painted again
  const paint = (local, remote, remoteName) => {
    const keep = listed === null ? own : (select.value || null);   // a repaint keeps what the person picked
    select.disabled = false; select.replaceChildren(option('', SOURCE_BRANCH_TEXT.option));
    const group = (label, names, suffix = '') => {
      if (!names.length) return;
      const g = doc.createElement('optgroup'); g.label = label;
      for (const name of names) g.append(option(name, `${name}${suffix}`));
      select.append(g);
    };
    group('Branches', local);
    group('Remote only', remote, remoteName ? ` (on ${remoteName})` : '');
    if (keep && !local.includes(keep) && !remote.includes(keep)) select.append(option(keep, `${keep} (not found)`));
    select.value = keep || '';
  };
  // Read once when first shown, then again each time the select is opened, if the last read failed or is older
  // than the server's own fetch window. A list that arrives while the menu is open is painted when it closes.
  let busy = false; let readAt = 0; let failed = false; let waiting = null;
  const load = () => {
    if (busy || (readAt && !failed && now() - readAt < FRESH_MS)) return;
    busy = true; select.setAttribute('aria-busy', 'true');
    Promise.resolve().then(() => fetchFn(`/api/branches?projectDir=${encodeURIComponent(projectDir)}&fresh=1`))
      .then((r) => (r && r.ok ? r.json() : null)).catch(() => null)
      .then((data) => {
        busy = false;
        if (!select.isConnected) return;   // the page was rebuilt meanwhile
        select.removeAttribute('aria-busy'); readAt = now(); failed = !data;
        if (!data) {
          if (listed !== null) return;   // a failed refresh keeps the list already shown
          select.replaceChildren(option('', SOURCE_BRANCH_TEXT.failedList)); select.disabled = false;   // open it again to retry
          if (own) { select.append(option(own, own)); select.value = own; }
          return;
        }
        const local = (Array.isArray(data.branches) ? data.branches : []).filter(isFixedBranchName);
        const remote = remoteOnlyNames(data).filter(isFixedBranchName);
        const next = JSON.stringify([local, remote]);
        if (next === listed) return;
        const apply = () => { paint(local, remote, data.remote ? data.remote.name : ''); listed = next; };
        if (listed !== null && doc.activeElement === select) waiting = apply; else apply();
      });
  };
  select.addEventListener('focus', load);
  select.addEventListener('blur', () => { const apply = waiting; waiting = null; if (apply) apply(); });
  select.addEventListener('change', () => { changed = true; });
  return {
    select,
    read: () => select.value || null,
    setVisible: (on) => { wrap.hidden = !on; if (on) load(); },
    dirty: () => changed,
  };
}
