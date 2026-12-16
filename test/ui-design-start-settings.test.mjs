// test/ui-design-start-settings.test.mjs — the gear of a new design (ui/public/design/start-settings.mjs), built by the
// Chat home's armed format chip; every gear of one page shares one in-memory session state (nothing is persisted).
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { createDesignStartSettings, _resetDesignStartSettings } from '../ui/public/design/start-settings.mjs';
import { DESIGN_FAST_DEFAULT, DESIGN_PICTURES_DEFAULT } from '../src/shared/design-names.mjs';

const trackDom = useDomRelease(afterEach);
beforeEach(() => _resetDesignStartSettings());
const flush = () => new Promise((r) => setImmediate(r));
const reply = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });

const MODELS = (engine = 'claude') => ({ engine, label: engine, efforts: [], models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: [] }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: [] }],
  picks: {}, defaults: { lead: { model: 'claude-opus-5-5', effort: '', source: 'default' }, builder: { model: 'claude-opus-5-5', effort: '', source: 'default' } } });

/** `limits` is the answer of GET /api/design/limits (absent: the 404). */
function rig({ images = { configured: true, model: 'img-1' }, engine = () => 'claude', limits } = {}) {
  const dom = trackDom(new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' }));
  const doc = dom.window.document;
  const gets = [];
  const gate = { images };
  const fetch = async (url) => {
    gets.push(url);
    if (url.startsWith('/api/design/models')) return reply(MODELS(engine()));
    if (url === '/api/images') return gate.images === null ? reply({}, 404) : reply(gate.images);
    if (url === '/api/design/limits') return limits === undefined ? reply({}, 404) : reply(limits);
    return reply({}, 404);
  };
  const make = (projectKey = null) => {
    const g = createDesignStartSettings({ doc, win: dom.window, fetch, projectKey, mode: 'up' });
    doc.body.append(g.el);
    return g;
  };
  const pickModel = async (g, role, label) => {
    doc.querySelector('.dz-set-btn').click();
    doc.querySelector(`.dz-model-btn[data-role="${role}"]`).click();
    const menu = doc.querySelector('.ask-pop-model:not([hidden])');
    assert.ok(menu, 'the model menu opens');
    [...menu.querySelectorAll('.ask-model-item')].find((b) => b.textContent.trim() === label).click();
    await flush();
  };
  return { doc, win: dom.window, gets, make, pickModel, gate };
}

test('defaults come from DESIGN_FAST_DEFAULT and DESIGN_PICTURES_DEFAULT; no model picks', async () => {
  const r = rig();
  const g = r.make();
  await flush();
  assert.equal(g.fast(), DESIGN_FAST_DEFAULT);
  assert.equal(g.pictures(), DESIGN_PICTURES_DEFAULT);
  assert.deepEqual(g.picks(), {});
  assert.equal(g.engine(), 'claude');
});

test('two instances share fast, pictures and model picks', async () => {
  const r = rig();
  const a = r.make();
  await flush();
  const fast = r.doc.querySelector('.dz-fast-input');
  fast.checked = false; fast.dispatchEvent(new r.win.Event('change'));
  const pics = r.doc.querySelector('.dz-pics-input');
  pics.checked = false; pics.dispatchEvent(new r.win.Event('change'));
  await r.pickModel(a, 'lead', 'Sonnet 5.5');
  assert.equal(a.picks().lead.model, 'claude-sonnet-5-5');
  const b = r.make();
  await flush();
  assert.equal(b.fast(), false, 'Build fast carries over');
  assert.equal(b.pictures(), false, 'Pictures carries over');
  assert.equal(b.picks().lead?.model, 'claude-sonnet-5-5', 'the Lead pick carries over');
  assert.equal([...r.doc.querySelectorAll('.dz-fast-cap')].at(-1).hidden, true, 'the cap label follows the switch');
});

test('an engine mismatch drops the model picks', async () => {
  let engine = 'claude';
  const r = rig({ engine: () => engine });
  const a = r.make();
  await flush();
  await r.pickModel(a, 'lead', 'Sonnet 5.5');
  engine = 'codex';
  const b = r.make();
  await flush();
  assert.deepEqual(b.picks(), {}, 'picks made on claude do not apply on codex');
});

test('pictures() is undefined before /api/images answers, and when it never does', async () => {
  const r = rig({ images: null });
  const g = r.make();
  assert.equal(g.pictures(), undefined);
  await flush();
  assert.equal(g.pictures(), undefined, 'a failed answer leaves it to the design');
  r.gate.images = { configured: true, model: 'img-1' };
  const h = r.make();
  await flush();
  assert.equal(h.pictures(), true);
});

test('setProject asks the models of that project; the same key asks nothing; destroy removes the gear', async () => {
  const r = rig();
  const g = r.make();
  await flush();
  const before = r.gets.filter((u) => u.startsWith('/api/design/models')).length;
  g.setProject(null);
  g.setProject('p-1');
  await flush();
  const asked = r.gets.filter((u) => u.startsWith('/api/design/models'));
  assert.equal(asked.length, before + 1);
  assert.match(asked.at(-1), /projectKey=p-1/);
  g.destroy();
  assert.equal(r.doc.querySelector('.dz-set'), null);
  assert.equal(r.doc.querySelector('.dz-model-btn'), null);
});

test('Build fast\'s label reads the server\'s cap: up to 12 until the answer, asked once; an answer that is not two whole numbers leaves up to 12; Build fast off hides it', async () => {
  const r = rig({ limits: { fast: 6, calm: 3 } });
  const g = r.make();
  const cap = () => g.el.querySelector('.dz-fast-cap');
  assert.equal(cap().textContent, 'up to 12', 'until the answer comes');
  await flush(); await flush();
  assert.equal(cap().textContent, 'up to 6');
  assert.equal(r.gets.filter((u) => u === '/api/design/limits').length, 1, 'asked once');
  for (const bad of [undefined, { fast: '6', calm: 3 }, { fast: 6 }, { fast: 6.5, calm: 3 }, [6, 3]]) {   // undefined: the 404
    const b = rig({ limits: bad });
    const h = b.make();
    await flush(); await flush();
    assert.equal(h.el.querySelector('.dz-fast-cap').textContent, 'up to 12', JSON.stringify(bad));
  }
  g.el.querySelector('.dz-fast-input').click();   // jsdom fires `change` only on an attached checkbox: make() attaches it
  assert.equal(cap().hidden, true);
});

test('the gear asks GET /api/images once when built and again at each open', async () => {
  const r = rig();
  const g = r.make();
  await flush();
  const asked = () => r.gets.filter((u) => u === '/api/images').length;
  assert.equal(asked(), 1);
  g.el.querySelector('.dz-set-btn').click(); await flush();
  assert.equal(asked(), 2);
});
