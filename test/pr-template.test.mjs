// test/pr-template.test.mjs — the repo's PR template: lookup per forge, size cap, `Closes #` handling, fixed parts kept.
import { test } from 'node:test';
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { devNull } from 'node:os';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  findPrTemplate, templateRefs, templateDirs, capTemplate, dropEmptyIssueRefs, fillIssueRef, enforceTemplate, PR_TEMPLATE_CAP,
  scanBlocks, closeOpenBlocks,
} from '../src/core/pr-template.mjs';
import { _testing as gitInfo } from '../src/core/git-info.mjs';
import { _testing as gitSync } from '../src/core/git-sync.mjs';
import { withEnv } from './helpers/with-env.mjs';
import { tmpDir } from './helpers/tmp.mjs';

// A fake git over { ref: { path: text } }: `ls-tree -z` lists one directory level with modes and ids (a `{ link }`
// value is a symbolic link, mode 120000; a deeper path is a tree), and `readBlob` reads by id; `failRead` makes
// every read fail. `readBlob.reads` records each read.
function fakeGit(tree, { failRead = false } = {}) {
  const blobs = [];
  const oidOf = (text) => {
    const i = blobs.indexOf(text) === -1 ? blobs.push(text) - 1 : blobs.indexOf(text);
    return String(i + 1).padStart(40, '0');
  };
  const git = async (args) => {
    assert.deepEqual(args.slice(0, 3), ['ls-tree', '--full-tree', '-z']);
    const [ref, dir = ''] = args.slice(3);
    const files = tree[ref];
    if (!files) return null;
    const trees = new Set();
    return Object.entries(files).map(([path, v]) => {
      if (!path.startsWith(dir)) return '';
      const rest = path.slice(dir.length);
      if (rest.includes('/')) {
        const sub = dir + rest.slice(0, rest.indexOf('/'));
        if (trees.has(sub)) return '';
        trees.add(sub);
        return `040000 tree ${'e'.repeat(40)}\t${sub}\0`;
      }
      return typeof v === 'object' ? `120000 blob ${oidOf(v.link)}\t${path}\0` : `100644 blob ${oidOf(v)}\t${path}\0`;
    }).join('');
  };
  const readBlob = async (projectDir, oid, o) => {
    readBlob.reads.push({ projectDir, oid, remote: o?.remote });
    return failRead ? { ok: false, kind: 'auth', error: 'fatal: Authentication failed' } : { ok: true, text: blobs[Number(oid) - 1] };
  };
  readBlob.reads = [];
  return { git, readBlob };
}

test('templateDirs: per host', () => {
  assert.deepEqual(templateDirs('github'), ['.github', '', 'docs']);
  assert.deepEqual(templateDirs('azure'), ['.azuredevops', '.vsts', 'docs', '']);
  assert.deepEqual(templateDirs('bitbucket'), []);
  assert.deepEqual(templateDirs('bitbucket-server'), []);
});

test('findPrTemplate: GitHub finds .github first, case-insensitively', async () => {
  const f = fakeGit({ main: { '.github/PULL_REQUEST_TEMPLATE.md': '## What\n', 'pull_request_template.md': 'root' } });
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...f }), '## What\n');
});

test('findPrTemplate: root and docs are found; a PULL_REQUEST_TEMPLATE/ directory is ignored', async () => {
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...fakeGit({ main: { 'pull_request_template.md': 'root' } }) }), 'root');
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...fakeGit({ main: { 'docs/pull_request_template.md': 'docs' } }) }), 'docs');
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...fakeGit({ main: { '.github/PULL_REQUEST_TEMPLATE/a.md': 'a' } }) }), null);
});

test('findPrTemplate: Azure looks in .azuredevops, not .github; Bitbucket looks nowhere', async () => {
  const f = fakeGit({ main: { '.github/pull_request_template.md': 'gh', '.azuredevops/pull_request_template.md': 'az' } });
  assert.equal(await findPrTemplate('/p', { forge: 'azure', baseRefs: ['main'], ...f }), 'az');
  assert.equal(await findPrTemplate('/p', { forge: 'azure', baseRefs: ['main'], ...fakeGit({ main: { '.github/pull_request_template.md': 'gh' } }) }), null);
  assert.equal(await findPrTemplate('/p', { forge: 'bitbucket', baseRefs: ['main'], ...f }), null);
});

test('findPrTemplate: falls through unresolved refs to HEAD; none found is null', async () => {
  const f = fakeGit({ HEAD: { '.github/pull_request_template.md': 'head' } });
  assert.equal(await findPrTemplate('/p', { baseRefs: ['gone', undefined], fallbackRefs: ['HEAD'], ...f }), 'head');
  assert.equal(await findPrTemplate('/p', { fallbackRefs: ['HEAD'], ...fakeGit({ HEAD: { 'README.md': 'x' } }) }), null);
  assert.equal(await findPrTemplate('', f), null);
});

test('findPrTemplate: base refs hand on to each other; a base with no template never falls through to the run\'s branch', async () => {
  const f = fakeGit({ main: { 'README.md': 'x' }, 'worca/x': { '.github/pull_request_template.md': 'the run wrote this' } });
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], fallbackRefs: ['worca/x'], ...f }), null);
  assert.equal(await findPrTemplate('/p', { baseRefs: ['gone'], fallbackRefs: ['worca/x'], ...f }), 'the run wrote this', 'only when no base ref resolves');
});

test('findPrTemplate: by default ls-tree runs on git-info\'s guarded runner and the blob is read by id on git-sync\'s', async () => {
  const oid = 'c'.repeat(40);
  const info = [];
  const sync = [];
  gitInfo.setRunner(async (cmd, args, o) => {
    info.push([cmd, args[0], o.cwd]);
    return args[0] === 'ls-tree' ? { ok: true, stdout: `100644 blob ${oid}\t.github/pull_request_template.md\0`, stderr: '', code: 0 }
      : { ok: false, stdout: '', stderr: 'unexpected', code: 1 };
  });
  gitSync.setRunner(async (args, o) => {
    sync.push([...args, o.cwd]);
    return args[0] === 'cat-file' ? { ok: true, stdout: args[1] === '-s' ? '5\n' : '## T\n', stderr: '', code: 0, timedOut: false }
      : { ok: false, stdout: '', stderr: 'error: No such remote', code: 2, timedOut: false };
  });
  try {
    await withEnv({ WORCA_GIT: '1' }, async () => {
      assert.equal(await findPrTemplate('/p', { baseRefs: ['main'] }), '## T\n');
    });
    assert.deepEqual(info, [['git', 'ls-tree', '/p']]);
    assert.deepEqual(sync.filter((c) => c[0] === 'cat-file'), [['cat-file', '-s', oid, '/p'], ['cat-file', 'blob', oid, '/p']]);
  } finally { gitInfo.reset(); gitSync.reset(); }
});

test('templateRefs: the base remote\'s default, the base on that remote, on origin, the local base; then the run\'s branch and HEAD', () => {
  assert.deepEqual(templateRefs({ remote: 'upstream', base: 'dev', feature: 'worca/x' }), {
    baseRefs: ['refs/remotes/upstream/HEAD', 'refs/remotes/upstream/dev', 'refs/remotes/origin/dev', 'dev'],
    fallbackRefs: ['worca/x', 'HEAD'],
  });
  assert.deepEqual(templateRefs({ remote: 'origin', base: 'main', feature: 'worca/x' }).baseRefs,
    ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'main']);
  assert.deepEqual(templateRefs({ remote: '-x' }), { baseRefs: ['refs/remotes/-x/HEAD'], fallbackRefs: ['HEAD'] });
  assert.equal(templateRefs({ remote: 'team/fork' }).baseRefs[0], 'refs/remotes/team/fork/HEAD');
  assert.deepEqual(templateRefs({ remote: '', base: '-b', feature: '-f' }), { baseRefs: ['refs/remotes/origin/HEAD', 'refs/remotes/origin/-b'], fallbackRefs: ['HEAD'] });
});

test('findPrTemplate: Azure DevOps also takes pull_request_template.txt; GitHub does not', async () => {
  assert.equal(await findPrTemplate('/p', { forge: 'azure', baseRefs: ['main'], ...fakeGit({ main: { '.vsts/pull_request_template.txt': 'vsts txt' } }) }), 'vsts txt');
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...fakeGit({ main: { 'pull_request_template.txt': 'root txt' } }) }), null);
});

test('findPrTemplate: a base ref with no template hands on to the next; any base that resolves keeps the run\'s branch out', async () => {
  const T = '.github/pull_request_template.md';
  const f = fakeGit({ A: { 'README.md': 'x' }, B: { [T]: 'dev' }, 'worca/x': { [T]: 'run' }, HEAD: { 'README.md': 'x' }, other: { [T]: 'other' } });
  assert.equal(await findPrTemplate('/p', { baseRefs: ['A', 'B'], fallbackRefs: ['worca/x'], ...f }), 'dev');
  assert.equal(await findPrTemplate('/p', { baseRefs: ['A', 'gone'], fallbackRefs: ['worca/x'], ...f }), null);
  assert.equal(await findPrTemplate('/p', { baseRefs: ['gone', 'also-gone'], fallbackRefs: ['worca/x'], ...f }), 'run');
  assert.equal(await findPrTemplate('/p', { baseRefs: [], fallbackRefs: ['HEAD', 'other'], ...f }), null, 'among the fallbacks the first that resolves decides');
});

test('findPrTemplate: only a regular file is a template; a NUL is not text; a UTF-8 mark and CRLF are dropped', async () => {
  const link = fakeGit({ main: { '.github/pull_request_template.md': { link: '../docs/pull_request_template.md' }, 'docs/pull_request_template.md': 'docs text' } });
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...link }), 'docs text');
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...fakeGit({ main: { '.github/pull_request_template.md': '#\0#\0 \0T\0' } }) }), null);
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...fakeGit({ main: { '.github/pull_request_template.md': '\uFEFF## T\r\n- [ ] A\r\n' } }) }), '## T\n- [ ] A\n');
});

test('findPrTemplate: a template that cannot be read ends the lookup, with one warning', async () => {
  const T = '.github/pull_request_template.md';
  const f = fakeGit({ main: { [T]: 'main' }, dev: { [T]: 'dev' } }, { failRead: true });
  const warned = [];
  const warn = console.warn;
  console.warn = (...a) => { warned.push(a.join(' ')); };
  try {
    assert.equal(await findPrTemplate('/p', { baseRefs: ['main', 'dev'], remote: 'upstream', ...f }), null);
  } finally { console.warn = warn; }
  assert.equal(f.readBlob.reads.length, 1);
  assert.equal(f.readBlob.reads[0].remote, 'upstream');
  assert.equal(f.readBlob.reads[0].projectDir, '/p');
  assert.equal(warned.length, 1);
  assert.match(warned[0], /main/); assert.match(warned[0], /\.github\/pull_request_template\.md/); assert.match(warned[0], /auth/);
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

test('enforceTemplate: the checklist is the template\'s, in its order, keeping the ticks', () => {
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

const REPO_TPL = readFileSync(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');
const checklist = (items) => `## Checklist\n${items.join('\n')}\n`;

test('enforceTemplate: a ticked item keeps the note the draft added after the template\'s text', () => {
  const tpl = checklist(['- [ ] Tests added', '- [ ] Other (please describe):']);
  assert.equal(enforceTemplate(checklist(['- [x] Tests added', '- [x] Other (please describe): benchmarks attached']), tpl),
    checklist(['- [x] Tests added', '- [x] Other (please describe): benchmarks attached']));
  const phl = checklist(['- [ ] Other (please describe): ...', '- [ ] Tests added']);
  assert.equal(enforceTemplate(checklist(['- [x] Other (please describe): docs only', '- [x] Tests added']), phl),
    checklist(['- [x] Other (please describe): docs only', '- [x] Tests added']), 'a `...` placeholder after the colon is not fixed text');
  assert.equal(enforceTemplate(checklist(['- [x] Other (please describe): …']), checklist(['- [ ] Other (please describe): …'])),
    checklist(['- [x] Other (please describe): …']), 'the template\'s own text when the draft adds nothing');
  assert.equal(enforceTemplate(checklist(['- [x] Other (please describe):']), phl).split('\n')[1], '- [x] Other (please describe): ...');
});

test('enforceTemplate: the repo\'s own template keeps the note on `npm test` and never alters its wording', () => {
  const draft = REPO_TPL.replace('- [ ] `npm test` passes locally', '- [x] `npm test` passes locally (only related tests ran)');
  const out = enforceTemplate(draft, REPO_TPL);
  assert.ok(out.includes('- [x] `npm test` passes locally (only related tests ran)\n'));
  assert.equal(out.replace(' (only related tests ran)', '').replace('- [x] `npm test`', '- [ ] `npm test`'), REPO_TPL);
});

test('enforceTemplate: a reworded item or a draft without a note gives the template\'s text only', () => {
  const tpl = checklist(['- [ ] Docs updated (README, docs/) if behaviour changed', '- [ ] Tests passed locally']);
  assert.equal(enforceTemplate(checklist(['- [x] Docs updated if behaviour changed', '- [x] Tests passed locally']), tpl),
    checklist(['- [x] Docs updated (README, docs/) if behaviour changed', '- [x] Tests passed locally']));
  assert.equal(enforceTemplate(checklist(['- [x] Tests passed locally.']), tpl).split('\n')[2], '- [x] Tests passed locally', 'trailing dot is not a note');
  assert.equal(enforceTemplate(checklist(['- [x] Tests passed locally and in CI']), tpl).split('\n')[2], '- [x] Tests passed locally and in CI');
  assert.equal(enforceTemplate(checklist(['- [x] Tests pass']), checklist(['- [ ] Test'])), checklist(['- [ ] Test']), 'a longer word is not a note');
});

test('enforceTemplate: a tick lands only on an unambiguous match', () => {
  const tpl = checklist(['- [ ] Tests pass on Linux', '- [ ] Tests pass on macOS', '- [ ] Tests pass on Windows']);
  assert.equal(enforceTemplate(checklist(['- [x] Tests pass on macOS']), tpl), checklist(['- [ ] Tests pass on Linux', '- [x] Tests pass on macOS', '- [ ] Tests pass on Windows']), 'exact match wins');
  assert.equal(enforceTemplate(checklist(['- [x] Tests pass on macOS.']), tpl), checklist(['- [ ] Tests pass on Linux', '- [x] Tests pass on macOS', '- [ ] Tests pass on Windows']), 'trailing punctuation');
  const two = checklist(['- [ ] Tests pass on Linux', '- [ ] Tests pass on Windows']);
  assert.equal(enforceTemplate(checklist(['- [x] Tests pass on Mac']), two), two, 'a tie matches nothing');
  assert.equal(enforceTemplate(checklist(['- [x] Tests pass']), tpl), tpl, 'a three-way fuzzy tie matches nothing');
  assert.equal(enforceTemplate(checklist(['- [x] Tests pass (macOS)']), tpl), checklist(['- [ ] Tests pass on Linux', '- [x] Tests pass on macOS', '- [ ] Tests pass on Windows']), 'a unique best fuzzy match ticks');
  const t2 = checklist(['- [ ] Tests pass', '- [ ] Tests pass on macOS']);
  assert.equal(enforceTemplate(checklist(['- [x] Tests pass on macOS']), t2), checklist(['- [ ] Tests pass', '- [x] Tests pass on macOS']), 'exact beats a prefix item');
  const t3 = checklist(['- [ ] Docs updated if behaviour changed', '- [ ] Tests added']);
  assert.equal(enforceTemplate(checklist(['- [x] Docs updated when behaviour changed']), t3), checklist(['- [x] Docs updated if behaviour changed', '- [ ] Tests added']), 'a unique best fuzzy match still ticks');
  assert.equal(enforceTemplate(checklist(['- [x] Docs updated if behaviour changed', '- [x] Docs updated if behaviour changed']), t3).split('\n')[2], '- [ ] Tests added', 'each item matches once');
});

test('issue-line pattern: same lines as before, and linear on a long whitespace line', () => {
  const yes = ['Closes:', 'Closes #', 'Closes: #', 'Closes #<!-- id -->', 'Closes: # <!-- id -->  ', 'Closes #  ', 'Closes:   ', '- fixes #\t', '  * Refs: <!-- n -->', 'Resolved#'];
  const no = ['Closes #12', 'Closes: x', 'Closes #<!-- id --> x', 'Closes', 'Closes ##', 'Closes: #1', 'Closes #<!-- open'];
  for (const l of yes) assert.equal(dropEmptyIssueRefs(`a\n${l}\nb`), 'a\nb', JSON.stringify(l));
  for (const l of no) assert.equal(dropEmptyIssueRefs(`a\n${l}\nb`), `a\n${l}\nb`, JSON.stringify(l));
  const long = `Closes:${' '.repeat(8000)}x`;
  const t0 = performance.now();
  enforceTemplate(`## A\n${long}\n`, `## A\n${long}\n`);
  assert.equal(fillIssueRef(long, '#1'), long);
  assert.equal(dropEmptyIssueRefs(long), long);
  assert.ok(performance.now() - t0 < 200, `took ${performance.now() - t0} ms`);
});

// ── Reading the template and the draft: comments and code blocks are not structure ──

test('scanBlocks: each line is text, code or comment; the block that opened first wins', () => {
  assert.deepEqual(scanBlocks('a\n<!--\n```\nb\n-->\nc'), { states: ['text', 'text', 'comment', 'comment', 'comment', 'text'], open: null, fence: null });
  assert.deepEqual(scanBlocks(['```', '<!--', '```', 'x']), { states: ['code', 'code', 'code', 'text'], open: null, fence: null });
  assert.deepEqual(scanBlocks('a <!-- b --> c <!-- d\ne'), { states: ['text', 'comment'], open: 'comment', fence: null });
  assert.deepEqual(scanBlocks('~~~~ md\nx\n~~~\n~~~~ \ny'), { states: ['code', 'code', 'code', 'code', 'text'], open: null, fence: null });
  assert.deepEqual(scanBlocks('```js\nf()'), { states: ['code', 'code'], open: 'code', fence: '```' });
});

test('enforceTemplate: headings and items inside a template comment or code fence are not structure', () => {
  assert.equal(enforceTemplate('## What\nAdds x.\n', '## What\n\n<!--\n## Optional: screenshots\n- [ ] example item\n-->\n'), '## What\nAdds x.\n');
  assert.equal(enforceTemplate('## Checklist\n- [x] Tests\n', '## Checklist\n- [ ] Tests\n\nExample:\n```md\n- [ ] example item in a fence\n```\n'), '## Checklist\n- [x] Tests\n');
  const quoted = '## Checklist\n- [x] Tests\n\n```md\n- [x] quoted\n```\n';
  assert.equal(enforceTemplate(quoted, '## Checklist\n- [ ] Tests\n'), quoted, 'an item in a draft code fence is not an item');
});

test('enforceTemplate: headings match without comments, punctuation or emphasis; an inserted heading loses its comment', () => {
  const tpl = '## Description <!-- describe the change -->\n\n## Checklist:\n- [ ] Tests\n\n## **Notes**\n';
  const full = '## Description\nAdds x.\n\n## Checklist\n- [x] Tests\n\n## Notes\nNone.';
  assert.equal(enforceTemplate(full, tpl), full);
  assert.equal(enforceTemplate('## Checklist\n- [x] Tests', tpl), '## Description\n\n## Checklist\n- [x] Tests\n## **Notes**\n');
});

test('enforceTemplate: a heading the template repeats matches by its parent headings, then by order', () => {
  const tpl = '## Frontend\n### Checklist\n- [ ] Screens verified in the browser\n\n## Backend\n### Checklist\n- [ ] Endpoints covered by integration cases\n';
  assert.equal(enforceTemplate('## Frontend\n### Checklist\n- [x] Screens verified in the browser\n- [x] Invented\n\n## Backend\n### Checklist\n- [x] Endpoints covered by integration cases\n', tpl),
    '## Frontend\n### Checklist\n- [x] Screens verified in the browser\n\n## Backend\n### Checklist\n- [x] Endpoints covered by integration cases\n');
  assert.equal(enforceTemplate('## Backend\n### Checklist\n- [x] Endpoints covered by integration cases', tpl),
    '## Frontend\n\n### Checklist\n- [ ] Screens verified in the browser\n\n## Backend\n### Checklist\n- [x] Endpoints covered by integration cases');
  const flat = '## Frontend\n## Checklist\n- [x] Screens verified in the browser\n\n## Backend\n## Checklist\n- [x] Endpoints covered by integration cases\n';
  assert.equal(enforceTemplate(flat, tpl), flat, 'a model that flattens the levels gets no section twice');
});

test('capTemplate: a cut never ends inside a comment or a code fence', () => {
  const H = `## What\n${'Plain words about the change go here for the reader.\n'.repeat(140)}`;
  assert.equal(capTemplate(`${H}\n<!--\n${'guidance\n'.repeat(400)}-->\n`), H.trimEnd());
  assert.equal(capTemplate(`${H}\n\`\`\`\n${'code\n'.repeat(400)}\`\`\`\n`), H.trimEnd());
  const S = `## What\n${'Plain words about the change go here for the reader.\n'.repeat(100)}`;
  assert.equal(capTemplate(`${S}\nSee this <!-- ${'guidance '.repeat(600)} -->\n`), `${S}\nSee this`);
});

test('enforceTemplate: an inserted section drops a comment left open', () => {
  assert.equal(enforceTemplate('## Other\nx', '## What\nKeep <!-- open\n## Hidden\n'), '## What\nKeep\n## Other\nx');
});

test('fillIssueRef: an issue line inside a comment is not the one filled', () => {
  assert.equal(fillIssueRef('## Issue\n<!--\nLink it like this:\nCloses #\n-->\nCloses #\n', '#42'),
    '## Issue\n<!--\nLink it like this:\nCloses #\n-->\nCloses #42\n');
});

test('closeOpenBlocks: an open comment or fence is closed at the end; closed blocks change nothing', () => {
  assert.equal(closeOpenBlocks('## What\n<!-- hint\nAdds x.'), '## What\n<!-- hint\nAdds x.\n-->');
  assert.equal(closeOpenBlocks('## What\n```js\nf()'), '## What\n```js\nf()\n```');
  assert.equal(closeOpenBlocks('## What\n<!-- a -->\n```\nx\n```'), '## What\n<!-- a -->\n```\nx\n```');
});

test('enforceTemplate: a `<!--` in inline code with no `-->` hides the rest of the template', () => {
  assert.equal(enforceTemplate('## A\nx', '## A\nUse `<!--` to hide\n## B\n'), '## A\nx');
});

// ── The checklist: the template's block, in its order and under its labels, with the draft's ticks ──

test('enforceTemplate: a tick goes to the best match, exact first', () => {
  const tpl = '## Checklist\n- [ ] Tests pass on Linux\n- [ ] Tests pass on macOS\n';
  const want = '## Checklist\n- [ ] Tests pass on Linux\n- [x] Tests pass on macOS\n';
  assert.equal(enforceTemplate('## Checklist\n- [x] Tests pass on macOS\n', tpl), want);
  assert.equal(enforceTemplate('## Checklist\n- [x] macOS tests pass\n', tpl), want, 'overlap is best-first, not template order');
});

test('enforceTemplate: a grouped checklist keeps its labels; a dropped item comes back in its group', () => {
  const tpl = '## Checklist\n**Code**\n- [ ] A item one here\n- [ ] B item two here\n\n**Docs**\n- [ ] C item three here\n';
  const ticked = '## Checklist\n**Code**\n- [x] A item one here\n- [ ] B item two here\n\n**Docs**\n- [x] C item three here\n';
  assert.equal(enforceTemplate(ticked, tpl), ticked);
  assert.equal(enforceTemplate(ticked.replace('- [x] C item three here\n', ''), tpl),
    '## Checklist\n**Code**\n- [x] A item one here\n- [ ] B item two here\n\n**Docs**\n- [ ] C item three here\n');
});

test('enforceTemplate: a wrapped item matches its one-line form', () => {
  const tpl = '## Checklist\n- [ ] I have read the guide and\n      agree to its terms\n- [ ] Tests pass\n';
  const first = tpl.replace('- [ ] I have', '- [x] I have');
  assert.equal(enforceTemplate(first, tpl), first);
  assert.equal(enforceTemplate('## Checklist\n- [ ] Tests pass\n- [x] I have read the guide and agree to its terms\n', tpl), first);
});

test('enforceTemplate: the model\'s note after an item stays, on the next line or as a sub-bullet', () => {
  const tpl = '## Checklist\n- [ ] Tests pass\n- [ ] Docs\n';
  const note = '## Checklist\n- [x] Tests pass\n  Ran `npm test`: 7,710 pass.\n- [ ] Docs\n';
  assert.equal(enforceTemplate(note, tpl), note);
  const sub = '## Checklist\n- [x] Tests pass\n  - ran npm test: 40 pass\n- [ ] Docs\n';
  assert.equal(enforceTemplate(sub, tpl), sub);
});

test('enforceTemplate: text after a template item is kept; a longer word is not the item', () => {
  const other = '## Checklist\n- [x] Other (please describe): moves the config loader to its own module\n';
  assert.equal(enforceTemplate(other, '## Checklist\n- [ ] Other (please describe):\n'), other);
  const npm = '## Checklist\n- [ ] `npm test` passes locally (only related tests ran)\n';
  assert.equal(enforceTemplate(npm, '## Checklist\n- [ ] `npm test` passes locally\n'), npm);
  assert.equal(enforceTemplate('## Checklist\n- [x] Testsuite green\n', '## Checklist\n- [ ] Tests\n'), '## Checklist\n- [ ] Tests\n');
});

test('enforceTemplate: numbered items are checklist items', () => {
  const tpl = '## Checklist\n1. [ ] I have run the full test suite locally\n2. [ ] I have updated the documentation pages\n3. [ ] I have added an entry to the changelog file\n';
  const draft = tpl.replace('1. [ ]', '1. [x]').replace('3. [ ]', '3. [x]');
  assert.equal(enforceTemplate(draft, tpl), draft);
});

test('enforceTemplate: words are letters and digits of any script', () => {
  assert.equal(enforceTemplate('## Чеклист\n- [x] Тесты проходят\n', '## Чеклист\n- [ ] Тесты проходят локально\n'), '## Чеклист\n- [x] Тесты проходят локально\n');
});

test('enforceTemplate: an item that starts another, one text in two groups, reworded glue, no item left', () => {
  assert.equal(enforceTemplate('## Checklist\n- [x] Tests pass on CI: green\n', '## Checklist\n- [ ] Tests\n- [ ] Tests pass on CI\n'),
    '## Checklist\n- [ ] Tests\n- [x] Tests pass on CI: green\n');
  const groups = '## Checklist\n**A**\n- [ ] N/A\n\n**B**\n- [ ] N/A\n';
  const second = '## Checklist\n**A**\n- [ ] N/A\n\n**B**\n- [x] N/A\n';
  assert.equal(enforceTemplate(second, groups), second);
  const glue = enforceTemplate('## Checklist\n- [x] Tests\nBefore merge, confirm these too:\n- [x] Docs\n',
    '## Checklist\n- [ ] Tests\nBefore merging, also confirm:\n- [ ] Docs\n');
  assert.ok(glue.includes('Before merge, confirm these too:\n') && glue.includes('Before merging, also confirm:\n'), glue);
  assert.equal(enforceTemplate('## Checklist\nNothing to check.\n\n## Next\nx', '## Checklist\n**Code**\n- [ ] A\n\n**Docs**\n- [ ] B\n\n## Next\n'),
    '## Checklist\nNothing to check.\n- [ ] A\n\n**Docs**\n- [ ] B\n\n## Next\nx');
});

// ── Fixed text: restored per paragraph, and only when the model added no word of its own ──

const G = 'Please include a summary of the change and which issue is fixed. Please also include relevant motivation and context. List any dependencies that are required for this change.';
const TERMS = 'By opening this pull request, you accept the DCO for this contribution, confirm your right to submit it under the license, and take responsibility for it.';
const SHORT = 'By opening this PR, you accept DCO 1.1 for this contribution, confirm that you have the right to submit it under the MIT license, and take responsibility for it, including any AI-generated content.';

test('enforceTemplate: guidance prose the model kept does not delete what it added', () => {
  const tpl = `## Description\n${G}\n`;
  for (const draft of [
    `## Description\n${G}\n\nAdds retries to the HTTP client with backoff.\n`,
    `## Description\n${G}\nAdds retries to the HTTP client with backoff.\n`,
    '## Description\nAdds retries to the HTTP client with backoff.\n',
  ]) assert.equal(enforceTemplate(draft, tpl), draft);
});

test('enforceTemplate: a list of options is not fixed text', () => {
  const tpl = '## Type of change\n- Bug fix (non-breaking change which fixes an issue)\n- New feature (non-breaking change which adds functionality)\n- Breaking change (fix or feature that would cause existing functionality to not work as expected)\n';
  const draft = '## Type of change\n- Bug fix (non-breaking change which fixes an issue)\n- Breaking change (fix or feature that would cause existing functionality to not work as expected)\n';
  assert.equal(enforceTemplate(draft, tpl), draft);
});

test('enforceTemplate: fixed text and a checklist in one section are both held', () => {
  assert.equal(enforceTemplate('## Checklist\n- [x] Tests\n- [x] Made up\n\nBy opening this PR you accept the DCO for your contribution, confirm the right to submit it under the license, and take responsibility.',
    `## Checklist\n- [ ] Tests\n\n${TERMS}\n`), `## Checklist\n- [x] Tests\n\n${TERMS}`);
});

test('enforceTemplate: the repo\'s own template, filled, comes out unchanged; trimmed terms come back word for word', () => {
  const filled = REPO_TPL.replace(/<!--.*?-->\n?/g, '').replace('Closes #\n', 'Closes #42\n')
    .replace('## Changes\n-\n', '## Changes\n- Adds the retry loop to the HTTP client\n').replace('- [ ] Base branch', '- [x] Base branch');
  assert.equal(enforceTemplate(filled, REPO_TPL), filled);
  const terms = REPO_TPL.slice(REPO_TPL.indexOf('By opening')).trimEnd();
  assert.equal(enforceTemplate(filled.replace(terms, SHORT), REPO_TPL), filled);
  const signed = filled.replace(terms, `${terms}\nThis PR was drafted by Worca.`);
  assert.equal(enforceTemplate(signed, REPO_TPL), signed);
});

test('enforceTemplate: terms paraphrased and extended in one paragraph stay as the model wrote them', () => {
  const draft = `## Contributor terms\n\n${SHORT} Drafted by Worca for the reviewer.\n`;
  assert.equal(enforceTemplate(draft, REPO_TPL.slice(REPO_TPL.indexOf('## Contributor terms'))), draft);
});

test('findPrTemplate: a template that is blank after the cut is not a template', async () => {
  const f = fakeGit({ main: { '.github/pull_request_template.md': `<!--\n${'guidance\n'.repeat(1200)}-->\n## What\n` } });
  assert.equal(await findPrTemplate('/p', { baseRefs: ['main'], ...f }), null);
});

// Real git: a bare host whose default is `dev` (it also has `main`), a person's working copy that pushes to it,
// and a clone with a run branch `worca/run`. The lookup runs on the default runners.
const sh = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
function hostAndClone({ blobless = false } = {}) {
  const dir = tmpDir('pr-template-git-');
  const host = join(dir, 'host.git');
  sh(dir, 'init', '-q', '--bare', '--initial-branch=dev', 'host.git');
  sh(host, 'config', 'uploadpack.allowfilter', 'true');
  sh(host, 'config', 'uploadpack.allowanysha1inwant', 'true');
  sh(dir, 'init', '-q', '--initial-branch=dev', 'work');
  const work = join(dir, 'work');
  sh(work, 'remote', 'add', 'origin', host);
  writeFileSync(join(work, 'README.md'), 'x\n');
  sh(work, 'add', '-A'); sh(work, 'commit', '-qm', 'init');
  sh(work, 'push', '-q', 'origin', 'dev', 'dev:main');
  sh(dir, 'clone', '-q', ...(blobless ? ['--filter=blob:none'] : []), pathToFileURL(host).href, 'clone');
  const clone = join(dir, 'clone');
  sh(clone, 'checkout', '-q', '-b', 'worca/run');
  const commit = (repo, path, content, msg) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
    sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', msg);
  };
  const hostAdds = (path, content) => { commit(work, path, content, `host: ${path}`); sh(work, 'push', '-q', 'origin', 'dev'); };
  const runAdds = (path, content) => commit(clone, path, content, `run: ${path}`);
  // A clone always has origin/HEAD, and a fetch by git 2.48+ creates it again: remove it after the last fetch.
  const dropOriginHead = () => {
    sh(clone, 'remote', 'set-head', 'origin', '-d');
    assert.notEqual(spawnSync('git', ['rev-parse', '--verify', '-q', 'refs/remotes/origin/HEAD'], { cwd: clone }).status, 0, 'origin/HEAD is missing');
  };
  const lookup = (base) => withEnv({ WORCA_GIT: '1' },
    () => findPrTemplate(clone, { remote: 'origin', ...templateRefs({ remote: 'origin', base, feature: 'worca/run' }) }));
  return { dir, host, clone, hostAdds, runAdds, dropOriginHead, lookup };
}
const TPL_PATH = '.github/pull_request_template.md';

test('findPrTemplate (real git): no origin/HEAD and a local dev behind: the fetched origin/dev is read', async () => {
  const w = hostAndClone();
  w.hostAdds(TPL_PATH, '## T\n');
  sh(w.clone, 'fetch', '-q', 'origin');
  w.dropOriginHead();
  assert.equal(await w.lookup('dev'), '## T\n');
});

test('findPrTemplate (real git): after the host\'s default moved, the old default has none and the base has one', async () => {
  const w = hostAndClone();
  sh(w.clone, 'remote', 'set-head', 'origin', 'main');
  w.hostAdds(TPL_PATH, '## On dev\n');
  sh(w.clone, 'fetch', '-q', '--prune', '--no-tags', 'origin');
  assert.equal(sh(w.clone, 'symbolic-ref', 'refs/remotes/origin/HEAD'), 'refs/remotes/origin/main');
  assert.equal(await w.lookup('dev'), '## On dev\n');
  w.runAdds(TPL_PATH, '## The run\'s\n');
  assert.equal(await w.lookup('nope'), null, 'origin/HEAD resolves: the run\'s own template is not used');
});

test('findPrTemplate (real git): a UTF-16 template is not a template', async () => {
  const w = hostAndClone();
  w.hostAdds(TPL_PATH, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('## T\n- [ ] A\n', 'utf16le')]));
  sh(w.clone, 'fetch', '-q', 'origin');
  assert.equal(await w.lookup('dev'), null);
});

test('findPrTemplate (real git): a remote-tracking base (origin/dev) is read by its short name, before the run\'s own', async () => {
  const w = hostAndClone();
  w.hostAdds(TPL_PATH, '## Host\n');
  w.runAdds(TPL_PATH, '## Run\n');
  sh(w.clone, 'fetch', '-q', 'origin');
  w.dropOriginHead();
  assert.equal(await w.lookup('origin/dev'), '## Host\n');
});

test('findPrTemplate (real git): in a blobless clone an unreachable host gives no template; reachable, the changed one', async () => {
  const w = hostAndClone({ blobless: true });
  w.hostAdds(TPL_PATH, '## New\n');
  sh(w.clone, 'fetch', '-q', 'origin');
  const warn = console.warn;
  console.warn = () => {};
  try {
    renameSync(w.host, `${w.host}.away`);
    assert.equal(await w.lookup('dev'), null);
  } finally { console.warn = warn; renameSync(`${w.host}.away`, w.host); }
  assert.equal(await w.lookup('dev'), '## New\n');
});

test('enforceTemplate: an empty issue line among the template\'s items stays out of the held checklist', () => {
  const tpl = '## Checklist\n- [ ] one\nCloses #\n- [ ] two\n';
  assert.equal(enforceTemplate('## Checklist\n- [x] one\n- [ ] two\n', tpl), '## Checklist\n- [x] one\n- [ ] two\n');
  assert.equal(enforceTemplate('## Checklist\nDone.\n', tpl), '## Checklist\nDone.\n- [ ] one\n- [ ] two\n', 'no draft item: the block alone');
});

test('enforceTemplate: a long checklist against a longer draft is matched quickly', () => {
  const tpl = `## Checklist\n${Array.from({ length: 500 }, (_, i) => `- [ ] abcd x${i}\n`).join('')}`;
  const draft = `## Checklist\n${Array.from({ length: 800 }, (_, i) => `- [x] abcd y${i}`).join('\n')}\n`;
  assert.ok(tpl.length > 7_800 && tpl.length <= PR_TEMPLATE_CAP, `template: ${tpl.length}`);
  const t0 = performance.now();
  const out = enforceTemplate(draft, tpl);
  const ms = performance.now() - t0;
  assert.ok(ms < 400, `took ${ms.toFixed(0)} ms`);
  assert.equal(out.split('\n').filter((l) => /^- \[[ x]\] abcd x\d+$/.test(l)).length, 500, 'the template\'s items, held');
});
