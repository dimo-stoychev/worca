// test/run-log-persist.test.mjs
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { _resetForTests } from '../src/core/db.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { listArtifacts } from '../src/core/artifacts.mjs';
import { RUN_LOG_FILE, RUN_LOG_KIND } from '../src/core/run-log.mjs';
import { checkRows } from './helpers/rows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const THINK = Array.from({ length: 300 }, (_, i) => `reasoning line ${i}`).join('\n');
const homes = [];
beforeEach(async () => {
  const dir = tmpDir('worca-cc-rlp-home-');
  homes.push(dir);
  _resetForTests();
  process.env.WORCA_HOME = dir;
});
after(async () => {
  _resetForTests();
  delete process.env.WORCA_HOME;
  await Promise.all(homes.map((d) => rm(d, { recursive: true, force: true })));
});

test('a mock run persists the full log stream (incl. a pre-bind stderr line with its provenance tag) to live-log.ndjson and indexes it', async () => {
  const projectDir = tmpDir('worca-cc-rlp-proj-');
  const orch = createOrchestrator({ projectDir, prompt: 'demo task', auto: true, claude: { mock: true } });
  const emitted = [];
  orch.on('log', (l) => emitted.push(l));

  // The mock spawns nothing, so a real run's stderr never appears here — push one
  // through the same reducer the runner feeds to prove the field is persisted and
  // not dropped by _log's attr projection. Emitted BEFORE run() so it rides the
  // writer's pre-bind buffer (push() is a no-op once the run closes the writer).
  orch._onAgentEvent('planner', { type: 'stderr', stream: 'err', text: 'Overloaded, retrying in 4s' },
    { nodeId: 'n1', stepIndex: 0, cycle: 1 });
  orch._onAgentEvent('planner', { type: 'thinking', text: THINK, parentId: null }, { nodeId: 'n1', stepIndex: 0, cycle: 1 });
  const res = await orch.run();
  const id = orch.getState().id;
  const lines = (await readFile(join(res.pipelineDir, RUN_LOG_FILE), 'utf8'))
    .split('\n').filter(Boolean).map((l) => JSON.parse(l));

  await checkRows([
    { name: 'a mock run persists the full log stream to live-log.ndjson and indexes it', run: async () => {
      assert.equal(res.status, 'done', 'pipeline converges');
      // (a) indexed as an artifact, dir-relative, kind 'live-log'
      const arts = await listArtifacts(id);
      assert.ok(arts.some((a) => a.kind === RUN_LOG_KIND && a.relPath === RUN_LOG_FILE), 'live-log indexed');
      // (b) on-disk NDJSON parses and carries the SAME stream the run emitted (uncapped)
      assert.ok(lines.length >= emitted.length, 'every emitted line persisted (no cap)');
      assert.ok(lines.every((l) => typeof l.ts === 'string' && 'text' in l), 'line shape == event shape');
      // the preflight line is emitted BEFORE the pipeline dir exists -> proves pre-bind buffering
      assert.ok(lines.some((l) => l.source === 'preflight'), 'pre-pipeline (preflight) lines captured');
    } },
    { name: 'a thinking entry round-trips with kind and full text', run: () => {
      const l = lines.find((x) => x.kind === 'thinking');
      assert.ok(l, 'persisted');
      assert.equal(l.text, THINK);
      assert.equal(l.level, 'debug');
    } },
    { name: 'the stderr provenance tag round-trips to the NDJSON', run: () => {
      const errLine = lines.find((l) => l.text === 'Overloaded, retrying in 4s');
      assert.ok(errLine, 'the stderr line persisted');
      assert.equal(errLine.stream, 'err', 'provenance survives to disk');
      assert.equal(errLine.level, 'warn');
      assert.ok(lines.every((l) => l.stream === undefined || l.stream === 'err'),
        'no other line invents a stream value');
    } },
  ]);
});
