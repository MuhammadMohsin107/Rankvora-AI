/**
 * ─── Reading a response body without trusting its length ─────────────
 *
 * A response that arrives in chunks has no Content-Length, so how long it is can only be learned by
 * reading it — and `await response.text()` reads all of it before anything can be checked. A storefront,
 * a sitemap or a file on someone else's server can therefore make this process hold a body of any
 * size in memory (a Worker has 128 MB) before a size limit is even looked at.
 *
 * These read the body as it arrives and stop at `maxBytes`: the stream is cancelled, so the rest is
 * never downloaded, and the caller is told the body was cut. A Content-Length that is over the limit
 * is still worth checking first (it saves the request), but it is only a claim: this is what holds
 * when it is missing or false.
 */

export interface BoundedBody {
  /** The whole body, or its first `maxBytes` bytes when it was longer. */
  bytes: Buffer;
  /** True when the body was longer than `maxBytes` and reading stopped there. */
  truncated: boolean;
}

/**
 * The body as bytes, at most `maxBytes` of it. A body of exactly `maxBytes` is whole; one more byte
 * and it is cut at `maxBytes` and `truncated` is set. A response with no body is empty, not cut.
 * A read that fails part-way (a timeout aborting the request, a dropped connection) throws, as
 * `response.text()` does.
 */
export async function readBounded(response: Response, maxBytes: number): Promise<BoundedBody> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: Buffer.alloc(0), truncated: false };

  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      // Keep what still fits, so the caller sees exactly the first `maxBytes` bytes, then stop asking for more.
      if (maxBytes > size) chunks.push(value.subarray(0, maxBytes - size));
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return { bytes: Buffer.concat(chunks), truncated };
}

/**
 * The body as text, read the way `response.text()` reads it (UTF-8, a leading byte-order mark dropped),
 * at most `maxBytes` of it. A multi-byte character cut by the limit ends the text as U+FFFD.
 */
export async function readBoundedText(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  const { bytes, truncated } = await readBounded(response, maxBytes);
  return { text: new TextDecoder().decode(bytes), truncated };
}
