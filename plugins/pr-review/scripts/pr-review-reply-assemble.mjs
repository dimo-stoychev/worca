// plugins/pr-review/scripts/pr-review-reply-assemble.mjs — the `prReviewReplyAssemble` script:
// turn the reply agent's verdict into the reply posted in the thread. The template is reply.md from
// the BASE branch (never the pull request's own copy); the text is cleaned like any model text.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBaseFile, DEFAULTS_DIR } from '../gate/criteria.mjs';
import { resolveBase } from './pr-review-gate.mjs';
import { validateReplyTemplate, renderReply, cleanText, DISPOSITION_LINES } from '../reply/template.mjs';

const DISPOSITIONS = Object.keys(DISPOSITION_LINES);

const safeDir = (d) => { const s = String(d || ''); return s && !s.startsWith('/') && !s.startsWith('-') && !s.split('/').includes('..') && !s.includes('\\'); };
const safeFile = (f) => { const s = String(f || ''); return s && !s.includes('/') && !s.includes('\\') && !s.includes('..') && !s.startsWith('-'); };

function latestAgentVerdict(dir) {
  const hits = readdirSync(dir).map((f) => ({ f, m: /^pr-reply-agent-cycle(\d+)\.json$/.exec(f) })).filter((x) => x.m)
    .sort((a, b) => Number(b.m[1]) - Number(a.m[1]));
  if (!hits.length) throw new Error('prReviewReplyAssemble: no reply verdict in the run folder: the workflow must run prReviewReply before assemble');
  return JSON.parse(readFileSync(join(dir, hits[0].f), 'utf8'));
}

function readText(inputs, id) {
  const p = inputs?.[id]?.path;
  if (!p) return '';
  try { return readFileSync(p, 'utf8'); } catch { return ''; }
}

// reply.md from the base branch; the plugin's default when the base, the file or its content is unusable.
function loadTemplate({ ctx, params, taskText }) {
  const defaultText = readFileSync(join(DEFAULTS_DIR, 'reply.md'), 'utf8');
  const fallback = (warning) => ({ text: defaultText, source: 'default', warning });
  const path = `${String(params.criteriaDir).replace(/\/+$/, '')}/${params.template}`;
  let base;
  try {
    base = resolveBase({
      param: '',
      taskText,
      exec: ({ ref }) => spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: ctx.cwd }).status === 0,
    });
  } catch {
    return fallback(`${path}: no base branch could be read from the task; the plugin's default was used`);
  }
  let text;
  try { text = readBaseFile({ cwd: ctx.cwd, base, path }); } catch (err) {
    return fallback(`${path} on ${base} could not be read (${err.message}); the plugin's default was used`);
  }
  if (text === null || text === undefined) return { text: defaultText, source: 'default', warning: '' };
  const v = validateReplyTemplate(text);
  if (!v.ok) return fallback(`${path} on ${base} is not valid (${v.error}); the plugin's default was used`);
  return { text, source: `${path} on ${base}`, warning: '' };
}

export default async function ({ inputs, outputs, params, ctx, log }) {
  const agent = latestAgentVerdict(ctx.pipelineDir);
  const asked = String(agent.disposition ?? '').toLowerCase();
  const disposition = DISPOSITIONS.includes(asked) ? asked : 'kept';
  const raw = [agent.reply, agent.summary].find((v) => typeof v === 'string' && v.trim()) ?? '';
  if (!raw) throw new Error('prReviewReplyAssemble: the reply is empty');
  const reply = cleanText(raw).trim();

  if (!safeDir(params.criteriaDir)) throw new Error('prReviewReplyAssemble: "criteriaDir" must be a folder inside the repository');
  if (!safeFile(params.template)) throw new Error('prReviewReplyAssemble: "template" must be a file name, with no "/" or ".."');

  let issue = {};
  try { issue = JSON.parse(readText(inputs, 'issue') || '{}'); } catch { issue = {}; }
  const title = typeof issue.title === 'string' ? issue.title : '';

  const tpl = loadTemplate({ ctx, params, taskText: readText(inputs, 'task') });
  if (tpl.warning) log('warn', tpl.warning);
  const rendered = renderReply(tpl.text, { reply, disposition: DISPOSITION_LINES[disposition], title }).trim();

  writeFileSync(outputs.reply.path, [
    rendered, '', '## Audit', '',
    `Disposition: ${disposition}`,
    `Reason: ${cleanText(agent.reason ?? '').trim() || '(none given)'}`,
    `Template: ${tpl.source}`,
    ...(tpl.warning ? [`Warning: ${tpl.warning}`] : []), '',
  ].join('\n'), 'utf8');

  const status = params.closeThreads === false ? undefined : { fixed: 'fixed', withdrawn: 'closed' }[disposition];
  const point = {
    severity: typeof issue.severity === 'string' ? issue.severity : 'minor',
    title, detail: typeof issue.detail === 'string' ? issue.detail : '',
    location: typeof issue.location === 'string' ? issue.location : '',
    ...(status ? { status } : {}),
  };
  return { summary: `${disposition}: ${title}`, verdict: { summary: rendered, issues: [point] } };
}
