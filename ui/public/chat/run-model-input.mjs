// ui/public/chat/run-model-input.mjs — runModel's input from a run snapshot (chat flow plan C8): moved out of the large
// chat run card (gone since chat flow C8) so every card that words a run reads it the same way, the run proposal's one line
// and the run cards beside the chat among them. Pure: reads the snapshot and the document's git gate.
import { isNoProjectRun, workModeOf } from '../run-kind.mjs';
import { gitOn } from '../git-gate.mjs';

/** D6: runModel's input. The snapshot's own status and question win over the raw run's: they are what paintFoot /
 *  paintQuestion draw from, so the model and the own-button map never disagree. The PR too: resolve() merges the REST
 *  read's pr into the snapshot only, and a live run (makeRun) has none, so a finished run with an open PR would
 *  otherwise read Ready. runModel reads `round` ({n|round, request, by}) or `branch.roundOf` as "this run is round N",
 *  so a round's own card already words itself; a round-1 card whose later round is live is modelled on that round's
 *  run, with its `round`. Shared (plan 05, C10; chat flow C8): the run proposal's one line and the run cards beside
 *  the chat word a run the same way; `doc` is the document the git gate is read from. */
export function modelInput(s, status, lr, doc) {
  const base = s.run
    ? { ...s.run, status: s.status ? status : (s.run.status || ''), pendingQuestion: s.pendingQuestion ?? s.run.pendingQuestion ?? null,
      pr: s.pr || s.run.pr || null, watch: s.watch || s.run.watch || null, prUnknown: !!(s.prUnknown || s.run.prUnknown) }      // D24: round / branch ride on s.run
    : { status, pendingQuestion: s.pendingQuestion || null, pr: s.pr || null, watch: s.watch || null, prUnknown: !!s.prUnknown };
  // Projects, any way: a Folder run's changes and a run without a project word the finished line; with git missing on
  // this machine a git run shows no git chrome (never Ready to ship).
  const mode = isNoProjectRun(s) ? 'none' : workModeOf(s);
  if (mode !== 'git') Object.assign(base, { workMode: mode, ...(s.changes ? { changes: s.changes } : {}) });
  if (!gitOn(doc)) base.gitChrome = false;
  if (!lr) return base;
  const rs = lr.m;
  const run = rs ? { ...(rs.run || {}), status: String(rs.status || ''), pendingQuestion: rs.pendingQuestion ?? null }
    : { status: lr.r.status === 'starting' ? 'starting' : 'running' };
  return { ...run, pr: base.pr, prUnknown: base.prUnknown, watch: base.watch, round: { n: lr.r.round, request: lr.r.request || '', by: lr.r.by || null } };
}
