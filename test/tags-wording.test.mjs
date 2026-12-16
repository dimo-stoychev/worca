// test/tags-wording.test.mjs — one name on the surface: run tags are "Tags" (a key with a value) and "free tags", never
// "cost tags" or "Labels". Scans the feature docs and the UI files that name them. The Automations and Requirements
// files (issue and ticket labels) are not scanned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FILES = [
  'docs/runs.md', 'docs/runs-list.md', 'docs/costs.md', 'docs/feature-flags.md', 'docs/statistics.md', 'docs/team-metrics.md', 'docs/README.md',
  'ui/public/settings-index.mjs', 'ui/public/labels-settings.mjs', 'ui/public/cost-dimension-picker.mjs', 'ui/public/team-metrics-view.mjs',
  'ui/public/team-metrics/team-metrics.html', 'ui/public/new-run/new.html', 'ui/public/run-presets-save.mjs', 'ui/public/tag-input.mjs',
  'ui/public/tag-line.mjs', 'ui/public/tag-picker.mjs', 'ui/public/runs/runs.html',
];
const BAD = [/cost tags?\b(?!-)/i, /labels? & cost/i, /Run labels/];

test('no "cost tag", "Labels & cost tags" or "Run labels" in the docs and UI that name run tags', () => {
  const hits = [];
  for (const f of FILES) {
    readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\/\*|\*|<!--)/.test(line)) return;   // comments name history, not words on a screen
      if (/\balts:/.test(line)) return;   // the search index keeps the old words so they still find Tags
      for (const re of BAD) if (re.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(hits, []);
});

test('app.js and the bulk picker say "tag", not "label", on the screens that name free tags', () => {
  const BAD_SCREEN = [/Delete label/, /label the selected/, /can be labelled/, /Find (or create )?a label/, /No labels (match|yet)/];
  const hits = [];
  for (const f of ['ui/public/app.js', 'ui/public/label-picker.mjs']) {
    readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
      for (const re of BAD_SCREEN) if (re.test(line)) hits.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});
