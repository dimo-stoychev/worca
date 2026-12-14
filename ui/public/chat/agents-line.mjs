// ui/public/chat/agents-line.mjs — the agents that work now, as the last thing in the chat. One small line on top of the
// message box for every run the chat follows: a dot that breathes and a count (`2 agents working · 2 runs`). It stays in
// view while the conversation scrolls, and it is gone while nobody works. A press opens it like a console: each run is a
// heading (a press on it takes the chat to that run's anchor, run-line-row.mjs), under it its agents (workingAgentsOf,
// src/shared/run-card.mjs), then the helpers of each agent; every one has a line with an arrow that says what it does
// now, its newest tool line as written. An agent that waits for the person makes the line stand still and say so first.
// No timers, no icons, no box: text only. It is never read out as it moves. A paint writes only what changed and keeps
// a line by its key, so its motion never starts again. No state in module scope: the widgets column owns it
// (widgets-column.mjs) and paints it with the runs it follows.
import { icon } from '../icons.mjs';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The tree's marks, drawn with box characters: a branch, the last branch, and the room under each. */
const TEE = '├─ ';
const ELBOW = '└─ ';
const BAR = '│  ';
const GAP = '   ';
const ARROW = '→ ';
const WAITS = 'Waits for your answer';
const WORKING = 'Working';

/**
 * The line as data. Pure.
 * @param {Array<{key:string, title?:string, agents?:Array<object>}>} runs the runs the chat follows that have not ended,
 *   in their order; `agents` is workingAgentsOf's list
 * @returns {{main:string, more:string, still:boolean, groups:Array<{key:string, title:string,
 *   rows:Array<{key:string, kind:'agent'|'sub'|'does', lead:string, name:string, item:string, text:string,
 *   wait:boolean}>}>}|null} null while nobody works. `main` and `more` are the resting line's words; `still` when an
 *   agent waits for the person. A group is one run with agents at work; a row is one console line: an agent or a helper
 *   (`lead`, the tree's marks, then `name` and `item`), or what the one above it does (`lead`, then `text`).
 */
export function agentsLineOf(runs) {
  const groups = [];
  let working = 0;
  let waiting = 0;
  for (const run of Array.isArray(runs) ? runs : []) {
    if (!isObj(run) || !str(run.key)) continue;
    const agents = (Array.isArray(run.agents) ? run.agents : []).filter((a) => isObj(a) && str(a.key));
    if (!agents.length) continue;
    const rows = [];
    agents.forEach((a, i) => {
      const lastAgent = i === agents.length - 1;
      const under = lastAgent ? GAP : BAR;
      if (a.idle) waiting += 1; else working += 1;
      rows.push({ key: `a:${a.key}`, kind: 'agent', lead: lastAgent ? ELBOW : TEE, name: str(a.name), item: str(a.item), text: '', wait: false });
      rows.push({ key: `a:${a.key}:does`, kind: 'does', lead: under + ARROW, name: '', item: '',
        text: a.idle ? WAITS : str(a.line) || str(a.doing) || WORKING, wait: !!a.idle });
      const subs = (Array.isArray(a.subs) ? a.subs : []).filter((h) => isObj(h) && str(h.key));
      subs.forEach((h, k) => {
        const lastSub = k === subs.length - 1;
        rows.push({ key: `s:${a.key}:${h.key}`, kind: 'sub', lead: under + (lastSub ? ELBOW : TEE), name: str(h.name), item: str(h.item), text: '', wait: false });
        rows.push({ key: `s:${a.key}:${h.key}:does`, kind: 'does', lead: under + (lastSub ? GAP : BAR) + ARROW, name: '', item: '',
          text: str(h.line) || WORKING, wait: false });
      });
    });
    groups.push({ key: run.key, title: str(run.title) || 'Run', rows });
  }
  if (!groups.length) return null;
  if (waiting > 0) {
    return { main: `${plural(waiting, 'agent waits', 'agents wait')} for you`, more: working > 0 ? `· ${working} working` : '', still: true, groups };
  }
  return { main: plural(working, 'agent working', 'agents working'), more: groups.length > 1 ? `· ${groups.length} runs` : '', still: false, groups };
}

function setText(n, text) { const t = String(text ?? ''); if (n.textContent !== t) n.textContent = t; }
function setHidden(n, hidden) { if (n.hidden !== !!hidden) n.hidden = !!hidden; }
function setAttr(n, name, value) { if (n.getAttribute(name) !== value) n.setAttribute(name, value); }

/**
 * @param {Document} doc
 * @param {{onJump?:(key:string) => void, id?:string}} [opts] `onJump(key)`: a run's name was pressed (its follow's key);
 *   `id`: the console's id, which the line's button names
 * @returns {{el:HTMLElement, paint:(line:object|null) => void, open:() => boolean, setOpen:(on:boolean) => void,
 *   shown:() => boolean}} `el` is `section.chat-agents`, hidden while nobody works; `paint` takes agentsLineOf's data
 */
export function createAgentsLine(doc, { onJump = null, id = 'chat-agents-console' } = {}) {
  const make = (tag, cls, parent) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (parent) parent.append(n);
    return n;
  };
  const el = make('section', 'chat-agents');
  el.setAttribute('aria-label', 'Agents working now');
  el.hidden = true;
  const head = make('button', 'chat-agents-head', el);
  head.type = 'button';
  head.setAttribute('aria-expanded', 'false');
  head.setAttribute('aria-controls', id);
  make('span', 'chat-agents-dot', head).setAttribute('aria-hidden', 'true');
  const main = make('span', 'chat-agents-main', head);
  const more = make('span', 'chat-agents-more', head);
  head.append(icon(doc, 'chevron', 12, 'ic chat-agents-arrow'));
  const box = make('div', 'chat-agents-console', el);
  box.id = id;
  box.hidden = true;
  let isOpen = false;
  const groups = new Map();    // a run's key → { el, name, rows: Map key → nodes }

  head.addEventListener('click', () => setOpen(!isOpen));

  function setOpen(on) {
    isOpen = !!on;
    setAttr(head, 'aria-expanded', String(isOpen));
    setAttr(el, 'data-open', String(isOpen));
    setHidden(box, !isOpen);
  }

  function buildGroup(key) {
    const g = make('div', 'chat-agents-run');
    g.dataset.key = key;
    const top = make('div', 'chat-agents-ln', g);
    const name = make('button', 'chat-agents-jump', top);
    name.type = 'button';
    name.addEventListener('click', () => { if (typeof onJump === 'function') onJump(key); });
    const up = make('span', 'chat-agents-tr', top);
    up.textContent = ' ↑';
    up.setAttribute('aria-hidden', 'true');
    return { el: g, top, name, rows: new Map() };
  }

  function buildRow(row) {
    const ln = make('div', 'chat-agents-ln');
    ln.dataset.kind = row.kind;
    const lead = make('span', 'chat-agents-tr', ln);
    if (row.kind === 'does') return { ln, lead, text: make('span', 'chat-agents-does', ln) };
    const name = make(row.kind === 'agent' ? 'b' : 'span', 'chat-agents-name', ln);
    const item = make('span', 'chat-agents-item', ln);
    return { ln, lead, name, item };
  }

  function paintGroup(g, data) {
    setText(g.name, data.title);
    setAttr(g.name, 'aria-label', `Go to where ${data.title} was asked for`);
    const keep = new Set(data.rows.map((r) => r.key));
    for (const [key, r] of g.rows) if (!keep.has(key)) { r.ln.remove(); g.rows.delete(key); }
    let prev = g.top;
    for (const row of data.rows) {
      let r = g.rows.get(row.key);
      if (!r) { r = buildRow(row); g.rows.set(row.key, r); }
      setText(r.lead, row.lead);
      if (row.kind === 'does') {
        setText(r.text, row.text);
        if (r.text.classList.contains('is-wait') !== row.wait) r.text.classList.toggle('is-wait', row.wait);
      } else {
        setText(r.name, row.name);
        setText(r.item, row.item ? `  ${row.item}` : '');
      }
      // A line in its place is not moved: a moved node starts its motion again.
      if (prev.nextSibling !== r.ln) g.el.insertBefore(r.ln, prev.nextSibling);
      prev = r.ln;
    }
  }

  function paint(line) {
    const data = isObj(line) && Array.isArray(line.groups) && line.groups.length ? line : null;
    setHidden(el, !data);
    if (!data) {
      for (const g of groups.values()) g.el.remove();
      groups.clear();
      return;
    }
    setText(main, data.main);
    setText(more, data.more);
    setHidden(more, !data.more);
    setAttr(el, 'data-still', String(!!data.still));
    const keep = new Set(data.groups.map((g) => g.key));
    for (const [key, g] of groups) if (!keep.has(key)) { g.el.remove(); groups.delete(key); }
    let prev = null;
    for (const d of data.groups) {
      let g = groups.get(d.key);
      if (!g) { g = buildGroup(d.key); groups.set(d.key, g); }
      paintGroup(g, d);
      const at = prev ? prev.nextSibling : box.firstChild;
      if (at !== g.el) box.insertBefore(g.el, at);
      prev = g.el;
    }
  }

  setOpen(false);
  return { el, paint, open: () => isOpen, setOpen, shown: () => !el.hidden };
}
