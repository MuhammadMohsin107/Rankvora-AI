import { useEffect, useRef, useState } from 'react';
import ProductReadinessPanel from '../components/ai-discovery/ProductReadinessPanel';
import { missingFieldsFile, productDataFile, DATA_COLUMNS } from '../components/ai-discovery/productFiles';
import Panel, { Pager } from '../components/dashboard/Panel';
import { plural } from '../components/dashboard/format';
import AppPage from '../components/polaris/AppPage';
import Badge from '../components/polaris/Badge';
import Banner from '../components/polaris/Banner';
import Button from '../components/polaris/Button';
import { SelectField } from '../components/polaris/fields';
import { messageOf, code } from '../components/publishing/shared';
import Tabs from '../components/ui/Tabs';
import { saveFile } from '../data/dashboard/report';
import { fetchProductFields, type ProductField, type ProductRecord } from '../data/productFields.repository';
import { ApiError } from '../lib/api';

/**
 * /product-readiness — whether AI shopping can use each product, and what to do where it cannot.
 *
 *   Readiness          the AI Discovery checks, product by product
 *   Missing fields     which shopping details each product lacks, with the way to add them
 *   Product data file  the same catalog as a file to download
 *
 * Nothing is submitted to any channel from here.
 */

type TabId = 'readiness' | 'missing' | 'file';

const FIELD_NAMES: Record<ProductField, string> = {
  image: 'Image',
  price: 'Price',
  hidden: 'Hidden from search',
  description: 'Description',
  category: 'Shopify category',
  type: 'Product type',
  brand: 'Brand (vendor)',
  barcode: 'Barcode (GTIN)',
  sku: 'SKU',
};

const PAGE_SIZE = 25;

interface Catalog {
  products: ProductRecord[];
  currency: string | null;
  skipped: number;
  /** Where to carry on from; null once every product has been read. */
  cursor: string | null;
}

/** Reads the catalog a group at a time, when asked, and keeps it while the page is open. */
function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => { stop.current = true; };
  }, []);

  const read = async (from: Catalog | null) => {
    stop.current = false;
    setReading(true);
    setError(null);
    let found: Catalog = from ?? { products: [], currency: null, skipped: 0, cursor: null };
    if (!from) setCatalog(null);
    try {
      do {
        const next = await fetchProductFields(found.cursor);
        found = {
          products: [...found.products, ...next.products],
          currency: next.currency ?? found.currency,
          skipped: found.skipped + next.skipped,
          cursor: next.nextCursor,
        };
        setCatalog(found);
      } while (found.cursor && !stop.current);
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(messageOf(failure)));
    } finally {
      setReading(false);
    }
  };

  return { catalog, reading, error, read, pause: () => { stop.current = true; } };
}

type CatalogState = ReturnType<typeof useCatalog>;

export default function ProductReadiness() {
  const [tab, setTab] = useState<TabId>('readiness');
  const state = useCatalog();

  return (
    <AppPage heading="Product readiness" description="Whether AI shopping can use each product, and what to fix where it cannot." back={{ label: 'AI Discovery', to: '/ai-discovery' }}>
      <div className="space-y-3">
        <div>
          <Tabs<TabId>
            label="Product readiness views"
            active={tab}
            onChange={setTab}
            tabs={[{ id: 'readiness', label: 'Readiness' }, { id: 'missing', label: 'Missing fields' }, { id: 'file', label: 'Product data file' }]}
          />
        </div>
        {/* Kept mounted, so switching tabs does not throw away a check that was just run. */}
        <div hidden={tab !== 'readiness'}><ProductReadinessPanel /></div>
        {tab === 'missing' && <MissingFields state={state} />}
        {tab === 'file' && <DataFile state={state} />}
      </div>
    </AppPage>
  );
}

/** The button that reads the catalog, how far it has got, and why it could not. */
function ReadBar({ state }: { state: CatalogState }) {
  const { catalog, reading, error, read, pause } = state;
  const notConnected = error instanceof ApiError && error.code === 'SHOPIFY_NOT_CONNECTED';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {reading ? (
          <Button variant="secondary" onClick={pause}>Stop</Button>
        ) : (
          <>
            {catalog?.cursor && <Button variant="secondary" onClick={() => void read(catalog)}>Continue reading</Button>}
            <Button onClick={() => void read(null)}>{catalog ? 'Read again' : 'Read my products'}</Button>
          </>
        )}
        {(reading || catalog) && (
          <p className="text-[12px] text-surface-600" role="status">
            {reading ? 'Reading… ' : ''}{(catalog?.products.length ?? 0).toLocaleString()} published {plural(catalog?.products.length ?? 0, 'product')} read
            {catalog && catalog.skipped > 0 ? `, ${catalog.skipped.toLocaleString()} unpublished left out` : ''}.
            {!reading && catalog?.cursor ? ' Not the whole catalog yet.' : ''}
          </p>
        )}
      </div>
      {error && (
        <Banner key={error.message} tone="critical" heading="Your products could not be read">
          {error.message}
          {notConnected && <s-button slot="secondary-actions" href="/integrations">Open Integrations</s-button>}
        </Banner>
      )}
    </div>
  );
}

function MissingFields({ state }: { state: CatalogState }) {
  const [level, setLevel] = useState<'all' | 'required' | 'recommended'>('all');
  const [field, setField] = useState<ProductField | ''>('');
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [level, field]);

  const products = state.catalog?.products ?? [];
  const gaps = products.filter((product) => product.missing.length > 0);
  const matching = gaps.filter((product) => product.missing.some((entry) => (level === 'all' || entry.level === level) && (!field || entry.field === field)));
  const shown = matching.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const count = (wanted: 'required' | 'recommended') => gaps.filter((product) => product.missing.some((entry) => entry.level === wanted)).length;

  return (
    <Panel
      title="Missing fields"
      subtitle="Details shopping systems use, product by product. Required ones are among Shopify’s conditions for Shopify Catalog; recommended ones help a product be matched and described."
      actions={matching.length > 0 ? <Button variant="secondary" onClick={() => saveFile(missingFieldsFile(matching), 'rankvora-ai-missing-product-fields.csv')}>Export CSV</Button> : undefined}
    >
      <div className="space-y-3 px-4 pb-4 pt-3">
        <ReadBar state={state} />
        {state.catalog && !state.reading && products.length > 0 && gaps.length === 0 && (
          <p className="text-[12px] text-surface-700">None of the products read is missing any of these details.</p>
        )}
        {gaps.length > 0 && (
          <>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <Tabs<'all' | 'required' | 'recommended'>
                label="Filter by how much it matters"
                active={level}
                onChange={setLevel}
                tabs={[
                  { id: 'all', label: 'All', count: gaps.length },
                  { id: 'required', label: 'Required', count: count('required') },
                  { id: 'recommended', label: 'Recommended', count: count('recommended') },
                ]}
              />
              <div className="w-52">
                <SelectField
                  label="Missing detail"
                  value={field}
                  options={['', ...(Object.keys(FIELD_NAMES) as ProductField[])]}
                  optionLabel={(option) => (option ? FIELD_NAMES[option] : 'Any detail')}
                  onChange={setField}
                />
              </div>
            </div>
            {matching.length === 0 ? (
              <p className="py-6 text-center text-[12px] text-surface-500">No product matches this filter.</p>
            ) : (
              <ul className="divide-y divide-surface-200/60">
                {shown.map((product) => (
                  <li key={product.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-surface-900">{product.title}</p>
                      <ul className="mt-1 space-y-0.5">
                        {product.missing.map((entry) => (
                          <li key={entry.field} className="flex items-center gap-1.5 text-[12px] text-surface-700">
                            <Badge tone={entry.level === 'required' ? 'critical' : 'neutral'}>{entry.level === 'required' ? 'Required' : 'Recommended'}</Badge>
                            {entry.note}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {product.missing.some((entry) => entry.field === 'description') && (
                        <Button variant="secondary" to={`/content-studio?new=product&target=${product.id}&qa=1`} accessibilityLabel={`Write a description for ${product.title}`}>
                          Write description
                        </Button>
                      )}
                      <Button variant="secondary" href={product.adminUrl} newTab accessibilityLabel={`Edit ${product.title} in Shopify`}>Edit in Shopify</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-end">
              <Pager page={page} pages={Math.ceil(matching.length / PAGE_SIZE)} onChange={setPage} label="products" />
            </div>
          </>
        )}
        <p className="text-[11.5px] leading-snug text-surface-500">
          Shopify’s other conditions for Catalog, such as your plan, a storefront that is not private, the sales channel a product is published
          to and its category rules, are not checked here.
        </p>
      </div>
    </Panel>
  );
}

function DataFile({ state }: { state: CatalogState }) {
  const { catalog, reading } = state;
  const variants = catalog?.products.reduce((sum, product) => sum + product.variants.length, 0) ?? 0;
  const cut = catalog?.products.filter((product) => product.variantsCut).length ?? 0;

  return (
    <Panel title="Product data file" subtitle="Your published products as a CSV, one row for each variant.">
      <div className="space-y-3 px-4 pb-4 pt-3 text-[12px] leading-[1.6] text-surface-700">
        <p>
          Shopify says it adds eligible products to Shopify Catalog automatically, using their title, description, images, price, options and
          availability, and does not promise where or whether they appear. There is nothing to submit, and Rankvora AI cannot see whether a
          product is in it.
        </p>
        <p>
          This file is a copy of your own catalog data, for a channel or tool that accepts a file. It is not sent anywhere and has not been
          checked against any channel’s rules, so compare its columns with what yours asks for.
        </p>
        <p className="text-[11.5px] text-surface-500">
          Columns: {DATA_COLUMNS.map((column, index) => <span key={column}>{index > 0 ? ', ' : ''}<code className={code}>{column}</code></span>)}.
          The <code className={code}>gtin</code> column holds only barcodes that are well-formed GTINs.
        </p>
        <ReadBar state={state} />
        {catalog && !reading && catalog.products.length === 0 && <p>No published products to put in a file.</p>}
        {catalog && catalog.products.length > 0 && (
          <>
            {catalog.cursor && !reading && <div><Banner tone="warning">The file will hold only the products read so far. Select Continue reading for the rest.</Banner></div>}
            {cut > 0 && <p className="text-[11.5px] text-surface-500">{plural(cut, 'One product has', `${cut} products have`)} more than 50 variants; only the first 50 of each are in the file.</p>}
            <div>
              <Button variant="secondary" disabled={reading} onClick={() => saveFile(productDataFile(catalog.products, catalog.currency), 'rankvora-ai-product-data.csv')}>
                Download file ({variants.toLocaleString()} {plural(variants, 'row')})
              </Button>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
