// ui/public/single-flight.mjs — one request in flight, at most one waiting. A caller that awaits `call()` gets an answer
// from a run that started after its call. Calls made in the same tick share one run (an idle call starts on a microtask).

/**
 * @param {{ run: () => Promise<unknown>|unknown }} opts
 * @returns {{ call: () => Promise<void>, pending: () => boolean }}
 */
export function createSingleFlight({ run }) {
  let active = null;   // the run in flight, or one queued to start on a microtask: { started, promise }
  let queued = null;   // the follow-up while `active` has started: { promise, resolve }

  function begin() {
    const slot = { started: false, promise: null };
    active = slot;
    slot.promise = Promise.resolve().then(() => { slot.started = true; return run(); }).catch(() => {}).then(() => {
      active = null;
      if (queued) { const q = queued; queued = null; begin().promise.then(q.resolve); }
    });
    return slot;
  }

  function call() {
    if (!active) return begin().promise;
    if (!active.started) return active.promise;
    if (!queued) { queued = {}; queued.promise = new Promise((resolve) => { queued.resolve = resolve; }); }
    return queued.promise;
  }

  return { call, pending: () => active !== null };
}
