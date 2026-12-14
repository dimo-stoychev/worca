// ui/public/run-status-card.mjs — the one status block (runs redesign spec §3.4, §5.3): the run page (live and
// finished) draws the dot or symbol, the status line, the stage bar and the actions from runModel / groupModel through this
// module. The group page's card, rail and line of runs are group-card.mjs, group-page.mjs and runs-line.mjs. Pure DOM
// over the host's ownerDocument; app.js and group-page.mjs bind the handlers.
import { paintStatusDot } from './status-dot.mjs';
import { paintProgressBar, paintChainBar } from './run-progress-bar.mjs';
import { ACTION_LABEL } from '../../src/shared/run-model.mjs';
import { icon } from './icons.mjs';

const BAR_STATES = new Set(['starting', 'working', 'needs-you', 'paused']);       // D20: the states the list draws a bar for
const GROUP_ENDED = new Set(['ready', 'in-review', 'merged']);
// Slice 3 (the group page's `hold`): a member between two runs, or before its graph is known, keeps the last bar.
const BETWEEN_RUNS = new Set(['waiting', 'starting']);
// A progress that knows nothing yet: runProgress's P6 answer for a run with no graph (no step, nothing done).
const blankProgress = (p) => !!p && p.mode === 'nodes' && !p.step && !(p.fraction > 0);
// View PR is navigation, never the primary (design system, PR controls).
const PRIMARY = new Set(['answer', 'resume', 'retry', 'start-now', 'ship']);
// A PR bar button leads with its icons.mjs glyph, 14px on .btn-sm.
const ACTION_ICON = Object.freeze({ ship: 'pr-create', 'open-pr': 'pull-request' });
// D5, D24: actions the model lists that have no flow yet. Shown (one model on every surface), but disabled with the
// reason. Ask for changes has one now (Shaper): each host says when it is not available there (disable['ask-changes']).
const UNAVAILABLE = Object.freeze({ retry: 'Start a new run to try again' });
const isGroup = (m) => !!(m && m.count && Array.isArray(m.members));
/** The group bar shows (and carries "{done} done") while a group of 2 or more runs has not ended. */
export function groupBarShows(m) {
  return isGroup(m) && !GROUP_ENDED.has(m.state) && !!m.progress && m.progress.total >= 2;
}
const textEl = (doc, tag, cls, text) => { const e = doc.createElement(tag); e.className = cls; e.textContent = text; return e; };

const SEP = ' · ';
/** D2: the visible status text. The word leads only when the line does not already state it (the model marks a
 *  round line, whose "Running" stands for Working, with lineSaysState). Beside a bar that names the stages
 *  (`stageBar`), a working run's line is `barLine`: the step alone, the stage being on the bar.
 *  `text` is the one-line "State · detail" form (lists, tooltips, data-text). A card head draws `head` (1–3 words: the
 *  line's own first segment when it states the state, "Ready to ship", "Running"; else the model's word) and
 *  `detail` (the rest, '' when nothing is left). */
export function statusText(m, { stageBar = false } = {}) {
  const own = m && (stageBar && m.barLine != null ? m.barLine : m.line);
  const line = String(own || '');
  const word = String((m && m.word) || '');
  const said = !word || !!(m && m.lineSaysState) || line.toLowerCase().includes(word.toLowerCase());
  const text = said ? line || word : line ? `${word}${SEP}${line}` : word;
  const segs = line ? line.split(SEP) : [];
  const lw = word.toLowerCase();
  let head; let rest;
  if (segs.length && (!word || (m && m.lineSaysState) || segs[0].toLowerCase().startsWith(lw))) {
    [head, ...rest] = segs;
  } else {
    head = word;
    rest = segs.filter((x) => x.toLowerCase() !== lw);       // "Build · failed · Implementation" → "Build · Implementation"
  }
  return { word, line, text, head, detail: rest.join(SEP) };
}

/** The run's own bar shows (a group draws the current member's instead). A run in Needs you only through its PR has
 *  finished its pipeline, so it has no bar (an empty one read as 0%). */
const barShows = (cur) => !!(cur && cur.progress && BAR_STATES.has(cur.state) && !cur.prNeeds);
/** statusText's `stageBar` for a status block painted from `m`. */
export const stageBarOf = (m) => !!m && !isGroup(m) && barShows(m);

/** The run page's split of statusText: the header's state line says `head · step`, the card only `rest` (reason,
 *  timing, verdict), never the head or the step again. */
export function statusSplit(m, { stageBar = false } = {}) {
  const st = statusText(m, { stageBar });
  const segs = st.detail ? st.detail.split(SEP) : [];
  const stage = m && m.progress && m.progress.mode === 'stages' ? String(m.progress.label || '') : '';
  const working = !!m && m.state === 'working';
  const step = working ? String(m.barLine || stage || segs[0] || '') : stage && segs[0] === stage ? stage : '';
  const drop = new Set(working ? [step, stage] : [step]);
  return { head: st.head, step, rest: segs.filter((s) => s && !drop.has(s)).join(SEP) };
}

/** Run page restyle (C18): the state line's parts with the step `where` standing where the stage `S` stood, by whole-part
 *  equality ("Build tools" keeps its words): a part equal to S becomes `where`, a head "Stopped at S" becomes "Stopped
 *  at <where>" ("Stopped" with no step), empty parts drop, and a rest part equal to the step part goes (said once). */
function namedStep(sp, rests, S, where) {
  const swap = (p) => (p === S ? where : p);
  const stoppedAt = `Stopped at ${S}`;
  const head = sp.head === stoppedAt ? (where ? `Stopped at ${where}` : 'Stopped') : swap(sp.head);
  const step = swap(sp.step);
  return { head, step, rests: rests.map(swap).filter((p) => p && p !== step) };
}

/** Run page restyle 09 (C4): the state line's parts, `{ dot, word, step, facts, chips }`, built once into `host` and kept
 *  there (`host.__sl`, the line's one cache), so whichever painter reaches the line first builds it: paintStateLine, or a
 *  chip painter putting the person or the run's kind into `chips` before the line's first paint. Null without a host. */
export function stateLineParts(host) {
  if (!host) return null;
  if (!host.__sl) {
    const doc = host.ownerDocument;
    const dot = doc.createElement('span');
    const word = textEl(doc, 'span', 'run-state-word', '');
    const step = textEl(doc, 'span', 'run-state-step', '');
    const facts = textEl(doc, 'span', 'run-state-facts', '');
    facts.hidden = true;
    const chips = textEl(doc, 'span', 'run-state-chips', '');
    host.replaceChildren(dot, word, step, facts, chips);
    host.__sl = { dot, word, step, facts, chips };
  }
  return host.__sl;
}

/** Paint the run page's state line into `host` (idempotent): the dot or symbol, the state word and the step. Its nodes
 *  are built once (stateLineParts), so a live repaint never takes the focus off a line that links to the questions.
 *  `rest` (issue 1692, a finished run whose card has a route): the line also says the reason the card would.
 *  `where` (run page restyle, C18): the step the run page's status line is on ('' with no bubble), said where a stages
 *  progress's stage was; without it (not a string) or without a stage label, the line is as it was. A marked working
 *  run worded by its stage (`m.stageHead`, Shaper slice 7) keeps that wording: one line on every surface.
 *  `facts` (run page restyle 09, C4): strings said after the state (the project, the start time); empty ones drop, and
 *  with none left the facts span is empty and hidden. `data-text` never holds them (the question link's name reads it);
 *  the title adds them. */
export function paintStateLine(host, m, { stageBar = false, rest = false, where, facts = [] } = {}) {
  if (!host || !m) return;
  const { dot, word, step, facts: factsEl } = stateLineParts(host);
  const sp = statusSplit(m, { stageBar });
  paintStatusDot(dot, m);
  const S = m.progress && m.progress.mode === 'stages' ? String(m.progress.label || '') : '';
  const rests = rest && sp.rest ? sp.rest.split(SEP) : [];
  const parts = typeof where === 'string' && S && !m.stageHead ? namedStep(sp, rests, S, where) : { head: sp.head, step: sp.step, rests };
  const after = [parts.step, ...parts.rests].filter(Boolean).join(SEP);
  const said = after ? `${SEP}${after}` : '';
  if (word.textContent !== parts.head) word.textContent = parts.head;
  if (step.textContent !== said) step.textContent = said;
  step.hidden = !said;
  const kept = (Array.isArray(facts) ? facts : []).filter((f) => typeof f === 'string' && f);
  const told = kept.length ? `${SEP}${kept.join(SEP)}` : '';
  if (factsEl.textContent !== told) factsEl.textContent = told;
  factsEl.hidden = !told;
  host.dataset.state = m.state;
  host.dataset.text = parts.head + said;
  host.title = parts.head + said + told;              // the line ellipsizes: the whole text on hover
}

/** D10: the kind chip. `row` is runs-list.mjs groupRow's output, or null for a single run. A growing run sequence (chat
 *  flow C15) counts its build runs only, and says Planning while it has none yet. */
export function kindLabel(row) {
  if (!row || row.kind !== 'chain' || !row.model) return 'Run';
  const n = row.model.count.total;
  const kind = row.groupKind === 'user' ? 'Group' : row.groupKind === 'sequence' ? 'Run sequence' : 'Chain';
  if (row.model.count.text === 'Planning') return `${kind} · Planning`;
  return `${kind} · ${n} run${n === 1 ? '' : 's'}`;
}

/** Paint the status block into `host` (idempotent): dot or symbol, status text, group bar, current run bar.
 *  `hold` (the group page, slice 3): a live group's member between runs keeps the last bar, edge still.
 *  `lead: false` (the run pages): the state line under the title already shows the dot, the word and the step, so the
 *  block shows only statusSplit's `rest`, and no head at all when nothing is left. The data-* facts stay whole.
 *  `rest: false` (issue 1692): the state line says the rest too, so the block keeps only its bars and role rows. */
export function paintRunStatus(host, m, { hold = false, lead = true, rest = true, detailHref } = {}) {
  if (!host || !m) return;
  const doc = host.ownerDocument;
  if (!host.__rs) {
    host.classList.add('run-status');
    const head = textEl(doc, 'div', 'run-status-head', '');
    const dot = doc.createElement('span');
    const word = textEl(doc, 'span', 'run-status-word', '');
    const detail = textEl(doc, 'span', 'run-status-detail', '');
    detail.hidden = true;
    head.append(dot, word, detail);
    const group = textEl(doc, 'div', 'run-prog-chain run-status-group', '');
    const bar = textEl(doc, 'div', 'run-prog run-status-bar', '');
    group.hidden = true;
    bar.hidden = true;
    const roles = textEl(doc, 'div', 'run-status-roles', '');
    roles.hidden = true;
    host.append(head, roles, group, bar);
    host.__rs = { head, dot, word, detail, group, bar, roles };
  }
  const { head, dot, word, detail, group, bar } = host.__rs;
  host.dataset.state = m.state;
  host.dataset.word = m.word;
  host.dataset.line = m.line;
  // A run whose PR status is unknown keeps the internal ready state: readers of the card (the chat's anchors) ask this.
  if (m.prUnknown) host.dataset.prUnknown = 'true'; else delete host.dataset.prUnknown;
  const g = isGroup(m);
  const cur = g ? m.current : m;
  const show = barShows(cur);
  paintStatusDot(dot, m);
  const st = statusText(m, { stageBar: !g && show });
  host.dataset.text = st.text;                       // the one-line "State · detail" (lists and tests read this form)
  if (word.textContent !== st.head) word.textContent = st.head;
  const said = lead ? st.detail : rest ? statusSplit(m, { stageBar: !g && show }).rest : '';
  if (typeof detailHref === 'string') {
    // Slice 7 (D7): the status is one link (the hold's reason, to the Ship card); no title opens over it.
    let link = host.__rs.link;
    if (!link || link.parentElement !== detail) {
      link = host.__rs.link = textEl(doc, 'a', 'run-status-link', '');
      detail.replaceChildren(link);
    }
    if (link.getAttribute('href') !== detailHref) link.setAttribute('href', detailHref);
    if (link.textContent !== (st.line || st.text)) link.textContent = st.line || st.text;
    detail.removeAttribute('title');
    detail.hidden = false;
    word.hidden = true;
  } else {
    if (host.__rs.link) { host.__rs.link = null; detail.hidden = true; }   // the checkpoint's attribute order again
    detail.textContent = said;
    detail.title = said;                              // clamped at 2 lines: the full text on hover
    detail.hidden = !said;
    word.hidden = !lead;
  }
  dot.hidden = !lead;
  head.hidden = !lead && !said;
  if (groupBarShows(m)) {
    paintChainBar(group, { total: m.progress.total, fraction: m.progress.fraction, text: `${m.count.done} done` });
  } else group.hidden = true;
  // A12: one row per role while role reviews run, or the one Refine line (role-review.mjs liveRoleRows).
  const roles = cur ? cur.roles : null;
  host.__rs.roles.hidden = !roles;
  if (roles) {
    host.__rs.roles.replaceChildren(...(roles.refine ? [textEl(doc, 'div', 'run-role-refine', roles.refine)]
      : roles.rows.map((x) => {
        const row = textEl(doc, 'div', 'run-role-row', '');
        const rdot = doc.createElement('span');
        rdot.className = `status-dot run-role-dot${x.live ? ' is-live' : ''}`;
        row.append(rdot, textEl(doc, 'span', 'run-role-name', x.label), textEl(doc, 'span', 'run-role-state', x.state));
        row.dataset.role = x.key;
        return row;
      })));
  }
  // Slice 3: keep the last good bar (same nodes, never hidden or rebuilt markless for a frame). Never for a member in
  // Needs you through its PR, a failed or stopped one, or an ended group: those are real changes.
  const keep = hold && g && !!cur && !cur.prNeeds && !bar.hidden && !!bar.dataset.mode
    && (show ? blankProgress(cur.progress) : BETWEEN_RUNS.has(cur.state));
  if (keep) {
    bar.dataset.pulse = 'off';
    return;
  }
  bar.hidden = !show;
  if (show) paintProgressBar(bar, cur.progress, { pulse: !!cur.pulse });
}

/**
 * D4: the actions of `m.actions`, in model order. `own` maps an action id to an existing element that keeps its own
 * handler; one element may stand for two ids (Pause / Resume). Every other id gets a small button made here (kept in
 * `host.__made`, never confused with an own element), which calls `onAction(id, button)`. Every action shown carries
 * data-model-action. Own elements that live inside `host` (the chat card's Pause / Stop) are ordered with the made
 * ones; own elements elsewhere (the run page's bar) are only shown or hidden. `plain`: actions that are not the primary
 * here for now (Answer, while the waiting card's own field holds the primary).
 */
export function syncActions(host, m, { own = {}, pool = [], covered = {}, disable = {}, labels = {}, skip = [], plain = [], small = true, onAction = () => {} } = {}) {
  if (!host) return;
  const doc = host.ownerDocument;
  // `skip`: actions this host leaves to another control (the run page's ⋯ owns Archive and Report, slice 2).
  const want = ((m && m.actions) || []).filter((id) => !skip.includes(id));
  host.__onAction = onAction;
  const made = host.__made || (host.__made = new Map());
  // `pool`: every existing button this host manages. One the model does not own is hidden here, so no painter's
  // last `hidden` value (a "Pause" left over from a run that has ended) survives.
  for (const b of new Set([...pool, ...Object.values(own)].filter(Boolean))) {
    const hit = want.find((id) => own[id] === b);
    b.hidden = !hit;
    if (hit) b.dataset.modelAction = hit; else delete b.dataset.modelAction;
  }
  // `covered`: an action already drawn elsewhere on this host (the glance's PR call-to-action). It is tagged, never
  // shown or hidden here, and no second button is made for it.
  for (const [id, e] of Object.entries(covered)) if (e) { if (want.includes(id)) e.dataset.modelAction = id; else delete e.dataset.modelAction; }
  const drawn = (id) => !!own[id] || !!covered[id];
  // An own element inside the host (the chat card's Resume) is ranked like a made one; one elsewhere keeps its
  // painter's look.
  const inHost = (id) => !!own[id] && own[id].parentNode === host;
  const primary = want.find((id) => PRIMARY.has(id) && !plain.includes(id) && (!drawn(id) || inHost(id))) || null;
  for (const b of new Set(Object.values(own).filter((o) => o && o.parentNode === host))) {
    b.classList.toggle('btn-primary', !!primary && own[primary] === b);
  }
  const order = [];
  for (const id of want) {
    const o = own[id];
    if (o) { if (o.parentNode === host && !order.includes(o)) order.push(o); continue; }
    if (covered[id]) continue;
    let b = made.get(id);
    if (!b) {
      b = doc.createElement('button');
      b.type = 'button';
      b.dataset.modelAction = id;
      b.addEventListener('click', () => { if (!b.disabled) host.__onAction(b.dataset.modelAction, b); });
      made.set(id, b);
    }
    // Run 4 (D2): a host may name an action after what it does here ("Approve 2 runs" for answer); set on every sync.
    const label = labels[id] || ACTION_LABEL[id] || id;
    if (b.textContent !== label) b.replaceChildren(...(ACTION_ICON[id] ? [icon(doc, ACTION_ICON[id], 14)] : []), label);
    // Set on every sync, so a reason that no longer holds (a run that finished pausing) re-enables the button.
    const why = UNAVAILABLE[id] || disable[id] || '';
    b.disabled = !!why;
    b.title = why;
    b.className = `btn${small ? ' btn-sm' : ''}${id === primary ? ' btn-primary' : ''}`;
    order.push(b);
  }
  for (const [id, b] of made) if (!want.includes(id) || drawn(id)) { b.remove(); made.delete(id); }
  // Re-append only when the order changed: moving a focused button would drop its focus (app-js-repaint-drops-focus).
  const now = [...host.children].filter((c) => order.includes(c));
  if (now.length !== order.length || now.some((b, i) => b !== order[i])) host.append(...order);
}

/**
 * D4: what an existing Pause / Resume element stands for. Its painter has already set `dataset.action` and the label
 * from the run's status, so it is owned as `resume` only when it reads Resume, and as `pause` only when it reads Pause
 * while running. An interrupted, pausing or stopped-resumable run keeps a "Pause" label there (isPaused is only
 * `paused`), so the model's `resume` gets a made button instead.
 */
export function pauseResumeOwn(btn, status) {
  if (!btn) return {};
  if (btn.dataset.action === 'resume') return { resume: btn };
  if (btn.dataset.action === 'pause' && status === 'running') return { pause: btn };
  return {};
}
