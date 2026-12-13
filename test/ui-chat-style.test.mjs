// test/ui-chat-style.test.mjs — worca Chat P1 CSS (ui/public/style.css): the floating Ask mode left no rule behind, the
// P1 section sits at the end of the file, the page fills the content column, the conversation column carries the cap
// tokens, composer popovers anchor to the composer, the reduced-motion blanket covers the page, tokens only.
// ruleBody() is the house helper (first rule written exactly as `selector{…}`; no comments inside rule bodies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const css = readStyleCss();
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
const P1 = '/* ===== Chat P1: shell ===== */';

function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp('(?:^|[\\s,}])' + escaped + '\\s*\\{([^}]*)\\}'));
  return m ? m[1].replace(/\s+/g, ' ') : null;
}

test('the floating Ask mode left no rule behind: no dock, pill, tooltip, sheet, header or resize grip; no launcher keyframes', () => {
  assert.doesNotMatch(bare, /\.ask-(?:dock|pill|tip|sheet|header|resize)\b/);
  assert.doesNotMatch(bare, /@keyframes (?:ask-pill-pop|ask-ring|ask-dot-in)\b/);
});

test('the Chat P1 section is appended once, after the Workflows view block that ended the file at c45cc012', () => {
  const at = css.indexOf(P1);
  assert.ok(at > 0, 'the banner exists');
  assert.equal(css.indexOf(P1, at + 1), -1, 'once');
  assert.ok(at > css.indexOf('.wfc-uthumb-link:focus-visible{'), 'at the end');
});

test('the page fills the content column: .main gives up its gutter and scroll, the section and the page are bounded', () => {
  assert.equal(ruleBody('body.view-chat .main'), 'display:flex;flex-direction:column;overflow:hidden;padding:0;');
  assert.equal(ruleBody('.view[data-view="chat"]'), 'flex:1 1 auto;min-height:0;position:relative;');
  assert.match(ruleBody('.chat-page'), /^position:absolute;inset:0;display:flex;/);
  assert.match(ruleBody('.chat-page'), /--chat-text-max:760px;$/, 'one chat width: the text column');
  assert.doesNotMatch(ruleBody('.chat-page'), /--chat-card-max/);
});

test('the conversation column carries the cap tokens (a 760px text column) for the transcript, the composer box and the jump pill', () => {
  const body = ruleBody('.chat-convo');
  assert.match(body, /position:relative;/);
  assert.match(body, /--ask-col-max:var\(--chat-text-max\);--ask-col-inset:max\(16px,calc\(50% - var\(--ask-col-max\) \/ 2\)\);--ask-box-top:103px;--chat-dock-fade:32px;/);
});

test('home vs thread: home hides the transcript and the dock (and New chat), a thread hides home', () => {
  assert.equal(ruleBody('.chat-page[data-view="thread"] .chat-home'), 'display:none;');
  assert.match(bare, /\.chat-page\[data-view="home"\] \.ask-transcript,\.chat-page\[data-view="home"\] \.chat-dock\{display:none;\}/);
  assert.equal(ruleBody('.chat-page[data-view="home"] .chat-head [data-ask-new-btn]'), 'visibility:hidden;');
  // The stack starts at the top, under a spacer of 22% of the home's own height (the optical centre), 48px at least, no cap.
  assert.equal(ruleBody('.chat-home'), 'flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;align-items:center;padding:0 16px 32px;container-type:size;scrollbar-gutter:stable both-edges;');
  assert.equal(ruleBody('.chat-home::before'), 'content:"";flex:none;height:max(48px,22cqh);');
});

test('the side column keeps its own empty state: the home stays hidden there', () => {
  const hide = bare.match(/\.chat-page\[data-host="dock"\] :is\(([^)]*)\)\{display:none;\}/);
  assert.ok(hide, 'the dock hide rule');
  assert.ok(hide[1].split(',').includes('.chat-home'), hide[1]);
  // The base rule (ruleBody would find the `:is(…,.ask-side-empty){display:none;}` list first).
  const empty = css.match(/\n\.ask-side-empty\{([^}]*)\}/);
  assert.ok(empty, 'the empty state rule');
  assert.match(empty[1], /^flex:1 1 auto;min-height:0;overflow-y:auto;/);
  assert.match(empty[1].replace(/\s+/g, ' '), /padding:28px 18px /);
});

test('composer popovers ride the composer: upward in the dock, downward on home, never 70% of the composer\'s height', () => {
  assert.equal(ruleBody('.chat-page .ask-composer'), '--ask-box-top:calc(100% - 10px);');
  assert.equal(ruleBody('.chat-page .ask-composer > .ask-pop'), 'max-height:min(420px,calc(100vh - 240px));');
  // The home popover opens downward: its room is the window minus the chrome above, the .chat-home spacer (22% of the
  // home), the heading and the composer.
  assert.equal(ruleBody('.chat-page[data-view="home"] .ask-composer > .ask-pop'), 'bottom:auto;top:calc(100% + 6px);max-height:min(420px,calc(78vh - 260px));');
  assert.equal(ruleBody('.chat-hero-slot .ask-composer'), 'padding:0;--ask-col-inset:0px;', 'home popovers are flush with the box, like the dock\'s');
});

test('the docked composer keeps its room: the jump pill rides the dock, toasts clear it, the head buttons never shrink, phones keep Send in the box', () => {
  assert.match(css, /\n\.chat-dock\{position:absolute;left:0;right:0;bottom:0;pointer-events:none;\}/, 'the base rule (ruleBody would find the home rule\'s " .chat-dock{" first): it floats over the transcript, no z-index');
  assert.equal(ruleBody('.chat-dock > .ask-jump'), 'bottom:100%;');
  assert.equal(ruleBody('body.view-chat .toasts'), 'bottom:calc(136px + env(safe-area-inset-bottom,0px));');
  assert.equal(ruleBody('.chat-head-btn'), 'flex:none;');
  assert.match(css, /@media \(max-width:480px\)\{\n {2}\.chat-page \.ask-meter-cost,\.chat-page \.ask-voice-caret,\.chat-page \.ask-model-btn-effort\{display:none;\}\n\}/);
  // #943: the model button's engine name goes where the effort goes (phones, the squeezed conversation, the extension's
  // sidebar), else the row at 290px scrolls sideways and the scope label is cut to nothing.
  assert.match(css, /@media \(max-width:480px\)\{\s*\.chat-page \.ask-model-btn-engine\{display:none;\}\s*\}/);
  assert.match(css, /@container chat-convo \(max-width:520px\)\{\s*\.chat-page \.ask-model-btn-engine\{display:none;\}\s*\}/);
  assert.equal(ruleBody('.chat-page .ask-composer-row > .ask-scope-btn'), 'flex:0 1 auto;min-width:0;', 'a pinned scope gives way before Send does');
  assert.equal(ruleBody('.chat-page .ask-model-btn'), 'white-space:nowrap;');
  assert.equal(ruleBody('.chat-page .ask-scope-btn > svg'), 'flex:none;', 'the scope caret never squashes to nothing');
  assert.match(css, /@media \(max-width:360px\)\{\n {2}\.chat-page \.ask-composer-row\{gap:4px;\}\n {2}\.chat-page \.ask-composer-row > \.ask-meter\{display:none;\}\n\}/, '320px: the row fits');
});

// Moved from the removed run panel's view test (C14): the conversation's own container and its width trims live in
// chat/chat-shell.css now, whatever squeezes the conversation (the tool panel with the chats list, the widget column).
test('the conversation is a container: its composer drops what a phone drops at 520px, and the meter at 420px', () => {
  assert.match(css, /\.chat-page \.chat-convo\{container:chat-convo \/ inline-size;\}/, 'the conversation is a container whatever squeezes it');
  assert.match(css, /@container chat-convo \(max-width:520px\)\{\s*\.chat-page \.ask-meter-cost,\.chat-page \.ask-voice-caret,\.chat-page \.ask-model-btn-effort\{display:none;\}/, 'its composer drops what a phone drops');
  assert.match(css, /@container chat-convo \(max-width:420px\)\{[^}]*\}\s*\.chat-page \.ask-composer-row > \.ask-meter\{display:none;\}/);
});

test('reduced motion: the Chat page blanket replaced the dock blanket, right before the run-shell one', () => {
  assert.match(css, /\n {2}\.chat-page \*\{animation:none !important;\}\n {2}\.run-shell \*\{animation:none !important;\}/);
});

test('the P1 section uses tokens only: no colour literal, no coloured left-edge accent line', () => {
  const start = css.indexOf(P1);
  const next = css.indexOf('/* ===== Chat P', start + P1.length);   // later plans append their own sections
  const sec = css.slice(start, next === -1 ? undefined : next).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(sec, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  for (const m of sec.matchAll(/border-left:([^;}]*)/g)) assert.equal(m[1], '1px solid var(--line)', `border-left:${m[1]}`);
});

test('the Chat row dot rides the rail corner; the logo links show a focus ring', () => {
  assert.equal(ruleBody('.nav-count.nav-dot'), 'width:8px;height:8px;padding:0;border-radius:50%;background:var(--slate);');
  assert.match(ruleBody('.brand a.logo-mark:focus-visible'), /outline:2px solid var\(--ink\)/);
});

test('the composer buttons keep their size, cards measure the transcript, the empty lead row takes no room, the rail dot', () => {
  assert.equal(ruleBody('.chat-page .ask-composer-row > :is(.btn,.ask-meter,.ask-model-btn,.ask-voice,.ask-composer-ext):not(.ask-scope-btn)'), 'flex:none;', 'Send never shrinks out of the box (v2), nor a design\'s Point and gear (they lay over the model name); the scope button is a .btn too and must stay shrinkable');
  assert.equal(ruleBody('.chat-convo .ask-transcript'), 'container-type:inline-size;isolation:isolate;scrollbar-gutter:stable both-edges;', '100cqi = the transcript width; the dock clearance lives on the direct-child rule only');
  assert.equal(ruleBody('.chat-convo > .ask-transcript'), 'padding-bottom:var(--chat-dock-fade);margin-bottom:var(--chat-dock-h,120px);scrollbar-width:auto;scrollbar-color:auto;', 'the scrollport ends at the dock\'s top; the fade band overlays its last 32px');
  assert.equal(ruleBody('.chat-convo .ask-msg > :is(.ask-card,.ask-card-stub)'), null, 'no card width rule (#959)');
  assert.equal(ruleBody('.chat-composer-lead:empty'), 'display:none;');
  assert.equal(ruleBody('.sidebar.collapsed .nav-count.nav-dot'), 'top:6px;right:8px;');
});

test('the mockup look (2026-10-10, corners and shadows per the runs redesign): the composer is frosted glass over the dock\'s panel (#959), the run card a white bordered card with no resting shadow, History toggles like the menu', () => {
  // Review C (decided 2026-10-19): the composer shell is the one 12px (--r-lg) corner; the run card a card (--r-card, 8px).
  assert.equal(ruleBody('.chat-page .ask-composer-box'), 'border-color:var(--glass-line);border-radius:var(--r-lg);background:var(--glass);-webkit-backdrop-filter:blur(18px) saturate(1.5);backdrop-filter:blur(18px) saturate(1.5);');
  assert.equal(ruleBody('.chat-hero-slot .ask-composer-box'), 'border-radius:var(--r-lg);');
  assert.equal(ruleBody('.chat-page .ask-composer-box:has(.guide-target)'), '-webkit-backdrop-filter:none;backdrop-filter:none;', 'a Getting started ring escapes the blur\'s stacking context');
  assert.equal(ruleBody('.chat-dock > .ask-composer'), 'pointer-events:none;');
  assert.equal(ruleBody('.chat-dock > .ask-jump,.chat-dock > .ask-composer > *'), 'pointer-events:auto;', 'only the composer\'s own parts take the pointer');
  assert.match(ruleBody('.chat-dock::before'), /^content:"";position:absolute;left:var\(--chat-scrollbar-w\);right:var\(--chat-scrollbar-w\);bottom:0;top:calc\(-1 \* var\(--chat-dock-fade\)\);background:linear-gradient\(/);
  assert.equal(ruleBody('.chat-convo .ask-msg .ask-card'), 'animation:none;', 'the row rises, never the card in it (#959)');
  // The large run card left in chat flow plan C18 (a run in the chat is one line): no rule is left for its root.
  assert.equal(ruleBody('.ask-card.chat-rc'), null);
  assert.doesNotMatch(css, /--shadow-card\b/, 'the resting card shadow token is gone');
  assert.doesNotMatch(css, /--shadow-glass\b/, 'and so is the composer\'s');
  assert.equal(ruleBody('.chat-head-btn.chat-history-toggle'), 'width:32px;height:32px;border-radius:var(--r-sm);', 'the menu toggle\'s square (.side-toggle)');
  assert.equal(ruleBody('.chat-history-toggle[aria-pressed="true"]'), 'background:var(--field);color:var(--ink);', 'open: the wash marks the state');
  assert.doesNotMatch(bare, /chat-history-toggle-(line|fill)/, 'the panel glyph\'s open/closed parts are gone');
});

test('History: the side column\'s chats dropdown only; the Chat page shows no aside and no toggle (the chats are the sidebar\'s); the old rows\' rules are gone', () => {
  assert.match(css, /\n\.chat-history\{min-width:0;min-height:0;display:flex;flex-direction:column;box-sizing:border-box;background:var\(--panel\);\}/, 'the base rule: no width of its own');
  assert.doesNotMatch(css, /\.chat-history\{[^}]*\b264px\b/, 'no push column');
  assert.doesNotMatch(css, /\.chat-page\[data-chats="on"\] \.chat-history\{/, 'nor the Chats column\'s width');
  assert.doesNotMatch(css, /--chats-list-w|\.chat-list-new\b/, 'no list width, no page-host list New');
  assert.equal(ruleBody('.chat-page[data-host="page"] .chat-history,.chat-page[data-host="page"] .chat-history-toggle'), 'display:none;');
  assert.equal(ruleBody('.chat-page[data-history="closed"] .chat-history'), 'display:none;');
  assert.match(css, /\.chat-scrim:not\(\[hidden\]\)\{display:block;position:absolute;inset:0;z-index:5;background:var\(--scrim-soft\);\}/);
  assert.doesNotMatch(bare, /\.ask-pop-threads\b/);
  // #952: the old History rows, search and labelled New chat went with the chatsColumn flag.
  assert.doesNotMatch(bare, /\.(ask-threads-list|ask-thread-(row|pick|dot|col|title|meter|when|fill|topics|match)|chat-history-(head|title|meter|sbox|search|new|body|group|empty)|chat-new-btn)\b/);
  assert.match(ruleBody('.ask-wt-row .ask-thread-trash'), /^flex:none;$/, 'the worktree rows keep their trash');
});

test('command cards take the text column like every chat card (#911, #959)', () => {
  assert.equal(ruleBody('.chat-convo .ask-msg > .ask-card.ask-cmd'), null);
});

test('summary rows: one line, a group is one card under a quiet head, the raw command in mono (#911)', () => {
  assert.match(ruleBody('.ask-cmd-sum'), /white-space:nowrap;/);
  assert.match(ruleBody('.ask-cmd-sum.is-raw'), /font-family:var\(--mono\)/);
  assert.match(ruleBody('.ask-cmd-row:hover'), /background:var\(--hover\)/);
  assert.match(ruleBody('.ask-cmd-ghead'), /color:var\(--ink-2\)/);
  assert.match(ruleBody('.ask-cmd-ghead:hover'), /background:var\(--hover\)/);
  assert.match(ruleBody('.ask-cmd-gfail'), /color:var\(--red-ink\)/);
  assert.match(ruleBody('.ask-cmd-gbody > .ask-card.ask-cmd.is-sum + .ask-card.ask-cmd.is-sum'), /border-top:1px solid var\(--line\)/);
  assert.doesNotMatch(bare, /\.ask-cmd\.in-group/, 'no more stacked cards');
  // A lone command is a line like the group head: no card, no dot, muted words.
  assert.match(ruleBody('.ask-card.ask-cmd.is-sum:not(.ask-cmd-gbody > *)'), /border:0;border-radius:0;background:none;/);
  assert.match(ruleBody('.ask-cmd.is-sum:not(.ask-cmd-gbody > *) .ask-cmd-row-btn > .status-dot'), /display:none;/);
  assert.match(ruleBody('.ask-cmd.is-sum:not(.ask-cmd-gbody > *) > .ask-cmd-row'), /color:var\(--ink-2\);font-size:13px;/);
  assert.match(ruleBody('.ask-cmd-outbox .ask-cmd-out'), /max-height:min\(400px,50vh\);/);
  assert.match(ruleBody('.ask-cmd-code'), /font-size:12px;line-height:1\.6;/);
  assert.equal(ruleBody('.chat-convo .ask-msg > .ask-cmd-group'), null, 'a group fills the text column like every card (#959)');
});

test('the dock\'s fade leaves the transcript\'s scrollbar gutter uncovered, so the track is whole to its end', () => {
  const root = css.match(/(?:^|\n):root\{([\s\S]*?)\n\}/)[1];
  const tokenW = root.match(/--scrollbar-w:(\d+)px;/);
  assert.ok(tokenW, ':root declares --scrollbar-w');
  assert.equal(tokenW[1], '10');
  const barW = ruleBody('::-webkit-scrollbar').match(/(?:^|;)width:(\d+)px;/);
  assert.equal(barW[1], tokenW[1], 'the token is the width in shell/scrollbars.css');
  const chatW = ruleBody('.chat-convo').match(/--chat-scrollbar-w:(\d+)px;/);
  assert.equal(chatW?.[1], '14', '.chat-convo declares the Chat transcript\'s gutter');
  const bar = ruleBody('.chat-convo > .ask-transcript::-webkit-scrollbar');
  assert.match(bar, /(?:^|;)width:var\(--chat-scrollbar-w\);/);
  assert.match(bar, /(?:^|;)height:var\(--chat-scrollbar-w\);/);
  const fade = ruleBody('.chat-dock::before');
  assert.match(fade, /(?:^|;)left:var\(--chat-scrollbar-w\);/);
  assert.match(fade, /(?:^|;)right:var\(--chat-scrollbar-w\);/);
  assert.doesNotMatch(fade, /(?:^|;)(?:left|right):0;/, 'the opaque layer never paints over the gutter');
  assert.ok(css.includes('\n.chat-dock{position:absolute;left:0;right:0;bottom:0;pointer-events:none;}'), 'the dock box, and so the composer, did not move');
  const pad = ruleBody('.ask-composer').match(/(?:^|;)padding:(\d+)px (\d+)px/);
  assert.ok(Number(pad[2]) >= Number(chatW[1]), 'no composer part reaches the gutter');
});

test('the Chat transcript draws its own scrollbar: standard properties reset, a 48px minimum thumb, an inset thumb that fills out on hover in a fixed gutter, Firefox keeps the token colours', () => {
  const TR = '.chat-convo > .ask-transcript';
  assert.match(ruleBody(TR), /(?:^|;)scrollbar-width:auto;/, 'either standard property off auto makes Chrome ignore ::-webkit-scrollbar');
  assert.match(ruleBody(TR), /(?:^|;)scrollbar-color:auto;/);
  assert.match(ruleBody('.chat-convo'), /--chat-thumb-min:48px;/);
  const thumb = ruleBody(`${TR}::-webkit-scrollbar-thumb`);
  assert.match(thumb, /(?:^|;)min-height:var\(--chat-thumb-min\);/);
  assert.match(thumb, /padding-box/);
  // Two selectors: Chrome parses :is(:hover,:active) on the thumb but never applies it.
  const hover = ruleBody(`${TR}::-webkit-scrollbar-thumb:hover,${TR}::-webkit-scrollbar-thumb:active`);
  // The inset is on the sides only: a top or bottom border would come out of the 48px.
  const inset = (body) => Number(body.match(/(?:^|;)border-width:0 (\d+)px;/)[1]);
  assert.ok(inset(hover) < inset(thumb), 'the hovered thumb fills out');
  assert.doesNotMatch(hover, /(?:^|;)width:/, 'the gutter never changes');
  assert.match(bare, /@supports not selector\(::-webkit-scrollbar\)\{\s*\.chat-convo > \.ask-transcript\{scrollbar-color:var\(--line-2\) transparent;\}\s*\}/);
  assert.ok(css.includes('html{scrollbar-color:var(--line-2) transparent;scrollbar-width:thin;}'), 'every other scroller stays native');
  assert.equal(ruleBody(`${TR} > *`), 'scrollbar-color:var(--line-2) transparent;', 'scrollbar-color inherits: without this, scrollers inside the transcript lose their native bar');
  assert.match(ruleBody('.dz-chat .ask-transcript'), /scrollbar-width:thin;/);
});

test('a markdown answer never widens the transcript: long tokens wrap, a wide table scrolls in its own box, the transcript is not clipped', () => {
  assert.ok(ruleBody('.ask-md')?.includes('overflow-wrap:break-word;'), 'long inline code, links and words wrap');
  const table = ruleBody('.ask-md table');
  for (const decl of ['display:block;', 'max-width:100%;', 'overflow-x:auto;', 'border-collapse:collapse;']) assert.ok(table.includes(decl), decl);
  for (const m of bare.matchAll(/([^{}]*)\{([^}]*)\}/g)) {
    if (!/\.ask-transcript\b/.test(m[1])) continue;
    assert.doesNotMatch(m[2], /(?:^|;)\s*overflow(?:-x)?:\s*(?:hidden|clip)/, `${m[1].trim()} must not clip a wide child`);
  }
});

test('the transcript\'s scrollport ends at the dock\'s top edge: its track never runs beside the composer', () => {
  const clear = ruleBody('.chat-convo > .ask-transcript');
  assert.match(clear, /(?:^|;)margin-bottom:var\(--chat-dock-h,120px\);/, 'the clearance is a margin, outside the scrollport');
  assert.match(clear, /(?:^|;)padding-bottom:var\(--chat-dock-fade\);/);
  for (const m of bare.matchAll(/([^{}]*)\{([^}]*)\}/g)) {
    if (!/\.ask-transcript\b/.test(m[1])) continue;
    assert.doesNotMatch(m[2], /(?:^|;)padding(?:-bottom)?:[^;]*--chat-dock-h/, `${m[1].trim()} must not pad by the dock height`);
  }
  assert.doesNotMatch(ruleBody('.chat-convo .ask-transcript'), /margin-bottom/, 'a nested Design thread gets no dock-sized gap');
  assert.match(ruleBody('.chat-dock::before'), /top:calc\(-1 \* var\(--chat-dock-fade\)\)/);
  assert.equal(ruleBody('.chat-dock > .ask-jump'), 'bottom:100%;');
});

// ---- the moment track (chat/chat-moments.css) -----------------------------------------------------------------------
const moments = readFileSync(new URL('../ui/public/chat/chat-moments.css', import.meta.url), 'utf8');
const has = (selector, ...declarations) => {
  const body = ruleBody(selector);
  assert.ok(body !== null, `${selector} has a rule`);
  for (const d of declarations) assert.ok(`;${body.trim()}`.includes(`;${d};`), `${selector} { ${d} } in ${body}`);
};
const after = (...needles) => needles.map((n) => { const at = moments.indexOf(n); assert.ok(at >= 0, n); return at; })
  .every((at, i, all) => i === 0 || at > all[i - 1]);

test('chat moments: an even stack of ticks that show at rest; the bar is 12, 16, 22 or 30px wide', () => {
  has('.chat-moments', 'position:absolute', 'width:40px', 'pointer-events:none');
  has('.chat-moments[hidden]', 'display:none');
  has('.chat-moments-view', 'position:absolute', 'inset:0', 'overflow:hidden');
  has('.chat-moments-stack', 'display:flex', 'flex-direction:column', 'pointer-events:auto');
  has('.chat-moment', 'flex:none', 'width:40px', 'height:12px', 'padding:0', 'border:0', 'background:transparent');
  has('.chat-moment::before', 'width:12px', 'height:2px', 'border-radius:var(--r-xs)', 'background:var(--ink-3)', 'transition:width .12s ease-out');
  has('.chat-moment:focus-visible', 'outline:2px solid var(--ink)', 'outline-offset:-2px', 'border-radius:var(--r-xs)');   // inset: the view clips at the tick's own edges
  has('.chat-moment[data-near="2"]::before', 'width:16px');
  assert.match(moments, /\n\.chat-moment\[aria-current="true"\]::before,\.chat-moment\[data-near="1"\]::before\{width:22px;\}/);
  assert.match(moments, /\n\.chat-moment\[data-near="0"\]::before,\.chat-moment:focus-visible::before\{width:30px;\}/);
  assert.ok(after('[data-near="2"]::before{width:16px;}', '::before{width:22px;}', '::before{width:30px;}'),
    'later rules win: the current tick is never under 22px, the pointed one is the longest');
  assert.doesNotMatch(moments, /chat-moments-(?:line|band|ticks)/, 'no hairline, no band, no ticks placed by offset');
  assert.doesNotMatch(moments, /opacity:0/, 'nothing is hidden at rest');
  assert.doesNotMatch(moments, /\.chat-moment\{[^}]*\btop:/, 'no tick is placed by an offset');
});

test('chat moments: colours are tokens: --ink-3 at rest, --ink current or pointed, --amber waiting, --red failed', () => {
  assert.match(moments, /\n\.chat-moment\[aria-current="true"\]::before,\.chat-moment\[data-near="0"\]::before,\.chat-moment:focus-visible::before\{background:var\(--ink\);\}/);
  has('.chat-moment[data-tone="wait"]::before', 'background:var(--amber)');
  has('.chat-moment[data-tone="fail"]::before', 'background:var(--red)');
  assert.ok(after('::before{background:var(--ink);}', '[data-tone="wait"]::before{', '[data-tone="fail"]::before{'), 'amber and red win over current and pointed');
  assert.doesNotMatch(moments, /data-tone="(?:ok|other|you)"/, 'a tick has a tone only when its turn waits or failed');
  assert.doesNotMatch(moments, /#[0-9a-fA-F]{3,8}\b/, 'no hex colour');
  assert.doesNotMatch(moments, /\brgba?\(|\bhsla?\(/, 'no colour function');
  assert.doesNotMatch(moments, /--(?:blue|violet|peach|green)/);
});

test('chat moments: where more ticks lie beyond, the stack fades over 52px at that end', () => {
  const fade = (sel) => { const body = ruleBody(sel); assert.ok(body !== null, sel); return body; };
  assert.match(fade('.chat-moments-view[data-more="above"]'), /(?:^|;)\s*mask-image:linear-gradient\(to bottom,transparent,var\(--ink\) 52px\);/);
  assert.match(fade('.chat-moments-view[data-more="below"]'), /(?:^|;)\s*mask-image:linear-gradient\(to top,transparent,var\(--ink\) 52px\);/);
  assert.match(fade('.chat-moments-view[data-more="above below"]'), /(?:^|;)\s*mask-image:linear-gradient\(to bottom,transparent,var\(--ink\) 52px,var\(--ink\) calc\(100% - 52px\),transparent\);/);
  for (const sel of ['above', 'below', 'above below']) assert.match(fade(`.chat-moments-view[data-more="${sel}"]`), /-webkit-mask-image:/, sel);
});

test('chat moments: the card is the .pp-pop chrome, 320px wide and display:none at rest; three lines of the reply', () => {
  has('.chat-moment-card', 'display:none', 'gap:4px', 'width:320px', 'padding:10px 14px 12px', 'pointer-events:none');
  has('.chat-moment-card.is-open', 'display:flex');
  has('.chat-moment-title', 'font:600 13px/1.5 var(--sans)', 'text-overflow:ellipsis', 'overflow:hidden', 'white-space:nowrap');
  has('.chat-moment-desc', 'display:-webkit-box', '-webkit-box-orient:vertical', '-webkit-line-clamp:3', 'overflow:hidden', 'font:400 12px/1.55 var(--sans)', 'color:var(--ink-2)');
  has('.chat-moment-status', 'display:flex', 'align-items:center', 'gap:8px', 'font:400 12px/1.5 var(--sans)', 'color:var(--ink-2)');
  has('.chat-moment-status-text', 'text-overflow:ellipsis', 'overflow:hidden', 'white-space:nowrap');
  assert.match(moments, /\n\.chat-moment-desc\[hidden\],\.chat-moment-status\[hidden\]\{display:none;\}/, 'a line with nothing to say is not laid out');
  assert.ok(after('.chat-moment-desc{', '.chat-moment-desc[hidden],'), 'the hidden rule outranks the clamp\'s display');
  const at = css.indexOf('.chat-moment-card{');
  assert.ok(at > css.indexOf('.pp-pop{'), 'the card rules come after the chrome they narrow');
});

test('chat moments: a jump lands the message 24px under the top and rings it for 1.4s', () => {
  assert.equal(ruleBody('.chat-convo .ask-msg-user'), 'scroll-margin-top:24px;');
  assert.match(moments, /\n\.chat-convo \.ask-msg \.chat-moment-hit,\.chat-convo \.ask-msg\.chat-moment-hit\{box-shadow:0 0 0 2px var\(--ink-3\);animation:chat-moment-hit 1\.4s ease-in forwards;\}/);
  assert.match(moments, /@keyframes chat-moment-hit\{from\{box-shadow:0 0 0 2px var\(--ink-3\);\}to\{box-shadow:0 0 0 2px transparent;\}\}/);
  assert.ok(css.indexOf('.chat-convo .ask-msg .chat-moment-hit') > css.indexOf('.chat-convo .ask-msg .ask-card{animation:none;}'), 'the ring outranks the chat\'s no-animation rule');
});

test('chat moments: gone at 760px and below, still under reduced motion, and kept out of the extension\'s slices', () => {
  assert.match(moments, /@media \(max-width:760px\)\{\s*\.chat-moments\{display:none;\}\s*\}/);
  const still = moments.slice(moments.indexOf('@media (prefers-reduced-motion:reduce)'));
  assert.match(still, /\.chat-moment::before\{transition:none;\}/);
  assert.match(still, /\.chat-moment-card,\.chat-convo \.ask-msg \.chat-moment-hit,\.chat-convo \.ask-msg\.chat-moment-hit\{animation:none;\}/);
  const moving = moments.slice(0, moments.indexOf('@media (prefers-reduced-motion:reduce)')).match(/(?:transition|animation):[^;]+;/g);
  assert.deepEqual(moving, ['transition:width .12s ease-out;', 'animation:chat-moment-hit 1.4s ease-in forwards;'], 'every motion the part adds has its still rule');
  const list = JSON.parse(readFileSync(new URL('../ui/public/parts.json', import.meta.url), 'utf8')).css;
  assert.ok(list.indexOf('chat/chat-moments.css') > list.indexOf('chat/chat-home.css'), 'after pinpoint, outside the extension\'s marker slice');
  assert.equal(list.indexOf('design/design.css'), list.indexOf('chat/chat-moments.css') + 1, 'at the end of the block before Design: its header splits no other block');
});

test('chat moments: the part opens with a section header, so the block before it ends there', () => {
  assert.match(moments, /^\/\* -{3,} [^\n]*? -{3,} \*\/\n/);
});

test('design-system.md has a Chat moments entry', () => {
  const doc = readFileSync(new URL('../docs/design-system.md', import.meta.url), 'utf8');
  const at = doc.indexOf('\n### Chat moments\n');
  assert.ok(at > doc.indexOf('\n### Chat cards\n'));
  const entry = doc.slice(at, doc.indexOf('\n### ', at + 5));
  for (const word of ['ui/public/chat/moments.mjs', '.chat-moments', '760px', '.pp-pop', '`[`', '`]`', '--amber', '--red']) assert.ok(entry.includes(word), word);
});

test('the chat head\'s tool icons are one joined group, as on the run page\'s bar; the Widgets button is not in it', () => {
  const G = '.chat-head > .chat-tool-icons';
  assert.equal(ruleBody(G), 'gap:0;', 'no gap: the icons overlap by 1px');
  const icon = ruleBody(`${G} > .tool-icon`);
  for (const d of ['width:32px', 'height:32px', 'font-size:var(--fs-body)', 'background:var(--panel)', 'border-color:var(--line-2)', 'color:var(--ink)',
    'border-top-left-radius:0', 'border-bottom-left-radius:0', 'border-top-right-radius:0', 'border-bottom-right-radius:0']) {
    assert.ok(icon.includes(`${d};`), d);
  }
  // Every icon is in it, the Overview too (the run page's bar hides that one): no rule here names a kind.
  assert.doesNotMatch(bare.match(/\.chat-head > \.chat-tool-icons[^{]*\{/g).join(''), /data-tool-kind|tool-icon-overview/);
  assert.equal(ruleBody(`${G} > .tool-icon:hover:not(:disabled)`), 'background-color:var(--btn-hover);');
  assert.equal(ruleBody(`${G} > .tool-icon[aria-pressed="true"]`), 'background:var(--hover);');
  // The first icon on show takes the left corners, each later one gives them up and shows one divider; a hidden icon
  // (Design off a design chat) is skipped. The last takes the right corners.
  assert.equal(ruleBody(`${G} > .tool-icon:not([hidden])`), 'border-top-left-radius:var(--r-sm);border-bottom-left-radius:var(--r-sm);');
  assert.equal(ruleBody(`${G} > .tool-icon:not([hidden]) ~ .tool-icon:not([hidden])`),
    'margin-left:-1px; border-left-color:var(--line);border-top-left-radius:0;border-bottom-left-radius:0;');
  assert.equal(ruleBody(`${G} > .tool-icon:last-child`), 'border-top-right-radius:var(--r-sm);border-bottom-right-radius:var(--r-sm);');
  assert.equal(ruleBody(`${G} > .tool-icon:focus-visible`), 'position:relative;z-index:1;', 'a focused icon\'s ring is not painted over');
  // The Widgets button's slot is the group's sibling, never its child (ask-panel.mjs buildHead).
  const panel = readFileSync(new URL('../ui/public/ask-panel.mjs', import.meta.url), 'utf8');
  const slot = panel.indexOf("el.widgetsHead = make('span', 'chat-widgets-head');");
  const group = panel.indexOf("make('span', 'tool-icons chat-tool-icons')");
  assert.ok(slot > 0 && group > slot, 'the Widgets slot is made first, on the head, then the group');
  assert.ok(panel.slice(slot, group).includes('el.head.appendChild(el.widgetsHead);'));
});
