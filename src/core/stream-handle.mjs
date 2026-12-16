// Sending an open FileHandle as a response body. Since Node 26 a FileHandle that garbage collection closes is a fatal
// error (ERR_INVALID_STATE) instead of a deprecation warning, so a handle that is never closed takes the whole server
// down, at a moment GC picks.

import { pipeline } from 'node:stream';

/**
 * Streams bytes `start`..`end` (inclusive) of `fh` into `res` and hands the handle over: from this call on the stream
 * owns `fh` and closes it on every path, when it ends, when it fails, and when the client goes away mid-stream
 * (`pipeline` destroys the source then; `Readable.pipe` would leave it paused forever). A response already gone before
 * the call (the client left while the caller awaited `fh.stat()`) makes `pipeline` throw ERR_STREAM_UNABLE_TO_PIPE
 * synchronously; the stream is destroyed then, which closes the handle too. Never throws.
 * @param {import('node:fs/promises').FileHandle} fh
 * @param {import('node:stream').Writable} res
 * @param {{ start: number, end: number }} range
 * @returns {void}
 */
export function streamHandle(fh, res, { start, end }) {
  const stream = fh.createReadStream({ start, end, autoClose: true });
  try {
    pipeline(stream, res, () => {});
  } catch {
    stream.destroy();
  }
}
