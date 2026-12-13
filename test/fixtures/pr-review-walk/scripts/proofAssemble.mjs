import { readFileSync, existsSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const VERDICT_FILES = ['security-review-cycle1.json', 'core-review-cycle1.json', 'tests-review-cycle1.json', 'design-review-cycle1.json', 'challenge-cycle1.json'];

function bound(inputs, id) {
  const p = inputs[id]?.path;
  if (!p || !existsSync(p) || !readFileSync(p, 'utf8').trim()) throw new Error(`proofAssemble: input '${id}' is missing or empty`);
  return p;
}

export default async function ({ ctx, inputs, outputs }) {
  const challengedText = readFileSync(bound(inputs, 'challenged'), 'utf8');
  const diffText = readFileSync(bound(inputs, 'diff'), 'utf8');
  const read = [];
  const seen = new Set();
  const issues = [];
  for (const f of VERDICT_FILES) {
    const p = join(ctx.pipelineDir, f);
    if (!existsSync(p)) continue;
    read.push(f);
    const v = JSON.parse(readFileSync(p, 'utf8'));
    for (const i of Array.isArray(v.issues) ? v.issues : []) {
      const key = `${i.title}|${i.location}`;
      if (seen.has(key)) continue;
      seen.add(key);
      issues.push(i);
    }
  }
  const summary = `${issues.length} issue(s) from ${read.length} verdict(s)`;
  writeFileSync(outputs.review.path, `# PR review\n\n${summary}\n\n## Challenged review\n\n${challengedText.trim()}\n\n## Diff (${diffText.split('\n').length} lines)\n`);
  appendFileSync(outputs.review.path, `\nreceived: inputs ${Object.keys(inputs).join(', ')}; verdicts ${read.join(', ') || '(none)'}\n`);
  return { summary, verdict: { summary, issues } };
}
