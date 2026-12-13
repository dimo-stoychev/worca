// Reads the evidence folder the CI Evidence job produced. The folder is untrusted data: the file is
// size-bounded, validated by parseEvidenceText, and a refusal reason goes to the log only.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { EVIDENCE_MAX_BYTES, evidenceSummary, parseEvidenceText } from '../ci/evidence/format.mjs';

// At most EVIDENCE_MAX_BYTES + 1 bytes, so an oversized file is seen as oversized. Null when absent.
export function readBounded(path, max = EVIDENCE_MAX_BYTES + 1) {
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch (e) {
    if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return null;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error('not a regular file');
    const buf = Buffer.alloc(max);
    const n = readSync(fd, buf, 0, max, 0);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

export function readEvidence({ dir, head, required = false, criteriaDir = '', readFile = readBounded, log = () => {} }) {
  const opts = { required, criteriaDir };
  if (!dir) return { evidence: null, summary: evidenceSummary(null, { ...opts, available: false }) };
  let text;
  try {
    text = readFile(join(dir, 'evidence.json'));
  } catch (e) {
    log('warn', `evidence refused: ${e?.code ?? e?.message ?? 'unreadable'}`);
    const bad = { status: 'error', reason: 'invalid-evidence', checks: [] };
    return { evidence: null, summary: evidenceSummary(bad, { ...opts, available: true }) };
  }
  if (text === null || text === undefined) {
    return { evidence: null, summary: evidenceSummary(null, { ...opts, available: true }) };
  }
  const parsed = parseEvidenceText(text, { head });
  if (!parsed.ok) {
    log('warn', `evidence refused: ${parsed.error}`);
    const bad = { status: 'error', reason: 'invalid-evidence', checks: [] };
    return { evidence: null, summary: evidenceSummary(bad, { ...opts, available: true }) };
  }
  return { evidence: parsed.evidence, summary: evidenceSummary(parsed.evidence, { ...opts, available: true }) };
}
