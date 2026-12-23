import { SRC } from '../../state/sources';
import { Card, Meter, Notice, Pill, StatTile, type Tone } from '../../components/viz';
import { ListTable } from '../../components/table';
import { InlineSkeleton } from '../../components/Skeleton';
import { fmtDateTime, fmtNum, pct } from '../../lib/format';
import { useLoaded } from '../../data/useLoaded';
import { fetchMerchantFeed, type MerchantFeed, type MerchantIssue } from '../../data/merchant.repository';
import { fetchBusinessProfile } from '../../data/businessProfile.repository';

const NOT_READ = 'Not measured';

/** Google's constant names read as words: SHOPPING_ADS → Shopping ads. */
export const plainWords = (value: string): string => {
  const text = value.toLowerCase().replace(/_/g, ' ').trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : value;
};

const severityTone = (severity: string): Tone => (severity === 'DISAPPROVED' ? 'critical' : severity === 'DEMOTED' ? 'warning' : 'neutral');
const severityWord = (severity: string): string => (severity === 'DISAPPROVED' ? 'Disapproved' : severity === 'DEMOTED' ? 'Demoted' : severity === 'NOT_IMPACTED' ? 'No impact' : plainWords(severity));

/** The coverage meters, shared by the Merchant Center page and the AI Discovery card. Read from the products Google holds. */
function CatalogueMeters({ feed }: { feed: MerchantFeed }) {
  const c = feed.catalogue; const n = c.productsRead;
  if (n === 0) return <div className="rv-empty">Google holds no products for this account, so there is nothing to measure.</div>;
  const row = (label: string, value: number) => <Meter key={label} label={label} value={value} max={n} tone={pct(value, n) >= 90 ? 'success' : pct(value, n) >= 60 ? 'warning' : 'critical'} suffix={`${fmtNum(value)}/${fmtNum(n)} · ${pct(value, n)}%`} />;
  return (
    <>
      <div className="rv-meters">{row('Has a GTIN', c.withGtin)}{row('Has a brand', c.withBrand)}{row('Has an MPN', c.withMpn)}{row('Has a price', c.withPrice)}{row('In stock', c.inStock)}</div>
      <p className="rv-muted" style={{ margin: '12px 0 0', fontSize: 12 }}>
        {c.complete ? `All ${fmtNum(n)} products Google holds were read.` : `The first ${fmtNum(n)} products were read; Google holds more, so these are for that sample.`}
        {c.declaredNoIdentifier ? ` ${fmtNum(c.declaredNoIdentifier)} declare they have no identifier, which is a choice, not a gap.` : ''}
        {c.outOfStock ? ` ${fmtNum(c.outOfStock)} out of stock.` : ''} Read {fmtDateTime(feed.readAt)}.
      </p>
    </>
  );
}

/** The Merchant Center page: Google's own counts and issues for the chosen account, and what its products carry. */
export function MerchantData() {
  const { data: feed, problem, loading, reload } = useLoaded(fetchMerchantFeed);
  if (loading && !feed) return <Card><InlineSkeleton label="Reading your Merchant Center feed from Google" /></Card>;
  if (problem || !feed) return <Notice tone="critical" heading="Merchant Center could not be read"><s-paragraph>{problem ?? 'Google did not answer.'}</s-paragraph><s-button slot="primary-action" onClick={reload}>Try again</s-button></Notice>;

  const c = feed.catalogue; const dest = feed.destinations;
  const approved = dest ? dest.reduce((a, d) => a + d.active, 0) : null;
  const disapproved = dest ? dest.reduce((a, d) => a + d.disapproved, 0) : null;
  return (
    <>
      {feed.statusesNote && <Notice tone="info" heading="Approval counts are not available"><s-paragraph>{feed.statusesNote}</s-paragraph></Notice>}
      <div className="rv-tiles">
        <StatTile icon="product" tone="info" label="Products read" value={c.productsRead} sub={c.complete ? 'Every product Google holds' : 'A sample: Google holds more'} />
        <StatTile icon="check-circle" tone="success" label="Approved (all destinations)" value={approved} sub={dest ? 'A product counts once per destination and country' : NOT_READ} />
        <StatTile icon="alert-circle" tone="critical" label="Disapproved (all destinations)" value={disapproved} sub={dest ? 'Same counting as approved' : NOT_READ} />
        <StatTile icon="barcode" tone="warning" label="Products with a GTIN" value={c.productsRead ? pct(c.withGtin, c.productsRead) : null} unit={c.productsRead ? '%' : undefined} sub={c.productsRead ? `${fmtNum(c.withGtin)} of ${fmtNum(c.productsRead)}` : NOT_READ} />
      </div>
      {dest && (
        <Card source={SRC.gmc} title="Approval by destination" subtitle="Where Google shows the products, and what it decided" flush>
          <ListTable rows={dest} getId={(d) => `${d.reportingContext}:${d.country}`} noun="destinations" exportName="merchant-destinations" search={(d) => `${d.reportingContext} ${d.country}`} placeholder="Search destinations" emptyHeading="No destinations yet" emptyBody="Google has not reported any destination for this account."
            columns={[
              { key: 'ctx', title: 'Destination', listSlot: 'primary', render: (d) => `${plainWords(d.reportingContext)}${d.country ? ` · ${d.country}` : ''}` },
              { key: 'active', title: 'Approved', format: 'numeric', render: (d) => fmtNum(d.active) },
              { key: 'pending', title: 'Pending', format: 'numeric', render: (d) => fmtNum(d.pending) },
              { key: 'disapproved', title: 'Disapproved', format: 'numeric', render: (d) => fmtNum(d.disapproved) },
              { key: 'expiring', title: 'Expiring', format: 'numeric', render: (d) => fmtNum(d.expiring) },
            ]} />
        </Card>
      )}
      <Card source={SRC.gmc} title="Issues Google found" subtitle="Each issue with the products it touches in its most affected destination" flush>
        <ListTable<MerchantIssue> rows={feed.issues} getId={(i) => i.code} noun="issues" exportName="merchant-issues" search={(i) => `${i.description} ${i.code} ${i.attribute ?? ''}`} placeholder="Search issues" emptyHeading={dest ? 'No issues' : 'No issues read'} emptyBody={dest ? 'Google reports no item-level issues for this account.' : 'Google did not report issues for this kind of account.'}
          columns={[
            { key: 'issue', title: 'Issue', listSlot: 'primary', render: (i) => (i.documentation ? <s-link href={i.documentation} target="_blank">{i.description}</s-link> : i.description) },
            { key: 'attr', title: 'Attribute', render: (i) => i.attribute ?? '' },
            { key: 'sev', title: 'Effect', render: (i) => <Pill tone={severityTone(i.severity)}>{severityWord(i.severity)}</Pill> },
            { key: 'n', title: 'Products', format: 'numeric', render: (i) => fmtNum(i.productCount) },
          ]} />
      </Card>
      <Card source={SRC.gmc} title="What the products carry" subtitle="The attributes shopping surfaces and AI assistants match on"><CatalogueMeters feed={feed} /></Card>
    </>
  );
}

/** The product-feed card on the AI Discovery catalogue tab: a summary of the same read, or why there is none. */
export function MerchantSummary({ connected }: { connected: boolean }) {
  const { data: feed, problem, loading } = useLoaded(fetchMerchantFeed, connected);
  const header = { source: SRC.gmc, title: 'Product feed', subtitle: 'Google Merchant Center: what Shopping and AI shopping surfaces receive' } as const;
  if (!connected) {
    return <Card {...header} actions={<Pill tone="neutral">Not connected</Pill>}><div className="rv-empty">Merchant Center is not connected, so Rankvora shows no feed figures. Connect it to read Google’s approval counts and issues for your products.<div style={{ marginTop: 12 }}><s-button href="/integrations/gmc">Open Merchant Center</s-button></div></div></Card>;
  }
  if (loading && !feed) return <Card {...header}><InlineSkeleton label="Reading your Merchant Center feed from Google" /></Card>;
  if (problem || !feed) return <Card {...header} actions={<Pill tone="warning">Not read</Pill>}><div className="rv-empty">{problem ?? 'Google did not answer.'}<div style={{ marginTop: 12 }}><s-button href="/integrations/gmc">Open Merchant Center</s-button></div></div></Card>;
  const top = feed.issues.slice(0, 3);
  return (
    <Card {...header} actions={<Pill tone="success">Connected</Pill>}>
      <CatalogueMeters feed={feed} />
      {top.length > 0 && <ul className="rv-list" style={{ marginTop: 10 }}>{top.map((i) => <li key={i.code}><span>{i.description}</span><Pill tone={severityTone(i.severity)}>{fmtNum(i.productCount)} {i.productCount === 1 ? 'product' : 'products'}</Pill></li>)}</ul>}
      <p style={{ margin: '10px 0 0' }}><s-link href="/integrations/gmc">See the full feed</s-link></p>
    </Card>
  );
}

const DASH = 'Not given';

/** The Business Profile page: the chosen location's rating, activity and listing facts. */
export function BusinessData() {
  const { data, problem, loading, reload } = useLoaded(() => fetchBusinessProfile(28));
  if (loading && !data) return <Card><InlineSkeleton label="Reading your Business Profile from Google" /></Card>;
  if (problem || !data) return <Notice tone="critical" heading="Business Profile could not be read"><s-paragraph>{problem ?? 'Google did not answer.'}</s-paragraph><s-button slot="primary-action" onClick={reload}>Try again</s-button></Notice>;

  const { listing: l, performance: p, reviews: r } = data;
  const facts: [string, string, Tone?][] = [
    ['Category', l.primaryCategory ?? DASH, l.primaryCategory ? undefined : 'warning'],
    ['Address', l.address ?? DASH, l.address ? undefined : 'warning'],
    ['Website', l.website ?? DASH, l.website ? undefined : 'warning'],
    ['Phone', l.phone ?? DASH, l.phone ? undefined : 'warning'],
    ['Opening hours', l.hasHours ? 'Recorded' : 'Not recorded', l.hasHours ? 'success' : 'warning'],
    ['Open status', l.openStatus ? plainWords(l.openStatus) : DASH],
    ['Verified', l.verified === null ? DASH : l.verified ? 'Yes' : 'No', l.verified === false ? 'warning' : l.verified ? 'success' : undefined],
  ];
  const max = Math.max(p.impressions.searchMobile, p.impressions.searchDesktop, p.impressions.mapsMobile, p.impressions.mapsDesktop, 1);
  return (
    <>
      {data.reviewsNote && <Notice tone="info" heading="Reviews were not read"><s-paragraph>{data.reviewsNote}</s-paragraph></Notice>}
      <div className="rv-tiles">
        <StatTile icon="star" tone="warning" label="Average rating" value={r?.averageRating ?? null} sub={r?.totalReviewCount != null ? `${fmtNum(r.totalReviewCount)} reviews` : NOT_READ} />
        <StatTile icon="view" tone="info" label="Listing views (28 d)" value={p.impressions.total} sub="Search and Maps, desktop and mobile" />
        <StatTile icon="cursor" tone="accent" label="Website clicks" value={p.actions.websiteClicks} sub={`${p.startDate} to ${p.endDate}`} />
        <StatTile icon="phone" tone="success" label="Calls and directions" value={p.actions.callClicks + p.actions.directionRequests} sub={`${fmtNum(p.actions.callClicks)} calls · ${fmtNum(p.actions.directionRequests)} directions`} />
      </div>
      <div className="rv-grid rv-split-even">
        <Card source={SRC.gbp} title="Where the listing was seen" subtitle="Views of the listing in the last 28 days">
          <div className="rv-meters">
            <Meter label="Search on mobile" value={p.impressions.searchMobile} max={max} tone="info" suffix={fmtNum(p.impressions.searchMobile)} />
            <Meter label="Search on desktop" value={p.impressions.searchDesktop} max={max} tone="info" suffix={fmtNum(p.impressions.searchDesktop)} />
            <Meter label="Maps on mobile" value={p.impressions.mapsMobile} max={max} tone="accent" suffix={fmtNum(p.impressions.mapsMobile)} />
            <Meter label="Maps on desktop" value={p.impressions.mapsDesktop} max={max} tone="accent" suffix={fmtNum(p.impressions.mapsDesktop)} />
          </div>
          <p className="rv-muted" style={{ margin: '12px 0 0', fontSize: 12 }}>Google reports this about three days behind, so the window ends {p.endDate}. Messages {fmtNum(p.actions.messages)} · bookings {fmtNum(p.actions.bookings)}.</p>
        </Card>
        <Card source={SRC.gbp} title="Listing details" subtitle={l.title}>
          <ul className="rv-list">{facts.map(([k, v, tone]) => <li key={k}><span className="rv-strong">{k}</span>{tone ? <Pill tone={tone}>{v}</Pill> : <span>{v}</span>}</li>)}</ul>
          {l.mapsUri && <p style={{ margin: '10px 0 0' }}><s-link href={l.mapsUri} target="_blank">Open on Google Maps</s-link></p>}
        </Card>
      </div>
    </>
  );
}
