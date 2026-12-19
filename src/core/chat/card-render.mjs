// src/core/chat/card-render.mjs — freeform chat (D4/D10): what a chat conversation shows for one Ask message, built
// from persisted data only. Executable controls come from this table and the card's own fields, never from model
// prose. Pure: ids for refs come from the injected `issue(action, cardId, state)`.
import { cardTarget, namedOf } from '../../shared/run-card-body.mjs';
import { RUN_QUESTION_TYPE } from '../../shared/run-question.mjs';
import { sequenceStopAlso, sequenceStopHead, sequenceStopLine, sequenceVerbWord } from '../../shared/run-sequence-words.mjs';
import { reviewReasonLine } from '../../shared/reviewer-stop-words.mjs';
import { oldShaperCard } from '../../shared/old-shaper-card.mjs';

/** Run-card fields only worca can start. A task source (`source`, an issue-backed proposal) is NOT one: chat sends its
 *  reference exactly as the browser does (runBodyFromCard). src/core/ask/prompt.mjs renderChatChannelSection tells the
 *  model the same list: change both. */
export const NATIVE_RUN_EXCLUDES = ['preset', 'schedule'];
/** Shown when chat has no Open in worca link (no worcaUrl configured): how to get there anyway, and how to add one. */
export const NO_LINK_HINT = 'Open worca in a browser and pick this conversation under Chat. (A worca operator can add a link here: the chat plugin\'s "Worca address for links" setting.)';
/** Discord's select menu holds at most 25 options (D12). */
export const SELECT_MAX_OPTIONS = 25;
/** A select option's value is at most 100 characters (channel-protocol CONTROL_LIMITS.optionValue). */
const OPTION_VALUE_MAX = 100;
/** A sequence stop told while a new planning run would stop the same way (`noRetry`): only Cancel the rest. */
const NO_RETRY_CHOOSE = 'Choose in worca: Cancel the rest.';
// 05-2a (C7): the Start body moved to src/shared/run-card-body.mjs, one builder for the browser and for chat channels.
export { cardTarget, runBodyFromCard } from '../../shared/run-card-body.mjs';
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
/** Free text as plain Markdown text: a backslash before each punctuation mark that could start markup. */
const plainMd = (s) => String(s ?? '').replace(/[\\*_~`[\]<>|]/g, '\\$&');
/** The reviewer's reason for a channel head: one line, at most 300 characters, no markup. */
const reasonMd = (r) => plainMd(clip(reviewReasonLine(r), 300));

/** Is a proposed run card startable from chat (D4 row 1)? */
export function isNativeRunCard(card) {
  if (!card || typeof card !== 'object' || card.type !== undefined) return false;
  if (NATIVE_RUN_EXCLUDES.some((k) => card[k] !== undefined && card[k] !== null)) return false;
  if (Array.isArray(card.attachments) && card.attachments.length) return false;
  if (card.source !== undefined && card.source !== null && !startableSource(card.source)) return false;
  const t = cardTarget(card);
  if (t === 'none') return true;
  if (t === 'workspace') return typeof card.workspaceId === 'string' && !!card.workspaceId;
  if (t === 'project') return typeof card.projectKey === 'string' && !!card.projectKey;
  return false;
}

/** A card's task reference that POST /api/run accepts as sent (validateRunSource's shape: a plugin source with its
 *  ids, inputs an object when present). Anything else stays a worca-only card. */
function startableSource(s) {
  if (!s || typeof s !== 'object' || s.type !== 'plugin') return false;
  if (!['plugin', 'sourceId', 'taskId'].every((k) => typeof s[k] === 'string' && s[k].trim() !== '')) return false;
  if (s.profile !== undefined && s.profile !== null && typeof s.profile !== 'string') return false;
  return s.inputs === undefined || s.inputs === null || (typeof s.inputs === 'object' && !Array.isArray(s.inputs));
}

/** Why a proposed run card has no Start button in chat, in words (the card text says it). */
export function needsWorcaReason(card) {
  const c = card && typeof card === 'object' ? card : {};
  const why = [];
  if (c.preset !== undefined && c.preset !== null) why.push('a run preset');
  if (c.schedule !== undefined && c.schedule !== null) why.push('a schedule');
  if (Array.isArray(c.attachments) && c.attachments.length) why.push('attachments');
  if (c.source !== undefined && c.source !== null && !startableSource(c.source)) why.push('a task source chat cannot read');
  return why.length ? why.join(', ') : 'a target chat cannot resolve';
}

/** D12: No project, then projects by name, then workspaces by name, capped at SELECT_MAX_OPTIONS. `hidden` counts the
 *  scopes left out (the header then points to worca). Rows: listProjects() {key,name}, listWorkspaces() {id,name}. */
export function scopeSelectOptions({ projects = [], workspaces = [] } = {}) {
  const byName = (a, b) => String(a.label).localeCompare(String(b.label));
  const rows = [
    ...projects.filter((p) => p && p.key).map((p) => ({ value: `p:${p.key}`, label: clip(p.name || p.key, 100) })).sort(byName),
    ...workspaces.filter((w) => w && w.id).map((w) => ({ value: `w:${w.id}`, label: clip(w.name || w.id, 100) })).sort(byName),
  ];
  // A value over 100 characters (project keys are uncapped folder slugs) would make the whole header message invalid
  // and strip ALL its controls: such a scope is left out, counted as hidden, and stays pickable in worca.
  const all = rows.filter((o) => o.value.length <= OPTION_VALUE_MAX);
  const room = SELECT_MAX_OPTIONS - 1;
  return { options: [{ value: 'none', label: 'No project' }, ...all.slice(0, room)],
    hidden: (rows.length - all.length) + Math.max(0, all.length - room) };
}

function runCardText(block) {
  const c = block.card || {};
  const t = cardTarget(c);
  const where = t === 'none' ? 'No project' : (t === 'workspace' ? c.workspaceName || c.workspaceId : c.projectName || c.projectKey) || '';
  const branch = c.sameAsSource === true ? ` · on ${c.sourceBranch || 'the source branch'}` : c.featureBranch ? ` · branch ${c.featureBranch}` : '';
  const lines = [`**Proposed run**: ${clip(c.title || c.brief || 'run', 120)}`,
    // 05-2a (C16): guardrails only when the card named them; otherwise the run takes the install's default.
    `${where} · workflow ${c.workflowName || c.workflowId || 'wf_default'}${namedOf(c).includes('guardrails') && c.guardrailsId ? ` · guardrails ${c.guardrailsId}` : ''}${branch}`];
  // Plan 03 C9: a card with a plan names it after the second line; a text plan is quoted by its first sentence.
  const p = c.plan && typeof c.plan === 'object' ? c.plan : null;
  if (p) {
    const from = p.from === 'run'
      ? (typeof p.runTitle === 'string' && p.runTitle ? `, from "${clip(p.runTitle, 120)}"` : `, from run ${clip(p.run, 8)}`)
      : p.from === 'file' ? ', in the project' : null;
    lines.push(from === null ? `Plan: ${clip(p.first || p.name || 'plan', 200)}` : `Plan: ${clip(p.name, 120)}${from}`);
  }
  if (c.brief) lines.push(`> ${clip(c.brief, 600).replace(/\n/g, '\n> ')}`);
  // An issue-backed card has no brief: show which task the run reads, as the browser card does. The card's title can be
  // the model's own (proposal.mjs prefers inp.title), so the task's title is shown when it differs; so is the profile.
  const s = c.source && typeof c.source === 'object' ? c.source : null;
  if (s) {
    const url = typeof s.url === 'string' && /^https?:\/\/\S+$/.test(s.url) && s.url.length <= 500 ? ` · <${s.url}>` : '';
    const own = typeof s.title === 'string' && s.title.trim() && s.title.trim() !== String(c.title || '').trim() ? `: ${clip(s.title, 120)}` : '';
    const profile = typeof s.profile === 'string' && s.profile ? ` · profile ${clip(s.profile, 40)}` : '';
    lines.push(`Task: ${clip(s.displayName || s.plugin || 'task source', 60)} ${clip(s.taskId, 80)}${own}${profile}${url}`);
  }
  if (typeof c.sourceWarning === 'string' && c.sourceWarning) lines.push(`_${clip(c.sourceWarning, 200)}_`);
  return lines.join('\n');
}

/** One card block → { text, controls, state } (D4). `issue(action, cardId, state, extra?)` mints a ref. */
export function renderCardPost(block, { issue, links }) {
  const c = block.card || {};
  const open = links.thread ? [{ kind: 'link', label: 'Open in worca', url: links.thread }] : [];
  const state = block.state;
  // An old Shaper proposal or feature Changes card (plan 08, D14): one closed line, nothing to press. A started
  // proposal is still its run, and a scheduled one its pending run (a nudge card's plain ticket still fires).
  if (oldShaperCard(block) && state !== 'started' && state !== 'scheduled') {
    return { state, text: `${c.title ? `**${clip(c.title, 120)}** · ` : ''}_This card is from an earlier version of Worca._`, controls: open };
  }
  if (c.type === undefined) {
    if (state === 'proposed' && isNativeRunCard(c)) {
      return { state, text: runCardText(block), controls: [
        { kind: 'button', ref: issue('start', block.id, state), label: 'Start run', style: 'success' },
        { kind: 'button', ref: issue('dismiss', block.id, state), label: 'Not now', style: 'secondary' },
        { kind: 'button', ref: issue('changes', block.id, state), label: 'Request changes', style: 'secondary',
          modal: { title: 'Request changes', fields: [{ id: 'text', label: 'What should change?', style: 'paragraph', required: true, maxLength: 2000 }] } },
        ...open] };
    }
    const tail = state === 'proposed' ? `\n_This run needs worca to start: it uses ${needsWorcaReason(c)}, set there. Nothing was started._${open.length ? '' : `\n${NO_LINK_HINT}`}`
      : state === 'started' ? `\nRun started${block.runId ? ` · ${block.runId.slice(0, 8)}` : ''}.`
      // 05-1 (C16): a revised proposal's old card, and a declined one (Undo is in worca).
      : state === 'superseded' ? '\n_Replaced by a newer proposal._'
      : state === 'dismissed' ? '\n_Declined._'
      : `\n_${state}_`;
    const runLink = state === 'started' && links.run && block.runId ? [{ kind: 'link', label: 'Open run', url: links.run(block.runId) }] : [];
    return { state, text: runCardText(block) + tail, controls: [...runLink, ...open] };
  }
  if (c.type === 'scope-switch' && state === 'proposed') {
    const options = (Array.isArray(c.candidates) ? c.candidates : []).slice(0, 3)
      .map((k) => (typeof k === 'string' ? { value: k, label: clip(k, 100) } : { value: k.projectKey, label: clip(k.name || k.projectKey, 100) }))
      .filter((o) => o.value && o.value.length <= OPTION_VALUE_MAX);   // a longer value would invalidate the whole message
    options.push({ value: 'none', label: 'Continue without project' });
    return { state, text: `**Which project is this for?**${c.reason ? `\n${clip(c.reason, 200)}` : ''}`,
      controls: [{ kind: 'select', ref: issue('choice', block.id, state), placeholder: 'Pick a project', options }, ...open] };
  }
  if (c.type === 'question' && state === 'proposed') {
    if (c.answer === 'choice') {
      return { state, text: `**${clip(c.question, 300)}**`, controls: [{ kind: 'select', ref: issue('choice', block.id, state), placeholder: 'Pick one',
        options: c.options.map((o) => ({ value: o.id, label: o.label, ...(o.description ? { description: o.description } : {}) })) }, ...open] };
    }
    return { state, text: `**${clip(c.question, 300)}**\nAnswer with the button, or reply in this thread.`,
      controls: [{ kind: 'button', ref: issue('text', block.id, state), label: 'Answer', style: 'primary',
        modal: { title: 'Answer', fields: [{ id: 'text', label: clip(c.placeholder || 'Your answer', 45), style: 'paragraph', required: true, maxLength: 2000 }] } }, ...open] };
  }
  if (c.type === 'question' || c.type === 'scope-switch') {
    const picked = c.type === 'question' ? (c.answerText || (c.options || []).find((o) => o.id === c.choice)?.label || '') : (c.choice === 'none' ? 'Continue without project' : c.choice || '');
    return { state, text: `**${clip(c.question || 'Which project is this for?', 300)}**\n${state === 'answered' ? `Answered: ${clip(picked, 200)}` : `_${state}_`}`, controls: [] };
  }
  if (c.type === RUN_QUESTION_TYPE) {
    // Plan 06 (C4): a run's question is answered in worca (the run page's own renderers); a channel gets one plain line.
    return { state, text: `**${clip(c.summary || 'A question', 300)}**\n${state === 'proposed' ? 'Answer it in worca.' : `_${state}_`}`,
      controls: state === 'proposed' && links.run && c.runId ? [{ kind: 'link', label: 'Open run', url: links.run(c.runId) }] : [] };
  }
  // Plan 05 C16 (05-5): several runs in a row are started in worca only: the runs in order, then "needs worca".
  if (c.type === 'run-sequence') {
    const members = Array.isArray(c.members) ? c.members.filter((m) => m && typeof m === 'object') : [];
    const name = clip(c.title || '', 120);
    // Chat flow C16: a plans-first card holds only its planning run; its plans (the build runs) come later: never "1 runs".
    const plansFirst = Boolean(c.plansFirst && typeof c.plansFirst === 'object');
    const what = plansFirst ? 'plans first, then build' : `${members.length} runs in a row`;
    if (state === 'proposed') {
      const rows = plansFirst ? [] : members.slice(0, 20).map((m, i) => `${i + 1}. ${clip(m.title || '', 120)}`);
      return { state, text: [`**Proposed: ${what}**: ${name}`, ...rows, '_This needs worca to start._'].join('\n')
        + (open.length ? '' : `\n${NO_LINK_HINT}`), controls: open };
    }
    const tail = state === 'started' ? 'Started.' : state === 'superseded' ? '_Replaced by a newer proposal._' : state === 'dismissed' ? '_Declined._' : `_${state}_`;
    return { state, text: `**${plansFirst ? 'Plans first, then build' : what}**: ${name}\n${tail}`, controls: open };
  }
  // Plan 04 C8: a stopped run sequence is answered in worca only (Retry, Skip, Cancel the rest): its text and the link. A
  // growth stop (chat flow C15, `grow`) says its sentence and offers Plan again (and Build anyway for open plans); a stop of
  // a growing sequence's planning run (`planning`) offers no Skip. Told while its build workflow could not take the plans
  // (`noRetry`), it offers only Cancel the rest.
  if (c.type === 'sequence-stop') {
    const verb = c.result ? sequenceVerbWord(c.result.verb, { grow: !!c.grow }) : null;
    if (state !== 'proposed' && verb) return { state, text: `${verb}: ${clip(c.title || '', 120)}`, controls: open };
    if (c.grow) {
      const text = typeof c.text === 'string' && c.text ? clip(c.text, 600) : sequenceStopHead({ title: clip(c.title || '', 120), reason: c.reason, reviewReason: reasonMd(c.reviewReason) });
      const choose = c.noRetry ? NO_RETRY_CHOOSE
        : c.reason === 'open-plans' ? 'Choose in worca: Build anyway, Plan again or Cancel the rest.' : 'Choose in worca: Plan again or Cancel the rest.';
      return { state, text: [`**${text}**`, choose].join('\n'), controls: open };
    }
    const head = `**${sequenceStopHead({ title: clip(c.title || '', 120), reason: c.reason, reviewReason: reasonMd(c.reviewReason) })}**`;
    if (c.planning) return { state, text: [head, c.noRetry ? NO_RETRY_CHOOSE : 'Choose in worca: Retry or Cancel the rest.'].join('\n'), controls: open };
    const lines = [head, sequenceStopLine(c.waiting),
      sequenceStopAlso((Array.isArray(c.alsoSkips) ? c.alsoSkips : []).map((t) => clip(t, 120))), 'Choose in worca: Retry, Skip or Cancel the rest.'];
    return { state, text: lines.filter(Boolean).join('\n'), controls: open };
  }
  if (c.type === 'progress') {
    return { state, text: `**Run** ${clip(c.title || c.label || c.runId || '', 120)}, ${c.status || 'tracking'}`,
      controls: [...(links.run && c.runId ? [{ kind: 'link', label: 'Open run', url: links.run(c.runId) }] : []), ...open] };
  }
  // Every other card (D4 last rows): visible, pending in worca, nothing executable here.
  const label = c.type === 'receipt' ? 'Change applied' : `${c.type} card`;
  const pending = state === 'proposed' ? `, **needs worca**: open it there to review and decide.${open.length ? '' : `\n${NO_LINK_HINT}`}` : `, _${state}_`;
  return { state, text: `**${clip(label, 60)}**${c.note ? `: ${clip(c.note, 200)}` : ''}${pending}`, controls: open };
}

/** One Ask message → ordered parts [{ part, message, cardId?, state? }] (D10). Same input → same parts. */
export function renderMessageParts(msg, { issue, links, fromWorca = false }) {
  const parts = [];
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (msg.role === 'system') {
    // A notice with a lead (S12, "You answered") reads `{lead} · {text}`.
    const notes = (msg.blocks || []).filter((b) => b && b.kind === 'notice' && b.text)
      .map((b) => (typeof b.lead === 'string' && b.lead ? `${b.lead} · ${b.text}` : b.text));
    const t = notes.join('\n') || text;
    if (t) parts.push({ part: 'text:0', message: { title: null, severity: 'info', body: [{ kind: 'markdown', value: `_${t}_` }] } });
    return parts;
  }
  if (msg.role === 'user') {
    if (fromWorca && text) parts.push({ part: 'text:0', message: { title: null, severity: 'info', body: [{ kind: 'markdown', value: `*(from worca)* ${text}` }] } });
    return parts;
  }
  // A stopped reply (the Stop control; turn.mjs finishes it with status 'stopped', often without text) still gets a
  // visible line, so Stop never looks like silence.
  const stopped = msg.status === 'stopped';
  if (text) parts.push({ part: 'text:0', message: { title: null, severity: msg.status === 'error' ? 'error' : 'info', body: [{ kind: 'markdown', value: stopped ? `${text}\n\n_Stopped._` : text }] } });
  else if (msg.status === 'error') parts.push({ part: 'text:0', message: { title: null, severity: 'error', body: [{ kind: 'markdown', value: `_The reply failed${msg.reason ? `: ${clip(msg.reason, 200)}` : ''}._` }] } });
  else if (stopped) parts.push({ part: 'text:0', message: { title: null, severity: 'info', body: [{ kind: 'markdown', value: '_Stopped before any reply._' }] } });
  for (const b of msg.blocks || []) {
    if (!b || b.kind !== 'card') continue;
    const post = renderCardPost(b, { issue, links });
    parts.push({ part: `card:${b.id}`, cardId: b.id, state: post.state,
      message: { title: null, severity: 'info', body: [{ kind: 'markdown', value: post.text }], ...(post.controls.length ? { controls: post.controls } : {}) } });
  }
  return parts;
}
