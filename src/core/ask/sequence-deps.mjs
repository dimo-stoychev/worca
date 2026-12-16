// src/core/ask/sequence-deps.mjs — the run sequence tool's bundle (plan 05 C15): the family tools.mjs lists
// (sequence-tools.mjs) and the check it calls (sequence-proposal.mjs validateRunSequence). Spread into the MCP child's
// deps beside the security bundle (mcp-stdio.mjs createAskToolServer, which the relay uses too). The check writes
// nothing: the parent's turn checks again and adds the card.
import { sequenceToolFamily } from './sequence-tools.mjs';
import { validateRunSequence } from './sequence-proposal.mjs';

export function defaultSequenceDeps() {
  return { toolFamilies: [sequenceToolFamily], sequences: { validate: validateRunSequence } };
}
