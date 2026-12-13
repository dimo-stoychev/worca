// pr-post.mjs — what `worca pr post` and the server's review finish share: a run's verdicts, a verdict file
// read as untrusted text, a PR address, and the host that posts the review.
import { readPipelineExtras } from './artifacts.mjs';
import { normalizeReview } from './protocol.mjs';
import { parseGithubPrUrl } from './forge.mjs';
import { forgeOfRepo } from './automations.mjs';
import { githubReviewOps } from './automation-github.mjs';
import { createAzureAutomationHost } from './automation-azure.mjs';
import { parseAzurePrUrl, azurePrUrl } from '../shared/azure-remote.mjs';

export const MAX_VERDICT_BYTES = 1048576;
export const MAX_ISSUES = 200;
export const FIELD_LIMITS = { title: 300, location: 300, detail: 8000, summary: 20000 };
const ISSUE_TEXT_FIELDS = ['severity', 'title', 'detail', 'location', 'status'];

/** The implementation review verdicts of a run (what the server reviews with). */
export function runVerdicts(pipelineId) {
  return readPipelineExtras(pipelineId).reviews.filter((r) => r.kind === 'impl' || r.kind === 'impl-review' || !r.kind);
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
const clean = (s) => s.replace(CONTROL, '');

/** Verdict file text → { ok, reviews } | { ok: false, error }. The text is untrusted: size, shape and length are checked. */
export function parseVerdictText(text) {
  const raw = String(text ?? '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_VERDICT_BYTES) return { ok: false, error: 'the verdict file is larger than 1 MiB' };
  let obj;
  try { obj = JSON.parse(raw); } catch { return { ok: false, error: 'the verdict file is not valid JSON' }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'the verdict must be a JSON object' };
  const out = { ...obj };
  if (obj.issues !== undefined) {
    if (!Array.isArray(obj.issues)) return { ok: false, error: '"issues" must be a list' };
    if (obj.issues.length > MAX_ISSUES) return { ok: false, error: `the verdict lists more than ${MAX_ISSUES} issues` };
    out.issues = [];
    for (let i = 0; i < obj.issues.length; i++) {
      const it = obj.issues[i];
      const n = i + 1;
      if (!it || typeof it !== 'object' || Array.isArray(it)) return { ok: false, error: `issue ${n} is not an object` };
      const c = { ...it };
      for (const f of ISSUE_TEXT_FIELDS) {
        if (it[f] === undefined) continue;
        if (typeof it[f] !== 'string') return { ok: false, error: `issue ${n}: "${f}" must be text` };
        c[f] = clean(it[f]);
        if (FIELD_LIMITS[f] && c[f].length > FIELD_LIMITS[f]) return { ok: false, error: `issue ${n}: "${f}" is longer than ${FIELD_LIMITS[f]} characters` };
      }
      out.issues.push(c);
    }
  }
  if (obj.summary !== undefined) {
    if (typeof obj.summary !== 'string') return { ok: false, error: '"summary" must be text' };
    out.summary = clean(obj.summary);
    if (out.summary.length > FIELD_LIMITS.summary) return { ok: false, error: `"summary" is longer than ${FIELD_LIMITS.summary} characters` };
  }
  return { ok: true, reviews: [{ cycle: 1, ...normalizeReview(out) }] };
}

/** `--pr` value → { ok, repo, number, url } | { ok: false, error }. GitHub and Azure DevOps pull request URLs only. */
export function parsePrTarget(text) {
  const gh = parseGithubPrUrl(text);
  if (gh) return { ok: true, repo: `${gh.owner}/${gh.repo}`, number: gh.number, url: gh.url };
  const az = parseAzurePrUrl(text);
  if (az) return { ok: true, repo: `dev.azure.com/${az.org}/${az.project}/${az.repo}`, number: az.number, url: azurePrUrl(az, az.number) };
  return { ok: false, error: '--pr must be a GitHub or Azure DevOps pull request URL' };
}

/** The host whose `review` posts to this repo's forge. */
export function reviewHostFor(repo, { ghApi, azureHost = null }) {
  return forgeOfRepo(repo) === 'azure' ? (azureHost || createAzureAutomationHost({})) : githubReviewOps(ghApi);
}
