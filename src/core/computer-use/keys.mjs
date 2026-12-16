// src/core/computer-use/keys.mjs
// Which key a realtime provider session runs on. The credential broker does not relay realtime sessions.
import { providerConfig, resolveProviderSecret } from '../settings.mjs';
import { providerKeyFor } from '../bridge/registry.mjs';
import { brokerEnabled } from '../broker-client.mjs';

export const CU_BROKER_MESSAGE = 'Computer use needs a realtime key on this computer; the credential broker does not relay realtime sessions yet.';

/** @returns {{ok:true, token:string}|{ok:false, code:'noKey'|'broker'}} */
export function resolveCuProviderKey(provider, { settings, env = process.env } = {}) {
  if (brokerEnabled(env)) return { ok: false, code: 'broker' };
  const own = settings?.computerUse?.keys?.[provider];
  let token = resolveProviderSecret(own, env, `computerUse.keys.${provider}`);
  if (!token && provider === 'openai-realtime') {
    token = providerKeyFor('openai', settings?.providers?.openai ?? providerConfig('openai'));
  }
  return token ? { ok: true, token } : { ok: false, code: 'noKey' };
}
