// test/phases-questions.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { questionsPromptBlock, collectRunAnswers, runAnswersPromptBlock } from '../src/core/phases.mjs';
import { readQuestionsFile } from '../src/core/protocol.mjs';
import { runClaude } from '../src/core/claude-runner.mjs';
import { checkRows } from './helpers/rows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const dirs = [];
async function tmp() { const d = tmpDir('worca-cc-qph-'); dirs.push(d); return d; }
after(async () => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

test('questionsPromptBlock: disabled -> empty; later rounds inject answers and drop MOCK_ASK; exhausted rounds -> closing note', async () => {
  await checkRows([
    { name: 'questionsPromptBlock: disabled => empty string (prompts byte-identical)', run: () => {
      assert.equal(questionsPromptBlock({}), '');
      assert.equal(questionsPromptBlock({ questionsEnabled: false, questionsFile: '/x.json' }), '');
      assert.equal(questionsPromptBlock(null), '');
    } },
    { name: 'questionsPromptBlock: later rounds inject answers and drop MOCK_ASK', run: () => {
      const block = questionsPromptBlock({
        questionsEnabled: true,
        questionsFile: '/pd/questions-1-s0_0-c1-r2.json',
        questionsAnswered: [{ id: 'q1', question: 'Pick?', choice: 'B' }],
      });
      assert.match(block, /Already answered — DO NOT ask these again/);
      assert.match(block, /\*\*Q:\*\* Pick\? — \*\*A:\*\* B/);
      assert.doesNotMatch(block, /MOCK_ASK/);
    } },
    { name: 'questionsPromptBlock: exhausted rounds => closing note, no file path', run: () => {
      const block = questionsPromptBlock({
        questionsEnabled: true, questionsFile: null,
        questionsAnswered: [{ id: 'q1', question: 'Pick?', choice: 'B' }],
      });
      assert.match(block, /No more question rounds/);
      assert.doesNotMatch(block, /questions-.*\.json/);
    } },
  ]);
});

test('questionsPromptBlock: round 1 carries the path, the STOP rule, MOCK_ASK and the confidence/recommended fields', async () => {
  await checkRows([
    { name: 'questionsPromptBlock: round 1 carries the path, the STOP rule, and MOCK_ASK', run: () => {
      const block = questionsPromptBlock({ questionsEnabled: true, questionsFile: '/pd/questions-1-s0_0-c1-r1.json' });
      assert.match(block, /## Asking the user \(enabled\)/);
      assert.match(block, /\/pd\/questions-1-s0_0-c1-r1\.json/);
      assert.match(block, /STOP immediately/);
      assert.match(block, /^MOCK_ASK: \/pd\/questions-1-s0_0-c1-r1\.json$/m);
    } },
    { name: 'questions prompt asks for confidence and recommended', run: () => {
      const s = questionsPromptBlock({ questionsEnabled: true, questionsFile: '/tmp/q.json', questionsAnswered: [] });
      assert.match(s, /"confidence":\[/);
      assert.match(s, /"recommended"/);
    } },
  ]);
});

test('readQuestionsFile: missing => empty, not malformed; bad JSON => malformed; valid normalizes with clarify caps', async () => {
  const d = await tmp();
  assert.deepEqual(await readQuestionsFile(join(d, 'nope.json')), { questions: [], malformed: false });
  await writeFile(join(d, 'bad.json'), 'not json at all', 'utf8');
  assert.deepEqual(await readQuestionsFile(join(d, 'bad.json')), { questions: [], malformed: true });
  await writeFile(join(d, 'q.json'), JSON.stringify({
    questions: [{ id: 'a', question: 'Q?', options: ['x', 'y', '', 'z', 'w', 'v'] }],
  }), 'utf8');
  const { questions, malformed } = await readQuestionsFile(join(d, 'q.json'));
  assert.equal(malformed, false);
  assert.equal(questions.length, 1);
  assert.deepEqual(questions[0].options, ['x', 'y', 'z', 'w']); // blanks dropped, capped at 4
  assert.equal(questions[0].allowFreeText, true);
});

test('runMock MOCK_ASK: writes one canned question and performs NO role side effects', async () => {
  const d = await tmp();
  const qPath = join(d, 'questions-0-n1-c1-r1.json');
  const outPath = join(d, 'plan.md');
  const { exitCode } = await runClaude({
    cwd: d, mock: true,
    prompt: `MOCK_ROLE: planner-plan\nMOCK_OUT: ${outPath}\nMOCK_ASK: ${qPath}\n`,
  });
  assert.equal(exitCode, 0);
  const { questions } = await readQuestionsFile(qPath);
  assert.equal(questions.length, 1);
  await assert.rejects(readFile(outPath, 'utf8'), undefined, 'role side effect must be skipped when asking');
});

// ── answers from other steps of the run (worca-org/worca#2018) ────────────────

const row = (over) => ({ nodeId: 'n_a', agentKey: 'planner', questions: [], answers: [{ id: 'q1', question: 'Engine?', choice: 'Postgres' }], ...over });

test('collectRunAnswers: other steps only, answered only, in order, labelled, Away mode marked', () => {
  const rows = [
    row({ answeredBy: 'night-mode' }),
    row({ nodeId: 'n_self' }),
    row({ nodeId: 'n_b', agentKey: 'splitter', answers: [] }), // still pending
    row({ nodeId: 'n_c', agentKey: 'other', night: { why: 'x' } }),
    row({ nodeId: 'n_d', answeredBy: 'someone' }),
    row({ nodeId: '', agentKey: '' }),
    row({ nodeId: 'n_e', answers: [], formAnswer: { form: 'f', version: 2, values: { k: '[secret]' } } }),
  ];
  const got = collectRunAnswers(rows, { nodeId: 'n_self', labelOf: (r) => (r.agentKey === 'planner' ? 'Planning' : '') });
  assert.deepEqual(got.map((e) => [e.nodeId, e.label, e.auto]), [
    ['n_a', 'Planning', true], ['n_c', 'other', true], ['n_d', 'Planning', false], ['', 'an earlier step', false], ['n_e', 'Planning', false],
  ]);
  assert.deepEqual(got[0].answers, [{ id: 'q1', question: 'Engine?', choice: 'Postgres' }]);
  assert.equal(got[0].form, null);
  assert.deepEqual(got[4].answers, []);
  assert.deepEqual(got[4].form, { form: 'f', version: 2, values: { k: '[secret]' } });
  assert.equal(collectRunAnswers([row({ nodeId: 'n_z' })])[0].label, 'planner');
  assert.deepEqual(collectRunAnswers([], {}), []);
  assert.deepEqual(collectRunAnswers(undefined), []);
});

const entry = (over) => ({ nodeId: 'n_a', label: 'Split', answers: [{ id: 'q1', question: 'Engine?', choice: 'Postgres' }], form: null, auto: false, ...over });

test('runAnswersPromptBlock: empty when there is nothing to show', () => {
  assert.equal(runAnswersPromptBlock({}), '');
  assert.equal(runAnswersPromptBlock(null), '');
  assert.equal(runAnswersPromptBlock({ runAnswers: [] }), '');
  assert.equal(runAnswersPromptBlock({
    runAnswers: [entry()], priorAnswers: [{ id: 'x', question: ' Engine? ', choice: 'Postgres ' }],
  }), '');
});

test('runAnswersPromptBlock: shown with questions on or off, grouped by step, Away mode marked', () => {
  const runAnswers = [
    entry(),
    entry({ answers: [{ id: 'q2', question: 'Platform?', choice: 'iOS' }], auto: true }),
    entry({ nodeId: 'n_b', label: 'Sweep', answers: [], form: { form: 'deck', version: 3, values: { theme: 'dark' } }, auto: true }),
  ];
  for (const questionsEnabled of [false, true]) {
    const block = runAnswersPromptBlock({ questionsEnabled, runAnswers });
    assert.ok(block.startsWith('\n\n## Answered at other steps of this run — DO NOT ask these again\n'));
    assert.ok(block.endsWith('\n'));
    assert.equal(block.match(/^### Split$/gm).length, 1);
    assert.equal(block.match(/^### Sweep$/gm).length, 1);
    assert.match(block, /^- \*\*Q:\*\* Engine\? — \*\*A:\*\* Postgres$/m);
    assert.match(block, /^- \*\*Q:\*\* Platform\? — \*\*A:\*\* iOS _\(chosen automatically by Away mode\)_$/m);
    assert.match(block, /Form `deck` \(version 3\) _\(chosen automatically by Away mode\)_\n```json\n\{\n  "theme": "dark"\n\}\n```/);
  }
});

test('runAnswersPromptBlock: answers already on the answers port are not repeated', () => {
  const extra = entry({ answers: [...entry().answers, { id: 'q2', question: 'Platform?', choice: 'iOS' }] });
  const priorAnswers = [{ id: 'q1', question: 'Engine?', choice: 'Postgres' }];
  const block = runAnswersPromptBlock({ runAnswers: [extra], priorAnswers });
  assert.match(block, /Engine\?/);
  assert.match(block, /Platform\?/);
  const form = entry({ answers: [], form: { form: 'deck', version: 1, values: { theme: 'dark', tags: ['a'] } } });
  const projected = [{ id: 'theme', question: 'theme', choice: 'dark' }, { id: 'tags', question: 'tags', choice: '["a"]' }];
  assert.equal(runAnswersPromptBlock({ runAnswers: [form], priorAnswers: projected }), '');
  assert.match(runAnswersPromptBlock({ runAnswers: [form], priorAnswers: projected.slice(0, 1) }), /Form `deck`/);
});
