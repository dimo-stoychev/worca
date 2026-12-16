// src/core/computer-use/sandbox/messages.mjs
// The words a refused or failed unattended session shows, one per CU_SANDBOX_CODES entry. Each takes the details its
// text names (all optional) and returns one line; none ever carries a key or a secret.

const first = (s) => String(s ?? '').split('\n')[0].trim();

export const CU_SANDBOX_MESSAGES = Object.freeze({
  unattendedMissing: ({ backend } = {}) => 'Unattended computer use needs a sandbox with a display: start Docker, or set up E2B (docs/e2b.md). '
    + `The card asked for ${backend || 'a sandbox'}, which is not set up.`,
  sandboxImage: ({ name } = {}) => `The E2B template ${name || 'worca-cu-desktop'} is not on this E2B server. Build it once with: npm run e2b:build-desktop`,
  sandboxStart: ({ why } = {}) => `The computer-use sandbox did not start: ${first(why) || 'no reason given'}.`,
  sandboxDesktop: () => 'The sandbox desktop did not start within 45 s.',
  sandboxRuntime: () => 'The computer-use runtime in the sandbox did not answer within 15 s.',
  sandboxPlatform: () => 'Unattended computer use is not available on Windows hosts yet.',
});
