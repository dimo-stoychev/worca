---
name: linear-regex-fuzz-proof
description: Replacing a backtracking regex (ReDoS, "parsers must be linear") or fuzzing an old parser against a new one: the random generator trap, pumps that really go slo
updated: 2026-12-21T11:13:50.381Z
author: Denislav Prinov
---

Found 2026-12-21 while making the parsers of agent, model and ticket text linear.

**A hand-written generator can loop, so "300,000 random inputs, 0 differences" can mean about 2,500 inputs.**
`seed = (seed * 1103515245 + 12345) & 0x7fffffff` multiplies past 2^53 in JS, loses the low bits, and repeats after about
17,600 draws. Use a `Math.imul` generator (mulberry32) and print, per site, the number of DISTINCT inputs and of distinct
outputs. One distinct output means the call is wrong (an un-awaited promise, a wrong field name), not that the code is equal.

**Pumps that find slow regexes in this repo:**
- `.` does not match U+2028, U+2029 or a lone `\r`, so `\s+(.*)$` on `- <blanks>a\u2028b` is quadratic, and
  `[ \t]+(.+?)[ \t]*$` is cubic (2,000 blanks: 1.8 s). A pump of plain blanks shows 0 ms.
- Most parsers `.trim()` first: put the blanks in the middle, or end the pump on a letter. Otherwise the timing row is
  green on the old code too.

- A line end written `(?:\r\n?|\n)` inside a repeated group is EXPONENTIAL: `\r\n` matches as one step or as two. `Bearer` and 28
  empty CRLF lines froze the redactor for 5 s, 40 for good, while the `\n` row beside it read 0 ms. Write
  `(?:\r\n|\r(?!\n)|\n)`, and give every row about line ends a CRLF twin.

**Where the row goes:** `test/linear-text.test.mjs`, one table over all parsers (CPU time, 1 s). Run a new pump on the
checkpoint's code first: about one in four first tries was green there, so it pinned nothing.

**Rewrites that keep the same matches:**
- a trailing run: `(?<![x])[x]+$`; `\s+$` is `trimEnd()`. Not inside `^[x]+|[x]+$` when the two classes differ: the
  lookbehind sees the leading run just matched. Use two `replace` calls.
- blanks before a capture: `\s+(?!\s)(.*)$`.
- `(.+?)[ \t]*$`: `(.*[^ \t\r\n\u2028\u2029]|.)[ \t]*$`.
- a lazy `open[\s\S]*?close` over text that never closes: cut at `lastIndexOf(close)` first.
- a chain of `(?:__part)+` whose part already admits `_`: drop the group (it was exponential).
