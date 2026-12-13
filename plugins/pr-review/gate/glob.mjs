const MAX_GLOB = 300;

const MAX_ALTERNATIVES = 64;
const MAX_STARS = 8;
const compiled = new Map();

function checkGlob(glob) {
  if (typeof glob !== 'string' || glob.length > MAX_GLOB) throw new TypeError('invalid glob');
  if ((glob.match(/\*+/g) || []).length > MAX_STARS) throw new TypeError('invalid glob');
}

// Expand the first {a,b} group (nesting supported) into plain alternatives.
function expandBraces(glob) {
  const open = glob.indexOf('{');
  if (open === -1) return [glob];
  let depth = 0;
  let close = -1;
  for (let i = open; i < glob.length; i++) {
    if (glob[i] === '{') depth++;
    else if (glob[i] === '}' && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close === -1) return [glob];
  const parts = [];
  let start = open + 1;
  depth = 0;
  for (let i = open + 1; i < close; i++) {
    if (glob[i] === '{') depth++;
    else if (glob[i] === '}') depth--;
    else if (glob[i] === ',' && depth === 0) {
      parts.push(glob.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(glob.slice(start, close));
  const head = glob.slice(0, open);
  const tail = glob.slice(close + 1);
  const out = parts.flatMap((p) => expandBraces(head + p + tail));
  if (out.length > MAX_ALTERNATIVES) throw new TypeError('invalid glob');
  return out;
}

function segment(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return out;
}

export function globToRegExp(glob) {
  checkGlob(glob);
  let re = compiled.get(glob);
  if (!re) {
    const alts = expandBraces(glob).map(segment);
    re = new RegExp(`^(?:${alts.join('|')})$`);
    compiled.set(glob, re);
  }
  return re;
}

export function matchesAny(path, globs) {
  return globs.some((g) => globToRegExp(g).test(path));
}
