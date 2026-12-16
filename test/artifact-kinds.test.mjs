import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRows } from './helpers/rows.mjs';
import {
  viewerKindFor, mimeForPath, BINARY_KINDS, RAW_KINDS, classifyExtension, TEXT_EXTENSIONS, BINARY_EXTENSIONS,
  isBrowsableKind, isOfficePath, officeLiteFormatFor, OFFICE_LITE_LIMITS, OFFICE_MAX_BYTES, RUN_RECORD_KINDS, readsLikeDocument,
} from '../src/shared/artifact-kinds.mjs';
import { START_KINDS } from '../src/shared/run-card.mjs';
import { DIRECTIONS_KIND } from '../src/core/directions.mjs';
import { RUN_LOG_KIND } from '../src/core/run-log.mjs';
import { WORK_ARTIFACT_KIND } from '../src/core/no-project-work.mjs';

test('viewerKindFor: one case per extension family, dotfiles and unknowns fall to text', () => {
  const cases = {
    'plan.md': 'markdown', 'a/b/notes.markdown': 'markdown', 'clarify.json': 'json', 'diff-patch.patch': 'diff', 'x.diff': 'diff',
    'live-log.ndjson': 'text', 'deck/deck.html': 'html', 'x.HTM': 'html', 'shots/s01.png': 'image', 'a.jpg': 'image', 'a.jpeg': 'image',
    'a.gif': 'image', 'a.webp': 'image', 'logo.svg': 'image', 'out.pdf': 'pdf', 'deck.pptx': 'office', 'a.docx': 'office', 'a.xlsx': 'office',
    'a.key': 'binary', 'a.zip': 'binary', 'a.tar': 'binary', 'deck/deck-stage.js': 'text', 'deck/font.woff2': 'binary', 'deck/font.otf': 'binary',
    '.gitignore': 'text', 'Makefile': 'text', 'weird.xyz': 'text', '': 'text',
  };
  for (const [p, k] of Object.entries(cases)) assert.equal(viewerKindFor(p), k, p);
});

test('mimeForPath covers documents and every deck media type, which are treated as bytes', async () => {
  await checkRows([
    { name: 'mimeForPath', run: async () => {
      assert.equal(mimeForPath('deck/deck.html'), 'text/html; charset=utf-8');
      assert.equal(mimeForPath('s.png'), 'image/png');
      assert.equal(mimeForPath('deck/deck-stage.js'), 'text/javascript; charset=utf-8');
      assert.equal(mimeForPath('d.pptx'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      assert.equal(mimeForPath('deck/font.otf'), 'font/otf');
      assert.equal(mimeForPath('x.unknown'), null);
    } },
    // ROUND 3, F2. The deck bundlers were widened to match img|audio|video|source and
    // their MIME tables gained the media types; these three artifact-side tables were
    // not. An .m4a/.wav/.ogg/.webm/.avif a deck references then had no mime (the raw
    // route answers 415, so the framed deck/deck.html preview renders without its
    // voiceover, clip or artwork while the bundle embeds all three) and no binary
    // kind (so read_run_artifact UTF-8-decodes the bytes — the exact case its guard
    // exists for).
    { name: 'every media type a deck can reference has a mime and is treated as bytes', run: async () => {
      const expected = {
        'narration.mp3': 'audio/mpeg', 'narration.m4a': 'audio/mp4', 'narration.wav': 'audio/wav',
        'narration.ogg': 'audio/ogg', 'clip.mp4': 'video/mp4', 'clip.webm': 'video/webm',
        'art.avif': 'image/avif',
      };
      for (const [name, mime] of Object.entries(expected)) {
        assert.equal(mimeForPath(name), mime, `${name} has no Content-Type, so the raw route 415s`);
        assert.equal(BINARY_KINDS.has(viewerKindFor(name)), true, `${name} would be decoded as UTF-8 text`);
        assert.equal(RAW_KINDS.has(viewerKindFor(name)), true, `${name} cannot be streamed by the raw route`);
      }
    } },
  ]);
});

test('the Ask allowlist is unchanged by the promotion', () => {
  assert.deepEqual(TEXT_EXTENSIONS, ['.md', '.markdown', '.txt', '.json', '.csv', '.log', '.html', '.htm', '.xml']);
  assert.deepEqual(BINARY_EXTENSIONS, ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf']);
  assert.deepEqual(classifyExtension('.html'), { kind: 'text', mime: 'text/html' }, 'html is an Ask TEXT attachment (dev) — the viewer still renders it as html');
  assert.equal(viewerKindFor('deck/deck.html'), 'html');
  assert.deepEqual(classifyExtension('.PNG'), { kind: 'image', mime: 'image/png' });
  assert.equal(viewerKindFor('data/feed.xml'), 'text', 'an XML attachment opens in the viewer as text');
  assert.equal(mimeForPath('data/feed.xml'), 'application/xml');
});

test('isBrowsableKind hides transient markers and the subresources an artifact loads', () => {
  for (const k of ['deck', 'deck-shot', 'plan', 'review', 'prompt', 'result', 'extra']) {
    assert.equal(isBrowsableKind(k), true, k);
  }
  // Transient run markers (their file is gone or is not a single file) and the
  // kit/font/proof files deck.html pulls in: indexed so the raw route resolves
  // them, never a row a human is asked to browse.
  // Every kind run-harness._artifact refuses to INDEX must be non-browsable, or
  // the viewer offers a row that resolves against nothing. `clarify` is emitted
  // by both clarify sidecars and lives in the clarify table, not in a file.
  for (const k of ['pipeline', 'clarify', 'live-log', 'questions', 'deck-asset']) {
    assert.equal(isBrowsableKind(k), false, k);
  }
  assert.equal(isBrowsableKind(''), true, 'an unknown kind stays browsable');
});

// Chat P5: the popup viewer plays media inline, so media is no longer a download-only `binary` kind — the raw route
// keys `attachment` on `binary`. The kinds stay byte kinds (never UTF-8 decoded) and raw-streamable.
test('media plays inline: audio and video viewer kinds, avif is an image, fonts stay binary', () => {
  for (const p of ['n.mp3', 'n.m4a', 'n.wav', 'n.ogg', 'deck/NARRATION.MP3']) assert.equal(viewerKindFor(p), 'audio', p);
  for (const p of ['c.mp4', 'c.webm']) assert.equal(viewerKindFor(p), 'video', p);
  assert.equal(viewerKindFor('art.avif'), 'image');
  for (const p of ['f.woff2', 'f.woff', 'f.ttf', 'f.otf', 'a.zip']) assert.equal(viewerKindFor(p), 'binary', p);
  for (const k of ['audio', 'video']) {
    assert.equal(BINARY_KINDS.has(k), true, `${k} must never be decoded as text`);
    assert.equal(RAW_KINDS.has(k), true, `${k} must stream from the raw route`);
  }
  assert.equal(mimeForPath('n.ogg'), 'audio/ogg', 'the players get the right Content-Type');
});

test('office: OOXML and ODF documents are one viewer kind, served with their own mimes', () => {
  for (const f of ['a.docx', 'b.PPTX', 'c.xlsx', 'd.odt', 'e.odp', 'f.ods']) {
    assert.equal(viewerKindFor(f), 'office', f);
    assert.equal(isOfficePath(f), true, f);
  }
  assert.equal(viewerKindFor('k.key'), 'binary', 'Keynote stays opaque');
  assert.equal(isOfficePath('a.docx.txt'), false);
  assert.equal(mimeForPath('d.odt'), 'application/vnd.oasis.opendocument.text');
  assert.equal(mimeForPath('f.ods'), 'application/vnd.oasis.opendocument.spreadsheet');
  assert.ok(mimeForPath('a.docx').endsWith('wordprocessingml.document'));
  assert.ok(RAW_KINDS.has('office') && BINARY_KINDS.has('office'));
});

test('officeLiteFormatFor: which simplified renderer an Office path gets (case-insensitive), else null', () => {
  const cases = { 'memo.docx': 'docx', 'a/B.DOCX': 'docx', 'q3.xlsx': 'sheet', 't.ODS': 'sheet', 'deck.pptx': 'slides', 'd.odp': 'slides',
    'notes.odt': 'text', 'a.pdf': null, 'a.docx.txt': null, 'deck.key': null, '': null, '.docx': null };
  for (const [f, want] of Object.entries(cases)) assert.equal(officeLiteFormatFor(f), want, f);
  assert.equal(officeLiteFormatFor(undefined), null);
});

test('OFFICE_LITE_LIMITS: 50 MB compressed (the server cap), 200 MB inflated, 5,000 parts, 1,000 × 100 cells; frozen', () => {
  assert.equal(OFFICE_MAX_BYTES, 50 * 1024 * 1024);
  assert.deepEqual({ ...OFFICE_LITE_LIMITS }, { maxBytes: OFFICE_MAX_BYTES, maxTotal: 200 * 1024 * 1024, maxEntries: 5000, maxRows: 1000, maxCols: 100 });
  assert.ok(Object.isFrozen(OFFICE_LITE_LIMITS));
});

test('readsLikeDocument: Markdown, HTML, PDF, Office and plain text read like a document; data, patches and pictures do not', () => {
  const yes = ['p1t1-plan.md', 'a/notes.markdown', 'deck/deck.html', 'x.HTM', 'out.pdf', 'a.docx', 'deck.pptx', 'q.xlsx', 'd.odt', 'notes.txt', 'A.TXT'];
  const no = ['results.json', 'plans.json', 'diff-patch.patch', 'x.diff', 'live-log.ndjson', 'shots/s01.png', 'a.jpg', 'logo.svg', 'a.webp',
    'clip.mp4', 'a.zip', 'deck/deck-stage.js', 'Makefile', 'weird.xyz', '', 'a.txt.json'];
  for (const f of yes) assert.equal(readsLikeDocument(f), true, f);
  for (const f of no) assert.equal(readsLikeDocument(f), false, f);
  assert.equal(readsLikeDocument(undefined), false);
});

// ---- the kinds Worca records about a run itself (chat widgets fixes C8)

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
/** Step-less kinds that are neither a run record nor what a run is started with: the run's live log, the plan and files
 *  handed to it (copied under extras/, told apart by path), the files a run without a project keeps (its output), and
 *  the run dir itself (an empty path: nothing is recorded). A new kind must be sorted into one of the three lists. */
const REST = new Set(['live-log', 'plan', 'extra', 'work', 'pipeline']);
/** The constants a call may name for its kind, read from their modules. */
const CONSTS = { DIRECTIONS_KIND, RUN_LOG_KIND, WORK_ARTIFACT_KIND };

function sources(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'vendor' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(mjs|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** The top-level arguments of the call whose `(` is at `open`, as source text (strings, nesting and comments kept). */
function argsAt(src, open) {
  const args = [];
  let depth = 0;
  let cur = '';
  for (let i = open + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '\'' || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== ch) j += src[j] === '\\' ? 2 : 1;
      cur += src.slice(i, j + 1);
      i = j;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) { if (cur.trim()) args.push(cur.trim()); return args; }
      depth -= 1;
    } else if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  throw new Error('unclosed call');
}

/** The kinds a kind argument can be: a literal, a constant above, or a ternary of two literals. null: not resolved. */
function kindsOf(expr) {
  const lit = /^'([^']*)'$/.exec(expr) || /^"([^"]*)"$/.exec(expr);
  if (lit) return [lit[1]];
  if (Object.hasOwn(CONSTS, expr)) return [CONSTS[expr]];
  const tern = /^[^?]+\?\s*'([^']*)'\s*:\s*'([^']*)'$/.exec(expr);
  if (tern) return [tern[1], tern[2]];
  return null;
}

/** Every call that records an artifact with no step: `recordArtifact(id, kind, path)` (a fourth argument names the step)
 *  and the harness's `this._artifact(kind, path)` (a third does). */
function steplessCalls() {
  const out = [];
  for (const file of [...sources(join(ROOT, 'src')), ...sources(join(ROOT, 'ui'))]) {
    const src = readFileSync(file, 'utf8');
    const re = /(?<![\w$.])(?<!function\s)recordArtifact\(|\bthis\._artifact\(/g;
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const lineStart = src.lastIndexOf('\n', m.index) + 1;
      if (/^\s*(\/\/|\*)/.test(src.slice(lineStart, m.index))) continue;     // a comment naming the call
      const args = argsAt(src, m.index + m[0].length - 1);
      const viaHarness = m[0].startsWith('this.');
      if (args.length >= (viaHarness ? 3 : 4)) continue;                       // names a step: a step's file
      const at = `${relative(ROOT, file)}:${src.slice(0, m.index).split('\n').length}`;
      out.push({ at, expr: args[viaHarness ? 0 : 1], kinds: kindsOf(args[viaHarness ? 0 : 1]) });
    }
  }
  return out;
}

test('RUN_RECORD_KINDS: every kind Worca records with no step is a run record, a start kind or one of the rest', () => {
  assert.deepEqual([...RUN_RECORD_KINDS].sort(),
    ['changes', 'changes-patch', 'diff-patch', 'directions', 'folder-skipped', 'results', 'retained-work-patch']);
  assert.ok(Object.isFrozen(RUN_RECORD_KINDS));
  const calls = steplessCalls();
  const found = new Set();
  for (const c of calls) {
    assert.ok(c.kinds, `${c.at}: the kind ${c.expr} is not resolved; name it in CONSTS or as a literal`);
    for (const k of c.kinds) {
      found.add(k);
      assert.ok(RUN_RECORD_KINDS.has(k) || START_KINDS.has(k) || REST.has(k), `${c.at}: kind ${k} is in no list: sort it`);
    }
  }
  // Every record kind is really written with no step, and the lists hold nothing the code no longer writes.
  for (const k of [...RUN_RECORD_KINDS, ...START_KINDS, ...REST]) assert.ok(found.has(k), `no step-less call records ${k}`);
  // The resolved forms: the three constants, the extras ternary and the harness's work wrapper.
  const sites = (k) => calls.filter((c) => c.kinds.includes(k)).map((c) => c.at.split(':')[0]);
  assert.ok(sites('directions').includes('ui/server.mjs') && sites('directions').includes('src/core/run-harness.mjs'));
  assert.ok(sites('live-log').includes('src/core/run-harness.mjs'));
  assert.deepEqual(sites('plan'), ['src/core/artifacts.mjs']);
  assert.deepEqual(sites('extra'), ['src/core/artifacts.mjs']);
  assert.deepEqual([...new Set(sites('work'))].sort(), ['src/core/artifacts.mjs', 'src/core/run-harness.mjs']);
  assert.deepEqual(sites('pipeline'), ['src/core/run-harness.mjs']);
  // A step's file of any kind is left out: the harness's variable-kind record names its step.
  assert.equal(calls.some((c) => c.expr === 'kind'), false);
});
