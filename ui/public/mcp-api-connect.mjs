// ui/public/mcp-api-connect.mjs
// Connectors › MCP servers › Connect an API (plans/api-servers-plan.md PR 3, behind the apiServers flag): three steps in
// the Connectors page's centred dialog.
//   1 Source: an OpenAPI 3 / Swagger 2.0 file, a link, or pasted curl calls, and the server's name
//     (POST /api/mcp/api/import: nothing is saved).
//   2 Pick tools: every operation found, read-only ones picked; a tool that changes data stays off until ticked, one that
//     cannot be a tool says why. A meter counts the tools against the limit (40, a warning from 15).
//   3 Sign in and test: the definition's fields (secrets as password inputs), headers added by hand (each a secret
//     field), the set to turn it on in, then Test: the server is saved (POST, later PUT /api/mcp/servers), the
//     membership PUT, POST …/test, and one read-only tool tried once (POST …/call), which also shows whether the API
//     accepts the sign-in. A failed test leaves the step open to correct it and test again; Cancel then removes the
//     server, so nothing half set up stays. Save keeps it.
// openApiTools: Connectors › Servers › Edit tools on an API server: turn its tools on or off (PUT /api/mcp/servers/:id).
// `modal` is the shared dialog (connectors-layers.mjs). Text goes in with textContent only; a secret typed here is sent
// once, in the membership PUT, and never painted back.

export const API_TOOL_MAX = 40;
export const API_TOOL_WARN = 15;
const IMPORT_PATH = `/api/mcp/api/import`;
const KINDS = [['file', 'OpenAPI or Swagger file'], ['url', 'Link to a spec'], ['curl', 'Paste curl calls']];
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,19}$/;
const HEADER_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

function h(doc, tag, cls, text) {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Rough tokens one tool costs an agent's context: its name, description and input schema as JSON, over 4. */
export function toolTokens(op) {
  return Math.ceil(JSON.stringify({ name: op.name, description: op.description || '', input: op.input || {} }).length / 4);
}

/** The meter's words for `n` picked tools. */
export function meterText(n, tokens) {
  const head = `${n} of ${API_TOOL_MAX} tools · about ${tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : tokens} tokens`;
  if (n > API_TOOL_MAX) return { head, hint: `At most ${API_TOOL_MAX} tools: untick some`, tone: 'err' };
  if (n >= API_TOOL_WARN) return { head, hint: `${API_TOOL_WARN} or more tools: agents pick worse from long lists`, tone: 'warn' };
  return { head, hint: '', tone: '' };
}

/** The tool to try once after Save: the first picked tool that changes no data and needs no input without a default. */
export function tryableTool(def) {
  return (def?.tools || []).find((t) => !t.off && !t.changesData
    && Object.values(t.input || {}).every((p) => !p.required || p.default !== undefined)) || null;
}

/** The Authorization: Bearer <field> header of a definition, as [name, ref], or null. */
function bearerHeader(def) {
  return Object.entries(def.headers || {}).find(([k, v]) => k.toLowerCase() === 'authorization' && v && typeof v === 'object' && v.field && /^Bearer $/i.test(v.prefix || '')) || null;
}
/** How a draft signs in, where the wizard can switch it: 'token' (a Bearer header), 'oauth' (client credentials) or null. */
function signShape(def) {
  if (def.oauth) return 'oauth';
  return bearerHeader(def) ? 'token' : null;
}

/** One operation's method label (neutral), name, path, description and badges, as the pick list and Edit tools show it. */
function opParts(doc, op) {
  const method = h(doc, 'span', 'mcp-api-method', op.method);
  const main = h(doc, 'span', 'mcp-api-op-main');
  const line = h(doc, 'span', 'mcp-api-op-line');
  line.append(h(doc, 'b', 'mono', op.name), h(doc, 'span', 'mono hint', op.path));
  main.append(line);
  const desc = op.description && op.description !== `${op.method} ${op.path}` ? op.description : '';
  if (desc) main.append(h(doc, 'span', 'hint', desc));
  if (op.skipped) main.append(h(doc, 'span', 'hint', typeof op.skipped === 'string' ? op.skipped : 'cannot be a tool'));
  const tags = h(doc, 'span', 'mcp-api-tags');
  if (op.changesData) tags.append(h(doc, 'span', 'badge amber', 'Changes data'));
  if (op.deprecated) tags.append(h(doc, 'span', 'badge', 'Deprecated'));
  if (op.skipped) tags.append(h(doc, 'span', 'badge', 'Can\'t be a tool'));
  return { method, main, tags };
}

/** Edit tools: an API server's tools, each on or off (`off` in the definition), saved with PUT /api/mcp/servers/:id.
 *  `server` is a Servers row ({ id, base, def }); `onDone()` runs after a save. */
export function openApiTools({ api, modal, doc = globalThis.document, server, onDone = () => {} }) {
  const def = structuredClone(server.def);
  const on = new Set(def.tools.filter((t) => !t.off).map((t) => t.name));
  let busy = false;
  const body = h(doc, 'div', 'mcp-api');
  const meter = h(doc, 'div', 'mcp-api-meter');
  const meterHead = h(doc, 'span', 'mcp-api-meter-head');
  const bar = h(doc, 'div', 'mcp-api-bar');
  const fill = h(doc, 'div', 'mcp-api-bar-fill');
  bar.appendChild(fill);
  const meterHint = h(doc, 'span', 'hint');
  meter.append(meterHead, bar, meterHint);
  const list = h(doc, 'div', 'mcp-api-ops');
  list.setAttribute('role', 'list');
  const rows = [];
  const sync = () => {
    const picked = def.tools.filter((t) => on.has(t.name));
    const m = meterText(picked.length, picked.reduce((n, t) => n + toolTokens(t), 0));
    meterHead.textContent = m.head;
    meterHint.textContent = m.hint;
    meterHint.className = `hint${m.tone ? ` ${m.tone}` : ''}`;
    fill.style.width = `${Math.min(100, Math.max(2, Math.round((picked.length / API_TOOL_MAX) * 100)))}%`;
    fill.className = `mcp-api-bar-fill${m.tone ? ` ${m.tone}` : ''}`;
    for (const { t, el, cb } of rows) { cb.checked = on.has(t.name); el.classList.toggle('on', cb.checked); }
  };
  for (const t of def.tools) {
    const el = h(doc, 'label', 'mcp-api-op');
    el.setAttribute('role', 'listitem');
    const cb = h(doc, 'input', 'mcp-api-pick');
    cb.type = 'checkbox';
    cb.setAttribute('aria-label', `Use ${t.name}`);
    cb.addEventListener('change', () => { if (cb.checked) on.add(t.name); else on.delete(t.name); sync(); });
    const { method, main, tags } = opParts(doc, t);
    el.append(cb, method, main, tags);
    rows.push({ t, el, cb });
    list.appendChild(el);
  }
  const head = h(doc, 'div', 'mcp-api-pick-head');
  head.appendChild(meter);
  const msg = h(doc, 'p', 'form-msg');
  msg.setAttribute('aria-live', 'polite');
  body.append(head, list, msg);
  sync();
  const say = (text) => { msg.textContent = text; msg.className = 'form-msg err'; };
  const save = async () => {
    if (busy) return;
    if (!on.size) return say('Turn on at least one tool');
    if (on.size > API_TOOL_MAX) return say(`At most ${API_TOOL_MAX} tools: turn some off`);
    const next = { ...def, tools: def.tools.map((t) => { const { off, ...rest } = t; return on.has(t.name) ? rest : { ...rest, off: true }; }) };
    busy = true;
    const r = await api('PUT', `/api/mcp/servers/${encodeURIComponent(server.id)}`, next);
    busy = false;
    if (!r.ok) return say((r.data && r.data.error) || `HTTP ${r.status}`);
    modal.close();
    void onDone({ name: server.base, on: on.size });
  };
  modal.open(`Edit tools · ${server.base}`, body, [['Cancel', 'btn btn-sm', () => modal.close()], ['Save', 'btn btn-primary btn-sm', save]], { width: 'lg' });
}

/** Open the wizard. `sets` ([{ id, name }]) are the sets it can turn the server on in; `onDone({ name, set })` runs
 *  after Done, `onChanged()` once a server was saved (also when the dialog closes before Done). */
export function openApiConnect({ api, modal, doc = globalThis.document, sets = [], initialSet = 'general', onDone = () => {}, onChanged = () => {} }) {
  const st = { kind: 'file', text: '', fileName: '', url: '', curl: '', name: '', imp: null, picks: new Set(), filter: '', tag: '',
    draft: null, values: {}, secrets: {}, set: sets.some((x) => x.id === initialSet) ? initialSet : (sets[0]?.id ?? null), saved: false,
    extra: [], sent: new Set(), tested: false, passed: false, result: null, kept: false, mode: null, oauthIn: { tokenUrl: '', scopes: '' } };
  let busy = false;
  let closed = false;
  let shownMsg = null;
  const serverId = () => `manual:${st.name}`;
  // Closing before Save after a test that saved the server removes it again: nothing half set up stays.
  const close = () => {
    if (closed) return;
    closed = true;
    modal.close();
    if (!st.saved) return;
    if (st.kept) { void onChanged(); return; }
    void api('DELETE', `/api/mcp/servers/${encodeURIComponent(serverId())}`).then(() => onChanged());
  };
  const onScreen = (node) => !closed && node === shownMsg && (typeof modal.shows !== 'function' || modal.shows(node));
  const open = (title, body, actions) => {
    modal.open(title, body, actions, { width: 'lg' });
    if (modal.afterClose) modal.afterClose(close);
  };
  const msgLine = () => { const m = h(doc, 'p', 'form-msg'); m.setAttribute('aria-live', 'polite'); return m; };
  const tell = (msg, text, kind = 'err') => { msg.textContent = text; msg.className = `form-msg${kind ? ` ${kind}` : ''}`; };
  const errorOf = (r) => (r.data && r.data.error) || `HTTP ${r.status}`;
  // The dialog step header Add model uses (ol.mdl-steps): plain step names, the current one marked.
  const steps = (at) => {
    const ol = h(doc, 'ol', 'mdl-steps');
    ol.setAttribute('aria-label', 'Steps');
    ['1 Source', '2 Pick tools', '3 Sign in and test'].forEach((t, i) => {
      const li = h(doc, 'li', null, t);
      if (i === at) li.setAttribute('aria-current', 'step');
      ol.appendChild(li);
    });
    return ol;
  };
  const sourceBody = () => {
    if (st.kind === 'url') return { kind: 'url', url: st.url.trim() };
    return { kind: st.kind, text: st.kind === 'curl' ? st.curl : st.text };
  };

  // ── 1 · Source ──
  function sourceStep(note = '') {
    const body = h(doc, 'div', 'mcp-api');
    body.append(steps(0));
    const tabs = h(doc, 'div', 'seg mcp-api-tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Source');
    const pane = h(doc, 'div', 'mcp-api-pane');
    const paint = () => {
      for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.kind === st.kind));
      pane.replaceChildren();
      if (st.kind === 'file') {
        const label = h(doc, 'label', 'mcp-api-drop');
        const input = h(doc, 'input', 'mcp-api-file');
        Object.assign(input, { type: 'file', accept: '.json,.yaml,.yml,application/json,application/yaml,text/yaml' });
        const name = h(doc, 'span', 'mcp-api-file-name', st.fileName ? `${st.fileName} · read` : 'Drop openapi.yaml or swagger.json here, or choose a file');
        const useFile = async (f) => {
          if (!f) return;
          if (f.size > 5 * 1024 * 1024) { tell(msg, 'The file is over 5 MB'); return; }
          st.text = await f.text();
          st.fileName = f.name;
          if (!st.name) st.name = suggestName(f.name.replace(/\.(json|ya?ml)$/i, ''));
          nameIn.value = st.name;
          name.textContent = `${f.name} · read`;
          tell(msg, '', '');
        };
        input.addEventListener('change', () => useFile(input.files && input.files[0]));
        label.addEventListener('dragover', (e) => { e.preventDefault(); label.classList.add('over'); });
        label.addEventListener('dragleave', () => label.classList.remove('over'));
        label.addEventListener('drop', (e) => {
          e.preventDefault();
          label.classList.remove('over');
          void useFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
        });
        label.append(input, name, h(doc, 'span', 'hint', 'OpenAPI 3 or Swagger 2.0 · JSON or YAML · up to 5 MB'));
        pane.appendChild(label);
      } else if (st.kind === 'url') {
        const field = h(doc, 'label', 'mcp-api-field');
        const input = h(doc, 'input', 'input mono mcp-api-url');
        Object.assign(input, { type: 'url', value: st.url, placeholder: 'https://api.example.com/openapi.json', autocomplete: 'off', spellcheck: false });
        input.addEventListener('input', () => { st.url = input.value; });
        field.append(h(doc, 'span', '', 'Spec URL'), input,
          h(doc, 'span', 'hint', 'https only · fetched without a sign-in'));
        pane.appendChild(field);
      } else {
        const field = h(doc, 'label', 'mcp-api-field');
        const ta = h(doc, 'textarea', 'input mono mcp-api-curl');
        Object.assign(ta, { rows: 7, value: st.curl, spellcheck: false, placeholder: 'curl -H "Authorization: Bearer …" https://api.example.com/v1/items?limit=10' });
        ta.addEventListener('input', () => { st.curl = ta.value; });
        field.append(h(doc, 'span', '', 'curl calls, one or more'), ta,
          h(doc, 'span', 'hint', 'Tokens and passwords in the calls are not kept'));
        pane.appendChild(field);
      }
    };
    for (const [kind, label] of KINDS) {
      const b = h(doc, 'button', 'mcp-api-tab', label);
      Object.assign(b, { type: 'button' });
      b.dataset.kind = kind;
      b.addEventListener('click', () => { st.kind = kind; paint(); });
      tabs.appendChild(b);
    }
    const nameField = h(doc, 'label', 'mcp-api-field mcp-api-name-field');
    const nameIn = h(doc, 'input', 'input mono mcp-api-name');
    Object.assign(nameIn, { type: 'text', value: st.name, maxLength: 20, autocomplete: 'off', spellcheck: false, placeholder: 'testlab' });
    nameIn.addEventListener('input', () => { st.name = nameIn.value.trim(); });
    nameField.append(h(doc, 'span', '', 'Server name'), nameIn);
    const msg = msgLine();
    if (note) tell(msg, note);
    paint();
    body.append(tabs, pane, nameField, msg);
    shownMsg = msg;
    open('Connect an API', body, [['Cancel', 'btn btn-sm', close], ['Next: pick tools', 'btn btn-primary btn-sm', () => readSource(msg)]]);
  }
  function suggestName(s) {
    const n = String(s || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 20);
    return NAME_RE.test(n) ? n : '';
  }
  async function readSource(msg) {
    if (busy || !onScreen(msg)) return;
    if (!NAME_RE.test(st.name)) return tell(msg, 'Give the server a name: lower-case letters, digits, - and _, up to 20');
    const src = sourceBody();
    if (src.kind === 'url' ? !src.url : !String(src.text || '').trim()) {
      return tell(msg, src.kind === 'file' ? 'Choose a file first' : src.kind === 'url' ? 'Enter the spec\'s URL' : 'Paste at least one curl call');
    }
    busy = true;
    tell(msg, src.kind === 'url' ? 'Fetching the spec…' : 'Reading…', '');
    const r = await api('POST', IMPORT_PATH, { ...src, name: st.name });
    busy = false;
    if (!onScreen(msg)) return;
    if (!r.ok) return tell(msg, errorOf(r));
    st.imp = r.data;
    st.picks = new Set(r.data.picked || []);
    pickStep();
  }

  // ── 2 · Pick tools ──
  function pickStep(note = '') {
    const imp = st.imp;
    const body = h(doc, 'div', 'mcp-api');
    const about = [imp.title, imp.version === 'curl' ? 'from curl calls' : `${imp.version === '2' ? 'Swagger 2.0' : 'OpenAPI 3'}`,
      plural(imp.operations.length, 'operation')].filter(Boolean).join(' · ');
    body.append(steps(1), h(doc, 'p', 'hint', about));
    const meter = h(doc, 'div', 'mcp-api-meter');
    const meterHead = h(doc, 'span', 'mcp-api-meter-head');
    const bar = h(doc, 'div', 'mcp-api-bar');
    const fill = h(doc, 'div', 'mcp-api-bar-fill');
    bar.appendChild(fill);
    const meterHint = h(doc, 'span', 'hint');
    meter.append(meterHead, bar, meterHint);
    const filter = h(doc, 'input', 'input mcp-api-filter');
    Object.assign(filter, { type: 'search', placeholder: 'Filter by name or path', value: st.filter });
    filter.setAttribute('aria-label', 'Filter operations');
    const list = h(doc, 'div', 'mcp-api-ops');
    list.setAttribute('role', 'list');
    const rows = [];
    const sync = () => {
      const picked = imp.operations.filter((o) => st.picks.has(o.id));
      const m = meterText(picked.length, picked.reduce((n, o) => n + toolTokens(o), 0));
      meterHead.textContent = m.head;
      meterHint.textContent = m.hint;
      meterHint.className = `hint${m.tone ? ` ${m.tone}` : ''}`;
      fill.style.width = `${Math.min(100, Math.max(2, Math.round((picked.length / API_TOOL_MAX) * 100)))}%`;
      fill.className = `mcp-api-bar-fill${m.tone ? ` ${m.tone}` : ''}`;
      const q = st.filter.trim().toLowerCase();
      for (const { op, el, cb } of rows) {
        cb.checked = st.picks.has(op.id);
        el.classList.toggle('on', cb.checked);
        el.hidden = (!!q && !`${op.name} ${op.path} ${op.method}`.toLowerCase().includes(q)) || (!!st.tag && op.tag !== st.tag);
      }
    };
    for (const op of imp.operations) {
      const el = h(doc, 'label', 'mcp-api-op');
      el.setAttribute('role', 'listitem');
      el.dataset.op = op.id;
      const cb = h(doc, 'input', 'mcp-api-pick');
      cb.type = 'checkbox';
      cb.disabled = !!op.skipped;
      cb.setAttribute('aria-label', `Use ${op.name}`);
      cb.addEventListener('change', () => { if (cb.checked) st.picks.add(op.id); else st.picks.delete(op.id); sync(); });
      const { method, main, tags } = opParts(doc, op);
      el.append(cb, method, main, tags);
      if (op.skipped) el.classList.add('cx-greyed');
      rows.push({ op, el, cb });
      list.appendChild(el);
    }
    filter.addEventListener('input', () => { st.filter = filter.value; sync(); });
    const head = h(doc, 'div', 'mcp-api-pick-head');
    head.appendChild(filter);
    // The spec's tags (each operation's first), shown only when it has some: a curl paste has none.
    const tags = [...new Set(imp.operations.map((o) => o.tag).filter(Boolean))].sort();
    if (tags.length) {
      if (!tags.includes(st.tag)) st.tag = '';
      const sel = h(doc, 'select', 'select mcp-api-tag');
      sel.setAttribute('aria-label', 'Tag');
      sel.append(Object.assign(h(doc, 'option', '', 'All tags'), { value: '' }), ...tags.map((t) => Object.assign(h(doc, 'option', '', t), { value: t })));
      sel.value = st.tag;
      sel.addEventListener('change', () => { st.tag = sel.value; sync(); });
      head.appendChild(sel);
    }
    head.appendChild(meter);
    body.append(head, list);
    if ((imp.warnings || []).length) {
      const ul = h(doc, 'ul', 'mcp-imp-warn');
      for (const w of imp.warnings) ul.appendChild(h(doc, 'li', '', w));
      body.appendChild(ul);
    }
    const msg = msgLine();
    if (note) tell(msg, note);
    body.appendChild(msg);
    sync();
    shownMsg = msg;
    open(`Connect an API · ${st.name}`, body, [
      ['Back', 'btn btn-sm', () => { if (!busy) sourceStep(); }],
      ['Cancel', 'btn btn-sm', close],
      ['Next: sign in and test', 'btn btn-primary btn-sm', () => draftPicked(msg)],
    ]);
  }
  async function draftPicked(msg) {
    if (busy || !onScreen(msg)) return;
    if (!st.picks.size) return tell(msg, 'Pick at least one operation');
    if (st.picks.size > API_TOOL_MAX) return tell(msg, `At most ${API_TOOL_MAX} tools: untick some`);
    busy = true;
    tell(msg, 'Building the definition…', '');
    const r = await api('POST', IMPORT_PATH, { ...sourceBody(), name: st.name, picked: [...st.picks] });
    busy = false;
    if (!onScreen(msg)) return;
    if (!r.ok) return tell(msg, errorOf(r));
    const d = r.data.draft;
    const problems = (d.problems || []).map((p) => `${p.id}: ${p.errors.join('; ')}`);
    if ((d.errors || []).length) return tell(msg, d.errors.join('; '));
    st.draft = d;
    st.mode = signShape(d.def);
    st.oauthIn = { tokenUrl: d.def.oauth?.tokenUrl || '', scopes: (d.def.oauth?.scopes || []).join(' ') };
    for (const f of d.def.fields || []) if (!f.secret && f.default !== undefined && st.values[f.key] === undefined) st.values[f.key] = String(f.default);
    signStep(problems.length ? `Left out: ${problems.join(' · ')}` : '');
  }

  // ── 3 · Sign in and test ──
  /** The draft plus the headers added here, each a secret field of its own. */
  /** The draft signed in the chosen way: an access token (Authorization: Bearer) or OAuth client credentials. */
  function shaped() {
    const def = structuredClone(st.draft.def);
    const orig = signShape(def);
    const free = (base) => { let k = base; for (let i = 2; (def.fields || []).some((f) => f.key === k); i += 1) k = `${base}${i}`; return k; };
    if (orig === 'token' && st.mode === 'oauth') {
      const [hk, hv] = bearerHeader(def);
      delete def.headers[hk];
      if (!Object.keys(def.headers).length) delete def.headers;
      def.fields = def.fields.filter((f) => f.key !== hv.field);
      const id = free('client_id');
      def.fields.push({ key: id, label: 'Client ID', required: true });
      const secret = free('client_secret');
      def.fields.push({ key: secret, label: 'Client secret', secret: true, required: true });
      def.oauth = { tokenUrl: '', clientId: { field: id }, clientSecret: { field: secret } };
    } else if (orig === 'oauth' && st.mode === 'token') {
      const gone = new Set([def.oauth.clientId?.field, def.oauth.clientSecret?.field]);
      delete def.oauth;
      def.fields = def.fields.filter((f) => !gone.has(f.key));
      const key = free('token');
      def.fields.push({ key, label: 'Bearer token', secret: true, required: true });
      def.headers = { ...(def.headers || {}), Authorization: { field: key, prefix: 'Bearer ' } };
    }
    if (def.oauth) {
      def.oauth.tokenUrl = st.oauthIn.tokenUrl.trim();
      const scopes = st.oauthIn.scopes.split(/[\s,]+/).filter(Boolean);
      if (scopes.length) def.oauth.scopes = scopes; else delete def.oauth.scopes;
    }
    return def;
  }
  function defToSave() {
    const def = shaped();
    for (const x of st.extra) {
      def.fields = [...(def.fields || []), { key: x.key, label: x.name, secret: true, required: true }];
      def.headers = { ...(def.headers || {}), [x.name]: { field: x.key } };
    }
    return def;
  }
  function nextHeaderKey() {
    const taken = new Set([...(shaped().fields || []).map((f) => f.key), ...st.extra.map((x) => x.key)]);
    let i = 1;
    while (taken.has(`header${i}`)) i += 1;
    return `header${i}`;
  }
  function signStep(note = '', tone = '') {
    const def = shaped();
    const body = h(doc, 'div', 'mcp-api');
    body.append(steps(2));
    const grid = h(doc, 'div', 'mcp-api-sign');
    const left = h(doc, 'div', 'mcp-api-col');
    const base = Array.isArray(def.url) ? def.url.map((p) => (typeof p === 'string' ? p : `{${p.field}}`)).join('') : def.url;
    left.append(h(doc, 'p', 'hint', `Base URL: ${base}`));
    const secretInput = (key) => {
      const input = h(doc, 'input', 'input mono');
      Object.assign(input, { type: 'password', autocomplete: 'new-password', spellcheck: false, value: st.secrets[key] ?? '' });
      if (st.sent.has(key)) input.placeholder = 'Saved · type to replace';
      input.dataset.field = key;
      input.addEventListener('input', () => { st.secrets[key] = input.value; });
      return input;
    };
    if (st.mode) {
      const seg = h(doc, 'div', 'seg mcp-api-mode');
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', 'Sign in with');
      for (const [mode, label] of [['token', 'Access token'], ['oauth', 'Client credentials']]) {
        const b = h(doc, 'button', 'mcp-api-mode-btn', label);
        b.type = 'button';
        b.dataset.mode = mode;
        b.setAttribute('aria-pressed', String(st.mode === mode));
        b.addEventListener('click', () => { if (busy || st.mode === mode) return; st.mode = mode; signStep(); });
        seg.appendChild(b);
      }
      left.appendChild(seg);
    }
    if (def.oauth) {
      for (const [key, label, ph] of [['tokenUrl', 'Token URL', 'https://auth.example.com/oauth/token'], ['scopes', 'Scopes (optional)', 'read:items']]) {
        const field = h(doc, 'label', 'mcp-api-field');
        const input = h(doc, 'input', 'input mono');
        Object.assign(input, { type: key === 'tokenUrl' ? 'url' : 'text', value: st.oauthIn[key], placeholder: ph, autocomplete: 'off', spellcheck: false });
        input.dataset.oauth = key;
        input.addEventListener('input', () => { st.oauthIn[key] = input.value; });
        field.append(h(doc, 'span', '', label), input);
        left.appendChild(field);
      }
    }
    for (const f of def.fields || []) {
      const field = h(doc, 'label', 'mcp-api-field');
      let input;
      if (f.secret) input = secretInput(f.key);
      else {
        input = h(doc, 'input', 'input');
        Object.assign(input, { type: 'text', autocomplete: 'off', spellcheck: false, value: st.values[f.key] ?? '' });
        input.dataset.field = f.key;
        input.addEventListener('input', () => { st.values[f.key] = input.value; });
      }
      field.append(h(doc, 'span', '', `${f.label || f.key}${f.required ? '' : ' (optional)'}`), input);
      left.appendChild(field);
    }
    for (const x of st.extra) {
      const row = h(doc, 'div', 'mcp-api-head-row');
      const nameField = h(doc, 'label', 'mcp-api-field');
      const nameIn = h(doc, 'input', 'input mono mcp-api-head-name');
      Object.assign(nameIn, { type: 'text', value: x.name, autocomplete: 'off', spellcheck: false, placeholder: 'X-App-Id', maxLength: 64 });
      nameIn.addEventListener('input', () => { x.name = nameIn.value.trim(); });
      nameField.append(h(doc, 'span', '', 'Header'), nameIn);
      const valueField = h(doc, 'label', 'mcp-api-field');
      valueField.append(h(doc, 'span', '', 'Value'), secretInput(x.key));
      const rm = h(doc, 'button', 'btn btn-quiet btn-sm', 'Remove');
      rm.type = 'button';
      rm.setAttribute('aria-label', `Remove header ${x.name || ''}`.trim());
      rm.addEventListener('click', () => { if (busy) return; st.extra = st.extra.filter((y) => y !== x); delete st.secrets[x.key]; signStep(); });
      row.append(nameField, valueField, rm);
      left.appendChild(row);
    }
    const add = h(doc, 'button', 'btn btn-sm mcp-api-add-head', 'Add a header');
    add.type = 'button';
    add.addEventListener('click', () => { if (busy) return; st.extra.push({ key: nextHeaderKey(), name: '' }); signStep(); });
    left.appendChild(add);
    if (sets.length) {
      const field = h(doc, 'label', 'mcp-api-field');
      const sel = h(doc, 'select', 'select mcp-api-set');
      for (const x of sets) sel.appendChild(Object.assign(h(doc, 'option', '', x.name), { value: x.id }));
      sel.value = st.set;
      sel.disabled = st.saved;
      sel.addEventListener('change', () => { st.set = sel.value; });
      field.append(h(doc, 'span', '', 'Turn it on in'), sel);
      left.appendChild(field);
    }
    const writes = def.tools.filter((t) => t.changesData && !t.off).map((t) => t.name);
    if (writes.length) {
      left.append(h(doc, 'p', 'mcp-api-note warn',
        `${writes.join(', ')} ${writes.length === 1 ? 'changes' : 'change'} data: agents can use ${writes.length === 1 ? 'it' : 'them'} with this sign-in.`));
    }
    const right = h(doc, 'div', 'mcp-api-col');
    right.append(h(doc, 'b', '', 'Test'));
    const result = h(doc, 'div', 'mcp-api-result');
    result.setAttribute('aria-live', 'polite');
    if (st.result) {
      const ul = h(doc, 'ul', 'mcp-api-checks');
      for (const [t, text] of st.result.lines) ul.appendChild(h(doc, 'li', t, text));
      result.appendChild(ul);
      if (st.result.sample) result.appendChild(h(doc, 'pre', 'mono mcp-api-sample', st.result.sample));
    }
    right.appendChild(result);
    grid.append(left, right);
    const msg = msgLine();
    if (note) tell(msg, note, tone);
    body.append(grid, msg);
    shownMsg = msg;
    const test = [st.tested ? 'Test again' : 'Test', st.passed ? 'btn btn-sm' : 'btn btn-primary btn-sm', () => runTest(msg)];
    const actions = st.passed ? [['Cancel', 'btn btn-sm', close], test, ['Save', 'btn btn-primary btn-sm', finish]]
      : st.tested ? [['Cancel', 'btn btn-sm', close], ['Save anyway', 'btn btn-sm', finish], test]
        : [['Back', 'btn btn-sm', () => { if (!busy) pickStep(); }], ['Cancel', 'btn btn-sm', close], test];
    open(`Connect an API · ${st.name}`, body, actions);
  }
  function finish() {
    if (busy) return;
    st.kept = true;
    closed = true;
    modal.close();
    void onDone({ name: st.name, set: st.set });
  }
  async function runTest(msg) {
    if (busy || !onScreen(msg)) return;
    const def = defToSave();
    const has = (f) => (f.secret ? st.sent.has(f.key) || !!String(st.secrets[f.key] ?? '').trim() : !!String(st.values[f.key] ?? '').trim());
    const missing = (def.fields || []).filter((f) => f.required && !has(f));
    const names = st.extra.map((x) => x.name.toLowerCase());
    const badHeader = st.extra.find((x) => !HEADER_RE.test(x.name));
    if (badHeader) return tell(msg, badHeader.name ? `${badHeader.name} is not a header name` : 'Name each added header');
    if (new Set(names).size !== names.length || names.some((n) => Object.keys(st.draft.def.headers || {}).some((k) => k.toLowerCase() === n))) {
      return tell(msg, 'Each header can be set once');
    }
    if (def.oauth && !/^https?:\/\/\S+$/.test(def.oauth.tokenUrl)) return tell(msg, 'Fill in the token URL');
    if (missing.length) return tell(msg, `Fill in ${missing.map((f) => f.label || f.key).join(', ')}`);
    busy = true;
    tell(msg, 'Testing…', '');
    const fail = (text) => { busy = false; if (onScreen(msg)) tell(msg, text); };
    const saved = st.saved ? await api('PUT', `/api/mcp/servers/${encodeURIComponent(serverId())}`, def)
      : await api('POST', '/api/mcp/servers', { name: st.name, ...def });
    if (!saved.ok) return fail(errorOf(saved));
    st.saved = true;
    if (!st.set) {
      busy = false;
      st.passed = true;
      st.result = { lines: [['', 'It is in no set yet: turn it on in a set to test it.']], sample: '' };
      if (onScreen(msg)) signStep();
      return;
    }
    const keys = new Set((def.fields || []).map((f) => f.key));
    const values = Object.fromEntries(Object.entries(st.values).filter(([k, v]) => keys.has(k) && String(v).trim() !== ''));
    const secrets = Object.fromEntries(Object.entries(st.secrets).filter(([k, v]) => keys.has(k) && String(v).trim() !== ''));
    const member = `/api/mcp/sets/${encodeURIComponent(st.set)}/members/${encodeURIComponent(serverId())}`;
    const put = await api('PUT', member, { enabled: true, values, secrets });
    if (!put.ok) return fail(`It could not be turned on in the set: ${errorOf(put)}`);
    for (const k of Object.keys(secrets)) st.sent.add(k);
    st.secrets = {};
    const lines = [];
    let sample = '';
    let passed = false;
    let refused = false;
    const t = await api('POST', `${member}/test`);
    if (!t.ok || !t.data?.ok) {
      refused = t.ok && t.data?.error === 'token rejected';
      lines.push(['err', `Test failed: ${t.ok ? t.data?.error || 'no answer' : errorOf(t)}`]);
    } else {
      lines.push(['ok', `Bridge started, ${plural((t.data.tools || []).length, 'tool')} listed`]);
      const tool = tryableTool(def);
      if (!tool) {
        passed = true;
        lines.push(['', 'No read-only tool runs without inputs, so the sign-in was not tried.']);
      } else {
        const c = await api('POST', `${member}/call`, { tool: tool.name, arguments: {} });
        if (!c.ok) lines.push(['err', `${tool.name}: ${errorOf(c)}`]);
        else if (c.data.rejected) {
          refused = true;
          const text = c.data.text || '';
          const status = (text.match(/HTTP \d{3}[^:]*/) || [''])[0];
          lines.push(['err', `${/^sign-in failed/.test(text) ? 'The token endpoint refused the client ID or secret' : 'The API refused the sign-in'}${status ? ` (${status})` : ''}`]);
          sample = text;
        }
        else if (!c.data.ok) { lines.push(['err', `${tool.name} failed${c.data.ms != null ? ` in ${c.data.ms} ms` : ''}`]); sample = c.data.text || c.data.error || ''; }
        else { passed = true; lines.push(['ok', `Sign-in accepted: ${tool.name} answered in ${c.data.ms} ms`]); sample = c.data.text || ''; }
      }
    }
    busy = false;
    st.tested = true;
    st.passed = passed;
    st.result = { lines, sample };
    if (!onScreen(msg)) return;
    signStep(passed ? '' : refused ? 'Correct the sign-in and test again.' : 'Fix what failed and test again.', passed ? '' : 'err');
  }

  sourceStep();
}
