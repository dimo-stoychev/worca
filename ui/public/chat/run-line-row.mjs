// ui/public/chat/run-line-row.mjs — a run's anchor in the conversation (chat flow plan C18): one line left at the place
// where the person asked to start a run, or to track one. A dot, a word that never changes (`Started run`, `Tracking
// run`; `Started runs` for a run sequence), the run's whole name, then how it ended or what it waits for (Needs you,
// Paused, Finished, Failed, Stopped; nothing while it works), Stop and View run. Only the dot is live: it breathes while
// the run works, stands still when it needs the person and is a check once the run is finished. The step, the task
// count and the time are the card's beside the chat (run-card-view.mjs); who works now is the chat's agents line
// (agents-line.mjs). Used by the run proposal card's started line, the sequence card and the two drawers of a
// `progress` block (buildRunLineCard: the registered builder and the panel's built-in one). The row owns no timer: its
// owner calls update() (the panel's one-second run tick, a card's 30 s re-read) and the run store's frames repaint it
// at once.
import { registerChatCard } from './extensions.mjs';
import { paintStatusDot } from '../status-dot.mjs';
import { PROGRESS_CARD_TYPE, TERMINAL_RUN_STATUS } from '../ask-run-card.mjs';
import { modelInput } from './run-model-input.mjs';
import { createRunSource, progressIdent, runRefOf, adoptLink } from './run-source.mjs';
import { runModel, isFinishedState, RUN_STATES } from '../../../src/shared/run-model.mjs';

/** A sequence state's dot: the run state whose look it takes (as the sequence card's line always had). */
const SEQ_DOT = Object.freeze({ working: 'working', 'needs-you': 'needs-you', waiting: 'working', stopped: 'stopped', canceled: 'stopped', done: 'ready' });
/** A sequence in one of these is never read again. */
const SEQ_FINAL = new Set(['done', 'canceled']);
/** The member a sequence's Stop belongs to, first match. */
const AT_WORK = ['working', 'needs-you', 'paused'];
/** A run this tab has live can be stopped while it is in one of these (or asks). */
const LIVE_STOP = new Set(['starting', 'running', 'pausing', 'paused']);
/** The anchor's word: what the person asked for at this place. It never changes. */
const ASKED_WORD = Object.freeze({ started: 'Started run', tracking: 'Tracking run' });
const SEQ_WORD = 'Started runs';
/** How a run ended or what it waits for, by its state: the words after the name, and their tone. A run that starts,
 *  works or waits for its turn says nothing: its dot breathes. */
const END = Object.freeze({
  'needs-you': Object.freeze({ word: 'Needs you', tone: 'ask' }),
  paused: Object.freeze({ word: 'Paused', tone: 'quiet' }),
  failed: Object.freeze({ word: 'Failed', tone: 'failed' }),
  stopped: Object.freeze({ word: 'Stopped', tone: 'quiet' }),
  ready: Object.freeze({ word: 'Finished', tone: 'done' }),
  'in-review': Object.freeze({ word: 'Finished', tone: 'done' }),
  merged: Object.freeze({ word: 'Finished', tone: 'done' }),
});
const NO_END = Object.freeze({ word: '', tone: '' });
const NOT_FOUND = Object.freeze({ word: 'Not found', tone: 'quiet' });
/** A finished run whose pull request was never read: finished, in the quiet ink (never read as ready to ship). */
const UNKNOWN_END = Object.freeze({ word: 'Finished', tone: 'quiet' });
/** A finished run's dot: the bare check of the group page's rail (status-dot.mjs `icon`), green on the anchor. */
const DONE_DOT = Object.freeze({ dot: 'check', pulse: false, symbol: null, icon: 'check' });

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');

/**
 * Whether a run's Stop shows (the rule of the large run card this line replaced, plan C18): never for an interrupted run; for a run this
 * tab has live (its frames reach this tab) while it works, asks or is paused; for any other run only while it is paused
 * (POST /api/stop stops this server's live run or a paused row).
 * @param {object|null} s the snapshot
 * @param {string} [status] the status to read, when the snapshot has none (a sequence member the tab does not hold)
 */
export function stopShows(s, status = '') {
  const st = str((s && s.status) || status);
  if (!st || st === 'interrupted') return false;
  if (s && s.source === 'live') return LIVE_STOP.has(st) || (!TERMINAL_RUN_STATUS.has(st) && !!s.pendingQuestion);
  return st === 'paused';
}

/**
 * One run's anchor (C18).
 * @param {{doc:Document, win?:Window|null, ctx?:object, controls?:object|null, store?:object|null,
 *   ident:{runId?:string|null, pipelineId?:string|null, sequenceId?:string|null, projectKey?:string|null,
 *   workspaceId?:string|null, title?:string}, link?:object|null, title?:string, asked?:'started'|'tracking',
 *   poll?:boolean, now?:() => number, onPaint?:() => void}} opts `ctx` is the cards' ctx (fetch, runStore, openRun,
 *   readSequence); `link` the chat's run link (its pipeline id and status), folded in before the first read; `asked`
 *   what the person asked for here (a run started, or a run tracked); `poll` makes update() keep a run this tab gets
 *   no frames for current (the panel's tick); `onPaint` runs after every paint
 * @returns {{el:HTMLElement, update:(o?:{link?:object|null, block?:object, title?:string, reread?:boolean,
 *   tick?:boolean}) => void, focusables:() => HTMLElement[], answered:() => boolean, finished:() => boolean,
 *   ref:() => object, ident:object, destroy:() => void}}
 */
// `win` is part of the row's contract (C18) for a host that hands its window; the row owns no timer, so it reads none.
export function createRunLineRow({ doc, win = null, ctx = {}, controls = null, store = undefined, ident, link: firstLink = null,
  title = '', asked = 'started', poll = false, now = () => Date.now(), onPaint = null }) {
  void win;
  const c = ctx || {};
  const runStore = store !== undefined ? store : (c.runStore || null);
  const id = { runId: null, pipelineId: null, sequenceId: null, projectKey: null, workspaceId: null, ...(ident || {}) };
  const seq = !!id.sequenceId;
  let name = String(title || id.title || '');
  let block = null;
  let link = isObj(firstLink) ? firstLink : null;
  let dead = false;
  let last = null;            // the last snapshot painted: a lineage this tab dropped keeps its words (D24)
  let lastModel = null;
  let view = null;            // a sequence's view, once read
  let seqReading = false;
  let seqAgain = false;
  let seqAnswered = false;    // a read of the sequence came back (with a view or not)
  let member = null;          // { run, src } — a sequence's member at work, as a run source
  const said = seq ? SEQ_WORD : ASKED_WORD[asked] || ASKED_WORD.started;

  const make = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const el = make('p', 'rpc-line rpc-anchor');
  el.dataset.line = 'started';
  const mark = make('span', 'status-dot');
  mark.setAttribute('aria-hidden', 'true');
  const word = make('span', 'rpc-line-word', said);
  const titleEl = make('span', 'rpc-line-title');
  const end = make('span', 'rpc-line-end');
  end.hidden = true;
  const stop = make('button', 'link-btn rpc-line-stop', 'Stop');
  stop.type = 'button';
  stop.hidden = true;
  let act;
  if (seq) {
    act = make('a', 'link-btn rpc-line-act', 'View runs');
    act.href = `#group/${encodeURIComponent(id.sequenceId)}`;
  } else {
    act = make('button', 'link-btn rpc-line-act', 'View run');
    act.type = 'button';
    act.addEventListener('click', pressView);
  }
  stop.addEventListener('click', pressStop);
  el.replaceChildren(mark, word, titleEl, end, stop, act);

  if (!seq) adoptLink(id, link);
  const source = seq ? null : createRunSource({ store: runStore, fetch: c.fetch, ident: id, now, onChange: () => paint() });

  // ---- a run ----
  function ownRun(runId) {
    if (!runId) return true;
    if (runId === id.runId) return true;
    const s = last;
    if ((s && s.runId === runId) || (link && link.runId === runId)) return true;
    // A resume moves the live id: the new lineage's frames carry the same pipeline (the run page's Resume sends no link).
    const fresh = id.pipelineId && runStore && typeof runStore.get === 'function' ? runStore.get(runId) : null;
    return !!(fresh && fresh.pipelineId === id.pipelineId);
  }
  /** A snapshot's model: runModel over the run as every card words it. */
  function modelOf(s) {
    return runModel(modelInput(s, String(s.status || ''), null, doc), { now: now() });
  }
  function linkEnded() {
    return !!(link && link.status && TERMINAL_RUN_STATUS.has(String(link.status)));
  }
  /** How the run ended or what it waits for; a run whose pull request was never read is finished, never more. */
  function endOf(model) {
    if (model.prUnknown) return UNKNOWN_END;
    return Object.hasOwn(END, model.state) ? END[model.state] : NO_END;
  }
  function paintRun() {
    const fresh = source.snap();
    const s = fresh || last;
    // A start that failed has no run to open and no card beside the chat: the anchor says why.
    const failed = block && block.state === 'failed' && block.error ? `Run failed: ${block.error}` : '';
    if (!s && source.gone && linkEnded()) {
      paintDot(runModel({ status: 'stopped' }));
      el.dataset.state = 'stopped';
      delete el.dataset.prUnknown;
      setWords(NOT_FOUND, failed);
      stop.hidden = true;
      act.hidden = true;
      lastModel = null;
      return;
    }
    act.hidden = false;
    if (!s) {
      const shown = runModel({ status: str(link && link.status) || 'starting' });
      paintDot(shown);
      el.dataset.state = shown.state;
      delete el.dataset.prUnknown;
      setWords(endOf(shown), failed);
      stop.hidden = true;
      lastModel = null;
      return;
    }
    if (fresh) last = fresh;
    const model = modelOf(s);
    lastModel = model;
    paintDot(model);
    el.dataset.state = model.state;
    if (model.prUnknown) el.dataset.prUnknown = 'true'; else delete el.dataset.prUnknown;
    setWords(endOf(model), failed);
    stop.hidden = !(controls && typeof controls.stop === 'function') || !stopShows(s);
    // A finished run's result facts (results.json, its pull request) are the server's: one read per ending.
    if (s.terminal) source.settle();
  }

  // ---- a sequence ----
  function partsOf(v) {
    const members = (Array.isArray(v.members) ? v.members : []).filter(isObj)
      .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
    let cur = null;
    for (const w of AT_WORK) { cur = members.find((m) => m.state === w && str(m.run)) || null; if (cur) break; }
    return { members, cur };
  }
  function memberRun(runId) {
    const runs = view && Array.isArray(view.members) ? view.members.map((m) => m && m.run).filter(Boolean) : [];
    if (!runId || !runs.length) return false;
    if (runs.includes(runId)) return true;
    const s = runStore && typeof runStore.get === 'function' ? runStore.get(runId) : null;
    return !!(s && s.pipelineId && runs.includes(s.pipelineId));
  }
  async function readSequence() {
    const sid = id.sequenceId;
    if (dead || !sid || typeof c.readSequence !== 'function') return;
    if (seqReading) { seqAgain = true; return; }
    seqReading = true;
    let v = null;
    try { v = await c.readSequence(sid); } catch { v = null; }
    seqReading = false;
    if (dead) return;
    seqAnswered = true;
    if (isObj(v) && (!v.id || v.id === sid)) view = v;
    paint();
    if (seqAgain) { seqAgain = false; readSequence(); }
  }
  /** The member at work as a run source, made again when another member takes over. */
  function memberSource(m) {
    const run = m ? str(m.run) : '';
    if (member && member.run === run) return member.src;
    if (member) member.src.destroy();
    member = null;
    if (!run) return null;
    const src = createRunSource({ store: runStore, fetch: c.fetch, ident: { runId: null, pipelineId: run }, now, onChange: () => paint() });
    member = { run, src };
    if (!src.snap()) src.read();
    return src;
  }
  function paintSequence() {
    const v = view;
    const state = v ? str(v.state) : '';
    const key = state ? (SEQ_DOT[state] || 'working') : 'starting';
    paintDot({ state: key, ...RUN_STATES[key] });
    el.dataset.state = state || 'starting';
    delete el.dataset.prUnknown;
    act.hidden = false;
    if (!v) {
      setWords(NO_END, '');
      stop.hidden = true;
      return;
    }
    const { cur } = partsOf(v);
    const src = SEQ_FINAL.has(state) ? memberSource(null) : memberSource(cur);
    const ms = src ? src.snap() : null;
    // The sequence's own end: it needs the person, it stopped (the rest canceled too), or every run is built.
    setWords(Object.hasOwn(END, key) ? END[key] : NO_END, '');
    const memberStatus = cur && cur.state === 'paused' ? 'paused' : '';
    stop.hidden = !(controls && typeof controls.stop === 'function') || !cur || !stopShows(ms, ms ? '' : memberStatus);
  }

  // ---- painting ----
  /** The dot is the anchor's one live part: plain (the end word names the state), a check once the run is finished. */
  function paintDot(m) {
    const done = isFinishedState(m.state) && !m.prUnknown;
    paintStatusDot(mark, done ? { ...m, ...DONE_DOT } : { ...m, symbol: null });
  }
  /** `e`: the end word and its tone; `why`: a failed start's error, said in the end's place. */
  function setWords(e, why) {
    const tail = why || e.word;
    const text = tail ? `${said} · ${tail}` : said;
    if (el.dataset.text !== text) el.dataset.text = text;
    if (word.textContent !== said) word.textContent = said;
    if (titleEl.textContent !== name) titleEl.textContent = name;
    if (end.textContent !== tail) end.textContent = tail;
    const tone = why ? 'failed' : e.tone;
    if (end.dataset.tone !== tone) end.dataset.tone = tone;
    end.hidden = !tail;
  }
  /** The run this anchor stands for, for the agents line's jump (widgets-column.mjs): the ids move with a first
   *  `state` and a resume. */
  function stamp() {
    const d = el.dataset;
    if (seq) { if (d.sequence !== id.sequenceId) d.sequence = id.sequenceId; return; }
    const pid = id.pipelineId || '';
    const live = id.runId || '';
    if (pid) { if (d.run !== pid) d.run = pid; } else delete d.run;
    if (live) { if (d.liveRun !== live) d.liveRun = live; } else delete d.liveRun;
  }
  function paint() {
    if (dead) return;
    if (seq) paintSequence(); else paintRun();
    stamp();
    if (typeof onPaint === 'function') onPaint();
  }

  // ---- presses ----
  function snapNow() { return seq ? (member ? member.src.snap() : null) : (source.snap() || last); }
  function ref() {
    if (seq) {
      const m = view ? partsOf(view).cur : null;
      const s = member ? member.src.snap() : null;
      const r = runRefOf({ pipelineId: m ? str(m.run) : null, runId: null, title: m ? str(m.title) : '' }, s);
      return !s && m && m.state === 'paused' ? { ...r, status: 'paused' } : r;
    }
    return runRefOf(id, snapNow());
  }
  function pressStop() {
    if (dead || stop.hidden || !controls || typeof controls.stop !== 'function') return;
    controls.stop(ref(), () => {
      if (dead) return;
      if (seq) readSequence();
      else source.refresh();
    });
  }
  function pressView() {
    if (dead || typeof c.openRun !== 'function') return;
    const s = snapNow() || {};
    c.openRun({ runId: s.runId || id.runId || null, pipelineId: id.pipelineId || s.pipelineId || null,
      projectKey: s.projectKey || id.projectKey || null, workspaceId: s.workspaceId || id.workspaceId || null }, {});
  }

  // ---- the run store's frames ----
  let unsub = null;
  if (runStore && typeof runStore.subscribe === 'function') {
    unsub = runStore.subscribe((runId, type) => {
      if (dead || type === 'log') return;
      if (seq) {
        if (memberRun(runId)) readSequence();
        return;
      }
      if (!ownRun(runId)) return;
      source.frame(runId, type);
      paint();
    });
  }

  if (seq) readSequence();
  else if (!source.snap()) source.read();
  paint();

  return {
    el,
    ident: id,
    /** Repaint: a new link (the first `state` reveals the pipeline id; a resume moves the live id), a new block (a
     *  failed start's error), the clock. `reread` reads the run (or the sequence) again unless the tab has it live;
     *  `tick` keeps a run the tab gets no frames for current, for a row made with `poll`. */
    update({ link: nextLink, block: nextBlock, title: nextTitle, reread = false, tick = false } = {}) {
      if (dead) return;
      if (nextLink !== undefined) { link = isObj(nextLink) ? nextLink : null; if (!seq) adoptLink(id, link); }
      if (nextBlock !== undefined) block = isObj(nextBlock) ? nextBlock : null;
      if (typeof nextTitle === 'string') name = nextTitle;
      if (seq) {
        if (reread) readSequence();
        if (reread && member && !member.src.snap()) member.src.read();
      } else if (reread) {
        // A read already out answers this one too (the chat's load meets the build's read): one read, not two.
        const s = source.snap();
        if (!(s && s.source === 'live') && !source.reading) source.read();
      } else if (tick && poll) source.tick(true);
      paint();
    },
    /** The row's buttons, in order, for a card that moves the focus between its controls. */
    focusables: () => [stop, act].filter((b) => !b.hidden),
    /** True once a read of the sequence came back (a run's line knows its run from the store, or reads it): a sequence
     *  card starts its 30 s re-read after the first answer. */
    answered: () => (seq ? seqAnswered : true),
    /** True once the run (or the sequence) is finished: its owner stops its re-reads. */
    finished: () => (seq ? !!(view && SEQ_FINAL.has(str(view.state))) : !!(lastModel && isFinishedState(lastModel.state))),
    ref,
    destroy() {
      if (dead) return;
      dead = true;
      if (unsub) { try { unsub(); } catch { /* a gone store */ } }
      unsub = null;
      if (source) source.destroy();
      if (member) member.src.destroy();
      member = null;
    },
  };
}

/**
 * A `progress` block's card (a track_run card, a run proposal that started where the proposal card is not registered):
 * the run's anchor in an `.rpc-card`, as the started proposal card draws it. A card that only names a run is one the
 * person asked to track; a run the app started from here (a fix, a feature, a proposal, a Changes card) reads Started.
 * @param {object} block
 * @param {object} ctx the cards' ctx
 * @param {{controls?:object|null, runStore?:object|null, now?:() => number}} [opts] `now` the host's clock (the panel's)
 * @returns {{el:HTMLElement, handle:object, dispose:() => void}}
 */
export function buildRunLineCard(block, ctx, { controls = null, runStore = null, now = () => Date.now() } = {}) {
  const doc = ctx.doc;
  const ident = progressIdent(block);
  const titleOf = (b) => {
    const card = (b && b.card) || {};
    return str(card.feature && card.feature.title) || str(card.title) || str(card.brief) || ident.title || 'Run';
  };
  const linkOf = () => (typeof ctx.runLinkFor === 'function'
    ? ctx.runLinkFor({ cardId: ident.cardId, pipelineId: ident.pipelineId, runId: ident.runId }) : null);
  const kind = (block && block.card) || {};
  const asked = kind.type === PROGRESS_CARD_TYPE && !isObj(kind.fix) && !isObj(kind.feature) && !isObj(kind.changes) ? 'tracking' : 'started';
  const root = doc.createElement('div');
  root.className = 'rpc-card rpc-run-line';
  root.dataset.state = String((block && block.state) || 'started');
  // The chat's run link is folded in before the first read: after a reload it names the pipeline the read goes by (a
  // live run id that is gone answers 404).
  const row = createRunLineRow({ doc, win: ctx.win || null, ctx, controls, store: runStore || ctx.runStore || null, ident,
    link: linkOf(), title: titleOf(block), asked, poll: true, now });
  root.append(row.el);
  row.update({ block });
  let dead = false;
  const handle = {
    statesInPlace: true,
    blockChanged(next) {
      if (dead || !next) return;
      root.dataset.state = String(next.state || 'started');
      row.update({ link: linkOf(), block: next, title: titleOf(next) });
    },
    /** The panel's one-second run tick, for a row on screen. */
    tick() { if (!dead) row.update({ link: linkOf(), tick: true }); },
    /** The chat's run links moved (a first `state`, a resume); `reread` (a thread load, a reconnect) reads the run
     *  again unless this tab has it live. */
    linkChanged(reread = false) { if (!dead) row.update({ link: linkOf(), reread: !!reread }); },
    /** A round or a watch changed on the server: read this run again. */
    refreshPipeline(pid) { if (!dead && pid && row.ident.pipelineId === pid) row.update({ reread: true }); },
    focusables: () => row.focusables(),
  };
  return {
    el: root,
    handle,
    dispose() {
      dead = true;
      row.destroy();
    },
  };
}

/**
 * Register the run's line as the `progress` card (app.js, beside the run proposal card): `refreshPipeline(pid)` reads a
 * run again when its round or watch changed on the server (the run page's `round-changed` / `pr-watch-changed`).
 * @param {{controls?:object|null, runStore?:object|null}} [opts]
 * @returns {{build:Function, refreshPipeline:(pid:string) => void, size:() => number}}
 */
export function registerChatRunLine({ controls = null, runStore = null } = {}) {
  const cards = new Set();
  const build = (block, ctx) => {
    const made = buildRunLineCard(block, ctx, { controls, runStore });
    const entry = made.handle;
    cards.add(entry);
    const dispose = made.dispose;
    return { ...made, dispose() { cards.delete(entry); dispose(); } };
  };
  registerChatCard(PROGRESS_CARD_TYPE, build);
  return {
    build,
    refreshPipeline(pid) { for (const h of cards) h.refreshPipeline(pid); },
    size: () => cards.size,
  };
}
