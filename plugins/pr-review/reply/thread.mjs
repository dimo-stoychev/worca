// plugins/pr-review/reply/thread.mjs — reads the "## Review thread" section of a reply run's task
// text. Only unquoted lines can be block headers: every body line is "> "-quoted, so a header
// forged inside a body is part of that body, never a header.
const ROOT_LABEL = 'Worca (an earlier round)';
const MARKER = /<!-- pr-review:issue ([0-9a-f]{12}) -->/;

function section(text) {
  const lines = String(text || '').split(/\r?\n/);
  const at = lines.findIndex((l) => /^## Review thread\b/.test(l));
  if (at < 0) return null;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) if (/^## /.test(lines[i])) { end = i; break; }
  return lines.slice(at + 1, end);
}

export function parseThreadTask(text) {
  const lines = section(text);
  const threadId = lines && lines.map((l) => /^Thread: (\S+)\s*$/.exec(l)).find(Boolean)?.[1];
  if (!lines || !threadId) return { ok: false, reason: 'no review thread in the task' };

  let location = null;
  const loc = lines.map((l) => /^Location: `(.+):(\d+)`\s*$/.exec(l)).find(Boolean);
  if (loc) location = { path: loc[1], line: Number(loc[2]) };

  const blocks = [];
  for (const line of lines) {
    if (line.startsWith('>')) {
      if (blocks.length) blocks[blocks.length - 1].body.push(line.replace(/^> ?/, ''));
      continue;
    }
    const h = /^(.*), ([^,]+):$/.exec(line);
    if (h && !/^(Thread|Location):/.test(line)) blocks.push({ who: h[1], at: h[2], body: [] });
  }
  const bodyOf = (b) => b.body.join('\n').replace(/\s+$/, '');
  if (!blocks.length || blocks[0].who !== ROOT_LABEL) return { ok: false, reason: 'the thread was not started by Worca' };
  const root = bodyOf(blocks[0]);
  const m = MARKER.exec(root);
  if (!m) return { ok: false, reason: 'no pr-review issue in the thread' };
  const answers = blocks.slice(1).map((b) => ({ who: b.who, at: b.at, body: bodyOf(b), trusted: !/untrusted commenter/.test(b.who) }));
  if (!answers.length) return { ok: false, reason: 'no answer after the issue' };
  return { ok: true, threadId, location, root: { body: root }, answers, issueId: m[1] };
}
