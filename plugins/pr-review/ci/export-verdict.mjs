// plugins/pr-review/ci/export-verdict.mjs — after a headless review run, write the run's last
// implementation verdict and its outcome as two files for the Post job. Reads Worca's code, changes
// none; the verdict is NOT validated here (`worca pr post` does that in Post).
// Usage: --worca-app <dir> --log <file> --exit <n> --out <dir>. Always exits 0.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { outcomeOfRun, pipelineDirOf } from './outcome.mjs';

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function main(argv) {
  const app = arg(argv, '--worca-app');
  const logFile = arg(argv, '--log');
  const out = arg(argv, '--out');
  const exitCode = Number.parseInt(arg(argv, '--exit') ?? '', 10);
  mkdirSync(out, { recursive: true });
  let pipelineDir = null;
  let verdicts = [];
  try {
    pipelineDir = pipelineDirOf(readFileSync(logFile, 'utf8'));
    if (pipelineDir) {
      const base = resolve(app);
      const { resolvePipelineId } = await import(pathToFileURL(join(base, 'src/core/artifacts.mjs')).href);
      const { runVerdicts } = await import(pathToFileURL(join(base, 'src/core/pr-post.mjs')).href);
      const id = resolvePipelineId(pipelineDir);
      if (!id) throw new Error('the pipeline directory has no run id');
      verdicts = runVerdicts(id);
      const last = [...verdicts].sort((a, b) => (a.cycle ?? 0) - (b.cycle ?? 0)).at(-1);
      if (last) {
        const v = { summary: last.summary, issues: last.issues };
        if (last.verdict !== undefined) v.verdict = last.verdict;
        if (last.score !== undefined) v.score = last.score;
        writeFileSync(join(out, 'verdict.json'), JSON.stringify(v));
      }
    }
  } catch (e) {
    process.stderr.write(`pr-review: could not read the run's verdict: ${e?.message ?? e}\n`);
    pipelineDir = null;
    verdicts = [];
  }
  writeFileSync(join(out, 'outcome.json'), JSON.stringify(outcomeOfRun({ exitCode, pipelineDir, verdicts })));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}
