// ui/public/chat/run-proposal-card.mjs — the four-line run proposal card (plan 05, C9, C11, C14; README S10, S26).
// A person reads what will happen and where in four lines — the title, the brief, the target and workflow, the
// branches — and answers with one press: Start (or Schedule), Decline, or Advanced, which opens New run filled from
// the stored card. Settings at their defaults stay off the card; one the proposal changed is a chip. Start sends only
// what the card named (runBodyFromCard); the server's flip frame, never this card, shows the run once it starts.
// After an answer the same element is one line (C10, 05-3): the run's dot and word with View run, Declined with Undo,
// Superseded with See newer, Scheduled with Edit, or Not started. The handle takes every state change in place.
// The branches are two rows beside one drawing: where the run starts, on the spine, and where its work goes, on the
// branch that leaves the spine and merges back into it. The source of one project is a button: it opens the branch
// picker (chat/branch-tree.mjs: Local and Remote, each with its branches), and the branch picked there is the one Start
// sends, whatever the card named.
import { registerChatCard } from './extensions.mjs';
import { icon } from '../icons.mjs';
import { renderStatusDot } from '../status-dot.mjs';
import { createRunLineRow } from './run-line-row.mjs';
import { RUN_REREAD_MS } from './run-source.mjs';
import { openBranchTree } from './branch-tree.mjs';
import { gitOn } from '../git-gate.mjs';
import { projectKind } from '../run-kind.mjs';
import { actionError } from '../action-errors.mjs';
import { sourceRefNote } from '../branch-sync.mjs';
import { execEnvLabel } from '../exec-envs.mjs';
import { engineLabel } from '../../../src/shared/engine-switch.mjs';
import { cardTarget, namedOf, runBodyFromCard, scheduleFieldsOf } from '../../../src/shared/run-card-body.mjs';
import { planInputOfCard } from '../../../src/shared/plan-input.mjs';
import { proposalChips, shownChips } from '../../../src/shared/run-card-chips.mjs';
import { scheduleShortText, workflowStepNames, splitBranchTail } from '../../../src/shared/run-card-words.mjs';
import { SOURCE_BRANCH_TEXT, fixedBranchLabel, soleBranchPick } from '../../../src/shared/chat-source-branch.mjs';
import { NO_PROJECT_KEY, NO_PROJECT_NAME, NEEDS_REPO_NOTE } from '../../../src/shared/no-project.mjs';
import { formatInstant } from '../../../src/shared/schedule/recurrence.mjs';
import { tagsProblemText } from '../../../src/shared/tag-dimensions.mjs';
import { RUN_STATES } from '../../../src/shared/run-model.mjs';

// '_BUILDER', not '_TYPE', on purpose: 'run-proposal' is a key in the chat card registry, never a `card.type`. A run
// proposal has no type and is a moment card by cardStatus's rule for typeless cards (chat/moments.mjs); the moments
// test reads every `*_TYPE = '…'` of a registering file as a card type and would demand a list entry that means nothing.
export const RUN_PROPOSAL_BUILDER = 'run-proposal';
/** Several runs in a row (plan 05 C15): a real `card.type`, one of the chat's moment cards (chat/moments.mjs). */
export const SEQUENCE_CARD_TYPE = 'run-sequence';

/** The run controls (app.js chatRunControls) a started line's Stop calls (C18): handed over at registration, since the
 *  cards' ctx holds none. */
let registeredControls = null;

/** Register the four-line card under RUN_PROPOSAL_BUILDER, and the sequence card under its type. app.js calls this
 *  beside registerChatRunLine, with the run controls the started line's Stop uses. */
export function registerRunProposalCard({ controls = null } = {}) {
  registeredControls = controls && typeof controls === 'object' ? controls : null;
  registerChatCard(RUN_PROPOSAL_BUILDER, buildRunProposalCard);
  registerChatCard(SEQUENCE_CARD_TYPE, buildRunSequenceCard);
}

const BRIEF_MORE_CHARS = 140;
const MAX_STEP_DOTS = 8;
const NETWORK_NEXT = 'Nothing was started. Try again once the connection is back.';
/** A started line re-reads its run this often while the run is not finished (C10); the run source's cadence. */
export { RUN_REREAD_MS };
const LINE_ACT = Object.freeze({ started: 'View run', dismissed: 'Undo', superseded: 'See newer', scheduled: 'Edit' });
const LINE_WORD = Object.freeze({ dismissed: 'Declined', superseded: 'Superseded', failed: 'Not started' });

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const upperFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
/** The time zone a card's schedule is read in: its rule's, the zone it was proposed in, else this browser's (C13). */
const scheduleZone = (sch) => (sch && ((sch.rule && sch.rule.tz) || sch.timeZone)) || browserZone();
/** Worca is starting this card by itself (chat flow C4): still proposed, with `starting` set. A cleared key stays stored
 *  as null, so it is read for truth. The card shows its one line, the word Starting, with no button until the door's
 *  flip clears it (the line is built again then, with its run's row). */
const startingNow = (block) => Boolean(block) && block.state === 'proposed' && Boolean(block.starting);
/** Why Worca held this card for the person (C4, `held: { code, why }`): its extra line, or '' (a code with no why draws
 *  none: the card already says it, or the setting asked for the card). */
const heldWhy = (block) => (block && isObject(block.held) && typeof block.held.why === 'string' ? block.held.why.trim() : '');
/** The starting line's dot: the run's Starting look, as the run's row draws it before its run is read. */
const startingMark = (doc) => renderStatusDot(doc, { state: 'starting', ...RUN_STATES.starting });
/** Which one line a block shows (C10), or null while it is proposed. A failed start that made a run is that run; a card
 *  Worca is starting (C4) shows the started line, with the word Starting. */
export function lineKindOf(block) {
  const state = block && block.state;
  if (state === 'started' || (state === 'failed' && block.runId) || startingNow(block)) return 'started';
  if (state === 'failed' || state === 'dismissed' || state === 'superseded' || state === 'scheduled') return state;
  return null;
}
const isScheduled = (card) => Boolean(card.schedule && ['once', 'repeat', 'after'].includes(card.schedule.kind));
const chainsOnPrevious = (card) => Boolean(card.schedule && card.schedule.kind === 'after' && card.schedule.sourceFromPrevious);

/** The target a defaults or tags read is asked for: `{ projectDir }`, `{ workspaceId }`, or `{}` (No project). */
function targetQuery(card) {
  const t = cardTarget(card);
  if (t === 'workspace' && card.workspaceId) return { workspaceId: card.workspaceId };
  if (t === 'project' && card.projectDir) return { projectDir: card.projectDir };
  return {};
}

/** A text failure line: a network failure in the house words (actionError, with the caught error), a server refusal
 *  in its own words. */
function failureText(what, r) {
  if (r && r.cause !== undefined) {
    const e = actionError(what, r.cause, { next: NETWORK_NEXT });
    return `${e.title}: ${e.detail}`;
  }
  return String((r && r.error) || '');
}

/** A branch picked on the card, as the card reads it: its name under Local, `<remote>/<name>` under Remote. */
const pickText = (pick) => (pick.from === 'remote' ? `${pick.remote || 'origin'}/${pick.name}` : pick.name);
/** What Start adds for a picked branch: its name, and for one under Remote the sync that starts the run from the
 *  remote's copy (a branch under Local leaves the sync to the project's own setting, as a named branch does). */
const pickStart = (pick) => ({ sourceBranch: pick.name, ...(pick.from === 'remote' ? { syncBeforeStart: true } : {}) });
/** Whether a sentence names this branch as a word of its own (never as a part of another name). */
function namesBranch(text, name) {
  if (!text || !name) return false;
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_/-])${esc}($|[^A-Za-z0-9_/-])`).test(text);
}

/**
 * The drawings beside the two branch rows, 14 by 44: two 20px rows and the 4px between them, in the icon set's stroke
 * (2 of 24 at 14px). Each row has one dot, at its middle (10 and 34), and there is no other dot: a dot's row says
 * which line of text it is, its column says which branch. The spine (3.5) is the source branch, its dot by the first
 * row.
 *   fork:  the work goes to another branch. A line leaves the spine and ends at the second row's dot, on a column of
 *          its own (10.5); the spine goes on past it.
 *   merge: the run commits onto its source branch. The second row's dot is on the spine too; the work leaves the
 *          spine and comes back into it.
 * The markup is this module's own literal, never data.
 */
const GRAPH_OPEN = '<svg width="14" height="44" viewBox="0 0 14 44" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';
/** A row's dot: filled, 4px, so it reads as that row's mark at a glance (the step dots of the line above are filled too). */
const DOT = '<circle r="2" fill="currentColor" stroke="none" ';
const BRANCH_GRAPHS = Object.freeze({
  fork: `${GRAPH_OPEN}<path class="rpc-graph-spine" d="M3.5 12v30"></path>`
    + '<path class="rpc-graph-branch" d="M3.5 13c0 6 7 5 7 11v8"></path>'
    + `${DOT}cx="3.5" cy="10"></circle>${DOT}cx="10.5" cy="34"></circle></svg>`,
  merge: `${GRAPH_OPEN}<path class="rpc-graph-spine" d="M3.5 12v20"></path>`
    + '<path class="rpc-graph-branch" d="M3.5 12c0 4 7 2.5 7 6.5v7c0 4-7 2.5-7 6.5"></path>'
    + `${DOT}cx="3.5" cy="10"></circle>${DOT}cx="3.5" cy="34"></circle></svg>`,
});

/**
 * The branch block of a proposed card (C9b), two rows beside one drawing (BRANCH_GRAPHS), each row by its dot: the
 * source, and where the work goes (another branch, or the source itself: the two have different drawings). A run that
 * makes no branch has the first row alone, with the branch icon. The card says what each row reads (`paint`); this keeps the elements, so the source button and its
 * focus stay through every repaint, and it opens the branch picker under that button. The local branches are read once
 * per card, on the first need; the remote's on every opening (the server keeps its fetch 45 s).
 * `onPick({ from, name, remote? })` gets the branch a person picked.
 */
function createBranchBlock({ doc, ctx, projectDir, isIdle, onPick }) {
  const make = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const el = make('div', 'rpc-branch');
  const fromRow = make('div', 'rpc-branch-row is-from');
  const toRow = make('div', 'rpc-branch-row is-to');
  const from = make('span', 'rpc-branch-from');
  const to = make('span', 'sr-only', ' to ');
  const pick = make('button', 'rpc-pick-branch');
  pick.type = 'button';
  pick.setAttribute('aria-haspopup', 'dialog');
  pick.setAttribute('aria-expanded', 'false');
  pick.addEventListener('click', () => { void open(); });
  const graph = make('span', 'rpc-branch-graph');
  graph.setAttribute('aria-hidden', 'true');
  el.appendChild(fromRow);
  let lone = null;   // the first row stands alone, with its own icon (null: nothing painted yet)
  let local = null;
  let menu = null;
  let opening = false;
  let inUse = null;
  const read = (...opts) => (typeof ctx.branchesOf === 'function'
    ? Promise.resolve().then(() => ctx.branchesOf(projectDir, ...opts)).catch(() => null) : Promise.resolve(null));
  /** The local branches and the checked-out one, read once; a read that failed is made again at the next need. */
  function branches() {
    if (!local) {
      const mine = read().then((b) => { if ((!b || b.status === 'failed') && local === mine) local = null; return b; });
      local = mine;
    }
    return local;
  }
  const showing = () => Boolean(menu) && menu.el.isConnected;
  function close() { if (showing()) menu.close(); menu = null; }
  async function open() {
    if (opening || !isIdle()) return;
    if (showing()) { close(); return; }   // the button's second press closes its popover
    opening = true;
    try {
      const remote = read({ fresh: true }).then((b) => (b && b.remote) || null);
      const b = await branches();
      if (!isIdle() || !pick.isConnected) return;
      const names = b && Array.isArray(b.branches) ? b.branches : [];
      menu = openBranchTree({ doc, anchor: pick, local: names, current: b && b.current && b.current !== 'HEAD' ? b.current : null, remote,
        picked: inUse, localNote: b && b.status === 'empty' ? SOURCE_BRANCH_TEXT.empty : SOURCE_BRANCH_TEXT.failed, onPick });
    } finally { opening = false; }
  }
  return {
    el,
    branches,
    close,
    /**
     * @param {object} o
     * @param {string} o.source  what the first row reads
     * @param {boolean} o.canPick  the source is a button
     * @param {boolean} o.needed  nothing is picked yet and Start waits for it (the button is the row's call to act)
     * @param {Node|null} o.dest  the second row's words; null: no second row
     * @param {boolean} o.merges  the work goes back onto the source branch itself (the merge drawing, not the fork)
     * @param {string} o.tip  the block's tooltip
     * @param {{from:string, name:string}|null} o.inUse  the branch the picker marks as the one in use
     */
    paint({ source, canPick, needed = false, dest = null, merges = false, tip = '', inUse: use = null }) {
      inUse = use;
      from.textContent = source;
      if (canPick) {
        if (from.parentNode !== pick) pick.replaceChildren(from, icon(doc, 'chevron-down', 12, 'ic rpc-pick-arrow'));
        pick.classList.toggle('is-needed', needed);
        if (needed) pick.removeAttribute('aria-label'); else pick.setAttribute('aria-label', `Source branch: ${source}. Change`);
      } else close();
      const shown = canPick ? pick : from;
      const alone = !dest;
      if (shown.parentNode !== fromRow || alone !== lone) fromRow.replaceChildren(...(alone ? [icon(doc, 'git', 14)] : []), shown);
      lone = alone;
      if (dest) {
        const shape = merges ? 'merge' : 'fork';
        if (graph.dataset.shape !== shape) { graph.dataset.shape = shape; graph.innerHTML = BRANCH_GRAPHS[shape]; }
        if (graph.parentNode !== el) el.prepend(graph);
        toRow.replaceChildren(to, dest);
        if (toRow.parentNode !== el) el.appendChild(toRow);
      } else { graph.remove(); toRow.remove(); }
      el.title = tip;
    },
  };
}

/**
 * New run's prefill from the stored card (C14: the 05-2b and 05-6 keys). Every setting the proposal holds comes along:
 * the per-agent models as a rerun hold with no run id (the run-only lane, never `rerunOf`), or the preset alone when
 * the card names one; the PR choice, the schedule, the plan, the chat's requirements, and the card link, so a start
 * there marks the card started. `sourceBranch` is a branch the person picked on the card: it wins over the card's own.
 * @returns {Promise<object>}
 */
export async function prefillFromProposal(block, ctx, { sourceBranch = '' } = {}) {
  const card = (block && block.card) || {};
  // The card's chat and its requirements, before any await: by then the panel may show another chat.
  const threadId = typeof ctx.threadId === 'function' ? ctx.threadId() : undefined;
  const reqs = !card.source && typeof ctx.requirementsFor === 'function' ? (ctx.requirementsFor(block.id) || []) : [];
  const target = cardTarget(card) || 'project';
  const p = { target, workflowId: card.workflowId || 'wf_default' };
  // Only a set the card named; otherwise the install's default of the moment (New run keeps its last pick without one).
  if (namedOf(card).includes('guardrails') && card.guardrailsId) p.guardrailsId = card.guardrailsId;
  else {
    const d = typeof ctx.runDefaults === 'function' ? await ctx.runDefaults(targetQuery(card)) : null;
    if (d && d.guardrails) p.guardrailsId = d.guardrails;
  }
  p.prompt = String(card.brief || '');
  p.title = card.title || '';
  if (target !== 'none') p.featureBranch = card.featureBranch || '';
  p.memoryScope = card.memoryScope || null;
  p.engine = card.engine || null;
  p.execEnv = card.execEnv || null;
  if (card.sameAsSource === true) p.sameAsSource = true;
  if (Array.isArray(card.tags) && card.tags.length) p.tags = card.tags.slice();
  if (target === 'workspace') {
    p.workspaceId = card.workspaceId;
    p.sourceBranch = card.sourceBranch || sourceBranch || '';
    if (isObject(card.sourceBranchByKey)) p.sourceBranchByKey = { ...card.sourceBranchByKey };
  } else if (target === 'project') {
    p.sourceBranch = sourceBranch || card.sourceBranch || '';
    p.projectDir = card.projectDir;
  }
  const files = Array.isArray(card.attachments) ? card.attachments.filter((a) => a && a.id) : [];
  if (files.length && typeof ctx.cardExtras === 'function') {
    const ex = await ctx.cardExtras(files, threadId);
    if (ex && ex.error) throw new Error(ex.error);
    if (ex && Array.isArray(ex.extras) && ex.extras.length) p.extras = ex.extras;
  }
  // What Start would send for the models and the PR choice (runBodyFromCard), so New run gets the same.
  const sent = runBodyFromCard(card, { threadId, cardId: block.id }) || {};
  if (isObject(card.preset) && card.preset.id) {
    p.presetId = card.preset.id;   // the preset lane wins over a hold
    // The card's own picks, as its Start sends them: New run puts them back over what the preset fills (M10, C14).
    const over = {};
    for (const k of ['workflowId', 'guardrailsId', 'engine', 'execEnv', 'tags', 'sourceBranch', 'sourceBranchByKey', 'featureBranch', 'sameAsSource']) {
      if (sent[k] !== undefined) over[k] = Array.isArray(sent[k]) ? sent[k].slice() : isObject(sent[k]) ? { ...sent[k] } : sent[k];
    }
    if (target === 'project' && sourceBranch) over.sourceBranch = sourceBranch;
    p.overPreset = over;
  }
  else if (sent.overlay && isObject(sent.overlay.nodes)) {
    p.rerun = { runId: null, label: null, setup: { workflowId: p.workflowId, overlay: { nodes: sent.overlay.nodes } },
      broken: [], missing: [], extrasLost: false, restored: [], lost: [] };
  }
  if (isObject(sent.pr)) p.pr = { ...sent.pr };
  const schedule = scheduleFieldsOf(card.schedule);
  if (schedule) p.schedule = schedule;
  if (reqs.length) p.requirements = reqs.map((r) => ({ ...r }));
  // A plan card: the plan as New run's Plan source, its brief as the pane's Request (`prompt` above).
  const plan = isObject(card.plan) ? card.plan : null;
  if (plan) {
    p.plan = planInputOfCard(plan);
    p.planShow = { name: String(plan.name || ''), ...(plan.from === 'run' && plan.runTitle ? { runTitle: plan.runTitle } : {}) };
  }
  if (typeof threadId === 'string' && threadId && block && block.id) p.askLink = { threadId, cardId: block.id };
  return p;
}

/**
 * A press's hold, kept by the host (the panel) per card id, never by the card element (review cycle 1, issue 6). A chat
 * switch disposes the card and builds it again while a Start or Decline POST is out: the new card paints busy from the
 * hold, refuses presses, and takes the press's late outcome (`owner`). A refused press releases its hold at once; an
 * accepted one (`done`) keeps it until the server's copy of the block lands (`serverCopy` marks it, any later frame or
 * resync; the host's paint then calls `settleEnding`, and the card shown takes `ended`: a copy that is still proposed,
 * a ticket handed back, makes it live again) or the card draws its one line. A card's dispose never releases it.
 */
export function createCardHolds() {
  const holds = new Map();
  const parked = new Map();
  return {
    get: (id) => holds.get(id) || null,
    take(id, which) { const h = { id, which, done: false, owner: null }; holds.set(id, h); parked.delete(id); return h; },
    release(h) { if (h && holds.get(h.id) === h) holds.delete(h.id); },
    /** The card drew its line: its hold ends, and a refusal parked for it is old news (never shown after an Undo). */
    releaseId(id) { holds.delete(id); parked.delete(id); },
    /** A late outcome no live card took: the next card built for the id shows it. */
    park(id, r) { parked.set(id, r); },
    takeParked(id) { const r = parked.get(id); parked.delete(id); return r; },
    /** A server copy of the blocks `seen` answers true for landed: an accepted hold among them ends at the next paint. */
    serverCopy(seen) { for (const h of holds.values()) if (h.done && !h.ending && seen(h.id)) h.ending = true; },
    /** After the host painted the copies: the marked holds end, and the card shown for each hears it. */
    settleEnding() {
      for (const h of [...holds.values()]) {
        if (!h.ending) continue;
        holds.delete(h.id);
        if (typeof h.ended === 'function') h.ended();
      }
    },
  };
}

/** C9: the card for a stored proposal block → { el, handle, dispose }. */
export function buildRunProposalCard(block, ctx, controls = registeredControls) {
  const { doc } = ctx;
  const card = (block && block.card) || {};
  const target = cardTarget(card);
  const scheduled = isScheduled(card);
  const holds = ctx.cardHolds || createCardHolds();
  // A branch picked on the card is the host's, per card id (as the holds are): a card built again shows it.
  const picks = ctx.cardPicks instanceof Map ? ctx.cardPicks : new Map();
  const st = {
    dead: false, starting: false, declining: false, opening: false,
    refusal: '', forced: null, pick: picks.get(block.id) || null,
    gate: undefined, defaults: undefined, options: null, tags: null, folder: false,
    current: '',
  };
  const make = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const button = (cls, text) => { const b = make('button', cls, text); b.type = 'button'; return b; };

  let cur = block;   // the block as the server has it now (blockChanged)
  const root = make('article', 'rpc-card');
  root.dataset.state = String(block.state || 'proposed');
  root.dataset.cardId = block.id;
  root.setAttribute('aria-label', `Run proposal: ${card.title || ''}`);
  const full = make('div', 'rpc-full');
  root.appendChild(full);

  // Line 1: the title.
  const title = make('p', 'rpc-title', card.title || '');
  title.title = card.title || '';
  full.appendChild(title);

  // Line 2: the brief with More, a tracker task's chip and title, or the plan the run builds (C12) in the brief's place.
  let brief = null;
  let more = null;
  const plan = isObject(card.plan) ? card.plan : null;
  if (card.source && card.source.type === 'plugin') {
    const line = make('p', 'rpc-issue');
    const id = String(card.source.taskId || '');
    const chip = make('span', 'badge grey rpc-chip');
    chip.append(icon(doc, 'issue', 12), /^\d+$/.test(id) ? `#${id}` : id);
    line.appendChild(chip);
    const name = card.source.title || card.title || '';
    const url = String(card.source.url || '');
    if (/^https?:\/\//i.test(url)) {
      const a = make('a', 'rpc-issue-title', name);
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      line.appendChild(a);
    } else line.appendChild(make('span', 'rpc-issue-title', name));
    full.appendChild(line);
  } else if (plan) {
    full.appendChild(planLine());
  } else if (card.brief) {
    const wrap = make('div', 'rpc-brief-wrap');
    brief = make('p', 'rpc-brief', String(card.brief));
    brief.id = `${block.id}-brief`;
    wrap.appendChild(brief);
    if (String(card.brief).length > BRIEF_MORE_CHARS || /\n/.test(card.brief)) wrap.appendChild(makeMore(brief));
    full.appendChild(wrap);
  }
  /** More for `target`; `onToggle(open)` swaps what it shows (a text plan's first sentence and its whole text). */
  function makeMore(target, onToggle = null) {
    more = button('link-btn rpc-more', 'More');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', target.id);
    more.addEventListener('click', () => {
      if (st.starting) return;
      const open = !root.hasAttribute('data-expanded');
      root.toggleAttribute('data-expanded', open);
      more.textContent = open ? 'Less' : 'More';
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (onToggle) onToggle(open);
    });
    return more;
  }
  /** C12's three forms: a run's file (pressable: it opens that run's file), a file in the checkout, or pasted text. */
  function planLine() {
    const name = String(plan.name || '');
    const fileIcon = () => icon(doc, 'file', 12);
    if (plan.from === 'text') {
      const wrap = make('div', 'rpc-brief-wrap rpc-plan');
      const chip = make('span', 'badge grey rpc-chip');
      chip.append(fileIcon(), 'Plan');
      const first = String(plan.first || '');
      const whole = String(plan.text || '');
      const text = make('p', 'rpc-brief rpc-plan-text', first);
      text.id = `${block.id}-plan`;
      wrap.append(chip, text);
      if (whole.trim() && whole.trim() !== first.trim()) {
        wrap.appendChild(makeMore(text, (open) => { text.textContent = open ? whole : first; }));
      }
      return wrap;
    }
    const line = make('p', 'rpc-plan');
    const run = plan.from === 'run' && typeof plan.run === 'string' && plan.run ? plan.run : '';
    if (run) {
      // A pressable chip is a link, never a button.badge (an 18px chip is not a control).
      const open = button('link-btn rpc-plan-open');
      open.append(fileIcon(), name);
      open.addEventListener('click', () => call(ctx.openArtifact, { pipelineId: run }, { relPath: String(plan.path || ''), kind: 'plan' }));
      line.appendChild(open);
    } else {
      const chip = make('span', 'badge grey rpc-chip');
      chip.append(fileIcon(), name);
      line.appendChild(chip);
    }
    const from = run ? `from ${plan.runTitle || `run ${run}`}` : 'in the checkout';
    line.appendChild(make('span', 'rpc-plan-from', from));
    return line;
  }

  // Line 3: the target, a separator, the step dots and the workflow's name.
  const meta = make('p', 'rpc-meta');
  const tgt = make('span', 'rpc-target');
  if (target === 'workspace') {
    const members = Array.isArray(card.members) ? card.members : [];
    tgt.append(icon(doc, 'workspace', 14), `${card.workspaceName || ''} · ${members.length} ${members.length === 1 ? 'repo' : 'repos'}`);
    tgt.title = members.map((m) => m && m.name).filter(Boolean).join(', ');
  } else tgt.textContent = target === 'none' ? NO_PROJECT_NAME : (card.projectName || '');
  const sep = make('span', 'rpc-sep', '·');
  sep.setAttribute('aria-hidden', 'true');
  const wf = make('span', 'rpc-wf');
  const steps = make('span', 'rpc-steps');
  steps.setAttribute('aria-hidden', 'true');
  wf.append(steps, card.workflowName || card.workflowId || '');
  meta.append(tgt, sep, wf);
  full.appendChild(meta);
  paintSteps();

  // Line 4: the branches (C9b), two rows, and the extra line (C9c); both left out when empty.
  const branchBlock = createBranchBlock({ doc, ctx, projectDir: card.projectDir, isIdle: () => !st.dead && !st.starting, onPick: setPick });
  const branch = branchBlock.el;
  const extra = make('p', 'rpc-extra');
  const actions = make('div', 'rpc-actions');
  full.appendChild(actions);

  // The actions row: Advanced, the chips, then Decline and the primary at the end.
  let adv = null;
  if (!card.source) {   // a tracker task picks its own task on New run; a plan card hands its plan over (05-6)
    adv = button('btn btn-sm btn-quiet rpc-adv');
    adv.append(icon(doc, 'sliders', 14), 'Advanced');
    adv.addEventListener('click', pressAdvanced);
    actions.appendChild(adv);
  }
  const chips = make('span', 'rpc-chips');
  chips.setAttribute('role', 'list');
  chips.setAttribute('aria-label', 'Changed from the defaults');
  const answer = make('span', 'rpc-answer');
  const decline = button('btn btn-sm btn-quiet rpc-decline', 'Decline');
  decline.addEventListener('click', pressDecline);
  const start = button('btn btn-sm btn-primary rpc-start');
  const startLabel = make('span', 'rpc-start-label');
  const progress = make('span', 'rpc-progress');
  progress.setAttribute('aria-hidden', 'true');
  start.append(startLabel, progress);
  start.addEventListener('click', pressStart);
  answer.append(decline, start);
  actions.appendChild(answer);
  const idleLabel = scheduled ? `Schedule · ${scheduleShortText(card.schedule, (card.schedule.rule && card.schedule.rule.tz) || browserZone())}` : 'Start';

  // ---- what the card reads (C11): the defaults of the moment, the lists, the tag rules ----
  const need = (fn, ...a) => (typeof ctx[fn] === 'function' ? Promise.resolve().then(() => ctx[fn](...a)).catch(() => null) : Promise.resolve(null));
  need('runDefaults', targetQuery(card)).then((d) => {
    if (st.dead) return;
    st.defaults = d || null;
    const g = d && d.chatSourceBranch;
    st.gate = g && Array.isArray(g.needs) ? g : null;
    if (branchShown() && !card.sourceBranch && target === 'project' && !needsPick() && !fixedSource()) loadCurrent();
    if (needsPick() && !st.pick) pickSole();
    paint();
  });
  need('cardOptions').then((o) => {
    if (st.dead) return;
    st.options = o || null;
    const row = o && Array.isArray(o.projects) && target === 'project' ? o.projects.find((p) => p && p.path === card.projectDir) : null;
    st.folder = Boolean(row && projectKind(row) === 'folder');
    paintSteps();
    paint();
  });
  if (target === 'project' || target === 'workspace') {
    need('tagRules', targetQuery(card)).then((t) => { if (st.dead) return; st.tags = t || null; paint(); });
  }

  function templateOf() {
    const list = st.options && Array.isArray(st.options.workflows) ? st.options.workflows : [];
    return list.find((w) => w && w.id === card.workflowId) || null;
  }
  function paintSteps() {
    const names = workflowStepNames(templateOf()).slice(0, MAX_STEP_DOTS);
    const n = Math.max(1, names.length);
    steps.replaceChildren(...Array.from({ length: n }, () => make('i', 'rpc-dot')));
    steps.title = names.length ? names.join(', ') : (card.workflowName || '');
  }

  // ---- the branch line ----
  function branchShown() {
    if (target === 'project') return Boolean(card.projectDir) && gitOn(doc) && !st.folder;
    return target === 'workspace' && gitOn(doc);
  }
  /** "Chat runs: source branch" reaches this card: it names no branch and does not start on the run before it. */
  function gateApplies() { return branchShown() && !card.sourceBranch && !chainsOnPrevious(card); }
  function gateLoading() { return gateApplies() && st.gate === undefined && !st.forced; }
  /** #1820: a failed defaults read (null) asks for nothing; the server checks the branch again at Start. */
  function needsPick() {
    if (target !== 'project' || !gateApplies()) return false;
    if (st.forced) return true;
    return Boolean(st.gate) && st.gate.needs.length > 0;
  }
  /** #1820 "Fixed branch": the project's Fixed branch starts this card (the server fills it in at Start). */
  function fixedSource() { return target === 'project' && gateApplies() && Boolean(st.gate) && st.gate.mode === 'fixed'; }
  function memberNeeds() {
    if (target !== 'workspace' || !gateApplies()) return [];
    const members = Array.isArray(card.members) ? card.members : [];
    const nameOf = (key) => (members.find((m) => m && m.projectKey === key) || {}).name || key;
    let needs;
    if (st.forced) needs = st.forced.map((k) => (typeof k === 'string' ? { key: k, name: nameOf(k) } : k));
    else if (!st.gate) return [];   // loading, or a failed read (#1820: the server checks again at Start)
    else needs = st.gate.needs;
    const byKey = isObject(card.sourceBranchByKey) ? card.sourceBranchByKey : {};
    return needs.filter((n) => n && !(n.key && byKey[n.key])).map((n) => n.name || n.key);
  }
  function loadCurrent() {
    branchBlock.branches().then((b) => {
      if (st.dead || !b) return;
      if (b.current && b.current !== 'HEAD') { st.current = b.current; paint(); }
    });
  }
  /** #1854: the gate needs a branch and the project has one branch: that one is picked, so Start never waits for a
   *  choice of one. Only at the gate's read: a pick the server refused, or one an answer took back, is not made again. */
  function pickSole() {
    branchBlock.branches().then((b) => {
      if (st.dead || st.pick || !b || !needsPick()) return;
      const name = soleBranchPick({ need: true, branches: b.branches, want: '' });
      if (name) setPick({ from: 'local', name });
    });
  }
  /** The source is one branch of one project, so the person can change it here (a workspace's are in Advanced; a run
   *  on the branch of the run before it has none to pick). */
  function changeable() { return target === 'project' && branchShown() && !chainsOnPrevious(card); }
  /** The branch the card starts from when the person picks nothing, or '' while only the server knows it. */
  function ownSource() { return card.sourceBranch || (fixedSource() ? String(st.gate.branch || '') : st.current) || ''; }
  /** A branch picked in the picker; null takes the pick back. Kept by the host, so a card built again has it. */
  function setPick(pick) {
    st.pick = pick || null;
    if (st.pick) { picks.set(block.id, st.pick); st.forced = null; } else picks.delete(block.id);
    paint();
  }
  /** Where the run's work goes, as the second row reads it: `{ node, text }`, or null when the run makes no branch. */
  function destOf() {
    const words = (text) => ({ node: make('span', 'rpc-branch-same', text), text });
    if (card.sameAsSource === true) return words('the same branch');
    const feature = String(card.featureBranch || '');
    if (feature) {
      const [head, tail] = splitBranchTail(feature);
      const to = make('span', 'rpc-branch-to');
      to.append(make('span', 'rpc-branch-head', head), make('span', 'rpc-branch-tail', tail));
      return { node: to, text: feature };
    }
    if (card.memoryScope) return null;   // a memory run writes notes, never a branch
    return words(target === 'workspace' ? 'a new branch in each repo' : 'a new branch');
  }
  function paintBranch() {
    if (!branchShown()) { branchBlock.close(); branch.remove(); return; }
    const canPick = changeable();
    const picked = canPick ? st.pick : null;
    const needed = canPick && !picked && needsPick();
    let source;
    if (picked) source = pickText(picked);
    else if (card.sourceBranch) source = card.sourceBranch;
    else if (target === 'workspace') source = 'current branches';
    else if (needed) source = 'Pick a branch';
    else if (fixedSource()) source = fixedBranchLabel(st.gate.branch);
    else source = st.current || 'current branch';
    const dest = destOf();
    let tip = card.sameAsSource === true ? `Commits onto ${source}` : dest ? `${source} → ${dest.text}` : source;
    if (target === 'workspace' && isObject(card.sourceBranchByKey)) {
      const members = Array.isArray(card.members) ? card.members : [];
      for (const [key, br] of Object.entries(card.sourceBranchByKey)) {
        const name = (members.find((m) => m && m.projectKey === key) || {}).name || key;
        tip += ` · ${name}: ${br}`;
      }
    }
    // What the proposal read about its own branch (remote only, behind) says nothing about a picked one.
    const note = !picked && card.sourceRef ? sourceRefNote(card.sourceRef) : '';
    if (note) tip += ` · ${note}`;
    const own = ownSource();
    const inUse = picked || (own ? { from: card.sourceBranch && card.sourceRef && card.sourceRef.remoteOnly ? 'remote' : 'local', name: own } : null);
    branchBlock.paint({ source, canPick, needed, dest: dest && dest.node, merges: card.sameAsSource === true, tip, inUse });
    if (branch.parentNode !== full) meta.after(branch);
  }

  // ---- the extra line (C9c), the first that applies ----
  function tagProblem() {
    const t = st.tags;
    if (!t || !t.enforce || !Array.isArray(t.dims)) return null;
    return tagsProblemText(t.dims, Array.isArray(card.tags) ? card.tags : []);
  }
  function needsRepo() {
    const tpl = templateOf();
    return target === 'none' && Boolean(tpl && tpl.needsRepo);
  }
  function blockers() {
    const out = [];
    if (needsPick() && !st.pick) out.push(SOURCE_BRANCH_TEXT.pick);
    const names = memberNeeds();
    if (names.length) out.push(`${SOURCE_BRANCH_TEXT.members(names)} Advanced has the branches.`);
    const tags = tagProblem();
    if (tags) out.push(`${tags}. Advanced has the tags.`);
    return out;
  }
  /** A line about the branch the card came with is no longer true once the person picked another: one that names it. */
  function replaced(text) {
    const pick = changeable() ? st.pick : null;
    const own = ownSource();
    return Boolean(pick) && pickText(pick) !== own && namesBranch(text, own);
  }
  function extraLine() {
    if (st.refusal) return { text: st.refusal, tone: 'warn', status: true };
    // Why Worca held the card (C4); a press of Start clears it, as it clears a refusal.
    const why = st.starting ? '' : heldWhy(cur);
    if (why && !replaced(why)) return { text: why, tone: 'warn' };
    const b = blockers();
    if (b.length) return { text: b[0], tone: 'warn' };
    if (card.warning) return { text: String(card.warning), tone: 'warn' };
    // The proposal's line about its own source branch: gone with that branch.
    if (card.sourceWarning && !(changeable() && st.pick)) return { text: upperFirst(String(card.sourceWarning)), tone: 'warn' };
    if (needsRepo()) return { text: NEEDS_REPO_NOTE, tone: 'warn' };
    if (card.note) return { text: String(card.note), tone: 'note' };
    return null;
  }
  function paintExtra() {
    const x = extraLine();
    if (!x) { extra.remove(); return; }
    extra.className = `rpc-extra ${x.tone === 'note' ? 'is-note' : 'is-warn'}`;
    if (x.status) extra.setAttribute('role', 'status'); else extra.removeAttribute('role');
    extra.replaceChildren(icon(doc, x.tone === 'note' ? 'info' : 'alert', 14), make('span', null, x.text));
    if (!extra.isConnected) actions.before(extra);
  }

  // ---- the chips (C8): worked out against the defaults of the moment ----
  function paintChips() {
    const d = st.defaults || {};
    const guards = st.options && Array.isArray(st.options.guardrails) ? st.options.guardrails : [];
    const tpl = templateOf();
    const labels = {
      engine: engineLabel,
      execEnv: execEnvLabel,
      guardrails: (id) => { const g = guards.find((x) => x && x.id === id); return (g && g.name) || id; },
      agent: (id) => {
        const node = tpl && Array.isArray(tpl.nodes) ? tpl.nodes.find((n) => n && n.id === id) : null;
        return (node && workflowStepNames({ nodes: [node], wires: [] })[0]) || id;
      },
    };
    const list = shownChips(proposalChips(card, d, labels));
    if (!list.length) { chips.remove(); return; }
    chips.replaceChildren(...list.map((c) => {
      const chip = make('span', 'badge grey rpc-chip');
      chip.setAttribute('role', 'listitem');
      if (c.title) chip.title = c.title;
      if (c.icon) chip.appendChild(icon(doc, c.icon, 12));
      chip.append(c.label);
      return chip;
    }));
    if (!chips.isConnected) answer.before(chips);
  }

  // ---- the primary ----
  function blocked() { return gateLoading() || blockers().length > 0; }
  function paintStart() {
    startLabel.textContent = st.starting ? (scheduled ? 'Scheduling…' : 'Starting…') : idleLabel;
    start.toggleAttribute('data-busy', st.starting);
    if (st.starting || blocked()) start.setAttribute('aria-disabled', 'true');
    else start.removeAttribute('aria-disabled');
  }

  function paint() {
    if (st.dead || lineKindOf(cur)) return;
    root.dataset.state = st.starting ? 'starting' : String(cur.state || 'proposed');
    paintBranch();
    paintExtra();
    paintChips();
    paintStart();
  }

  /** The press's outcome reaches the card shown now for this id (its `owner`); none shown: the next one built. */
  function settle(hold, r) {
    if (r && r.ok) { hold.done = true; return; }   // the flip frame turns the card into its line
    if (holds.get(block.id) !== hold) return;        // a newer press holds the card now
    holds.release(hold);
    if (!(typeof hold.owner === 'function' && hold.owner(hold.which, r))) holds.park(block.id, { which: hold.which, r });
  }
  /** An accepted press's hold ended on the server's copy: a card still proposed is live again. */
  function ended() {
    if (st.dead || lineKindOf(cur)) return;
    st.starting = false;
    st.declining = false;
    paint();
  }
  /** A refused press, on this card: false when the card is gone (the outcome waits for the next one). */
  function refused(which, r) {
    if (st.dead) return false;
    if (which === 'decline') {
      st.declining = false;
      const e = actionError('decline the proposal', r && r.cause);
      st.refusal = `${e.title}: ${e.detail}`;
    } else if (r && r.code === 'source-branch-required') {
      st.starting = false;
      st.pick = null;
      picks.delete(block.id);
      st.forced = Array.isArray(r.members) ? r.members : [];
    } else {
      st.starting = false;
      st.refusal = r && r.plain ? String(r.error) : failureText(scheduled ? 'schedule the run' : 'start the run', r);
    }
    paint();
    return true;
  }

  async function pressStart() {
    // A press while starting (or declining) returns before it touches the busy state.
    if (st.dead || st.starting || st.declining || st.opening) return;
    if (blocked()) return;
    const hold = holds.take(block.id, 'start');
    hold.owner = refused;
    hold.ended = ended;
    st.starting = true;
    st.refusal = '';
    paint();
    ctx.announce(scheduled ? 'Scheduling the run' : 'Starting the run');
    // Everything the panel answers from the open chat is read before the first await: the POST still goes after a chat
    // switch (the hold is the panel's), and by then the panel's thread and model are the other chat's (review cycle 2).
    const threadId = ctx.threadId();
    const body = runBodyFromCard(card, { threadId, cardId: block.id });
    if (!body) { settle(hold, { ok: false, error: 'This proposal names no project folder.' }); return; }
    const reqs = !card.source && typeof ctx.requirementsFor === 'function' ? (ctx.requirementsFor(block.id) || []) : [];
    const files = Array.isArray(card.attachments) ? card.attachments.filter((a) => a && a.id) : [];
    if (files.length) {
      const ex = await ctx.cardExtras(files, threadId);
      if (!ex || ex.error) { settle(hold, { ok: false, plain: true, error: String((ex && ex.error) || 'could not read the attachments') }); return; }
      if (ex.extras.length) body.extras = ex.extras;
    }
    if (reqs.length) body.requirements = reqs;
    // The branch picked on the card wins over the one the card named (a run on the branch of the one before has none).
    if (st.pick && changeable() && !body.sourceFromPrevious) Object.assign(body, pickStart(st.pick));
    let r;
    try { r = await ctx.startRun(body); } catch (err) { r = { ok: false, error: 'network error', cause: err }; }
    settle(hold, r);
  }

  async function pressDecline() {
    if (st.dead || st.starting || st.declining || st.opening) return;
    const hold = holds.take(block.id, 'decline');
    hold.owner = refused;
    hold.ended = ended;
    st.declining = true;
    st.refusal = '';
    paint();
    let r;
    try { await ctx.postCard(block, { state: 'dismissed' }); r = { ok: true }; } catch (err) { r = { ok: false, cause: err }; }
    settle(hold, r);
    // C9g (05-3): the focus goes to the line's Undo, which the dismissed line takes when it paints (renderView): the
    // focus is still on Decline, or fell to <body> with the tail rebuild. A person who moved meanwhile keeps their place.
    if (r.ok && !st.dead) ctx.announce('Proposal declined');
  }

  async function pressAdvanced() {
    if (st.dead || st.starting || st.declining || st.opening) return;
    st.opening = true;
    try {
      const p = await prefillFromProposal(block, ctx, { sourceBranch: st.pick && changeable() ? st.pick.name : '' });
      if (p && !st.dead) ctx.openNewRun(p);
    } catch (err) {
      if (!st.dead) { st.refusal = String((err && err.message) || err); paint(); }
    } finally {
      st.opening = false;
    }
  }

  // ---- the one line after an answer (C10); a started line is the run's own row (C18, chat/run-line-row.mjs) ----
  const ln = { el: null, kind: null, starting: false, mark: null, word: null, title: null, act: null, row: null, error: '',
    undoing: false, undoAt: undefined, timer: null };
  const win = ctx.win || (typeof window !== 'undefined' ? window : null);

  function linkOf() { return typeof ctx.runLinkFor === 'function' ? ctx.runLinkFor({ cardId: cur.id }) : null; }
  function stopTimer() {
    if (ln.timer !== null && win) win.clearInterval(ln.timer);
    ln.timer = null;
  }
  /** The started row reads its run again every 30s while the run is not finished; the card, not the row, keeps time. */
  function syncTimer() {
    const r = ln.row;
    if (st.dead || !r) { stopTimer(); return; }
    if (r.finished()) stopTimer();
    else if (ln.timer === null && win) ln.timer = win.setInterval(tick, RUN_REREAD_MS);
  }
  function stopFollow() {
    if (ln.row) ln.row.destroy();
    ln.row = null;
    stopTimer();
  }
  /** Every 30s while the run is not finished; a hidden page (app.js hides a view with the .hidden class) skips. */
  function tick() {
    if (st.dead || lineKindOf(cur) !== 'started' || !ln.row) { stopTimer(); return; }
    if (root.closest('.hidden, [hidden]')) return;
    ln.row.update({ link: linkOf(), reread: true });
  }
  function titleText() { return (cur.card && cur.card.title) || card.title || ''; }
  /** The run the started line is: the block's live run; the pipeline id comes with the chat's run link. */
  function rowIdent() {
    const none = cardTarget(card) === 'none';
    return { runId: cur.runId || null, pipelineId: null, projectKey: none ? NO_PROJECT_KEY : (card.projectKey || null),
      workspaceId: card.workspaceId || null };
  }
  function whenText() {
    const sch = (cur.card && cur.card.schedule) || card.schedule || null;
    const tz = scheduleZone(sch);
    if (cur.scheduleId || (sch && sch.kind === 'repeat')) {
      const own = sch && sch.kind === 'repeat' ? scheduleShortText(sch, tz) : '';
      return cur.sentence && (!own || cur.sentence !== sch.sentence) ? String(cur.sentence) : own;
    }
    if (cur.after || (sch && sch.kind === 'after')) return scheduleShortText(cur.after ? { kind: 'after', after: cur.after } : sch, tz);
    const ms = Date.parse(cur.scheduledFor || (sch && sch.runAt) || '');
    return Number.isFinite(ms) ? formatInstant(ms, tz) : '';
  }
  function buildLine(kind) {
    const old = ln.el;
    if (ln.row) stopFollow();
    ln.kind = kind;
    ln.starting = startingNow(cur);
    ln.error = '';
    ln.mark = null;
    ln.word = null;
    ln.title = null;
    ln.act = null;
    if (kind === 'started' && !ln.starting) {
      ln.row = createRunLineRow({ doc, win, ctx, controls, ident: rowIdent(), link: linkOf(), title: titleText(), onPaint: () => syncTimer() });
      ln.el = ln.row.el;
      ln.act = ln.el.querySelector('.rpc-line-act');
    } else {
      ln.el = make('p', 'rpc-line');
      ln.el.dataset.line = kind;
      if (kind === 'scheduled') ln.mark = icon(doc, 'schedule', 14);
      // Worca is starting it (C4): the starting dot and word, no View run until there is a run to view.
      if (ln.starting) { ln.mark = startingMark(doc); ln.el.dataset.state = 'starting'; }
      ln.word = make('span', 'rpc-line-word');
      ln.title = make('span', 'rpc-line-title');
      ln.act = LINE_ACT[kind] && !ln.starting ? button('link-btn rpc-line-act', LINE_ACT[kind]) : null;
      if (ln.act) ln.act.addEventListener('click', pressLine);
      ln.el.replaceChildren(...[ln.mark, ln.word, ln.title, ln.act].filter(Boolean));
    }
    if (old && old.parentNode === root) old.replaceWith(ln.el);
    else root.appendChild(ln.el);
  }
  function paintLine() {
    const kind = lineKindOf(cur);
    if (!kind || st.dead) return;
    if (ln.kind !== kind || ln.starting !== startingNow(cur)) buildLine(kind);
    if (ln.row) {
      ln.row.update({ link: linkOf(), block: cur, title: titleText() });
      return;
    }
    const word = ln.starting ? 'Starting' : kind === 'scheduled' ? `Scheduled · ${whenText()}` : LINE_WORD[kind];
    ln.el.dataset.text = word;
    if (ln.word.textContent !== word) ln.word.textContent = word;
    const name = titleText();
    if (ln.title.textContent !== name) ln.title.textContent = name;
    const tip = ln.error || (kind === 'failed' ? String(cur.error || '') : '');
    if (tip) ln.el.title = tip; else ln.el.removeAttribute('title');
  }
  async function pressLine() {
    const kind = ln.kind;
    if (st.dead || !kind) return;
    if (kind === 'superseded') {
      if (cur.supersededBy) call(ctx.revealCard, cur.supersededBy);
    } else if (kind === 'scheduled') {
      call(ctx.openSchedules, { scheduleId: cur.scheduleId || null, ticketId: cur.scheduleId ? null : (cur.runId || null) });
    } else if (kind === 'dismissed') {
      if (ln.undoing) return;
      ln.undoing = true;
      ln.undoAt = doc.activeElement;   // the focus at the press: Start takes it only while it is still there
      try {
        await ctx.postCard(cur, { state: 'proposed' });
      } catch (err) {
        ln.undoing = false;
        ln.undoAt = undefined;
        if (st.dead) return;
        let text;
        if (err && err.status) text = String(err.message || '');
        else { const e = actionError('undo the decline', err); text = `${e.title}: ${e.detail}`; }
        ctx.announce(text);
        if (lineKindOf(cur) === 'dismissed') { ln.error = text; paintLine(); }
        return;
      }
      ln.undoing = false;
    }
  }
  function call(fn, ...args) { return typeof fn === 'function' ? fn(...args) : undefined; }
  // Whether the focus is in this card. A repaint of the transcript can take the card out of the page before its new
  // state lands (the focus then falls to <body> with no relatedTarget); a Tab or a click to another control ends it.
  let focusWithin = false;
  root.addEventListener('focusin', () => { focusWithin = true; });
  root.addEventListener('focusout', (e) => { if (e.relatedTarget && !root.contains(e.relatedTarget)) focusWithin = false; });
  /** Focus a control of this card once the card is in the page, unless the focus went elsewhere meanwhile. */
  function focusOwn(target) {
    const go = () => {
      if (st.dead || !target.isConnected) return;
      const a = doc.activeElement;
      if (a && a !== doc.body && !root.contains(a)) return;
      target.focus();
    };
    if (root.isConnected) go(); else queueMicrotask(go);
  }
  /** Draw the state the block is in: the four lines while proposed, else the one line; the element stays. */
  function renderView() {
    const kind = lineKindOf(cur);
    const a = doc.activeElement;
    const hadFocus = Boolean(a && a !== doc.body && root.contains(a)) || (focusWithin && (!a || a === doc.body));
    const before = ln.kind;
    if (kind !== 'started') stopFollow();
    if (!kind) {
      if (ln.el) { ln.el.remove(); ln.el = null; ln.kind = null; }
      full.hidden = false;
      root.dataset.state = st.starting ? 'starting' : String(cur.state || 'proposed');
      paint();
      const at = ln.undoAt;
      ln.undoAt = undefined;
      const now = doc.activeElement;
      if (before && (hadFocus || (at !== undefined && (!now || now === doc.body || now === at || !now.isConnected)))) focusOwn(start);
      return;
    }
    st.starting = false;
    st.declining = false;   // the answer came: an Undo back to proposed must find the card live
    st.refusal = '';        // an old refusal never waits behind a line for the next proposed paint
    st.pick = null;         // an answered card keeps no pick: an Undo shows the proposal as it came
    picks.delete(block.id);
    holds.releaseId(block.id);
    branchBlock.close();
    full.hidden = true;
    root.removeAttribute('data-expanded');
    root.dataset.state = startingNow(cur) ? 'starting' : String(cur.state);
    paintLine();
    if (hadFocus && before !== kind) {
      if (!ln.act) root.tabIndex = -1;
      focusOwn(ln.act || root);
    }
  }

  // A press of this card still out (the card was rebuilt mid-start): paint busy, and take its outcome.
  const held = lineKindOf(cur) ? null : holds.get(block.id);
  if (held) {
    if (held.which === 'start') st.starting = true; else st.declining = true;
    held.owner = refused;
    held.ended = ended;
  }
  const late = lineKindOf(cur) ? null : holds.takeParked(block.id);
  if (late) refused(late.which, late.r);
  if (lineKindOf(cur)) renderView();
  else paint();

  const handle = {
    /** The registered-card cache hands every change of the block here (C10 "In place", Δ2): a new state or a moved
     *  schedule repaints this element, so it and the focus stay. */
    statesInPlace: true,
    blockChanged(next) {
      if (st.dead || !next) return;
      cur = next;
      renderView();
    },
    /** The panel's one-second run tick: the started line's time and its link (a first `state` names the pipeline). */
    tick() { if (!st.dead && ln.row) ln.row.update({ link: linkOf() }); },
    /** The chat's run links moved; `reread` (a thread load, a reconnect) reads the run again unless the tab has it live. */
    linkChanged(reread = false) { if (!st.dead && ln.row) ln.row.update({ link: linkOf(), reread: !!reread }); },
    /** A width change: More shows only when the clamped brief overflows (a layout is there to ask). */
    relayout() {
      if (!brief || root.hasAttribute('data-expanded') || !brief.clientHeight) return;
      const over = brief.scrollHeight > brief.clientHeight + 1;
      if (over && !more) brief.parentNode.appendChild(makeMore(brief));
      else if (!over && more) { more.remove(); more = null; }
    },
  };
  return {
    el: root,
    handle,
    dispose() {
      st.dead = true;
      stopFollow();
      branchBlock.close();
    },
  };
}

// ---- several runs in a row (plan 05 C15, 05-5; README S19) ----

/** A `run-sequence` card's line dot (C15): the run state whose look a sequence state takes. */
const SEQ_DOT = Object.freeze({ working: 'working', 'needs-you': 'working', waiting: 'working', stopped: 'stopped', canceled: 'stopped', done: 'ready' });
/** A sequence in one of these is never read again. */
const SEQ_FINAL = new Set(['done', 'canceled']);
const SEQ_LINE_ACT = Object.freeze({ started: 'View runs', dismissed: 'Undo', superseded: 'See newer' });
const SEQ_CHIP_KEYS = new Set(['engine', 'execEnv', 'guardrails', 'models', 'tags']);
const joinAnd = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
/** Which one line a sequence card shows, or null while it is proposed. One Worca is starting (C4) shows the started
 *  line, with the word Starting. */
function sequenceLineKind(block) {
  const state = block && block.state;
  if (startingNow(block)) return 'started';
  return state === 'started' || state === 'failed' || state === 'dismissed' || state === 'superseded' ? state : null;
}
/** A sequence card's title: its own, else (plans first, C16) its planning run's. */
function titleOf(card) {
  const c = isObject(card) ? card : {};
  if (c.title) return String(c.title);
  const first = isObject(c.plansFirst) && Array.isArray(c.members) ? c.members.find(isObject) : null;
  return first ? String(first.title || '') : '';
}
/** A member row's third column: `builds on <k>` / `builds on <k> and <m>` and `1 file` / `<n> files`, joined ` · `. */
function memberFacts(m) {
  const out = [];
  const deps = Array.isArray(m.dependsOn) ? m.dependsOn.filter((d) => Number.isInteger(d)) : [];
  if (deps.length) out.push(`builds on ${joinAnd(deps.map(String))}`);
  const files = m.plan && Array.isArray(m.plan.files) ? m.plan.files.length : 0;
  if (files) out.push(files === 1 ? '1 file' : `${files} files`);
  return out.join(' · ');
}

/**
 * C15: the card for several runs in a row → { el, handle, dispose }. The four lines (the title; the plans, with More
 * opening the members; the project, the count and the workflow; the source and the branches), the chips, Decline and
 * `Start <n> runs` to plan 04's door (`ctx.startSequence`); no Advanced (D13). After an answer the one line: the
 * sequence's word (`stateMark`), the title and View runs, read with `ctx.readSequence`; Declined with Undo, Superseded.
 * A plans-first card (chat flow C16: `plansFirst`, its one member the planning run, its top-level workflow the build
 * workflow's) never counts its members: the title, the planning run's brief with More, `{project} · plans first, then
 * {build workflow}`, a branch per plan, and Start.
 */
export function buildRunSequenceCard(block, ctx, controls = registeredControls) {
  const { doc } = ctx;
  const card = (block && block.card) || {};
  const members = Array.isArray(card.members) ? card.members.filter(isObject) : [];
  const n = members.length;
  // Plans first (C16): the one member is the planning run; how many runs follow is known only once it planned.
  const plansFirst = isObject(card.plansFirst);
  const holds = ctx.cardHolds || createCardHolds();
  // A branch picked on the card is the host's, per card id (as the holds are): a card built again shows it.
  const picks = ctx.cardPicks instanceof Map ? ctx.cardPicks : new Map();
  const st = { dead: false, starting: false, declining: false, refusal: '', forced: false, pick: picks.get(block.id) || null,
    gate: undefined, defaults: undefined, current: '' };
  const make = (tag, cls, text) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const button = (cls, text) => { const b = make('button', cls, text); b.type = 'button'; return b; };
  const need = (fn, ...a) => (typeof ctx[fn] === 'function' ? Promise.resolve().then(() => ctx[fn](...a)).catch(() => null) : Promise.resolve(null));

  let cur = block;
  const root = make('article', 'rpc-card rpc-seq');
  root.dataset.state = String(block.state || 'proposed');
  root.dataset.cardId = block.id;
  root.setAttribute('aria-label', plansFirst ? `Proposal, plans first: ${titleOf(card)}` : `Proposal for ${n} runs: ${titleOf(card)}`);
  const full = make('div', 'rpc-full');
  root.appendChild(full);
  const title = make('p', 'rpc-title', titleOf(card));
  title.title = titleOf(card);
  full.appendChild(title);

  // Line 2: the plans in order, with More opening one row per member under it. Plans first: no plan is written yet,
  // so the planning run's brief, with More opening the whole of it (as a run card's brief).
  const wrap = make('div', 'rpc-brief-wrap');
  let list = null;
  let brief = null;
  let more = null;
  if (plansFirst) {
    const text = members.length ? String(members[0].brief || '') : '';
    brief = make('p', 'rpc-brief', text);
    brief.id = `${block.id}-brief`;
    wrap.appendChild(brief);
    if (text.length > BRIEF_MORE_CHARS || /\n/.test(text)) wrap.appendChild(makeMore());
    full.appendChild(wrap);
  } else {
    const titles = members.map((m) => String(m.title || ''));
    const plans = make('p', 'rpc-brief rpc-seq-plans', titles.length ? `${titles[0]}${titles.length > 1 ? `, then ${titles.slice(1).join(', ')}` : ''}.` : '');
    list = make('ol', 'rpc-members');
    list.id = `${block.id}-members`;
    list.hidden = true;
    members.forEach((m, i) => {
      const row = make('li', 'rpc-member');
      row.append(make('span', 'rpc-member-n', String(m.position || i + 1)), make('span', 'rpc-member-title', String(m.title || '')),
        make('span', 'rpc-member-facts', memberFacts(m)));
      list.appendChild(row);
    });
    wrap.append(plans, makeMore());
    full.append(wrap, list);
  }
  /** More: the members' rows, or (plans first) the whole brief; Less closes them. */
  function makeMore() {
    more = button('link-btn rpc-more', 'More');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', list ? list.id : brief.id);
    more.addEventListener('click', () => {
      if (st.starting) return;
      const open = !root.hasAttribute('data-expanded');
      if (list) list.hidden = !open;
      root.toggleAttribute('data-expanded', open);
      more.textContent = open ? 'Less' : 'More';
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    return more;
  }

  // Line 3: the project, the count (plans first: "plans first, then"), the step dots and the build workflow's name.
  const meta = make('p', 'rpc-meta');
  const sep = () => { const s = make('span', 'rpc-sep', '·'); s.setAttribute('aria-hidden', 'true'); return s; };
  const wf = make('span', 'rpc-wf');
  const steps = make('span', 'rpc-steps');
  steps.setAttribute('aria-hidden', 'true');
  const names = (Array.isArray(card.steps) ? card.steps.filter((s) => typeof s === 'string' && s) : []).slice(0, MAX_STEP_DOTS);
  steps.replaceChildren(...Array.from({ length: Math.max(1, names.length) }, () => make('i', 'rpc-dot')));
  steps.title = names.length ? names.join(', ') : (card.workflowName || '');
  wf.append(steps, card.workflowName || card.workflowId || '');
  if (plansFirst) meta.append(make('span', 'rpc-target', card.projectName || ''), sep(), make('span', 'rpc-seq-count', 'plans first, then'), wf);
  else meta.append(make('span', 'rpc-target', card.projectName || ''), sep(), make('span', 'rpc-seq-count', `${n} runs`), sep(), wf);
  full.appendChild(meta);

  // Line 4 (C9b), two rows: the source, then one branch per run, each on the one before; the extra line (C9c).
  const branchBlock = createBranchBlock({ doc, ctx, projectDir: card.projectDir, isIdle: () => !st.dead && !st.starting, onPick: setPick });
  const branch = branchBlock.el;
  const extra = make('p', 'rpc-extra');
  const actions = make('div', 'rpc-actions');
  full.appendChild(actions);
  const chips = make('span', 'rpc-chips');
  chips.setAttribute('role', 'list');
  chips.setAttribute('aria-label', 'Changed from the defaults');
  const answer = make('span', 'rpc-answer');
  const decline = button('btn btn-sm btn-quiet rpc-decline', 'Decline');
  decline.addEventListener('click', pressDecline);
  const start = button('btn btn-sm btn-primary rpc-start');
  const startLabel = make('span', 'rpc-start-label');
  const progress = make('span', 'rpc-progress');
  progress.setAttribute('aria-hidden', 'true');
  start.append(startLabel, progress);
  start.addEventListener('click', pressStart);
  answer.append(decline, start);
  actions.appendChild(answer);

  const target = card.projectDir ? { projectDir: card.projectDir } : {};
  need('runDefaults', target).then((d) => {
    if (st.dead) return;
    st.defaults = d || null;
    const g = d && d.chatSourceBranch;
    st.gate = g && Array.isArray(g.needs) ? g : null;
    if (gateApplies() && !needsPick() && !fixedSource()) {
      branchBlock.branches().then((b) => {
        if (st.dead || !b || !b.current || b.current === 'HEAD') return;
        st.current = b.current;
        paint();
      });
    }
    if (needsPick() && !st.pick) {   // #1854: the project's one branch is picked, as on a run's card
      branchBlock.branches().then((b) => {
        if (st.dead || st.pick || !b || !needsPick()) return;
        const name = soleBranchPick({ need: true, branches: b.branches, want: '' });
        if (name) setPick({ from: 'local', name });
      });
    }
    paint();
  });

  function branchShown() { return Boolean(card.projectDir) && gitOn(doc); }
  /** "Chat runs: source branch" reaches the card when it names no branch (plan 04's door applies it at Start). */
  function gateApplies() { return branchShown() && !card.sourceBranch; }
  function gateLoading() { return gateApplies() && st.gate === undefined && !st.forced; }
  /** #1820: a failed defaults read (null) asks for nothing; the door checks the branch again at Start. */
  function needsPick() {
    if (!gateApplies()) return false;
    if (st.forced) return true;
    return Boolean(st.gate) && st.gate.needs.length > 0;
  }
  /** #1820 "Fixed branch": member 1 starts from the project's Fixed branch (the door fills it in at Start). */
  function fixedSource() { return gateApplies() && Boolean(st.gate) && st.gate.mode === 'fixed'; }
  /** The branch the card starts from when the person picks nothing, or '' while only the door knows it. */
  function ownSource() { return card.sourceBranch || (fixedSource() ? String(st.gate.branch || '') : st.current) || ''; }
  /** A branch picked in the picker; null takes the pick back. Kept by the host, so a card built again has it. */
  function setPick(pick) {
    st.pick = pick || null;
    if (st.pick) { picks.set(block.id, st.pick); st.forced = false; } else picks.delete(block.id);
    paint();
  }
  function paintBranch() {
    if (!branchShown()) { branchBlock.close(); branch.remove(); return; }
    const needed = !st.pick && needsPick();
    const source = st.pick ? pickText(st.pick)
      : card.sourceBranch || (needed ? 'Pick a branch' : fixedSource() ? fixedBranchLabel(st.gate.branch) : (st.current || 'current branch'));
    const runs = plansFirst ? 'a branch per plan, each on the one before' : `${n} branches, each on the one before`;
    const own = ownSource();
    branchBlock.paint({ source, canPick: true, needed, dest: make('span', 'rpc-seq-branches', runs), tip: `${source} → ${runs}`,
      inUse: st.pick || (own ? { from: 'local', name: own } : null) });
    if (branch.parentNode !== full) meta.after(branch);
  }
  /** A line about the branch the card came with is no longer true once the person picked another: one that names it. */
  function replaced(text) {
    const own = ownSource();
    return Boolean(st.pick) && pickText(st.pick) !== own && namesBranch(text, own);
  }
  function extraLine() {
    if (st.refusal) return { text: st.refusal, tone: 'warn', status: true };
    // Why Worca held the card (C4); a press of Start clears it, as it clears a refusal.
    const why = st.starting ? '' : heldWhy(cur);
    if (why && !replaced(why)) return { text: why, tone: 'warn' };
    if (needsPick() && !st.pick) return { text: SOURCE_BRANCH_TEXT.pick, tone: 'warn' };
    if (card.warning) return { text: String(card.warning), tone: 'warn' };
    if (card.note) return { text: String(card.note), tone: 'note' };
    return null;
  }
  function paintExtra() {
    const x = extraLine();
    if (!x) { extra.remove(); return; }
    extra.className = `rpc-extra ${x.tone === 'note' ? 'is-note' : 'is-warn'}`;
    if (x.status) extra.setAttribute('role', 'status'); else extra.removeAttribute('role');
    extra.replaceChildren(icon(doc, x.tone === 'note' ? 'info' : 'alert', 14), make('span', null, x.text));
    if (!extra.isConnected) actions.before(extra);
  }
  /** C15's chips: A PR per run, No PR while the default opens one, then C8's named settings. */
  function paintChips() {
    const d = st.defaults || {};
    const pr = isObject(card.pr) ? card.pr : {};
    const list = [];
    if (pr.mode === 'stacked') list.push({ key: 'stacked', icon: 'pull-request', label: 'A PR per run' });
    if (pr.open === 'none' && d.prOpen !== 'none') list.push({ key: 'pr', icon: 'pull-request', label: 'No PR' });
    list.push(...proposalChips(card, d, { engine: engineLabel, execEnv: execEnvLabel }).filter((c) => SEQ_CHIP_KEYS.has(c.key)));
    const shown = shownChips(list);
    if (!shown.length) { chips.remove(); return; }
    chips.replaceChildren(...shown.map((c) => {
      const chip = make('span', 'badge grey rpc-chip');
      chip.setAttribute('role', 'listitem');
      if (c.title) chip.title = c.title;
      if (c.icon) chip.appendChild(icon(doc, c.icon, 12));
      chip.append(c.label);
      return chip;
    }));
    if (!chips.isConnected) answer.before(chips);
  }
  function blocked() { return gateLoading() || (needsPick() && !st.pick); }
  function paintStart() {
    startLabel.textContent = st.starting ? 'Starting…' : plansFirst ? 'Start' : `Start ${n} runs`;
    start.toggleAttribute('data-busy', st.starting);
    if (st.starting || blocked()) start.setAttribute('aria-disabled', 'true');
    else start.removeAttribute('aria-disabled');
  }
  function paint() {
    if (st.dead || sequenceLineKind(cur)) return;
    root.dataset.state = st.starting ? 'starting' : String(cur.state || 'proposed');
    paintBranch();
    paintExtra();
    paintChips();
    paintStart();
  }

  // ---- the presses: the hold is the panel's (createCardHolds), as the run card's ----
  function settle(hold, r) {
    if (r && r.ok) { hold.done = true; return; }   // the flip frame turns the card into its line
    if (holds.get(block.id) !== hold) return;
    holds.release(hold);
    if (!(typeof hold.owner === 'function' && hold.owner(hold.which, r))) holds.park(block.id, { which: hold.which, r });
  }
  function ended() {
    if (st.dead || sequenceLineKind(cur)) return;
    st.starting = false;
    st.declining = false;
    paint();
  }
  function refused(which, r) {
    if (st.dead) return false;
    if (which === 'decline') {
      st.declining = false;
      const e = actionError('decline the proposal', r && r.cause);
      st.refusal = `${e.title}: ${e.detail}`;
    } else if (r && r.code === 'source-branch-required') {
      st.starting = false;
      st.pick = null;
      picks.delete(block.id);
      st.forced = true;
    } else {
      st.starting = false;
      st.refusal = failureText('start the runs', r);
    }
    paint();
    return true;
  }
  async function pressStart() {
    if (st.dead || st.starting || st.declining || blocked()) return;
    const hold = holds.take(block.id, 'start');
    hold.owner = refused;
    hold.ended = ended;
    st.starting = true;
    st.refusal = '';
    paint();
    ctx.announce(plansFirst ? 'Starting: plans first' : `Starting ${n} runs`);
    // The branch picked on the card wins over the one the card named; none picked: the door reads the card.
    const opts = st.pick ? pickStart(st.pick) : {};
    let r;
    try { r = await ctx.startSequence(block, opts); } catch (err) { r = { ok: false, error: 'network error', cause: err }; }
    settle(hold, r && typeof r === 'object' ? r : { ok: false, error: 'The start was not answered.' });
  }
  async function pressDecline() {
    if (st.dead || st.starting || st.declining) return;
    const hold = holds.take(block.id, 'decline');
    hold.owner = refused;
    hold.ended = ended;
    st.declining = true;
    st.refusal = '';
    paint();
    let r;
    try { await ctx.postCard(block, { state: 'dismissed' }); r = { ok: true }; } catch (err) { r = { ok: false, cause: err }; }
    settle(hold, r);
    if (r.ok && !st.dead) ctx.announce('Proposal declined');
  }

  // ---- the one line after an answer; a started line is the sequence's own row (C18, chat/run-line-row.mjs) ----
  const ln = { el: null, kind: null, starting: false, mark: null, word: null, title: null, act: null, row: null, error: '', undoing: false, timer: null };
  const win = ctx.win || (typeof window !== 'undefined' ? window : null);
  function stopTimer() {
    if (ln.timer !== null && win) win.clearInterval(ln.timer);
    ln.timer = null;
  }
  /** Once the first read answered: read again every 30s (RUN_REREAD_MS) until done or canceled. */
  function syncTimer() {
    const r = ln.row;
    if (st.dead || !r) { stopTimer(); return; }
    if (!r.answered()) return;
    if (r.finished()) stopTimer();
    else if (ln.timer === null && win) ln.timer = win.setInterval(tick, RUN_REREAD_MS);
  }
  function stopFollow() {
    if (ln.row) ln.row.destroy();
    ln.row = null;
    stopTimer();
  }
  function tick() {
    if (st.dead || sequenceLineKind(cur) !== 'started' || !ln.row) { stopTimer(); return; }
    if (root.closest('.hidden, [hidden]')) return;
    ln.row.update({ reread: true });
  }
  function titleText() { return (cur.card && titleOf(cur.card)) || titleOf(card); }
  function buildLine(kind) {
    const old = ln.el;
    if (ln.row) stopFollow();
    ln.kind = kind;
    ln.starting = startingNow(cur);
    ln.error = '';
    ln.mark = null;
    ln.word = null;
    ln.title = null;
    ln.act = null;
    if (kind === 'started' && cur.sequenceId) {
      ln.row = createRunLineRow({ doc, win, ctx, controls, ident: { sequenceId: cur.sequenceId }, title: titleText(), onPaint: () => syncTimer() });
      ln.el = ln.row.el;
      ln.act = ln.el.querySelector('.rpc-line-act');
    } else {
      ln.el = make('p', 'rpc-line');
      ln.el.dataset.line = kind;
      // A started line with no sequence yet says Starting (C4: Worca starting it, or the door answered before its
      // frame): the starting dot, no View runs until there are runs to view.
      if (kind === 'started') { ln.mark = startingMark(doc); ln.el.dataset.state = 'starting'; }
      ln.word = make('span', 'rpc-line-word');
      ln.title = make('span', 'rpc-line-title');
      if (SEQ_LINE_ACT[kind] && kind !== 'started') {
        ln.act = button('link-btn rpc-line-act', SEQ_LINE_ACT[kind]);
        ln.act.addEventListener('click', pressLine);
      }
      ln.el.replaceChildren(...[ln.mark, ln.word, ln.title, ln.act].filter(Boolean));
    }
    if (old && old.parentNode === root) old.replaceWith(ln.el);
    else root.appendChild(ln.el);
  }
  function paintLine() {
    const kind = sequenceLineKind(cur);
    if (!kind || st.dead) return;
    if (ln.kind !== kind || ln.starting !== startingNow(cur)) buildLine(kind);
    if (ln.row) {
      ln.row.update({ title: titleText() });
      return;
    }
    // A started card with no sequence id yet (the door answered before its frame) says Starting.
    const word = kind === 'started' ? 'Starting' : LINE_WORD[kind];
    ln.el.dataset.text = word;
    if (ln.word.textContent !== word) ln.word.textContent = word;
    const name = titleText();
    if (ln.title.textContent !== name) ln.title.textContent = name;
    const tip = ln.error || (kind === 'failed' ? String(cur.error || '') : '');
    if (tip) ln.el.title = tip; else ln.el.removeAttribute('title');
  }
  async function pressLine() {
    const kind = ln.kind;
    if (st.dead || !kind) return;
    if (kind === 'superseded') {
      if (cur.supersededBy && typeof ctx.revealCard === 'function') ctx.revealCard(cur.supersededBy);
      return;
    }
    if (kind !== 'dismissed' || ln.undoing) return;
    ln.undoing = true;
    try {
      await ctx.postCard(cur, { state: 'proposed' });
    } catch (err) {
      if (st.dead) return;
      let text;
      if (err && err.status) text = String(err.message || '');
      else { const e = actionError('undo the decline', err); text = `${e.title}: ${e.detail}`; }
      ctx.announce(text);
      if (sequenceLineKind(cur) === 'dismissed') { ln.error = text; paintLine(); }
    } finally {
      ln.undoing = false;
    }
  }
  let focusWithin = false;
  root.addEventListener('focusin', () => { focusWithin = true; });
  root.addEventListener('focusout', (e) => { if (e.relatedTarget && !root.contains(e.relatedTarget)) focusWithin = false; });
  function focusOwn(el) {
    const go = () => {
      if (st.dead || !el.isConnected) return;
      const a = doc.activeElement;
      if (a && a !== doc.body && !root.contains(a)) return;
      el.focus();
    };
    if (root.isConnected) go(); else queueMicrotask(go);
  }
  /** Draw the state the block is in: the four lines while proposed, else the one line; the element stays. */
  function renderView() {
    const kind = sequenceLineKind(cur);
    const a = doc.activeElement;
    const hadFocus = Boolean(a && a !== doc.body && root.contains(a)) || (focusWithin && (!a || a === doc.body));
    const before = ln.kind;
    if (kind !== 'started') stopFollow();
    if (!kind) {
      if (ln.el) { ln.el.remove(); ln.el = null; ln.kind = null; }
      full.hidden = false;
      paint();
      if (before && hadFocus) focusOwn(start);
      return;
    }
    st.starting = false;
    st.declining = false;
    st.refusal = '';
    st.pick = null;   // an answered card keeps no pick: an Undo shows the proposal as it came
    picks.delete(block.id);
    holds.releaseId(block.id);
    branchBlock.close();
    full.hidden = true;
    if (list) list.hidden = true;
    root.removeAttribute('data-expanded');
    if (more) {
      more.textContent = 'More';
      more.setAttribute('aria-expanded', 'false');
    }
    root.dataset.state = startingNow(cur) ? 'starting' : String(cur.state);
    paintLine();
    if (hadFocus && before !== kind) {
      if (!ln.act) root.tabIndex = -1;
      focusOwn(ln.act || root);
    }
  }

  const held = sequenceLineKind(cur) ? null : holds.get(block.id);
  if (held) {
    if (held.which === 'start') st.starting = true; else st.declining = true;
    held.owner = refused;
    held.ended = ended;
  }
  const late = sequenceLineKind(cur) ? null : holds.takeParked(block.id);
  if (late) refused(late.which, late.r);
  if (sequenceLineKind(cur)) renderView();
  else paint();

  return {
    el: root,
    handle: {
      statesInPlace: true,
      blockChanged(next) {
        if (st.dead || !next) return;
        cur = next;
        renderView();
      },
      /** The panel's one-second run tick: the working member's time. */
      tick() { if (!st.dead && ln.row) ln.row.update({}); },
      /** A thread load or a reconnect (`reread`): the sequence is read again. */
      linkChanged(reread = false) { if (!st.dead && ln.row && reread) ln.row.update({ reread: true }); },
      /** A width change: a plans-first brief shows More only when its clamp overflows (a layout is there to ask). */
      relayout() {
        if (!brief || root.hasAttribute('data-expanded') || !brief.clientHeight) return;
        const over = brief.scrollHeight > brief.clientHeight + 1;
        if (over && !more) wrap.appendChild(makeMore());
        else if (!over && more) { more.remove(); more = null; }
      },
    },
    dispose() {
      st.dead = true;
      stopFollow();
      branchBlock.close();
    },
  };
}
