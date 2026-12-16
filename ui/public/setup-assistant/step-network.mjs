// ui/public/setup-assistant/step-network.mjs — the setup guide's second step, Network (boards 03, 04, 19, 25–30).
// The route diagram, Direct | Corporate proxy with the direct check's line, the proxy form (Proxy, Port, Login,
// Auto-detect, the account, No proxy hosts, More: the local port and timeouts), Test with its results, the found
// proxy as a collapsed card, the operator-managed status, and the network-only apply's inline rows. The flows (Test,
// Auto-detect, the apply on Continue, Retry) are the shell's (guide.mjs); this module only paints and edits the
// answers through ctx.edit. Pure DOM over the guide's context (guide.mjs GuideCtx).
import { icon } from '../icons.mjs';
import { renderResults, AUTH_OPTIONS, PORT_SWITCH_NOTE, SIDECAR_NOTE } from '../settings-network-proxy.mjs';
import { UPSTREAM_TIMEOUTS } from '../../../src/shared/proxy-timeouts.mjs';
import { el as make, button as makeButton, badge, resultRow } from './ui.mjs';

const PORT_HINT = 'Leave the port empty and Worca picks a free one each time it starts.';
/** Login modes that need the password itself, so a saved login cannot be used (D16). */
const LOGIN_HINTS = Object.freeze({
  basic: 'Basic sends the password in cleartext and cannot use a saved login: put DOMAIN%5Cuser:password@ in HTTPS_PROXY, or choose NTLMv2.',
  digest: 'Digest cannot use a saved login: put DOMAIN%5Cuser:password@ in HTTPS_PROXY, or choose NTLMv2.',
});
const TIMEOUTS = Object.freeze([['connectMs', 'Connect timeout (s)'], ['authMs', 'Login timeout (s)'], ['idleMs', 'Idle timeout (s)']]);
const DIRECT_LINES = Object.freeze({
  ok: ['Direct connection works', 'api.anthropic.com answered'],
  no: ['No direct connection', 'api.anthropic.com can’t be reached. A company network usually needs a proxy.'],
});
const MANAGED_NOTE = 'The corporate proxy login is managed by the operator.';
const WORKING_LINE = 'Working. Worca changes nothing on the network here, so there is nothing to test.';
const NEEDS_LOGIN_LINE = 'Check the account and password.';
const SAVED_LOGIN = 'Saved login in use · type to replace';

/** Paint Network's body. Returns the step's nodes as one fragment, so each part sits in the body's own gap. */
export function paintNetwork(ctx) {
  const { doc, S } = ctx;
  const el = (tag, cls, text) => make(doc, tag, cls, text);
  const btn = (text, cls, on) => makeButton(doc, text, cls, on);
  const out = doc.createDocumentFragment();
  const n = S.answers.network; const proxy = S.saved?.proxy || {};
  out.append(route(doc, el, n.mode === 'proxy'));

  if (proxy.managed) { out.append(managedRows(doc, el, proxy)); return out; }

  // While a network apply runs, after it failed (Retry) and while a login is typed again after a failed Apply, the
  // planned values are read-only: only the password can change.
  const locked = !!S.retryLogin || !!S.netRetry || S.netJob;
  // Every edit drops a passing Test, so changing a value back still needs a new one. Typing repaints only the foot:
  // the field keeps its focus and caret.
  const typed = (set) => (v) => ctx.edit((a) => set(a.network, v), { untest: true, repaint: false });
  const picked = (set) => (v) => ctx.edit((a) => set(a.network, v), { untest: true });

  // ── Direct | Corporate proxy, and under it what the check found about the direct route ──| Corporate proxy, and what the check found about the direct route ──
  const mode = el('div', 'sg-net-mode');
  const seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Connection');
  for (const [v, t] of [['direct', 'Direct'], ['proxy', 'Corporate proxy']]) {
    const b = btn(t, null, () => { if (v !== n.mode) picked((x) => { x.mode = v; })(); });
    b.dataset.value = v; b.setAttribute('aria-pressed', String(v === n.mode)); b.disabled = locked;
    seg.append(b);
  }
  mode.append(seg);
  if (n.mode !== 'proxy') {
    const line = directLine(doc, el, S.detect);
    if (line) mode.append(line);
  }
  out.append(mode);

  if (n.mode === 'proxy') {
    const test = btn('Test', 'btn btn-sm sg-test', () => { void ctx.flows.testProxy(); });
    test.disabled = !!S.testing;
    if (S.answers.found?.proxy && !S.expanded && !locked) {
      // Found in the environment (HTTPS_PROXY): one card with Change; a failing Test opens the fields (the shell).
      const card = el('div', 'sg-env');
      card.append(el('span', 'sg-env-name', 'Found in your environment'), el('code', 'sg-env-value', S.answers.found.proxy),
        btn('Change', 'btn btn-sm sg-change', () => ctx.set({ expanded: true })));
      const bar = el('div', 'sg-net-actions'); bar.append(test);
      out.append(card, bar);
    } else out.append(...proxyForm(ctx, { el, btn, n, proxy, locked, test, typed, picked }));
    if (S.testing) {
      const li = el('li', 'sg-row'); const spin = el('span', 'mk-phase-spin'); spin.setAttribute('aria-hidden', 'true');
      li.append(spin, el('span', null, 'Testing…'));
      const list = el('ul', 'sg-rows sg-testing'); list.append(li); out.append(list);
    } else if (S.testResults?.length && !locked) {
      const list = el('ul', 'sg-results'); renderResults(list, S.testResults); out.append(list);
      // A 407 (or another refused login) names the account, under the list (board 19).
      if (S.testResults.some((r) => r?.needsLogin)) out.append(el('p', 'hint err sg-test-login', NEEDS_LOGIN_LINE));
    }
  }

  // The network-only apply's rows, inline on Network (Direct included): its progress, or the failed step's line.
  if ((S.netJob || S.netRetry) && S.results?.size) {
    const rows = [...S.results.values()];
    const running = S.netJob ? rows.findIndex((r) => r.state === 'pending') : -1;
    const list = el('ul', 'sg-rows sg-apply sg-net-apply');
    list.append(...rows.map((r, i) => resultRow(doc, r, i === running ? 'running' : r.state)));
    out.append(list);
  }
  return out;
}

/** The proxy fields: address, port, login and Auto-detect; the account or the login hint; No proxy hosts; Test, Reset, More. */
function proxyForm(ctx, { el, btn, n, proxy, locked, test, typed, picked }) {
  const { doc, S } = ctx;
  const nodes = [];
  const input = (type, value, onValue, attrs = {}) => {
    const i = el('input', 'input'); i.type = type; i.value = value ?? '';
    for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v);
    i.addEventListener('input', () => onValue(i.value));
    return i;
  };

  const host = input('text', n.host, typed((x, v) => { x.host = v; }), { placeholder: 'proxy.example.com', autocomplete: 'off', spellcheck: 'false' });
  const port = input('number', n.port, typed((x, v) => { x.port = v; }), { placeholder: '8080', min: '1', max: '65535' });
  const auth = el('select', 'select');
  for (const [v, t] of AUTH_OPTIONS) { const o = el('option', null, t); o.value = v; auth.append(o); }
  auth.value = n.auth;
  auth.addEventListener('change', () => picked((x, v) => { x.auth = v; })(auth.value));
  const authWrap = el('div', 'select-wrap'); authWrap.append(auth);
  const noProxy = input('text', n.noProxy, typed((x, v) => { x.noProxy = v; }), { placeholder: 'intranet.example.com, .corp.example.com', spellcheck: 'false' });
  for (const i of [host, port, auth, noProxy]) i.disabled = locked;
  // Auto-detect: the proxy this machine's own settings pick (PAC, auto-discovery or manual); its line says where from.
  const detect = btn('Auto-detect', 'btn sg-detect', () => { void ctx.flows.autoDetect(); });
  detect.disabled = locked || !!S.detecting;

  const where = el('div', 'sg-net-row');
  where.append(field(doc, el, 'Proxy', host, 'network.networkProxy', 'sg-net-host'), field(doc, el, 'Port', port, 'network.networkProxy.port', 'sg-net-port'),
    field(doc, el, 'Login', authWrap, 'network.networkProxy.auth', 'sg-net-auth', auth), detect);
  nodes.push(where);
  if (S.detectLine) nodes.push(el('p', 'hint sg-detect-line', S.detectLine));

  if (n.auth === 'auto') {
    // The account rides the Test, so editing it (the password too) needs a new one.
    const domain = input('text', n.domain, typed((x, v) => { x.domain = v; }), { autocomplete: 'off', spellcheck: 'false' });
    const user = input('text', n.user, typed((x, v) => { x.user = v; }), { autocomplete: 'off', spellcheck: 'false' });
    const pw = input('password', n.password, typed((x, v) => { x.password = v; }), { autocomplete: 'off',
      ...(proxy.login && !locked ? { placeholder: SAVED_LOGIN } : {}) });
    const account = el('div', 'sg-net-row');
    account.append(field(doc, el, 'Domain', domain, 'network.login.domain', 'sg-net-account'), field(doc, el, 'User name', user, 'network.login.user', 'sg-net-account'),
      field(doc, el, 'Password', pw, 'network.login.password', 'sg-net-account'));
    nodes.push(account);
    // In a container the password goes to the egress sidecar; say so where it is typed.
    if (proxy.sidecar) nodes.push(el('p', 'hint sg-sidecar-note', SIDECAR_NOTE));
  } else if (LOGIN_HINTS[n.auth]) nodes.push(el('p', 'hint sg-login-hint', LOGIN_HINTS[n.auth]));
  nodes.push(field(doc, el, 'No proxy hosts', noProxy, 'network.networkProxy.noProxy', 'sg-net-noproxy'));
  if (locked) return nodes;

  // The egress sidecar listens on its own port: no local proxy port in a container.
  const topic = proxy.sidecar ? 'timeouts' : 'timeouts and local proxy port';
  // A bordered button keeps its words short (button-audit): the topic rides in its title and accessible name.
  const more = btn(S.more ? 'Fewer settings' : 'More settings', 'btn btn-sm sg-more', () => ctx.set({ more: !S.more }));
  more.title = `${S.more ? 'Hide' : 'Show'} ${topic}`; more.setAttribute('aria-label', more.title);
  more.setAttribute('aria-expanded', String(!!S.more));
  // Reset to defaults: every value here that has a default (login mode, no proxy hosts, local port, timeouts). The
  // proxy address and the account have none, so they stay. Like any edit, it drops a passing Test.
  const reset = btn('Reset to defaults', 'btn btn-sm sg-reset', () => picked((x) => { Object.assign(x, { auth: 'auto', noProxy: '', fixedPort: '', timeouts: {} }); })());
  const bar = el('div', 'sg-net-actions'); bar.append(test, reset, more);
  nodes.push(bar);
  if (!S.more) return nodes;

  const panel = el('div', 'sg-net-row sg-net-more');
  if (!proxy.sidecar) {
    const fixed = input('number', n.fixedPort, typed((x, v) => { x.fixedPort = v.trim(); }), { min: '1024', max: '65535', placeholder: 'Automatic' });
    const f = field(doc, el, 'Local proxy port', fixed, 'network.networkProxy.fixedPort', 'sg-net-fixed');
    // What empty means, always; with a proxy already running, also that a new port applies at once while the old one
    // keeps answering for the programs holding it until the next start.
    f.append(el('small', 'hint sg-net-port-hint', proxy.running ? `${PORT_HINT} ${PORT_SWITCH_NOTE}` : PORT_HINT));
    panel.append(f);
  }
  // Shown filled in with the default; sent only when it differs, so an untouched field never reads as a change.
  for (const [k, label] of TIMEOUTS) {
    const ms = n.timeouts?.[k] || UPSTREAM_TIMEOUTS[k];
    const t = input('number', String(ms / 1000), typed((x, s) => {
      const next = { ...(x.timeouts || {}) }; const v = Math.round(Number(s) * 1000);
      if (s.trim() && v !== UPSTREAM_TIMEOUTS[k]) next[k] = v; else delete next[k];
      x.timeouts = next;
    }), { min: '1', max: '3600' });
    panel.append(field(doc, el, label, t, `network.networkProxy.timeouts.${k}`, 'sg-net-timeout'));
  }
  nodes.push(panel);
  return nodes;
}

/**
 * `.field > label[for] + control`; `input` (the control itself, or the select inside its wrap) carries the apply
 * field's name (data-sa-field, read by the shell's markField) and an id made from it, unique in the dialog.
 */
function field(doc, el, label, control, saField, cls, input = control) {
  const f = el('div', `field sg-field ${cls}`);
  input.dataset.saField = saField;
  input.id = `sg-${saField.replace(/[^a-z0-9]+/gi, '-')}`;
  const l = el('label', null, label); l.htmlFor = input.id;
  f.append(l, control);
  return f;
}

/** The route every model call takes: This machine → (Your proxy) → Providers. Decorative: the seg says the same. */
function route(doc, el, viaProxy) {
  const box = el('div', 'sg-route'); box.setAttribute('aria-hidden', 'true');
  const node = (name, text, cls = '') => { const s = el('span', `sg-route-node${cls}`); s.append(icon(doc, name, 16), el('span', null, text)); return s; };
  const wire = () => el('span', 'sg-route-wire');
  box.append(node('terminal', 'This machine'), wire());
  if (viaProxy) box.append(node('shield', 'Your proxy', ' sg-route-proxy'), wire());
  box.append(node('globe', 'Providers'));
  return box;
}

/** The direct check's line beside the seg (boards 03, 25): works, or no direct connection; none without a check. */
function directLine(doc, el, detect) {
  const row = (detect?.checks || []).find((c) => c?.id === 'direct');
  const words = DIRECT_LINES[row?.state];
  if (!words) return null;
  const p = el('p', 'sg-direct'); p.dataset.state = row.state;
  p.append(row.state === 'ok' ? icon(doc, 'check', 12, 'ic sg-direct-ok') : badge(doc, 'amber', 'Check'));
  const text = el('span', 'sg-direct-text');
  text.append(el('span', 'sg-direct-name', words[0]), doc.createTextNode(' · '), el('span', 'sg-direct-what', words[1]));
  p.append(text);
  return p;
}

/** Managed by the operator (egress sidecar, WORCA_EGRESS_LOGIN_FILE): the note, who is logged in, the state; no form. */
function managedRows(doc, el, p) {
  const list = el('ul', 'sg-rows sg-managed');
  const row = (mark, text, title) => {
    const li = el('li', 'sg-row'); const m = el('span', mark === 'check' ? 'sg-managed-mark sg-managed-ok' : 'sg-managed-mark');
    if (mark) m.append(icon(doc, mark, mark === 'check' ? 12 : 16));
    li.append(m, el('span', 'sg-managed-text', text));
    if (title) li.title = title;
    list.append(li);
  };
  row('shield', p.managedNote || MANAGED_NOTE);
  // A login the proxy rejected is not "logged in": the state line below says what happened and who fixes it.
  if (p.state !== 'needs-login') row(null, p.login ? `Logged in as ${p.login.label}${p.upstream ? ` to ${p.upstream}` : ''}.` : 'No login is set.');
  if (p.line) row(null, p.line, p.lineTitle);
  if (p.state === 'ready') row('check', WORKING_LINE);
  return list;
}
