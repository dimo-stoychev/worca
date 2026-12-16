// ui/public/ask/gate-card.mjs — the cycle gate's question card: the limit reached, the open issues (or a role-review
// loop's role fold), and its own Accept as is / Run another cycle. Moved out of ui/public/shape/step-card.mjs (plan 08,
// slice 08-2); the old file's renderGateCard sends a Shaper stop to its stop card and everything else here.
import { cardHead, answerSender, errLine, ownButton } from './card-chrome.mjs';
import { buildRoleFold } from './role-fold.mjs';

/** The gate's open issues: severity, title, detail and location per row. */
export function issueList(doc, issues) {
  const list = doc.createElement('ul');
  list.className = 'issues';
  issues.forEach((iss) => {
    const sev = String((iss && iss.severity) || 'suggestion').toLowerCase();
    const li = doc.createElement('li');
    li.className = `issue sev-${sev}`;

    const ihead = doc.createElement('div');
    ihead.className = 'issue-head';
    const sevEl = doc.createElement('span');
    sevEl.className = 'issue-sev';
    sevEl.textContent = sev;
    const titleEl = doc.createElement('span');
    titleEl.className = 'issue-title';
    titleEl.textContent = (iss && iss.title) || '(untitled issue)';
    ihead.append(sevEl, titleEl);
    li.appendChild(ihead);

    if (iss && iss.detail) {
      const det = doc.createElement('div');
      det.className = 'issue-detail';
      det.textContent = iss.detail;
      li.appendChild(det);
    }
    if (iss && iss.location) {
      const loc = doc.createElement('div');
      loc.className = 'issue-loc';
      loc.textContent = iss.location;
      li.appendChild(loc);
    }
    list.appendChild(li);
  });
  return list;
}

/** The gate card's title; `who` is the step label (nodeLabel), '' when unknown. */
export function gateTitle(who = '') {
  return who ? `${who} needs a decision` : 'A decision is needed';
}

/** Gate (cycle limit). deps: { doc, title, chip, wireCopy, tagLevel(el, level), submit }. */
export function renderGateCard(panel, pq, deps) {
  const { doc } = deps;
  const issues = Array.isArray(pq.issues) ? pq.issues : [];
  panel.appendChild(cardHead(doc, deps.title, deps.chip));
  const intro = doc.createElement('div');
  intro.className = 'gate-intro';
  intro.textContent = `This cycle reached its limit${deps.wireCopy || ''}${issues.length ? ' with open issues' : ''}. Run another cycle to keep iterating, or accept the result as is.`;
  deps.tagLevel(intro, 'advanced');
  // Simple mode reads the same decision without the vocabulary (docs/ui-levels.md: a blocking
  // prompt is never hidden, only simplified). Twin elements, so a mode change needs no re-render.
  const plain = doc.createElement('div');
  plain.className = 'gate-intro';
  plain.dataset.maxLevel = 'simple';
  plain.textContent = issues.length
    ? 'The agents reviewed their own work and still see problems. Let them try once more, or carry on with what they have?'
    : 'The agents have used the attempts they are allowed. Let them try once more, or carry on with what they have?';
  panel.append(intro, plain);
  // A role-review loop (the code roles on a Review step): one row per role, whose Show lists the findings, in place of
  // the issue list that would repeat them.
  const fold = pq.roleReviews?.rounds?.length ? buildRoleFold(doc, pq.roleReviews, { sectionFallback: 'Diff', node: pq.nodeId }) : null;
  if (fold) panel.append(fold.line, fold.rows);
  else if (issues.length) panel.appendChild(issueList(doc, issues));
  const err = errLine(doc);
  const send = answerSender(deps, err);
  const foot = doc.createElement('div');
  foot.className = 'qpanel-foot gate-actions';
  foot.append(
    ownButton(doc, 'btn-quiet gate-continue', 'Accept as is', () => send({ decision: 'continue' })),
    ownButton(doc, 'btn-primary gate-another', 'Run another cycle', () => send({ decision: 'another' })));
  panel.append(err, foot);
}
