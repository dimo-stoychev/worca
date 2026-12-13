import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

export default async function ({ ctx, params, outputs }) {
  const base = params.base || 'HEAD~1';
  const diff = execFileSync('git', ['diff', '--no-color', base, 'HEAD'], { cwd: ctx.cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (!diff.trim()) throw new Error(`proofGate: empty diff against ${base}`);
  writeFileSync(outputs.diff.path, '```diff\n' + diff.replace(/\n$/, '') + '\n```\n');
  return { summary: `diff against ${base}: ${diff.split('\n').length} lines` };
}
