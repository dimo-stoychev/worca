// src/shared/computer-use/sandbox.mjs
// Unattended (sandbox) session helpers shared by server and browser. No node imports.
// Snapshot fields read here: `snapshot.mode` ('attended'|'unattended'), `snapshot.sandbox.backend` ('docker'|'e2b'),
// `snapshot.pauseBeforeMs` (the pause/review timeout in ms; shown as whole seconds).

export const CU_SANDBOX_LABELS = Object.freeze({ docker: 'Docker', e2b: 'E2B' });

export const CU_UNATTENDED_TAKEOVER_ERROR = Object.freeze({
  error: 'unattended',
  message: 'This session runs in a sandbox; there is no screen to take over. Stop it or answer its reviews.',
});

/** A sandboxed session has no screen to take over. */
export const cuTakeoverAllowed = (snapshot) => snapshot?.mode !== 'unattended';

/** The one-line summary the panel shows for an unattended session. */
export function unattendedPanelLine(snapshot) {
  const backend = snapshot?.sandbox?.backend;
  const label = CU_SANDBOX_LABELS[backend] ?? backend ?? 'sandbox';
  const ms = snapshot?.pauseBeforeMs;
  const secs = Math.round((Number.isFinite(ms) ? ms : 15000) / 1000);
  return `Runs in a ${label} sandbox · nobody can take over · reviews cancel if not answered in ${secs} s`;
}
