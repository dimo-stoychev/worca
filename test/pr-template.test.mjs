// test/pr-template.test.mjs — the repo's PR template: lookup per forge, size cap, `Closes #` handling, fixed parts kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  findPrTemplate, templateDirs, capTemplate, dropEmptyIssueRefs, fillIssueRef, enforceTemplate, PR_TEMPLATE_CAP,
} from '../src/core/pr-template.mjs';
import { _testing as gitInfo } from '../src/core/git-info.mjs';
import { withEnv } from './helpers/with-env.mjs';

// A fake git over { ref: { path: text } }: ls-tree lists one directory level, show reads a blob.
function fakeGit(tree) {
  return async (args) => {
    const [cmd, a] = args.filter((x) => x !== '--name-only' && x !== '--full-tree');
    const files = tree[cmd === 'ls-tree' ? a : a.split(':')[0]];
    if (!files) return null;
    if (cmd === 'show') return files[a.slice(a.indexOf(':') + 1)] ?? null;
    const dir = args[args.length - 1].endsWith('/') ? args[args.length - 1] : '';
    return Object.keys(files).filter((p) => (dir ? p.startsWith(dir) && !p.slice(dir.length).includes('/') : !p.includes('/'))).join('\n');
  };
}

test('templateDirs: per host', () => {
  assert.deepEqual(templateDirs('github'), ['.github', '', 'docs']);
  assert.deepEqual(templateDirs('azure'), ['.azuredevops', '.vsts', 'docs', '']);
  assert.deepEqual(templateDirs('bitbucket'), []);
  assert.deepEqual(templateDirs('bitbucket-server'), []);
});

test('findPrTemplate: GitHub finds .github first, case-insensitively', async () => {
  const git = fakeGit({ main: { '.github/PULL_REQUEST_TEMPLATE.md': '## What\n', 'pull_request_template.md': 'root' } });
  assert.equal(await findPrTemplate('/p', { refs: ['main'], git }), '## What\n');
});

test('findPrTemplate: root and docs are found; a PULL_REQUEST_TEMPLATE/ directory is ignored', async () => {
  assert.equal(await findPrTemplate('/p', { refs: ['main'], git: fakeGit({ main: { 'pull_request_template.md': 'root' } }) }), 'root');
  assert.equal(await findPrTemplate('/p', { refs: ['main'], git: fakeGit({ main: { 'docs/pull_request_template.md': 'docs' } }) }), 'docs');
  assert.equal(await findPrTemplate('/p', { refs: ['main'], git: fakeGit({ main: { '.github/PULL_REQUEST_TEMPLATE/a.md': 'a' } }) }), null);
});

test('findPrTemplate: Azure looks in .azuredevops, not .github; Bitbucket looks nowhere', async () => {
  const git = fakeGit({ main: { '.github/pull_request_template.md': 'gh', '.azuredevops/pull_request_template.md': 'az' } });
  assert.equal(await findPrTemplate('/p', { forge: 'azure', refs: ['main'], git }), 'az');
  assert.equal(await findPrTemplate('/p', { forge: 'azure', refs: ['main'], git: fakeGit({ main: { '.github/pull_request_template.md': 'gh' } }) }), null);
  assert.equal(await findPrTemplate('/p', { forge: 'bitbucket', refs: ['main'], git }), null);
});

test('findPrTemplate: falls through unresolved refs to HEAD; none found is null', async () => {
  const git = fakeGit({ HEAD: { '.github/pull_request_template.md': 'head' } });
  assert.equal(await findPrTemplate('/p', { refs: ['gone', undefined, 'HEAD'], git }), 'head');
  assert.equal(await findPrTemplate('/p', { refs: ['HEAD'], git: fakeGit({ HEAD: { 'README.md': 'x' } }) }), null);
  assert.equal(await findPrTemplate('', { git }), null);
});

test('findPrTemplate: the first ref that resolves decides; a base with no template never falls through to the run\'s branch', async () => {
  const git = fakeGit({ main: { 'README.md': 'x' }, 'worca/x': { '.github/pull_request_template.md': 'the run wrote this' } });
  assert.equal(await findPrTemplate('/p', { refs: ['main', 'worca/x'], git }), null);
  assert.equal(await findPrTemplate('/p', { refs: ['gone', 'worca/x'], git }), 'the run wrote this', 'only when no earlier ref resolves');
});

test('findPrTemplate: by default git runs through git-info\'s guarded runner', async () => {
  const seen = [];
  gitInfo.setRunner(async (cmd, args, o) => {
    seen.push([cmd, args[0], o.cwd]);
    return args[0] === 'ls-tree' ? { ok: true, stdout: '.github/pull_request_template.md\n', stderr: '', code: 0 }
      : { ok: true, stdout: '## T\n', stderr: '', code: 0 };
  });
  try {
    await withEnv({ WORCA_GIT: '1' }, async () => {
      assert.equal(await findPrTemplate('/p', { refs: ['main'] }), '## T\n');
    });
    assert.deepEqual(seen, [['git', 'ls-tree', '/p'], ['git', 'show', '/p']]);
  } finally { gitInfo.reset(); }
});

test('capTemplate: short text is untouched, long text is cut at a line break', () => {
  assert.equal(capTemplate('a\nb'), 'a\nb');
  const long = `${'x'.repeat(100)}\n`.repeat(200);
  const cut = capTemplate(long);
  assert.ok(cut.length <= PR_TEMPLATE_CAP);
  assert.ok(cut.endsWith('x'.repeat(100)));
});

test('dropEmptyIssueRefs: removes the bare placeholder, keeps a filled reference', () => {
  const t = '## What\nx\n- Fix\nResolved\n\nCloses #\n- Fixes #  \nRefs:\nCloses #12\nCloses owner/repo#3\n';
  assert.equal(dropEmptyIssueRefs(t), '## What\nx\n- Fix\nResolved\n\nCloses #12\nCloses owner/repo#3\n');
});

test('capTemplate: hard-cuts a long template with no late line break', () => {
  assert.equal(capTemplate('x'.repeat(9000)).length, PR_TEMPLATE_CAP);
});

test('fillIssueRef: the first empty reference takes the issue, keeping its keyword; none given changes nothing', () => {
  const tpl = '## What and why\n<!-- hint -->\nCloses #\n\n- Refs:\n';
  assert.equal(fillIssueRef(tpl, '#42'), '## What and why\n<!-- hint -->\nCloses #42\n\n- Refs:\n');
  assert.equal(fillIssueRef('  - fixes #  <!-- n -->\n', 'up/repo#7'), '  - fixes up/repo#7\n');
  assert.equal(fillIssueRef(tpl, null), tpl);
  assert.equal(fillIssueRef('Closes #12\n', '#42'), 'Closes #12\n', 'a filled reference is not an empty one');
});

const TPL = [
  '<!-- PRs target dev -->', '', '## What and why', '<!-- what -->', '', 'Closes #', '',
  '## Checklist', '- [ ] Base branch is `dev`', '- [ ] Tests pass', '- [ ] Docs updated', '',
  '## Contributor terms', '', 'By opening this pull request, you accept the DCO for this contribution, confirm your right to submit it under the license, and take responsibility for it.', '',
].join('\n');

test('enforceTemplate: the checklist is the template\'s, in its order, keeping only the ticks', () => {
  const out = enforceTemplate([
    '## What and why', 'Does x.', '', '## Checklist', '- [x] Docs updated', '- [X] Base branch is `dev`',
    '- [x] Code reviewed', 'A note.', '', '## Contributor terms', '',
    'By opening this pull request, you accept the DCO for this contribution, confirm your right to submit it under the license, and take responsibility for it.',
  ].join('\n'), TPL);
  assert.match(out, /## Checklist\n- \[x\] Base branch is `dev`\n- \[ \] Tests pass\n- \[x\] Docs updated\nA note\./);
  assert.doesNotMatch(out, /Code reviewed/, 'an invented item is dropped');
});

test('enforceTemplate: a lightly reworded item keeps its tick under the template\'s wording', () => {
  const out = enforceTemplate('## Checklist\n- [x] Base branch is dev\n- [ ] Tests pass\n- [ ] Docs updated\n', TPL);
  assert.match(out, /- \[x\] Base branch is `dev`/);
});

test('enforceTemplate: fixed text is restored verbatim; a missing section comes back in place', () => {
  const out = enforceTemplate([
    '## What and why', 'Does x.', '', '## Contributor terms', '',
    'By opening this PR you accept the DCO for your contribution, confirm the right to submit it under the license, and take responsibility.',
  ].join('\n'), TPL);
  assert.match(out, /## Contributor terms\n\nBy opening this pull request, you accept the DCO for this contribution, confirm your right to submit it under the license, and take responsibility for it\.\n?$/);
  assert.match(out, /Does x\.\n\n## Checklist\n- \[ \] Base branch is `dev`\n- \[ \] Tests pass\n- \[ \] Docs updated\n\n## Contributor terms/);
  assert.doesNotMatch(out, /Closes #\s*$/m, 'an inserted section never brings an empty reference');
});

test('enforceTemplate: a section the model filled in is left alone; headings inside a code fence are not sections', () => {
  const tpl = '## Description\nPlease describe the change.\n\n## Checklist\n- [ ] Tests\n';
  const body = '## Description\nAdds retries to the client.\n\n```md\n## Checklist\n- [x] fake\n```\n\n## Checklist\n- [x] Tests\n';
  assert.equal(enforceTemplate(body, tpl), body);
  assert.equal(enforceTemplate('x', null), 'x');
  const tbd = '## Notes\nTBD\n';
  assert.equal(enforceTemplate('## Notes\nNone.\n', tbd), '## Notes\nNone.\n', 'a short placeholder is not fixed text');
});
