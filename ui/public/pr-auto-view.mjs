// ui/public/pr-auto-view.mjs
// "Create a PR when a run finishes" in the browser: the New run form's two fields, the run's saved policy the run page's
// route reads (run-head.mjs prStopLine), the Workspace page's setting and the Schedules row. app.js only calls these; the
// logic lives here.

import { PR_OPEN, PR_OPEN_LABELS, prSourceText } from '../../src/shared/pr-auto.mjs';
import { notify, cardAlert } from './feedback.mjs';

const node = (doc, tag, cls, text) => { const el = doc.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
const optionOf = (doc, value, label) => { const el = node(doc, 'option', null, label); el.value = value; return el; };
const jsonOf = async (response) => { try { return await response.json(); } catch { return null; } };

/** "Create a draft PR" for the Schedules details; '' when the request carries none. */
export function prRowText(pr) {
  if (!pr) return '';
  return PR_OPEN_LABELS[pr.open] || '';
}

/** The form's value and its source: the scope's (GET /api/run-defaults `pr`), over which an applied preset's value
 *  (source "run": the preset is the person's own choice) is laid. */
export function prFormState(runDefaults, presetPr = null) {
  const base = runDefaults && runDefaults.pr ? runDefaults.pr : { open: { value: 'none', source: 'default' } };
  const open = presetPr && PR_OPEN.includes(presetPr.open) ? { value: presetPr.open, source: 'run' } : base.open;
  return { open };
}

/** The `pr` a start sends: only the keys the person changed from the prefilled scope value, so the saved source says
 *  truthfully whether the value came from the run or the setting. undefined when nothing changed. */
export function prBodyOf(current, defaults) {
  const base = defaults && defaults.pr ? defaults.pr : null;
  if (!base) return undefined;   // the scope's value is unknown: there is nothing to differ from
  const out = {};
  if (current.open && PR_OPEN.includes(current.open) && current.open !== base.open.value) out.open = current.open;
  return Object.keys(out).length ? out : undefined;
}

// A stored reason is shown as it is.
const reasonOf = (o) => o.reason || '';

/** The outcome the run page's route shows for a saved decision (`prAuto`): the run's own, with its stored reason.
 *  null with no decision or no outcome yet. */
export function prAutoOutcome(prAuto) {
  if (!prAuto) return null;
  const o = prAuto.outcome;
  return o && o.status ? { status: o.status, reason: reasonOf(o) } : null;
}

const KNOWN = new Map();   // `${id}:${status}` -> { at, seq, prAuto }; a terminal answer stays, anything else is asked again after a few seconds
const ASKING = new Map();  // `${id}:${status}` -> the fetch in flight
let ASKS = 0;              // each read's place in line, taken when it is ASKED: `seq` orders a run's answers (`at` is when one landed)
const RECHECK_MS = 4000;
const KNOWN_MAX = 200;
const TERMINAL = ['opened', 'failed', 'skipped'];
const isTerminal = (prAuto) => {
  if (!prAuto) return false;
  const own = prAuto.outcome;
  if (!own || own.final === false) return false;
  return TERMINAL.includes(own.status);
};
const idOf = (key) => key.slice(0, key.lastIndexOf(':'));
/** C5: why a run opens no PR (`prAuto.exempt`, e.g. 'verify'), once any answer for it was fetched, else null. The
 *  exemption is fixed when the run starts, so the status part of the key does not matter. */
export function knownPrExempt(id) {
  if (!id) return null;
  for (const [key, hit] of KNOWN) if (idOf(key) === id && hit.prAuto && hit.prAuto.exempt) return hit.prAuto.exempt;
  return null;
}

/** Run page restyle run 08 (C8): the run's saved decision as last read, whatever the status it was read for: among the
 *  run's answers the one ASKED last (a re-read keeps its key's place in the Map, and an older read can land after a
 *  newer one, so the ask order decides), `null` included (no saved decision); undefined before any answer. A status
 *  change shows the last answer until the new one lands. */
export function knownPrAuto(id) {
  if (!id) return undefined;
  let best = null;
  for (const [key, hit] of KNOWN) if (idOf(key) === id && (!best || hit.seq > best.seq)) best = hit;
  return best ? best.prAuto : undefined;
}

/**
 * C8: read the run's saved decision (GET /api/pipelines/:id/pr-auto) for its status, through the cache: a terminal answer
 * stays, any other is asked again after RECHECK_MS. One fetch per key in flight: a second call while one is out gets the
 * same promise. Resolves the answer (`null`: no saved decision), or undefined when the read failed (the cache keeps what
 * it had).
 * @returns {Promise<object|null|undefined>}
 */
export function loadRunPrAuto(id, status, { fetchFn = (url) => fetch(url), now = () => Date.now() } = {}) {
  if (!id) return Promise.resolve(undefined);
  const key = `${id}:${status || ''}`;
  const hit = KNOWN.get(key);
  if (hit && (isTerminal(hit.prAuto) || now() - hit.at <= RECHECK_MS)) return Promise.resolve(hit.prAuto);
  if (ASKING.has(key)) return ASKING.get(key);
  const seq = ++ASKS;
  const asked = (async () => {
    let data = null;
    try { const r = await fetchFn(`/api/pipelines/${encodeURIComponent(id)}/pr-auto`); data = r.ok ? await jsonOf(r) : null; } catch { data = null; }
    if (!data) return undefined;
    const prAuto = data.prAuto || null;
    KNOWN.set(key, { at: now(), seq, prAuto });
    if (KNOWN.size > KNOWN_MAX) KNOWN.delete(KNOWN.keys().next().value);
    return prAuto;
  })().finally(() => { ASKING.delete(key); });
  ASKING.set(key, asked);
  return asked;
}

/** The Workspace page's row: the workspace's own pr.open, with what applies and from where. */
export async function mountWorkspacePrSetting(host, { workspaceId, fetchFn = (url, options) => fetch(url, options) }) {
  const doc = host.ownerDocument;
  const url = `/api/workspaces/${encodeURIComponent(workspaceId)}/settings`;
  host.classList.add('pd-settings-card', 'wd-pr-setting');
  const paint = (data) => {
    host.replaceChildren();
    const effective = data.effective['pr.open'];
    const row = node(doc, 'div', 'field drow');
    const label = node(doc, 'label', 'drow-label', 'Create a PR when a run finishes');
    const select = node(doc, 'select', 'select');
    select.append(optionOf(doc, '', 'Use team policy / Worca default'), ...PR_OPEN.map((v) => optionOf(doc, v, PR_OPEN_LABELS[v])));
    select.value = data.own['pr.open'] || '';
    const hint = node(doc, 'small', 'hint drow-help', `Now: ${PR_OPEN_LABELS[effective.value]} (${prSourceText(effective.source)})`);
    const save = node(doc, 'button', 'btn btn-primary btn-sm', 'Save'); save.type = 'button';
    row.append(label, node(doc, 'div', 'select-wrap', null), hint);
    row.querySelector('.select-wrap').append(select);
    host.append(node(doc, 'h3', null, 'Pull requests'), row, save);
    save.addEventListener('click', async () => {
      cardAlert(host, null);
      let response; let body;
      try {
        response = await fetchFn(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ 'pr.open': select.value || null }) });
        body = await jsonOf(response);
      } catch (error) { cardAlert(host, { title: 'Not saved', detail: error?.message || 'Worca did not answer.' }); return; }
      if (!response.ok) { cardAlert(host, { title: 'Not saved', detail: body?.error || `The server answered ${response.status}.` }); return; }
      paint(body);
      notify({ tone: 'ok', title: 'Saved', detail: 'New runs of this workspace use it.' }, { doc });
    });
  };
  try {
    const response = await fetchFn(url);
    const data = response.ok ? await jsonOf(response) : null;
    if (data && data.effective) paint(data); else host.hidden = true;
  } catch { host.hidden = true; }
}

/**
 * The New run form's field (#prOpen in new.html). `getTarget()` → { kind: 'project'|'workspace'|'none', projectDir,
 * workspaceId }. refresh() reads the scope's value for the current target and prefills it (a field the person touched
 * keeps their pick until the target changes); body() is the `pr` a start sends; apply(pr) lays a preset over it.
 */
export function createRunPrFields({ doc, getTarget, fetchFn = (url) => fetch(url), onChange = () => {} }) {
  const open = doc.getElementById('prOpen');
  if (!open) return { refresh: async () => {}, body: () => undefined, apply: () => {} };
  const openRow = doc.getElementById('pr-open-row');
  const openSource = doc.getElementById('prOpenSource');
  open.replaceChildren(...PR_OPEN.map((v) => optionOf(doc, v, PR_OPEN_LABELS[v])));
  let defaults = null; let preset = null; let gen = 0; let targetKey = ''; let touched = false;
  const kindOf = () => getTarget().kind;
  const paint = () => {
    const field = prFormState(defaults, preset).open;
    openRow.hidden = kindOf() === 'none' || !defaults;
    if (!touched) open.value = field.value;
    if (openSource) openSource.textContent = open.value !== field.value ? 'This run only' : prSourceText(field.source);
  };
  const refresh = async () => {
    const mine = ++gen;
    const target = getTarget();
    const key = `${target.kind}|${target.projectDir || ''}|${target.workspaceId || ''}`;
    if (key !== targetKey) { targetKey = key; touched = false; }
    let data = null;
    const known = target.kind === 'workspace' ? target.workspaceId : target.kind === 'project' ? target.projectDir : '';
    if (known) {
      const query = target.kind === 'workspace' ? `workspaceId=${encodeURIComponent(target.workspaceId || '')}` : `projectDir=${encodeURIComponent(target.projectDir || '')}`;
      try { const r = await fetchFn(`/api/run-defaults?${query}`); data = r.ok ? await jsonOf(r) : null; } catch { data = null; }
    }
    if (mine !== gen) return;
    defaults = data && data.pr ? data : null;
    paint();
  };
  open.addEventListener('change', () => { touched = true; paint(); onChange(); });
  return {
    refresh,
    body: () => {
      if (defaults) return prBodyOf({ open: open.value }, defaults);
      if (!preset || kindOf() === 'none') return undefined;
      return PR_OPEN.includes(preset.open) ? { open: preset.open } : undefined;
    },
    apply(pr) { preset = pr && typeof pr === 'object' ? pr : null; touched = false; paint(); },
  };
}
