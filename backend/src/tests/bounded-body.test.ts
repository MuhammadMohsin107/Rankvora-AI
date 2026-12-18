// ─── Reading a body without trusting its length (npm test) ───────────
// A response that arrives in chunks has no Content-Length, so its size is only learned by reading it. The shared
// reader (lib/bounded-body.ts) must stop at the cap, cancel the stream and say it was cut. These streams count how
// many chunks they were asked for, which is what shows that the whole body was never read.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readBounded, readBoundedText } from '../lib/bounded-body.js';

/** A body of `chunks` chunks of `chunkBytes` bytes, with how many were asked for and whether the reader gave up on it. */
function chunked(chunkBytes: number, chunks: number, fill = 0x61) {
  const state = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= chunks) {
        controller.close();
        return;
      }
      state.pulled += 1;
      controller.enqueue(new Uint8Array(chunkBytes).fill(fill));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { state, response: new Response(stream) };
}

describe('readBounded', () => {
  it('stops at the cap without reading the rest, cancels the stream and says it was cut', async () => {
    const { state, response } = chunked(1_000, 10_000);
    const { bytes, truncated } = await readBounded(response, 5_500);
    assert.equal(truncated, true);
    assert.equal(bytes.length, 5_500, 'exactly the first 5,500 bytes are kept');
    assert.equal(state.cancelled, true, 'the stream was cancelled, so the rest is never downloaded');
    // Six chunks cross the cap; a stream may be asked for one more ahead of the reader. Not ten thousand.
    assert.ok(state.pulled <= 8, `${state.pulled} chunks were pulled from a body of 10,000`);
  });

  it('returns a body under the cap whole, and does not cancel what ended by itself', async () => {
    const { state, response } = chunked(1_000, 3);
    const { bytes, truncated } = await readBounded(response, 5_000);
    assert.equal(truncated, false);
    assert.equal(bytes.length, 3_000);
    assert.equal(state.cancelled, false);
  });

  it('treats a body of exactly the cap as whole, and one byte more as cut', async () => {
    const fromChunks = (...sizes: number[]) => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const size of sizes) controller.enqueue(new Uint8Array(size));
        controller.close();
      },
    }));

    const exact = await readBounded(fromChunks(1_000, 1_000, 1_000, 1_000, 1_000), 5_000);
    assert.deepEqual({ length: exact.bytes.length, truncated: exact.truncated }, { length: 5_000, truncated: false });

    const over = await readBounded(fromChunks(1_000, 1_000, 1_000, 1_000, 1_000, 1), 5_000);
    assert.deepEqual({ length: over.bytes.length, truncated: over.truncated }, { length: 5_000, truncated: true });
  });

  it('reads a response with no body as empty, not cut', async () => {
    const { bytes, truncated } = await readBounded(new Response(null, { status: 204 }), 10);
    assert.deepEqual({ length: bytes.length, truncated }, { length: 0, truncated: false });
  });

  it('lets a failure part-way through the body reach the caller, as response.text() would', async () => {
    let sent = false;
    const failing = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) return controller.error(new Error('connection dropped'));
        sent = true;
        controller.enqueue(new Uint8Array(10));
      },
    }));
    await assert.rejects(readBounded(failing, 1_000), /connection dropped/);
  });
});

describe('readBoundedText', () => {
  it('reads text the way response.text() does, dropping a leading byte-order mark', async () => {
    const response = new Response(new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('<urlset/>')]));
    assert.deepEqual(await readBoundedText(response, 100), { text: '<urlset/>', truncated: false });
  });

  it('cuts text at the cap and reports it', async () => {
    const { state, response } = chunked(100, 1_000);
    const { text, truncated } = await readBoundedText(response, 250);
    assert.equal(truncated, true);
    assert.equal(text.length, 250);
    assert.equal(state.cancelled, true);
  });
});
