// test/verify-chat-layout-cdp.test.mjs — the Chat layout proof (tools/verify-chat-layout-cdp.mjs, #959) keeps its mock
// CLI start, both widths, the classic-scrollbar stand-in and every check the issue names, including that no part of a
// card leaves the text column and the page never scrolls sideways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('verify:chat-layout keeps its #959 checks', () => {
  const src = readFileSync(new URL('../tools/verify-chat-layout-cdp.mjs', import.meta.url), 'utf8');
  for (const needle of ["'ui', 'start', '--mock'", 'WORCA_HOME', '[1024, 1440]', '::-webkit-scrollbar{width:15px}',
    "every card's left and right edge is the text column's", 'no graph wider than its well', 'centred on its title line',
    'the composer and the column share one centre', 'nothing under the composer', 'Jump to latest sits in the band',
    'no pill and no corner past the card', '--report-only', 'no part of a card leaves the text column',
    "every graph well is as wide as its card's content", 'the page has no horizontal overflow', 'scrollWidth - innerWidth',
    'revalidateWorkflowProposal', "'.ask-wfcard .gv-well .gv-world .node'", 'opens at 0.3x at its start edge', 'no well taller than its placed graph',
    'the transcript never scrolls sideways', 'tr.scrollWidth - tr.clientWidth', 'the transcript thumb is at least', 'above the minimum the thumb stays proportional',
    'the hovered thumb fills out', "'Layout: wide answer'", "'Layout: long thread'", '--chat-scrollbar-w', 'scrollers inside the transcript stay native',
    // 02-3 Δ5: a chat with two widgets, the column at 1024 and 1440, the head's button to the chip and back.
    'writeWidgetList(', 'readWidgetDoc(', "'Layout: widgets'",
    'the widget chat holds two widgets', 'the widgets column takes 320px', 'the conversation keeps at least 480px beside the widgets',
    // Chat flow C10-C12: the widget chat follows one working and one finished run, each its own run group, first.
    // The finished one is a mock run whose Clarify question the proof answers (read from the server's hello frame).
    'a chat following one working and one finished run', "'/api/answer'", '.pendingQuestion', 'store.linkRun(wg.id,', '.chat-widgets > .chat-run-group + .chat-run-group',
    'the working one open, the finished one folded',
    "'.chat-widgets-toggle'", 'a press on the head\'s Widgets button folds the column to the chip',
    'the chip sits above the composer', 'a second press brings the column back',
    // Chat flow C18: a run in the conversation is one line.
    'the run is one line, and no large run card is drawn', '.rpc-run-line .rpc-line[data-line="started"]',
    // The tighter cards: two widgets docked under the finished run (a second write, once its id exists), every card
    // 288px with no height floor, names on two lines, the docked cards' edge, the spacing, 40px buttons, the 50px folded
    // pill, in dark and in light; and board 3's states painted into a fixture column at 1440. Variant B (tight cards,
    // loose groups): 6px inside a run with nothing drawn there, and a 1px --line-2 hairline in the middle of the 32px
    // between groups, its pseudo node's box measured (DOM.getBoxModel), in the column, with the first group hidden and
    // in the sheet the chip opens.
    'about: { run: donePid }', 'the widget chat holds two widgets docked under the finished run',
    'every card is 288px wide: the run cards, the docked cards and the loose cards', 'no open card has a height floor',
    'a long name shows two lines', "a docked card's left edge is its run card's left edge",
    'the space between two groups is 32px, inside a run 6px', 'no tie: no docked card or its head draws a ::before or ::after',
    'one 1px hairline between each two shown groups, none above the first or below the last',
    'each hairline is centred in the 32px: 16px under the group above, 15px over the next',
    'each hairline is as wide as the cards, in --line-2', 'a hairline never takes the pointer',
    'with the first group hidden, the next shown group draws no hairline',
    'in the sheet, one hairline between each two shown groups, as wide as the cards', 'Escape closes the sheet',
    'DOM.getBoxModel', '.chat-widgets-chip-open',
    "a one-line name's top is where the design puts it", 'every card button is 40px high', 'the folded run is a 50px pill',
    'widget states (board 3)', 'the detail is on its own line and ends in an ellipsis', "import('/chat/run-card-view.mjs')", "import('/chat/widget-card.mjs')",
    "setAttribute('data-theme','light')", "mode === 'column'"]) {
    assert.ok(src.includes(needle), needle);
  }
  assert.ok(!src.includes('--hide-scrollbars'), 'the proof needs classic scrollbars drawn');
  // The tie left (variant B): no check reads its line or its dots, and inside a run is 6px.
  for (const gone of ["the tie's dots", '31px in from their left edge', 'inside a run 14px']) assert.ok(!src.includes(gone), gone);
  // Only an Auto run reads the human-in-the-loop switch: on a saved workflow it never took the run past Clarify.
  assert.ok(!src.includes('humanInLoop'), 'the proof answers the mock run; it does not lean on humanInLoop');
  assert.doesNotMatch(src, /\.(?:chat|ask)-rc[ .-]/, 'no proof waits for the large run card (C18)');
  assert.ok(!src.includes('the widgets column is 280px') && !src.includes('the widgets column is 336px'), 'the column takes 320px now');
  // Widgets need no flag (plan Task 1, D18): the proof sets none, and the CLI's server serves the column as it is.
  assert.doesNotMatch(src, /chatWidgets/, 'no Labs flag for the widgets');
  // No card has a size or a height token any more (the tighter cards): the proof reads neither.
  assert.ok(!src.includes('--h-widget-') && !src.includes('dataset.size'), 'the proof reads no card size');
  assert.match(src, /const CARDLESS = \[[^\]]*'widgets'[^\]]*\]/, 'the widget chat has no message card');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(pkg.scripts['verify:chat-layout'], /tools\/verify-chat-layout-cdp\.mjs/);
});
