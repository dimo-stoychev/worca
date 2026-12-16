// removeCodexThread (9c D12): deletes one thread's session file and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { removeCodexThread } from '../src/core/engines/codex.mjs';
import { tmpDir } from './helpers/tmp.mjs';

test('removes only the matching rollout, reports it, and never throws', () => {
  const home = tmpDir('codex-rm-');
  try {
    const dir = join(home, 'sessions', '2026', '11', '10');
    mkdirSync(dir, { recursive: true });
    const mine = join(dir, 'rollout-2026-11-10T10-00-00-thread-aaa.jsonl');
    const other = join(dir, 'rollout-2026-11-10T10-00-01-thread-bbb.jsonl');
    writeFileSync(mine, '{}\n'); writeFileSync(other, '{}\n');
    assert.equal(removeCodexThread('thread-aaa', { homes: [home] }), true);
    assert.equal(existsSync(mine), false);
    assert.equal(existsSync(other), true);
    assert.equal(removeCodexThread('thread-aaa', { homes: [home] }), false);
    assert.equal(removeCodexThread('', { homes: [home] }), false);
    assert.equal(removeCodexThread(null, { homes: [home] }), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
