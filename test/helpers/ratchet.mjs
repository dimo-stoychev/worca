// test/helpers/ratchet.mjs — a list of known offenders that only shrinks: a found entry that is not listed fails
// (new), a listed entry that is not found fails (stale). `messages.extra` / `messages.stale` replace the default
// wording; each is a string or a function of the offending list.
import assert from 'node:assert/strict';

export function ratchet(found, listed, what, messages = {}) {
  const extra = found.filter((s) => !listed.includes(s));
  const stale = listed.filter((s) => !found.includes(s));
  const say = (m, list, dflt) => (typeof m === 'function' ? m(list) : m ?? dflt);
  assert.deepEqual(extra, [], say(messages.extra, extra, `new ${what}: fix it in the code (test/fixtures/ui-debt/guide-rules.json only shrinks)`));
  assert.deepEqual(stale, [], say(messages.stale, stale, `${what} no longer in the code: remove it from test/fixtures/ui-debt/guide-rules.json`));
}
