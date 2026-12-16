// ui/public/run-sandbox-note.mjs — where a run's agents execute, said plainly (docs/choose-a-setup.md): the run page
// Details strip's Sandbox cell and the header's execution-environment segment (a remote backend's label, "waiting for …
// slot", "building the sandbox image") and New run's note under "Runs in". A Local run shows neither: once it has
// started, "not sandboxed" is a choice already made, and New run's note is where it is said.
import { docsLink } from './docs-links.mjs';
import { syncFacts } from './run-page-head.mjs';

export const LOCAL_NOTE_TEXT = 'Local runs are not sandboxed: agents work on this machine, as your user.';
/** The run state's `execEnvPreparing` value while a backend builds its default image on first use. */
export const PREPARING_IMAGE_BUILD = 'image-build';

/**
 * The run page header's segment, or null for none (a Local run): [className, text, strong, { title? }].
 * @param {object} r  the run (execEnv, execEnvWaiting, execEnvPreparing)
 * @param {{label: (n: string) => string, titleWithArticle: (n: string) => string}} o
 */
export function runExecEnvSeg(r, { label, titleWithArticle }) {
  if (r?.execEnv && r.execEnv !== 'local') {
    if (r.execEnvPreparing === PREPARING_IMAGE_BUILD) {
      return ['rd-exec-env', 'building the sandbox image, first use…', false,
        { title: `${label(r.execEnv)}: Worca builds its sandbox image on this machine once per Worca upgrade. It takes a few minutes; the run starts when it is done. The Logs tab shows the build steps.` }];
    }
    if (r.execEnvWaiting) return ['rd-exec-env', `waiting for ${titleWithArticle(r.execEnv)} slot`, false, {}];
    return ['rd-exec-env', label(r.execEnv), false, {}];
  }
  return null;
}

/** One segment node. */
export function execEnvSegNode(doc, [cls, text, strong, extra = {}]) {
  const node = doc.createElement('span');
  node.className = cls + (strong ? ' strong' : '');
  node.textContent = text;
  if (extra.title) node.title = extra.title;
  return node;
}

/** The run page's Details strip's Sandbox cell (run page restyle C9): the segment's words, the first letter capitalised
 *  (the sandbox's label, "Waiting for a Docker slot", "Building the sandbox image, first use…"). `row` is the strip's
 *  `.rd-kv-row[data-fact="sandbox"]`, `seg` from runExecEnvSeg (null, a Local run, empties the cell, which syncFacts
 *  then hides). Rebuilt only when what it says changes; the strip's rows are synced on every call. */
export function paintSandboxCell(row, seg) {
  if (!row) return;
  const dd = row.querySelector(':scope > .rd-kv-v');
  const sig = seg ? JSON.stringify(seg) : '';
  if (dd && dd.dataset.sig !== sig) {
    dd.dataset.sig = sig;
    const [, text = '', , extra = {}] = seg || [];
    if (extra.title) dd.title = extra.title; else dd.removeAttribute('title');
    dd.replaceChildren(...(seg ? [row.ownerDocument.createTextNode(text.charAt(0).toUpperCase() + text.slice(1))] : []));
  }
  syncFacts(row.closest('.rd-kv'));
}

/** New run's note under "Runs in": shown for a Local run on a native install. */
export function paintLocalRunNote(node, { show }) {
  if (!node) return;
  node.hidden = !show;
  if (!show || node.dataset.painted) return;
  const doc = node.ownerDocument;
  node.replaceChildren(doc.createTextNode(`${LOCAL_NOTE_TEXT} `), docsLink(doc, 'choose-a-setup', 'Choose a setup'));
  node.dataset.painted = '1';
}
