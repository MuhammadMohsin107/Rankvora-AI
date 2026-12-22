import { StoreDataError } from './types.js';

/**
 * Shopify releases a new Admin API version quarterly and supports each for ~12 months.
 * 2026-07 is the current stable (accessible until 2026-07-16 + 12 months). The version this
 * client previously pinned, 2025-01, stopped being accessible in January 2026.
 *
 * Bump this deliberately, not automatically: a new version can change field names, and the
 * queries in shopify.queries.ts are written against THIS version.
 */
export const SHOPIFY_API_VERSION = '2026-07';

/** Injectable so tests can drive pagination / 429 / malformed-response paths without network. */
export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<Response>;

export interface ShopifyClientOptions {
  shopDomain: string;
  accessToken: string;
  /**
   * Called when Shopify answers 401 to the token in use, with that token. It returns the token to send
   * instead, or throws the StoreDataError that says why none can be had. Given, a request that outlives
   * its one-hour token goes on with a renewed one instead of failing a connection that is fine. Not
   * given, a 401 is final, as it always was (a client made from a token just issued has nothing to renew).
   */
  renewToken?: (rejected: string) => Promise<string>;
  /**
   * Called when a token Shopify rejected could not be made to work (the renewed one was rejected too, or
   * there was no way to renew), so the connection can be marked as needing the merchant. Failures in it
   * are ignored: the request is already failing with the right error.
   */
  onRevoked?: () => Promise<void>;
  fetchImpl?: FetchLike;
  /** Overridable so tests don't actually sleep through backoff. */
  sleepImpl?: (ms: number) => Promise<void>;
  maxRetries?: number;
  /** How long one request may take before it is given up on and retried. Default 45 seconds. */
  requestTimeoutMs?: number;
}

export interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

export interface Connection<T> {
  nodes: T[];
  pageInfo: PageInfo;
}

/** Shopify's GraphQL calculated-cost extension, returned on every successful response. */
interface ThrottleStatus {
  maximumAvailable: number;
  currentlyAvailable: number;
  restoreRate: number;
}

interface CostExtension {
  requestedQueryCost?: number;
  actualQueryCost?: number;
  throttleStatus?: ThrottleStatus;
}

interface GraphQLBody<T> {
  data?: T;
  errors?: Array<{ message?: string; extensions?: { code?: string } }> | string;
  extensions?: { cost?: CostExtension };
}

/**
 * What one client has spent against Shopify's query-cost bucket so far. Every number is read from
 * Shopify's own `extensions.cost` answers or from this client's own clock; nothing is estimated.
 *
 * WHY IT IS KEPT: a catalogue read is bounded by the bucket's restore rate, not by our code or the
 * network. Without these counts an operator looking at a slow audit cannot tell "Shopify made us
 * wait" from "we asked for too much", so the audit records them in its metadata.
 */
export interface ShopifyApiUsage {
  /** Requests that reached Shopify and were answered, retries included. */
  requests: number;
  /** Sum of `requestedQueryCost` over answered requests, where Shopify reported one. */
  requestedCost: number;
  /** Sum of `actualQueryCost` — what the bucket was really charged — where Shopify reported one. */
  actualCost: number;
  /** Milliseconds this client slept for the bucket: pre-emptive refills and THROTTLED retries. */
  throttleWaitMs: number;
  /** Shopify's own description of the bucket, from the last answer that carried one. */
  bucket: { maximumAvailable: number; restoreRate: number } | null;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Shopify caps every connection at 250 nodes per page. */
const MAX_PAGE_SIZE = 250;

/**
 * The longest one Shopify request may take. A product page is a few megabytes and normally comes back in
 * a few seconds; with no limit at all, a connection that simply stopped answering held the whole
 * analysis — and the merchant's progress bar — in place until the platform's own hour-long cut-off.
 * Timing out turns it into the ordinary network failure the retry loop below already handles.
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 45_000;

/** Start pausing once the shop's query-cost bucket drops below this fraction of its maximum. */
const THROTTLE_FLOOR = 0.2;

/** A Retry-After longer than this is not waited out inside one request; the retry ladder gives up instead. */
const MAX_RETRY_AFTER_MS = 30_000;

/** Retry-After as seconds (number or HTTP-date, RFC 9110). Anything unreadable falls back to 2 s. */
function parseRetryAfterSeconds(header: string | null): number {
  if (header === null || header.trim() === '') return 2;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.max(0, (date - Date.now()) / 1000);
  return 2;
}

export class ShopifyClient {
  private readonly shopDomain: string;
  /** Not readonly: a 401 on an expired token swaps in a renewed one, and every later request uses it. */
  private accessToken: string;
  private readonly renewToken: ShopifyClientOptions['renewToken'];
  private readonly onRevoked: ShopifyClientOptions['onRevoked'];
  private readonly fetchImpl: FetchLike;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private readonly requestTimeoutMs: number;
  private readonly spent: ShopifyApiUsage = { requests: 0, requestedCost: 0, actualCost: 0, throttleWaitMs: 0, bucket: null };
  /** Serializes calls so we never burst past Shopify's leaky bucket. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(options: ShopifyClientOptions) {
    this.shopDomain = options.shopDomain;
    this.accessToken = options.accessToken;
    this.renewToken = options.renewToken;
    this.onRevoked = options.onRevoked;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
    this.maxRetries = options.maxRetries ?? 3;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private endpoint(): string {
    return `https://${this.shopDomain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;
  }

  /** All requests funnel through one promise chain: Shopify's cost budget is per-shop, so
   * issuing them serially (plus cost-driven throttling) is what keeps us inside it. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.chain.then(task, task);
    this.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /**
   * One GraphQL request, with transport-level retries. Returns the parsed `data` payload.
   *
   * Retries cover the genuinely transient conditions only — network failure, HTTP 429, HTTP 5xx,
   * and a THROTTLED GraphQL error. A revoked token or a rejected query is permanent and is
   * surfaced immediately rather than retried three times first.
   *
   * A 401 is the one answer that is retried differently: once per call, with a renewed token, when the
   * client was given a way to get one (`renewToken`). That is safe even for a write, because a 401
   * means Shopify refused the request before running it.
   */
  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    return this.enqueue(async () => {
      let attempt = 0;
      let renewed = false;

      for (;;) {
        let response: Response;
        try {
          response = await this.fetchImpl(this.endpoint(), {
            method: 'POST',
            headers: {
              'X-Shopify-Access-Token': this.accessToken,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ query, variables }),
            signal: AbortSignal.timeout(this.requestTimeoutMs),
          });
        } catch (error) {
          // Network-level failure (DNS, timeout, connection reset) — transient by nature.
          if (attempt >= this.maxRetries) {
            throw new StoreDataError('API_UNAVAILABLE', `Shopify request failed: ${error instanceof Error ? error.message : 'network error'}`, true);
          }
          attempt += 1;
          await this.sleepImpl(250 * 2 ** attempt);
          continue;
        }

        if (response.status === 401) {
          if (this.renewToken && !renewed) {
            renewed = true;
            const rejected = this.accessToken;
            const next = await this.renewToken(rejected);
            if (next !== rejected) {
              this.accessToken = next;
              continue;
            }
          }
          // The token was refused and nothing better could be had (a renewed token refused as well, or
          // no way to renew one). The connection is flagged for the merchant; a failure to do so must
          // not replace the answer this request is about to give.
          await this.onRevoked?.().catch(() => undefined);
          throw new StoreDataError('TOKEN_REVOKED', 'Shopify access token is invalid or was revoked — the merchant must reconnect the store', false);
        }
        if (response.status === 403) {
          throw new StoreDataError('MISSING_SCOPES', 'Shopify denied access to this resource — the app is missing a required scope', false);
        }
        if (response.status === 429) {
          if (attempt >= this.maxRetries) throw new StoreDataError('RATE_LIMITED', 'Shopify rate limit exceeded after retries', true);
          const retryAfter = parseRetryAfterSeconds(response.headers.get('Retry-After'));
          attempt += 1;
          await this.sleepImpl(Math.min(MAX_RETRY_AFTER_MS, Math.max(1000, retryAfter * 1000)));
          continue;
        }
        if (response.status >= 500) {
          if (attempt >= this.maxRetries) throw new StoreDataError('API_UNAVAILABLE', `Shopify API error ${response.status}`, true);
          attempt += 1;
          await this.sleepImpl(250 * 2 ** attempt);
          continue;
        }
        if (!response.ok) {
          throw new StoreDataError('API_UNAVAILABLE', `Shopify API error ${response.status}`, false);
        }

        let body: GraphQLBody<T>;
        try {
          body = (await response.json()) as GraphQLBody<T>;
        } catch {
          throw new StoreDataError('MALFORMED_RESPONSE', 'Shopify returned a non-JSON GraphQL body', false);
        }

        if (body === null || typeof body !== 'object') {
          throw new StoreDataError('MALFORMED_RESPONSE', 'Shopify returned an unexpected GraphQL body', false);
        }

        const errors = normalizeErrors(body.errors);
        this.noteCost(body.extensions?.cost);
        if (errors.length > 0) {
          if (errors.some((error) => error.code === 'THROTTLED')) {
            if (attempt >= this.maxRetries) throw new StoreDataError('RATE_LIMITED', 'Shopify rate limit exceeded after retries', true);
            attempt += 1;
            const wait = this.throttleWaitMs(body.extensions?.cost?.throttleStatus, attempt);
            this.spent.throttleWaitMs += wait;
            await this.sleepImpl(wait);
            continue;
          }
          if (errors.some((error) => error.code === 'ACCESS_DENIED')) {
            throw new StoreDataError('MISSING_SCOPES', `Shopify denied access: ${errors.map((error) => error.message).join('; ')}`, false);
          }
          // A schema/field error is our bug, not the merchant's — surface the message so it is
          // diagnosable. These messages describe the QUERY, never the merchant's data.
          throw new StoreDataError('MALFORMED_RESPONSE', `Shopify GraphQL error: ${errors.map((error) => error.message).join('; ')}`, false);
        }

        if (!body.data) throw new StoreDataError('MALFORMED_RESPONSE', 'Shopify GraphQL response contained no data', false);

        // Stay well inside the cost bucket: if the shop's budget is nearly spent, pause for
        // roughly as long as it takes the leaky bucket to refill to a comfortable level.
        const throttle = body.extensions?.cost?.throttleStatus;
        if (throttle && throttle.maximumAvailable > 0 && throttle.currentlyAvailable / throttle.maximumAvailable < THROTTLE_FLOOR) {
          const wait = this.refillMs(throttle);
          this.spent.throttleWaitMs += wait;
          await this.sleepImpl(wait);
        }

        return body.data;
      }
    });
  }

  /** A copy of what this client has spent so far — see ShopifyApiUsage. */
  usage(): ShopifyApiUsage {
    return { ...this.spent, bucket: this.spent.bucket ? { ...this.spent.bucket } : null };
  }

  private noteCost(cost: CostExtension | undefined): void {
    this.spent.requests += 1;
    if (typeof cost?.requestedQueryCost === 'number' && Number.isFinite(cost.requestedQueryCost)) this.spent.requestedCost += cost.requestedQueryCost;
    if (typeof cost?.actualQueryCost === 'number' && Number.isFinite(cost.actualQueryCost)) this.spent.actualCost += cost.actualQueryCost;
    const throttle = cost?.throttleStatus;
    if (throttle && typeof throttle.maximumAvailable === 'number' && typeof throttle.restoreRate === 'number') {
      this.spent.bucket = { maximumAvailable: throttle.maximumAvailable, restoreRate: throttle.restoreRate };
    }
  }

  /** How long to wait after a THROTTLED error, floored so a missing cost extension still backs off. */
  private throttleWaitMs(throttle: ThrottleStatus | undefined, attempt: number): number {
    if (!throttle || throttle.restoreRate <= 0) return Math.max(1000, 250 * 2 ** attempt);
    return Math.max(1000, this.refillMs(throttle));
  }

  /** Milliseconds for the leaky bucket to refill back to THROTTLE_FLOOR of its maximum. */
  private refillMs(throttle: ThrottleStatus): number {
    if (throttle.restoreRate <= 0) return 1000;
    const target = throttle.maximumAvailable * THROTTLE_FLOOR;
    const deficit = Math.max(0, target - throttle.currentlyAvailable);
    return Math.min(10_000, Math.ceil((deficit / throttle.restoreRate) * 1000));
  }

  /**
   * Walks a cursor-paginated connection until the requested limit is reached or Shopify says
   * there are no more pages.
   *
   * `limit` caps TOTAL nodes returned (scope control for large stores). The caller learns whether
   * it stopped early via the returned `truncated` flag rather than silently receiving a partial
   * list, and gets the cursor of the last page read (`endCursor`) so a cheaper read of the same
   * connection can carry on from where this one stopped instead of starting over. The query MUST
   * accept `$first: Int!` and `$after: String` and return `pageInfo { hasNextPage endCursor }`
   * alongside `nodes`.
   */
  async paginate<T, D>(
    query: string,
    select: (data: D) => Connection<T> | null | undefined,
    limit: number,
    variables: Record<string, unknown> = {},
    /** Called after each page with the number of items read so far — for progress reporting. */
    onPage?: (itemsRead: number) => Promise<void> | void,
  ): Promise<{ items: T[]; truncated: boolean; endCursor: string | null }> {
    const items: T[] = [];
    let cursor: string | null = null;
    let hasNextPage = true;
    // A cursor that never advances would loop forever; Shopify has no reason to do that, but a
    // proxy or a shape change could, and an unbounded loop in a worker is not recoverable.
    const seenCursors = new Set<string>();

    while (hasNextPage && items.length < limit) {
      const first: number = Math.min(MAX_PAGE_SIZE, limit - items.length);
      const data: D = await this.graphql<D>(query, { ...variables, first, after: cursor });
      const connection = select(data);

      if (!connection || !Array.isArray(connection.nodes)) {
        throw new StoreDataError('MALFORMED_RESPONSE', 'Shopify GraphQL response did not contain the expected connection', false);
      }

      items.push(...connection.nodes);
      await onPage?.(Math.min(items.length, limit));
      hasNextPage = Boolean(connection.pageInfo?.hasNextPage);
      cursor = connection.pageInfo?.endCursor ?? null;

      if (!cursor) break;
      if (seenCursors.has(cursor)) break;
      seenCursors.add(cursor);
    }

    // The cursor is only a true continuation point when the pages read line up with the items
    // kept: a last page that overshot the limit was cut, so its cursor would skip the cut items.
    const endCursor = items.length <= limit ? cursor : null;
    return { items: items.slice(0, limit), truncated: hasNextPage && items.length >= limit, endCursor };
  }
}

/** Shopify returns `errors` either as a GraphQL error array or, for auth failures, a bare string. */
function normalizeErrors(errors: GraphQLBody<unknown>['errors']): Array<{ message: string; code?: string }> {
  if (!errors) return [];
  if (typeof errors === 'string') return [{ message: errors }];
  if (!Array.isArray(errors)) return [];
  return errors.map((error) => ({ message: error.message ?? 'unknown error', code: error.extensions?.code }));
}
