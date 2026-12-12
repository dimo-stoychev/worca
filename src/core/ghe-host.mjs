// src/core/ghe-host.mjs
// GitHub Enterprise Cloud with data residency lives at <tenant>.ghe.com. This module
// is the server's one place for every rule about that host: input normalisation (the
// rule itself is in src/shared/ghe-host.mjs, which the browser reads too), the URLs
// derived from it, which origins a tenant owns and which hosts an egress policy must
// let through. It imports only that pure leaf, so settings, the Copilot helpers, the
// credential broker and the egress policy can all use it without a cycle.
//
// Self-hosted GitHub Enterprise Server (/api/v3) is NOT covered; a GHES variant would
// be one more branch in gheUrls().

import { GHE_COM_ACCOUNT_TYPE, normalizeGheHost, copilotBlockHost } from '../shared/ghe-host.mjs';

export { GHE_COM_ACCOUNT_TYPE, normalizeGheHost, copilotBlockHost };

/** The web and REST origins of a GitHub host (null → github.com). */
export function gheUrls(host) {
  if (!host) return { host: 'github.com', web: 'https://github.com', api: 'https://api.github.com' };
  return { host, web: `https://${host}`, api: `https://api.${host}` };
}

/** The Copilot gateway a tenant uses when the token exchange names none. */
export function gheGatewayFallback(host) {
  return `https://copilot-api.${host}`;
}

/**
 * Whether `origin` is a subdomain of tenant `host` served over plain https: no port,
 * no credentials. Look-alikes (acme.ghe.com.evil.example, evilacme.ghe.com) fail.
 */
export function isTenantOrigin(origin, host) {
  const h = normalizeGheHost(host);
  if (!h) return false;
  try {
    const u = new URL(origin);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && u.hostname.endsWith(`.${h}`);
  } catch { return false; }
}

/**
 * The tenant host a GitHub URL names: https://acme.ghe.com or https://api.acme.ghe.com
 * → acme.ghe.com; anything else (github.com, http, other hosts) → null.
 */
export function gheTenantOfUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    const direct = normalizeGheHost(u.hostname);
    if (direct) return direct;
    return u.hostname.startsWith('api.') ? normalizeGheHost(u.hostname.slice(4)) : null;
  } catch { return null; }
}

/** The egress allow entries GitHub documents for Copilot on a tenant: the apex and its subdomains. */
export function gheEgressAllow(host) {
  const h = normalizeGheHost(host);
  return h ? [h, `.${h}`] : [];
}
