// test/builtin-workflows-layout.test.mjs — no shipped graph draws one card over another. Walks every built-in graph
// object, measuring each card as the canvas draws it: the label row above the box, then `nodeSize` over the real
// sidecar ports. The old Shaper's derived graphs (its requirements variants, the Test writer) left with it (08-12a).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as builtins from '../src/core/graph/builtin-workflows.mjs';
import { SEED_TEMPLATES } from '../src/core/graph/seed-templates.mjs';
import { GRAPH_ARCHITECTURE_WORKFLOW } from '../src/core/graph/architecture-workflow.mjs';
import { GRAPH_PRESENTATION_WORKFLOW } from '../src/core/graph/presentation-workflow.mjs';
import { GRAPH_PROMO_VIDEO_WORKFLOW } from '../src/core/graph/promo-video-workflow.mjs';
import { GRAPH_BUILD_PLAN_WORKFLOW } from '../src/core/graph/build-plan-workflow.mjs';
import { GRAPH_SHAPER_WORKFLOW } from '../src/core/graph/shaper-workflow.mjs';
import { registryPortsFn } from '../src/core/graph/registry-ports.mjs';
import { loadAgentRegistry } from '../src/core/agent-registry.mjs';
import { loadScriptRegistry } from '../src/core/script-registry.mjs';
import { nodeSize, LABEL_H, NODE_W } from '../src/shared/graph/geometry.mjs';

/** Cards side by side keep this much air; stacked cards keep the lower card's label row plus CLEAR_Y. */
const CLEAR_X = 8;
const CLEAR_Y = 1;

const ports = registryPortsFn(
  loadAgentRegistry(undefined, { userAgentsDir: null }),
  loadScriptRegistry({ userScriptsDir: null, includePlugins: false }),
);

const SHIPPED = [
  ...Object.values(builtins).filter((v) => Array.isArray(v?.nodes)),
  ...SEED_TEMPLATES, GRAPH_ARCHITECTURE_WORKFLOW, GRAPH_PRESENTATION_WORKFLOW, GRAPH_PROMO_VIDEO_WORKFLOW, GRAPH_BUILD_PLAN_WORKFLOW,
  GRAPH_SHAPER_WORKFLOW,
];

/** Every pair of cards of `graph` that touch, as "a over b". */
function collisions(graph) {
  const rects = graph.nodes.map((n) => {
    const p = ports(n);
    assert.ok(p.inputs.length + p.outputs.length > 0, `${graph.id}/${n.id}: no ports, so its size would be a guess`);
    return { id: n.id, left: n.x, right: n.x + NODE_W, top: n.y - LABEL_H, bottom: n.y + nodeSize(n, p).h };
  });
  const apart = (a, b) => b.left - a.right >= CLEAR_X || a.left - b.right >= CLEAR_X
    || b.top - a.bottom >= CLEAR_Y || a.top - b.bottom >= CLEAR_Y;
  return rects.flatMap((a, i) => rects.slice(i + 1).filter((b) => !apart(a, b)).map((b) => `${a.id} over ${b.id}`));
}

test('no built-in graph draws one card over another', () => {
  assert.ok(SHIPPED.length >= 18, `walked ${SHIPPED.length} shipped graphs`);
  const found = SHIPPED.map((g) => [g.id, g]).flatMap(([name, g]) => collisions(g).map((c) => `${name}: ${c}`));
  assert.deepEqual(found, [], found.join('\n'));
});
