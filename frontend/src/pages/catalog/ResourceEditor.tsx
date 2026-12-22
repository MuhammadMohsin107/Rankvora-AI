import { useEffect, useMemo, useState } from 'react';
import { SRC } from '../../state/sources';
import { useParams, useLocation } from 'react-router-dom';
import { useStore } from '../../state/store';
import { Page, Card, Tabs, TabPanel, Pill, SemiGauge, Bar, Crumb, Notice } from '../../components/viz';
import { Empty, SerpPreview, PublishBadge } from '../../components/ui';
import { RichEditor, textToHtml } from '../../components/RichEditor';
import { ResourceThumb } from '../../components/ResourceThumb';
import { scorePage, savedDraft, scoreTone, type PageDraft, type ScoreCheck, type ScoreTab } from '../../state/seoScore';
import { subjects, words } from '../../lib/textFacts';
import { NotConnectedNotice } from '../../components/NotConnected';
import { fmtDate, fmtPrice } from '../../lib/format';
import { fetchInboundLinks } from '../../data/linkScan.repository';
import type { ResourceType } from '../../state/types';

const LIST: Record<string, [string, string]> = { product: ['/content/products', 'Products'], collection: ['/content/collections', 'Collections'], page: ['/content/pages', 'Pages'], article: ['/content/articles', 'Articles'] };
const SUBJECTS = ['Size and dimensions', 'Care', 'Shipping', 'Returns or warranty', 'Where it is made', 'Who it suits'];
const order = { bad: 0, ok: 1, good: 2, unknown: 3 } as const; const groupName = { bad: 'Problems', ok: 'Improvements', good: 'Good', unknown: 'Not measured' } as const;

/** Check list in three groups, worst first, each with a coloured dot and one line saying what to do. */
function Checks({ checks }: { checks: ScoreCheck[] }) {
  const sorted = [...checks].sort((a, b) => order[a.status] - order[b.status]);
  return (
    <div className="rv-col" style={{ gap: 14 }}>
      {(['bad', 'ok', 'good', 'unknown'] as const).map((st) => { const list = sorted.filter((c) => c.status === st); if (!list.length) return null;
        return <div key={st} className="rv-col" style={{ gap: 6 }}><span className="rv-strong">{groupName[st]} ({list.length})</span><ul className="rv-checks">{list.map((c) => <li key={c.id}><span className={`dot ${c.status}`} role="img" aria-label={groupName[c.status]} /><span><b>{c.label}</b><span className="rv-muted">{c.detail}</span></span></li>)}</ul></div>; })}
    </div>
  );
}
const Counter = ({ n, min, max }: { n: number; min: number; max: number }) => <Pill tone={n >= min && n <= max ? 'success' : n === 0 || n > max + 12 ? 'critical' : 'warning'}>{n}/{max}</Pill>;

/**
 * One editing page for a product, collection, page or article. The score at the top is recalculated as you type;
 * the three tabs hold the text, the search snippet and how AI assistants read the page. It is read-only: changes to the store are made through the fixes on the Findings pages.
 */
function ResourceEditor({ type, id }: { type: ResourceType; id: string }) {
  const { state } = useStore();
  const saved = useMemo(() => savedDraft(state, type, id), [state, type, id]);
  const p = type === 'product' ? state.products.find((x) => x.id === id) : undefined;
  // For a connected store the number of pages linking here comes from the newest finished link scan; null while it loads or when no scan can say.
  const [inbound, setInbound] = useState<number | null>(null);
  // True when the scan stopped counting early, so the number is a floor and not the exact figure.
  const [inboundIsFloor, setInboundIsFloor] = useState(false);
  const productPath = (() => { try { return p?.onlineStoreUrl ? new URL(p.onlineStoreUrl).pathname : null; } catch { return null; } })();
  useEffect(() => {
    if (!productPath) { setInbound(null); setInboundIsFloor(false); return; }
    let current = true;
    fetchInboundLinks(productPath).then((r) => { if (current) { setInbound(r.measured ? r.pages : null); setInboundIsFloor(Boolean(r.measured && r.lowerBound)); } }).catch(() => { if (current) { setInbound(null); setInboundIsFloor(false); } });
    return () => { current = false; };
  }, [productPath]);
  const measures = { inboundLinks: type === 'product' ? inbound : null, inboundIsLowerBound: type === 'product' && inboundIsFloor }; const c = type === 'collection' ? state.collections.find((x) => x.id === id) : undefined; const a = type === 'article' ? state.articles.find((x) => x.id === id) : undefined; const g = type === 'page' ? state.pages.find((x) => x.id === id) : undefined;
  const savedHtml = saved ? state.html[id] ?? textToHtml(saved.text, a?.outline) : '';
  const [draft, setDraft] = useState<PageDraft | null>(saved); const [html, setHtml] = useState(savedHtml); const editorKey = 0; const [tab, setTab] = useState<ScoreTab>('content');
  // An article opened from the Studio goes back to the Studio; one opened from Content Optimization goes back there.
  const inStudio = useLocation().pathname.startsWith('/studio'); const [back, backLabel] = inStudio ? ['/studio/articles', 'Articles'] : LIST[type];
  if (!saved || !draft) return <Page heading="Not found"><Crumb href={back}>{backLabel}</Crumb><Empty heading="This page does not exist" /></Page>;
  const set = (patch: Partial<PageDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const score = scorePage(state, type, id, draft, measures); const before = scorePage(state, type, id, saved, measures);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  // A Studio draft's text is not read from the store, so there is nothing to score.
  const unscored = a !== undefined && !a.body;
  // An article here is a Studio draft: the store has not told us its blog or address, so none is shown.
  const handle = p ? `/products/${p.handle}` : c ? `/collections/${c.handle}` : a ? '' : `/pages/${g!.handle}`;
  const tabChecks = (t: ScoreTab) => score.checks.filter((ch) => ch.tab === t); const open = (t: ScoreTab) => tabChecks(t).filter((ch) => ch.status === 'bad' || ch.status === 'ok').length;
  const bars: [ScoreTab, string, number][] = [['content', 'Content', score.content], ['seo', 'SEO', score.seo], ['ai', 'AI search', score.ai]];
  const area = type === 'product' || type === 'collection' ? 'description' : 'text';
  const firstSentence = draft.text.split(/(?<=[.!?])\s/)[0] ?? '';
  const money = (n: number) => fmtPrice(n, state.store.currency);
  const notOnStore = p !== undefined && p.onlineStoreUrl === null;
  const kind = type === 'article' ? 'Blog post' : type[0].toUpperCase() + type.slice(1);
  const live = a ? a.status === 'published' : (p ?? c ?? g)!.status === 'active';
  const adminUrl = `admin.shopify.com/store/${state.store.myshopifyDomain.split('.')[0]}/${`${type}s`}/${id}`; const storeHref = p?.onlineStoreUrl ?? `https://${state.store.domain}${handle}`;
  return (
    <Page heading={draft.title || saved.title} description={`${handle ? `${handle} · ` : ''}${kind}${p ? ` · ${money(p.price)}` : ''}`} actions={<>
      {type !== 'article' && <s-button icon="external" href={`https://${adminUrl}`} target="_blank">View in Shopify</s-button>}
      {notOnStore || type === 'article' ? null : <s-button icon="view" href={storeHref} target="_blank">{live ? 'View on storefront' : 'Preview on storefront'}</s-button>}
    </>}>
      <Crumb href={inStudio ? '/studio' : '/content'}>{inStudio ? 'AI Content Studio' : 'Content Optimization'}</Crumb><Crumb href={back}>{backLabel}</Crumb>
      {notOnStore && <Notice tone="warning" heading="Not on your Online Store"><s-paragraph>This product is not published to the Online Store channel, so shoppers cannot open it on your site. Publish it in Shopify to give it a page.</s-paragraph></Notice>}
      <NotConnectedNotice>This {kind.toLowerCase()} is shown read-only. To change store content, use the fixes on the Findings pages{type === 'article' ? '.' : ', or edit it in Shopify with the link above.'}</NotConnectedNotice>
      <div className="rv-edit">
        <div className="rv-stack rv-edit-main">
          <Tabs label="Page editor" active={tab} onChange={(t) => setTab(t as ScoreTab)} tabs={bars.map(([t, label]) => ({ id: t, label, count: open(t), tone: open(t) ? ('warning' as const) : ('success' as const) }))} />
          <TabPanel id={tab}>
            {tab === 'content' && (
              <Card title={type === 'article' ? 'Article' : 'Description'} subtitle={`${words(draft.text)} words`}>
                <div className="rv-col" style={{ gap: 12 }}>
                  {a && <s-text-field label="Title" readOnly value={draft.title} />}
                  <RichEditor key={id} readOnly html={html} resetKey={editorKey} label={`${kind} ${area}`} minHeight={a ? 360 : 220} onChange={(h, text, headings) => { setHtml(h); set({ text, headings }); }} />
                </div>
              </Card>
            )}
            {tab === 'seo' && (<>
              <Card source={'Meta title and description in Shopify'} title="Search result preview" subtitle="How this page can appear on Google"><SerpPreview url={handle} title={draft.seoTitle || draft.title} description={draft.seoDescription || 'No meta description. Google will choose its own text from the page.'} /></Card>
              <Card title="Search snippet">
                <div className="rv-col" style={{ gap: 18 }}>
                  <div className="rv-field">
                    <s-text-field label="Meta title" readOnly value={draft.seoTitle} />
                    <div className="rv-field-foot"><Counter n={draft.seoTitle.length} min={30} max={60} /></div>
                  </div>
                  <div className="rv-field">
                    <s-text-area label="Meta description" rows={3} readOnly value={draft.seoDescription} />
                    <div className="rv-field-foot"><Counter n={draft.seoDescription.length} min={120} max={160} /></div>
                  </div>
                  <div className="rv-field">
                    <div className="rv-field-img">{type !== 'page' && <ResourceThumb type={type} id={id} />}<div><s-text-field label="Main image alt text" readOnly value={draft.imageAlt} /></div></div>
                    <div className="rv-field-foot"><Counter n={draft.imageAlt.length} min={10} max={125} /></div>
                  </div>
                </div>
              </Card>
            </>)}
            {tab === 'ai' && (<>
              <Card source={'This page’s text in Shopify'} title="What an assistant would quote" subtitle="ChatGPT, Gemini and Perplexity usually lift the opening sentence"><blockquote className="rv-quote">{firstSentence || 'There is no text yet.'}</blockquote></Card>
              <Card source={SRC.pageScore} title="Questions this page answers" subtitle="Assistants recommend pages that answer the question asked">
                <ul className="rv-checks">{SUBJECTS.map((label, i) => { const ok = subjects[i].test(draft.text.toLowerCase()); return <li key={label}><span className={`dot ${ok ? 'good' : 'bad'}`} role="img" aria-label={ok ? 'Answered' : 'Not answered'} /><span><b>{label}</b><span className="rv-muted">{ok ? 'Answered in the text.' : 'Not mentioned. Add a sentence in the Content tab.'}</span></span></li>; })}</ul>
              </Card>
              {p && <Card source={SRC.shopify} title="Facts agents read" subtitle="Shopping agents match and compare products on these"><ul className="ob-summary"><li><span>Price</span><b>{money(p.price)} · {p.inventory > 0 ? 'In stock' : 'Out of stock'}</b></li><li><span>GTIN</span><b>{p.gtin ?? 'Missing'}</b></li><li><span>Category</span><b>{p.category || 'Missing'}</b></li><li><span>Options</span><b>{p.variants.length} variant{p.variants.length === 1 ? '' : 's'}</b></li></ul></Card>}
            </>)}
            {!unscored && <Card source={SRC.pageScore} title={`${bars.find((b) => b[0] === tab)![1]} checks`} subtitle={`${tabChecks(tab).filter((ch) => ch.status === 'good').length} of ${tabChecks(tab).filter((ch) => ch.status !== 'unknown').length} good`}><Checks checks={tabChecks(tab)} /></Card>}
          </TabPanel>
        </div>
        <aside className="rv-stack rv-edit-side" aria-label="Page score and publishing">
          {a && (
            <Card title="Publishing" actions={<PublishBadge status={a.status} />}>
              <span className="rv-muted">{a.status === 'published' ? `Published${a.publishedAt ? ` ${fmtDate(a.publishedAt)}` : ''}` : a.status === 'scheduled' && a.scheduledFor ? `Goes live on ${fmtDate(a.scheduledFor)}` : 'Not published yet'}</span>
            </Card>
          )}
          <Card source={SRC.pageScore} title="Page score" subtitle="Updates as you type">
            {unscored ? <span className="rv-muted">Not scored: the text of this article has not been read from your store, so there is nothing to measure.</span> : <div className="rv-col" style={{ gap: 16 }}>
              <div style={{ display: 'grid', justifyItems: 'center' }}><SemiGauge value={score.overall} label="Overall" size={190} caption={dirty && score.overall !== before.overall ? `${before.overall} saved · ${score.overall} with your changes` : `${score.checks.filter((ch) => ch.status === 'good').length} of ${score.checks.filter((ch) => ch.status !== 'unknown').length} checks good${score.checks.some((ch) => ch.status === 'unknown') ? `, ${score.checks.filter((ch) => ch.status === 'unknown').length} not measured` : ''}`} /></div>
              {bars.map(([t, label, n]) => <button key={t} type="button" className={`rv-scorebar${tab === t ? ' on' : ''}`} onClick={() => setTab(t)} aria-label={`${label} score ${n} of 100. Open ${label} tab`}><span className="rv-row rv-between" style={{ flexWrap: 'nowrap' }}><span className="rv-strong">{label}</span><span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap' }}><span className="rv-muted" style={{ fontSize: 12 }}>{open(t) ? `${open(t)} to improve` : 'All good'}</span><Pill tone={scoreTone(n)}>{n}</Pill></span></span><Bar value={n} tone={scoreTone(n)} label={`${label} score`} /></button>)}
              <s-text-field label="Focus keyword" value={draft.keyword} details="The search phrase to score this page against. It is used here only and is not saved." onInput={(e) => set({ keyword: e.currentTarget.value })} />
            </div>}
          </Card>
        </aside>
      </div>
    </Page>
  );
}
const make = (type: ResourceType) => function Detail() { const { id } = useParams(); const { state } = useStore(); const a = type === 'article' ? state.articles.find((x) => x.id === id) : undefined; return <ResourceEditor key={`${id}:${a ? `${a.body.length}:${a.status}` : ''}:${state.batches.filter((b) => b.status === 'rolled-back').length}`} type={type} id={id ?? ''} />; };
export const ProductDetail = make('product'); export const CollectionDetail = make('collection'); export const PageDetail = make('page'); export const ArticleDetail = make('article');
