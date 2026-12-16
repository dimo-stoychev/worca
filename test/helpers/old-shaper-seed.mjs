// test/helpers/old-shaper-seed.mjs — plan 08's Review focus 2: every row of old Shaper work the step closes, beside
// rows that only look old. Moved here from test/db-old-shaper-work.test.mjs (08-4) for 08-5 (Δ15), which adds the
// staged folders, a `req_starts` row and a promised release whose ship pull request belongs to a slice with a NULL
// `pipeline_id` (slices 2..N find their run through their fired ticket, Δ12).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { worcaHome } from '../../src/core/projects.mjs';
import { addV60Shaper } from './upgrade-snapshot.mjs';

export const SEED_NOW = '2026-12-04T10:00:00.000Z';
export const PR_DONE = 'https://github.com/acme/app/pull/41';
export const PR_SLICE1 = 'https://github.com/acme/app/pull/61';
export const PR_SLICE2 = 'https://github.com/acme/app/pull/62';

/** What the seed holds, by the column of Review focus 2 it belongs to. */
export const SEEDED = Object.freeze({
  features: ['f_open', 'f_replan'],                            // closed: canceled
  runs: ['r_interrupted', 'r_paused', 'r_running'],             // closed: stopped
  tickets: ['t_firing', 't_id', 't_missed', 't_shape'],         // closed: canceled
  schedules: ['s_old'],                                        // closed: paused
  releases: [['f_release', 'r_done', '1.4.0'], ['f_slices', 'r_sl2', '2.1.0']],   // moved to their run
  workflows: ['My Shaper', 'My requirements'],                 // named, never changed
});

/** The staged folder of a feature (`featureFilesDir`'s parent) or a ticket, under the current home. */
export const stagedDir = (id) => join(worcaHome(), 'scheduled', id);

function stage(id, file) {
  mkdirSync(join(stagedDir(id), 'extras'), { recursive: true });
  writeFileSync(join(stagedDir(id), 'extras', file), 'x');
}

/** The old Shaper's schema as a v115 database had it, where it is missing: the v60 tables and run columns, plus the
 *  v66 release columns of `shape_features` the step reads (plan 08, 08-12a: the ladder no longer makes them). */
export function addOldShaperSchema(db) {
  addV60Shaper(db);
  const have = new Set(db.prepare('PRAGMA table_info(shape_features)').all().map((c) => c.name));
  for (const c of ['release_version', 'release_target', 'release_at']) if (!have.has(c)) db.exec(`ALTER TABLE shape_features ADD COLUMN ${c} TEXT`);
}

/** `pipelines` has no workflow column: r_mine stands for a paused run of a person's own `wf_shaper`, with no shape_stats.
 *  `{ folders: false }` writes no staged folder (a reader never looks at disk). */
export function seedOldShaperWork(db, { folders = true } = {}) {
  const NOW = SEED_NOW;
  addOldShaperSchema(db);
  const feature = db.prepare(`INSERT INTO shape_features (id, title, project_dir, origin_pipeline_id, outline, workflow_id, status,
    ship_mode, ship_pr_url, release_version, release_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  feature.run('f_open', 'Invites', '/p/app', 'r_paused', '{}', 'wf_shape', 'active', null, null, null, null, NOW, NOW);
  feature.run('f_replan', 'Charts', '/p/app', 'r_interrupted', '{}', 'wf_shape_ux', 'replanning', null, null, null, null, NOW, NOW);
  feature.run('f_release', 'Billing', '/p/app', 'r_done', '{}', 'wf_shape', 'active', 'one', PR_DONE, '1.4.0', null, NOW, NOW);
  feature.run('f_shipped', 'Search', '/p/app', 'r_done', '{}', 'wf_shape', 'active', 'one', null, null, null, NOW, NOW);
  feature.run('f_slices', 'Exports', '/p/app', 'r_sl1', '{}', 'wf_shape', 'active', 'stacked', null, '2.1.0', null, NOW, NOW);
  const run = db.prepare(`INSERT INTO pipelines (id, project_key, status, phase, started_at, updated_at, shape_stats, pr_url,
    resume_point, owner_pid, owner_host, heartbeat_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const stats = JSON.stringify({ questions: 1 });
  const resume = JSON.stringify({ version: 2, nodeId: 'n_plan' });
  run.run('r_paused', 'app-00000001', 'paused', 'plan', NOW, NOW, stats, null, resume, null, null, null);
  run.run('r_interrupted', 'app-00000001', 'interrupted', 'implement', NOW, NOW, stats, null, resume, null, null, null);
  run.run('r_running', 'app-00000001', 'running', 'review', NOW, NOW, stats, null, null, 999999, 'elsewhere', NOW);
  run.run('r_done', 'app-00000001', 'done', 'done', NOW, NOW, stats, PR_DONE, null, null, null, null);
  run.run('r_plain', 'app-00000001', 'paused', 'plan', NOW, NOW, null, null, resume, null, null, null);
  run.run('r_mine', 'app-00000001', 'paused', 'plan', NOW, NOW, null, null, resume, null, null, null);
  run.run('r_stopped', 'app-00000001', 'stopped', 'plan', NOW, NOW, stats, null, null, null, null, null);   // ended
  run.run('r_error', 'app-00000001', 'error', 'plan', NOW, NOW, stats, null, null, null, null, null);       // ended
  run.run('r_sl1', 'app-00000001', 'done', 'done', NOW, NOW, stats, PR_SLICE1, null, null, null, null);
  run.run('r_sl2', 'app-00000001', 'done', 'done', NOW, NOW, stats, PR_SLICE2, null, null, null, null);
  const slice = db.prepare('INSERT INTO shape_feature_slices (feature_id, idx, title, ticket_id, pipeline_id) VALUES (?,?,?,?,?)');
  slice.run('f_slices', 1, 'One', null, 'r_sl1');
  slice.run('f_slices', 2, 'Two', 't_sl2', null);   // slices 2..N: the run is the fired ticket's (Δ12)
  const ticket = db.prepare('INSERT INTO scheduled_runs (id, title, project_key, run_at, request, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)');
  ticket.run('t_shape', 'Shaped', 'app-00000001', NOW, JSON.stringify({ title: 'Shaped', shape: { perspectives: ['product'] } }), 'scheduled', NOW, NOW);
  ticket.run('t_id', 'By id', 'app-00000001', NOW, JSON.stringify({ title: 'By id', workflowId: 'wf_shape_req' }), 'scheduled', NOW, NOW);
  ticket.run('t_missed', 'Missed', 'app-00000001', NOW, JSON.stringify({ workflowId: 'wf_shape' }), 'missed', NOW, NOW);
  ticket.run('t_fired', 'Fired', 'app-00000001', NOW, JSON.stringify({ workflowId: 'wf_shape' }), 'fired', NOW, NOW);
  ticket.run('t_mine', 'Mine', 'app-00000001', NOW, JSON.stringify({ workflowId: 'wf_shaper' }), 'scheduled', NOW, NOW);
  ticket.run('t_firing', 'Firing', 'app-00000001', NOW, JSON.stringify({ workflowId: 'wf_shape' }), 'firing', NOW, NOW);
  ticket.run('t_bad', 'Bad', 'app-00000001', NOW, 'not json', 'scheduled', NOW, NOW);   // json_valid keeps the others readable
  ticket.run('t_sl2', 'Two', 'app-00000001', NOW, JSON.stringify({ workflowId: 'wf_shape_slice_req' }), 'fired', NOW, NOW);
  db.prepare("UPDATE scheduled_runs SET pipeline_id = 'r_sl2' WHERE id = 't_sl2'").run();
  const schedule = db.prepare('INSERT INTO schedules (id, title, project_key, request, rule, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)');
  schedule.run('s_old', 'Nightly shape', 'app-00000001', JSON.stringify({ shape: {} }), '{}', 'active', NOW, NOW);
  schedule.run('s_plans', 'Nightly plans', 'app-00000001', JSON.stringify({ workflowId: 'wf_plans' }), '{}', 'active', NOW, NOW);
  schedule.run('s_ended', 'Ended shape', 'app-00000001', JSON.stringify({ workflowId: 'wf_shape' }), '{}', 'ended', NOW, NOW);
  schedule.run('s_bad', 'Bad', 'app-00000001', 'not json', '{}', 'active', NOW, NOW);
  const preset = db.prepare('INSERT INTO run_presets (id, name, setup, created_at, updated_at) VALUES (?,?,?,?,?)');
  preset.run('rp_000000000001', 'Shape UX', JSON.stringify({ workflowId: 'wf_shape_ux', title: 'Kept' }), NOW, NOW);
  preset.run('rp_000000000002', 'Plans', JSON.stringify({ workflowId: 'wf_plans' }), NOW, NOW);
  preset.run('rp_000000000003', 'Bad', 'not json', NOW, NOW);
  const project = db.prepare('INSERT INTO project_config (project_key, active_workflow_id) VALUES (?,?)');
  project.run('app-00000001', 'wf_shape');
  project.run('lib-00000002', 'wf_shaper');
  const workflow = db.prepare('INSERT INTO workflows (id, name, version, graph, created_at, updated_at) VALUES (?,?,?,?,?,?)');
  const graph = (keys, extra = {}) => JSON.stringify({ nodes: keys.map((key, i) => ({ id: `n_${i}`, kind: 'agent', key, config: i === 0 ? extra : {} })), wires: [] });
  workflow.run('wf_mine_1', 'My Shaper', 2, graph(['planner', 'featureVerifier', 'implementer']), NOW, NOW);
  workflow.run('wf_mine_2', 'My copy', 2, graph(['planner', 'implementer'], { approve: true, roleReview: { source: 'picked', roles: ['qa', 'ux'] } }), NOW, NOW);
  workflow.run('wf_mine_3', 'My requirements', 2, graph(['requirementsDrafter', 'requirementsReviewer', 'requirementsRefiner', 'requirementsRefiner']), NOW, NOW);
  workflow.run('wf_mine_4', 'Archived', 2, graph(['featureVerifier']), NOW, NOW);
  db.prepare("UPDATE workflows SET archived_at = ? WHERE id = 'wf_mine_4'").run(NOW);
  db.prepare(`INSERT INTO req_starts (feature_seq, version, run_id, pipeline_id, spec_json, title, ready, workflow_id, started_at)
    VALUES (1, 1, 'run-req-1', 'r_done', '{}', 'FEAT-1', 1, 'wf_shape', ?)`).run(NOW);
  if (folders) {
    stage('feature-files-f_open', 'a.fig');
    stage('feature-files-f_shipped', 'b.fig');
    stage('t_shape', 'c.txt');   // a ticket's own stage: never touched
  }
}

/** The tables the step may write, read whole (row order by the first column). */
export const OLD_SHAPER_TABLES = Object.freeze(['shape_features', 'shape_feature_slices', 'pipelines', 'scheduled_runs', 'schedules',
  'run_presets', 'project_config', 'workflows', 'req_starts']);
export const dumpTables = (db) => Object.fromEntries(OLD_SHAPER_TABLES.map((t) => [t, db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()]));
