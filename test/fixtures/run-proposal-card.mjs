// test/fixtures/run-proposal-card.mjs — the run proposal card file's example (spec/run-proposal-card.txt, RC:13-110) and
// its six kinds (RC:146-313), as stored blocks with the key set validateProposal returns (src/core/ask/proposal.mjs).
// Plan 05 (05-2a): shared by the body, chips and words tests and, from 05-2b, the card's painter tests.

/** "Implement ⇄ review": a task, an implementer and a reviewer that loops back to it, an end. */
export const IMPLEMENT_REVIEW = Object.freeze({
  id: 'wf_implement_review',
  name: 'Implement ⇄ review',
  nodes: [
    { id: 'n_task', kind: 'task', x: 40, y: 200, config: {} },
    { id: 'n_impl', kind: 'agent', key: 'implementer', x: 320, y: 200, config: {} },
    { id: 'n_rev', kind: 'agent', key: 'reviewer', x: 600, y: 200, config: {} },
    { id: 'n_end', kind: 'end', x: 880, y: 200, config: {} },
  ],
  wires: [
    { id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_impl', port: 'task' } },
    { id: 'w2', from: { node: 'n_impl', port: 'done' }, to: { node: 'n_rev', port: 'done' } },
    { id: 'w3', from: { node: 'n_rev', port: 'review' }, to: { node: 'n_impl', port: 'fix' }, config: { maxCycles: 3 } },
    { id: 'w4', from: { node: 'n_rev', port: 'pass' }, to: { node: 'n_end', port: 'result' } },
  ],
});

const TARGET_NULLS = { projectKey: null, projectName: null, projectDir: null, workspaceId: null, workspaceName: null, members: null };
const PROJECT = { target: 'project', ...TARGET_NULLS, projectKey: 'shareloom-app-0a1b2c3d', projectName: 'shareloom-app', projectDir: '/repos/shareloom-app' };
const IMPL_REVIEW = { workflowId: IMPLEMENT_REVIEW.id, workflowName: IMPLEMENT_REVIEW.name };
const PLAIN = { guardrailsId: 'normal', memoryScope: null, sourceBranchByKey: null, note: null, attachments: [] };

/** The file's example: 285 characters of brief (the plan says 275; the owner's text is kept), main → fix/duplicate-invites. */
export const SHARE_SHEET_BRIEF = 'Stop the share sheet from sending a second invite when a contact is tapped twice. Dedupe in-flight requests by contact id in InviteService, add a regression test for the double tap, and keep the invite_sent event firing once. The web share sheet uses the same service, so check it too.';

export const PROJECT_CARD = Object.freeze({
  ...PROJECT, ...IMPL_REVIEW, ...PLAIN,
  title: 'Fix duplicate invites on the share sheet', brief: SHARE_SHEET_BRIEF,
  sourceBranch: 'main', featureBranch: 'fix/duplicate-invites',
});

/** Scheduled: every weekday at 02:00; the primary reads "Schedule · Weekdays 02:00". */
export const SCHEDULED_CARD = Object.freeze({
  ...PROJECT, ...IMPL_REVIEW, ...PLAIN,
  title: 'Bump dependencies and fix what breaks',
  brief: 'Every weekday night, update npm and CocoaPods dependencies within their ranges, run the full test suite and fix whatever the updates break. Skip major versions and list them in the PR instead.',
  sourceBranch: 'main', featureBranch: 'chore/nightly-deps',
  schedule: { kind: 'repeat', rule: { freq: 'weekly', interval: 1, weekdays: ['mo', 'tu', 'we', 'th', 'fr'], time: '02:00', tz: 'Europe/Sofia' }, overlap: 'skip', maxFailures: 3 },
});

/** From a GitHub issue: no brief, the issue's reference and title. */
export const ISSUE_CARD = Object.freeze({
  ...PROJECT, ...IMPL_REVIEW, ...PLAIN,
  title: 'Fix the crash when sharing an album offline', brief: '',
  sourceBranch: 'main', featureBranch: 'fix/offline-share-crash',
  source: { type: 'plugin', plugin: 'github-source', sourceId: 'issues', taskId: '517', displayName: 'GitHub issues',
    title: 'App crashes when sharing an album offline', url: 'https://github.com/shareloom/shareloom-app/issues/517' },
});

/** Custom models: two per-agent picks, one chip "2 custom models". */
export const MODELS_CARD = Object.freeze({
  ...PROJECT, ...IMPL_REVIEW, ...PLAIN,
  title: 'Rewrite the invite token signer',
  brief: 'Replace the HMAC signer in InviteToken with Ed25519 keys from the new key service. Keep tokens issued in the last 30 days valid and add a key rotation test.',
  sourceBranch: 'main', featureBranch: 'feat/ed25519-invites',
  nodes: { n_impl: { model: 'claude-opus-5-5', effort: 'high' }, n_rev: { model: 'claude-opus-5-5', effort: 'high' } },
  named: ['models'],
});

/** With a warning: one amber line above the buttons. */
export const WARNING_CARD = Object.freeze({
  ...PROJECT, ...IMPL_REVIEW, ...PLAIN,
  title: 'Migrate photo storage to the new bucket',
  brief: 'Move uploads from the legacy photos bucket to shareloom-media, rewrite stored URLs in a backfill job, and keep reads working while the move runs.',
  sourceBranch: 'main', featureBranch: 'chore/media-move',
  nodes: { n_impl: { model: 'claude-opus-5-5', effort: 'high' } },
  named: ['models'],
  warning: "Implementer uses Claude Opus 5.5: premium, and outside your team's model policy.",
});

/** A large task (D3): the ordinary card of the workflow that fits, the note line saying why. */
export const LARGE_CARD = Object.freeze({
  ...PROJECT, ...PLAIN, workflowId: 'wf_auto', workflowName: 'Auto',
  title: 'Add shared albums to the web app',
  brief: 'Bring shared albums from iOS to the web app: album list, invite flow, permissions and live updates when someone adds photos. Match iOS for owners and guests.',
  sourceBranch: 'main', featureBranch: 'feat/web-shared-albums',
  note: 'Large task: about 30 files across the web app and the API.',
});

/** Across a workspace: "shareloom · 3 repos", a long feature branch that loses its middle. */
export const WORKSPACE_CARD = Object.freeze({
  target: 'workspace', ...TARGET_NULLS, ...IMPL_REVIEW, ...PLAIN,
  workspaceId: 'ws_5a1e0c0d', workspaceName: 'shareloom',
  members: [{ projectKey: 'shareloom-ios-0a1b2c3e', name: 'shareloom-ios' }, { projectKey: 'shareloom-api-0a1b2c3f', name: 'shareloom-api' },
    { projectKey: 'shareloom-app-0a1b2c3d', name: 'shareloom-app' }],
  title: 'Rename invite IDs to share IDs across the stack',
  brief: 'Rename inviteId to shareId in the iOS app, the API and the web client, including the database column and the API field. Ship the API with a fallback so older app versions keep working.',
  sourceBranch: 'main', featureBranch: 'refactor/rename-invite-ids-to-share-ids-in-ios-api-web-and-the-database-with-fallback',
});

/** A stored block around a card: `{ kind: 'card', id, state, card }` (README S10). */
export function proposalBlock(card, { id = 'card_00a0c001', state = 'proposed', ...rest } = {}) {
  return { kind: 'card', id, state, card: structuredClone(card), ...rest };
}
