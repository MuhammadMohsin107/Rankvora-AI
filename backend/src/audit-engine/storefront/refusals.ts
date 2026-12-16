/**
 * ─── "Not now" is not an answer about the store ──────────────────────
 * HTTP 429 (too many requests) and the gateway errors 502, 503 and 504 say that this request was
 * not served, not that the file or page is missing. Read as answers, they scored a store 0 for
 * agents.md and llms.txt files that Shopify was serving all along. A request refused this way is
 * asked once more; refused again, whatever it was for is NOT MEASURED.
 */
export function isTemporaryRefusal(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

const DEFAULT_DELAY_MS = 2_000;
/** Kept short: the wait is spent inside the request's own time limit and the audit's step. */
const MAX_DELAY_MS = 4_000;

/**
 * How many refused requests one run asks again. Bounded because every retry is another request to
 * the merchant's shop, and counts against the Worker's limit on outgoing requests.
 */
export class RetryBudget {
  constructor(private left = 6) {}

  /** Waits as long as the answer asked (capped) and returns true, or false when no retries are left. */
  async wait(response: Response): Promise<boolean> {
    if (this.left <= 0) return false;
    this.left -= 1;
    const header = response.headers.get('retry-after');
    const seconds = header === null ? NaN : Number(header);
    await response.body?.cancel();
    const delay = Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1_000, MAX_DELAY_MS) : DEFAULT_DELAY_MS;
    await new Promise((resolve) => setTimeout(resolve, delay));
    return true;
  }
}

/** One request, asked once more when the storefront says "not now". */
export async function fetchStorefront(url: string, init: RequestInit, retries: RetryBudget): Promise<Response> {
  const response = await fetch(url, init);
  if (!isTemporaryRefusal(response.status) || !(await retries.wait(response))) return response;
  return fetch(url, init);
}
