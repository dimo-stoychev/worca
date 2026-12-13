// src/shared/chat-widgets/check.mjs
// The widget record (README S3) and the first layer of its checker (S5): the
// record's shape, limits and words. Pure: no imports, safe in the browser.
// Whether a run, a file, an attachment or a sequence exists is the server's
// second layer (src/core/chat-widgets/targets.mjs); ids of those are not
// checked for form here (plan 01 D5).

export const CHAT_WIDGET_LIMITS = Object.freeze({ widgets: 6, rows: 12, buttons: 2, shownRows: 12,
  id: 32, title: 40, label: 80, value: 24, buttonLabel: 28, proposalChars: 4000 });
export const WIDGET_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
export const ROW_STATES = Object.freeze(['done', 'wait', 'ask', 'failed']);
export const BUTTON_TOOLS = Object.freeze(['propose_run', 'propose_run_sequence']);
export const BIND_NAMES = Object.freeze(['run', 'steps', 'files', 'group']);

// Plan 01 C2, word for word. `{…}` is filled from the vars.
const TEXTS = Object.freeze({
  bad_call: 'Send { "widgets": [ … ] }: a list of at most 6 widgets, each an object, and "show" only as a list of widget ids.',
  too_many_widgets: 'The column holds 6 widgets and you sent {n}. Nothing was changed. Drop one or merge two, then send the list again.',
  duplicate_id: 'Two widgets have the id "{id}". Give each its own id.',
  bad_id: '"{id}" is not a widget id. Use lower-case letters, digits and "-", start with a letter, at most 32 characters.',
  nothing_to_keep: 'There is no widget "{id}" to keep. Send it whole: a title and its rows.',
  bad_title: 'The widget "{id}" needs a title of 1 to 40 characters.',
  too_many_rows: 'The widget "{id}" has {n} rows. A widget holds 12. Keep the rows that matter, or bind one row to the run so the app fills it.',
  too_many_buttons: 'The widget "{id}" has {n} buttons. A widget holds 2.',
  empty: 'The widget "{id}" has no rows and no button. Add rows or leave it out.',
  decoration: 'The widget "{id}" is one plain row with no button. Say it in your message instead.',
  unknown_key: '{where} has a key the widget does not know: "{key}".',
  bad_row: 'Row {n} of "{id}" must be written (label) or bound (bind), not both and not neither.',
  bad_label: 'Row {n} of "{id}" needs a label of 1 to 80 characters on one line.',
  bad_state: 'Row {n} of "{id}" has the state "{state}". A written row can be done, wait, ask or failed. For live progress, bind the row to the run.',
  bad_value: 'The value of row {n} of "{id}" must be 1 to 24 characters, on a written row.',
  bad_open: 'Row {n} of "{id}" can open a run\'s file (artifact) or a file of this chat (attachment).',
  open_missing: 'Row {n} of "{id}" opens a file that is not there: run {run} has no file "{path}".',
  open_missing_attachment: 'Row {n} of "{id}" opens a file that is not there: this chat has no attachment "{attachment}".',
  bad_bind: 'Row {n} of "{id}" must be bound to one of run, steps, files or group. "each" goes with group; a label goes with run or group.',
  bind_missing: 'Row {n} of "{id}" is bound to {kind} {target}, which does not exist or is not in this chat\'s reach.',
  bad_button: 'The button "{bid}" of "{id}" needs an id, a label of 1 to 28 characters, and a proposal by propose_run or propose_run_sequence.',
  proposal_too_long: 'The proposal on the button "{bid}" is too long ({n} characters; the limit is 4,000). Point at a file with plan instead of pasting text.',
  proposal_refused: 'The button "{bid}" of "{id}" carries a proposal that does not hold: {reason}',
  show_not_asked: 'Only the person can bring back a widget they hid. Do it when they ask for it in a message.',
  // Chat flow C11: what a widget is about, so the column docks it in that run's group.
  bad_about: 'The widget "{id}" can be about one run ({ "run": id }) or one run sequence ({ "group": id }).',
  about_missing: 'The widget "{id}" is about a run or a run sequence this chat cannot reach.',
  // Chat flow C20: a written row's picture.
  bad_piece: 'Row {n} of "{id}" has a piece that does not hold: cells is 1 to 24 of done, work, wait, failed; ring is { done, total }; changes is { added, removed, files }; clock is { since } or { until } with a time.',
});

const ROW_CODES = new Set(['bad_row', 'bad_label', 'bad_state', 'bad_value', 'bad_open', 'open_missing', 'bad_bind',
  'bind_missing', 'bad_piece']);

const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function reasonText(reason) {
  const text = (Array.isArray(reason) ? reason.map(String).join('; ') : String(reason ?? '')).trim();
  return text.endsWith('.') ? text : `${text}.`;
}

/**
 * One refusal: its code, its message filled in, and where it is.
 * `vars.widget`, `vars.row`, `vars.button` name the place when the message's
 * own vars do not (an `unknown_key`); else `id` is the widget, `n` the row
 * (row codes only: elsewhere `n` is a count) and `bid` the button.
 * @returns {{ code: string, message: string, widget?: string, row?: number, button?: string }}
 */
export function widgetError(code, vars = {}) {
  const v = { ...vars };
  let text = TEXTS[code];
  if (code === 'open_missing' && v.attachment !== undefined) text = TEXTS.open_missing_attachment;
  if (code === 'proposal_too_long') v.n = thousands(v.n);
  if (code === 'proposal_refused') v.reason = reasonText(v.reason);
  const message = String(text ?? code).replace(/\{([a-z]+)\}/g, (m, k) => (v[k] === undefined ? m : String(v[k])));
  const out = { code, message };
  const widget = vars.widget ?? vars.id;
  const row = vars.row ?? (ROW_CODES.has(code) ? vars.n : undefined);
  const button = vars.button ?? vars.bid;
  if (widget !== undefined) out.widget = widget;
  if (row !== undefined) out.row = row;
  if (button !== undefined) out.button = button;
  return out;
}

// "One line": no control character, no line or paragraph separator. Written
// with escapes on purpose (a raw U+2028 in a regex literal is a SyntaxError).
const NOT_ONE_LINE = /[\u0000-\u001f\u007f\u2028\u2029]/;
const WIDGET_KEYS = Object.freeze(['id', 'title', 'rows', 'buttons', 'about']);
/** Chat flow C20: the pictures a written row may carry, one at most; only `cells` goes with a value. */
export const PIECE_KEYS = Object.freeze(['cells', 'ring', 'changes', 'clock']);
export const CELL_STATES = Object.freeze(['done', 'work', 'wait', 'failed']);
const WRITTEN_KEYS = Object.freeze(['label', 'state', 'value', 'open', ...PIECE_KEYS]);
const BOUND_KEYS = Object.freeze(['bind', 'label']);
const BUTTON_KEYS = Object.freeze(['id', 'label', 'propose']);
const PROPOSE_KEYS = Object.freeze(['tool', 'input']);
const PATH_MAX = 512;
const BIND_ID_MAX = 64;
const CELLS_MAX = 24;
const RING_MAX = 9999;
/** An ISO 8601 date and time with its zone: a clock's time means the same on the server and in every browser. */
const ISO_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

const isPlain = (v) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const trimmed = (v) => (typeof v === 'string' ? v.trim() : v);
/** A trimmed string of 1 to `max` characters on one line, or null. */
const lineOf = (v, max) => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length >= 1 && s.length <= max && !NOT_ONE_LINE.test(s) ? s : null;
};
const shownId = (v) => (typeof v === 'string' ? v.trim() : '');
const nonEmpty = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

function checkOpen(open) {
  if (!isPlain(open)) return null;
  const keys = Object.keys(open);
  if (keys.length !== 1) return null;
  if (keys[0] === 'attachment') {
    const attachment = nonEmpty(open.attachment);
    return attachment ? { attachment } : null;
  }
  if (keys[0] !== 'artifact') return null;
  const a = open.artifact;
  if (!isPlain(a) || Object.keys(a).length !== 2 || !has(a, 'run') || !has(a, 'path')) return null;
  const run = nonEmpty(a.run);
  const path = typeof a.path === 'string' ? a.path.trim() : '';
  const relative = path.length >= 1 && path.length <= PATH_MAX && !/^[\\/]/.test(path) && !/^[A-Za-z]:/.test(path)
    && !path.split(/[\\/]/).includes('..');
  return run && relative ? { artifact: { run, path } } : null;
}

const count = (v) => Number.isSafeInteger(v) && v >= 0;
/** True when a plain object holds `need` and nothing outside `need` and `may`. */
const keysOk = (o, need, may = []) => isPlain(o) && need.every((k) => has(o, k))
  && Object.keys(o).every((k) => need.includes(k) || may.includes(k));

/**
 * One piece (chat flow C20), canonical: `cells` trimmed, `ring` and `changes` in key order, a clock's time as one ISO
 * form. Null when it does not hold.
 */
function checkPiece(key, v) {
  if (key === 'cells') {
    if (!Array.isArray(v) || v.length < 1 || v.length > CELLS_MAX) return null;
    const cells = v.map(trimmed);
    return cells.every((c) => CELL_STATES.includes(c)) ? cells : null;
  }
  if (key === 'ring') {
    if (!keysOk(v, ['done', 'total'])) return null;
    const { done, total } = v;
    return count(done) && count(total) && total >= 1 && total <= RING_MAX && done <= total ? { done, total } : null;
  }
  if (key === 'changes') {
    if (!keysOk(v, ['added', 'removed'], ['files']) || !count(v.added) || !count(v.removed)) return null;
    if (v.files === undefined) return { added: v.added, removed: v.removed };
    return count(v.files) ? { added: v.added, removed: v.removed, files: v.files } : null;
  }
  if (!isPlain(v) || Object.keys(v).length !== 1) return null;
  const [side] = Object.keys(v);
  const time = trimmed(v[side]);
  if ((side !== 'since' && side !== 'until') || typeof time !== 'string' || !ISO_TIME_RE.test(time)) return null;
  const ms = Date.parse(time);
  return Number.isFinite(ms) ? { [side]: new Date(ms).toISOString() } : null;
}

function checkBind(bind, label) {
  if (!isPlain(bind)) return null;
  const keys = Object.keys(bind);
  const names = keys.filter((k) => BIND_NAMES.includes(k));
  if (names.length !== 1 || keys.some((k) => k !== 'each' && !BIND_NAMES.includes(k))) return null;
  const name = names[0];
  const target = typeof bind[name] === 'string' ? bind[name].trim() : '';
  if (!target || target.length > BIND_ID_MAX) return null;
  const each = has(bind, 'each');
  if (each && (name !== 'group' || bind.each !== true)) return null;
  if (label !== undefined && !(name === 'run' || (name === 'group' && !each))) return null;
  return each ? { [name]: target, each: true } : { [name]: target };
}

function checkRow(row, n, id, errors) {
  const at = { n, id };
  // A row with bind is bound (its label, if any, is checked by the bound rules, S3 W7);
  // else a row with label is written; else it is neither.
  if (!isPlain(row) || (!has(row, 'label') && !has(row, 'bind'))) {
    errors.push(widgetError('bad_row', at));
    return null;
  }
  const where = `Row ${n} of "${id}"`;
  let ok = true;
  const fail = (code, vars = at) => { ok = false; errors.push(widgetError(code, vars)); };
  if (has(row, 'bind')) {
    for (const key of Object.keys(row)) {
      if (key === 'value') fail('bad_value');
      else if (!BOUND_KEYS.includes(key)) fail('unknown_key', { where, key, widget: id, row: n });
    }
    const bind = checkBind(row.bind, row.label);
    if (!bind) fail('bad_bind');
    const label = row.label === undefined ? undefined : lineOf(row.label, CHAT_WIDGET_LIMITS.label);
    if (label === null) fail('bad_label');
    if (!ok) return null;
    return label === undefined ? { bind } : { bind, label };
  }
  for (const key of Object.keys(row)) {
    if (!WRITTEN_KEYS.includes(key)) fail('unknown_key', { where, key, widget: id, row: n });
  }
  const out = { label: lineOf(row.label, CHAT_WIDGET_LIMITS.label) };
  if (out.label === null) fail('bad_label');
  if (row.state !== undefined) {
    out.state = trimmed(row.state);
    if (!ROW_STATES.includes(out.state)) fail('bad_state', { ...at, state: typeof out.state === 'string' ? out.state : typeof out.state });
  }
  if (row.value !== undefined) {
    out.value = lineOf(row.value, CHAT_WIDGET_LIMITS.value);
    if (out.value === null) fail('bad_value');
  }
  if (row.open !== undefined) {
    out.open = checkOpen(row.open);
    if (!out.open) fail('bad_open');
  }
  // Chat flow C20: at most one piece, last; a value goes only with cells.
  const pieces = PIECE_KEYS.filter((k) => row[k] !== undefined);
  if (pieces.length > 1) fail('bad_piece');
  else if (pieces.length === 1) {
    const [key] = pieces;
    if (key !== 'cells' && row.value !== undefined) fail('bad_value');
    out[key] = checkPiece(key, row[key]);
    if (out[key] === null) fail('bad_piece');
  }
  return ok ? out : null;
}

function checkButton(button, k, id, seen, errors) {
  const usable = isPlain(button) && typeof button.id === 'string' && WIDGET_ID_RE.test(button.id.trim());
  const bid = usable ? button.id.trim() : `#${k}`;
  const at = { bid, id };
  if (!isPlain(button)) {
    errors.push(widgetError('bad_button', at));
    return null;
  }
  let ok = true;
  const where = `The button "${bid}" of "${id}"`;
  for (const key of Object.keys(button)) {
    if (!BUTTON_KEYS.includes(key)) { ok = false; errors.push(widgetError('unknown_key', { where, key, widget: id, button: bid })); }
  }
  const propose = button.propose;
  if (isPlain(propose)) {
    for (const key of Object.keys(propose)) {
      if (!PROPOSE_KEYS.includes(key)) { ok = false; errors.push(widgetError('unknown_key', { where, key, widget: id, button: bid })); }
    }
  }
  const label = lineOf(button.label, CHAT_WIDGET_LIMITS.buttonLabel);
  const tool = isPlain(propose) ? trimmed(propose.tool) : undefined;
  const input = isPlain(propose) ? propose.input : undefined;
  const unique = usable && !seen.has(bid);
  if (usable) seen.add(bid);
  if (!unique || label === null || !BUTTON_TOOLS.includes(tool) || !isPlain(input)) {
    errors.push(widgetError('bad_button', at));
    return null;
  }
  let length;
  try { length = JSON.stringify(input).length; } catch { length = null; }
  if (length === null) {
    errors.push(widgetError('bad_button', at));
    return null;
  }
  if (length > CHAT_WIDGET_LIMITS.proposalChars) {
    errors.push(widgetError('proposal_too_long', { bid, n: length, id }));
    return null;
  }
  return ok ? { id: bid, label, propose: { tool, input } } : null;
}

/** `{ run: id }` or `{ group: id }` (chat flow C11), the id trimmed; null for any other shape. */
function checkAbout(about) {
  if (!isPlain(about)) return null;
  const keys = Object.keys(about);
  if (keys.length !== 1 || (keys[0] !== 'run' && keys[0] !== 'group')) return null;
  const id = typeof about[keys[0]] === 'string' ? about[keys[0]].trim() : '';
  return id && id.length <= BIND_ID_MAX ? { [keys[0]]: id } : null;
}

function checkWhole(entry, errors) {
  const id = shownId(entry.id);
  for (const key of Object.keys(entry)) {
    if (!WIDGET_KEYS.includes(key)) errors.push(widgetError('unknown_key', { where: `The widget "${id}"`, key, widget: id }));
  }
  if (!WIDGET_ID_RE.test(id) || typeof entry.id !== 'string') errors.push(widgetError('bad_id', { id }));
  const title = lineOf(entry.title, CHAT_WIDGET_LIMITS.title);
  if (title === null) errors.push(widgetError('bad_title', { id }));
  const rows = entry.rows === undefined ? [] : entry.rows;
  const buttons = entry.buttons === undefined ? [] : entry.buttons;
  if (Array.isArray(rows) && rows.length > CHAT_WIDGET_LIMITS.rows) errors.push(widgetError('too_many_rows', { id, n: rows.length }));
  if (Array.isArray(buttons) && buttons.length > CHAT_WIDGET_LIMITS.buttons) {
    errors.push(widgetError('too_many_buttons', { id, n: buttons.length }));
  }
  if (Array.isArray(rows) && Array.isArray(buttons)) {
    if (rows.length === 0 && buttons.length === 0) errors.push(widgetError('empty', { id }));
    // A row with a picture (chat flow C20) is more than a line.
    const plainLine = rows.length === 1 && isPlain(rows[0]) && has(rows[0], 'label') && !has(rows[0], 'bind')
      && !PIECE_KEYS.some((k) => has(rows[0], k));
    if (plainLine && buttons.length === 0) errors.push(widgetError('decoration', { id }));
  }
  const outRows = Array.isArray(rows) ? rows.map((row, i) => checkRow(row, i + 1, id, errors))
    : (errors.push(widgetError('bad_row', { n: 1, id })), []);
  const seen = new Set();
  const outButtons = Array.isArray(buttons) ? buttons.map((b, i) => checkButton(b, i + 1, id, seen, errors))
    : (errors.push(widgetError('bad_button', { bid: '#1', id })), []);
  if (!has(entry, 'about')) return { id, title, rows: outRows, buttons: outButtons };
  const about = checkAbout(entry.about);
  if (!about) errors.push(widgetError('bad_about', { id }));
  return { id, title, rows: outRows, buttons: outButtons, about };
}

/**
 * The first layer of the checker (S5): the call's shape and every record's.
 * Never throws; lists every fault. An entry with only an id keeps the stored
 * record with that id (not checked again). Every string is trimmed; records
 * come back canonical (keys in one order, `rows` and `buttons` always lists).
 * @param {unknown} input  `{ widgets, show? }` as the tool got it
 * @param {{ stored?: object[] }} [opts]  the stored records, and `{ id, title }` for each hidden id
 * @returns {{ ok: true, widgets: object[], show: string[], whole: string[] }
 *   | { ok: false, errors: ReturnType<typeof widgetError>[] }}
 */
export function checkWidgetInput(input, { stored = [] } = {}) {
  const errors = [];
  let badCall = false;
  const call = () => { if (!badCall) { badCall = true; errors.push(widgetError('bad_call')); } };
  if (!isPlain(input)) {
    call();
    return { ok: false, errors };
  }
  for (const key of Object.keys(input)) {
    if (key !== 'widgets' && key !== 'show') errors.push(widgetError('unknown_key', { where: 'The call', key }));
  }
  let show = [];
  if (input.show !== undefined) {
    if (Array.isArray(input.show) && input.show.every((s) => typeof s === 'string')) show = input.show.map((s) => s.trim());
    else call();
  }
  if (!Array.isArray(input.widgets)) {
    call();
    return { ok: false, errors };
  }
  const entries = input.widgets;
  if (entries.some((e) => !isPlain(e))) call();
  if (entries.length > CHAT_WIDGET_LIMITS.widgets) errors.push(widgetError('too_many_widgets', { n: entries.length }));
  const kept = Array.isArray(stored) ? stored.filter(isPlain) : [];
  const idOnly = (e) => isPlain(e) && Object.keys(e).length === 1 && has(e, 'id');
  const resolved = new Map();
  entries.forEach((e, i) => {
    if (!idOnly(e)) return;
    const id = shownId(e.id);
    const record = typeof e.id === 'string' ? kept.find((r) => r.id === id) : undefined;
    if (!record || show.includes(id)) errors.push(widgetError('nothing_to_keep', { id }));
    else resolved.set(i, record);
  });
  const counts = new Map();
  for (const e of entries) {
    if (isPlain(e) && typeof e.id === 'string') counts.set(e.id.trim(), (counts.get(e.id.trim()) || 0) + 1);
  }
  for (const [id, count] of counts) if (count > 1) errors.push(widgetError('duplicate_id', { id }));
  const widgets = [];
  const whole = [];
  entries.forEach((e, i) => {
    if (!isPlain(e)) return;
    if (idOnly(e)) { widgets.push(resolved.get(i)); return; }
    widgets.push(checkWhole(e, errors));
    whole.push(shownId(e.id));
  });
  if (errors.length) return { ok: false, errors };
  return { ok: true, widgets, show, whole };
}
