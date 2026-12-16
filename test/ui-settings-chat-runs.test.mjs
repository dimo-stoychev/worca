// test/ui-settings-chat-runs.test.mjs — "Chat runs: source branch" is a per-project setting: global Settings has no
// card for it, and app.js paints and saves none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('no Chat runs card in global Settings', () => {
  const html = read('ui/public/settings/settings.html');
  for (const gone of ['chat-runs-settings-card', 'data-setting="chat.sourceBranch"', 'chatRunsSourceBranch', 'chatRunsSave']) {
    assert.ok(!html.includes(gone), `settings.html has no ${gone}`);
  }
  const app = read('ui/public/app.js');
  for (const gone of ['paintChatRunsSettings', 'chatRunsSave', 'chatRunsSourceBranch', 'chat-runs-settings-card']) {
    assert.ok(!app.includes(gone), `app.js has no ${gone}`);
  }
});
