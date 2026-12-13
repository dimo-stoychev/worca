import { readFileSync, existsSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const VERDICT_FILES = ['security-review-cycle1.json', 'core-review-cycle1.json', 'tests-review-cycle1.json', 'design-review-cycle1.json', 'challenge-cycle1.json'];

function bound(inputs, id) {
  const p = inputs[id]?.path;
  if (!p || !existsSync(p) || !readFileSync(p, 'utf8').trim()) throw new Error(`proofAssemble: input '${id}' is missing or empty`);
  return p;
}

/** path → its first added line in the diff (the new-file side of the first hunk). */
function firstAddedLines(diffText) {
  const out = new Map();
  let path = null;
  for (const l of diffText.split('\n')) {
    if (l.startsWith('+++ ')) { path = l.startsWith('+++ b/') ? l.slice(6) : null; continue; }
    const h = path && !out.has(path) ? /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l) : null;
    if (h) out.set(path, Number(h[1]) || 1);
  }
  return out;
}

export default async function ({ ctx, inputs, outputs }) {
  const challengedText = readFileSync(bound(inputs, 'challenged'), 'utf8');
  const diffText = readFileSync(bound(inputs, 'diff'), 'utf8');
  const read = [];
  const seen = new Set();
  const added = firstAddedLines(diffText);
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
      // A reviewer that names only a changed file is anchored to that file's first changed line, so the issue can be posted inline.
      issues.push(added.has(i.location) ? { ...i, location: `${i.location}:${added.get(i.location)}` } : i);
    }
  }
  const summary = `${issues.length} issue(s) from ${read.length} verdict(s)`;
  writeFileSync(outputs.review.path, `# PR review\n\n${summary}\n\n## Challenged review\n\n${challengedText.trim()}\n\n## Diff (${diffText.split('\n').length} lines)\n`);
  appendFileSync(outputs.review.path, `\nreceived: inputs ${Object.keys(inputs).join(', ')}; verdicts ${read.join(', ') || '(none)'}\n`);
  return { summary, verdict: { summary, issues } };
}
