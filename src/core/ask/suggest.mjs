// src/core/ask/suggest.mjs
// Ask Worca's next-prompt suggestion: after a finished reply, one cheap, tool-less, out-of-turn call writes the
// short prompt the user is likely to send next (the composer shows it as ghost text). Live-only: never stored.
// One call per thread at a time — a newer one, or a new turn on the thread, aborts the older one.
import { auxTextCall, modelReady } from '../title.mjs';
import { resolveJobModel } from '../model-roles.mjs';
import { chatDescriptor } from '../engines/chat.mjs';
import { CHAT_MODEL } from '../engines/chat-descriptor.mjs';

export const SUGGESTION_TIMEOUT_MS = 30_000;
/** Codex's suggestion model: the cheapest priced gpt-5.6 model (list-prices.mjs; its chat descriptor's). */
export const CODEX_SUGGESTION_MODEL = chatDescriptor('codex').suggestionModel;
const MAX_LEN = 80;
const MAX_WORDS = 12;

const SYSTEM = [
  "You suggest the user's NEXT message in a chat with Worca's assistant.",
  'Output ONE short prompt the user is likely to send next, written as the user speaking to the assistant,',
  "2-8 words, on a single line, no quotes, no markdown, no trailing period (e.g. 'Start the run', 'Open a PR', 'Show the failing test').",
  'It must follow from the last exchange. If no follow-up is clearly useful, output NONE.',
  'Never explain, never apologize, never ask the user a question about the task itself.',
].join(' ');

let refusalWarned = false;
/** The suggestion model (model-jobs.mjs `chatSuggestion`): the Quick jobs role, else Worca's Quick default on Claude
 *  Code and Codex — never the chat's own, possibly expensive, model there (no run model). An engine with no Worca
 *  default takes its chat descriptor's model as the floor (Copilot: an included model, no premium request on a paid
 *  plan; Gemini CLI, Goose, OpenCode, Qwen Code: the chat's own model). On Claude a pick that is not ready (a bridged
 *  entry signed out) gives null: no suggestion. A refusal gives null and one console warning per process. The call runs
 *  locked down like the chat, with no MCP server (title.mjs auxTextCall). `deps` (roles, owners, claudeAuth) are test seams. */
export function suggestionModel(engine, { ready = modelReady, chatModel = null, ...deps } = {}) {
  const e = engine || 'claude';
  const d = e === 'claude' ? null : chatDescriptor(e)?.suggestionModel ?? null;
  const floor = d === CHAT_MODEL ? (typeof chatModel === 'string' && chatModel ? chatModel : null) : d;
  let p;
  try { p = resolveJobModel('chatSuggestion', { ...deps, engine: e, floor }); } catch { return null; }
  if (p.refusal) {
    if (!refusalWarned) { refusalWarned = true; console.warn(`[worca] chat suggestions are off: ${p.refusal.message}`); }
    return null;
  }
  if (!p.model) return null;
  if (e === 'claude') { try { if (!ready(p.model)) return null; } catch { return null; } }
  return p.model;
}

const REFUSAL_RE = /^(?:none\b|n\/a\b|i(?:['’](?:m|d|ll|ve))?\s|sorry\b|apolog|unfortunately\b|as an ai\b)/i;

/** Raw model output → one short single-line prompt, or '' (pure, exported for tests). */
export function sanitizeSuggestion(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let t = raw.replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, ''));   // drop fence markers
  t = t.split(/\r?\n/).map((l) => l.trim()).find((l) => l) || '';          // first non-empty line
  t = t.replace(/^(?:suggestion|next(?: prompt)?|prompt|user)\s*[:\-]\s*/i, '');   // strip a "Suggestion:" label
  t = t.replace(/^["'“”`]+|["'“”`]+$/g, '').trim();                        // strip wrapping quotes/backticks
  t = t.replace(/\s+/g, ' ').replace(/\.+$/, '').trim();                   // collapse ws, drop trailing dots
  if (!t || REFUSAL_RE.test(t) || t.split(' ').length > MAX_WORDS) return '';
  if (t.length > MAX_LEN) {
    // Cut at a word boundary, like sanitizeTitle.
    const cut = t.slice(0, MAX_LEN + 1);
    const sp = cut.lastIndexOf(' ');
    t = (sp >= 20 ? cut.slice(0, sp) : t.slice(0, MAX_LEN)).replace(/[\s,;:–—-]+$/, '');
  }
  return t;
}

/** The call's prompt: the last exchange, both sides clipped (the reply's tail is what the next step follows). */
export function suggestionPrompt(userText, replyText) {
  const user = String(userText || '').trim().slice(0, 2000);
  const reply = String(replyText || '').trim();
  const tail = reply.length > 4000 ? reply.slice(-4000) : reply;
  return `The user wrote:\n${user || '(nothing)'}\n\nThe assistant replied:\n${tail}\n\nWrite the user's next message.`;
}

/**
 * One suggestion. Never throws: '' on an empty reply, no model, a failure, an abort or a refusal.
 * opts: the aux-call options (cwd, signal, onCost, permissionMode, tools…), plus `model` (required),
 * `engine` ('codex' | anything else = Claude) and `onError(err)` — called once for a failure that is not an abort.
 * @returns {Promise<string>}
 */
export async function generateSuggestion({ userText, replyText }, opts = {}) {
  if (!String(replyText || '').trim() || !opts.model) return '';
  try {
    const out = await auxTextCall({
      systemPrompt: SYSTEM,
      prompt: suggestionPrompt(userText, replyText),
      model: opts.model,
      engine: opts.engine && opts.engine !== 'claude' ? opts.engine : null,
    }, opts);
    return sanitizeSuggestion(out);
  } catch (err) {
    if (err?.name !== 'AbortError' && typeof opts.onError === 'function') { try { opts.onError(err); } catch { /* a log sink never fails */ } }
    return '';
  }
}

// ---- one in-flight suggestion per thread --------------------------------------------------------------------
const pending = new Map();   // threadId → AbortController

/** Start a suggestion for `threadId`: aborts the thread's older one. */
export function claimSuggestion(threadId) {
  cancelSuggestion(threadId);
  const c = new AbortController();
  pending.set(threadId, c);
  return c;
}
/** A finished call lets go of its slot (only its own: a newer claim may own it already). */
export function releaseSuggestion(threadId, c) {
  if (pending.get(threadId) === c) pending.delete(threadId);
}
/** A new turn on the thread (or its deletion): the suggestion being written is stale. */
export function cancelSuggestion(threadId) {
  const c = pending.get(threadId);
  if (!c) return;
  pending.delete(threadId);
  try { c.abort(); } catch { /* already aborted */ }
}
