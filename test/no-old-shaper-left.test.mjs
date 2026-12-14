// test/no-old-shaper-left.test.mjs — plan 08 (08-12b): nothing of the old Shaper is left.
// - The four folders (src/core/shape, src/shared/shape, ui/public/shape, ui/routes/shape) are gone.
// - No file under src, ui or agents imports a path with /shape/. Import statements only: a comment may still name
//   the old path (src/core/requirements/save.mjs, the ui/public/ask/* headers).
// - The words wf_shape and shaperSmallRuns are only in src/core/db.mjs, the v116 ladder step's literals.
// - No doc links docs/shape-it-first.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FOLDERS = ['src/core/shape', 'src/shared/shape', 'ui/public/shape', 'ui/routes/shape'];
const IMPORT_RE = /\b(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g;
const CODE = /\.(mjs|cjs|js)$/;
const TEXT = /\.(mjs|cjs|js|json|css|html|md)$/;
const WORDS = /\bwf_shape|shaperSmallRuns/;

const posix = (p) => p.split(path.sep).join('/');
const rel = (abs) => posix(path.relative(ROOT, abs));
const walk = (d, keep, out = []) => {
  if (!existsSync(d)) return out;
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, keep, out); } else if (keep.test(e.name)) out.push(p);
  }
  return out;
};
const under = (dirs, keep) => dirs.flatMap((d) => walk(path.join(ROOT, d), keep));

test('the four folders are gone', () => {
  assert.deepEqual(FOLDERS.filter((f) => existsSync(path.join(ROOT, f))), []);
});

test('no file under src, ui or agents imports a path with /shape/', () => {
  const hits = [];
  for (const abs of under(['src', 'ui', 'agents'], CODE)) {
    for (const m of readFileSync(abs, 'utf8').matchAll(IMPORT_RE)) {
      const spec = m[1] || m[2] || m[3];
      if (spec.includes('/shape/')) hits.push(`${rel(abs)}: ${spec}`);
    }
  }
  assert.deepEqual(hits, []);
});

test('the words wf_shape and shaperSmallRuns are only in src/core/db.mjs', () => {
  const files = under(['src', 'ui', 'agents'], TEXT).filter((abs) => WORDS.test(readFileSync(abs, 'utf8'))).map(rel);
  assert.deepEqual(files, ['src/core/db.mjs']);
});

// M5 integration (reach check): general exports the old Shaper's folders were the last callers of (Δ G2 kept them
// "until 08-12a"), and ui/public/run-links.mjs (P08 C14's 08-12a list), are gone with the folders.
const DEAD_EXPORTS = [
  ['ui/public/log-line.mjs', 'planApprovedLine'], ['ui/public/run-status-card.mjs', 'FEATURE_KIND'],
  ['ui/public/run-progress-bar.mjs', 'paintBarAria'], ['ui/public/status-dot.mjs', 'markDot'],
  ['ui/public/status-dot.mjs', 'RUN_MARK_DOTS'], ['ui/public/run-page-head.mjs', 'featureShipHref'],
  ['src/core/scheduler.mjs', 'unfireTicket'], ['src/core/pr-auto.mjs', 'featurePrSetting'],
  ['src/core/git-sync.mjs', 'baseMovedAudit'],
];
test('the old Shaper\'s last general exports and ui/public/run-links.mjs are gone (M5 reach)', () => {
  const left = DEAD_EXPORTS.filter(([f, name]) => new RegExp(`\\b${name}\\b`).test(readFileSync(path.join(ROOT, f), 'utf8')))
    .map(([f, name]) => `${f}: ${name}`);
  assert.deepEqual(left, []);
  assert.equal(existsSync(path.join(ROOT, 'ui/public/run-links.mjs')), false, 'ui/public/run-links.mjs is gone');
});

// M5 integration (reach check): readers of a value only the old Shaper produced (an event, a ctx field, a question
// flag, a feature group, a held mark, a slice setting, a step-card attribute). Each pattern is the reader's own name.
const OLD_READERS = [
  ['ui/server.mjs', /'shape-prototype'|'shape-care-saved'/],
  ['src/core/graph/exec-manifest.mjs', /shapeSlicing/],
  ['src/core/phases.mjs', /shapeOutlineNote/],
  ['src/core/graph/executor.mjs', /roleProposals|roleShape/],
  ['src/core/workflow-tests/answers.mjs', /storyEdit/],
  ['src/core/night/decider.mjs', /\bshaped\b/],
  ['src/core/ask/proposal.mjs', /pr\.slices/],
  ['ui/routes/chat/run-events.mjs', /linkCard/],
  ['ui/public/run-status-card.mjs', /'feature'|stackedOnly/],
  ['ui/public/run-page-head.mjs', /'feature'/],
  ['ui/public/chat/run-line-row.mjs', /#feature\/|bindRunLinks/],   // the large run card's successor (chat flow C18)
  ['ui/public/app.js', /dataset\.held|groupHomeOf\(pipelineId, featureId/],
  ['ui/public/runs/questions-panel.css', /data-held/],
  ['ui/public/design-system/buttons-component.css', /data-ask-card-shape/],
  ['ui/public/chat/card-nesting.css', /outline-slice|shape-plan-outline-change|shape-card|shape-plan-notes/],
  ['tools/button-audit.mjs', /\.shape-feature/],
];
test('no reader of a value only the old Shaper produced is left (M5 reach)', () => {
  const left = OLD_READERS.filter(([f, re]) => re.test(readFileSync(path.join(ROOT, f), 'utf8'))).map(([f, re]) => `${f}: ${re.source}`);
  assert.deepEqual(left, []);
});

test('no doc links docs/shape-it-first.md', () => {
  const docs = [...under(['docs'], TEXT), ...['README.md', 'CONTRIBUTING.md', 'CHANGELOG.md'].map((f) => path.join(ROOT, f))];
  assert.equal(existsSync(path.join(ROOT, 'docs/shape-it-first.md')), false, 'docs/shape-it-first.md is gone');
  assert.deepEqual(docs.filter((abs) => /shape-it-first\.md/.test(readFileSync(abs, 'utf8'))).map(rel), []);
});
