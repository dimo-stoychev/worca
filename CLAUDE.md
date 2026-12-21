# Worca

Guidance for coding agents working in this repository. The human-facing rules are in `CONTRIBUTING.md`.

## UI work

- Before you touch anything under `ui/public` (markup, a stylesheet, a component), use the `worca-ui` skill
  (`.claude/skills/worca-ui/SKILL.md`). The rule: feature CSS may place a library component, never change how it looks.
- `docs/design-system.md` is the reference for how Worca looks. When it and the code disagree, fix one in the same commit.
- A new look goes into the library (`ui/public/design-system/`, `tools/kit/registry.mjs`, the guide, a test), not into a feature's CSS.

## Tests

- Run the related test files, each named, not the whole suite: `node --test test/<file>.test.mjs`, or `npm run test:related`.
  CI runs the full suite on the pull request.
