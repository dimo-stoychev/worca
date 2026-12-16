// src/core/ask/widget-deps.mjs
// The real deps of the chat's widget tools (widget-tools.mjs; plan 01 C8, README S7). Present only when this turn's
// env carries WORCA_ASK_WIDGETS=1 (the server decides once per turn, D3: every chat but the workflow editor's) and
// there is a thread. The tool child runs them in classic mode; the server runs them under agent isolation (the relay).
// Every write goes through the widget store (src/core/chat-widgets/store.mjs), the one owner of the column; this module
// holds no SQL.
import { checkWidgetInput, widgetError } from '../../shared/chat-widgets/check.mjs';
import { widgetView } from '../../shared/chat-widgets/view.mjs';
import { checkWidgetTargets } from '../chat-widgets/targets.mjs';
import { widgetTargetReaders } from '../chat-widgets/readers.mjs';
import { readWidgetDoc, writeWidgetList } from '../chat-widgets/store.mjs';
import { loadServerFacts } from '../chat-widgets/server-facts.mjs';
import { chatWidgetsToolFamily } from './widget-tools.mjs';

const THREAD_ID_RE = /^ask_[0-9a-f]{8}$/;

/** What the checker may keep by id: the shown records, and per hidden entry its record or a placeholder. */
function storedOf(doc) {
  return [...doc.widgets, ...doc.hidden.map((h) => h.was || { id: h.id, title: h.title, rows: [], buttons: [] })];
}

/**
 * set_widgets: check the whole call, then what it binds and opens, then store it.
 * @returns {Promise<{ ok: true, rev, changed, shown, hidden } | { ok: false, errors }>}
 */
async function setWidgets(threadId, readers, input, { turnOrigin } = {}) {
  const doc = readWidgetDoc(threadId);
  const checked = checkWidgetInput(input, { stored: storedOf(doc) });
  const errors = checked.ok ? [] : [...checked.errors];
  const show = input && typeof input === 'object' && Array.isArray(input.show) ? input.show : [];
  // Only the person brings back a widget they hid (W41): never a turn an event started.
  if (show.length && turnOrigin !== 'person') errors.push(widgetError('show_not_asked'));
  if (errors.length) return { ok: false, errors };
  const whole = new Set(checked.whole);
  const targetErrors = await checkWidgetTargets(threadId, checked.widgets.filter((w) => whole.has(w.id)), readers, { stored: doc.widgets });
  if (targetErrors.length) return { ok: false, errors: targetErrors };
  // Who wrote each widget sent whole (chat flow C11): the person's turn, or an event's. An id-only entry is resolved
  // again inside the store's transaction (`keep`): the record read above can be stale by now.
  const keep = checked.widgets.map((w) => w.id).filter((id) => !whole.has(id));
  const r = writeWidgetList(threadId, checked.widgets, { show: checked.show, whole: checked.whole, keep, origin: turnOrigin === 'person' ? 'person' : 'event' });
  return { ok: true, rev: r.doc.rev, changed: r.changed, shown: r.doc.widgets.map((w) => w.id), hidden: r.hidden };
}

/** get_widgets: the column as the person sees it, live values filled in from the server's facts. */
async function getWidgets(threadId) {
  const doc = readWidgetDoc(threadId);
  const facts = await loadServerFacts(doc.widgets);
  const folded = new Set(doc.folded);
  return {
    rev: doc.rev,
    hidden: doc.hidden.map((h) => h.id),
    widgets: doc.widgets.map((w) => {
      const v = widgetView(w, facts, { holds: doc.holds, folded: folded.has(w.id) });
      const stateOf = new Map(v.buttons.map((b) => [b.id, b.state]));
      return {
        id: w.id, title: w.title, folded: folded.has(w.id), rows: Array.isArray(w.rows) ? w.rows : [],
        shown: { sub: v.sub, rows: v.rows, more: v.more },
        buttons: (Array.isArray(w.buttons) ? w.buttons : []).map((b) => ({ id: b.id, label: b.label, propose: b.propose, state: stateOf.get(b.id) || 'ready' })),
      };
    }),
  };
}

/**
 * @param {{ threadId: string|null, env?: object, viewer?: string|null }} opts
 * @returns {object}  {} when the switch is off or there is no thread; else the family and its deps
 */
export function defaultWidgetDeps({ threadId, env = process.env, viewer = null } = {}) {
  if (!env || env.WORCA_ASK_WIDGETS !== '1' || typeof threadId !== 'string' || !THREAD_ID_RE.test(threadId)) return {};
  const readers = widgetTargetReaders({ viewer });
  return {
    toolFamilies: [chatWidgetsToolFamily],
    chatWidgets: {
      set: (input, opts = {}) => setWidgets(threadId, readers, input, opts),
      get: () => getWidgets(threadId),
    },
  };
}
