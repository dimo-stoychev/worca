// ui/public/status-ring.mjs — the status ring: a run's state on a list row (the Chats list, the Runs list), a ring
// that fills as the workflow's real steps finish. One drawing per form of src/shared/run-ring.mjs, on a 16-unit box
// (the row sets the size: 16px on a top row, 14px on a nested run). The colours are the stylesheet's (`.status-ring`
// in design-system/status-mark.css). Idempotent: a repaint keeps the arc's node, so its length glides.
const R = 6;
const AROUND = 2 * Math.PI * R;
/** The arc's two round ends reach half the stroke past its length, each. */
const ENDS = 2.5;

const TRACK = `<circle class="ring-track" cx="8" cy="8" r="${R}"></circle>`;
const ARC = `<circle class="ring-arc" cx="8" cy="8" r="${R}" transform="rotate(-90 8 8)"></circle>`;
const DRAW = Object.freeze({
  starting: `${TRACK}<circle class="ring-mark" cx="8" cy="8" r="2"></circle>`,
  working: `${TRACK}${ARC}`,
  paused: `${TRACK}${ARC}<rect class="ring-mark" x="5.9" y="5.6" width="1.5" height="4.8" rx=".75"></rect>`
    + '<rect class="ring-mark" x="8.6" y="5.6" width="1.5" height="4.8" rx=".75"></rect>',
  stopped: `${TRACK}${ARC}<rect class="ring-mark" x="6" y="6" width="4" height="4" rx="1"></rect>`,
  waiting: `<circle class="ring-dash" cx="8" cy="8" r="${R}"></circle>`,
  // A thin line, a little wider than the arcs' circle so its outer edge is theirs.
  finished: '<circle class="ring-full" cx="8" cy="8" r="6.5"></circle>'
    + '<g class="ring-glyph" transform="translate(3.6 3.7) scale(.365)"><path d="M5 12.5l4.5 4.5L19 7.5"></path></g>',
  // The pull request's own glyphs: open, and merged.
  'in-review': '<g class="ring-glyph"><circle cx="4" cy="3.75" r="1.75"></circle><circle cx="4" cy="12.25" r="1.75"></circle>'
    + '<circle cx="11.5" cy="12.25" r="1.75"></circle><path d="M4 5.5v5"></path>'
    + '<path d="M11.5 10.5V6.25a2.5 2.5 0 0 0-2.5-2.5H8"></path><path d="M9.75 2.25L8 3.75l1.75 1.5"></path></g>',
  merged: '<g class="ring-glyph"><circle cx="4.5" cy="4" r="1.75"></circle><circle cx="11.75" cy="11.25" r="1.75"></circle>'
    + '<path d="M4.5 13.75V5.75a5.5 5.5 0 0 0 5.5 5.5"></path></g>',
});

/** A 0..1 fill as the arc's `stroke-dasharray`: its length (the round ends stay inside the fill) and the whole circle. */
export function ringDash(fraction) {
  const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  return `${Math.max(0, f * AROUND - ENDS).toFixed(2)} ${AROUND.toFixed(2)}`;
}

/** Paint `el` as `ring` (run-ring.mjs runRing / groupRing). It owns `el.className`. Nothing to paint leaves it alone. */
export function paintStatusRing(el, ring) {
  if (!el || !ring || !DRAW[ring.form]) return;
  el.className = `status-ring is-${ring.form}${ring.pulse ? ' is-pulse' : ''}`;
  if (el.dataset.form !== ring.form) {
    el.dataset.form = ring.form;
    el.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">${DRAW[ring.form]}</svg>`;
  }
  const arc = el.querySelector('.ring-arc');
  if (arc) {
    arc.setAttribute('stroke-dasharray', ringDash(ring.fraction));
    // An arc of no length is its round end alone, a dot at the top: a working run keeps it (it has begun), a paused or
    // stopped one with nothing known to be finished draws the empty track.
    if (!(ring.fraction > 0) && ring.form !== 'working') arc.setAttribute('visibility', 'hidden');
    else arc.removeAttribute('visibility');
  }
  // No word beside the ring says how far the run is: the ring names itself.
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', ring.label);
  el.title = ring.label;
}

/** A new ring for a model. */
export function renderStatusRing(doc, ring) {
  const el = doc.createElement('span');
  paintStatusRing(el, ring);
  return el;
}
