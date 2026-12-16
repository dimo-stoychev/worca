// ui/public/ask/role-fold.mjs — the per-role fold of a role review (#990 slice 3): one check row per role with its
// fixed / disputed / open counts, and a Show over its findings. The plan card and the gate card of a role-review loop
// draw it. Moved out of ui/public/shape/role-rows.mjs (plan 08, slice 08-2); the old file re-exports both functions.
import { roleSummaries, reviewedLine } from '../../../src/shared/review/role-review.mjs';
import { fold, buildCheckFold } from './check-row.mjs';

const el = (doc, tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const button = (doc, cls, text) => { const b = el(doc, 'button', cls, text); b.type = 'button'; return b; };

function statusOf(f) {
  if (f.status === 'fixed') return { cls: ' fixed', text: Number.isFinite(f.fixedIn) ? `fixed in v${f.fixedIn}` : 'fixed' };
  if (f.status === 'disputed') return { cls: ' disputed', text: 'disputed' };
  return { cls: '', text: 'open' };
}

/** A role's findings: a 2px severity chip, the plan section, the one-line fix, its status, and a disputed one's reason. */
export function findingList(doc, findings, sectionFallback) {
  const list = el(doc, 'ul', 'plan-findings'); list.hidden = true;
  for (const f of findings) {
    const s = statusOf(f);
    const li = el(doc, 'li', 'plan-finding');
    li.append(el(doc, 'span', `plan-sev plan-sev-${f.severity}`, f.severity),
      el(doc, 'span', 'plan-finding-section', f.section || sectionFallback),
      el(doc, 'span', 'plan-finding-fix', f.fix || f.title),
      el(doc, 'span', `plan-finding-status${s.cls}`, s.text));
    if (f.status === 'disputed' && f.reason) li.appendChild(el(doc, 'span', 'plan-finding-reason', f.reason));
    list.appendChild(li);
  }
  return list;
}

/** The folded role line (`Reviewed by N roles · K open`) and its rows; null without a review. A row gets `!` when a
 *  critical or major finding is open, and a Show folded over its findings. `node` reads that node's rounds (a code
 *  review's), else the plan's. */
export function buildRoleFold(doc, roleReviews, { sectionFallback = 'Plan', node } = {}) {
  const scope = node === undefined ? {} : { node };
  const roles = roleSummaries(roleReviews, scope);
  if (!roles.length) return null;
  const f = buildCheckFold(doc, { items: roles.map((r) => ({ id: r.key, label: r.text, pass: r.open === 0 })) });
  f.line.classList.add('plan-role-line');
  f.rows.classList.add('plan-roles');
  f.line.querySelector('.plan-fold-text').textContent = reviewedLine(roleReviews, scope);
  [...f.rows.children].forEach((row, i) => {
    const r = roles[i];
    if (r.open) {
      const mark = row.querySelector('.plan-check-mark');
      mark.textContent = '!'; mark.setAttribute('aria-label', 'open issues');
    }
    if (!r.findings.length) return;
    const list = findingList(doc, r.findings, sectionFallback);
    const show = fold(button(doc, 'btn btn-sm plan-check-show', 'Show'), list);
    show.addEventListener('click', (e) => { e.stopPropagation(); show.textContent = list.hidden ? 'Show' : 'Hide'; });
    row.appendChild(show);
    row.after(list);
  });
  return { line: f.line, rows: f.rows };
}
