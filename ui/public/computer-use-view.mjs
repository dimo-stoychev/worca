// ui/public/computer-use-view.mjs — the run page's Computer use surfaces (docs/computer-use.md): the panel that shows
// on every tab (state, review countdown, takeover / hand back), the Computer use tab's action list, the red "Stop all"
// chip, and the Settings section. Data: the `cu` WebSocket frames (app.js keeps `r.computerUse` = the last snapshot and
// `r.cuRecords` = the last records) and GET/POST /api/runs/:id/computer-use/*. Self-contained: no app.js import; the
// page passes `post(url, body) → {ok, status, data}` and `confirm(message) → Promise<boolean>`.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

import { REALTIME_PROVIDERS } from '../../src/shared/computer-use/protocol.mjs';
import { cuTakeoverAllowed, unattendedPanelLine } from '../../src/shared/computer-use/sandbox.mjs';

export const CU_REAL_DESKTOP_CONFIRM = 'The computer-use runtime runs natively on this Mac and is not sandboxed. An agent will see your screen and move your mouse and keyboard. Video, images and audio are never stored.';
export const CU_STOP_ALL_CONFIRM = 'Stop every computer-use session now and block new ones?';
const RECORDS_MAX = 500;

const STATE_WORDS = { preflight: 'Checking', starting: 'Starting', running: 'Running', review: 'Needs your approval', 'taken-over': 'You have control', stopping: 'Stopping', ended: 'Ended' };
const TAKEOVER_WORDS = { mouse: 'mouse moved', 'escape-twice': 'Esc pressed twice', hotkey: 'hotkey pressed', worca: 'you asked' };
const END_WORDS = {
  done: 'Done', failed: 'Failed', stopped: 'Stopped by', killed: 'Stopped by Stop all', timeout: 'Stopped: time limit reached',
  budget: 'Stopped: budget reached', 'lost-control-plane': 'Lost contact with the runtime',
};

export const cuIsLive = (s) => !!s && typeof s === 'object' && !!s.state && s.state !== 'ended';

function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
const usd = (n) => `$${Number(n || 0).toFixed(2)}`;
const secsLeft = (deadline, now) => Math.max(0, Math.ceil((deadline - now) / 1000));
const countText = (onTimeout, secs) => `${onTimeout === 'proceed' ? 'Goes ahead' : 'Cancels'} in ${secs} s`;

/** The newest record for an action id. */
function recordFor(records, actionId) {
  const list = Array.isArray(records) ? records : [];
  for (let i = list.length - 1; i >= 0; i--) if (list[i] && list[i].actionId === actionId) return list[i];
  return null;
}

/** One record as a plain line: "#3 click in Mail on button “Send”: done (review-send)". */
export function cuRecordLine(record) {
  const r = record || {};
  let line = `#${r.n ?? '?'} ${r.kind || 'action'}`;
  if (r.app && r.app.name) line += ` in ${r.app.name}`;
  if (r.element) line += ` on ${r.element.role}${r.element.name ? ` “${r.element.name}”` : ''}`;
  line += `: ${r.outcome || 'pending'}`;
  const why = [];
  if (r.verdict === 'deny') why.push('denied');
  if (r.rule) why.push(r.rule);
  if (r.review && r.review.outcome) why.push(`review ${r.review.outcome}`);
  if (r.error && r.error.message) why.push(r.error.message);
  return why.length ? `${line} (${why.join('; ')})` : line;
}

function reviewHtml(s, records, now) {
  const rv = s.review;
  const rec = recordFor(records, rv.actionId) || {};
  const a = rv.action || {};
  const kind = rec.kind || a.kind || 'action';
  const app = (rec.app && rec.app.name) || (a.app && a.app.name) || '';
  const el = rec.element || a.element || null;
  const rule = rec.rule || a.rule || '';
  const secs = secsLeft(rv.deadline, now);
  const total = Math.max(1, Number(rv.countdownMs) || (rv.deadline - now) || 1);
  return `<div class="cu-review" data-review="${esc(rv.reviewId)}">
    <div class="cu-review-what"><strong>${esc(kind)}</strong>${app ? ` in ${esc(app)}` : ''}${el ? ` on ${esc(el.role)}${el.name ? ` “${esc(el.name)}”` : ''}` : ''}</div>
    <div class="cu-review-why">${esc(rv.reason || rec.reason || '')}${rule ? ` <span class="cu-rule mono">${esc(rule)}</span>` : ''}</div>
    <div class="cu-count" data-timeout="${esc(rv.onTimeout)}" data-deadline="${esc(rv.deadline)}" data-total="${esc(total)}">${countText(rv.onTimeout, secs)}</div>
    <div class="cu-bar"><div class="cu-bar-fill" style="width:${Math.min(100, Math.round(((rv.deadline - now) / total) * 100))}%"></div></div>
    <div class="cu-acts"><button type="button" class="btn btn-primary btn-sm" data-cu-act="approve">Approve</button>
      <button type="button" class="btn btn-sm" data-cu-act="cancel">Cancel</button></div></div>`;
}

function statsText(s, now) {
  const n = (s.counts && s.counts.done) || 0;
  const cap = s.budgetUsd == null ? 'no cap' : `cap ${usd(s.budgetUsd)}`;
  const started = Date.parse(s.startedAt);
  const el = Number.isFinite(started) ? `${fmtElapsed(now - started)} · ` : '';
  return `${el}${n} action${n === 1 ? '' : 's'} · ${usd(s.usd)} / ${cap}`;
}

/** The panel's body for one snapshot (a string). `opts`: `{ now, records }`. */
export function cuPanelHtml(snapshot, opts = {}) {
  const s = snapshot || {};
  const now = typeof opts.now === 'function' ? opts.now() : Date.now();
  const live = cuIsLive(s);
  const priv = s.privateApp ? (s.privateApp.name || s.privateApp.id || s.privateApp) : '';
  let body = '';
  if (s.state === 'review' && s.review) body = reviewHtml(s, opts.records, now);
  else if (s.state === 'taken-over' && cuTakeoverAllowed(s)) {
    const why = TAKEOVER_WORDS[s.takenOver && s.takenOver.cause] || 'you asked';
    body = `<div class="cu-taken">You have control (${esc(why)}). The agent waits.</div>
      <div class="cu-acts"><input type="text" class="input" data-cu="note" placeholder="Note for the agent (optional)" aria-label="Note for the agent">
      <button type="button" class="btn btn-primary btn-sm" data-cu-act="handback">Hand back</button></div>`;
  } else if (s.state === 'ended') {
    const w = END_WORDS[s.endStatus] || 'Ended';
    const text = s.endStatus === 'stopped' ? `${w} ${esc(s.stoppedBy || 'you')}` : esc(w);
    body = `<div class="cu-ended">${text}. <a href="#" data-cu-act="open-tab">See the Computer use tab</a></div>`;
  } else if (live) {
    body = `<div class="cu-acts">${cuTakeoverAllowed(s) ? '<button type="button" class="btn btn-sm" data-cu-act="take-over">Take over</button>' : ''}
      <button type="button" class="btn btn-sm" data-cu-act="stop">Stop session</button>
      <input type="text" class="input" data-cu="steer" placeholder="Tell the agent something" aria-label="Steer the agent">
      <button type="button" class="btn btn-sm" data-cu-act="steer">Steer</button></div>`;
  }
  return `<div class="cu-head"><span class="cu-state cu-state-${esc(s.state)}">${esc(STATE_WORDS[s.state] || s.state || '')}</span>
    <span class="cu-model mono">${esc(s.provider)} ${esc(s.model)}</span></div>
    <div class="cu-stats" data-cu="stats">${esc(statsText(s, now))}</div>
    <div class="cu-say" data-cu="say">${s.lastSay ? esc(s.lastSay) : ''}</div>
    ${live && s.mode === 'attended' ? '<div class="cu-attended">This session controls your real desktop.</div>' : ''}
    ${live && !cuTakeoverAllowed(s) ? `<div class="cu-sandbox">${esc(unattendedPanelLine(s))}</div>` : ''}
    ${priv ? `<div class="cu-private">Private mode: only ${esc(priv)} is visible to the model.</div>` : ''}
    ${body}<div class="cu-msg" role="status"></div>`;
}

/** Tick the countdown inside `root` in place: the seconds left and the bar. No node is replaced. */
export function tickCuCountdown(root, deadline, now) {
  const c = root && root.querySelector('.cu-count');
  if (!c) return;
  const secs = secsLeft(deadline, now);
  const text = countText(c.dataset.timeout, secs);
  if (c.textContent !== text) c.textContent = text;
  const fill = root.querySelector('.cu-bar-fill');
  const total = Number(c.dataset.total) || 1;
  if (fill) fill.style.width = `${Math.max(0, Math.min(100, Math.round(((deadline - now) / total) * 100)))}%`;
}

const keyOf = (s) => [s.state, s.review ? s.review.reviewId : '', s.takenOver ? s.takenOver.cause : '', s.endStatus || '', s.mode].join('|');

/**
 * Paint the panel into `root` (the run page's `.rd-questions` host). One stable `.cu-panel` node: its body is rebuilt
 * only when the state, the review id, the takeover cause or the end status changes (a rebuild wipes a half-typed
 * steer or hand-back note); the figures and the countdown are written in place. `r.computerUse` empty: no panel.
 */
export function paintCuPanel(root, r, { post, now = Date.now } = {}) {
  if (!root || !r) return;
  const s = r.computerUse;
  let panel = root.querySelector(':scope > .cu-panel');
  if (!s || !s.state) {
    if (panel) { clearInterval(panel.__cuTimer); panel.remove(); }
    return;
  }
  const doc = root.ownerDocument;
  if (!panel) {
    panel = doc.createElement('div');
    panel.className = 'cu-panel';
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', 'Computer use');
    root.appendChild(panel);
    panel.addEventListener('click', (e) => onClick(e, panel));
  }
  panel.__cu = { r, post, now };
  root.hidden = false;
  const key = keyOf(s);
  if (panel.dataset.key !== key) {
    panel.dataset.key = key;
    panel.innerHTML = cuPanelHtml(s, { now, records: r.cuRecords });
  } else {
    const stats = panel.querySelector('[data-cu="stats"]');
    if (stats) stats.textContent = statsText(s, now());
    const say = panel.querySelector('[data-cu="say"]');
    if (say) say.textContent = s.lastSay || '';
  }
  const rv = s.state === 'review' ? s.review : null;
  if (rv) {
    tickCuCountdown(panel, rv.deadline, now());
    if (!panel.__cuTimer) {
      panel.__cuTimer = setInterval(() => {
        const cur = panel.__cu && panel.__cu.r.computerUse;
        if (!panel.isConnected || !cur || !cur.review) { clearInterval(panel.__cuTimer); panel.__cuTimer = null; return; }
        tickCuCountdown(panel, cur.review.deadline, panel.__cu.now());
      }, 1000);
      if (panel.__cuTimer.unref) panel.__cuTimer.unref();
    }
  } else if (panel.__cuTimer) { clearInterval(panel.__cuTimer); panel.__cuTimer = null; }
}

async function onClick(e, panel) {
  const btn = e.target.closest && e.target.closest('[data-cu-act]');
  if (!btn || !panel.__cu) return;
  e.preventDefault();
  const { r, post } = panel.__cu;
  const act = btn.dataset.cuAct;
  const base = `/api/runs/${encodeURIComponent(r.runId)}/computer-use`;
  const val = (name) => (panel.querySelector(`input[data-cu="${name}"]`) || {}).value || '';
  const s = r.computerUse || {};
  let req = null;
  if (act === 'approve' || act === 'cancel') {
    if (!s.review) return;
    req = [`${base}/review`, { reviewId: s.review.reviewId, decision: act === 'approve' ? 'proceed' : 'cancel' }];
  } else if (act === 'take-over') req = [`${base}/takeover`, {}];
  else if (act === 'stop') req = [`${base}/stop`, {}];
  else if (act === 'steer') { const text = val('steer').trim(); if (!text) return; req = [`${base}/steer`, { text }]; }
  else if (act === 'handback') { const note = val('note').trim(); req = [`${base}/handback`, note ? { note } : {}]; }
  else if (act === 'open-tab') { panel.dispatchEvent(new panel.ownerDocument.defaultView.CustomEvent('cu-open-tab', { bubbles: true })); return; }
  if (!req || typeof post !== 'function') return;
  const msg = panel.querySelector('.cu-msg');
  if (msg) msg.textContent = '';
  const res = await post(req[0], req[1]);
  if (res && res.ok) {
    if (act === 'steer') { const i = panel.querySelector('input[data-cu="steer"]'); if (i) i.value = ''; }
    return;
  }
  if (res && res.status === 409 && res.data && res.data.error === 'stale-review') {
    // The review closed under the person (timeout or another tab): drop it quietly; the next state frame is the truth.
    r.computerUse = { ...s, state: 'running', review: null };
    paintCuPanel(panel.parentNode, r, panel.__cu);
    return;
  }
  const m = panel.querySelector('.cu-msg');
  if (m) m.textContent = (res && res.data && (res.data.message || res.data.error)) || 'The request failed.';
}

/** Keep the last RECORDS_MAX records of a run; the same action id replaces its earlier record. */
export function cuAddRecord(r, record) {
  const list = Array.isArray(r.cuRecords) ? r.cuRecords : [];
  const i = record && record.actionId ? list.findIndex((x) => x.actionId === record.actionId) : -1;
  if (i >= 0) list[i] = record; else list.push(record);
  if (list.length > RECORDS_MAX) list.splice(0, list.length - RECORDS_MAX);
  r.cuRecords = list;
  r.hasCuRecords = true;
}

function paintRecords(sec, r) {
  const list = Array.isArray(r.cuRecords) ? r.cuRecords : [];
  const doc = sec.ownerDocument;
  let ul = sec.querySelector('.cu-records');
  if (!ul) {
    sec.innerHTML = '<p class="cu-empty hint">No actions yet.</p><ul class="cu-records"></ul>';
    ul = sec.querySelector('.cu-records');
  }
  sec.querySelector('.cu-empty').hidden = list.length > 0;
  ul.replaceChildren(...list.map((rec) => Object.assign(doc.createElement('li'), { textContent: cuRecordLine(rec) })));
}

/** The Computer use tab (RD_TABS `build`): every action the run proposed, one plain line each. */
export function cuActionsTabBuild(sec, ctx) {
  sec.classList.add('cu-tab');
  sec.__cuRun = ctx.run;
  paintRecords(sec, ctx.run);
}

/** Repaint a built tab after a live frame. */
export function cuActionsTabRepaint(sec) { if (sec && sec.__cuRun) paintRecords(sec, sec.__cuRun); }

/**
 * The red "Computer use · live" chip with "Stop all" in the run header (`.rd-header`), present only while `live`.
 * Stop all asks once, then posts /api/computer-use/kill.
 */
export function paintCuChip(screen, live, { post, confirm } = {}) {
  if (!screen) return;
  const host = screen.querySelector('.rd-header') || screen;
  let chip = host.querySelector(':scope > .cu-live-chip');
  if (!live) { if (chip) chip.remove(); return; }
  if (chip) return;
  const doc = screen.ownerDocument;
  chip = doc.createElement('span');
  chip.className = 'cu-live-chip pill-run err';
  chip.innerHTML = '<span>Computer use · live</span> <button type="button" class="btn btn-sm btn-danger">Stop all</button>';
  chip.querySelector('button').addEventListener('click', async () => {
    if (typeof confirm === 'function' && !(await confirm(CU_STOP_ALL_CONFIRM))) return;
    if (typeof post === 'function') await post('/api/computer-use/kill', {});
  });
  host.appendChild(chip);
}

const PROVIDERS = REALTIME_PROVIDERS;

/**
 * Settings › Computer use. `data` = `{ computerUse, status }` (the settings block with masked keys, and
 * GET /api/computer-use/status). `post(url, body)` saves; `confirm(text)` asks. Painted whole on every load.
 */
export function paintCuSettings(host, data, { post, confirm, now = () => new Date(), reload } = {}) {
  if (!host) return;
  const cu = (data && data.computerUse) || {};
  const st = (data && data.status) || {};
  const rt = st.runtime || {};
  const keys = cu.keys || {};
  const save = async (patch) => {
    const res = await post('/api/settings', { computerUse: patch });
    const m = host.querySelector('.cu-set-msg');
    if (m) m.textContent = res && res.ok ? 'Saved' : ((res && res.data && (res.data.error || res.data.message)) || 'Could not save');
    if (res && res.ok && typeof reload === 'function') reload();
    return res;
  };
  host.innerHTML = `<header class="card-head"><h2>Computer use</h2></header><div class="drows">
    <label class="drow"><span class="drow-label">Allow control of this computer's real desktop</span>
      <input type="checkbox" data-cu-set="realDesktop" ${cu.realDesktop ? 'checked' : ''}></label>
    ${PROVIDERS.map((p) => `<div class="drow"><span class="drow-label">${esc(p)} key</span>
      <span class="mono cu-key-mask">${esc(keys[p] || 'not set')}</span>
      <input type="text" class="input mono" data-cu-key="${p}" placeholder="\${${p.toUpperCase()}_API_KEY}" aria-label="${esc(p)} key reference"></div>`).join('')}
    <div class="drow"><span class="drow-label">Default provider</span><select data-cu-set="defaultProvider">${PROVIDERS.map((p) => `<option value="${p}"${cu.defaultProvider === p ? ' selected' : ''}>${p}</option>`).join('')}</select></div>
    <div class="drow"><span class="drow-label">Default model</span><input type="text" class="input mono" data-cu-set="defaultModel" value="${esc(cu.defaultModel || '')}"></div>
    <div class="drow"><span class="drow-label">Runtime</span><span class="cu-runtime">${rt.installed ? `Installed${rt.version ? ` ${esc(rt.version)}` : ''}` : 'Not installed'}</span></div>
    <div class="drow"><span class="drow-label">Runtime path</span><input type="text" class="input mono" data-cu-set="runtimeBin" value="${esc(cu.runtimeBin || '')}" placeholder="/absolute/path/to/worca-cu" aria-label="Runtime path"></div>
    ${cu.halted || st.halted ? '<div class="drow"><span class="drow-label">Sessions are stopped with "Stop all".</span><button type="button" class="btn btn-sm" data-cu-set="clear-halt">Allow sessions again</button></div>' : ''}
    <div class="add-project-actions"><button type="button" class="btn btn-primary btn-sm" data-cu-set="save">Save</button></div>
    <small class="hint cu-set-msg"></small></div>`;
  host.querySelector('input[data-cu-set="realDesktop"]').addEventListener('click', async (e) => {
    const box = e.currentTarget;
    if (!box.checked) { await save({ ...base(), realDesktop: false }); return; }
    if (typeof confirm === 'function' && !(await confirm(CU_REAL_DESKTOP_CONFIRM))) { box.checked = false; return; }
    await save({ ...base(), realDesktop: true, realDesktopAckAt: now().toISOString() });
  });
  host.querySelector('[data-cu-set="clear-halt"]')?.addEventListener('click', async () => {
    await post('/api/computer-use/clear-halt', {});
    if (typeof reload === 'function') reload();
  });
  host.querySelector('[data-cu-set="save"]').addEventListener('click', () => {
    const typed = {};
    for (const i of host.querySelectorAll('input[data-cu-key]')) if (i.value.trim()) typed[i.dataset.cuKey] = i.value.trim();
    void save({ ...base(), keys: typed, defaultProvider: host.querySelector('[data-cu-set="defaultProvider"]').value,
      defaultModel: host.querySelector('[data-cu-set="defaultModel"]').value.trim(),
      runtimeBin: host.querySelector('[data-cu-set="runtimeBin"]').value.trim() || null });
  });
  // The block as stored, minus the masked keys (a mask is never sent back): the server keeps a key that is not named.
  function base() {
    const { keys: _masked, ...rest } = cu;
    return rest;
  }
}
