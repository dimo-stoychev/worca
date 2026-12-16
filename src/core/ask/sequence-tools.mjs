// src/core/ask/sequence-tools.mjs
// The chat's run sequence tool (plan 05 C15, README S19), a tool family tools.mjs adds to its own (deps.toolFamilies),
// as security-tools.mjs is:
//   propose_run_sequence   several runs in a row: one card, which Worca starts by itself when the person asked for
//                          the work (chat flow C3: the answer's start), else the person's one Start
// No imports: the check comes in through deps.sequences (sequence-deps.mjs). The handler repeats propose_run's scope
// steps (a named target outside the chat's scope is refused; no target takes the chat's scope, No project in a chat with
// none; `replaces` checked with the parent's words); the parent's turn checks the input again (checkThreadProposal) and
// alone makes the card. A refusal is an ordinary result ({ ok: false, errors }), as propose_run's is; an ok answer
// carries start through tools.mjs's withStart.

/** The description (plan 05 C15, chat flow C3; exact). */
export const PROPOSE_RUN_SEQUENCE_DESCRIPTION = 'Propose several runs in a row. Worca starts them by itself when the person asked for the work in their message (the answer says start "now"); otherwise it becomes a card the person starts (start "card", with why). Each run builds one plan and starts on the branch of the run before it; if one fails, the rest wait. Give plansFirst (a large task: a workflow that writes plans runs first, then each plan is built), fromRun (a run that left a plan index, plans.json) or plans (2 to 20, each with a plan or a brief). One plan is one run: use propose_run with plan. One Git project only. Returns {ok:true, card, start} or {ok:false, errors}.';

/**
 * @param {{deps: object, SCHEMA: object, str: (v:any) => string, scopeError: Function, pinnedScope: Function, withStart: Function}} h  tools.mjs's helpers
 * @returns {{defs: object[], handlers: Record<string, Function>}}
 */
export function sequenceToolFamily({ deps, SCHEMA, str, scopeError, pinnedScope, withStart = (r) => r }) {
  const seq = deps && deps.sequences && typeof deps.sequences === 'object' && typeof deps.sequences.validate === 'function' ? deps.sequences : null;
  if (!seq) return { defs: [], handlers: {} };
  // A plan as propose_run takes it (Plan 03 C9); its 32000 cap is RUN_PLAN_CARD_TEXT_MAX, written out: no imports here.
  const PLAN = { type: 'object', additionalProperties: true,
    description: 'a plan to build as written: {artifact: {run, path}, files?} (a file another run left), {file} (a path inside the project) or {text} (at most 32000 characters)' };
  const defs = [
    { name: 'propose_run_sequence', description: PROPOSE_RUN_SEQUENCE_DESCRIPTION,
      inputSchema: SCHEMA.obj({
        title: SCHEMA.s('the title of the runs together (at most 5 words, ≤ 120 chars); omitted, the plan index\'s task or the first plan\'s title'),
        fromRun: SCHEMA.s('the 8-hex id of a run that left a plan index (plans.json): one run per plan, in its build order'),
        plansFirst: { type: 'object', additionalProperties: false, required: ['workflowId', 'brief'],
          description: 'a large task (rule 4): its planning run comes first, then Worca adds one run per plan it wrote, on workflowId, with one pull request at the end',
          properties: {
            workflowId: SCHEMA.s('the workflow that plans: its catalog line says "writes plans"'),
            brief: { type: 'string', maxLength: 32000, description: 'the whole task, for the planning run (≤ 32000 chars)' },
          } },
        plans: { type: 'array', minItems: 2, maxItems: 20, description: 'the runs in order, when there is no plan index',
          items: SCHEMA.obj({
            title: SCHEMA.s('this run\'s title (at most 5 words, ≤ 120 chars)'),
            plan: PLAN,
            brief: SCHEMA.s('the task, when this run has no plan (≤ 32000 chars)'),
            dependsOn: { type: 'array', items: { type: 'integer' }, description: 'the positions (from 1) of earlier plans this one builds on' },
            workflowId: SCHEMA.s('this run\'s own workflow, only when it differs'),
          }, ['title']) },
        projectKey: SCHEMA.s('target project key (one Git project); omitted, the chat\'s scope'),
        workflowId: SCHEMA.s('workflow id for every run; it must take a plan where a run builds one. With plansFirst: the workflow that builds each plan (its catalog line says "takes a plan")'),
        sourceBranch: SCHEMA.s('the branch the first run starts from; the others each start on the run before. Omitted, as propose_run\'s'),
        pr: { type: 'object', additionalProperties: false,
          description: 'pull requests, only when the user asks: open none | draft | ready; mode one = one PR at the end (default), stacked = one per run',
          properties: { open: { type: 'string', enum: ['none', 'draft', 'ready'] }, mode: { type: 'string', enum: ['one', 'stacked'] } } },
        guardrailsId: SCHEMA.s('guardrail set id, only when the user names one'),
        engine: SCHEMA.s('as propose_run\'s engine: only when the user asked for one'),
        execEnv: SCHEMA.s('as propose_run\'s execEnv: only when the user asks for it'),
        nodes: { type: 'object', additionalProperties: true, description: 'per-agent model picks for these runs only, as propose_run\'s nodes' },
        tags: { type: 'array', items: { type: 'string' }, description: 'run tags, "key:value", only when the user names them' },
        note: SCHEMA.s('one line shown on the card, only when it adds what the card does not already show (≤ 200 chars)'),
        replaces: SCHEMA.s('the card id (card_…) of your own open proposal in this chat that this one revises: that card steps back'),
        size: SCHEMA.size('as propose_run\'s size: the work counted (rule 4); plansFirst needs it, and a count that is not large is refused there'),
        confirm: SCHEMA.s('as propose_run\'s confirm: why the person must see the card before anything runs (one line, ≤ 120 chars)'),
      }) },
  ];
  const hasChat = typeof deps.pinnedScope === 'function';
  const targetOf = (input) => (str(input?.projectKey) ? { projectKey: str(input.projectKey) }
    : str(input?.workspaceId) ? { workspaceId: str(input.workspaceId) } : null);
  const handlers = {
    async propose_run_sequence(input) {
      const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
      // propose_run's scope steps (tools.mjs), word for word in effect: the parent checks the same way.
      const named = raw.noProject === true ? null : targetOf(raw);
      if (named) {
        const err = await scopeError(named);
        if (err) return { ok: false, errors: [err] };
      }
      if (raw.replaces !== undefined && raw.replaces !== null && raw.replaces !== '' && typeof deps.replacesCheck === 'function') {
        const err = await deps.replacesCheck(raw);
        if (err) return { ok: false, errors: [err] };
      }
      let inp = raw;
      if (!named && raw.noProject !== true) {
        const pin = pinnedScope();
        inp = pin ? { ...raw, ...pin } : hasChat ? { ...raw, noProject: true } : raw;
      }
      const attachments = typeof deps.listAttachments === 'function' ? (deps.listAttachments() || []) : [];
      const sch = deps.schedules;
      const who = typeof deps.viewer === 'string' && deps.viewer ? { owner: deps.viewer } : {};
      return withStart(await seq.validate(inp, sch
        ? { attachments, timeZone: sch.timeZone(), nowMs: sch.now(), scheduleDefaults: sch.defaults(), ...who }
        : { attachments, ...who }), raw);
    },
  };
  return { defs, handlers };
}
