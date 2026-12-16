// test/ui-tags-and-labels-css.test.mjs — the tag line and picker rules: tokens only, no motion, wrapping, ellipsis;
// the old strip rules are gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../ui/public/runs/tags-and-labels.css', import.meta.url), 'utf8');
const overview = readFileSync(new URL('../ui/public/runs/run-overview.css', import.meta.url), 'utf8');
const rules = css.split('}').map((r) => r.trim()).filter((r) => /^(\.tag-line|\.tag-kv|\.tag-picker|\.tg-|\.tag-filter)/.test(r));

test('the new rules use tokens only: no raw colour, no theme rule, no motion', () => {
  assert.ok(rules.length > 10);
  for (const r of rules) {
    assert.doesNotMatch(r, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, r);
    assert.doesNotMatch(r, /\[data-theme|:root/, r);
    assert.doesNotMatch(r, /transition|animation/, r);
  }
});

test('the tag line wraps; a value is cut with an ellipsis', () => {
  assert.match(css, /\.tag-line\{[^}]*flex-wrap:wrap/);
  assert.match(css, /\.tag-kv \.label-chip-t\{[^}]*text-overflow:ellipsis/);
});

test('the old Labels and Cost tags strip rules are gone', () => {
  for (const sheet of [css, overview]) assert.doesNotMatch(sheet, /\.rd-cost-row|\.hd-tags|\.rd-labels\b|\.rd-labels-/);
});
