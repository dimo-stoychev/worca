// src/core/ask/design-deps.mjs
// The Design chat's tool bundle (P5): get_design, start_design_build, change_design and design_questions over the chat's
// active design, or the one a call names (`designId`, a design of this chat only; design/chat-thread.mjs), in the MCP
// child or the relay. Nothing here writes: start and
// change only check the request against the design as it is now and hand it back as `requested`, and the parent
// (turn.mjs _onDesignAction) starts the round; design_questions' result becomes the parent's clarifying card. Every read
// goes through P1's design store, its paths and its plan check. Also the [design chat] block each turn starts with.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getThread, listAttachments } from './store.mjs';
import { designIdForThread, designIdsForThread, designsForThread, openBuildInThread, selectThreadDesign } from '../design/chat-thread.mjs';
import { CONTINUABLE_BUILD_STATUSES, getDesign, latestBuild, OPEN_BUILD_STATUSES } from '../design/store.mjs';
import { DESIGN_KINDS } from '../design/ids.mjs';
import { listVersions } from '../design/versions.mjs';
import { designWorkDir } from '../design/paths.mjs';
import { validatePlan } from '../design/plan.mjs';
import { listProjects } from '../projects.mjs';
import { imagesReady } from '../images.mjs';
import { clean, decideDesignTask, givenId, renderDesignBlock, validateDesignDecision, validateDesignQuestions, validateDesignRequest, DESIGN_BLOCK_END } from './design-payload.mjs';

/** What the model may say after the parent acts on its call (rule D7 of DESIGN_CHAT_RULES). */
const NOTE_ACT = 'worca starts it right after this call and puts a receipt in the chat (for a new video it may first show the user a card about sound, and starts when they answer), or a notice says why not: never say it started or finished. Your reply after this call is at most TWO short sentences, 40 words in all (rule D7).';
const NOTE_ASK = 'The user sees these as a card. END YOUR TURN: the answers arrive as a [worca event] message.';
const NO_DESIGN = 'this chat has no design';

/** The design's plan on disk when valid, else null (as design/routes.mjs planOf reads it). */
function readPlanFile(design) {
  try {
    const check = validatePlan(readFileSync(join(designWorkDir(design.id), 'plan.json'), 'utf8'), { kind: design.kind });
    return check.ok ? check.plan : null;
  } catch {
    return null;
  }
}

const DEFAULT_IO = {
  getThread,
  listAttachments,
  designIdForThread,
  designIdsForThread,
  designsForThread,
  selectThreadDesign,
  openBuildInThread,
  getDesign,
  latestBuild,
  listVersions,
  workDir: designWorkDir,
  readPlan: readPlanFile,
  picturesReady: imagesReady,
  projectPath: async (key) => (await listProjects()).find((p) => p.key === key)?.path ?? null,
};

const fail = (error) => ({ ok: false, error });
/** The build that holds the design, else null. Paused counts: P2 refuses a new round while one is open. */
const openBuild = (b) => (b && OPEN_BUILD_STATUSES.includes(b.status) ? b : null);
/** change_design's decision refusals (the "new or change" step): the kind rule, or the model's own "new". */
const otherKind = (kind, target) => `this is a ${kind} and the design is a ${target.kind}: a different kind is always a new design. Call start_design (when this chat has it, else tell the user a new design is needed) with kind ${kind}, decision verdict "new", and fromDesignId ${target.id} when it builds on this design`;
const saidNew = (target) => `decision.verdict is "new": call start_design for a new design (when this chat has it, else tell the user), with fromDesignId ${target.id} when it builds on this one`;
/** The build when it stopped unfinished (an error, a Stop, a restart) and Resume picks it up, else null. Nothing runs:
 *  a new round can start, so the chat names why this one stopped (#1707) instead of calling it failed. */
const unfinishedBuild = (b) => (b && !openBuild(b) && CONTINUABLE_BUILD_STATUSES.includes(b.status) ? b : null);
/** A build as get_design reports it. */
const buildFacts = (b) => ({ id: b.id, round: b.round, kind: b.kind ?? null, status: b.status, reason: b.reason ?? null });
const running = (b) => `a build is running (round ${b.round})${b.status === 'paused'
  ? ', paused: the user can press Resume or Stop' : ': one build at a time, say what you will do when it ends'}`;

/** D6 per chat: another design of the chat holds a build. */
const otherBuilding = (o) => `another design of this chat is building (${JSON.stringify(clean(o.title, 80))}, round ${o.build.round})${o.build.status === 'paused'
  ? ', paused: the user can press Resume or Stop' : ': one build per chat, say what you will do when it ends'}`;

/** The kit the four tools call. Each call reads the design afresh: a round, a restore or a switch can land mid-turn. */
function designKit({ io, threadId }) {
  /** The call's target (the active design, or `designId` when it is a design of this chat) as it is now, or
   *  `{error}`: the refusal the tool answers with. */
  const now = (designId) => {
    const target = io.selectThreadDesign(threadId, designId);
    if (!target.ok) return { error: target.error };
    const design = io.getDesign(target.id);
    if (!design) return { error: NO_DESIGN };
    const latest = io.latestBuild(design.id);
    return { design, plan: io.readPlan(design), build: openBuild(latest), unfinished: unfinishedBuild(latest) };
  };
  /** The refusal while ANOTHER design of the chat holds a build (one build per chat), else null. */
  const chatBusy = (design) => {
    const other = io.openBuildInThread(threadId, { exceptDesignId: design.id });
    return other ? otherBuilding(other) : null;
  };
  return {
    async get(input) {
      const s = now(input?.designId);
      if (s.error) return fail(s.error);
      const { design: d, plan, build, unfinished } = s;
      const activeId = io.designIdForThread(threadId);
      return {
        ok: true,
        design: { id: d.id, title: d.title, kind: d.kind, status: d.status, version: d.version, fast: d.fast === true, projectKey: d.projectKey ?? null },
        designs: io.designsForThread(threadId).map(({ id, title, kind }) => ({ id, title, kind, active: id === activeId })),
        plan,
        build: build ? buildFacts(build) : null,
        unfinishedBuild: unfinished ? buildFacts(unfinished) : null,
        // Only files the user sent with a message: a show_files copy (no message) is not theirs to build with.
        attachments: (io.listAttachments(threadId) || []).filter((a) => a && a.messageId != null)
          .map((a) => ({ id: a.id, name: a.name, kind: a.kind, bytes: a.bytes })),
        paths: { work: io.workDir(d.id), project: d.projectKey ? await io.projectPath(d.projectKey) : null },
      };
    },
    async start(input) {
      const r = validateDesignRequest({ kind: 'design-start', brief: input?.brief });
      if (!r.ok) return r;
      const s = now(input?.designId);
      if (s.error) return fail(s.error);
      if (s.build) return fail(running(s.build));
      const busy = chatBusy(s.design);
      if (busy) return fail(busy);
      if (s.plan) return fail('this design already has a plan: use change_design');
      // The earlier design whose files the first build gets (chat-actions copies them): another design of this chat with
      // a kept version. A blank one is none.
      const from = givenId(input?.fromDesignId);
      if (from) {
        const pick = io.selectThreadDesign(threadId, from);
        if (!pick.ok || pick.id === s.design.id) return fail('fromDesignId must be another design of this chat');
        if (!io.listVersions(from).length) return fail(`fromDesignId ${from} has nothing built yet: start without it`);
      }
      return { ok: true, requested: { ...r.value, designId: s.design.id, ...(from ? { fromDesignId: from } : {}) }, note: NOTE_ACT };
    },
    async change(input) {
      const r = validateDesignRequest({ kind: 'design-change', instruction: input?.instruction, sections: input?.sections, needsLead: input?.needsLead });
      if (!r.ok) return r;
      const s = now(input?.designId);
      if (s.error) return fail(s.error);
      if (s.build) return fail(running(s.build));
      const busy = chatBusy(s.design);
      if (busy) return fail(busy);
      // The "new or change" step: the model's verdict, and a different kind is always a new design.
      const decision = validateDesignDecision(input?.decision);
      if (!decision.ok) return decision;
      const kind = input?.kind;
      if (!DESIGN_KINDS.includes(kind)) return fail(`kind is one of ${DESIGN_KINDS.join(', ')}`);
      const verdict = decideDesignTask({ verdict: decision.value.verdict, kind, target: s.design });
      if (verdict.rule === 'kind') return fail(otherKind(kind, s.design));
      if (verdict.verdict === 'new') return fail(saidNew(s.design));
      if (!s.plan) return fail('nothing built yet: use start_design_build');
      const ids = new Set((Array.isArray(s.plan.sections) ? s.plan.sections : []).map((x) => x?.id));
      const unknown = r.value.sections.find((id) => !ids.has(id));
      if (unknown !== undefined) return fail(`unknown section ${JSON.stringify(unknown)}: name sections from the plan`);
      return { ok: true, requested: { ...r.value, designId: s.design.id }, note: NOTE_ACT };
    },
    async questions(input) {
      const r = validateDesignQuestions(input);
      if (!r.ok) return r;
      const s = now(input?.designId);
      if (s.error) return fail(s.error);
      // `designId`: the card names the design it asks about, so its answer acts on that design (turn.mjs).
      return r.value.form
        ? { ok: true, heading: r.value.heading, form: r.value.form, designId: s.design.id, note: NOTE_ASK }
        : { ok: true, heading: r.value.heading, questions: r.value.questions, designId: s.design.id, note: NOTE_ASK };
    },
  };
}

/**
 * The design tools for a chat with a design (designs.thread_id), else nothing: a chat with none, a composer or an
 * unreadable thread gets `{}` (composer-deps.mjs already fails an unreadable row closed to the Workflows allowlist).
 * @param {{ threadId?: string|null, io?: object }} [opts]
 * @returns {{ design: object } | {}}
 */
export function defaultDesignDeps({ threadId, io = DEFAULT_IO } = {}) {
  let thread = null;
  try { thread = threadId ? io.getThread(threadId) : null; } catch { return {}; }
  if (!thread || thread.mode || !io.designIdForThread(threadId)) return {};
  return { design: designKit({ io, threadId }) };
}

/** Whether a design's crew can have pictures made now (the image service is set up): the hand-off prompt reads it. */
export function designPicturesReady() {
  try { return imagesReady(); } catch { return false; }
}

/** The [design chat] block for a chat with a design (the server puts it in the turn prompt): the ACTIVE design as it is
 *  now, its plan's sections, the open build, the chat's other designs (id, title, kind, an open build) and the message's
 *  pins (the messages route stores them on the thread's composer; they count only for the design they were made on). */
export async function designPromptBlock(thread, io = DEFAULT_IO) {
  const id = thread && typeof thread.id === 'string' ? io.designIdForThread(thread.id) : null;
  const design = id ? io.getDesign(id) : null;
  if (!design) return `[design chat]\n(${NO_DESIGN})\n${DESIGN_BLOCK_END}`;
  let ready = null;
  try { ready = typeof io.picturesReady === 'function' ? !!io.picturesReady() : null; } catch { ready = null; }
  const others = io.designsForThread(thread.id).filter((d) => d.id !== id).map((d) => ({ ...d, build: openBuild(io.latestBuild(d.id)) }));
  const pins = thread.composer?.designId === id ? (thread.composer.pins || []) : [];
  const latest = io.latestBuild(design.id);
  return renderDesignBlock({ design, plan: io.readPlan(design), build: openBuild(latest), unfinishedBuild: unfinishedBuild(latest),
    pins, picturesReady: ready, others });
}
