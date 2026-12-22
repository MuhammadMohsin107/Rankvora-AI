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
import { fmtDate, fmtPrice } from '../../lib/format';
import { fetchInboundLinks } from '../../data/linkScan.repository';
import { fetchFixTargetInfo } from '../../data/fixCenter.repository';
import { FIELD_LENGTHS, titleFieldBounds, valueProblem } from '../../data/fixBounds';
import { draftEditorField, EDITABLE_FIELDS, editorFixFor, FIELD_WORD, saveEditorField, type EditableFieldKey, type EditorSaveOutcome } from '../../components/editorFix';
import { reauditNote, rowOutcome } from '../../components/liveFixText';
import { describeFailure } from '../../state/backendSync';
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
  const { state, refreshLive } = useStore();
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
  // What the store holds, as far as this page knows: `saved` from the last hydration, moved forward
  // field by field when a save is confirmed by the server. Dirtiness and the "before" score compare
  // against this, so a confirmed save does not stay marked as an unsaved change.
  const [baseline, setBaseline] = useState<PageDraft | null>(saved);
  // 'saving', or the one field a draft is being requested for. One request at a time.
  const [busy, setBusy] = useState<'saving' | EditableFieldKey | null>(null);
  const [fieldNotes, setFieldNotes] = useState<Partial<Record<EditableFieldKey, string>>>({});
  const [saveNotes, setSaveNotes] = useState<Array<{ tone: 'success' | 'critical' | 'warning' | 'neutral'; text: string }>>([]);
  // How many characters the theme appends to every title, so the editable range matches what the server judges.
  const [suffixLength, setSuffixLength] = useState(0);
  // Which open finding lets each meta field be written to the store; null leaves the field read-only.
  const fixFor = { seoTitle: editorFixFor(state, 'seoTitle'), seoDescription: editorFixFor(state, 'seoDescription') };
  const titleEditable = fixFor.seoTitle !== null;
  useEffect(() => {
    if (!titleEditable) return;
    let current = true;
    fetchFixTargetInfo('title-tags').then((info) => { if (current) setSuffixLength(info.titleSuffixLength); }).catch(() => {});
    return () => { current = false; };
  }, [titleEditable]);
  // A fresh hydration (after a save or a background refresh) becomes the new saved text — unless the
  // merchant has unsaved edits, which are never thrown away.
  const savedJson = JSON.stringify(saved);
  useEffect(() => {
    if (JSON.stringify(draft) === JSON.stringify(baseline)) { setDraft(saved); setBaseline(saved); }
  }, [savedJson]); // eslint-disable-line react-hooks/exhaustive-deps -- runs only when the store's copy changes
  // An article opened from the Studio goes back to the Studio; one opened from Content Optimization goes back there.
  const inStudio = useLocation().pathname.startsWith('/studio'); const [back, backLabel] = inStudio ? ['/studio/articles', 'Articles'] : LIST[type];
  if (!saved || !draft) return <Page heading="Not found"><Crumb href={back}>{backLabel}</Crumb><Empty heading="This page does not exist" /></Page>;
  const set = (patch: Partial<PageDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const base = baseline ?? saved;
  const score = scorePage(state, type, id, draft, measures); const before = scorePage(state, type, id, base, measures);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  // A Studio draft's text is not read from the store, so there is nothing to score.
  const unscored = a !== undefined && !a.body;
  // An article here is a Studio draft: the store has not told us its blog or address, so none is shown.
  const handle = p ? `/products/${p.handle}` : c ? `/collections/${c.handle}` : a ? '' : `/pages/${g!.handle}`;
  // ── Saving the meta fields to the store (see components/editorFix.ts for the path) ──
  const refStr = `${type}:${id}`;
  const boundsOf = (key: EditableFieldKey) => (key === 'seoTitle' ? titleFieldBounds(FIELD_LENGTHS['title-tags'].minLength, FIELD_LENGTHS['title-tags'].maxLength, suffixLength) : FIELD_LENGTHS['meta-descriptions']);
  const canEdit = (key: EditableFieldKey) => fixFor[key] !== null;
  const changed = EDITABLE_FIELDS.filter((key) => canEdit(key) && draft[key] !== base[key]);
  const problemOf = (key: EditableFieldKey) => (changed.includes(key) ? valueProblem(draft[key], base[key], boundsOf(key)) : null);
  const blocked = changed.some((key) => problemOf(key) !== null);
  const draftField = async (key: EditableFieldKey) => {
    const fix = fixFor[key]; if (!fix) return;
    setBusy(key); setFieldNotes((n) => ({ ...n, [key]: undefined }));
    try { const out = await draftEditorField(fix, refStr); if (out.value !== null) set({ [key]: out.value }); setFieldNotes((n) => ({ ...n, [key]: out.note })); }
    catch (error) { setFieldNotes((n) => ({ ...n, [key]: describeFailure(error) })); }
    finally { setBusy(null); }
  };
  const saveAll = async () => {
    setBusy('saving'); setSaveNotes([]);
    const notes: typeof saveNotes = []; const nextBaseline = { ...base };
    let reaudit: EditorSaveOutcome['reaudit'] = 'not-needed'; let applied = 0;
    for (const [i, key] of changed.entries()) {
      try {
        // A re-audit is asked for only with the last field, so one save queues one audit.
        const out = await saveEditorField(fixFor[key]!, refStr, draft[key], { reaudit: i === changed.length - 1 });
        const outcome = rowOutcome(out.result ?? undefined);
        notes.push({ tone: outcome.tone, text: `${FIELD_WORD[key]}: ${outcome.text}` });
        if (out.result?.status === 'applied') { applied += 1; nextBaseline[key] = draft[key]; }
        if (out.reaudit !== 'not-needed') reaudit = out.reaudit;
      } catch (error) { notes.push({ tone: 'critical', text: `${FIELD_WORD[key]}: ${describeFailure(error)}` }); }
    }
    const next = reauditNote(reaudit); if (next) notes.push({ tone: 'neutral', text: next });
    setBaseline(nextBaseline); setSaveNotes(notes); setBusy(null);
    if (applied > 0) refreshLive();
  };
  const discard = () => { setDraft(base); setSaveNotes([]); setFieldNotes({}); };
  const metaField = (key: EditableFieldKey) => {
    const fix = fixFor[key]; const problem = problemOf(key); const note = fieldNotes[key];
    return (
      <div className="rv-field">
        {key === 'seoTitle'
          ? <s-text-field label="Meta title" readOnly={!fix || undefined} value={draft.seoTitle} onInput={(e) => set({ seoTitle: e.currentTarget.value })} />
          : <s-text-area label="Meta description" rows={3} readOnly={!fix || undefined} value={draft.seoDescription} onInput={(e) => set({ seoDescription: e.currentTarget.value })} />}
        <div className="rv-field-foot">
          <Counter n={draft[key].length} min={key === 'seoTitle' ? 30 : 120} max={key === 'seoTitle' ? 60 : 160} />
          {fix && <s-button variant="tertiary" disabled={busy !== null || undefined} onClick={() => void draftField(key)}>{busy === key ? (fix.generator === 'template' ? 'Building…' : 'Writing…') : fix.generator === 'template' ? 'Use my template' : 'Rewrite with AI'}</s-button>}
        </div>
        {!fix && <span className="rv-muted" style={{ fontSize: 12 }}>Read-only: the latest audit flags no {FIELD_WORD[key].toLowerCase()} issue, so there is nothing for Rankvora to write here. Edit it in Shopify.</span>}
        {problem && <span className="rv-muted" style={{ fontSize: 12 }}>The server would refuse this: {problem.toLowerCase()}.</span>}
        {note && <span className="rv-muted" style={{ fontSize: 12 }}>{note}</span>}
      </div>
    );
  };
  const tabChecks = (t: ScoreTab) => score.checks.filter((ch) => ch.tab === t); const open = (t: ScoreTab) => tabChecks(t).filter((ch) => ch.status === 'bad' || ch.status === 'ok').length;
  const bars: [ScoreTab, string, number][] = [['content', 'Content', score.content], ['seo', 'SEO', score.seo], ['ai', 'AI search', score.ai]];
  const area = type === 'product' || type === 'collection' ? 'description' : 'text';
  const firstSentence = draft.text.split(/(?<=[.!?])\s/)[0] ?? '';
  const money = (n: number | null) => (n === null ? 'Price not set' : fmtPrice(n, state.store.currency));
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
      {saveNotes.length > 0 && <Notice tone={saveNotes.some((n) => n.tone === 'critical') ? 'critical' : saveNotes.some((n) => n.tone === 'warning') ? 'warning' : 'success'} heading="Save result"><div className="rv-col" style={{ gap: 4 }}>{saveNotes.map((n, i) => <s-paragraph key={i}>{n.text}</s-paragraph>)}</div></Notice>}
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
                  {metaField('seoTitle')}
                  {metaField('seoDescription')}
                  <div className="rv-field">
                    <div className="rv-field-img">{type !== 'page' && <ResourceThumb type={type} id={id} />}<div><s-text-field label="Main image alt text" readOnly value={draft.imageAlt} details="Fix alt text from the Findings pages." /></div></div>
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
      {changed.length > 0 && (
        <div className="rv-savebar dirty" role="region" aria-label="Unsaved changes">
          <span className="rv-strong">{changed.length === 1 ? 'Unsaved change' : `${changed.length} unsaved changes`}</span>
          <span className="rv-muted">Saving writes {changed.map((k) => FIELD_WORD[k].toLowerCase()).join(" and ")} to your Shopify store. You can undo it on the Approvals and History page.</span>
          <span className="rv-row" style={{ gap: 8, marginLeft: 'auto' }}>
            <s-button disabled={busy !== null || undefined} onClick={discard}>Discard</s-button>
            <s-button variant="primary" disabled={busy !== null || blocked || undefined} onClick={() => void saveAll()}>{busy === 'saving' ? 'Saving…' : 'Save'}</s-button>
          </span>
        </div>
      )}
    </Page>
  );
}
const make = (type: ResourceType) => function Detail() { const { id } = useParams(); const { state } = useStore(); const a = type === 'article' ? state.articles.find((x) => x.id === id) : undefined; return <ResourceEditor key={`${id}:${a ? `${a.body.length}:${a.status}` : ''}:${state.batches.filter((b) => b.status === 'rolled-back').length}`} type={type} id={id ?? ''} />; };
export const ProductDetail = make('product'); export const CollectionDetail = make('collection'); export const PageDetail = make('page'); export const ArticleDetail = make('article');
