// src/core/computer-use/install.mjs — where `worca computer-use install` left the runtime binary.
import { resolveComputerUseRuntimeBin } from './runtime-bin.mjs';

/** The installed runtime binary (or the WORCA_CU_RUNTIME_BIN override), or null when there is none. Options go to the resolver. */
export async function installedRuntimeBin(opts = {}) {
  const r = await resolveComputerUseRuntimeBin(opts);
  return r.ok ? r.bin : null;
}
