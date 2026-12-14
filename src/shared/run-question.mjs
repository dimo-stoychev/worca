// src/shared/run-question.mjs — a run's question as its own card in the chat that started the run (plan 06, C5;
// README S21). Which links get one, the step's label, the heading in today's words, the line "You answered" (S12) and
// where an answer leaves the card. No imports: the server and the browser share it.

export const RUN_QUESTION_TYPE = 'run-question';

/** What an answered card reads when someone else (another person, Away mode, a recovery that settled) answered. */
export const ANSWERED_ELSEWHERE = 'Answered elsewhere';

/** What a closed card reads, by the reason its question went away unanswered. */
export const CLOSED_WORDS = Object.freeze({
  paused: 'Not answered: the run was paused.', stopped: 'Not answered: the run was stopped.',
  error: 'Not answered: the run failed.', restart: 'Not answered: Worca restarted while the run waited.',
  other: 'Not answered.' });

/** Whether a run followed through a link of this origin gets its questions as cards: every origin does (chat flow D16;
 *  plan 06 D2 had only a card's Start and a sequence's member). Only those two wake the chat (ui/routes/chat/run-events.mjs
 *  gateOf). Kept as the one place that says so: the server and the chat panel ask it. */
export function runQuestionsAsCards() {
  return true;
}

/** The label of the step that asks: the graph node's, else a step cell's, else the agent, else ''. */
export function runStepLabel(stepper, nodeId, agent = '') {
  const named = (n) => n && n.id === nodeId && typeof n.label === 'string' && n.label;
  if (stepper && nodeId) {
    const nodes = stepper.graph && Array.isArray(stepper.graph.nodes) ? stepper.graph.nodes : [];
    const fromGraph = nodes.find(named);
    if (fromGraph) return fromGraph.label;
    for (const step of Array.isArray(stepper.steps) ? stepper.steps : []) {
      const cell = step && Array.isArray(step.nodes) ? step.nodes.find(named) : null;
      if (cell) return cell.label;
    }
  }
  return typeof agent === 'string' ? agent : '';
}

/** The heading in today's words (the run page's askHeading, without its step-card branch). */
export function runQuestionHeading(pq, step = '') {
  const q = pq || {};
  const who = typeof step === 'string' ? step : '';
  if (q.kind === 'workflow') return 'Review the workflow';
  if (q.kind === 'form') return q.title ? String(q.title) : (who ? `${who} needs your input` : 'Your input is needed');
  const n = Array.isArray(q.questions) ? q.questions.length : (Array.isArray(q.issues) ? q.issues.length : 1);
  if (!who) return n > 1 ? `${n} questions` : 'A question';
  return n > 1 ? `${n} questions from ${who}` : `A question from ${who}`;
}

const clip = (s, max) => {
  const t = String(s ?? '');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const DECISION_WORDS = { approve: 'Approved', reject: 'Rejected', decline: 'Declined', revise: 'Changes asked',
  retry: 'Retry', skip: 'Skipped', stop: 'Stopped' };

/** The text of the line "You answered: {text}" (S12), by the question's kind. */
export function youAnsweredText(pq, payload, step = '') {
  const q = pq || {};
  const p = payload && typeof payload === 'object' ? payload : {};
  const heading = runQuestionHeading(q, step);
  if (q.kind === 'questions' || q.kind === 'clarify') {
    const asked = Array.isArray(q.questions) ? q.questions : [];
    const parts = (Array.isArray(p.answers) ? p.answers : [])
      .filter((a) => a && typeof a.choice === 'string' && a.choice.trim())
      .map((a) => {
        const text = a.question || (asked.find((x) => x && x.id === a.id) || {}).question || '';
        return `${clip(text, 200)} ${clip(a.choice, 120)}`.trim();
      });
    return parts.length ? clip(parts.join(' · '), 400) : `${heading}: sent without answers`;
  }
  if (q.kind === 'form') return `${q.title ? String(q.title) : heading} · sent`;
  if (typeof p.decision === 'string') return `${heading} · ${DECISION_WORDS[p.decision] || p.decision}`;
  return `${heading} · answered`;
}

/** Where a resolution leaves the card: answered by you or elsewhere, or closed with its reason. */
export function questionOutcome(reason, { mine = false } = {}) {
  if (reason === 'answered') return { state: 'answered', by: mine ? 'you' : 'elsewhere' };
  if (reason === 'night-mode' || reason === 'network-back') return { state: 'answered', by: 'elsewhere' };
  if (reason === 'paused' || reason === 'stopped' || reason === 'error') return { state: 'closed', reason };
  return { state: 'closed', reason: 'other' };
}
