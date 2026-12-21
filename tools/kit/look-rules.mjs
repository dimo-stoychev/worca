// tools/kit/look-rules.mjs — the look checks: feature CSS may place a library component, it may not change how it
// looks. Pure: stylesheets and scripts come in as { file, text }; nothing is read from disk here. The rules are
// listed in docs/design-system.md › The rule; the numbers below are the numbers of that list.
import { COMPONENTS } from './registry.mjs';
import { libraryClasses } from './describe.mjs';
import { cssRules } from './css-rules.mjs';

// ---- properties --------------------------------------------------------------------------------------------------
/** Look properties, on every component. Any number of name parts (`font-variant-numeric`, `border-top-left-radius`). */
export const LOOK = /^(?:border(?:-[a-z]+)*|background(?:-[a-z]+)*|color|font(?:-[a-z]+)*|box-shadow|letter-spacing|text-transform|line-height|outline(?:-[a-z]+)*|all)$/;
/** Box and state looks: only on a control, a field or a chip (D4), where size and hover/disabled drawing live. */
export const BOX = /^(?:height|min-height|block-size|min-block-size|padding(?:-[a-z]+)*|opacity|filter|text-decoration(?:-[a-z]+)*)$/;
const BOXED_KINDS = new Set(['control', 'field', 'chip']);
const countsOn = (prop, kind) => LOOK.test(prop) || (BOX.test(prop) && BOXED_KINDS.has(kind));
const TOKEN = /^--(?:r|h)-/;

/** Library files: tokens, the element reset and the design-system folder. Every other part is feature CSS. */
export const isLibraryFile = (file) => /^ui\/public\/(?:design-system\/[^/]+\.css|shell\/self-hosted\.css)$/.test(file);

// ---- selectors ---------------------------------------------------------------------------------------------------
const NATIVE = new Set(['button', 'select', 'textarea', 'input']);
const BARE = new Set(['svg', 'span', '*']);
/** Rule 5: state and utility words never make a class local, and a compound of only these is a weak subject. */
const SHARED = /^(?:is-.+|has-.+|on|active|open|sel|hidden|mono|muted|ok|bad|err|warn)$/;
const NAMED_WORDS = new Set(['btn', 'button', 'badge', 'pill', 'chip']);

/** Split at top-level commas: commas in :is(…), [attr="a,b"] and strings stay. */
export function splitList(text) {
  const out = []; let depth = 0; let quote = null; let cur = '';
  for (const ch of text) {
    if (quote) { if (ch === quote) quote = null; } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0 && !quote) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean).map((s) => s.replace(/\s+/g, ' '));
}

/** Index of the `)` that closes the `(` at `open`. */
function closeParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') { depth -= 1; if (depth === 0) return i; }
  }
  return text.length - 1;
}

/** Rule 2: `:not()`, `:has()` and every functional pseudo but `:is()` / `:where()` are ignored (their arguments cut out). */
function dropFunctional(sel) {
  let out = ''; let i = 0;
  while (i < sel.length) {
    const m = /^::?([a-z-]+)\(/.exec(sel.slice(i));
    if (m && sel[i - 1] !== '[' && !/^(?:is|where)$/.test(m[1])) { i = closeParen(sel, i + m[0].length - 1) + 1; continue; }
    if (m) { out += m[0]; i += m[0].length; continue; }
    out += sel[i]; i += 1;
  }
  return out;
}

/** `:is(a, b) c` → `a c`, `b c`; nested ones expand too. Capped, so a pathological selector cannot blow up. */
function expandIs(sel, budget = { n: 64 }) {
  const m = /:(?:is|where)\(/.exec(sel);
  if (!m) return [sel];
  const open = m.index + m[0].length - 1; const close = closeParen(sel, open);
  const before = sel.slice(0, m.index); const after = sel.slice(close + 1);
  const out = [];
  for (const alt of splitList(sel.slice(open + 1, close))) {
    for (const piece of expandIs(before + alt + after, budget)) { if (budget.n-- > 0) out.push(piece); }
  }
  return out;
}

/** The compounds of one complex selector, left to right, with attributes kept and states and pseudo-elements cut. */
function compoundsOf(sel) {
  const parts = []; let cur = ''; let attr = 0;
  const flush = () => { if (cur) parts.push(cur); cur = ''; };
  for (const ch of sel) {
    if (ch === '[') attr += 1;
    if (ch === ']') attr -= 1;
    if (!attr && (ch === ' ' || ch === '>' || ch === '+' || ch === '~')) flush(); else cur += ch;
  }
  flush();
  return parts.map((c) => c.replace(/\[[^\]]*\]|::?[a-z-]+/g, (m) => (m[0] === '[' ? m : '')));
}

/**
 * Rule 2: a class attribute selector names classes too. `[class~="btn"]` is `.btn`; a part match (`*=`, `^=`, `$=`,
 * `|=`) or a whole-value match names every library class it can match. Returns the class names.
 */
export function attrClasses(attrs, lib = null) {
  const out = [];
  for (const a of attrs) {
    const m = /^\[\s*class\s*([~*^$|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*(?:[is]\s*)?\]$/.exec(a);
    if (!m) continue;
    const op = m[1]; const v = m[2] ?? m[3] ?? m[4] ?? '';
    if (op === '~=') { if (/^[\w-]+$/.test(v)) out.push(v); continue; }
    if (op === '=') { out.push(...v.split(/\s+/).filter((c) => /^[\w-]+$/.test(c))); continue; }
    if (!lib || !v) continue;
    const hit = (c) => (op === '*=' ? c.includes(v) : op === '^=' ? c.startsWith(v) : op === '$=' ? c.endsWith(v) : c === v || c.startsWith(`${v}-`));
    for (const c of lib.keys()) if (hit(c)) out.push(c);
  }
  return out;
}

/** `{ tag, id, classes, attrs }` of a compound. */
function parse(compound) {
  const attrs = [...compound.matchAll(/\[[^\]]*\]/g)].map((m) => m[0]);
  const bare = compound.replace(/\[[^\]]*\]/g, '');
  const tag = /^(\*|[a-zA-Z][\w-]*)/.exec(bare)?.[1] ?? '';
  return { tag, id: /#[\w-]+/.test(bare), classes: [...bare.matchAll(/\.([\w-]+)/g)].map((m) => m[1]), attrs };
}

/** Rule 2: a compound of only shared state words, or a bare svg, span or `*` (or nothing), is weak. */
function weak(compound) {
  const p = parse(compound);
  if (!compound) return true;
  if (!p.id && !p.attrs.length && !p.classes.length) return BARE.has(p.tag);
  return !p.id && !p.attrs.length && (p.tag === '' || p.tag === '*') && p.classes.every((c) => SHARED.test(c));
}

/**
 * `[{ compound, standIn, left }]` for a selector or selector list: the last compound of each expansion, and, when it is
 * weak, the compound to its left too (`standIn: true`). `left` is every compound before the subject.
 */
export function subjectDetails(selector) {
  const out = []; const seen = new Map();
  for (const item of splitList(selector)) {
    for (const flat of expandIs(dropFunctional(item))) {
      const parts = compoundsOf(flat);
      if (!parts.length) continue;
      const last = parts.at(-1);
      const push = (compound, standIn, left) => {
        const key = `${standIn}|${compound}`;
        if (seen.has(key)) seen.get(key).left.push(...left);
        else { const d = { compound: compound || '*', standIn, left: [...left] }; seen.set(key, d); out.push(d); }
      };
      push(last, false, parts.slice(0, -1));
      if (weak(last) && parts.length > 1) push(parts.at(-2), true, parts.slice(0, -2));
    }
  }
  return out;
}

/** The compounds a selector styles (rule 2), as strings. */
export const subjects = (selector) => subjectDetails(selector).map((d) => d.compound);

// ---- reading markup ----------------------------------------------------------------------------------------------
const CONTROL_TAGS = new Set(['button', 'select', 'textarea', 'input', 'summary']);
const CONTROL_ROLES = new Set(['button', 'tab', 'option', 'switch', 'menuitem']);
/** Elements that are not controls but can be drawn as one: a class on them counts only when its rule draws a button (rule 7). */
const LINK_TAGS = new Set(['a', 'label']);
const TAGS = new Set(('a abbr article aside b blockquote button canvas caption code dd details dialog div dl dt em fieldset figure footer form ' +
  'h1 h2 h3 h4 h5 h6 header hr i iframe img input kbd label legend li main mark nav ol optgroup option p pre progress section select small span ' +
  'strong sub summary sup svg table tbody td textarea tfoot th thead time tr u ul').split(' '));

/** Whole-line comments only: a `/*` inside a string must not blank live code. Newlines stay, so lines still count. */
const blankComments = (text) => text.split('\n').map((l) => (/^\s*(?:\/\/|\/\*|\*)/.test(l) ? '' : l)).join('\n');

/** The string starting at the quote at `i`: `{ body, end }`, or null when it is not one (a newline ends '…' and "…"). */
function stringAt(text, i) {
  const q = text[i];
  for (let j = i + 1; j < text.length && j < i + 2000; j += 1) {
    const ch = text[j];
    if (ch === '\\') j += 1;
    else if (q === '`' && ch === '$' && text[j + 1] === '{') {
      let depth = 0;
      for (j += 1; j < text.length; j += 1) { if (text[j] === '{') depth += 1; else if (text[j] === '}') { depth -= 1; if (!depth) break; } }
    } else if (ch === q) return { body: text.slice(i + 1, j), end: j + 1 };
    else if (ch === '\n' && q !== '`') return null;
    else if (q === '`' && j - i > 400) return null; // a stray backtick (comment, regex) must not swallow the file
  }
  return null;
}

/** String literals of the expression that starts at `from`, up to its end (a `,` or `;` at depth 0, or an unmatched closer). */
function literalsFrom(text, from, { topOnly = false, commas = false, multiline = false } = {}) {
  const out = []; let depth = 0;
  for (let j = from; j < text.length && j < from + 1500;) {
    const ch = text[j];
    if (ch === '\n' && depth === 0 && !multiline) break; // an expression in a class context ends with its line
    if (ch === '"' || ch === "'" || ch === '`') {
      const s = stringAt(text, j);
      if (s) { if (!topOnly || depth === 0) out.push(s.body); j = s.end; continue; }
    } else if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') { if (depth === 0) break; depth -= 1; } else if (depth === 0 && (ch === ';' || (ch === ',' && !commas))) break;
    j += 1;
  }
  return out;
}

/** The top-level arguments of the call whose `(` is at `open`. */
function argsOf(text, open) {
  const args = []; let depth = 0; let cur = '';
  for (let j = open + 1; j < text.length && j < open + 4000;) {
    const ch = text[j];
    if (ch === '"' || ch === "'" || ch === '`') {
      const s = stringAt(text, j);
      if (s) { cur += text.slice(j, s.end); j = s.end; continue; }
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') { if (depth === 0) { args.push(cur.trim()); return args; } depth -= 1; } else if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; j += 1; continue; }
    cur += ch; j += 1;
  }
  return args;
}

/** The bodies of the string literals in an expression: `x ? 'a b' : "c"` → `a b`, `c`. */
const quoted = (expr) => [...expr.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);
/** A template's `${…}` keeps its string literals only: an identifier in it (`on`, `node`) is not a class. */
const dropExpressions = (raw) => {
  let out = raw;
  for (let i = 0; i < 3; i += 1) out = out.replace(/\$\{[^{}]*\}/g, (m) => ` ${quoted(m).join(' ')} `);
  return out.replace(/\$\{/g, ' ');
};
/** Class names in a raw literal: anything that is not a name is dropped. */
const tokensOf = (raw) => dropExpressions(raw).replace(/[^\w\s-]/g, ' ').split(/\s+/).filter((t) => /^[A-Za-z_][\w-]*$/.test(t));
/** A wrapper parameter that holds class names. */
const CLASS_PARAM = /^(?:cls|klass|className|classes|extra|kind|variant|tone|cl)$/;
const CLASS_KEY = /(?:className|\bclass|\bcls)\s*:\s*/g;

/** The class strings an options object (`{ className: '…', class: '…', cls: '…' }`) holds. */
function objectClasses(objText) {
  const out = []; CLASS_KEY.lastIndex = 0;
  for (let m = CLASS_KEY.exec(objText); m; m = CLASS_KEY.exec(objText)) out.push(...literalsFrom(objText, m.index + m[0].length).flatMap(tokensOf));
  return out;
}

/**
 * A class name held in a string constant of the same file (`const GO = 'btn go'`) is written in where a class context
 * names the constant: `className = GO`, `class: GO`, `cls: GO`, `classList.add(GO)`. The rest of the reader then sees a literal.
 */
function withConstants(text) {
  const consts = new Map();
  for (const c of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(['"])([\w -]*)\2\s*[;,\n]/g)) consts.set(c[1], c[3]);
  if (!consts.size) return text;
  const lit = (name, whole) => (consts.has(name) ? `'${consts.get(name)}'` : whole);
  return text
    .replace(/(\b(?:className|class|cls)\s*(?::|=(?!=))\s*)([A-Za-z_$][\w$]*)(?=\s*[,;})\n])/g, (m, head, name) => head + lit(name, name))
    .replace(/(\bclassList\.(?:add|toggle|replace)\(\s*)([A-Za-z_$][\w$]*)(?=\s*[,)])/g, (m, head, name) => head + lit(name, name));
}

/**
 * Every class string of one script or page, as `{ tokens, tag }`; `tag` is the control the string sits on, if any.
 * Class contexts only: `class="…"`, `className`, `class:`, `cls:`, `classList.add/toggle`, `setAttribute('class', …)`,
 * a string argument after a tag name, `createElement('button')` with its class, and local btn(…) / button(…) wrappers.
 */
export function classStrings(source) {
  const text = withConstants(blankComments(source)); const out = [];
  const add = (tokens, tag = null) => { if (tokens.length) out.push({ tokens, tag }); };

  // Markup in a page or a template string: <tag … class="…" … role="…">.
  // A `${…}` keeps its inner literals as words; its quotes would end the attribute early.
  const flat = text.replace(/\\(["'])/g, '$1').replace(/\$\{[^{}\n]{0,200}\}/g, (m) => ` ${quoted(m).join(' ')} `);
  for (const m of flat.matchAll(/<([a-zA-Z][\w-]*)((?:[^<>"'`]|"[^"]*"|'[^']*')*)>/g)) {
    const attrs = m[2]; const cls = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrs);
    if (!cls) continue;
    const role = /\brole\s*=\s*["']([a-z]+)["']/.exec(attrs)?.[1];
    const low = m[1].toLowerCase();
    const tag = CONTROL_TAGS.has(low) ? low : (role && CONTROL_ROLES.has(role) ? `role:${role}` : (LINK_TAGS.has(low) ? low : null));
    add(tokensOf(cls[1] ?? cls[2]), tag);
  }
  // className = …, class: …, cls: …
  for (const m of text.matchAll(/(?:\bclassName|\bclass(?!\s*=\s*["'])|\bcls)\s*(?::|=(?!=))\s*/g)) add(literalsFrom(text, m.index + m[0].length).flatMap(tokensOf));
  for (const m of text.matchAll(/\bclassList\.(?:add|toggle|replace)\(/g)) add(literalsFrom(text, m.index + m[0].length, { commas: true, multiline: true }).flatMap(tokensOf));
  for (const m of text.matchAll(/\bsetAttribute\(\s*['"]class['"]\s*,\s*/g)) add(literalsFrom(text, m.index + m[0].length).flatMap(tokensOf));

  // A call whose first or second argument is a tag name: h('div', 'cls'), make(doc, 'button', { className }).
  for (const m of text.matchAll(/([\w$.]+)\s*\(/g)) {
    if (/createElement(?:NS)?$/.test(m[1])) continue;
    const args = argsOf(text, m.index + m[0].length - 1);
    const lit = (a) => /^(['"])([a-z][a-z0-9]*)\1$/.exec(a ?? '')?.[2];
    const at = TAGS.has(lit(args[0])) ? 0 : (TAGS.has(lit(args[1])) ? 1 : -1);
    if (at < 0) continue;
    const tag = lit(args[at]); const control = CONTROL_TAGS.has(tag) || LINK_TAGS.has(tag) ? tag : null;
    const arg = args[at + 1] ?? '';
    const ternary = /\?(?![.?])/.test(arg.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, ''));
    if (/^['"`]/.test(arg) || ternary) add(literalsFrom(arg, 0, { topOnly: true, multiline: true }).flatMap(tokensOf), control);
    for (const a of args.slice(at + 1)) if (a.startsWith('{')) add(objectClasses(a), control);
  }

  // doc.createElement('button') and its class, within 8 lines on the same variable or inside Object.assign.
  for (const m of text.matchAll(/([\w$.]*createElement\(\s*(['"])(button|select|textarea|input|summary)\2\s*\))/g)) {
    const tag = m[3]; const before = text.slice(Math.max(0, m.index - 60), m.index); const end = m.index + m[0].length;
    if (/Object\.assign\(\s*$/.test(before)) {
      const obj = /^\s*,\s*\{/.exec(text.slice(end));
      if (obj) { const open = end + obj[0].length - 1; let depth = 0; let k = open;
        for (; k < text.length; k += 1) { if (text[k] === '{') depth += 1; else if (text[k] === '}') { depth -= 1; if (!depth) break; } }
        add(objectClasses(text.slice(open, k + 1)), tag); }
      continue;
    }
    const v = /(?:(?:const|let|var)\s+)?([\w$]+)\s*=\s*$/.exec(before)?.[1];
    if (!v) continue;
    const near = text.split('\n').slice(text.slice(0, end).split('\n').length - 1, text.slice(0, end).split('\n').length + 8).join('\n');
    const name = v.replace(/\$/g, '\\$');
    for (const c of near.matchAll(new RegExp(`\\b${name}\\.className\\s*=(?!=)\\s*`, 'g'))) add(literalsFrom(near, c.index + c[0].length).flatMap(tokensOf), tag);
    for (const c of near.matchAll(new RegExp(`\\b${name}\\.classList\\.add\\(`, 'g'))) add(literalsFrom(near, c.index + c[0].length, { commas: true, multiline: true }).flatMap(tokensOf), tag);
    for (const c of near.matchAll(new RegExp(`\\b${name}\\.setAttribute\\(\\s*['"]class['"]\\s*,\\s*`, 'g'))) add(literalsFrom(near, c.index + c[0].length).flatMap(tokensOf), tag);
  }

  // A local btn(…) / button(…) wrapper: only its class parameters are read, never the label or the title. The parameters
  // come from the definition in the same file (`cls`, `className`, …); a wrapper defined elsewhere gets its first
  // argument that reads as a class list (lower-case names only).
  const classParams = new Set(); let defined = false;
  for (const d of text.matchAll(/(?:function\s+(?:btn|button)\s*\(([^)]*)\)|(?:const|let|var)\s+(?:btn|button)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>)/g)) {
    defined = true;
    (d[1] ?? d[2]).split(',').forEach((param, i) => { if (CLASS_PARAM.test(param.trim().split(/[\s=]/)[0])) classParams.add(i); });
  }
  for (const m of text.matchAll(/(?<![\w$.])(?:btn|button)\s*\(/g)) {
    const args = argsOf(text, m.index + m[0].length - 1);
    const classLike = (a) => /^(['"`])[a-z][\w$\-{}]*(?: +[a-z][\w$\-{}]*)*\1$/.test(a) || /^['"`][a-z][^'"`]*\$\{/.test(a);
    const plain = (a) => /^(['"])[^'"]*\1$/.test(a);   // a file can define btn() more than once: a plain string that is not a class list is a label
    const picked = defined ? args.filter((a, i) => classParams.has(i) && (!plain(a) || classLike(a))) : [args.find(classLike)].filter(Boolean);
    const tokens = picked.flatMap((a) => (a.startsWith('{') ? objectClasses(a) : literalsFrom(a, 0, { topOnly: true, multiline: true }).flatMap(tokensOf))).filter((t) => /^[a-z]/.test(t));
    add(tokens, 'button');
  }
  return out;
}

const KIND_OF = (components) => new Map(components.map((c) => [c.id, c.kind]));

/**
 * What the scripts and pages say about classes: `beside` (class → files where it shares a class string with a library
 * control, field or chip class), `control` (class → files where it sits on a control), plus `libOf` (class → the library
 * classes it sits beside) and `controlTag` (class → the controls' tags), which the messages use.
 */
export function markupIndex(files, components = COMPONENTS) {
  const lib = libraryClasses(components); const kinds = KIND_OF(components);
  const triggers = (t) => { const i = lib.get(t); return i && !i.scoped && BOXED_KINDS.has(kinds.get(i.component)); };
  const beside = new Map(); const control = new Map(); const libOf = new Map(); const controlTag = new Map(); const link = new Map();
  const put = (map, key, value) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(value); };
  for (const { file, text } of files) {
    for (const { tokens, tag } of classStrings(text)) {
      const trig = tokens.filter(triggers);
      for (const t of tokens) {
        if (lib.has(t)) continue;
        if (trig.length) { put(beside, t, file); for (const l of trig) put(libOf, t, l); }
        if (tag && LINK_TAGS.has(tag)) put(link, t, file);
        else if (tag) { put(control, t, file); put(controlTag, t, tag); }
      }
    }
  }
  return { beside, control, libOf, controlTag, link };
}

// ---- inline styles -----------------------------------------------------------------------------------------------
/** Paint properties: an inline style may size or place an element (a computed height, an icon's px), never paint it. */
const PAINT = /^(?:background(?:-[a-z]+)*|color|border(?:-[a-z]+)*|font(?:-[a-z]+)*|box-shadow|letter-spacing|text-transform|outline(?:-[a-z]+)*)$/;
const camelToKebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Rule 8: paint set in an inline style, in markup (`style="…"`, `style: '…'`) or in script (`el.style.color = …`,
 * `style.setProperty('color', …)`, `style.cssText = …`). `[{ file, selector: 'inline style', property, value, rule }]`.
 */
export function inlineLooks(files) {
  const out = [];
  // Only a fixed value: a colour that comes from data (a chart series, a user's pick) is content, not a look.
  const push = (file, property, value) => { if (PAINT.test(property) && !/^background-(?:position|size|repeat|image)/.test(property) && !/\$\{|…/.test(value)) out.push({ file, selector: 'inline style', property, value: normValue(value), rule: 'inline', className: 'style', line: 0 }); };
  const decl = (file, body) => { for (const [p, v] of declarations(body.replace(/\$\{[^}]*\}/g, '…'))) push(file, p, v); };
  for (const { file, text } of files) {
    const src = blankComments(text);
    for (const m of src.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) decl(file, m[1] ?? m[2]);
    for (const m of src.matchAll(/\bstyle\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) decl(file, m[2]);
    for (const m of src.matchAll(/\.style\.cssText\s*(?:\+)?=\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) decl(file, m[2]);
    const fixed = (v) => /^(['"`])([^'"`$]*)\1$/.exec(v.trim())?.[2] ?? null;
    for (const m of src.matchAll(/\.style\.([a-zA-Z]+)\s*=(?!=)\s*([^;\n]+)/g)) { const v = fixed(m[2]); if (v != null) push(file, camelToKebab(m[1]), v); }
    for (const m of src.matchAll(/\.style\.setProperty\(\s*['"]([a-z-]+)['"]\s*,\s*((['"`])[^'"`\n]*\3|[^,)\n]+)/g)) { const v = fixed(m[2]); if (v != null) push(file, m[1], v); }
  }
  const seen = new Set();
  return out.filter((o) => { const k = debtKey(o); if (seen.has(k)) return false; seen.add(k); return true; });
}

// ---- finding offenders -------------------------------------------------------------------------------------------
const byElement = (components, tag) => components.find((c) => c.elements.includes(tag)) ?? null;
const bySuffix = (components, word) => components.find((c) => c.id === (word === 'btn' || word === 'button' ? 'button' : 'badge')) ?? null;

/** Rules 3 to 5 for one compound: what it is a look on, or null. */
function judge({ compound, standIn, left = [] }, ctx) {
  const { lib, byId, markup, components } = ctx;
  const p = parse(compound);
  p.classes = [...new Set([...p.classes, ...attrClasses(p.attrs, lib)])];
  const baseOf = (component, classes) => classes.some((o) => { const j = lib.get(o); return j && !j.scoped && j.component === component; });
  const leftClasses = left.flatMap((l) => parse(l).classes);
  const own = p.classes.find((c) => {
    const i = lib.get(c);
    return i && (!i.scoped || baseOf(i.component, p.classes) || (i.role === 'part' && baseOf(i.component, leftClasses)));
  });
  if (own) { const c = byId.get(lib.get(own).component); return !standIn || BOXED_KINDS.has(c.kind) ? { rule: 'outside', component: c, className: own } : null; }
  if (standIn) return null;
  if (NATIVE.has(p.tag)) { const c = byElement(components, p.tag); return { rule: 'outside', component: c, className: p.tag }; }
  for (const c of p.classes) {
    if (SHARED.test(c) || lib.has(c)) continue;
    if (markup.beside.has(c)) { const l = [...(markup.libOf.get(c) ?? [])][0]; return { rule: 'beside', component: byId.get(lib.get(l)?.component) ?? null, className: c }; }
    if (markup.control.has(c)) { const tag = [...(markup.controlTag.get(c) ?? [])][0] ?? 'button'; return { rule: 'control', component: byElement(components, tag) ?? byId.get('button') ?? null, className: c }; }
    const word = c.split('-').at(-1);
    if (NAMED_WORDS.has(word)) return { rule: 'named', component: bySuffix(components, word), className: c };
    if (ctx.box && markup.link?.has(c)) return { rule: 'link', component: byId.get('button') ?? null, className: c };
  }
  return null;
}

/** `[[property, value]]` of a rule body: split at `;` outside parentheses and strings. */
export function declarations(body) {
  const out = []; let depth = 0; let quote = null; let cur = '';
  const done = () => { const i = cur.indexOf(':'); if (i > 0) out.push([cur.slice(0, i).trim().toLowerCase(), cur.slice(i + 1).trim()]); cur = ''; };
  for (const ch of body) {
    if (quote) { if (ch === quote) quote = null; } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (ch === ';' && depth === 0 && !quote) done(); else cur += ch;
  }
  done();
  return out.filter(([name]) => /^-{0,2}[a-z][\w-]*$/.test(name));
}

export const entryKey = (o) => `${o.file} | ${o.selector} | ${o.property}`;
/** The list's key: the entry with its value, so a listed rule whose value changes is a new entry (the list freezes values). */
export const debtKey = (o) => `${entryKey(o)}: ${o.value}`;
const normValue = (v) => String(v).replace(/\s+/g, ' ').trim();

const EMPTY_PAINT = /^(?:none|transparent|0|0px|inherit|initial|unset|currentcolor)$/i;
const px = (v) => { const m = /^(-?[\d.]+)px$/.exec(v); return m ? Number(m[1]) : (v === '0' ? 0 : null); };
/** The four sides of a padding shorthand, in px (null for a side that is not a px length). */
const sides = (v) => { const s = normValue(v).split(' ').map(px); const [a, b = a, c = a, d = b] = s; return [a, b, c, d]; };
/**
 * Rule 7: a rule draws a button when it gives a control's shape: a fixed control height (24 to 44px; or such a min-height
 * with no vertical padding), padding at the sides, a fill or a whole edge, and a corner. A link (`<a>`, `<label>`) whose
 * class does that is a button drawn by hand. Rows and option cards (their height comes from vertical padding) are not.
 */
export function drawsBox(decls) {
  const d = new Map(decls.map(([p, v]) => [p, normValue(v)]));
  const fill = ['background', 'background-color'].some((p) => d.has(p) && !EMPTY_PAINT.test(d.get(p).split(' ')[0]));
  const edge = d.has('border') && !/^(?:none|0)\b/.test(d.get('border'));
  const corner = d.has('border-radius') && !/^0(?:px)?$/.test(d.get('border-radius'));
  const pad = d.has('padding') ? sides(d.get('padding')) : [px(d.get('padding-top') ?? '0'), px(d.get('padding-inline') ?? d.get('padding-right') ?? '0'), px(d.get('padding-bottom') ?? '0'), px(d.get('padding-inline') ?? d.get('padding-left') ?? '0')];
  const inControl = (v) => v != null && v >= 24 && v <= 44;
  const tall = inControl(px(d.get('height') ?? '')) || (inControl(px(d.get('min-height') ?? '')) && !pad[0] && !pad[2]);
  return tall && (pad[1] > 0 || pad[3] > 0) && (fill || edge) && corner;
}

/**
 * Offender = { file, selector, property, rule, component?, className, line }. `outside` holds a look set on a library
 * class (or a bare native control); `local` holds a look set on a class that draws its own control, field or chip, and
 * a redefined `--r-*` / `--h-*` token. Library files are not read. A permanent exception removes its entries.
 */
export function findOffenders({ sheets, markup, components = COMPONENTS, exceptions = [] }) {
  const ctx = { lib: libraryClasses(components), byId: new Map(components.map((c) => [c.id, c])), markup, components };
  const found = new Map(); const usedExceptions = new Set();
  for (const sheet of sheets) {
    if (isLibraryFile(sheet.file)) continue;
    for (const r of cssRules(sheet.text, { strict: true, file: sheet.file })) {
      const decls = declarations(r.body);
      ctx.box = drawsBox(decls);
      for (const selector of splitList(r.sel)) {
        const verdict = subjectDetails(selector).map((d) => judge(d, ctx)).filter(Boolean);
        for (const [property, rawValue] of decls) {
          let hit = null;
          if (TOKEN.test(property)) hit = { rule: 'token', component: null, className: property };
          else hit = verdict.find((v) => countsOn(property, v.component?.kind ?? 'control')) ?? null;
          if (!hit) continue;
          const o = { file: sheet.file, selector, property, value: normValue(rawValue), rule: hit.rule, className: hit.className, line: r.line, ...(hit.component ? { component: hit.component.id } : {}) };
          const key = debtKey(o);
          if (found.has(key)) continue;
          const ex = exceptions.findIndex((e) => e.file === o.file && e.selector.replace(/\s+/g, ' ') === selector && e.properties.includes(property));
          if (ex >= 0) { usedExceptions.add(ex); continue; }
          found.set(key, o);
        }
      }
    }
  }
  const all = [...found.values()];
  return { outside: all.filter((o) => o.rule === 'outside'), local: all.filter((o) => o.rule !== 'outside'), usedExceptions };
}

// ---- messages ----------------------------------------------------------------------------------------------------
const RULE_DOC = 'docs/design-system.md › The rule';
const ownerFile = (c) => `ui/public/${c.css.find((f) => f.startsWith('design-system/')) ?? c.css[0]}`;
const choices = (c) => [...c.sizes, ...c.variants, ...c.shapes, ...c.tones].map((e) => e.class).filter(Boolean);

function advice(o, components) {
  const c = components.find((x) => x.id === o.component);
  if (o.rule === 'token') return `${o.className} is a library token. Feature CSS may not redefine it: use a size or shape the component has, or change the token in ui/public/shell/self-hosted.css. See ${RULE_DOC}.`;
  if (!c) return `.${o.className} draws its own control. Use a library component. See ${RULE_DOC}.`;
  const add = `add a named variant to\n      ${ownerFile(c)} and tools/kit/registry.mjs. See ${RULE_DOC}.`;
  if (o.rule === 'outside') {
    const list = choices(c);
    const label = /^[a-z]+$/.test(o.className) && NATIVE.has(o.className) ? `<${o.className}>` : `.${o.className}`;
    return `${label} is ${c.name}. ${list.length ? `Use a variant or size it has (${list.slice(0, 3).join(', ')}, …), or ` : 'Use it as it is, or '}${add}`;
  }
  return `\`.${o.className}\` draws its own ${c.name.toLowerCase()}. Use ${c.name} (\`.${c.base[0]}\`) and keep \`.${o.className}\` for layout, or ${add}`;
}

/** The failure text for new offenders, grouped by file and selector, with one line of advice for each. */
export function explain(list, components = COMPONENTS) {
  const lines = ['New look on a library component in feature CSS.'];
  const files = [...new Set(list.map((o) => o.file))].sort();
  for (const file of files) {
    lines.push(`  ${file}`);
    const mine = list.filter((o) => o.file === file);
    for (const selector of [...new Set(mine.map((o) => o.selector))].sort()) {
      const sel = mine.filter((o) => o.selector === selector);
      lines.push(`    ${selector} { ${sel.map((o) => o.property).sort().join(', ')} }`, `      ${advice(sel[0], components)}`);
    }
  }
  return lines.join('\n');
}
