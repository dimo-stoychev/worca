// test/ui-chat-run-card.test.mjs — what the chat's large run card left behind once a run in the chat
// became one line (chat flow plan C18, test/ui-chat-run-line-row.test.mjs) and its question its own card
// (chat/run-question-card.mjs): the run question's styles (`.chat-rc-q`, drawn by the chat's question cards and the run
// question card under the Runs page's ask-card grammar), the run question card's answer path, and runModel's input over a
// run snapshot (chat/run-model-input.mjs), which the line and the cards beside the chat read.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { checkRows } from './helpers/rows.mjs';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { snapshotFromState } from '../ui/public/ask-run-card.mjs';
import { modelInput } from '../ui/public/chat/run-model-input.mjs';
import { buildChatQuestion } from '../ui/public/chat/question.mjs';
import { buildRunQuestionCard } from '../ui/public/chat/run-question-card.mjs';
import { registerAskRenderer, askRendererFor, askKindOf } from '../ui/public/ask/registry.mjs';
import { runModel } from '../src/shared/run-model.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const trackDom = useDomRelease(afterEach);
const settle = () => new Promise((r) => setTimeout(r, 0));

const agent = (id, key) => ({ id, kind: 'agent', key, x: 0, y: 0, label: key[0].toUpperCase() + key.slice(1), color: 'violet',
  ports: { inputs: [{ id: 'task', type: 'md', loop: false }], outputs: [{ id: 'out', type: 'md', when: 'always' }], await: true } });
const MANIFEST = { version: 2, template: { id: 'wf_t', name: 'T' }, graph: { nodes: [agent('n_plan', 'planner'), agent('n_impl', 'implementer'),
  { id: 'n_end', kind: 'end', key: null, x: 0, y: 0, label: 'End', color: '', ports: { inputs: [{ id: 'result', type: 'any' }], outputs: [], await: false } }],
wires: [{ id: 'w1', from: { node: 'n_plan', port: 'out' }, to: { node: 'n_impl', port: 'task' }, loop: false },
  { id: 'w2', from: { node: 'n_impl', port: 'out' }, to: { node: 'n_end', port: 'result' }, loop: false }] } };
const step = (over) => ({ key: over.executionId, stepIndex: null, cycle: 1, status: 'done', activeMs: 1000, costUsd: 0.1, startedAt: '2026-08-26T10:00:00Z', ...over });
const STATE = (over = {}) => ({ id: 'abcd1234', title: 'Fix login', projectKey: 'proj-00000001', projectDir: '/repos/proj', status: 'running', stepper: MANIFEST,
  steps: [step({ executionId: 'x:n_plan:1', nodeId: 'n_plan' }), step({ executionId: 'x:n_impl:1', nodeId: 'n_impl', status: 'running', runningSince: null, trigger: { wireIds: ['w1'] } })],
  active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }], totalCostUsd: 0.42, totalActiveMs: 65_000, startedAt: '2026-09-07T10:00:00Z', ...over });
const live = (over = {}, stateOver = {}, extras = null) => ({ ...snapshotFromState(STATE(stateOver), { now: 0, extras }), source: 'live', runId: 'run-uuid-1', ...over });
const done = (extras, over = {}) => live({ terminal: true, active: [], ...over },
  { status: 'done', active: [], steps: [step({ executionId: 'x:n_plan:1', nodeId: 'n_plan' }), step({ executionId: 'x:n_impl:1', nodeId: 'n_impl' })] }, extras);
const EX = { results: null, artifacts: [], moreArtifacts: false, pr: null };

test('the run question\'s CSS: the Runs page ask card in one column (the run side panel\'s overrides), its amber line in one rule; a narrow card wraps the answer buttons', () => {
  const css = readStyleCss();
  for (const rule of [
    '.chat-rc-q-head{margin-bottom:10px;font-size:15px;}',
    '.chat-rc-q .qpanel{margin-top:0;padding:16px;}',
    '.chat-rc-q .qpanel .qbody,.chat-rc-q .qpanel .qbody > :first-child{margin-top:0;}',
    '.chat-rc-q .qblock{grid-template-columns:minmax(0,1fr);grid-template-rows:none;column-gap:0;padding:16px;}',
    '.chat-rc-q .qpanel[data-kind="form"] .af-form{padding:16px;}',
    '.chat-rc-q .qpanel:is([data-kind="gate"],[data-kind="recovery"]){grid-template-columns:minmax(0,1fr);row-gap:16px;column-gap:0;}',
    '.chat-rc-q .gate-actions .btn{flex:0 1 auto;max-width:100%;white-space:normal;text-wrap:balance;}',
    '.chat-rc-q .qpanel[data-kind="recovery"] > .issue-detail{overflow-wrap:anywhere;}',
    '.chat-rc-q :is(.qnote,.af-grp,.ask-wfcard-warn){background:var(--panel);}',
    '.chat-rc-q .qpanel-foot{flex-wrap:wrap;row-gap:8px;}',
    // Chrome, 360 px: under `white-space:nowrap` the gate's "Don't approve another cycle and continue" (330 px wide) sat
    // at x -26..304 in a 20..340 card and read "n't approve …". flex-wrap already moves WHOLE buttons to the next row.
    '.chat-rc-q .qpanel-foot > button{max-width:100%;white-space:normal;text-wrap:balance;}',
  ]) assert.ok(css.includes(rule), rule);
  assert.doesNotMatch(css, /\.chat-rc-q \.qpanel-foot > button\{[^}]*white-space:nowrap/);
  // The question's own copies of Runs page rules are gone: the `:is(.rd-questions,.chat-rc-q)` rules draw both mounts.
  for (const gone of ['.chat-rc-q .issue{border-color', '.chat-rc-q .issue-loc{', '.chat-rc-q .qanswered{', '.chat-rc-q .qtune .select-wrap select{', '.chat-rc-q .qpanel :is(.qfree,.af-inp){']) {
    assert.ok(!css.includes(gone), `${gone} is the Runs page rule's now`);
  }
  // The user's "maybe": the cards' amber line lives in ONE rule, so dropping or swapping it is a one-line change.
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const chatRules = [...bare.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((m) => /\.chat-rc-q\b/.test(m[1]));
  assert.deepEqual(chatRules.filter((m) => /--amber-line/.test(m[2])).map((m) => m[2].trim()), ['border-color:var(--amber-line);']);
  assert.deepEqual(chatRules.filter((m) => /--amber-wash/.test(m[2])).map((m) => m[1].trim()), [], 'no amber wash in the chat question');
  // Run 4 (D21): the question is a divided section with no tint.
  assert.deepEqual(chatRules.filter((m) => /^background:var\(--amber-bg\);$/.test(m[2].trim())).map((m) => m[1].trim()), []);
  // P2's ask-card field metrics stand down inside the question, so its fields keep the Runs page's own.
  assert.ok(css.includes('.ask-card :is(select,input[type="text"],textarea):where(:not(.chat-rc-q *)){font-size:12px;padding:8px 11px;border-radius:var(--r-sm);}'));
  assert.ok(css.includes(':is(.rd-questions,.chat-rc-q) .qanswered{font:600 var(--fs-body) var(--sans);color:var(--ink);}'), 'the "K of N answered" lead is the Runs page\'s');
});

// ---- The question's styles, replayed over style.css. jsdom computes no cascade, so (as test/ui-functional-css.test.mjs
// does for `display`) the winning declaration is picked by hand: importance, then specificity, then source order. Top-level
// rules only: the Runs page's narrow @media block is not the chat's.
const CSS_TEXT = readStyleCss();
let cssRulesMemo = null;
const cssRules = () => (cssRulesMemo ??= [...new JSDOM(`<style>${CSS_TEXT}</style>`).window.document.styleSheets[0].cssRules]
  .filter((r) => typeof r.selectorText === 'string'));
/** Split at top-level separators only (never inside (), [] or quotes). */
function splitTop(s, seps) {
  const out = []; let depth = 0, quote = null, cur = '';
  for (const ch of s) {
    if (quote) { if (ch === quote) quote = null; cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[') depth++; else if (ch === ')' || ch === ']') depth--;
    if (depth === 0 && seps.includes(ch)) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}
const cmpKey = (x, y) => { for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return x[k] - y[k]; return 0; };
function specificity(sel) {
  let a = 0, b = 0, c = 0, s = sel;
  s = s.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, ' ');
  s = s.replace(/:(?:not|is|has)\(((?:[^()]|\([^()]*\))*)\)/g, (m, inner) => {
    const [x, y, z] = splitTop(inner, ',').map(specificity).sort(cmpKey).pop() ?? [0, 0, 0];
    a += x; b += y; c += z; return ' ';
  });
  s = s.replace(/\[[^\]]*\]/g, () => { b++; return ' '; });
  s = s.replace(/::[\w-]+/g, () => { c++; return ' '; });
  s = s.replace(/:[\w-]+(?:\([^)]*\))?/g, () => { b++; return ' '; });
  s = s.replace(/#[\w-]+/g, () => { a++; return ' '; });
  s = s.replace(/\.[\w-]+/g, () => { b++; return ' '; });
  for (const _ of s.matchAll(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g)) c++;
  return [a, b, c];
}
/** The value `el` (or its ::before / ::after) gets from the winning declaration of any of `props` (a shorthand and its
 *  longhands compete as one property: list the shorthand first — jsdom expands `border:0` into longhands of the same
 *  rule, so a rule counts with the first of `props` it declares). States (hover, focus) are left out. */
function cascaded(el, props, pseudo = '') {
  let best = null;
  cssRules().forEach((r, i) => {
    const p = props.find((name) => r.style.getPropertyValue(name));
    if (!p) return;
    for (const s of splitTop(r.selectorText, ',')) {
      const pe = /::(?:before|after)$/.exec(s);
      if ((pe ? pe[0] : '') !== pseudo || /:(?:hover|focus|focus-visible|focus-within|active)\b/.test(s)) continue;
      let hit = false;
      try { hit = el.matches(pe ? s.slice(0, pe.index) : s); } catch { /* a selector jsdom cannot parse styles nothing here */ }
      if (!hit) continue;
      const key = [r.style.getPropertyPriority(p) === 'important' ? 1 : 0, ...specificity(s), i];
      if (!best || cmpKey(key, best.key) > 0) best = { key, value: r.style.getPropertyValue(p) };
    }
  });
  return best ? best.value : null;
}
/** The markup app.js's renderers paint for each kind (renderClarifyBody, askFormHost, the gate and recovery step cards,
 *  the workflow body), as far as the question's styles reach — the form's group box (widgets-layout.mjs groupWidget),
 *  the workflow's "Round N revised" echo and its proposal warnings (renderWorkflowBody, auto-proposal.mjs) included. */
const ASK_HTML = {
  clarify: '<div class="qpanel-head"><b>Questions</b></div><div class="qblock"><div class="qtext"><span class="qn">1</span>Which port?</div><div class="qopts"><button type="button" class="qopt" data-key="A"><span class="qopt-txt">8080</span></button></div><input class="qfree" type="text"></div><div class="qpanel-foot"><span class="qanswered">0 of 1 answered</span><button type="button" class="btn btn-primary" data-qpanel-submit>Submit</button></div>',
  form: '<div class="qpanel-head"><b>A form</b></div><div class="qbody"><div class="af-form"><div class="af-grp"><h3 class="af-grp-title">Scope</h3><div class="af-fld"><label class="af-label">Name</label><input type="text" class="af-inp"></div></div></div><div class="qpanel-foot"><span class="qanswered">0 of 1 answered</span><button type="button" class="btn btn-primary" data-qpanel-submit>Submit</button></div></div>',
  gate: '<div class="qpanel-head"><b>Cycle gate</b></div><div class="gate-intro">This cycle reached its limit.</div><ul class="issues"><li class="issue sev-major"><div class="issue-head"><span class="issue-sev">major</span><span class="issue-title">Login leaks</span></div><div class="issue-loc">srv.mjs:12</div></li></ul><div class="qpanel-foot gate-actions"><button type="button" class="btn gate-continue">Don\'t approve another cycle and continue</button><button type="button" class="btn btn-primary gate-another">I approve another cycle</button></div>',
  recovery: '<div class="qpanel-head"><b>Step failed</b></div><div class="gate-intro">This step could not reach the model.</div><div class="issue-detail">429 rate limited</div><div class="qpanel-foot gate-actions"><button type="button" class="btn recovery-pause">Pause run</button><button type="button" class="btn btn-primary recovery-retry">Retry</button></div>',
  workflow: '<div class="qpanel-head"><b>Workflow</b></div><div class="qbody"><div class="ask-wfcard-body"><div class="qnote"><b>Round 1 revised: </b>“skip the docs step”</div><div class="ask-wfcard-warnings"><div class="ask-wfcard-warn">This project\'s saved settings for that workflow are not applied to Auto runs.</div></div></div></div><textarea class="qfree qfree-area" hidden></textarea><div class="qpanel-foot"><button type="button" class="btn btn-danger wf-cancel">Cancel run</button><button type="button" class="btn btn-primary wf-accept" data-qpanel-submit>Accept &amp; run</button></div>',
};
const ASK_KINDS = Object.keys(ASK_HTML);
/** Both mounts of one kind in one document: the chat's — the run question card (chat/run-question-card.mjs) with the
 *  kind's body, painted as app.js chatPaintQuestion → renderQpanel does (data-kind stamped) — and the Runs page's
 *  (index.html's `.rd-glance > .rd-questions`). `qbody`: the chat's other question hosts' markup instead (the old run
 *  card's, chat/question.mjs's and design/chat.mjs's: the heading, then a `.chat-rc-qbody` holding the panel). */
function askMounts(kind, { qbody = false } = {}) {
  const doc = trackDom(new JSDOM('<!doctype html><html><body></body></html>')).window.document;
  let chat;
  if (qbody) {
    chat = doc.createElement('section');
    chat.className = 'chat-rc-q';
    chat.innerHTML = `<h3 class="chat-rc-q-head">A question from Plan</h3><div class="chat-rc-qbody"><div class="qpanel${kind === 'workflow' ? ' qpanel-workflow' : ''}" data-kind="${kind}">${ASK_HTML[kind]}</div></div>`;
  } else {
    const pq = { id: 'q-1', kind };
    const snap = { source: 'live', runId: 'r1', pipelineId: 'p1', status: 'running', pendingQuestion: pq, run: { status: 'running', pendingQuestion: pq } };
    const store = { get: () => snap, byPipeline: () => snap, subscribe: () => () => {} };
    const painter = {
      paintQuestion(ref, host) {
        const p = host.querySelector('.qpanel');
        p.dataset.kind = kind;
        p.classList.toggle('qpanel-workflow', kind === 'workflow');
        p.innerHTML = ASK_HTML[kind];
        p.classList.remove('hidden');
        return { id: 'q-1', kind, heading: 'A question from Plan', step: 'Plan' };
      },
      releaseQuestion() {},
    };
    const block = { kind: 'card', id: 'card_0000000a', state: 'proposed', card: { type: 'run-question', run: 'p1', runId: 'r1', questionId: 'q-1', step: 'Plan', questionKind: kind, summary: 'A question' } };
    chat = buildRunQuestionCard(block, { doc, runStore: store }, painter).el;
  }
  doc.body.appendChild(chat);
  const runs = doc.createElement('div');
  runs.className = 'rd-glance';
  runs.innerHTML = `<div class="rd-questions"><h3 class="rd-ask-head">A question from Plan</h3><div class="qpanel" data-kind="${kind}">${ASK_HTML[kind]}</div></div>`;
  doc.body.appendChild(runs);
  return { chat, runs: runs.querySelector('.rd-questions') };
}

test('the \'qbody\' mount above is the markup buildChatQuestion builds (heading, then the body holding the panel)', () => {
  const doc = trackDom(new JSDOM('<!doctype html><html><body></body></html>')).window.document;
  const { el } = buildChatQuestion(doc, { id: 'q', heading: 'A question', questions: [], submitLabel: () => 'Submit', onSubmit: () => {} });
  assert.ok(el.matches('section.chat-rc-q'));
  assert.ok(el.querySelector(':scope > h3.chat-rc-q-head'));
  assert.ok(el.querySelector(':scope > .chat-rc-qbody > .qpanel[data-kind]'));
});

// The large run card's "one border level" (its question bare inside the card's divided sections) left with that card: the
// run question card is a card of its own in the conversation, so its question keeps the Runs page's boxes.
test('the run question\'s CSS: the pill footer keeps its 1px amber line, the boxes the Runs page washes amber sit on white with their amber line, and no amber wash anywhere in the chat question', async () => {
  const look = (el) => ({ bg: cascaded(el, ['background', 'background-color']), line: cascaded(el, ['border', 'border-color']) });
  await checkRows(ASK_KINDS.map((kind) => ({ name: kind, run: () => {
    const { chat, runs } = askMounts(kind);
    assert.equal(chat.hidden, false, 'precondition: the question shows');
    assert.equal(chat.querySelector('.qpanel').classList.contains('hidden'), false, 'precondition: its body is painted');
    if (kind === 'clarify' || kind === 'form') {
      assert.deepEqual(look(chat.querySelector('.qpanel-foot')), { bg: 'var(--panel)', line: 'var(--amber-line)' }, 'the pill footer');
      assert.deepEqual(look(runs.querySelector('.qpanel-foot')), { bg: 'var(--panel)', line: '1px solid var(--line)' }, 'the Runs page keeps its grey line');
    }
    for (const el of [chat, ...chat.querySelectorAll('*')]) {
      assert.doesNotMatch(cascaded(el, ['background', 'background-color']) || '', /amber-wash/, `no amber wash: ${el.tagName} ${el.className}`);
    }
    // Boxes inside the question that the Runs page washes amber: a form's group, a workflow's revise echo and its proposal
    // warnings. In the chat they sit on white with their own amber line (a warning keeps its amber ink).
    for (const [sel, wash] of { form: [['.af-grp', '--amber-wash-2']], workflow: [['.qnote', '--amber-wash-2'], ['.ask-wfcard-warn', '--amber-wash']] }[kind] ?? []) {
      const [x, y] = [chat.querySelector(sel), runs.querySelector(sel)];
      assert.ok(x && y, `precondition: ${kind} paints ${sel}`);
      assert.deepEqual(look(x), { bg: 'var(--panel)', line: '1px solid var(--amber-line)' }, `chat ${sel}`);
      assert.deepEqual(look(y), { bg: `var(${wash})`, line: '1px solid var(--amber-line)' }, `Runs page ${sel} keeps its wash`);
    }
    const warn = chat.querySelector('.ask-wfcard-warn');
    if (warn) assert.equal(cascaded(warn, ['color']), 'var(--amber-ink)');
  } })));
});

test('the run question\'s CSS: the question heading is the Runs page heading (amber disc and glyph, red for a failed step); one column like the run side panel; the Runs page fields, issue and answered lead', async () => {
  await checkRows([
    { name: 'the heading: the disc and the glyph, red on a recovery; the Runs page heading keeps its own', run: () => {
      // The red disc needs the panel inside a `.chat-rc-qbody` (run-detail.css): every chat question host has that body,
      // the run question card too (`false`: the real card).
      for (const [kind, qbody] of [['clarify', false], ['recovery', false], ['clarify', true], ['recovery', true]]) {
        const { chat, runs } = askMounts(kind, { qbody });
        const tone = kind === 'recovery' ? 'red' : 'amber';
        for (const head of [chat.querySelector('.chat-rc-q-head'), runs.querySelector('.rd-ask-head')]) {
          assert.equal(cascaded(head, ['background', 'background-color'], '::before'), `var(--${tone}-bg)`, `${kind} ${head.className} disc`);
          assert.equal(cascaded(head, ['background', 'background-color'], '::after'), `var(--${tone}-ink)`, `${kind} ${head.className} glyph`);
          assert.equal(cascaded(head, ['padding']), '0px 4px 0px 52px', `${head.className}: the text clears the disc`);
        }
      }
    } },
    { name: 'one column: the question over its answers, the decision over its issues, a severity chip over its text, answers that shrink', run: () => {
      const { chat: c, runs: r } = askMounts('clarify');
      const cols = (el) => cascaded(el, ['grid-template-columns']);
      assert.equal(cols(c.querySelector('.qblock')), 'minmax(0,1fr)');
      assert.equal(cols(r.querySelector('.qblock')), '380px minmax(0,1fr)', 'the Runs page keeps its two columns');
      assert.equal(cascaded(c.querySelector('.qopts'), ['grid-column']), '1');
      assert.equal(cascaded(c.querySelector('.qfree'), ['grid-column']), '1');
      const { chat: g, runs: gr } = askMounts('gate');
      assert.equal(cols(g.querySelector('.qpanel')), 'minmax(0,1fr)');
      assert.equal(cols(gr.querySelector('.qpanel')), '380px minmax(0,1fr)');
      assert.equal(cascaded(g.querySelector('.issues'), ['grid-column']), '1');
      assert.equal(cols(g.querySelector('.issue')), 'minmax(0,1fr)');
      assert.equal(cols(gr.querySelector('.issue')), '92px minmax(0,1fr)');
      assert.equal(cascaded(g.querySelector('.issue-title'), ['grid-column']), '1');
      for (const btn of g.querySelectorAll('.gate-actions .btn')) assert.equal(cascaded(btn, ['flex']), '0 1 auto', btn.className);
      assert.equal(cascaded(gr.querySelector('.gate-actions .btn'), ['flex']), '0 0 auto');
      // The model's own words are mono and pre-wrap: a long JSON or URL token breaks inside the card, never past its edge.
      const { chat: rc, runs: rr } = askMounts('recovery');
      assert.equal(cascaded(rc.querySelector('.qpanel > .issue-detail'), ['overflow-wrap']), 'anywhere');
      assert.equal(cascaded(rr.querySelector('.qpanel > .issue-detail'), ['overflow-wrap']), null, 'the Runs page box is unchanged');
    } },
    { name: 'the Runs page fields (P2\'s ask-card metrics stand down), its stripe-less issue and its answered lead', run: () => {
      for (const kind of ASK_KINDS) {
        const { chat, runs } = askMounts(kind);
        for (const sel of ['.qblock > .qfree', '.af-inp', '.qfree-area', '.issue-loc', '.qanswered', '.gate-intro', '.qopt', '.qtext']) {
          const [a, b] = [chat.querySelector(sel), runs.querySelector(sel)];
          if (!a) continue;
          for (const props of [['padding'], ['border-radius'], ['font', 'font-size'], ['color']]) {
            assert.equal(cascaded(a, props), cascaded(b, props), `${kind} ${sel} ${props.at(-1)}`);
          }
        }
        const issue = chat.querySelector('.issue');
        if (issue) {
          assert.equal(cascaded(issue, ['border', 'border-color', 'border-left-color']), 'var(--line)', 'no coloured stripe');
          assert.equal(cascaded(issue, ['border', 'border-width', 'border-left-width']), '1px');
        }
      }
      const { chat } = askMounts('clarify');
      assert.equal(cascaded(chat.querySelector('.qblock > .qfree'), ['padding']), '6px 12px', 'run 4 D7: the shared 32px field');
      assert.equal(cascaded(chat.querySelector('.qanswered'), ['color']), 'var(--ink)');
    } },
  ]);
});

test('step card CSS: inside a question panel the head title wraps (375 px) and never overflows the card', () => {
  const css = readStyleCss();
  // The rule whose selector is exactly `sel` (it starts its line): a longer selector ending in it, like the stop
  // host's `.chat-rc-stop-q .qpanel .step-head`, is another rule.
  const rule = (sel) => { const m = css.match(new RegExp(`(?<![^}\\n])${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`)); return m ? m[1] : ''; };
  assert.match(rule('.qpanel .step-head .ask-mcard-title'), /white-space:normal/);
  assert.match(rule('.qpanel .step-head .ask-mcard-title'), /min-width:0/);
  assert.match(rule('.qpanel .step-head'), /flex-wrap:wrap/);
  assert.match(rule('.qpanel .step-head'), /height:auto/);
});

test('the run question card: an answer that does not land says "Answer not sent", and the run\'s next frame keeps it said', async () => {
  const doc = trackDom(new JSDOM('<!doctype html><html><body></body></html>')).window.document;
  const pq = { id: 'q-1', kind: 'questions', questions: [{ question: 'Which port?' }] };
  const subs = new Set();
  const snap = { source: 'live', runId: 'r1', pipelineId: 'p1', status: 'running', pendingQuestion: pq, run: { status: 'running', pendingQuestion: pq } };
  const store = { get: (id) => (id === 'r1' ? snap : null), byPipeline: (pid) => (pid === 'p1' ? snap : null),
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); } };
  const sent = [];
  const controls = {
    paintQuestion(ref, host) {
      const panel = host.querySelector('.qpanel');
      if (!panel.dataset.qid) { panel.innerHTML = '<button type="button" class="btn btn-primary" data-qpanel-submit>Submit</button>'; panel.dataset.qid = pq.id; }
      panel.classList.remove('hidden');
      return { id: pq.id, kind: 'clarify', heading: 'A question from Plan', step: 'Plan' };
    },
    releaseQuestion() {},
    answer: async (ref, qid, payload) => { sent.push([ref.runId, qid, payload]); return false; },
  };
  registerAskRenderer('clarify', { render() {}, collect: () => ({ answers: [] }) });
  const block = { kind: 'card', id: 'card_0000000e', state: 'proposed', card: { type: 'run-question', run: 'p1', runId: 'r1', questionId: pq.id, step: 'Plan', questionKind: 'questions', summary: 'Which port?' } };
  const card = buildRunQuestionCard(block, { doc, runStore: store }, controls);
  doc.body.appendChild(card.el);
  card.el.querySelector('[data-qpanel-submit]').click();
  await settle(); await settle();
  assert.equal(sent.length, 1, 'the answer was sent once');
  const err = card.el.querySelector('.chat-rc-q-err');
  assert.equal(err.hidden, false, 'Answer not sent');
  for (const fn of [...subs]) fn('r1', 'state');
  assert.equal(err.hidden, false, 'a repaint on the run\'s next frame keeps the error said');
  card.dispose();
});

test('the run question card: a question with its own registered renderer paints through it, and its Submit sends what that renderer collects', async () => {
  const doc = trackDom(new JSDOM('<!doctype html><html><body></body></html>')).window.document;
  const seen = { render: 0, collect: 0 };
  registerAskRenderer('plan', {
    render(panel, pq) { seen.render += 1; panel.innerHTML = `<div class="attached-body">${pq.plan.attached.features.length}</div><button class="btn btn-primary" data-qpanel-submit>Approve</button>`; },
    collect() { seen.collect += 1; return { decision: 'approve' }; },
  });
  const pq = { id: 'p-1', kind: 'plan', nodeId: 'n_plan', plan: { port: 'plan', round: 1, attached: { features: [{ seq: 1, title: 'Invites', criteriaCount: 2, agreed: false }] } } };
  const snap = { source: 'live', runId: 'r1', pipelineId: 'p1', status: 'running', pendingQuestion: pq, run: { status: 'running', pendingQuestion: pq } };
  const store = { get: (id) => (id === 'r1' ? snap : null), byPipeline: (pid) => (pid === 'p1' ? snap : null), subscribe: () => () => {} };
  const sent = [];
  // app.js chatPaintQuestion → renderQpanel: askRendererFor(askKindOf(pq)).render(panel, pq).
  const controls = {
    paintQuestion(ref, host) {
      const panel = host.querySelector('.qpanel');
      if (!panel.dataset.qid) { askRendererFor(askKindOf(pq)).render(panel, pq); panel.dataset.qid = pq.id; }
      panel.classList.remove('hidden');
      return { id: pq.id, kind: askKindOf(pq), heading: 'Agree the requirements', step: 'Planner' };
    },
    releaseQuestion() {},
    answer: async (ref, qid, payload) => { sent.push([qid, payload]); return true; },
  };
  const block = { kind: 'card', id: 'card_0000000f', state: 'proposed', card: { type: 'run-question', run: 'p1', runId: 'r1', questionId: pq.id, step: 'Planner', questionKind: 'plan', summary: 'Agree the requirements' } };
  const card = buildRunQuestionCard(block, { doc, runStore: store }, controls);
  doc.body.appendChild(card.el);
  assert.equal(seen.render, 1, 'the plan renderer drew the question');
  assert.equal(card.el.querySelector('.attached-body').textContent, '1');
  card.el.querySelector('.btn-primary').click();
  await settle(); await settle();
  assert.equal(seen.collect, 1);
  assert.deepEqual(sent, [['p-1', { decision: 'approve' }]]);
  card.dispose();
});

test('modelInput: the snapshot\'s status, question and PR win over a stale raw run; a Folder run, a run without a project and a git run while git is missing read Finished words', async () => {
  const doc = trackDom(new JSDOM('<!doctype html><html><body></body></html>')).window.document;
  const state = (s) => runModel(modelInput(s, String(s.status || ''), null, doc), { now: 0 }).state;
  const line = (s) => runModel(modelInput(s, String(s.status || ''), null, doc), { now: 0 }).line;
  await checkRows([
    { name: 'the snapshot\'s status wins over a raw run that still reads running', run: () => {
      const s = live({ status: 'paused' });
      assert.equal(s.run.status, 'running', 'precondition: the raw run is stale');
      assert.equal(state(s), 'paused');
    } },
    { name: 'a finished live run with an open PR on the snapshot reads In review, as the list does', run: () => {
      assert.equal(state(live({ status: 'done', pr: { url: 'https://github.com/acme/app/pull/759', number: 759, state: 'OPEN' }, run: { status: 'done', endReached: true } })), 'in-review');
    } },
    { name: 'a git run with git: Ready', run: () => {
      assert.equal(state(done(EX)), 'ready');
    } },
    { name: 'a Folder run that was applied: Applied · 3 files changed', run: () => {
      const CH = { state: 'applied', counts: { added: 2, modified: 1, deleted: 0 } };
      assert.match(line(done({ ...EX, changes: CH }, { workMode: 'folder', changes: CH })), /^Applied · 3 files changed/);
    } },
    { name: 'a run without a project: Finished', run: () => {
      assert.match(line(done(EX, { workMode: 'none' })), /^Finished/);
    } },
    { name: 'a git run while git is missing: Finished', run: () => {
      doc.documentElement.dataset.git = 'off';
      try { assert.match(line(done(EX)), /^Finished/); } finally { delete doc.documentElement.dataset.git; }
      assert.doesNotMatch(line(done(EX)), /^Finished/, 'with git back it is ready to ship');
    } },
  ]);
});
