---
name: history-reload-window-tests
description: Read before writing or changing an app test that sends pipelines-changed, or code that reloads History on it.
paths: ui/public/app.js, test/helpers/shared-app-boot.mjs, test/helpers/history-detail-boot.mjs
updated: 2026-12-20T23:00:46.113Z
author: Denislav Prinov
---
Since the cleanup plan 1 (2026-12-21), `pipelines-changed` on the Runs page reloads History at once and then opens a
400 ms window (`historyChanged` / `openHistoryReloadWindow` in `ui/public/app.js`, delay hook
`historyReloadDelayMs`): changes inside the window only mark a reload owed, done once when it ends.

**Test helpers hide the window on purpose.** `useSharedApp`'s `recv()` (`test/helpers/shared-app-boot.mjs`) and
`deliverRows()` (`test/helpers/history-detail-boot.mjs`) call `window.__np.resetHistoryReload()` before each list change,
so a test frame stands for a change AFTER the window (six rows in five files send a second change within 400 ms and
expect an immediate reload). `fresh()` resets too. A test OF the window must send on the raw socket:
`app.wsBox.ws.dispatch('message', { data: JSON.stringify({ type: 'pipelines-changed' }) })`.

**A loaded Archived feed masks `historyFresh` guards.** `savedRunStanding` answers 'unknown' whenever the feed is
non-null but stale, so a row about "a stale History answer decides nothing" stays green with the guard deleted if any
earlier row in the shared app loaded the feed. Run such rows BEFORE any row picks Archived (the feed must be null: the
check then asks for the feed, and its fresh answer lets the mutant decide). `ui-runs-view`, `ui-runs-states` and
`ui-chat-open-run` pin none of the reload guards; `test/ui-history-reload.test.mjs` does.

**Counting Archived reads on a return to Runs:** a null feed is asked by the list paint without an in-flight check
(app.js `if (archivedView && state.historyArchived === null) loadHistoryArchived();`), and `loadHistoryArchived` queues
one more read when one is out, so a return reads it 1 or 2 times: assert `> 0` against a hop-alone control of 0.
