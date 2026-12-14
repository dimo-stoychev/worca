// plugins/pr-review/scripts/pr-review-hold.mjs — the `prReviewHold` script, between the gate and the reviewers: a pull
// request that adds or changes a link out of the checkout is not reviewed, and is not skipped either. On such a link
// the verdict is blocking: the diff and the scan are not passed on, so no reviewer starts, and `held` goes to assemble,
// which posts the link as the review. Otherwise the gate's diff and scan are passed on as they are. No model.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { linkIssues } from '../gate/scan-checkout.mjs';

export default async function ({ inputs, outputs }) {
  let scan = null;
  try { scan = JSON.parse(readFileSync(inputs.scan.path, 'utf8')); } catch { /* reported below */ }
  if (!scan || scan.version !== 1) throw new Error("prReviewHold: the gate's scan is missing or not version 1");
  // Every output is written on both paths, so a later step never reads a missing file.
  copyFileSync(inputs.diff.path, outputs.diff.path);
  copyFileSync(inputs.scan.path, outputs.scan.path);
  const issues = linkIssues(scan.linksOut);
  if (!issues.length) {
    writeFileSync(outputs.held.path, '# Review held\n\nNot held.\n', 'utf8');
    const summary = 'No link out of the checkout from this pull request.';
    return { summary, verdict: { summary, issues: [] } };
  }
  const summary = `Held: ${issues.length} link${issues.length === 1 ? '' : 's'} out of the checkout; no reviewer was started.`;
  writeFileSync(outputs.held.path, ['# Review held', '', summary, '', ...issues.map((i) => `- ${i.detail}`), ''].join('\n'), 'utf8');
  return { summary, verdict: { summary, issues: issues.map(({ severity, title, detail, location }) => ({ severity, title, detail, location })) } };
}
