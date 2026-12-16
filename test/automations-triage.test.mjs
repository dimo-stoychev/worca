// test/automations-triage.test.mjs — the triage rule (docs/git-automations.md "Comment and labels"): a "run a workflow"
// rule whose result is ONE issue comment plus labels, its output values mapped to the repository's label names by the
// rule, exclusive label groups, no approve-and-fix path; and the pictures of a private repository's issue, read from
// GitHub's `full` media type and downloaded for the run (fabricated fixtures: nothing here reaches GitHub).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { getDb } from '../src/core/db.mjs';
import {
  createRule, issueEvent, listEvents, validateRule, optionsError, normalizeOptions, parseTriageOutput, labelsFromValues,
  labelChanges, groupOf, triageInstructions, buildTask, picturesText, createAutomationEngine, AUTOMATION_MARKER,
} from '../src/core/automations.mjs';
import { imageUrlsFromHtml, isAttachmentUrl, sniffImage, downloadIssueImages } from '../src/core/automation-images.mjs';
import { AUTOMATION_TEMPLATES, TEMPLATE_FOR_ACTION } from '../src/core/automation-templates.mjs';

useTempHome(after, 'automations-triage-');

const REPO = 'example-org/example-repo';
const T0 = Date.parse('2026-10-22T10:00:00Z');
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const MAP = { 'needs-info': 'status: needs clarification', 'ready-for-dev': 'status: ready', 'size=s': 'size: S', 'size=m': 'size: M', 'size=l': 'size: L' };
const GROUPS = ['status: ', 'size: '];

beforeEach(() => {
  getDb().exec('DELETE FROM automation_rules; DELETE FROM automation_events; DELETE FROM automation_cursors; DELETE FROM automation_deliveries');
});

const issue = (n, over = {}) => ({
  number: n, html_url: `https://github.com/${REPO}/issues/${n}`, title: `Crash ${n}`, body: 'It breaks', state: 'open',
  user: { login: 'alice', type: 'User' }, author_association: 'COLLABORATOR', labels: [], created_at: iso(T0 + MIN),
  updated_at: iso(T0 + MIN), ...over,
});
const rule = (over = {}) => createRule({ projectKey: 'proj-1', projectDir: '/repo', repo: REPO, event: 'issue.opened', action: 'triage',
  workflowId: null, options: { labelMap: MAP, labelGroups: GROUPS }, now: T0, ...over });
const RESULT = 'Thanks for the report. Which version do you run?\n\n```worca-triage\nstatus: needs-info\nsize: M\n```\n';

function harness({ result = RESULT } = {}) {
  const clock = { t: T0 + 2 * MIN };
  const gh = { issues: new Map(), posted: [], added: [], removed: [], created: [], repoLabels: ['bug', 'status: ready', 'size: S'],
    commentFails: 0, addFails: 0, labelLookupFails: false, order: [] };
  const runs = new Map(); const calls = { start: [], notify: [], draft: [] };
  let seq = 0;
  const deps = {
    now: () => clock.t,
    host: {
      listIssues: async () => ({ ok: true, items: [] }),
      getIssue: async ({ number }) => (gh.issues.has(number) ? { ok: true, issue: gh.issues.get(number) } : { ok: false }),
      listComments: async () => ({ ok: true, items: [] }),
      comment: async (a) => { if (gh.commentFails > 0) { gh.commentFails--; return { ok: false, error: 'offline' }; } gh.posted.push(a); return { ok: true }; },
      addLabels: async (a) => { gh.order.push('add'); if (gh.addFails > 0) { gh.addFails--; return { ok: false, error: 'offline' }; } gh.added.push(...a.labels); return { ok: true }; },
      removeLabel: async (a) => { gh.order.push('remove'); gh.removed.push(a.label); return { ok: true }; },
      labelExists: async ({ name }) => (gh.labelLookupFails ? { ok: false, error: 'offline' }
        : { ok: true, exists: gh.repoLabels.some((l) => l.toLowerCase() === name.toLowerCase()) }),
      createLabel: async (a) => { gh.created.push(a.name); return { ok: true }; },
    },
    ownLogins: async () => ['worca-bot'],
    ensureTemplate: async (action) => `wf_tpl_${action}`,
    startRun: async (body, opts) => {
      const runId = `run-${++seq}`;
      calls.start.push({ body, opts });
      runs.set(runId, { pipelineId: `pipe-${seq}`, status: 'running' });
      return { status: 200, body: { runId } };
    },
    pipelineOfRun: (runId) => runs.get(runId)?.pipelineId || null,
    pipelineStatus: (id) => [...runs.values()].find((r) => r.pipelineId === id)?.status || null,
    pipelineCost: () => 0,
    resultText: async () => result,
    planText: async () => 'a plan',
    openDraftPr: async (id) => { calls.draft.push(id); return { ok: true, url: 'x' }; },
    notify: (n) => calls.notify.push(n),
  };
  const engine = createAutomationEngine(deps);
  const finish = (n) => { for (const r of runs.values()) if (r.pipelineId === `pipe-${n}`) r.status = 'done'; };
  return { engine, gh, calls, clock, finish, deps };
}

test('rule: triage is an issue action; its workflow is optional; the label options belong to it', () => {
  const v = validateRule({ event: 'issue.opened', action: 'triage', options: { labelMap: MAP, labelGroups: GROUPS, comments: true } });
  assert.equal(v.ok, true, v.error);
  assert.equal(v.rule.workflowId, null);
  assert.deepEqual(v.rule.options.labelGroups, GROUPS, 'a prefix keeps its trailing space');
  assert.equal(v.rule.options.labelMap['size=m'], 'size: M');
  assert.equal(v.rule.options.createLabels, true);
  assert.match(validateRule({ event: 'pr.opened', action: 'triage' }).error, /action for pr.opened/);
  assert.match(optionsError({ labelMap: { x: 'y' } }, { event: 'issue.opened', action: 'run' }), /triage rules/);
  assert.match(optionsError({ labelMap: ['x'] }, { event: 'issue.opened', action: 'triage' }), /object/);
  assert.match(optionsError({ labelMap: { x: '' } }, { event: 'issue.opened', action: 'triage' }), /label name/);
  assert.match(optionsError({ labelGroups: 'status:' }, { event: 'issue.opened', action: 'triage' }), /list/);
  assert.match(optionsError({ createLabels: 'no' }, { event: 'issue.opened', action: 'triage' }), /true or false/);
  assert.equal(normalizeOptions({ labelMap: { ' Needs-Info ': 'status: x\u0007' } }).labelMap['needs-info'], 'status: x');
  assert.equal(TEMPLATE_FOR_ACTION.triage, 'triage');
  assert.equal(AUTOMATION_TEMPLATES.triage.id, 'wf_auto_issue_triage');
});

test('parseTriageOutput: the comment without the block; the last block; lines or JSON', () => {
  assert.deepEqual(parseTriageOutput(RESULT), { comment: 'Thanks for the report. Which version do you run?',
    values: [{ field: 'status', value: 'needs-info' }, { field: 'size', value: 'M' }] });
  const two = parseTriageOutput('A\n```worca-triage\nstatus: ready-for-dev\n```\nB\n~~~worca-triage\n{"status": "needs-info", "size": ["L"]}\n~~~');
  assert.deepEqual(two.values, [{ field: 'status', value: 'needs-info' }, { field: 'size', value: 'L' }]);
  assert.equal(two.comment, 'A\n\nB');
  assert.deepEqual(parseTriageOutput('No block here').values, []);
  assert.deepEqual(parseTriageOutput('```worca-triage\n{bad json\n```').values, []);
});

test('labels: the rule maps values (field=value first), groups are exclusive, other labels are left alone', () => {
  const vals = [{ field: 'status', value: 'Needs-Info' }, { field: 'size', value: 'M' }, { field: 'area', value: 'ui' }];
  assert.deepEqual(labelsFromValues(vals, MAP), { labels: ['status: needs clarification', 'size: M'], unmapped: ['area: ui'] });
  assert.equal(groupOf('Status: Ready', GROUPS), 'status: ');
  assert.equal(groupOf('bug', GROUPS), null);
  assert.deepEqual(labelChanges(['bug', 'Status: Ready', 'size: S', 'status-page'], ['status: needs clarification', 'size: M'], GROUPS),
    { add: ['status: needs clarification', 'size: M'], remove: ['Status: Ready', 'size: S'] });
  // Two of one group: the last wins. A label already there is kept, not added again.
  assert.deepEqual(labelChanges(['size: M'], ['size: S', 'size: M'], GROUPS), { add: [], remove: [] });
  assert.deepEqual(labelChanges([], ['x', 'y'], []), { add: ['x', 'y'], remove: [] });
});

test('the task asks for one comment and the value block, naming only the values the rule maps', () => {
  const r = { action: 'triage', options: normalizeOptions({ labelMap: MAP }) };
  const text = triageInstructions(r);
  assert.match(text, /Do not change any code and do not open a pull request/);
  assert.match(text, /```worca-triage/);
  assert.match(text, /size: one of s \| m \| l/);
  assert.match(text, /any field: needs-info \| ready-for-dev/);
  assert.doesNotMatch(text, /needs clarification/, 'label names stay on the rule, not in the task');
  const task = buildTask(issueEvent(REPO, issue(1)), r, { pictures: picturesText([{ name: 'issue-image-1.png', from: 'the issue' }], [{ from: 'a comment by @bob', why: 'its link expired or is not available' }]) });
  assert.match(task, /untrusted input[\s\S]*issue-image-1\.png \(from the issue\)[\s\S]*could not be attached: its link expired[\s\S]*Triage this issue/);
});

test('engine: a triage round posts ONE comment and sets the mapped labels; no PR, no approval', async () => {
  const h = harness();
  rule();
  h.gh.issues.set(1, issue(1, { labels: [{ name: 'bug' }, { name: 'status: ready' }, { name: 'size: S' }] }));
  await h.engine.handleEvent(issueEvent(REPO, issue(1)));
  assert.equal(h.calls.start.length, 1);
  assert.equal(h.calls.start[0].body.workflowId, 'wf_tpl_triage');
  assert.match(h.calls.start[0].body.title, /^Triage #1/);
  h.finish(1);
  await h.engine.tick();
  await h.engine.tick();
  assert.equal(h.gh.posted.length, 1, 'one comment');
  assert.ok(h.gh.posted[0].body.startsWith(AUTOMATION_MARKER));
  assert.match(h.gh.posted[0].body, /Which version do you run\?/);
  assert.doesNotMatch(h.gh.posted[0].body, /worca-triage/);
  assert.deepEqual(h.gh.removed, ['status: ready', 'size: S']);
  assert.deepEqual(h.gh.order, ['add', 'remove', 'remove'], 'the new labels go on before the old ones come off');
  assert.deepEqual(h.gh.created, ['status: needs clarification', 'size: M'], 'missing labels are created');
  assert.deepEqual(h.gh.added, ['status: needs clarification', 'size: M']);
  const ev = listEvents()[0];
  assert.equal(ev.status, 'done');
  assert.equal(h.calls.draft.length, 0, 'no PR');
  // /worca approve on the issue does nothing: there is no plan waiting.
  const n = await h.engine.handleItems([{ kind: 'comment', repo: REPO, number: 1,
    comment: { body: '/worca approve', author_association: 'MEMBER', user: { login: 'carol' }, created_at: iso(h.clock.t + MIN) } }]);
  assert.equal(n, 0);
  assert.equal(h.calls.start.length, 1);
  assert.equal(listEvents().length, 1);
});

test('engine: a failed comment is retried; labels are set once; createLabels off adds only labels the repository has', async () => {
  const h = harness();
  rule({ options: { labelMap: MAP, labelGroups: GROUPS, createLabels: false } });
  h.gh.issues.set(2, issue(2));
  h.gh.commentFails = 1;
  h.gh.repoLabels = ['size: M'];
  await h.engine.handleEvent(issueEvent(REPO, issue(2)));
  h.finish(1);
  await h.engine.tick();
  assert.equal(h.gh.posted.length, 0);
  assert.equal(listEvents()[0].status, 'running');
  await h.engine.tick();
  await h.engine.tick();
  assert.equal(h.gh.posted.length, 1);
  assert.deepEqual(h.gh.created, []);
  assert.deepEqual(h.gh.added, ['size: M']);
  assert.match(h.calls.notify.at(-1).message, /not in the repository status: needs clarification/);
});

test('engine: comment rounds on a triage rule give one comment per round; a skip label stops it', async () => {
  const h = harness();
  rule({ options: { labelMap: MAP, labelGroups: GROUPS, comments: true, debounceMinutes: 0 },
    filter: { excludeLabels: ['status: in progress'] } });
  h.gh.issues.set(3, issue(3));
  await h.engine.handleEvent(issueEvent(REPO, issue(3)));
  await h.engine.tick();
  h.finish(1);
  await h.engine.tick();
  h.clock.t += 5 * MIN;
  await h.engine.handleComment({ repo: REPO, number: 3, comment: { body: 'Version 2.1', author_association: 'OWNER', user: { login: 'alice' },
    created_at: iso(h.clock.t), issue_url: `x/issues/3` } });
  await h.engine.tick();
  h.finish(2);
  await h.engine.tick();
  assert.equal(h.gh.posted.length, 2, 'one comment per round');
  // With the skip label on, the next round is skipped.
  h.gh.issues.set(3, issue(3, { labels: [{ name: 'status: in progress' }] }));
  h.clock.t += 5 * MIN;
  await h.engine.handleComment({ repo: REPO, number: 3, comment: { body: 'More', author_association: 'OWNER', user: { login: 'alice' },
    created_at: iso(h.clock.t), issue_url: `x/issues/3` } });
  await h.engine.tick();
  assert.equal(h.calls.start.length, 2);
  assert.equal(listEvents()[0].reason, 'filtered');
});

test('engine: an issue\'s pictures go to the run as files, and the task names them', async () => {
  const h = harness();
  let cleaned = 0;
  h.deps.issuePictures = async () => ({ files: [{ name: 'issue-image-1.png', path: '/tmp/x/issue-image-1.png', sha256: 'ab', from: 'the issue' }],
    skipped: [], cleanup: () => { cleaned++; } });
  const engine = createAutomationEngine(h.deps);
  rule();
  h.gh.issues.set(4, issue(4));
  await engine.handleEvent(issueEvent(REPO, issue(4)));
  assert.equal(h.calls.start[0].opts.extrasFiles[0].name, 'issue-image-1.png');
  assert.match(h.calls.start[0].body.source.prompt, /## Pictures in the issue[\s\S]*issue-image-1\.png/);
  assert.equal(cleaned, 1);
});

// ── Pictures in private repositories (fabricated `full+json` HTML) ──────────
const SIGNED = 'https://private-user-images.githubusercontent.com/1/abc.png?jwt=eyJ0eXAi.fake.sig';
const BODY_HTML = `<p>See below</p><p><a target="_blank" href="${SIGNED.replace(/&/g, '&amp;')}"><img src="${SIGNED}" alt="shot" style="max-width:100%"></a></p>`
  + '<p><img src="https://example.com/tracker.png"></p>'
  + '<p><img src="https://github.com/user-attachments/assets/1234-abcd"></p>'
  + '<p><img src="http://private-user-images.githubusercontent.com/2/x.png"></p>'
  + '<p><img src="https://github.com/example-org/example-repo/raw/main/x.png"></p>';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const resp = (status, bytes = null, headers = {}) => ({ status, ok: status >= 200 && status < 300,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null }, body: null, arrayBuffer: async () => (bytes || new Uint8Array(0)).buffer });

test('pictures: only GitHub attachment links over https, each once, from <img> and its link', () => {
  assert.deepEqual(imageUrlsFromHtml(BODY_HTML), [SIGNED, 'https://github.com/user-attachments/assets/1234-abcd']);
  assert.equal(isAttachmentUrl('https://user:pw@private-user-images.githubusercontent.com/x.png'), false);
  assert.equal(isAttachmentUrl('https://private-user-images.githubusercontent.com:8443/x.png'), false);
  assert.equal(imageUrlsFromHtml('').length, 0);
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffImage(new TextEncoder().encode('<svg>')), null);
});

test('pictures: downloaded at once within the limits; expired, oversize, wrong type and policy-refused ones are named', async () => {
  const asked = [];
  const fetchFake = async (url) => {
    asked.push(url);
    if (url === SIGNED) return resp(200, PNG, { 'content-type': 'image/png' });
    if (url.includes('expired')) return resp(404);
    if (url.includes('big')) return resp(200, PNG, { 'content-length': String(10 * 1024 * 1024) });
    if (url.includes('svg')) return resp(200, new TextEncoder().encode('<svg/>'));
    if (url.includes('hop')) return resp(302, null, { location: 'https://example.com/elsewhere.png' });
    return resp(500);
  };
  const html = (u) => `<img src="${u}">`;
  const out = await downloadIssueImages([
    { from: 'the issue', html: BODY_HTML.split('<p><img src="https://example.com')[0] },
    { from: 'a comment by @bob', html: html('https://private-user-images.githubusercontent.com/3/expired.png?jwt=x') },
    { from: 'a comment by @bob', html: html('https://private-user-images.githubusercontent.com/4/big.png?jwt=x') },
    { from: 'a comment by @eve', html: html('https://private-user-images.githubusercontent.com/5/svg.png?jwt=x') },
    { from: 'a comment by @eve', html: html('https://private-user-images.githubusercontent.com/6/hop.png?jwt=x') },
    { from: 'a comment by @eve', html: html('https://objects.githubusercontent.com/7/denied.png') },
  ], { fetch: fetchFake, allowHost: (h) => h !== 'objects.githubusercontent.com' });
  assert.equal(out.images.length, 1);
  assert.deepEqual([out.images[0].name, out.images[0].mime, out.images[0].from], ['issue-image-1.png', 'image/png', 'the issue']);
  assert.deepEqual(out.skipped.map((s) => s.why), [
    'its link expired or is not available', 'it is larger than 5 MB', 'it is not a PNG, JPEG, GIF or WebP picture',
    'it is not a GitHub attachment', 'the outbound network policy does not allow objects.githubusercontent.com']);
  assert.ok(!asked.some((u) => u.includes('example.com') || u.includes('denied')), 'a refused or foreign host is never contacted');
  // At most maxImages; the total size counts across pictures.
  const many = Array.from({ length: 4 }, (_, i) => ({ from: 'the issue', html: html(`https://private-user-images.githubusercontent.com/${i}/p.png?jwt=x`) }));
  const capped = await downloadIssueImages(many, { fetch: async () => resp(200, PNG), limits: { maxImages: 2, maxBytes: 100, maxTotalBytes: 1000, timeoutMs: 1000, maxRedirects: 1 } });
  assert.equal(capped.images.length, 2);
  assert.match(capped.skipped[0].why, /more than 2 pictures/);
  const total = await downloadIssueImages(many, { fetch: async () => resp(200, PNG), limits: { maxImages: 10, maxBytes: 100, maxTotalBytes: 20, timeoutMs: 1000, maxRedirects: 1 } });
  assert.equal(total.images.length, 1);
});

test('ghApi asks for the full media type only when told, and refuses any other Accept value', async () => {
  const { ghApi, _testing: gi } = await import('../src/core/git-info.mjs');
  const seen = [];
  gi.setRunner(async (cmd, args) => { seen.push(args); return { ok: true, stdout: 'HTTP/2.0 200 OK\n\n{"body_html":"<p>x</p>"}', stderr: '', code: 0 }; });
  try {
    const r = await ghApi({ repo: REPO, path: `repos/${REPO}/issues/1`, accept: 'application/vnd.github.full+json' });
    assert.equal(r.json.body_html, '<p>x</p>');
    assert.ok(seen[0].includes('Accept: application/vnd.github.full+json'));
    await ghApi({ repo: REPO, path: `repos/${REPO}/issues/1` });
    assert.ok(seen[1].includes('Accept: application/vnd.github+json'));
    const bad = await ghApi({ repo: REPO, path: 'x', accept: 'text/html\nX-Evil: 1' });
    assert.equal(bad.ok, false);
    assert.equal(seen.length, 2);
  } finally { gi.reset(); }
});

test('security: pictures only from a trusted issue author, trusted commenters and Worca; an outsider\'s are never fetched', async () => {
  const { pictureSources, createGithubIssuePictures } = await import('../src/core/automation-github.mjs');
  const pic = (n) => `<p><img src="https://private-user-images.githubusercontent.com/${n}/p.png?jwt=x"></p>`;
  const issueJson = { number: 7, body_html: pic(1) };
  const comments = [
    { user: { login: 'mallory' }, author_association: 'NONE', body_html: pic(2) },
    { user: { login: 'carol' }, author_association: 'MEMBER', body_html: pic(3) },
    { user: { login: 'worca-bot' }, author_association: 'NONE', body_html: pic(4) },
    { user: { login: 'dave' }, author_association: 'NONE', body_html: '<p>no picture</p>' },
  ];
  const picked = pictureSources({ issue: issueJson, comments, ownLogins: ['worca-bot'], issueTrusted: false });
  assert.deepEqual(picked.sources.map((s) => s.from), ['a comment by @carol']);
  assert.deepEqual(picked.skipped, [{ from: 'the issue', why: 'its author is not trusted, not loaded' },
    { from: 'a comment by @mallory', why: 'untrusted commenter, not loaded' }]);
  // End to end with a fake GitHub: the outsider's picture is never requested.
  const asked = [];
  const ghApi = async ({ path }) => (path.includes('/comments') ? { ok: true, json: comments } : { ok: true, json: issueJson });
  const get = createGithubIssuePictures({ ghApi, allowHost: () => true,
    fetch: async (url) => { asked.push(url); return resp(200, PNG); } });
  const out = await get({ repo: REPO, number: 7, filter: {}, ownLogins: ['worca-bot'], issueTrusted: true });
  try {
    assert.deepEqual(out.files.map((f) => f.from), ['the issue', 'a comment by @carol'], 'never from Worca\'s own comments');
    assert.ok(!asked.some((u) => u.includes('/2/')), 'the untrusted commenter\'s picture is not fetched');
    assert.match(picturesText(out.files, out.skipped), /a comment by @mallory could not be attached: untrusted commenter, not loaded/);
  } finally { await out.cleanup(); }
  // The engine tells issuePictures the rule's trust: the issue author, the filter, Worca's logins.
  const h = harness();
  let seen = null;
  h.deps.issuePictures = async (a) => { seen = a; return { files: [], skipped: [] }; };
  const engine = createAutomationEngine(h.deps);
  rule({ filter: { allowLogins: ['dave'] } });
  h.gh.issues.set(8, issue(8));
  await engine.handleEvent(issueEvent(REPO, issue(8)));
  assert.deepEqual([seen.issueTrusted, seen.filter.allowLogins, seen.ownLogins], [true, ['dave'], ['worca-bot']]);
});

test('review: a failed label change is tried again; a failed add removes nothing; it is given up after a few tries', async () => {
  const h = harness();
  rule();
  h.gh.issues.set(9, issue(9, { labels: [{ name: 'status: ready' }] }));
  h.gh.addFails = 1;
  await h.engine.handleEvent(issueEvent(REPO, issue(9)));
  h.finish(1);
  await h.engine.tick();
  assert.deepEqual(h.gh.removed, [], 'the add failed: the group keeps its label');
  assert.equal(listEvents()[0].status, 'running');
  assert.equal(listEvents()[0].phase, 'labels:1');
  await h.engine.tick();
  assert.deepEqual(h.gh.added, ['status: needs clarification', 'size: M']);
  assert.deepEqual(h.gh.removed, ['status: ready']);
  assert.equal(listEvents()[0].status, 'done');
  assert.equal(h.gh.posted.length, 1, 'the comment is not posted again');
});

test('review: a label change that keeps failing is given up after a few tries, with a note', async () => {
  const g = harness();
  rule({ options: { labelMap: MAP, labelGroups: GROUPS } });
  g.gh.issues.set(10, issue(10));
  g.gh.addFails = 99;
  await g.engine.handleEvent(issueEvent(REPO, issue(10)));
  g.finish(1);
  for (let i = 0; i < 6; i++) await g.engine.tick();
  const ev = listEvents().find((e) => e.number === 10);
  assert.equal(ev.status, 'done');
  assert.match(g.calls.notify.at(-1).message, /could not change/);
});

test('review: with createLabels off nothing is added whose existence cannot be checked (an add would create it)', async () => {
  const h = harness();
  rule({ options: { labelMap: MAP, labelGroups: GROUPS, createLabels: false } });
  h.gh.issues.set(11, issue(11, { labels: [{ name: 'status: ready' }] }));
  h.gh.labelLookupFails = true;
  await h.engine.handleEvent(issueEvent(REPO, issue(11)));
  h.finish(1);
  await h.engine.tick();
  assert.deepEqual([h.gh.added, h.gh.created, h.gh.removed], [[], [], []]);
  assert.equal(listEvents()[0].phase, 'labels:1', 'tried again once the lookup works');
  h.gh.labelLookupFails = false;
  h.gh.repoLabels = ['status: needs clarification'];
  await h.engine.tick();
  assert.deepEqual(h.gh.added, ['status: needs clarification']);
  assert.deepEqual(h.gh.removed, ['status: ready']);
  assert.equal(listEvents()[0].status, 'done');
  assert.match(h.calls.notify.at(-1).message, /not in the repository size: M/);
});

test('review: pictures are read from the newest comments of a long thread', async () => {
  const { createGithubIssuePictures } = await import('../src/core/automation-github.mjs');
  const pic = (n) => `<img src="https://private-user-images.githubusercontent.com/${n}/p.png?jwt=x">`;
  const page = (p) => Array.from({ length: p === 2 ? 1 : 100 }, (_, i) => ({ id: (p - 1) * 100 + i + 1, user: { login: 'carol' },
    author_association: 'MEMBER', body_html: (p - 1) * 100 + i + 1 === 101 ? pic(101) : '<p>x</p>' }));
  const asked = [];
  const ghApi = async ({ path }) => {
    asked.push(path);
    if (!path.includes('/comments')) return { ok: true, json: { body_html: '' } };
    const p = Number(/[?&]page=(\d+)/.exec(path)?.[1] || 1);
    return { ok: true, json: page(p), link: '<https://api.github.com/x?page=2>; rel="last"' };
  };
  const get = createGithubIssuePictures({ ghApi, allowHost: () => true, fetch: async () => resp(200, PNG) });
  const out = await get({ repo: REPO, number: 1, filter: {}, issueTrusted: true });
  try { assert.equal(out.files.length, 1, 'the picture in comment 101, on the last page'); } finally { await out.cleanup(); }
  assert.ok(asked.some((p) => /page=2/.test(p)));
});
