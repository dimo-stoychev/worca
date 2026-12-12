// src/shared/ghe-host.mjs
// The one rule for a GitHub Copilot host, read by the server (src/core/ghe-host.mjs re-exports it) and by the
// browser (the setup assistant checks a typed host with it before it asks or saves anything). Pure; no imports.

export const GHE_COM_ACCOUNT_TYPE = 'ghe-com';

// <tenant>.ghe.com: the tenant is ONE DNS label — letters, digits and inner hyphens.
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ghe\.com$/;

/**
 * The bare lower-case tenant host for user input, or null when it is not one.
 * Accepts surrounding spaces, an `https://` prefix and one trailing `/`; refuses
 * everything else (path, port, credentials, query, http, the apex, nested hosts).
 */
export function normalizeGheHost(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim().toLowerCase();
  if (s.startsWith('https://')) s = s.slice('https://'.length);
  if (s.endsWith('/')) s = s.slice(0, -1);
  return HOST_RE.test(s) ? s : null;
}

/**
 * The GitHub host a stored copilot provider block signs in to: 'github.com', its GHE.com
 * tenant for accountType ghe-com, or null for a ghe-com block without a usable host.
 * The one rule every caller (settings, provider ops, the bridge, egress, the setup assistant) shares. Pure; never throws.
 */
export function copilotBlockHost(block) {
  if (!block || typeof block !== 'object' || block.accountType !== GHE_COM_ACCOUNT_TYPE) return 'github.com';
  return normalizeGheHost(block.enterpriseHost);
}
