// tools/kit/css-rules.mjs — every style rule of a stylesheet as { sel, body, line, media }. Comments are blanked
// with their newlines kept, so `line` is the real line; @media/@container wrappers are walked through (their heads,
// joined, are `media`), @keyframes are skipped. Shared by the design-language tests and the look checks
// (test/helpers/css-rules.mjs re-exports it). With `{ strict: true }` a style rule nested in a style rule throws:
// this reader cannot see native CSS nesting, and a silent skip would hide look properties from the checks.
export function cssRules(text, { strict = false, file = 'stylesheet' } = {}) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const out = []; const stack = []; let start = 0; let line = 1;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '\n') line += 1;
    else if (ch === '{') {
      const head = src.slice(start, i).trim();
      if (strict && head && !head.startsWith('@') && stack.some((s) => !s.head.startsWith('@'))) {
        throw new Error(`${file}:${line}: nested style rule "${head.slice(0, 60)}": the look checks cannot read native CSS nesting`);
      }
      stack.push({ head, at: i + 1, line }); start = i + 1;
    } else if (ch === '}') {
      const open = stack.pop();
      const inKeyframes = stack.some((s) => /^@(-webkit-)?keyframes/.test(s.head));
      if (open && !open.head.startsWith('@') && !inKeyframes) {
        out.push({ sel: open.head.replace(/\s+/g, ' '), body: src.slice(open.at, i), line: open.line, media: stack.map((s) => s.head).join(' ') });
      }
      start = i + 1;
    } else if (ch === ';' && (!stack.length || stack.at(-1).head.startsWith('@'))) start = i + 1;
  }
  return out;
}
