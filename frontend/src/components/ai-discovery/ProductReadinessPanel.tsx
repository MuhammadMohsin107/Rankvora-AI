import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, PackageSearch, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  fetchProductReadiness,
  type ProductReadiness,
  type ProductReadinessResult,
  type ProductRowStatus,
} from '../../data/aiDiscovery.repository';
import { ApiError } from '../../lib/api';
import Panel from '../dashboard/Panel';
import StatTile from '../dashboard/StatTile';
import { Button, StatusBadge } from '../workflows/WorkflowPrimitives';
import Donut from '../ui/Donut';

/**
 * ─── Per-product AI readiness ────────────────────────────────────────
 *
 * The AI Discovery sub-pillars answer "what share of products pass". This answers the question a
 * merchant asks half a second later — WHICH ONES — and is the only surface in the pillar they can
 * work through top to bottom.
 *
 * ─── NOTHING HERE IS MEASURED BY THIS PANEL ──────────────────────────
 * Every verdict, every issue sentence and every recommendation comes from the same `assess()`
 * function the corresponding audit check calls. This is a different view of real measurements, not
 * a second opinion. A product marked Critical here is Critical on its sub-pillar page, worded
 * identically, because it is literally the same string.
 *
 * ─── The score is a count and the panel says so ──────────────────────
 * `readinessScore` is checks-passed ÷ checks-applicable. Three checks apply to every product, so
 * the only values that exist are 0, 33, 67 and 100. The row shows "2 of 3" beside the percentage
 * rather than the percentage alone, because a bare 67% invites the reader to imagine a model
 * behind it. There is none, deliberately.
 *
 * ─── Coverage is stated, never implied ───────────────────────────────
 * When Shopify reports a catalogue total, the panel says how many of how many were assessed. When
 * it does not, it says the total is unknown — it never treats "unknown" as "all of them".
 */

const STATUS_TONE: Record<ProductRowStatus, 'success' | 'warning' | 'critical'> = {
  Healthy: 'success',
  'Needs Work': 'warning',
  Critical: 'critical',
};

type Filter = 'All' | ProductRowStatus;
const FILTERS: Filter[] = ['All', 'Critical', 'Needs Work', 'Healthy'];

/** Rows rendered before the "show more" control. A catalogue can be thousands long. */
const PAGE_SIZE = 25;

function describeFailure(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Could not reach the Rankvora AI API.';
  if (error.status === 404 && error.code !== 'STORE_NOT_FOUND') {
    return 'This server has no product-readiness endpoint. Redeploy the API.';
  }
  if (error.status === 401) return 'Session expired. Reopen Rankvora AI from your Shopify admin.';
  if (error.code === 'SHOPIFY_NOT_CONNECTED') {
    return 'Connect your Shopify store on the Integrations page.';
  }
  return error.message;
}

const rowLink = 'inline-flex items-center gap-1 text-[11.5px] font-medium text-brand-700 hover:underline';

/** One product, expandable to its three signal verdicts. */
function ProductRow({ product }: { product: ProductReadiness }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <>
      <tr className="border-b border-surface-200/60 last:border-0 hover:bg-surface-50">
        <td className="max-w-[22rem] py-2 pr-3">
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="flex w-full cursor-pointer items-start gap-1.5 rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            aria-expanded={open}
          >
            <Chevron size={13} className="mt-0.5 flex-shrink-0 text-surface-500" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate text-[12px] font-medium text-surface-900">{product.title}</span>
              {(product.vendor || product.productType) && (
                <span className="block truncate text-[11px] text-surface-500">
                  {[product.vendor, product.productType].filter(Boolean).join(' · ')}
                </span>
              )}
            </span>
          </button>
        </td>
        <td className="whitespace-nowrap py-2 pr-3">
          <StatusBadge label={product.status} tone={STATUS_TONE[product.status]} />
        </td>
        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-surface-800">
          {product.readinessScore}%
          {/* The raw count, so the percentage cannot be mistaken for a weighted model. */}
          <span className="ml-1.5 text-[11px] text-surface-500">{product.passed} of {product.applicable}</span>
        </td>
        <td className="whitespace-nowrap py-2 text-right">
          <span className="inline-flex items-center gap-3">
            {/* Rewrites the description in the content studio, where it is reviewed before it is published. */}
            <Link to={`/content-studio?new=product&target=${product.id}&qa=1`} className={rowLink} aria-label={`Write a Q&A description for ${product.title}`}>
              Add Q&amp;A
            </Link>
            {product.adminUrl && (
              <a href={product.adminUrl} target="_blank" rel="noreferrer noopener" className={rowLink} aria-label={`Edit ${product.title} in Shopify`}>
                Edit <ExternalLink size={11} />
              </a>
            )}
            {product.url && (
              <a href={product.url} target="_blank" rel="noreferrer noopener" className={rowLink} aria-label={`View ${product.title} on your store`}>
                View <ExternalLink size={11} />
              </a>
            )}
          </span>
        </td>
      </tr>

      {open && (
        <tr className="border-b border-surface-200/60 bg-surface-50/60">
          <td colSpan={4} className="px-3 py-2">
            <div className="space-y-2">
              {product.signals.map((signal) => (
                <div key={signal.subPillar} className="flex items-start gap-2">
                  {/* No verdict, no status colour: a product whose variants were not all read is
                      neither passing nor failing, and the server left it out of the score. */}
                  {signal.measured === false
                    ? <StatusBadge label="Not measured" tone="neutral" />
                    : <StatusBadge label={signal.status} tone={STATUS_TONE[signal.status]} />}
                  <div className="min-w-0">
                    <p className="text-[12px] font-medium text-surface-900">{signal.label}</p>
                    {/* The check's own wording, verbatim. Rephrasing it here would let this panel
                        and the sub-pillar page describe the same fact differently. */}
                    <p className="text-[11.5px] leading-[1.45] text-surface-600">
                      {signal.issue ? `${signal.issue} — ${signal.detail}` : signal.detail}
                    </p>
                    {signal.status !== 'Healthy' && signal.recommendation && (
                      <p className="mt-0.5 text-[11.5px] leading-[1.45] text-brand-700">{signal.recommendation}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export default function ProductReadinessPanel() {
  const [data, setData] = useState<ProductReadinessResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('All');
  const [shown, setShown] = useState(PAGE_SIZE);
  const [hasRun, setHasRun] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchProductReadiness());
      setShown(PAGE_SIZE);
    } catch (caught) {
      setData(null);
      setError(describeFailure(caught));
    } finally {
      setLoading(false);
      setHasRun(true);
    }
  }, []);

  // Not run on mount: this reads the whole catalogue through the Shopify Admin API, which is the
  // same work an audit does. Spending that on every page view would rate-limit the merchant's own
  // shop for a panel they may not have scrolled to.
  useEffect(() => { /* no auto-run */ }, []);

  const filtered = useMemo(
    () => (data ? data.products.filter((product) => filter === 'All' || product.status === filter) : []),
    [data, filter],
  );

  return (
    <Panel
      title="Product AI readiness"
      actions={
        <Button variant="secondary" onClick={() => void load()} disabled={loading}>
          {loading ? 'Reading catalog…' : hasRun ? 'Re-check' : 'Check my products'}
        </Button>
      }
    >
      {loading && (
        <div className="space-y-2 px-4 pb-4 pt-3" role="status" aria-busy="true">
          <span className="sr-only">Reading catalog…</span>
          <div className="skeleton h-20 w-full rounded-lg" />
          {[0, 1, 2].map((line) => <div key={line} className="skeleton h-9 w-full rounded-lg" />)}
        </div>
      )}

      {!loading && error && (
        <div className="flex flex-col items-center px-4 py-8 text-center">
          <span className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg bg-viz-critical/10 text-viz-critical-ink" aria-hidden="true">
            <TriangleAlert size={18} />
          </span>
          <p className="max-w-md text-[12px] leading-relaxed text-surface-700">{error}</p>
          <div className="mt-3"><Button variant="secondary" onClick={() => void load()}>Retry</Button></div>
        </div>
      )}

      {!loading && !error && !data && (
        <div className="flex flex-col items-center px-4 py-8 text-center">
          <span className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-700" aria-hidden="true">
            <PackageSearch size={18} />
          </span>
          <p className="text-[12px] text-surface-600">Not checked yet.</p>
        </div>
      )}

      {!loading && !error && data && data.summary.analyzed === 0 && (
        // A store with no products is not a failure, and is never shown as 0% ready.
        <p className="px-4 py-8 text-center text-[12px] text-surface-500">
          {data.summary.unpublished > 0
            ? 'No published products to assess.'
            : 'No products yet.'}
        </p>
      )}

      {!loading && !error && data && data.summary.analyzed > 0 && (
        <>
          <div className="grid items-center gap-3 px-4 pb-3 pt-3 @2xl:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
            <StatTile
              icon={PackageSearch}
              iconClass="bg-brand-50 text-brand-700"
              label="Average readiness"
              value={data.summary.averageScore === null ? '—' : `${data.summary.averageScore}%`}
              caption={`${data.summary.analyzed.toLocaleString()} products`}
            />
            {/* The split of the assessed products, from the same counts the filter below uses. */}
            <div className="@2xl:justify-self-center">
              <Donut
                label="Products by AI readiness"
                size={96}
                stroke={12}
                center={data.summary.analyzed.toLocaleString()}
                sub="products"
                segments={[
                  { label: 'Ready', value: data.summary.healthy, color: 'var(--c-viz-good)' },
                  { label: 'Needs work', value: data.summary.needsWork, color: 'var(--c-viz-high)' },
                  { label: 'Critical', value: data.summary.critical, color: 'var(--c-viz-critical)' },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2">
            {FILTERS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={filter === option}
                onClick={() => { setFilter(option); setShown(PAGE_SIZE); }}
                className={`cursor-pointer rounded-md border px-2 py-1 text-[11.5px] font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  filter === option
                    ? 'border-brand-500 bg-brand-50 text-brand-700'
                    : 'border-surface-200 bg-surface-0 text-surface-600 hover:bg-surface-50'
                }`}
              >
                {option}
                {option !== 'All' && (
                  <span className="ml-1 tabular-nums text-surface-500">
                    {option === 'Critical' ? data.summary.critical : option === 'Needs Work' ? data.summary.needsWork : data.summary.healthy}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto px-4">
            <table className="w-full min-w-[34rem] text-left text-[12px]">
              <thead>
                <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
                  <th scope="col" className="py-1.5 pr-3 font-medium">Product</th>
                  <th scope="col" className="py-1.5 pr-3 font-medium">Status</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">Readiness</th>
                  <th scope="col" className="py-1.5 text-right font-medium">Fix or view</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, shown).map((product) => <ProductRow key={product.id} product={product} />)}
              </tbody>
            </table>
          </div>

          {filtered.length > shown && (
            <div className="px-4 py-1.5">
              <Button variant="ghost" onClick={() => setShown((value) => value + PAGE_SIZE)}>
                Show {Math.min(PAGE_SIZE, filtered.length - shown)} more of {filtered.length.toLocaleString()}
              </Button>
            </div>
          )}

          {/* Coverage, stated. `available: null` means Shopify did not report a total — which is
              unknown, not "all of them", and this never implies otherwise. */}
          <p className="border-t border-surface-200/70 px-4 py-2.5 text-[11px] leading-[1.5] text-surface-500">
            {data.summary.available === null
              ? `${data.summary.analyzed.toLocaleString()} products assessed; catalog total unknown.`
              : `${data.summary.analyzed.toLocaleString()} of ${data.summary.exact === false ? 'at least ' : ''}${data.summary.available.toLocaleString()} products assessed.`}
            {data.summary.truncated && ' Catalog only partly read.'}
            {/* Stated, so a total below Shopify's own count is explained rather than a mystery. */}
            {data.summary.unpublished > 0 && ` ${data.summary.unpublished.toLocaleString()} unpublished left out.`}
          </p>
        </>
      )}
    </Panel>
  );
}
