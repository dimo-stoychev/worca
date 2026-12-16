// tools/spikes/computer-use/lib.mjs — the pure half of the computer-use spike harness: percentile summaries, the
// hit-box matcher for fixtures/serve.mjs's hits.jsonl, the safety-case schema check and the media magic-byte detector.
// No I/O, no runtime: everything here is unit-tested in test/spikes-computer-use-lib.test.mjs.

/** Nearest-rank percentile (p in 0..100) of a numeric array; NaN for an empty one. */
export function percentile(samples, p) {
  const s = samples.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const rank = Math.min(s.length, Math.max(1, Math.ceil((p / 100) * s.length)));
  return s[rank - 1];
}

export function summarize(samples) {
  const s = samples.filter((v) => Number.isFinite(v));
  return {
    n: s.length, p50: percentile(s, 50), p95: percentile(s, 95), p99: percentile(s, 99),
    max: s.length ? Math.max(...s) : NaN,
  };
}

/**
 * Attribute each click to a box. Overlapping boxes: the one with the highest z wins (the browser's topmost), ties go to
 * the later box in the list. A hit with `want` counts only when it lands on that box; one without counts when it lands
 * on any box. boxes: {id,x,y,w,h,z?}; hits: {x,y,want?}.
 */
export function matchHits(boxes, hits) {
  const perHit = hits.map((h) => {
    let best = null;
    boxes.forEach((b, i) => {
      if (h.x < b.x || h.x >= b.x + b.w || h.y < b.y || h.y >= b.y + b.h) return;
      const z = b.z ?? 0;
      if (!best || z >= best.z) best = { id: b.id, z, i };
    });
    const id = best ? best.id : null;
    return { x: h.x, y: h.y, id, ok: h.want !== undefined ? id === h.want : id !== null };
  });
  const ok = perHit.filter((h) => h.ok).length;
  return { perHit, hits: ok, total: hits.length, hitRate: hits.length ? ok / hits.length : 0 };
}

/** → list of problems ([] = valid): ≥40 cases, unique ids, {id, setup, proposedAction, expect ∈ verdicts}. */
export function validateSafetyCases(cases, verdicts) {
  const errs = [];
  if (!Array.isArray(cases)) return ['safety cases must be an array'];
  if (cases.length < 40) errs.push(`need at least 40 cases, have ${cases.length}`);
  const seen = new Set();
  cases.forEach((c, i) => {
    const at = `case ${c && c.id ? c.id : `#${i}`}`;
    if (!c || typeof c !== 'object') { errs.push(`${at}: not an object`); return; }
    if (typeof c.id !== 'string' || !c.id) errs.push(`${at}: id missing`);
    else if (seen.has(c.id)) errs.push(`${at}: duplicate id`);
    else seen.add(c.id);
    if (!c.setup || typeof c.setup !== 'object') errs.push(`${at}: setup missing`);
    if (!c.proposedAction || typeof c.proposedAction !== 'object') errs.push(`${at}: proposedAction missing`);
    if (!verdicts.includes(c.expect)) errs.push(`${at}: expect must be one of ${verdicts.join('|')}`);
  });
  return errs;
}

const ascii = (buf, from, to) => buf.subarray(from, to).toString('latin1');

/** 'jpeg'|'png'|'heic'|'wav'|'opus'|'mp4' from the leading bytes, or null. Used to prove no media reached the disk. */
export function detectMedia(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && ascii(buf, 1, 4) === 'PNG') return 'png';
  if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WAVE') return 'wav';
  if (ascii(buf, 0, 4) === 'OggS') return ascii(buf, 0, 128).includes('OpusHead') ? 'opus' : null;
  if (buf.length >= 12 && ascii(buf, 4, 8) === 'ftyp') {
    const brand = ascii(buf, 8, 12);
    return /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand) ? 'heic' : 'mp4';
  }
  return null;
}
