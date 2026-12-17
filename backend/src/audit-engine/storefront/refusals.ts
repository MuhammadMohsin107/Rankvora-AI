import { env } from '../../config/env.js';

/**
 * ─── "Not now" is not an answer about the store ──────────────────────
 * HTTP 429 (too many requests) and the gateway errors 502, 503 and 504 say that this request was
 * not served, not that the file or page is missing. Read as answers, they scored a store 0 for
 * agents.md and llms.txt files that Shopify was serving all along. A request refused this way is
 * asked again, a few times and with growing pauses; refused throughout, whatever it was for is
 * NOT MEASURED.
 */
export function isTemporaryRefusal(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/** The first pause before asking again, when the storefront did not say how long to wait. It doubles each time. */
const BASE_BACKOFF_MS = 1_000;
/**
 * The longest single pause, whatever the storefront asks for. The wait is spent inside the audit's
 * step, so a storefront that says "come back in an hour" is answered with "not measured" instead.
 */
const MAX_BACKOFF_MS = 8_000;
/** Tries per request: the first, and two more. */
export const MAX_ATTEMPTS = 3;
/** Refused requests, one after another, after which the crawl stops asking this storefront. */
const GIVE_UP_AFTER = 8;
/** Asks again in one crawl. Bounded because every retry is another request to the merchant's shop and counts against the Worker's limit on outgoing requests. */
const DEFAULT_RETRIES = 12;

/** How long a `Retry-After` header asks for, in milliseconds. It is either a number of seconds or an HTTP date. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | null {
  if (header === null || header.trim() === '') return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1_000 : null;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/**
 * The pause before try number `attempt + 1`. What the storefront asked for, when it said, but never
 * more than MAX_BACKOFF_MS; otherwise 1 s, 2 s, 4 s, doubling up to the same ceiling.
 */
export function backoffMs(attempt: number, retryAfter: string | null, now = Date.now()): number {
  const asked = parseRetryAfter(retryAfter, now);
  if (asked !== null) return Math.min(asked, MAX_BACKOFF_MS);
  return Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
}

/**
 * Spaces out the requests one crawl makes to ONE storefront.
 *
 * Every request first takes a slot, and slots start at least `gapMs` apart however many requests are
 * in flight. When the storefront refuses one, `coolDown` makes EVERY request wait, not only the one
 * that was refused: three workers each backing off separately would still ask three times as often as
 * the storefront said it could take.
 */
export class StorefrontPacer {
  private nextStart = 0;
  private blockedUntil = 0;

  constructor(
    private readonly gapMs: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /** Resolves when it is this request's turn. */
  async slot(): Promise<void> {
    const reserved = Math.max(this.now(), this.nextStart);
    this.nextStart = reserved + this.gapMs;
    for (;;) {
      // Looked at again after every wait: a refusal may have set a cool-down since this slot was taken.
      const waitMs = Math.max(reserved, this.blockedUntil) - this.now();
      if (waitMs <= 0) return;
      await this.sleep(waitMs);
    }
  }

  /** No request starts for `ms`. A longer cool-down already running is kept. */
  coolDown(ms: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + ms);
  }
}

/**
 * What one crawl may spend on refused requests, and when it should stop asking altogether.
 * Shared by every request the crawl makes, so the limits are for the crawl, not for one page.
 */
export class RetryBudget {
  readonly pacer: StorefrontPacer;
  private left: number;
  private refusedInARow = 0;
  private lastRefused: number | null = null;

  constructor(retries = DEFAULT_RETRIES, pacer: StorefrontPacer = new StorefrontPacer(env.crawlDelayMs)) {
    this.left = retries;
    this.pacer = pacer;
  }

  /** Spends one retry. False when none are left. */
  take(): boolean {
    if (this.left <= 0) return false;
    this.left -= 1;
    return true;
  }

  noteAnswered(): void {
    this.refusedInARow = 0;
  }

  noteRefused(status: number): void {
    this.refusedInARow += 1;
    this.lastRefused = status;
  }

  /** True once the storefront has refused request after request: more would only add to the load. */
  get givenUp(): boolean {
    return this.refusedInARow >= GIVE_UP_AFTER;
  }

  /** The status of the most recent refusal, for saying what the storefront answered. */
  get lastRefusedStatus(): number | null {
    return this.lastRefused;
  }
}

/**
 * One request to a storefront, paced, and asked again when the storefront says "not now".
 *
 * Each try has its own time limit (`timeoutMs`), so the pauses between tries are not taken out of it.
 * The pause is the storefront's `Retry-After` when it gave one, and 1 s, 2 s, 4 s otherwise, capped.
 * Returns the last answer when it is still a refusal: the caller decides what that means.
 */
export async function fetchStorefront(url: string, init: RequestInit, retries: RetryBudget, timeoutMs: number = env.crawlTimeoutMs): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    await retries.pacer.slot();
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
    if (!isTemporaryRefusal(response.status)) {
      retries.noteAnswered();
      return response;
    }
    retries.noteRefused(response.status);
    if (attempt >= MAX_ATTEMPTS || !retries.take()) return response;
    const pause = backoffMs(attempt, response.headers.get('retry-after'));
    await response.body?.cancel();
    retries.pacer.coolDown(pause);
  }
}
