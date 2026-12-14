// src/shared/task-size.mjs — the size of a task the chat counts before it proposes (chat flow C13, D6). Pure, no
// imports: the validators, the tool child and any reader share one rule. The chat gives four counts; the rule says
// small, medium or large; the person's own word (`person`) is read by the gates, never by the rule.

/** The largest counts a size may carry. */
export const TASK_SIZE_LIMITS = Object.freeze({ parts: 20, areas: 12 });

const UNKNOWNS = ['none', 'some', 'many'];
const RISKS = ['low', 'high'];
const PERSONS = ['plan', 'run'];
const SIZE_KEYS = new Set(['parts', 'areas', 'unknowns', 'risk', 'person']);

const SHAPE_ERROR = `size needs parts (1 to ${TASK_SIZE_LIMITS.parts}), areas (1 to ${TASK_SIZE_LIMITS.areas}), unknowns (none, some, many) and risk (low, high).`;
const PERSON_ERROR = 'size.person is "plan" or "run", and only when the person said so.';

const count = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;

/**
 * A proposal's `size`, checked. A null `person` is no word and is left out.
 * @returns {{ ok: true, size: { parts: number, areas: number, unknowns: string, risk: string, person?: string } } | { ok: false, error: string }}
 */
export function parseTaskSize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: SHAPE_ERROR };
  if (Object.keys(raw).some((k) => !SIZE_KEYS.has(k))) return { ok: false, error: SHAPE_ERROR };
  const { parts, areas, unknowns, risk, person } = raw;
  if (!count(parts, TASK_SIZE_LIMITS.parts) || !count(areas, TASK_SIZE_LIMITS.areas)
    || !UNKNOWNS.includes(unknowns) || !RISKS.includes(risk)) return { ok: false, error: SHAPE_ERROR };
  if (person !== undefined && person !== null && !PERSONS.includes(person)) return { ok: false, error: PERSON_ERROR };
  return { ok: true, size: { parts, areas, unknowns, risk, ...(PERSONS.includes(person) ? { person } : {}) } };
}

/** C13's rule, first match: large, then small, else medium. `size` is a parsed one. */
export function taskSize(size) {
  const { parts, areas, unknowns, risk } = size;
  if (parts >= 3 || (parts >= 2 && areas >= 3) || unknowns === 'many'
    || (risk === 'high' && (parts >= 2 || unknowns === 'some'))) return 'large';
  if (parts === 1 && areas <= 2 && unknowns === 'none' && risk === 'low') return 'small';
  return 'medium';
}

/** The counts in plain words, for the gates' sentences: '4 parts, 5 areas, some open decisions, high risk'. */
export function taskSizeWords(size) {
  const n = (v, one, many) => `${v} ${v === 1 ? one : many}`;
  const open = size.unknowns === 'none' ? 'no' : size.unknowns;
  return `${n(size.parts, 'part', 'parts')}, ${n(size.areas, 'area', 'areas')}, ${open} open decisions, ${size.risk} risk`;
}
