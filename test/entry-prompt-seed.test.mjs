import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPromptArtifact, renderAttachmentsBlock } from '../src/core/phases.mjs';
import { checkRows } from './helpers/rows.mjs';

test('renderPromptArtifact and renderAttachmentsBlock: request + attachments only when present', async () => {
  await checkRows([
    { name: 'renderPromptArtifact embeds the request and lists attachments only when there are some', run: async () => {
      await checkRows([
        { name: 'renderPromptArtifact embeds the request and lists attachments', run: async () => {
          const md = renderPromptArtifact('BUILD THE THING', [{ name: 'spec.md', path: '/pipe/extras/spec.md' }]);
          assert.match(md, /No upstream agent produced this artifact/);
          assert.match(md, /## Original request/);
          assert.match(md, /BUILD THE THING/);
          assert.match(md, /## Attached files/);
          assert.match(md, /\/pipe\/extras\/spec\.md/);
        } },
        { name: 'renderPromptArtifact omits the attachments section when there are none', run: async () => {
          assert.doesNotMatch(renderPromptArtifact('X', []), /## Attached files/);
        } },
      ]);
    } },
    { name: 'renderPromptArtifact with a plan: the plan-of-record header, ## Request only with a request, ## Plan, then the other attached files', run: () => {
      const extras = [{ name: 'spec.md', path: '/pipe/extras/spec.md' }];
      const head = '# Task (the plan of record)\n\n'
        + 'This is the task and its plan. Build it as written. Do not plan again. If the code makes a step impossible, '
        + 'do the nearest thing that works and say so in your summary.\n\n';
      const files = '\n## Attached files\n\nThe user attached these files; read any that are relevant:\n\n- `/pipe/extras/spec.md` (spec.md)\n';
      assert.equal(
        renderPromptArtifact('  skip the migration \n', extras, { text: '\n# Billing page\n\n1. Add the route.\n  ' }),
        `${head}## Request\n\nskip the migration\n\n## Plan\n\n# Billing page\n\n1. Add the route.\n${files}`,
      );
      assert.equal(renderPromptArtifact('', [], { text: '# Billing page' }), `${head}## Plan\n\n# Billing page\n`,
        'no request: no ## Request, no attachments block');
      assert.equal(renderPromptArtifact('   ', [], { text: 'P' }), `${head}## Plan\n\nP\n`, 'a blank request is no request');
      assert.equal(renderPromptArtifact('X', [], null), renderPromptArtifact('X', []), 'plan null: today\'s bytes');
    } },
    { name: 'renderAttachmentsBlock is the single source for the attachments list', run: () => {
      assert.equal(renderAttachmentsBlock([]), '');
      const block = renderAttachmentsBlock([{ name: 'a.txt', path: '/pipe/extras/a.txt' }]);
      assert.match(block, /## Attached files/);
      assert.match(block, /- `\/pipe\/extras\/a\.txt` \(a\.txt\)/);
    } },
  ]);
});
