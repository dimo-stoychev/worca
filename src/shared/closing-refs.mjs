// src/shared/closing-refs.mjs — a reference after a closing keyword made inert, so a merge closes no issue. Used by the
// commit message (src/core/commit-message.mjs) and by a Shaper pull request's follow-ups (src/shared/shape/follow-ups.mjs).
// Pure, no DOM.

// What GitHub reads as "close this issue on merge": "fixes #8", "Closes: GH-8", "resolved acme/app#8".
const CLOSING_REF = /(\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+)((?:[\w.-]+\/[\w.-]+)?)(?:#|GH-)(\d+)\b/gi;

/** `text` with every closing reference written as plain words: "Fixes #12" → "Fixes issue 12",
 *  "closes acme/app#3" → "closes acme/app issue 3". Anything else is unchanged. */
export function inertClosingRefs(text) {
  return String(text ?? '').replace(CLOSING_REF, (_, keyword, repo, n) => `${keyword}${repo ? `${repo} ` : ''}issue ${n}`);
}
