// test/agent-registry.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadAgentRegistry, registryToSteps, normalizeMeta, collectDomains, vetIconImage, _iconImageDecodeCount } from '../src/core/agent-registry.mjs';
import { AGENT_STEPS } from '../src/core/config.mjs';
import { checkRows } from './helpers/rows.mjs';
import { imageDataUrl, ICON_IMAGE_MAX_BYTES } from '../src/shared/graph/agent-icon.mjs';

test('loadAgentRegistry returns all shipped agents (10 coding + 8 presentation + 4 workspace + 2 architecture + 8 video + 3 planning)', () => {
  const reg = loadAgentRegistry();
  assert.deepEqual(
    Object.keys(reg).sort(),
    ['architect', 'architectSetup', 'clarify', 'deckAudit', 'deckBuilder', 'deckClarify', 'deckExport', 'deckNarrative', 'deckOutputs', 'deckReviewer', 'deckSystem',
      'decomposer', 'implementer', 'manualTestsChecklist', 'manualWebUiTesting', 'memoryDefragmenter',
      'planReviewer', 'planner',
      'promoCapture', 'promoExplorer', 'promoMascot', 'promoReview', 'promoScenes', 'promoSetup', 'promoVoice', 'promoWriter',
      'refiner', 'reviewer', 'testWriter', 'workspaceReviewer', 'workspaceScanner',
      'workspaceSynthesizer', 'workspaceUsageMapper'].concat('planSizer', 'planWriter', 'planSweep').sort(),
  );
  assert.equal(Object.keys(reg).length, 36);
  // The four workspace agents are scope:'workspace-only'; the other 32 are 'project'.
  const projectScoped = Object.values(reg).filter((m) => m.scope !== 'workspace-only').map((m) => m.key).sort();
  assert.deepEqual(projectScoped,
    ['architect', 'architectSetup', 'clarify', 'deckAudit', 'deckBuilder', 'deckClarify', 'deckExport', 'deckNarrative', 'deckOutputs', 'deckReviewer', 'deckSystem',
      'decomposer', 'implementer', 'manualTestsChecklist', 'manualWebUiTesting', 'memoryDefragmenter',
      'planReviewer', 'planner',
      'promoCapture', 'promoExplorer', 'promoMascot', 'promoReview', 'promoScenes', 'promoSetup', 'promoVoice', 'promoWriter',
      'refiner', 'reviewer', 'testWriter'].concat('planSizer', 'planWriter', 'planSweep').sort());
});

test('normalizeMeta.domain: default general, sentinel shared, malformed→general, valid kebab passes', () => {
  const base = { key: 'x', order: 1 };
  assert.equal(normalizeMeta({ ...base }).domain, 'general');                       // absent
  assert.equal(normalizeMeta({ ...base, domain: 'shared' }).domain, 'shared');      // sentinel
  assert.equal(normalizeMeta({ ...base, domain: 'Marketing!' }).domain, 'general'); // malformed
  assert.equal(normalizeMeta({ ...base, domain: 'financing' }).domain, 'financing'); // valid
  assert.equal(normalizeMeta({ ...base, domain: 'a'.repeat(40) }).domain, 'general'); // too long (>32)
});

test('the registry keeps writesProject: false from a sidecar; the three planning agents carry it', () => {
  const raw = { metaVersion: 2, key: 'notes', displayName: 'Notes', runnerType: 'producer', order: 9,
    inputs: [{ id: 'task', type: 'md' }], outputs: [{ id: 'notes', type: 'md', filename: 'notes.md' }] };
  assert.equal(normalizeMeta({ ...raw, writesProject: false }).writesProject, false);
  assert.equal('writesProject' in normalizeMeta(raw), false, 'absent stays absent');
  assert.equal('writesProject' in normalizeMeta({ ...raw, writesProject: true }), false);
  const reg = loadAgentRegistry(undefined, { userAgentsDir: null, includePlugins: false });
  assert.deepEqual(Object.values(reg).filter((m) => m.writesProject === false).map((m) => m.key).sort(), ['planSizer', 'planSweep', 'planWriter']);
});

test('collectDomains: ordered unique, general pinned last, shared excluded from headers', () => {
  const reg = {
    a: { key: 'a', order: 0, domain: 'coding' },
    b: { key: 'b', order: 1, domain: 'shared' },
    c: { key: 'c', order: 2, domain: 'marketing' },
    d: { key: 'd', order: 3, domain: 'general' },
    e: { key: 'e', order: 4, domain: 'coding' },   // dup
  };
  assert.deepEqual(collectDomains(reg), ['coding', 'marketing', 'general']);
});

test('registry insertion order follows .order ascending', () => {
  const reg = loadAgentRegistry();
  const orders = Object.values(reg).map((m) => m.order);
  assert.deepEqual(orders, [...orders].sort((a, b) => a - b));
  // clarify (order 0) sorts first; the scan's workspaceScanner (0.5), workspaceUsageMapper (0.6) and
  // workspaceSynthesizer (0.7) sort next; workspaceReviewer (order 4.5) sorts between reviewer (4) and
  // manualTestsChecklist (5). The architecture pair (architectSetup 63, architect 64) follows, and
  // the promo video crew (70–77, in workflow order) follows, then the requirements stage (78–82); the three
  // planning agents (83–85) sort last.
  assert.deepEqual(Object.keys(reg), [
    'clarify', 'workspaceScanner', 'workspaceUsageMapper', 'workspaceSynthesizer', 'planner', 'refiner', 'decomposer', 'implementer', 'reviewer', 'workspaceReviewer',
    'manualTestsChecklist', 'manualWebUiTesting', 'planReviewer', 'memoryDefragmenter',
    'deckClarify', 'deckNarrative', 'deckSystem', 'deckBuilder', 'deckAudit', 'deckReviewer', 'deckExport', 'deckOutputs',
    'architectSetup', 'architect',
    'promoSetup', 'promoVoice', 'promoExplorer', 'promoWriter', 'promoCapture', 'promoMascot', 'promoScenes', 'promoReview',
    'testWriter',
    'planSizer', 'planWriter', 'planSweep',
  ]);
});

test('registryToSteps: 32 project steps with labels, fanOut and questions flags, equal to AGENT_STEPS', async () => {
  const steps = registryToSteps(loadAgentRegistry());
  await checkRows([
    { name: 'registryToSteps matches the legacy AGENT_STEPS for the original 4', run: () => {
      // clarify is now steps[0]; the original four keep their labels, but the decomposer
      // (order 2.5) now sits at steps[3] between refiner and implementer. fanOut now
      // defaults ON for every agent role (planner/refiner/implementer/reviewer AND the
      // decomposer splitter).
      assert.deepEqual(steps.slice(1, 6), [
        { key: 'planner', label: 'Plan', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: false },
        { key: 'refiner', label: 'Refine', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: false },
        { key: 'decomposer', label: 'Decompose', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: false },
        { key: 'implementer', label: 'Implement', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: false },
        { key: 'reviewer', label: 'Review', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: false },
      ]);
      // And config.AGENT_STEPS (derived from the registry in Task 6) stays equal to it.
      assert.deepEqual(steps, AGENT_STEPS);
    } },
    { name: 'registryToSteps appends the new agents with their display names', run: () => {
      assert.equal(steps.length, 32);
      assert.deepEqual(steps[0], { key: 'clarify', label: 'Clarify', fanOut: true, asksQuestions: true, questionsLocked: true, questionsDefault: true });
      assert.deepEqual(steps[3], { key: 'decomposer', label: 'Decompose', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: false });
      assert.deepEqual(steps[6], { key: 'manualTestsChecklist', label: 'Manual Tests Checklist', fanOut: false, asksQuestions: true, questionsLocked: false, questionsDefault: false });
      assert.deepEqual(steps[7], { key: 'manualWebUiTesting', label: 'Manual web UI testing', fanOut: false, asksQuestions: true, questionsLocked: false, questionsDefault: false });
      assert.deepEqual(steps[8], { key: 'planReviewer', label: 'Plan Review', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: false });
      // memoryDefragmenter sits at index 9 (upstream's tenth coding step); the eight
      // presentation steps append after it, then the two architecture steps, then the
      // eight promo video steps.
      assert.equal(steps[9].key, 'memoryDefragmenter');
      assert.deepEqual(steps.slice(10).map((s) => s.key),
        ['deckClarify', 'deckNarrative', 'deckSystem', 'deckBuilder', 'deckAudit', 'deckReviewer', 'deckExport', 'deckOutputs',
          'architectSetup', 'architect',
          'promoSetup', 'promoVoice', 'promoExplorer', 'promoWriter', 'promoCapture', 'promoMascot', 'promoScenes', 'promoReview',
          'testWriter',
          'planSizer', 'planWriter', 'planSweep']);
      assert.deepEqual(steps[18], { key: 'architectSetup', label: 'C4: setup', fanOut: false, asksQuestions: true, questionsLocked: true, questionsDefault: true });
      assert.deepEqual(steps[19], { key: 'architect', label: 'C4: architect', fanOut: true, asksQuestions: false, questionsLocked: false, questionsDefault: false });
      assert.deepEqual(steps[20], { key: 'promoSetup', label: 'Promo: setup', fanOut: false, asksQuestions: true, questionsLocked: true, questionsDefault: true });
      assert.deepEqual(steps[23], { key: 'promoWriter', label: 'Promo: script', fanOut: false, asksQuestions: true, questionsLocked: false, questionsDefault: true });
      assert.deepEqual(steps[26], { key: 'promoScenes', label: 'Promo: scenes', fanOut: true, asksQuestions: false, questionsLocked: false, questionsDefault: false });
      assert.deepEqual(steps.slice(-3), [
        { key: 'planSizer', label: 'Split', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: true },
        { key: 'planWriter', label: 'Plan', fanOut: true, asksQuestions: false, questionsLocked: false, questionsDefault: false },
        { key: 'planSweep', label: 'Sweep', fanOut: true, asksQuestions: true, questionsLocked: false, questionsDefault: true },
      ]);
    } },
  ]);
});

test('every agentFile points at an existing prompt under agents/', () => {
  const reg = loadAgentRegistry();
  const agentsDir = fileURLToPath(new URL('../agents/', import.meta.url));
  for (const m of Object.values(reg)) {
    assert.ok(m.agentFile, `${m.key} has no agentFile`);
    assert.ok(
      existsSync(join(agentsDir, m.agentFile)),
      `missing prompt file for ${m.key}: ${m.agentFile}`,
    );
  }
});

test('exactly the loop sources carry a verdict, and each declares both arms', () => {
  // `loopSource` was the v1 way of saying "this agent can send work back". The v2
  // vocabulary is the VERDICT: whoever declares one also declares a
  // when:'blocking' output (the loop arm) and a when:'clean' output (the exit).
  // The refiner is a PRODUCER that loops on itself, which is exactly the case the
  // v1 `runnerType === 'verifier' => loopSource` rule could not express.
  const reg = loadAgentRegistry();
  const withVerdict = Object.values(reg).filter((m) => m.verdict).map((m) => m.key).sort();
  assert.deepEqual(withVerdict, ['deckAudit', 'deckExport', 'deckReviewer', 'manualWebUiTesting', 'planReviewer', 'promoReview', 'refiner',
    'reviewer', 'workspaceReviewer']);
  for (const m of Object.values(reg)) {
    if (m.runnerType === 'verifier') assert.ok(m.verdict, `${m.key} verifier declares a verdict`);
    if (!m.verdict) continue;
    assert.ok(m.outputs.some((p) => p.when === 'blocking'), `${m.key} declares its blocking output`);
    assert.ok(m.outputs.some((p) => p.when === 'clean'), `${m.key} declares its clean output`);
  }
});

test('the built-ins declare the typed ports the shipped graphs wire', () => {
  // The v1 channel spec (consumes/optionalConsumes/produces/connectsTo) is gone:
  // the sidecar's PORTS are the wiring vocabulary, and a wire is legal because
  // the two port TYPES match — not because a connectsTo list allows it.
  const reg = loadAgentRegistry(); // real agents/ dir
  const ids = (list) => list.map((p) => p.id);
  assert.deepEqual(ids(reg.planner.inputs), ['task', 'answers', 'revise']);
  assert.deepEqual(ids(reg.planner.outputs), ['plan']);
  assert.deepEqual(ids(reg.refiner.outputs), ['plan', 'revise']);
  assert.deepEqual(ids(reg.implementer.inputs), ['fix', 'task', 'plan']);
  assert.deepEqual(ids(reg.implementer.outputs), ['done']);
  assert.deepEqual(ids(reg.reviewer.inputs), ['plan', 'done']);
  assert.deepEqual(ids(reg.reviewer.outputs), ['review', 'pass']);
  assert.deepEqual(ids(reg.planReviewer.inputs), ['plan']);
  assert.deepEqual(ids(reg.planReviewer.outputs), ['review', 'pass']);
  // A loop wire is a type match: the reviewer's blocking `review` (md) feeds the
  // implementer's `fix` (md) — the v2 replacement for connectsTo.
  assert.equal(reg.reviewer.outputs.find((p) => p.id === 'review').type,
    reg.implementer.inputs.find((p) => p.id === 'fix').type);
});

// ── iconImage: kept when it passes the deep check, dropped (with a warning) otherwise ──
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data = new Uint8Array(0)) => {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(Buffer.from(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const SIG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ihdr = () => {
  const d = new Uint8Array(13);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, 16); dv.setUint32(4, 8); d[8] = 8; d[9] = 6;
  return chunk('IHDR', d);
};
const pngBytes = (...extra) => cat(SIG, ihdr(), ...extra, chunk('IDAT', Uint8Array.from([1, 2, 3])), chunk('IEND'));
const apngBytes = () => cat(SIG, ihdr(), chunk('acTL', new Uint8Array(8)), chunk('IDAT', Uint8Array.from([1])), chunk('IEND'));

const GOOD_ICON = imageDataUrl('image/png', pngBytes());
const BAD_ICONS = {
  apng: imageDataUrl('image/png', apngBytes()),
  oversized: imageDataUrl('image/png', pngBytes(chunk('tEXt', new Uint8Array(ICON_IMAGE_MAX_BYTES)))),
  html: `data:text/html;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`,
};

function iconAgentsDir(iconImage) {
  const dir = mkdtempSync(join(tmpdir(), 'worca-icon-image-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'pic.meta.json'), JSON.stringify({
    key: 'pic', displayName: 'Pic', icon: '<path d="M0 0"/>', order: 1,
    ...(iconImage === undefined ? {} : { iconImage }),
  }));
  return dir;
}

function loadPic(iconImage) {
  const dir = iconAgentsDir(iconImage);
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (m) => warnings.push(String(m));
  try {
    return { pic: loadAgentRegistry(dir, { userAgentsDir: null, includePlugins: false }).pic, warnings };
  } finally {
    console.warn = realWarn;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('registry iconImage: a valid PNG sidecar keeps the field; no field means no key', () => {
  const { pic, warnings } = loadPic(GOOD_ICON);
  assert.equal(pic.iconImage, GOOD_ICON);
  assert.deepEqual(warnings, []);
  assert.equal('iconImage' in loadPic(undefined).pic, false);
  assert.equal('iconImage' in loadPic('').pic, false);
});

test('registry iconImage: an APNG, an oversized image and text/html each drop the field, warn, and keep the agent', () => {
  for (const [name, bad] of Object.entries(BAD_ICONS)) {
    const { pic, warnings } = loadPic(bad);
    assert.ok(pic, `${name}: the agent still loads`);
    assert.equal('iconImage' in pic, false, name);
    assert.equal(pic.icon, '<path d="M0 0"/>', `${name}: the glyph is untouched`);
    assert.ok(warnings.some((w) => w.includes('"pic"') && w.includes('iconImage')), `${name}: warns`);
  }
});

test('vetIconImage: the deep check runs once per image, a refusal is memoised too, a non-image is never decoded', () => {
  const fresh = imageDataUrl('image/png', pngBytes(chunk('tEXt', Uint8Array.from([7, 7, 7]))));
  const before = _iconImageDecodeCount();
  assert.equal(vetIconImage(fresh), fresh);
  assert.equal(vetIconImage(fresh), fresh);
  loadPic(fresh);
  loadPic(fresh);
  assert.equal(_iconImageDecodeCount(), before + 1);

  const apng = imageDataUrl('image/png', cat(SIG, ihdr(), chunk('acTL', Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 9])), chunk('IDAT', Uint8Array.from([1])), chunk('IEND')));
  assert.equal(vetIconImage(apng), '');
  assert.equal(vetIconImage(apng), '');
  assert.equal(_iconImageDecodeCount(), before + 2);

  for (const junk of [undefined, null, 7, '', 'javascript:alert(1)', BAD_ICONS.html]) assert.equal(vetIconImage(junk), '');
  assert.equal(_iconImageDecodeCount(), before + 2);
});

test('vetIconImage: the memo is bounded and evicts the oldest entry', () => {
  const urls = Array.from({ length: 70 }, (_, i) => imageDataUrl('image/png', pngBytes(chunk('tEXt', Uint8Array.from([i, 1])))));
  for (const u of urls) assert.equal(vetIconImage(u), u);
  const settled = _iconImageDecodeCount();
  assert.equal(vetIconImage(urls[69]), urls[69]);             // newest: still memoised
  assert.equal(_iconImageDecodeCount(), settled);
  assert.equal(vetIconImage(urls[0]), urls[0]);               // oldest: evicted, decoded again
  assert.equal(_iconImageDecodeCount(), settled + 1);
});
