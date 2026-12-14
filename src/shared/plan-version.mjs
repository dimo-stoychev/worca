// src/shared/plan-version.mjs — the version a plan path names. Pure and browser-safe.

/** A plan path's version: `…-vN.md` is N, any other path 1. */
export function planVersionOf(relPath) {
  return Number(/-v(\d+)\.md$/.exec(String(relPath || ''))?.[1] || 1);
}
