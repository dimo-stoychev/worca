// src/shared/chat-source-branch.mjs
// "Chat runs: source branch": which branch a chat-proposed run card starts from when the chat names none.
// The modes, labels, default and every hint and refusal sentence, shared by the core (settings, the gate,
// the proposal check) and the browser (the run card, the Add project dialog, the project Settings). Pure: no imports, no I/O.

export const CHAT_SOURCE_BRANCH_ID = 'chat.sourceBranch';
export const CHAT_SOURCE_BRANCH_SETTING = 'Chat runs: source branch';
export const CHAT_SOURCE_BRANCH_MODES = Object.freeze(['current', 'require', 'decide', 'fixed']);
export const DEFAULT_CHAT_SOURCE_BRANCH = 'current';
export const CHAT_SOURCE_BRANCH_LABELS = Object.freeze({
  current: 'Auto (HEAD)', require: 'Chat asks me', decide: 'Chat decides', fixed: 'Fixed branch',
});
export const CHAT_SOURCE_BRANCH_FIXED_ID = 'chat.sourceBranchFixed';
export const CHAT_SOURCE_BRANCH_FIXED_LABEL = 'Chat runs: fixed branch';
/** Values an older Worca stored, read as their successor ("Ask me on the card" asked for a pick: now the chat asks). */
export const RETIRED_CHAT_SOURCE_BRANCH = Object.freeze({ ask: 'require' });
export const CHAT_SOURCE_BRANCH_ROW = 'When the chat names no branch';
export const CHAT_SOURCE_BRANCH_INFO = 'Where a chat run starts when the chat names no branch. A pick on the card wins.';

/** A stored or posted value → one of the modes; a retired id reads as its successor; anything else reads the default. */
export function normalizeChatSourceBranch(value) {
  if (CHAT_SOURCE_BRANCH_MODES.includes(value)) return value;
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(RETIRED_CHAT_SOURCE_BRANCH, value)) return RETIRED_CHAT_SOURCE_BRANCH[value];
  return DEFAULT_CHAT_SOURCE_BRANCH;
}

/** The one branch to preselect on the card: the only branch of the project, when the gate needs a branch (require) and none is
 *  chosen yet. Auto (HEAD), Fixed and Chat decides never preselect: a pick there would turn "follow HEAD" into a named branch. */
export function soleBranchPick({ need, branches, want }) {
  return need === true && !want && Array.isArray(branches) && branches.length === 1 ? branches[0] : want || '';
}

/** The `current` option and sub-line: names the checked-out branch, never a detached 'HEAD'. */
export function currentBranchLabel(name) {
  return name && name !== 'HEAD' ? `${CHAT_SOURCE_BRANCH_LABELS.current}: ${name}` : CHAT_SOURCE_BRANCH_LABELS.current;
}

/** The `fixed` option and sub-line: names the branch the project setting fixes. */
export function fixedBranchLabel(name) {
  return name ? `${CHAT_SOURCE_BRANCH_LABELS.fixed}: ${name}` : CHAT_SOURCE_BRANCH_LABELS.fixed;
}

/** A branch name the Fixed branch setting accepts: the rules of git-sync.mjs `isSafeBranchName` (a parity test pins them),
 *  repeated here because the browser and the settings cascade can only import this folder. */
export function isFixedBranchName(s) {
  if (typeof s !== 'string' || !s || s.length > 255) return false;
  if (!/^[A-Za-z0-9._/-]+$/.test(s) || /^[0-9a-f]{40}$/i.test(s)) return false;
  if (s.startsWith('-') || s.startsWith('/') || s.endsWith('/') || s.endsWith('.') || s.endsWith('.lock')) return false;
  if (s.includes('..') || s.includes('//')) return false;
  return s.split('/').every((c) => c && !c.startsWith('.') && !c.endsWith('.lock'));
}

const WHERE = `Set in this project's Settings › Chat › ${CHAT_SOURCE_BRANCH_SETTING}.`;
/** A project or member name in assistant-facing text, rendered as data: hard quotes, newlines and quotes escaped. */
export const quoteName = (name) => JSON.stringify(String(name));

export const SOURCE_BRANCH_TEXT = Object.freeze({
  pick: 'Pick a source branch to start this run.',
  members: (names) => `Pick a source branch for: ${names.join(', ')}.`,
  empty: 'No branches found. Ask in the chat which branch to use.',
  failed: 'Could not load the branches. Ask in the chat which branch to use.',
  /** Where the mode is set: the setting is per project. */
  where: WHERE,
  /** The refusal of a user-level write. */
  perProject: `${CHAT_SOURCE_BRANCH_ID} is set per project. ${WHERE}`,
  invalid: `${CHAT_SOURCE_BRANCH_ID} must be one of ${CHAT_SOURCE_BRANCH_MODES.join(' | ')}`,
  failedList: 'Could not load the branches. Open the list again.',
  fixedNeedsBranch: `${CHAT_SOURCE_BRANCH_LABELS.fixed} needs a branch. ${WHERE}`,
  fixedPick: `Pick a branch for ${CHAT_SOURCE_BRANCH_LABELS.fixed}.`,
  fixedNeedsName: `${CHAT_SOURCE_BRANCH_LABELS.fixed} needs a branch name.`,
  fixedBadName: `${CHAT_SOURCE_BRANCH_LABELS.fixed} needs a valid branch name.`,
  fixedInvalid: `${CHAT_SOURCE_BRANCH_FIXED_ID} must be a branch name`,
  fixedNone: `No branch is picked for ${CHAT_SOURCE_BRANCH_LABELS.fixed}. ${WHERE}`,
  fixedOption: 'Fixed branch',
  option: 'Pick a branch…',
  loading: 'Loading branches…',
  notPicked: 'not picked',
});

/** The `require` refusal of a project proposal with no branch: tells the assistant to ask the user. */
export function proposalSourceRequired(name) {
  return `No source branch for ${quoteName(name)}: its "${CHAT_SOURCE_BRANCH_SETTING}" setting is "${CHAT_SOURCE_BRANCH_LABELS.require}". `
    + 'Ask the user in the chat which branch to start from, then propose again with sourceBranch.';
}

/** The workspace variant: names every member the setting refuses. */
export function proposalSourceRequiredMembers(names) {
  return `No source branch for ${names.map(quoteName).join(', ')}: their "${CHAT_SOURCE_BRANCH_SETTING}" setting is "${CHAT_SOURCE_BRANCH_LABELS.require}". `
    + 'Ask the user in the chat which branch to start from, then propose again with sourceBranch or sourceBranchByKey.';
}

/** POST /api/run: the stored fixed branch no longer exists (or none is stored). */
export function fixedBranchMissing(branch) {
  return `The fixed branch ${quoteName(branch)} no longer exists. ${WHERE}`;
}

/** POST /api/run: the remote could not be reached, so the fixed branch of a workspace member could not be checked. */
export function fixedBranchUnchecked(branch) {
  return `The fixed branch ${quoteName(branch)} could not be checked: the remote could not be reached. Start the run again.`;
}

/** The `fixed` refusal of a project proposal with no branch: tells the assistant to tell the user or name a branch. */
export function proposalFixedMissing(name, branch) {
  return `The fixed source branch ${quoteName(branch || '(none picked)')} of ${quoteName(name)} no longer exists: its "${CHAT_SOURCE_BRANCH_SETTING}" setting is "${CHAT_SOURCE_BRANCH_LABELS.fixed}". `
    + 'Tell the user, or ask which branch to start from and propose again with sourceBranch.';
}

/** The workspace variant: entries are { name, branch }. */
export function proposalFixedMissingMembers(entries) {
  const list = entries.map((e) => `${quoteName(e.name)} (${quoteName(e.branch || '(none picked)')})`).join(', ');
  return `The fixed source branch no longer exists for ${list}: their "${CHAT_SOURCE_BRANCH_SETTING}" setting is "${CHAT_SOURCE_BRANCH_LABELS.fixed}". `
    + 'Tell the user, or ask which branch to start from and propose again with sourceBranch or sourceBranchByKey.';
}
