// src/core/secrets/moves.mjs — whether this install moves keys already saved in files into the vault. Only a local one
// does (migrate.mjs); a native install with remote access still stores newly entered keys in the vault.
import { detectDeployment } from '../deployment.mjs';
import { isRemoteMode, readRemoteAccessConfig } from '../remote-access.mjs';

export function movesSavedKeys(env = process.env) {
  let remoteMode = false;
  try { remoteMode = isRemoteMode(readRemoteAccessConfig(env)); } catch { /* unreadable config: a local install */ }
  return detectDeployment(env, { remoteMode }) === 'local';
}
