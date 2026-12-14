// src/core/ask/widget-tools.mjs
// The chat's widget tools (plan 01 C8, README S7, docs/chat.md "Widgets beside the chat"), a tool family tools.mjs adds
// to its own (deps.toolFamilies), as security-tools.mjs is:
//   set_widgets   sets the chat's whole list of widgets; a wrong call is refused whole, every fault named
//   get_widgets   reads them back as the person sees them, live values filled in
// No imports: the store, the checker and the readers come in through deps.chatWidgets (widget-deps.mjs), present only
// with WORCA_ASK_WIDGETS=1 and a thread. A refusal is an ordinary result ({ ok: false, errors }), as propose_run's is.

/** The descriptions (plan 01 C8, exact). */
const SET_WIDGETS_DESCRIPTION = "Keep a few small cards (widgets) beside this chat, in the Worca app: a checklist, a list of files, a run's progress. One call sets the whole column: send every widget to keep, at most 6; a widget you leave out is removed. An entry that is only { \"id\": … } keeps that widget exactly as it is, so to change one widget send it whole and the others by id. A widget is { id, title, rows }: id is yours and stays the same (lower-case letters, digits and -, starting with a letter, at most 32 characters); title at most 40 characters; at most 12 rows. A row is written or bound. Written: { label (at most 80), state?: done | wait | ask | failed, value? (at most 24, shown at the right), open?: { artifact: { run, path } } | { attachment: <attachment id> } }; write a row only if it changes when you speak. Bound: { bind: { run | steps | files: <8-hex run id> } } or { bind: { group: <run sequence id>, each?: true } }, with an optional label beside run or group; the app fills it from live data and keeps it current. Up to 2 buttons: { id, label (at most 28), propose: { tool: propose_run | propose_run_sequence, input } }, input exactly what that tool takes. The proposal is checked now; a press starts it when you wrote the button in a reply to the person's own message, and posts its card otherwise, or when it carries confirm. Text is plain, on one line. A call is all or nothing: { ok: false, errors } lists every fault to fix before you send again; { ok: true, rev, changed, shown, hidden } says what is stored. hidden lists ids the person hid: they stay hidden; name an id in show only when the person asked in their message to see it again. Widgets show in the Worca app only, never in a chat app.";
const GET_WIDGETS_DESCRIPTION = "Read this chat's widgets as the person sees them now: rev; each widget in column order with its record, whether the person folded it, each button and its state (ready, waiting, starting, scheduled), and shown: the sub-line and the rows as drawn, with live values filled in; and hidden, the ids the person hid. Read it before you change widgets another turn or agent may have written.";

/**
 * @param {{deps: object, SCHEMA: object, str: (v:any) => string, AskToolError: typeof Error}} h  tools.mjs's helpers
 * @returns {{defs: object[], handlers: Record<string, Function>}}
 */
export function chatWidgetsToolFamily({ deps, SCHEMA, AskToolError }) {
  const cw = deps && deps.chatWidgets && typeof deps.chatWidgets === 'object' ? deps.chatWidgets : null;
  if (!cw) return { defs: [], handlers: {} };
  const defs = [
    { name: 'set_widgets', description: SET_WIDGETS_DESCRIPTION,
      inputSchema: SCHEMA.obj({ widgets: { type: 'array', items: { type: 'object', additionalProperties: true } },
        show: { type: 'array', items: { type: 'string' } } }, ['widgets']) },
    { name: 'get_widgets', description: GET_WIDGETS_DESCRIPTION, inputSchema: SCHEMA.obj({}) },
  ];
  const gone = (tool, err) => {
    if (err && err.code === 'NO_THREAD') throw new AskToolError(`${tool}: this chat is gone`);
    throw err;
  };
  const handlers = {
    async set_widgets(input) {
      try { return await cw.set(input, { turnOrigin: deps.turnOrigin }); } catch (err) { return gone('set_widgets', err); }
    },
    async get_widgets() {
      try { return await cw.get(); } catch (err) { return gone('get_widgets', err); }
    },
  };
  return { defs, handlers };
}
