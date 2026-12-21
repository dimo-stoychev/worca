// ui/public/new-run/plan-pane.mjs — New run's Plan source (plan 03 C11, docs/runs.md "Build from a plan"): where the
// plan is (a file another run left, a file in the project, or the text pasted) and the request that goes beside it.
// The form owns the source switch, the workflow check and the submit; this pane only reads and checks what is typed.
import { RUN_PLAN_ERRORS, RUN_PLAN_MAX_CHARS, RUN_PLAN_PATH_MAX } from '../../../src/shared/plan-input.mjs';

const RUN_ID_RE = /^[0-9a-f]{8}$/;
const MODES = [['run', 'From a run'], ['file', 'From the project'], ['text', 'Paste']];

/** A path inside the project, as the server's reader takes it: relative, no `..`, no backslash, no NUL (C1). */
function projectPathOk(p) {
  if (!p || p.length > RUN_PLAN_PATH_MAX) return false;
  if (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.includes('\\') || p.includes('\0')) return false;
  return !p.split('/').some((seg) => seg === '..');
}

/**
 * The Plan pane. `artifactsOf(runId)` answers GET /api/runs/:id/artifacts (`{ artifacts: [{ kind, relPath }] }`);
 * without it the pane asks `fetchJson` for that URL. `onListChange()` is called when an arriving run list (or one that
 * cannot be read) changes what `value()` holds; it is not an edit, so no DOM event is fired for it.
 * @returns {{ el: HTMLElement, value(): object|null, request(): string,
 *   set(plan: object|null, show?: { name?: string, runTitle?: string, note?: string }): void, error(): string|null }}
 */
export function createPlanPane(doc, { fetchJson, artifactsOf, onListChange } = {}) {
  const listOf = typeof artifactsOf === 'function' ? artifactsOf
    : (id) => fetchJson(`/api/runs/${encodeURIComponent(id)}/artifacts`);
  const make = (tag, props = {}) => Object.assign(doc.createElement(tag), props);
  const labelled = (text, control) => {
    const label = make('label', { className: 'plan-lbl' });
    label.append(make('span', { textContent: text }), control);
    return label;
  };

  const el = make('div', { className: 'plan-pane-body' });
  const seg = make('div', { className: 'seg plan-seg' });
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Where the plan is');
  for (const [m, text] of MODES) {
    const b = make('button', { type: 'button', textContent: text });
    b.dataset.planSrc = m;
    b.addEventListener('click', () => setMode(m));
    seg.appendChild(b);
  }
  const show = make('p', { className: 'hint plan-show', hidden: true });
  show.dataset.planShow = '';
  const note = make('p', { className: 'hint plan-note', hidden: true });
  note.dataset.planNote = '';

  const runId = make('input', { type: 'text', className: 'mono', maxLength: 8, spellcheck: false, autocomplete: 'off' });
  runId.dataset.planRun = '';
  const path = make('select', { className: 'select' });
  path.dataset.planPath = '';
  path.setAttribute('aria-label', 'The plan\'s file');
  const files = make('div', { className: 'plan-files' });
  files.dataset.planFiles = '';
  const listNote = make('p', { className: 'hint', hidden: true });
  const runPart = make('div', { className: 'plan-part' });
  runPart.dataset.planPart = 'run';
  runPart.append(labelled('Run id', runId), labelled('Plan file', path), files, listNote);

  const file = make('input', { type: 'text', placeholder: 'plans/billing-page.md', spellcheck: false, autocomplete: 'off' });
  file.dataset.planFile = '';
  const filePart = make('div', { className: 'plan-part', hidden: true });
  filePart.dataset.planPart = 'file';
  filePart.append(labelled('Path in the project', file));

  const text = make('textarea', { className: 'textarea', rows: 6 });
  text.dataset.planText = '';
  text.setAttribute('aria-label', 'The plan');
  const textPart = make('div', { className: 'plan-part', hidden: true });
  textPart.dataset.planPart = 'text';
  textPart.append(text);

  const request = make('textarea', { className: 'textarea', rows: 2, placeholder: 'Anything to add to the plan, such as what to leave out' });
  request.dataset.planRequest = '';
  el.append(seg, show, note, runPart, filePart, textPart, labelled('Request (optional)', request));

  let mode = 'run';
  // A plan set before its run's list lands (a prefill, Reuse last): its file and ticked names until the list shows them.
  let want = null;
  let seq = 0;

  function setMode(m) {
    mode = m;
    for (const b of seg.querySelectorAll('button[data-plan-src]')) {
      const on = b.dataset.planSrc === m;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    runPart.hidden = m !== 'run';
    filePart.hidden = m !== 'file';
    textPart.hidden = m !== 'text';
  }

  function fillList(arts) {
    const rows = Array.isArray(arts) ? arts : [];
    const plans = rows.filter((a) => a && a.kind !== 'extra' && typeof a.relPath === 'string' && /\.md$/i.test(a.relPath));
    const extras = rows.filter((a) => a && a.kind === 'extra' && typeof a.relPath === 'string' && a.relPath.startsWith('extras/'));
    path.replaceChildren(make('option', { value: '', textContent: plans.length ? 'Choose the plan\'s file' : 'No .md file in this run' }));
    for (const a of plans) path.appendChild(make('option', { value: a.relPath, textContent: a.relPath }));
    if (want && plans.some((a) => a.relPath === want.path)) path.value = want.path;
    else if (plans.length === 1) path.value = plans[0].relPath;
    files.replaceChildren();
    for (const a of extras) {
      const name = a.relPath.slice('extras/'.length);
      const box = make('input', { type: 'checkbox', value: name, checked: !!(want && want.files.includes(name)) });
      const label = make('label', { className: 'plan-file-opt' });
      label.append(box, make('span', { className: 'mono', textContent: name }), make('span', { className: 'hint', textContent: ' Goes with the plan' }));
      files.appendChild(label);
    }
    listNote.hidden = true;
    want = null;
  }

  async function loadList(id) {
    const my = ++seq;
    path.replaceChildren(make('option', { value: '', textContent: 'Loading…' }));
    files.replaceChildren();
    listNote.hidden = true;
    let data = null;
    try { data = await listOf(id); } catch { data = null; }
    if (my !== seq) return;
    const before = JSON.stringify(value());
    if (!data || !Array.isArray(data.artifacts)) {
      path.replaceChildren(make('option', { value: '', textContent: '' }));
      listNote.textContent = `Could not list the files of run ${id}.`;
      listNote.hidden = false;
    } else fillList(data.artifacts);
    if (typeof onListChange === 'function' && JSON.stringify(value()) !== before) onListChange();
  }

  runId.addEventListener('input', () => {
    want = null;
    const id = runId.value.trim();
    if (RUN_ID_RE.test(id)) void loadList(id);
    else {
      seq++;
      path.replaceChildren();
      files.replaceChildren();
      listNote.hidden = true;
    }
  });

  const pickedPath = () => path.value || (want ? want.path : '');
  const pickedFiles = () => (want ? [...want.files] : [...files.querySelectorAll('input[type="checkbox"]')].filter((b) => b.checked).map((b) => b.value));

  function error() {
    if (mode === 'run') {
      if (!RUN_ID_RE.test(runId.value.trim()) || !pickedPath()) return RUN_PLAN_ERRORS.artifactShape;
      return null;
    }
    if (mode === 'file') return projectPathOk(file.value.trim()) ? null : RUN_PLAN_ERRORS.filePath;
    const t = text.value.trim();
    if (!t) return RUN_PLAN_ERRORS.empty;
    if (t.length > RUN_PLAN_MAX_CHARS) return RUN_PLAN_ERRORS.tooLong(t.length);
    return null;
  }

  function value() {
    if (error()) return null;
    if (mode === 'run') {
      const names = pickedFiles();
      return { artifact: { run: runId.value.trim(), path: pickedPath() }, ...(names.length ? { files: names } : {}) };
    }
    if (mode === 'file') return { file: file.value.trim() };
    return { text: text.value };
  }

  function set(plan, { name, runTitle, note: noteText } = {}) {
    seq++;
    want = null;
    runId.value = '';
    path.replaceChildren();
    files.replaceChildren();
    listNote.hidden = true;
    file.value = '';
    text.value = '';
    const p = plan && typeof plan === 'object' ? plan : null;
    if (p && p.artifact && typeof p.artifact === 'object') {
      setMode('run');
      runId.value = String(p.artifact.run || '');
      want = { path: String(p.artifact.path || ''), files: Array.isArray(p.files) ? p.files.filter((n) => typeof n === 'string') : [] };
      if (RUN_ID_RE.test(runId.value)) void loadList(runId.value);
    } else if (p && typeof p.file === 'string') {
      setMode('file');
      file.value = p.file;
    } else if (p && typeof p.text === 'string') {
      setMode('text');
      text.value = p.text;
    } else setMode('run');
    const where = typeof runTitle === 'string' && runTitle ? ` · from ${runTitle}` : '';
    show.textContent = typeof name === 'string' && name ? `${name}${where}` : '';
    show.hidden = !show.textContent;
    note.textContent = typeof noteText === 'string' ? noteText : '';
    note.hidden = !note.textContent;
  }

  setMode('run');
  return { el, value, request: () => request.value.trim(), set, error };
}
