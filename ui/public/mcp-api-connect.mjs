// ui/public/mcp-api-connect.mjs
// Connectors › MCP servers › Connect an API (plans/api-servers-plan.md PR 3, behind the apiServers flag): three steps in
// the Connectors page's centred dialog.
//   1 Source: an OpenAPI 3 / Swagger 2.0 file, a link, or pasted curl calls, and the server's name
//     (POST /api/mcp/api/import: nothing is saved).
//   2 Pick tools: every operation found, read-only ones picked; a tool that changes data stays off until ticked, one that
//     cannot be a tool says why. A meter counts the tools against the limit (40, a warning from 15).
//   3 Sign in and test: the definition's fields (secrets as password inputs), the set to turn it on in, then Save and
//     test: POST /api/mcp/servers, PUT the membership, POST …/test, and one read-only tool tried once (POST …/call).
// `modal` is the shared dialog (connectors-layers.mjs). Text goes in with textContent only; a secret typed here is sent
// once, in the membership PUT, and never painted back.

export const API_TOOL_MAX = 40;
export const API_TOOL_WARN = 15;
const IMPORT_PATH = `/api/mcp/api/import`;
const KINDS = [['file', 'OpenAPI or Swagger file'], ['url', 'Link to a spec'], ['curl', 'Paste curl calls']];
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,19}$/;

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
  return { head, hint: `Fewer than ${API_TOOL_WARN} tools keeps agents choosing well`, tone: '' };
}

/** The tool to try once after Save: the first picked tool that changes no data and needs no input without a default. */
export function tryableTool(def) {
  return (def?.tools || []).find((t) => !t.off && !t.changesData
    && Object.values(t.input || {}).every((p) => !p.required || p.default !== undefined)) || null;
}

/** Open the wizard. `sets` ([{ id, name }]) are the sets it can turn the server on in; `onDone({ name, set })` runs
 *  after Done, `onChanged()` once a server was saved (also when the dialog closes before Done). */
export function openApiConnect({ api, modal, doc = globalThis.document, sets = [], initialSet = 'general', onDone = () => {}, onChanged = () => {} }) {
  const st = { kind: 'file', text: '', fileName: '', url: '', curl: '', name: '', imp: null, picks: new Set(), filter: '', tag: '',
    draft: null, values: {}, secrets: {}, set: sets.some((x) => x.id === initialSet) ? initialSet : (sets[0]?.id ?? null), saved: false };
  let busy = false;
  let closed = false;
  let shownMsg = null;
  const close = () => {
    closed = true;
    modal.close();
    if (st.saved) void onChanged();
  };
  const onScreen = (node) => !closed && node === shownMsg && (typeof modal.shows !== 'function' || modal.shows(node));
  const open = (title, body, actions) => {
    modal.open(title, body, actions, { width: 'lg' });
    if (modal.afterClose) modal.afterClose(close);
  };
  const msgLine = () => { const m = h(doc, 'p', 'form-msg'); m.setAttribute('aria-live', 'polite'); return m; };
  const tell = (msg, text, kind = 'err') => { msg.textContent = text; msg.className = `form-msg${kind ? ` ${kind}` : ''}`; };
  const errorOf = (r) => (r.data && r.data.error) || `HTTP ${r.status}`;
  const steps = (at) => {
    const ol = h(doc, 'ol', 'mcp-api-steps');
    ['Source', 'Pick tools', 'Sign in and test'].forEach((t, i) => {
      const li = h(doc, 'li', i < at ? 'done' : i === at ? 'now' : '', t);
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
    body.append(steps(0), h(doc, 'p', 'hint', 'Where does the API\'s description come from? Worca reads it here and saves nothing until the last step.'));
    const tabs = h(doc, 'div', 'mcp-api-tabs');
    tabs.setAttribute('role', 'tablist');
    const pane = h(doc, 'div', 'mcp-api-pane');
    const paint = () => {
      for (const b of tabs.children) { const on = b.dataset.kind === st.kind; b.setAttribute('aria-selected', String(on)); b.classList.toggle('on', on); }
      pane.replaceChildren();
      if (st.kind === 'file') {
        const label = h(doc, 'label', 'mcp-api-drop');
        const input = h(doc, 'input', 'mcp-api-file');
        Object.assign(input, { type: 'file', accept: '.json,.yaml,.yml,application/json,application/yaml,text/yaml' });
        const name = h(doc, 'span', 'mcp-api-file-name', st.fileName ? `${st.fileName} · read` : 'Choose openapi.yaml or swagger.json');
        input.addEventListener('change', async () => {
          const f = input.files && input.files[0];
          if (!f) return;
          if (f.size > 5 * 1024 * 1024) { tell(msg, 'The file is over 5 MB'); return; }
          st.text = await f.text();
          st.fileName = f.name;
          if (!st.name) st.name = suggestName(f.name.replace(/\.(json|ya?ml)$/i, ''));
          nameIn.value = st.name;
          name.textContent = `${f.name} · read`;
          tell(msg, '', '');
        });
        label.append(input, name, h(doc, 'span', 'hint', 'OpenAPI 3 or Swagger 2.0, JSON or YAML, up to 5 MB.'));
        pane.appendChild(label);
      } else if (st.kind === 'url') {
        const field = h(doc, 'label', 'mcp-api-field');
        const input = h(doc, 'input', 'input mono mcp-api-url');
        Object.assign(input, { type: 'url', value: st.url, placeholder: 'https://api.example.com/openapi.json', autocomplete: 'off', spellcheck: false });
        input.addEventListener('input', () => { st.url = input.value; });
        field.append(h(doc, 'span', '', 'Spec URL'), input,
          h(doc, 'span', 'hint', 'https only (plain http only to this machine). No sign-in is sent: for a spec behind one, download it and choose the file.'));
        pane.appendChild(field);
      } else {
        const field = h(doc, 'label', 'mcp-api-field');
        const ta = h(doc, 'textarea', 'input mono mcp-api-curl');
        Object.assign(ta, { rows: 7, value: st.curl, spellcheck: false, placeholder: 'curl -H "Authorization: Bearer …" https://api.example.com/v1/items?limit=10' });
        ta.addEventListener('input', () => { st.curl = ta.value; });
        field.append(h(doc, 'span', '', 'curl calls, one or more'), ta,
          h(doc, 'span', 'hint', 'Each call becomes a tool. Tokens and passwords in them are dropped: you enter the sign-in once, in the last step.'));
        pane.appendChild(field);
      }
    };
    for (const [kind, label] of KINDS) {
      const b = h(doc, 'button', 'btn btn-sm mcp-api-tab', label);
      Object.assign(b, { type: 'button' });
      b.dataset.kind = kind;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => { st.kind = kind; paint(); });
      tabs.appendChild(b);
    }
    const nameField = h(doc, 'label', 'mcp-api-field mcp-api-name-field');
    const nameIn = h(doc, 'input', 'input mono mcp-api-name');
    Object.assign(nameIn, { type: 'text', value: st.name, maxLength: 20, autocomplete: 'off', spellcheck: false, placeholder: 'testlab' });
    nameIn.addEventListener('input', () => { st.name = nameIn.value.trim(); });
    nameField.append(h(doc, 'span', '', 'Server name'), nameIn, h(doc, 'span', 'hint', 'Agents see its tools as <name>__<tool>.'));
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
    body.append(steps(1), h(doc, 'p', 'hint', `${about}. Each picked operation becomes one tool. Read-only ones are picked for you; a tool that changes data stays off until you tick it.`));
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
      const method = h(doc, 'span', `mcp-api-method m-${op.method.toLowerCase()}`, op.method);
      const main = h(doc, 'span', 'mcp-api-op-main');
      const line = h(doc, 'span', 'mcp-api-op-line');
      line.append(h(doc, 'b', 'mono', op.name), h(doc, 'span', 'mono hint', op.path));
      main.append(line);
      const desc = op.description && op.description !== `${op.method} ${op.path}` ? op.description : '';
      if (desc) main.append(h(doc, 'span', 'hint', desc));
      if (op.skipped) main.append(h(doc, 'span', 'hint err', typeof op.skipped === 'string' ? op.skipped : 'cannot be a tool'));
      const tags = h(doc, 'span', 'mcp-api-tags');
      if (op.changesData) tags.append(h(doc, 'span', 'badge amber', 'Changes data'));
      if (op.deprecated) tags.append(h(doc, 'span', 'badge', 'Deprecated'));
      if (op.skipped) tags.append(h(doc, 'span', 'badge red', 'Can\'t be a tool'));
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
    for (const f of d.def.fields || []) if (!f.secret && f.default !== undefined && st.values[f.key] === undefined) st.values[f.key] = String(f.default);
    signStep(problems.length ? `Left out: ${problems.join(' · ')}` : '');
  }

  // ── 3 · Sign in and test ──
  function signStep(note = '') {
    const def = st.draft.def;
    const body = h(doc, 'div', 'mcp-api');
    body.append(steps(2));
    const grid = h(doc, 'div', 'mcp-api-sign');
    const left = h(doc, 'div', 'mcp-api-col');
    const base = Array.isArray(def.url) ? def.url.map((p) => (typeof p === 'string' ? p : `{${p.field}}`)).join('') : def.url;
    left.append(h(doc, 'p', 'hint', `Base URL: ${base}`));
    const inputs = [];
    for (const f of def.fields || []) {
      const field = h(doc, 'label', 'mcp-api-field');
      const input = h(doc, 'input', `input${f.secret ? ' mono' : ''}`);
      Object.assign(input, { type: f.secret ? 'password' : 'text', autocomplete: f.secret ? 'new-password' : 'off', spellcheck: false });
      input.dataset.field = f.key;
      input.value = f.secret ? '' : (st.values[f.key] ?? '');
      input.addEventListener('input', () => { (f.secret ? st.secrets : st.values)[f.key] = input.value; });
      field.append(h(doc, 'span', '', `${f.label || f.key}${f.required ? '' : ' (optional)'}`), input);
      if (f.secret) field.append(h(doc, 'span', 'hint', 'Kept as a secret of the set, never in the definition.'));
      inputs.push(input);
      left.appendChild(field);
    }
    if (sets.length) {
      const field = h(doc, 'label', 'mcp-api-field');
      const sel = h(doc, 'select', 'select mcp-api-set');
      for (const x of sets) sel.appendChild(Object.assign(h(doc, 'option', '', x.name), { value: x.id }));
      sel.value = st.set;
      sel.addEventListener('change', () => { st.set = sel.value; });
      field.append(h(doc, 'span', '', 'Turn it on in'), sel);
      left.appendChild(field);
    }
    const writes = def.tools.filter((t) => t.changesData && !t.off).map((t) => t.name);
    left.append(h(doc, 'p', `mcp-api-note${writes.length ? ' warn' : ''}`, writes.length
      ? `${writes.join(', ')} ${writes.length === 1 ? 'changes' : 'change'} data: agents can use ${writes.length === 1 ? 'it' : 'them'} with this sign-in.`
      : 'No tool that changes data is on.'));
    const right = h(doc, 'div', 'mcp-api-col');
    right.append(h(doc, 'b', '', 'Test'), h(doc, 'p', 'hint', 'Save and test starts the API bridge, lists the tools and tries one read-only tool once.'));
    const result = h(doc, 'div', 'mcp-api-result');
    result.setAttribute('aria-live', 'polite');
    result.append(h(doc, 'p', 'hint', `Saves ${st.name} with ${plural(def.tools.length, 'tool')}.`));
    right.appendChild(result);
    grid.append(left, right);
    const msg = msgLine();
    if (note) tell(msg, note, '');
    body.append(grid, msg);
    shownMsg = msg;
    const actions = st.saved
      ? [['Done', 'btn btn-primary btn-sm', finish]]
      : [['Back', 'btn btn-sm', () => { if (!busy) pickStep(); }], ['Cancel', 'btn btn-sm', close], ['Save and test', 'btn btn-primary btn-sm', () => saveAndTest(msg, result, inputs)]];
    open(`Connect an API · ${st.name}`, body, actions);
  }
  function finish() {
    closed = true;
    modal.close();
    void onDone({ name: st.name, set: st.set });
  }
  async function saveAndTest(msg, result, inputs) {
    if (busy || !onScreen(msg)) return;
    const def = st.draft.def;
    const missing = (def.fields || []).filter((f) => f.required && !String((f.secret ? st.secrets : st.values)[f.key] ?? '').trim());
    if (missing.length) return tell(msg, `Fill in ${missing.map((f) => f.label || f.key).join(', ')}`);
    busy = true;
    tell(msg, 'Saving…', '');
    const add = await api('POST', '/api/mcp/servers', { name: st.name, ...def });
    if (!add.ok) { busy = false; if (onScreen(msg)) tell(msg, errorOf(add)); return; }
    st.saved = true;
    const serverId = add.data?.id || `manual:${st.name}`;
    for (const i of inputs) if (i.type === 'password') i.value = '';
    if (!st.set) {
      busy = false;
      if (!onScreen(msg)) return;
      tell(msg, `Saved ${st.name}. It is in no set yet: turn it on in a set to test it.`, 'ok');
      return signStepSaved(result);
    }
    const values = Object.fromEntries(Object.entries(st.values).filter(([, v]) => String(v).trim() !== ''));
    const secrets = Object.fromEntries(Object.entries(st.secrets).filter(([, v]) => String(v).trim() !== ''));
    st.secrets = {};
    const member = `/api/mcp/sets/${encodeURIComponent(st.set)}/members/${encodeURIComponent(serverId)}`;
    const put = await api('PUT', member, { enabled: true, values, secrets });
    if (!put.ok) {
      busy = false;
      if (!onScreen(msg)) return;
      tell(msg, `Saved ${st.name}, but it could not be turned on in the set: ${errorOf(put)}`);
      return signStepSaved(result);
    }
    tell(msg, 'Testing…', '');
    const test = await api('POST', `${member}/test`);
    const lines = [];
    if (!test.ok || !test.data?.ok) lines.push(['err', `Test failed: ${test.ok ? test.data?.error || 'no answer' : errorOf(test)}`]);
    else lines.push(['ok', `Bridge started, ${plural((test.data.tools || []).length, 'tool')} listed`]);
    let sample = '';
    const t = test.ok && test.data?.ok ? tryableTool(def) : null;
    if (t) {
      const c = await api('POST', `${member}/call`, { tool: t.name, arguments: {} });
      if (!c.ok) lines.push(['err', `${t.name}: ${errorOf(c)}`]);
      else if (!c.data.ok) { lines.push(['err', `${t.name} failed${c.data.ms != null ? ` in ${c.data.ms} ms` : ''}`]); sample = c.data.text || c.data.error || ''; }
      else { lines.push(['ok', `${t.name} answered in ${c.data.ms} ms`]); sample = c.data.text || ''; }
    } else if (test.ok && test.data?.ok) lines.push(['', 'No read-only tool can be tried without inputs.']);
    busy = false;
    if (!onScreen(msg)) return;
    tell(msg, `Saved ${st.name} in ${(sets.find((x) => x.id === st.set) || {}).name || st.set}.`, 'ok');
    signStepSaved(result, lines, sample);
  }
  /** After a save: Back and Cancel go (the server exists now), Done closes. */
  function signStepSaved(result, lines = [], sample = '') {
    result.replaceChildren();
    const ul = h(doc, 'ul', 'mcp-api-checks');
    for (const [tone, text] of lines) ul.appendChild(h(doc, 'li', tone, text));
    if (lines.length) result.appendChild(ul);
    if (sample) result.appendChild(h(doc, 'pre', 'mono mcp-api-sample', sample));
    const actions = [['Done', 'btn btn-primary btn-sm', finish]];
    modal.open(`Connect an API · ${st.name}`, shownMsg.parentNode, actions, { width: 'lg' });
    if (modal.afterClose) modal.afterClose(close);
  }

  sourceStep();
}
