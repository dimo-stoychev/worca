// test/agent-icon-validate.test.mjs
// The shared icon validators: uploaded images (PNG/SVG → data URL in `iconImage`)
// and pasted markup (normalized into a clean 24×24 fragment). Pure, so no server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { sanitizeIcon } from '../src/shared/graph/manifest.mjs';
import {
  ICON_IMAGE_MAX_BYTES, ICON_NAME_MAX, ICON_IMAGE_URL_MAX, ICON_ID_RE,
  checkIconFile, checkPastedMarkup, coerceAgentIcon, coerceDraftIcon, fileNameToIconName,
  checkIconName, imageDataUrl, sanitizeIconImage, isIconImageUrl, canonicalIconContent,
} from '../src/shared/graph/agent-icon.mjs';

const enc = (s) => new TextEncoder().encode(s);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data = new Uint8Array(0)) => {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(enc(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const SIG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ihdr = (w = 16, h = 8) => {
  const d = new Uint8Array(13);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); d[8] = 8; d[9] = 6;
  return chunk('IHDR', d);
};
const png = (...extra) => cat(SIG, ihdr(), ...extra, chunk('IDAT', Uint8Array.from([1, 2, 3])), chunk('IEND'));
const apng = () => cat(SIG, ihdr(), chunk('acTL', new Uint8Array(8)), chunk('IDAT', Uint8Array.from([1])), chunk('IEND'));
const svgFile = (inner, attrs = 'viewBox="0 0 24 24"') => enc(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`);

const refused = (r, code) => { assert.equal(r.ok, false, JSON.stringify(r)); assert.equal(r.code, code, r.message); assert.ok(r.message); };

test('checkIconFile: type is sniffed from content, size is on the decoded length', async () => {
  const pad = (len) => {
    // a PNG made exactly `len` bytes by growing one tEXt chunk
    const base = png().length + 12;
    return png(chunk('tEXt', new Uint8Array(len - base)));
  };
  await checkRows([
    { name: 'png ok with dimensions', run: () => {
      const r = checkIconFile({ bytes: png() });
      assert.deepEqual(r, { ok: true, mime: 'image/png', kind: 'image', width: 16, height: 8 });
    } },
    { name: 'svg ok', run: () => {
      const r = checkIconFile({ bytes: svgFile('<circle cx="12" cy="12" r="5"/>') });
      assert.equal(r.ok, true); assert.equal(r.mime, 'image/svg+xml'); assert.equal(r.kind, 'image');
    } },
    { name: 'svg with BOM, prolog, comment and plain doctype is still svg', run: () => {
      const text = '\ufeff<?xml version="1.0"?>\n<!-- c -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>';
      assert.equal(checkIconFile({ bytes: enc(text) }).ok, true);
    } },
    { name: 'jpg refused ICON_TYPE', run: () => refused(checkIconFile({ bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]) }), 'ICON_TYPE') },
    { name: 'gif refused ICON_TYPE', run: () => refused(checkIconFile({ bytes: enc('GIF89a\x01\x00\x01\x00') }), 'ICON_TYPE') },
    { name: 'webp refused ICON_TYPE', run: () => refused(checkIconFile({ bytes: enc('RIFF\x10\x00\x00\x00WEBPVP8 ') }), 'ICON_TYPE') },
    { name: 'pdf refused ICON_TYPE', run: () => refused(checkIconFile({ bytes: enc('%PDF-1.4\n') }), 'ICON_TYPE') },
    { name: 'a gif named .png is still a gif', run: () => refused(checkIconFile({ bytes: enc('GIF89a\x01\x00'), fileName: 'a.png', declaredMime: 'image/png' }), 'ICON_TYPE') },
    { name: 'a png named .jpg is still a png', run: () => assert.equal(checkIconFile({ bytes: png(), fileName: 'a.jpg', declaredMime: 'image/jpeg' }).mime, 'image/png') },
    { name: 'exactly 102400 bytes ok', run: () => {
      const bytes = pad(ICON_IMAGE_MAX_BYTES);
      assert.equal(bytes.length, 102400);
      assert.equal(checkIconFile({ bytes }).ok, true);
    } },
    { name: '102401 bytes refused ICON_TOO_BIG', run: () => refused(checkIconFile({ bytes: pad(ICON_IMAGE_MAX_BYTES + 1) }), 'ICON_TOO_BIG') },
    { name: 'empty refused ICON_UNREADABLE', run: () => refused(checkIconFile({ bytes: new Uint8Array(0) }), 'ICON_UNREADABLE') },
    { name: 'truncated png refused ICON_UNREADABLE', run: () => refused(checkIconFile({ bytes: png().subarray(0, 40) }), 'ICON_UNREADABLE') },
    { name: 'png whose first chunk is not IHDR is unreadable', run: () => refused(checkIconFile({ bytes: cat(SIG, chunk('IDAT', Uint8Array.from([1])), chunk('IEND')) }), 'ICON_UNREADABLE') },
    { name: 'png chunk length running past the end is unreadable', run: () => {
      const bad = cat(SIG, ihdr(), chunk('IDAT', Uint8Array.from([1])));
      new DataView(bad.buffer).setUint32(8 + 25 + 0, 9999);
      refused(checkIconFile({ bytes: bad }), 'ICON_UNREADABLE');
    } },
    { name: 'apng refused ICON_ANIMATED', run: () => refused(checkIconFile({ bytes: apng() }), 'ICON_ANIMATED') },
    { name: 'non-bytes input is unreadable', run: () => refused(checkIconFile({ bytes: 'nope' }), 'ICON_UNREADABLE') },
  ]);
});

test('checkIconFile: SVG scan refuses animated and unsafe content', async () => {
  const animated = (inner, attrs) => refused(checkIconFile({ bytes: svgFile(inner, attrs) }), 'ICON_ANIMATED');
  const unsafe = (inner, attrs) => {
    const r = checkIconFile({ bytes: svgFile(inner, attrs) });
    refused(r, 'ICON_UNSAFE');
    assert.match(r.message, /^This icon contains something that is not allowed \(.+\), so it was not added\.$/);
  };
  await checkRows([
    { name: 'animate', run: () => animated('<circle r="1"><animate attributeName="r" to="5" dur="1s"/></circle>') },
    { name: 'set', run: () => animated('<rect><set attributeName="x" to="1"/></rect>') },
    { name: 'animateTransform with a namespace prefix and odd case', run: () => animated('<g><svg:AnimateTransform type="rotate"/></g>') },
    { name: 'animateMotion', run: () => animated('<g><animateMotion path="M0 0"/></g>') },
    { name: '@keyframes in <style>', run: () => animated('<style>@keyframes a{to{opacity:0}}</style><path d="M1 1"/>') },
    { name: 'animation in style=""', run: () => animated('<path d="M1 1" style="animation: a 1s infinite"/>') },
    { name: 'script', run: () => unsafe('<script>alert(1)</script>') },
    { name: 'foreignObject', run: () => unsafe('<foreignObject><div/></foreignObject>') },
    { name: 'iframe', run: () => unsafe('<iframe src="x"/>') },
    { name: 'object', run: () => unsafe('<object data="x"/>') },
    { name: 'onload attribute', run: () => unsafe('<path d="M1 1"/>', 'viewBox="0 0 24 24" onload="x()"') },
    { name: 'onclick attribute on a child', run: () => unsafe('<path d="M1 1" onclick="x()"/>') },
    { name: 'javascript: url', run: () => unsafe('<a href="javascript:alert(1)"><path d="M1 1"/></a>') },
    { name: 'javascript: split by whitespace', run: () => unsafe('<a href="java&#9;script:x"><path d="M1 1"/></a>'.replace('&#9;', '\t')) },
    { name: 'external href', run: () => unsafe('<image href="https://evil.example/a.png"/>') },
    { name: 'external xlink:href', run: () => unsafe('<use xlink:href="http://evil.example/a.svg#x"/>') },
    { name: '<!ENTITY', run: () => refused(checkIconFile({ bytes: enc('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 24 24"><path d="M1 1"/></svg>') }), 'ICON_UNSAFE') },
    { name: 'doctype with an internal subset', run: () => refused(checkIconFile({ bytes: enc('<!DOCTYPE svg [ ]><svg viewBox="0 0 24 24"><path d="M1 1"/></svg>') }), 'ICON_UNSAFE') },
    { name: '@import', run: () => unsafe('<style>@import url(#x);</style>') },
    { name: 'url( outside # and data:', run: () => unsafe('<path d="M1 1" fill="url(https://evil.example/x)"/>') },
    { name: 'href to #fragment and data:image are allowed', run: () => {
      const r = checkIconFile({ bytes: svgFile('<defs/><use href="#a"/><image href="data:image/png;base64,AAAA"/><path fill="url(#g)" d="M1 1"/>') });
      assert.equal(r.ok, true, JSON.stringify(r));
    } },
  ]);
});

test('checkPastedMarkup: normalizes into a clean fragment or refuses', async () => {
  const ok = (raw) => { const r = checkPastedMarkup(raw); assert.equal(r.ok, true, JSON.stringify(r)); return r.svg; };
  await checkRows([
    { name: 'a clean fragment passes unchanged', run: () => assert.equal(ok('<path d="M12 2L2 7"/><circle cx="12" cy="12" r="3"/>'), '<path d="M12 2L2 7"/><circle cx="12" cy="12" r="3"/>') },
    { name: 'svg wrapper unwrapped', run: () => assert.equal(ok('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M1 1"/></svg>'), '<g fill="currentColor" stroke="none"><path d="M1 1"/></g>') },
    { name: 'prolog, comments, title, desc are dropped', run: () => assert.equal(ok('<?xml version="1.0"?><!-- hi --><svg viewBox="0 0 24 24"><title>T</title><desc>D</desc><metadata>m</metadata><path d="M1 1"/></svg>'), '<g fill="currentColor" stroke="none"><path d="M1 1"/></g>') },
    { name: 'non-24 viewBox scaled via a wrapping g', run: () => assert.equal(ok('<svg viewBox="0 0 48 48"><path d="M2 2"/></svg>'), '<g transform="scale(0.5)" fill="currentColor" stroke="none"><path d="M2 2"/></g>') },
    { name: 'offset, non-square viewBox is translated and fitted', run: () => assert.equal(ok('<svg viewBox="10 20 48 24"><path d="M2 2"/></svg>'), '<g transform="translate(-5 -4) scale(0.5)" fill="currentColor" stroke="none"><path d="M2 2"/></g>') },
    { name: 'root presentation attributes ride the wrapper', run: () => assert.equal(ok('<svg viewBox="0 0 24 24" fill="none" stroke="#123456" stroke-width="2" width="24" height="24"><path d="M1 1"/></svg>'), '<g fill="none" stroke="currentColor" stroke-width="2"><path d="M1 1"/></g>') },
    { name: 'paint other than none/currentColor becomes currentColor', run: () => assert.equal(ok('<path d="M1 1" fill="red" stroke="none"/><rect x="1" fill="CURRENTCOLOR" stroke="url(#g)"/>'), '<path d="M1 1" fill="currentColor" stroke="none"/><rect x="1" fill="currentColor" stroke="currentColor"/>') },
    { name: 'class id style data- aria- xmlns attributes dropped', run: () => assert.equal(ok('<path class="a" id="b" style="fill:red" data-x="1" aria-hidden="true" xmlns:x="y" d="M1 1"/>'), '<path d="M1 1"/>') },
    { name: 'single quotes and whitespace are normalized', run: () => assert.equal(ok("<g  stroke='none' ><path  d='M1   1'  /></g>"), '<g stroke="none"><path d="M1 1"/></g>') },
    { name: 'an unwrapped root without fill or stroke paints solid: Font Awesome, Material (M2)', run: () => {
      assert.equal(ok('<svg viewBox="0 0 448 512"><path d="M1 1h4v4z"/></svg>'), '<g transform="translate(1.5 0) scale(0.0469)" fill="currentColor" stroke="none"><path d="M1 1h4v4z"/></g>');
      assert.equal(ok('<svg viewBox="0 -960 960 960"><path d="M1 1"/></svg>'), '<g transform="translate(0 24) scale(0.025)" fill="currentColor" stroke="none"><path d="M1 1"/></g>');
    } },
    { name: 'a root that states only one of fill / stroke still gets the other default', run: () => {
      assert.equal(ok('<svg viewBox="0 0 24 24" fill="red"><path d="M1 1"/></svg>'), '<g stroke="none" fill="currentColor"><path d="M1 1"/></g>');
      assert.equal(ok('<svg viewBox="0 0 24 24" stroke="red"><path d="M1 1"/></svg>'), '<g fill="currentColor" stroke="currentColor"><path d="M1 1"/></g>');
    } },
    { name: 'fill="transparent" is no paint, not currentColor (m6)', run: () => assert.equal(ok('<path d="M1 1" fill="transparent"/>'), '<path d="M1 1" fill="none"/>') },
    { name: '<script> refused ICON_UNSAFE naming the tag', run: () => { const r = checkPastedMarkup('<script>x</script>'); refused(r, 'ICON_UNSAFE'); assert.match(r.message, /script/); } },
    { name: '<image> refused ICON_UNSAFE', run: () => refused(checkPastedMarkup('<image href="#a"/>'), 'ICON_UNSAFE') },
    { name: '<use>, <text>, gradients, nested svg are refused', run: () => {
      for (const raw of ['<use href="#a"/>', '<text>a</text>', '<linearGradient/>', '<svg viewBox="0 0 24 24"><svg/></svg>']) refused(checkPastedMarkup(raw), 'ICON_UNSAFE');
    } },
    { name: 'animation tags refused ICON_ANIMATED', run: () => refused(checkPastedMarkup('<circle r="1"><animate attributeName="r"/></circle>'), 'ICON_ANIMATED') },
    { name: 'entity declarations refused', run: () => refused(checkPastedMarkup('<!DOCTYPE svg [<!ENTITY a "b">]><svg><path d="M1 1"/></svg>'), 'ICON_UNSAFE') },
    { name: 'empty / whitespace / non-string unreadable', run: () => { for (const raw of ['', '   \n', null, undefined, 4]) refused(checkPastedMarkup(raw), 'ICON_UNREADABLE'); } },
    { name: 'bare path data unreadable', run: () => refused(checkPastedMarkup('M12 2L2 7'), 'ICON_UNREADABLE') },
    { name: 'broken / unbalanced / text-bearing markup unreadable', run: () => {
      for (const raw of ['<path d="M1 1"', '<g><path d="M1 1"/>', '</g>', '<g>hello</g>', '<svg viewBox="0 0 24 24"/>', '<path d="M1 1"/><!-- open']) refused(checkPastedMarkup(raw), 'ICON_UNREADABLE');
    } },
    { name: 'over 2048 chars refused ICON_TOO_COMPLEX', run: () => refused(checkPastedMarkup(`<path d="${'M1 1L2 2'.repeat(300)}"/>`), 'ICON_TOO_COMPLEX') },
  ]);
});

test('checkPastedMarkup: idempotent and always sanitizeIcon-clean (I3)', () => {
  const fixtures = [
    '<path d="M12 2L2 7"/>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2"><path d="M1 1"/><circle cx="1" cy="2" r="3"/></svg>',
    '<svg viewBox="0 0 512 512"><g fill="red"><path d="M1 1"/></g></svg>',
    '<svg viewBox="-12 -12 48 24" stroke="blue"><rect x="1" y="1" width="3" height="3" rx="1"/></svg>',
    "<svg viewBox='0 0 100 100'><polygon points='1,2 3,4 5,6'/><line x1='1' y1='1' x2='2' y2='2'/></svg>",
    '<g transform="translate(1 2)"><ellipse cx="1" cy="1" rx="2" ry="3" fill-opacity="0.5"/></g>',
    '<svg viewBox="0 0 16 16"><path d="M1 1" id="x" class="y"/><!-- c --><title>t</title></svg>',
    '<svg viewBox="0 0 0.5 0.5"><path d="M0 0"/></svg>',
  ];
  for (const raw of fixtures) {
    const r = checkPastedMarkup(raw);
    assert.equal(r.ok, true, `${raw}: ${JSON.stringify(r)}`);
    assert.equal(sanitizeIcon(r.svg), r.svg, `sanitizeIcon changed the result for ${raw}`);
    assert.ok(r.svg.length <= 2048);
    const again = checkPastedMarkup(r.svg);
    assert.equal(again.ok, true);
    assert.equal(again.svg, r.svg, `not idempotent for ${raw}`);
  }
});

test('coerceAgentIcon never throws and only ever returns a clean fragment', async () => {
  await checkRows([
    { name: 'clean input is returned byte-identical', run: () => { const s = '<path d="M12 2L2 7"/>'; assert.equal(coerceAgentIcon(s), s); } },
    { name: 'svg-wrapped input becomes the normalized fragment', run: () => assert.equal(coerceAgentIcon('<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>'), '<g fill="currentColor" stroke="none"><path d="M1 1"/></g>') },
    { name: 'a padded clean fragment is returned trimmed, so one glyph hashes once (m5)', run: () => assert.equal(coerceAgentIcon('  <path d="M1 1"/>  '), '<path d="M1 1"/>') },
    { name: 'bare path data becomes empty', run: () => assert.equal(coerceAgentIcon('M12 2L2 7'), '') },
    { name: 'script becomes empty', run: () => assert.equal(coerceAgentIcon('<script>x</script>'), '') },
    { name: 'animation becomes empty', run: () => assert.equal(coerceAgentIcon('<circle><animate/></circle>'), '') },
    { name: 'empty stays empty', run: () => assert.equal(coerceAgentIcon(''), '') },
    { name: 'non-strings become empty', run: () => { for (const v of [null, undefined, 3, {}, [], true]) assert.equal(coerceAgentIcon(v), ''); } },
  ]);
});

test('coerceDraftIcon returns a copy with icon coerced and iconImage dropped', async () => {
  await checkRows([
    { name: 'copy, not mutation', run: () => {
      const meta = { name: 'x', icon: '<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>', iconImage: 'data:image/png;base64,AAAA' };
      const snapshot = structuredClone(meta);
      const out = coerceDraftIcon(meta);
      assert.notEqual(out, meta);
      assert.deepEqual(meta, snapshot);
      assert.deepEqual(out, { name: 'x', icon: '<g fill="currentColor" stroke="none"><path d="M1 1"/></g>' });
    } },
    { name: 'an icon that coerces to empty is deleted, not blanked', run: () => {
      const out = coerceDraftIcon({ name: 'x', icon: 'M12 2L2 7' });
      assert.deepEqual(out, { name: 'x' });
      assert.equal('icon' in out, false);
    } },
    { name: 'a meta without icon fields is just copied', run: () => assert.deepEqual(coerceDraftIcon({ name: 'x' }), { name: 'x' }) },
    { name: 'a non-object passes through', run: () => assert.equal(coerceDraftIcon(null), null) },
  ]);
});

test('fileNameToIconName and checkIconName', async () => {
  await checkRows([
    { name: 'strips extension', run: () => assert.equal(fileNameToIconName('rocket.png'), 'rocket') },
    { name: 'strips only the last extension', run: () => assert.equal(fileNameToIconName('my.logo.v2.svg'), 'my.logo.v2') },
    { name: 'strips posix and windows directories', run: () => { assert.equal(fileNameToIconName('/a/b/c.png'), 'c'); assert.equal(fileNameToIconName('C:\\a\\b\\c.svg'), 'c'); } },
    { name: 'no extension: verbatim', run: () => assert.equal(fileNameToIconName('rocket'), 'rocket') },
    { name: 'trims and caps', run: () => assert.equal(fileNameToIconName(`  ${'a'.repeat(60)}.png`), 'a'.repeat(ICON_NAME_MAX)) },
    { name: 'non-string is empty', run: () => assert.equal(fileNameToIconName(undefined), '') },
    { name: 'name is trimmed, whitespace collapsed, controls stripped, capped', run: () => {
      assert.deepEqual(checkIconName('  My \t  icon\u0000 '), { ok: true, name: 'My icon' });
      assert.equal(checkIconName('x'.repeat(100)).name.length, ICON_NAME_MAX);
    } },
    { name: 'empty / whitespace / controls only / non-string ⇒ NAME_REQUIRED', run: () => {
      for (const v of ['', '   ', '\u0000\u0001', undefined, 5]) {
        const r = checkIconName(v);
        refused(r, 'NAME_REQUIRED');
        assert.equal(r.message, 'Give the icon a name before adding it.');
      }
    } },
  ]);
});

test('image data URLs: build, shape check, deep check', async () => {
  const pngUrl = imageDataUrl('image/png', png());
  const svgUrl = imageDataUrl('image/svg+xml', svgFile('<path d="M1 1"/>'));
  await checkRows([
    { name: 'imageDataUrl builds the prefix and standard base64', run: () => {
      assert.equal(pngUrl, `data:image/png;base64,${b64(png())}`);
      assert.ok(svgUrl.startsWith('data:image/svg+xml;base64,'));
    } },
    { name: 'imageDataUrl copes with a payload bigger than one fromCharCode chunk', run: () => {
      const big = new Uint8Array(100000).map((_, i) => i % 251);
      assert.equal(imageDataUrl('image/png', big), `data:image/png;base64,${b64(big)}`);
    } },
    { name: 'isIconImageUrl accepts the exact png and svg prefixes', run: () => { assert.equal(isIconImageUrl(pngUrl), true); assert.equal(isIconImageUrl(svgUrl), true); } },
    { name: 'isIconImageUrl rejects other schemes and types', run: () => {
      for (const v of ['javascript:alert(1)', 'http://x/a.png', 'data:text/html;base64,AAAA', 'data:image/gif;base64,AAAA', 'data:image/png,AAAA', 'data:image/png;base64,', 'data:image/png;base64,**', ' data:image/png;base64,AAAA', 7, null]) assert.equal(isIconImageUrl(v), false, String(v));
    } },
    { name: 'isIconImageUrl rejects over-length', run: () => assert.equal(isIconImageUrl(`data:image/png;base64,${'A'.repeat(ICON_IMAGE_URL_MAX)}`), false) },
    { name: 'ICON_IMAGE_URL_MAX covers a 100 KB svg payload', run: () => assert.ok(ICON_IMAGE_URL_MAX >= 'data:image/svg+xml;base64,'.length + Math.ceil(ICON_IMAGE_MAX_BYTES / 3) * 4) },
    { name: 'sanitizeIconImage returns a valid image unchanged', run: () => { assert.equal(sanitizeIconImage(pngUrl), pngUrl); assert.equal(sanitizeIconImage(svgUrl), svgUrl); } },
    { name: 'sanitizeIconImage: bad prefix, bad base64, failing bytes ⇒ empty', run: () => {
      assert.equal(sanitizeIconImage('data:text/html;base64,AAAA'), '');
      assert.equal(sanitizeIconImage('data:image/png;base64,@@@@'), '');
      assert.equal(sanitizeIconImage('data:image/png;base64,AAA'), '');
      assert.equal(sanitizeIconImage(imageDataUrl('image/png', apng())), '');
      assert.equal(sanitizeIconImage(imageDataUrl('image/png', enc('GIF89a\x01'))), '');
      assert.equal(sanitizeIconImage(imageDataUrl('image/svg+xml', svgFile('<script/>'))), '');
      assert.equal(sanitizeIconImage(null), '');
    } },
    { name: 'sanitizeIconImage: the declared mime must match the sniffed one', run: () => assert.equal(sanitizeIconImage(imageDataUrl('image/svg+xml', png())), '') },
  ]);
});

test('canonicalIconContent and ICON_ID_RE', async () => {
  await checkRows([
    { name: 'glyph ⇒ normalized fragment', run: () => assert.equal(canonicalIconContent({ kind: 'glyph', svg: '<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>' }), '<g fill="currentColor" stroke="none"><path d="M1 1"/></g>') },
    { name: 'image ⇒ the data URL', run: () => { const u = imageDataUrl('image/png', png()); assert.equal(canonicalIconContent({ kind: 'image', dataUrl: u }), u); } },
    { name: 'a malformed entry is empty, never throws', run: () => { assert.equal(canonicalIconContent(null), ''); assert.equal(canonicalIconContent({ kind: 'glyph' }), ''); } },
    { name: 'ICON_ID_RE', run: () => {
      assert.ok(ICON_ID_RE.test('ci_0123456789ab'));
      for (const v of ['ci_0123456789a', 'ci_0123456789abc', 'ci_0123456789AB', 'agent:x', 'gen:x']) assert.equal(ICON_ID_RE.test(v), false, v);
    } },
  ]);
});
