// ui/public/run-scope-line.mjs — E9 on the run page: every path the run's agents touched outside their checkout, as the
// list the row that needs you opens under Details (run-needs.mjs), grouped by step; a path in another run's folder or
// another session's scratch (the data channel E9 exists for) is marked. Expected paths never reach it (exec-manifest.mjs).

function el(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** The scope's Details list, grouped by step, with its closing note (the row that needs you shows it too). */
export function scopeDetails(doc, scope) {
  const details = doc.createDocumentFragment();
  for (const g of scope.groups) {
    const step = el(doc, 'div', 'run-scope-step');
    step.appendChild(el(doc, 'div', 'run-scope-step-name', g.label));
    const ul = el(doc, 'ul', 'run-scope-paths');
    for (const p of g.paths) {
      const li = el(doc, 'li');
      li.appendChild(el(doc, 'code', 'run-scope-path', p.path));
      if (p.tool) { li.appendChild(doc.createTextNode(' ')); li.appendChild(el(doc, 'span', 'run-scope-tool', p.tool)); }
      if (p.cross) { li.appendChild(doc.createTextNode(' ')); li.appendChild(el(doc, 'span', 'run-scope-x', 'another run or session')); }
      ul.appendChild(li);
    }
    const more = g.count - g.paths.length;
    if (more > 0) ul.appendChild(el(doc, 'li', 'run-scope-more', `and ${more} more`));
    step.appendChild(ul);
    details.appendChild(step);
  }
  details.appendChild(el(doc, 'p', 'run-scope-note',
    'Each step\'s full list, with the paths it was expected to touch, is in executions.ndjson in the run\'s pipeline folder.'));
  return details;
}
