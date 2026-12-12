// test/ui-agent-editor.test.mjs — jsdom tests for the in-card agent editor pane.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { lastToast, cardAlertOf } from './helpers/feedback.mjs';
import { checkRows } from './helpers/rows.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);

const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));

const AGENTS = [
  { key: 'planner', displayName: 'Plan', description: 'architecture', color: 'violet', runnerType: 'producer',
    metaVersion: 2, order: 1, origin: 'builtin', portSummary: 'Reads task; produces plan.',
    inputs: [{ id: 'task', type: 'md' }],
    outputs: [{ id: 'plan', type: 'md', filename: '{base}.md', store: 'project' }] },
  { key: 'docsWriter', displayName: 'Docs Writer', description: 'writes docs', color: 'green', runnerType: 'verifier',
    metaVersion: 2, order: 42, origin: 'user', portSummary: 'Reads plan; produces review.',
    verdict: { filename: 'docs-review.json' },
    inputs: [{ id: 'plan', type: 'md' }],
    outputs: [{ id: 'review', type: 'md', when: 'blocking', filename: 'docs-review.md' },
              { id: 'pass', type: 'void', when: 'clean' }] },
  // Description resolved from the .md frontmatter, not authored in the sidecar.
  { key: 'derivedDesc', displayName: 'Derived Desc', description: 'Came from the .md frontmatter.',
    descriptionDerived: true, color: 'blue', runnerType: 'producer', metaVersion: 2, order: 43, origin: 'user',
    inputs: [{ id: 'plan', type: 'md' }],
    outputs: [{ id: 'review', type: 'md', filename: 'review.md' }] },
];
const MOCK_ROLES = ['clarify', 'planner-plan', 'generic-producer', 'generic-verifier'];

class WSStub {
  constructor() { this.readyState = 1; this.sent = []; this._listeners = {}; WSStub.last = this; }
  send(s) { this.sent.push(typeof s === 'string' ? JSON.parse(s) : s); }
  close() {}
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  _open() { (this._listeners.open || []).forEach((fn) => fn({})); }
  deliver(obj) { (this._listeners.message || []).forEach((fn) => fn({ data: JSON.stringify(obj) })); }
}

async function boot({ fetchHandler } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  window.WebSocket = WSStub;
  window.confirm = () => true;
  window.fetch = (url, opts) => {
    const u = String(url);
    if (fetchHandler) { const r = fetchHandler(u, opts || {}); if (r) return r; }
    // GET /api/agents/:key -> the full v2 pair the editor pane renders from.
    const detail = u.match(/\/api\/agents\/([^/?]+)$/);
    if (detail && (!opts || !opts.method || opts.method === 'GET')) {
      const meta = AGENTS.find((a) => a.key === detail[1]);
      if (meta) return Promise.resolve({ ok: true, status: 200, json: async () => ({ meta, markdown: '# b\n' }) });
    }
    if (u.includes('/api/agents')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ agents: AGENTS, mockWriterRoles: MOCK_ROLES }) });
    if (u.includes('/api/projects')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ projects: [] }) });
    if (u.includes('/api/workspaces')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ workspaces: [] }) });
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ config: { steps: {}, customModels: [] }, models: [], efforts: [] }) });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await new Promise((r) => setTimeout(r, 0));
  if (WSStub.last) WSStub.last._open();
  return { window, ws: () => WSStub.last }; // ws accessor: Task 7's wizard tests destructure it
}
const click = (window, node) => node.dispatchEvent(new window.Event('click', { bubbles: true }));
const goAgents = async (window, key) => {
  window.location.hash = `workflows/agents/${key}`;
  window.dispatchEvent(new window.Event('hashchange'));
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
};

test('Edit opens the pane, fills fields via .value (markup inert), and PUTs the edited agent', async () => {
  const puts = [];
  const MD_XSS = '# body\n<img src=x onerror="boom()">\n';
  const { window } = await boot({
    fetchHandler: (u, opts) => {
      if (u.endsWith('/api/agents/docsWriter') && (!opts.method || opts.method === 'GET')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ meta: AGENTS[1], markdown: MD_XSS }) });
      }
      if (u.endsWith('/api/agents/docsWriter') && opts.method === 'PUT') {
        puts.push(JSON.parse(opts.body));
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ meta: { ...AGENTS[1], displayName: 'Docs v2' }, markdown: MD_XSS }) });
      }
      return null;
    },
  });
  await goAgents(window, 'docsWriter');
  const doc = window.document;
  const card = doc.querySelector('.agent-card[data-agent-key="docsWriter"]');
  click(window, card.querySelector('.agent-edit'));
  await new Promise((r) => setTimeout(r, 0));
  const pane = card.querySelector('.agent-edit-pane');
  assert.equal(pane.hidden, false, 'edit pane visible');
  const ta = card.querySelector('.agent-f-md');
  assert.equal(ta.value, MD_XSS, 'markdown bound via .value');
  assert.equal(ta.querySelector && ta.querySelector('img'), null, 'no element parsed (never innerHTML)');
  assert.equal(card.querySelector('.agent-f-name').value, 'Docs Writer');
  // the typed INPUT ports render as editable rows, not channel chips
  assert.deepEqual([...card.querySelectorAll('.agent-ports-in .port-row .pf-id')].map((i) => i.value), ['plan']);

  card.querySelector('.agent-f-name').value = 'Docs v2';
  ta.value = MD_XSS + 'edited\n';
  click(window, card.querySelector('.agent-edit-save'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(puts.length, 1);
  assert.equal(puts[0].meta.displayName, 'Docs v2');
  assert.deepEqual(puts[0].meta.inputs.map((p) => p.id), ['plan']);
  assert.equal(puts[0].meta.consumes, undefined, 'no channel fields are ever PUT');
  assert.equal(puts[0].markdown, MD_XSS + 'edited\n');
});

test('the card\'s Edit hides while its editor is open and comes back once Cancel closes it', async () => {
  const { window } = await boot();
  await goAgents(window, 'docsWriter');
  const card = window.document.querySelector('.agent-card[data-agent-key="docsWriter"]');
  const edit = card.querySelector('.agent-edit');
  click(window, edit);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(card.querySelector('.agent-edit-pane').hidden, false, 'editor open');
  assert.equal(edit.hidden, true, 'a second Edit would only repaint the open editor and drop unsaved work');
  assert.equal(card.querySelector('.agent-delete').hidden, false, 'Delete stays');
  click(window, card.querySelector('.agent-edit-cancel'));
  assert.equal(card.querySelector('.agent-edit-pane').hidden, true, 'editor closed');
  assert.equal(edit.hidden, false, 'Edit is back once the editor is closed');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(window.document.getElementById('wfv-sheet').hidden, true, 'Cancel closes the agent sheet');
  assert.equal(window.location.hash, '#workflows');
});

test('a derived description is shown as a placeholder, never pre-filled, and never PUT back', async () => {
  const puts = [];
  const derived = AGENTS[2];
  const { window } = await boot({
    fetchHandler: (u, opts) => {
      if (u.endsWith('/api/agents/derivedDesc') && (!opts.method || opts.method === 'GET')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ meta: derived, markdown: '# b' }) });
      }
      if (u.endsWith('/api/agents/derivedDesc') && opts.method === 'PUT') {
        puts.push(JSON.parse(opts.body));
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ meta: derived, markdown: '# b' }) });
      }
      return null;
    },
  });
  await goAgents(window, 'derivedDesc');
  const card = window.document.querySelector('.agent-card[data-agent-key="derivedDesc"]');
  click(window, card.querySelector('.agent-edit'));
  await new Promise((r) => setTimeout(r, 0));
  const desc = card.querySelector('.agent-f-desc');
  assert.equal(desc.value, '', 'computed text must not masquerade as authored input');
  assert.equal(desc.placeholder, derived.description, 'but the user still sees where the blurb comes from');
  click(window, card.querySelector('.agent-edit-save')); // save WITHOUT touching the description
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(puts.length, 1);
  assert.equal(puts[0].meta.description, '', 'a no-op save cannot freeze the fallback into the sidecar');
});

test('a 400 on save keeps the pane open and surfaces the store rule VERBATIM', async () => {
  const rule = 'outputs.review: md outputs require a filename template';
  const { window } = await boot({ fetchHandler: (u, opts) => (u.includes('/api/agents/docsWriter') && opts && opts.method === 'PUT'
    ? Promise.resolve({ ok: false, status: 400, json: async () => ({ error: rule }) })
    : null) });
  await goAgents(window, 'docsWriter');
  const card = window.document.querySelector('.agent-card[data-agent-key="docsWriter"]');
  click(window, card.querySelector('.agent-edit'));
  await new Promise((r) => setTimeout(r, 0));
  const pane = card.querySelector('.agent-edit-pane');
  click(window, pane.querySelector('.agent-edit-save'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pane.hidden, false, 'the pane stays open on a rejection');
  // #555: a refusal is a card alert above the editor's buttons, the rule verbatim.
  assert.deepEqual(cardAlertOf(pane), { title: 'Not saved', detail: rule }, 'verbatim — never re-worded');
  assert.ok(pane.querySelector('.card-alert').nextElementSibling.contains(pane.querySelector('.agent-edit-save')), 'directly above the action row');
  assert.equal(pane.querySelector('.agent-edit-save').dataset.fbState, undefined, 'a refusal never shows "Saved"');
  assert.equal(pane.querySelector('.agent-edit-save').disabled, false);
});

// MAJ-15 (UI half): a port change that strands a saved wire is reported by
// PUT /api/agents/:key as `warnings: [...]`. The save SUCCEEDED, so the banner
// must not read as an error — it names the pipelines the run gate will now refuse.
// MIN-19 (UI half): propagating a port change to a workspace variant is a SUCCESS,
// not a caveat — the banner names the variants and stays green.
test('a PUT result\'s warnings make a warn toast; updatedVariants make an ok toast naming them', async () => {
  const replies = [
    { meta: { key: 'docsWriter' }, markdown: '# b\n',
      warnings: ['saved pipelines reference a removed port: Docs Flow (n_d.review)'] },
    { meta: { key: 'docsWriter' }, markdown: '# b\n', warnings: [], updatedVariants: ['docsWriterWs'] },
  ];
  const { window } = await boot({ fetchHandler: (u, opts) => {
    if (u.includes('/api/agents/docsWriter') && opts && opts.method === 'PUT') {
      const body = replies.shift();
      return Promise.resolve({ ok: true, status: 200, json: async () => body });
    }
    return null;
  } });
  await goAgents(window, 'docsWriter');
  const editAndSave = async () => {
    const card = window.document.querySelector('.agent-card[data-agent-key="docsWriter"]');
    click(window, card.querySelector('.agent-edit'));
    await new Promise((r) => setTimeout(r, 0));
    click(window, card.querySelector('.agent-edit-save'));
    await new Promise((r) => setTimeout(r, 0));
  };
  await checkRows([
    { name: 'a PUT that returns warnings surfaces them beside the save confirmation', run: async () => {
      await editAndSave();
      assert.deepEqual(lastToast(window.document), { tone: 'warn', action: '',
        title: 'Agent saved. saved pipelines reference a removed port: Docs Flow (n_d.review)', detail: '' },
      'a saved-with-caveats result is a warn toast, not an error');
    } },
    { name: 'a PUT that updated workspace variants names them and stays an ok banner', run: async () => {
      await editAndSave();
      assert.deepEqual(lastToast(window.document), { tone: 'ok', title: 'Agent saved. Workspace variants updated', detail: 'docsWriterWs.', action: '' });
    } },
  ]);
});

test('Duplicate coerces the source icon: a legacy bare path is dropped, a clean one and a built-in\'s pass unchanged', async () => {
  const CLEAN = '<path d="M1 1h2"/>';
  const sources = { docsWriter: { ...AGENTS[1], icon: 'M12 2 L2 22 H22 Z', iconImage: 'data:image/png;base64,AAAA' }, planner: { ...AGENTS[0], icon: CLEAN } };
  const posts = [];
  const { window } = await boot({
    fetchHandler: (u, opts) => {
      const m = u.match(/\/api\/agents\/([^/?]+)$/);
      if (m && sources[m[1]] && (!opts.method || opts.method === 'GET')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ meta: sources[m[1]], markdown: '# b\n' }) });
      }
      if (u.endsWith('/api/agents') && opts.method === 'POST') {
        posts.push(JSON.parse(opts.body));
        return Promise.resolve({ ok: true, status: 201, json: async () => ({ meta: { ...AGENTS[1], key: 'copyKey' }, markdown: '# b\n' }) });
      }
      return null;
    },
  });
  await goAgents(window, 'docsWriter');
  const doc = window.document;
  click(window, doc.querySelector('.agent-card[data-agent-key="docsWriter"] .agent-duplicate'));
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts.length, 1, 'the copy is created, never refused over an untouched icon');
  assert.equal('icon' in posts[0].meta, false, 'a bare path is dropped, not sent');
  assert.equal(posts[0].meta.iconImage, 'data:image/png;base64,AAAA', 'iconImage is carried as is');
  await goAgents(window, 'planner');
  click(window, doc.querySelector('.agent-card[data-agent-key="planner"] .agent-duplicate'));
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts.length, 2);
  assert.equal(posts[1].meta.icon, CLEAN, 'a clean icon passes unchanged');
});

// ── the icon picker inside the form (agent-icon plan §4.5, D8, M1) ─────────────────────────────────────────────
const ICONS_OK = (u) => (u.endsWith('/api/agent-icons') ? Promise.resolve({ ok: true, status: 200, json: async () => ({ icons: [] }) }) : null);
const SVG_PASTE = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18"/></svg>';
const settleIcons = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
const typeInto = (window, node, value) => { node.value = value; node.dispatchEvent(new window.Event('input', { bubbles: true })); };

/** Boot, open docsWriter's editor (its stored meta overridden by `over`), record every PUT. */
async function openIconEditor({ over = {}, putReply } = {}) {
  const puts = [];
  const meta = { ...AGENTS[1], ...over };
  const { window } = await boot({
    fetchHandler: (u, opts) => {
      const icons = ICONS_OK(u);
      if (icons) return icons;
      if (u.endsWith('/api/agents/docsWriter') && (!opts.method || opts.method === 'GET')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ meta, markdown: '# b\n' }) });
      }
      if (u.endsWith('/api/agents/docsWriter') && opts.method === 'PUT') {
        puts.push(JSON.parse(opts.body));
        return Promise.resolve(putReply || { ok: true, status: 200, json: async () => ({ meta, markdown: '# b\n' }) });
      }
      return null;
    },
  });
  await goAgents(window, 'docsWriter');
  const card = window.document.querySelector('.agent-card[data-agent-key="docsWriter"]');
  click(window, card.querySelector('.agent-edit'));
  await settleIcons();
  return { window, card, pane: card.querySelector('.agent-edit-pane'), puts };
}
const save = async (window, pane) => { click(window, pane.querySelector('.agent-edit-save')); await settleIcons(); };
const firstTile = (pane) => [...pane.querySelectorAll('.aip-tile[data-icon-id]')].find((t) => t.dataset.iconId !== 'current');

test('the picker replaces the raw icon field: the PUT carries the picked icon, and omits it after Remove', async () => {
  const { window, pane, puts } = await openIconEditor();
  assert.equal(pane.querySelector('input.agent-f-icon[type="text"]'), null, 'no raw SVG-path text field any more');
  click(window, firstTile(pane));
  await save(window, pane);
  assert.equal(puts.length, 1);
  assert.ok(puts[0].meta.icon || puts[0].meta.iconImage, 'the picked icon is in the body');

  const second = await openIconEditor({ over: { icon: '<path d="M12 2L2 22H22Z"/>', iconImage: 'data:image/png;base64,AAAA' } });
  click(window, second.pane.querySelector('.aip-gallery button[data-default]'));
  await save(second.window, second.pane);
  assert.equal(second.puts.length, 1);
  assert.equal('icon' in second.puts[0].meta, false, 'a removed icon is ABSENT so V2_CLEARABLE clears it');
  assert.equal('iconImage' in second.puts[0].meta, false);
});

test('a legacy hand-typed icon opens and saves untouched: never rewritten, never refused', async () => {
  const legacy = 'M12 2 L2 22 H22 Z';
  const { window, pane, puts } = await openIconEditor({ over: { icon: legacy } });
  assert.equal(pane.querySelector('.agent-f-icon').value, legacy);
  await save(window, pane);
  assert.equal(puts.length, 1);
  assert.equal(puts[0].meta.icon, legacy);
});

test('a 400 icon refusal from the server shows as the card alert', async () => {
  const rule = 'icon: not a recognised SVG fragment';
  const { window, pane } = await openIconEditor({ putReply: { ok: false, status: 400, json: async () => ({ error: rule }) } });
  click(window, firstTile(pane));
  await save(window, pane);
  assert.deepEqual(cardAlertOf(pane), { title: 'Not saved', detail: rule });
});

test('a staged icon that was not added blocks Save with the field message and sends nothing', async () => {
  const { window, pane, puts } = await openIconEditor();
  click(window, pane.querySelector('.aip-paste-toggle'));
  typeInto(window, pane.querySelector('.aip-paste'), SVG_PASTE);
  assert.equal(pane.querySelector('.agent-f-iconstaged').value, '1');
  await save(window, pane);
  assert.equal(puts.length, 0, 'no request');
  assert.equal(pane.hidden, false);
  assert.match(pane.querySelector('.aip-root').closest('.field').querySelector('.field-error').textContent,
    /Add this icon to the gallery or cancel it before saving\./);
});

test('dirty tracking counts only the form\'s real inputs: search, paste box and a cancelled staging leave it clean (I13)', async () => {
  // agentEditDirty is private: its observable is the sheet's Escape, which asks before discarding unsaved work and
  // closes at once when there is none — so each probe is a fresh editor, and the probe is the last step.
  const asks = async (act) => {
    const { window, pane } = await openIconEditor();
    await act(window, pane);
    const doc = window.document;
    doc.getElementById('wfv-sheet-close').focus();
    doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settleIcons();
    return !doc.getElementById('confirm-modal').classList.contains('hidden');
  };
  assert.equal(await asks(() => {}), false, 'a freshly opened editor is clean');
  assert.equal(await asks((w, pane) => {
    typeInto(w, pane.querySelector('.aip-search-input'), 'zzz');
    typeInto(w, pane.querySelector('.aip-search-input'), '');
  }), false, 'typing in the gallery search then clearing it');
  assert.equal(await asks((w, pane) => {
    click(w, pane.querySelector('.aip-paste-toggle'));
    typeInto(w, pane.querySelector('.aip-paste'), 'x');
    typeInto(w, pane.querySelector('.aip-paste'), '');
  }), false, 'opening the paste box and clearing it');
  assert.equal(await asks((w, pane) => {
    click(w, pane.querySelector('.aip-paste-toggle'));
    typeInto(w, pane.querySelector('.aip-paste'), SVG_PASTE);
  }), true, 'a staged icon is unsaved work');
  assert.equal(await asks((w, pane) => {
    click(w, pane.querySelector('.aip-paste-toggle'));
    typeInto(w, pane.querySelector('.aip-paste'), SVG_PASTE);
    click(w, pane.querySelector('.aip-cancel'));
  }), false, 'cancelling the staging');
  assert.equal(await asks((w, pane) => click(w, firstTile(pane))), true, 'picking a tile');
});
