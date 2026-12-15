import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../state/store';
import { Pill } from '../../components/viz';
import { DataTable } from '../../components/table';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { useToast } from '../../host/Toast';
import { fmtNum } from '../../fixtures/util';
import type { GuidedSetup } from '../../state/types';
import { AUTOMATION_CONSENT_OPTIONS, consentLabel, countryNames, languageChoices, languageLabel, REQUIRED_FIELD_MESSAGE } from '../../data/onboarding.repository';
import { INDUSTRY_CHOICES, LIVE_LIMITS, countryNameFor, industryLabel, pillarFor } from '../../state/onboardingMapping';

export const INDUSTRIES: [string, string][] = INDUSTRY_CHOICES;
export const IMPROVE: [string, string, string][] = [['search-snippets', 'Rank higher on Google', 'Titles, descriptions, schema and technical SEO.'], ['product-content', 'Better product and collection content', 'Descriptions that answer what shoppers ask.'], ['ai-discovery', 'Show up in AI answers', 'Be the store ChatGPT, Gemini and Perplexity recommend.'], ['blog', 'More traffic from blog posts', 'Regular articles written around your keywords.'], ['store-performance', 'A faster store', 'Core Web Vitals, images and app scripts.']];

/** DEMO ONLY. Keyword ideas "found" in the synced catalogue, with fictional figures. A connected store never reads these. */
interface Kw { keyword: string; kind: 'Main' | 'Long-tail' | 'Added by you'; volume: number; difficulty: number; cpc: number }
const KEYWORDS: Kw[] = [
  { keyword: 'oak dining table', kind: 'Main', volume: 8100, difficulty: 46, cpc: 1.85 }, { keyword: 'linen sofa', kind: 'Main', volume: 5400, difficulty: 41, cpc: 2.1 }, { keyword: 'solid wood desk', kind: 'Main', volume: 4400, difficulty: 44, cpc: 1.7 },
  { keyword: 'ceramic table lamp', kind: 'Main', volume: 3600, difficulty: 29, cpc: 0.95 }, { keyword: 'walnut bookshelf', kind: 'Main', volume: 2900, difficulty: 33, cpc: 1.4 }, { keyword: 'velvet accent chair', kind: 'Main', volume: 2400, difficulty: 31, cpc: 1.25 },
  { keyword: 'made in usa solid wood furniture', kind: 'Long-tail', volume: 590, difficulty: 22, cpc: 1.3 }, { keyword: 'linen sofa with removable covers', kind: 'Long-tail', volume: 480, difficulty: 18, cpc: 1.6 }, { keyword: 'how to care for oiled wood table', kind: 'Long-tail', volume: 390, difficulty: 8, cpc: 0.25 },
  { keyword: 'oak dining table for small apartment', kind: 'Long-tail', volume: 320, difficulty: 14, cpc: 1.1 }, { keyword: 'ceramic table lamp with dimmer', kind: 'Long-tail', volume: 210, difficulty: 11, cpc: 0.7 }, { keyword: 'walnut bookshelf for heavy books', kind: 'Long-tail', volume: 170, difficulty: 9, cpc: 0.8 },
];
const SUGGESTED_KEYWORDS = KEYWORDS.filter((k) => k.kind === 'Main' || k.volume >= 320).map((k) => k.keyword);
/** A keyword the merchant typed gets a rough estimate so the row is not empty. */
const estimate = (keyword: string): Kw => { const h = [...keyword].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7); return { keyword, kind: 'Added by you', volume: 90 + (h % 40) * 30, difficulty: 8 + (h % 37), cpc: +(0.3 + (h % 17) / 10).toFixed(2) }; };
interface Rival { domain: string; shared: number; visits: number; top: string }
const RIVALS: Rival[] = [
  { domain: 'oakandlinen.test', shared: 9, visits: 48000, top: 'oak dining table' }, { domain: 'hearthfurniture.test', shared: 7, visits: 112000, top: 'linen sofa' }, { domain: 'smallspace-living.test', shared: 6, visits: 31000, top: 'oak dining table for small apartment' },
  { domain: 'brooklyn-woodworks.test', shared: 5, visits: 12000, top: 'solid wood desk' }, { domain: 'nordic-nest.test', shared: 4, visits: 76000, top: 'ceramic table lamp' }, { domain: 'modernloft-home.test', shared: 3, visits: 54000, top: 'velvet accent chair' },
];
/** What a connected merchant can lead with: the server's pillar keys, so nothing needs translating on the way out. */
const LIVE_GOALS: [string, string, string][] = [['seo', 'Rank higher on Google', 'Titles, descriptions, schema and technical SEO.'], ['content', 'Better product and collection content', 'Descriptions that answer what shoppers ask.'], ['ai-discovery', 'Show up in AI answers', 'Be the store ChatGPT, Gemini and Perplexity recommend.'], ['speed', 'A faster store', 'Core Web Vitals, images and app scripts.']];
const CONSENT_TEXT: Record<string, string> = { ask: 'Rankvora shows each fix first. Nothing changes in your store until you press Fix and confirm.', none: 'Rankvora audits and recommends only. It never writes to your store.', low_risk: 'Setup no longer offers this. It stays until you pick another answer.' };
interface LiveKw { keyword: string; source: string }
/** Everything a list has held since the screen opened, so an untick leaves the row there to tick again. */
function useEverSeen(list: string[]): string[] {
  const [seen, setSeen] = useState<string[]>(list);
  useEffect(() => { setSeen((prev) => { const add = list.filter((x) => !prev.includes(x)); return add.length ? [...prev, ...add] : prev; }); }, [list]);
  return [...new Set([...list, ...seen])];
}
const ASSISTANTS: [string, string][] = [['ChatGPT', 'OpenAI'], ['Gemini', 'Google'], ['AI Overviews', 'Google Search'], ['Perplexity', 'Perplexity'], ['Claude', 'Anthropic'], ['Copilot', 'Microsoft']];
const CRAWLERS: [GuidedSetup['crawlerPolicy'], string, string][] = [['allow-all', 'Allow all AI crawlers', 'Recommended. Assistants can read your products and recommend them.'], ['search-only', 'AI search only', 'Assistants that answer shoppers may read the store. Crawlers that only collect training data are blocked.'], ['block-all', 'Block all AI crawlers', 'Your store will not appear in AI answers.']];
/** DEMO ONLY. What the simulated sync fills in so every step opens already answered. A connected store is never prefilled from this. */
const SUGGESTED: Partial<GuidedSetup> = { industries: ['home-furniture'], markets: ['US', 'CA'], language: 'en', improveFirst: ['search-snippets'], targetKeywords: SUGGESTED_KEYWORDS, competitors: RIVALS.slice(0, 3).map((r) => r.domain), assistants: ['ChatGPT', 'Gemini', 'AI Overviews', 'Perplexity', 'Claude'], crawlerPolicy: 'allow-all', publishAiFiles: true };

const Fields = ({ children, min = 220 }: { children: ReactNode; min?: number }) => <div className="rv-grid" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))`, alignItems: 'start' }}>{children}</div>;
const Block = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => <section className="ob-block"><div><h3>{title}</h3>{hint && <p>{hint}</p>}</div>{children}</section>;
const Difficulty = ({ value }: { value: number }) => { const tone = value < 25 ? 'success' : value < 45 ? 'warning' : 'critical'; return <span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap' }}><span className={`ob-kd ${tone}`} aria-hidden="true"><i style={{ width: `${value}%` }} /></span><span>{value}</span><span className="rv-muted" style={{ fontSize: 12 }}>{value < 25 ? 'Easy' : value < 45 ? 'Medium' : 'Hard'}</span></span>; };

/**
 * First-run onboarding: five short steps shown as a pop-up over the app, with the sidebar left in place.
 * Rankvora syncs the store first and fills every answer in, so the merchant confirms rather than types.
 */
export function Onboarding() {
  const { state, dispatch, isLive } = useStore(); const navigate = useNavigate(); const toast = useToast(); const [tab, setTab] = useSectionTab('onboarding');
  // A connected store: no simulated sync, no fixture prefill. Everything shown is what the server returned or what the merchant typed.
  const live = isLive ? state.onboarding.live : undefined; const sug = live?.suggestions ?? null;
  const steps = SECTION_TABS.onboarding; const idx = Math.max(0, steps.findIndex((t) => t.id === tab)); const last = steps.length - 1;
  const s = state.onboarding.setup; const done = state.onboarding.completed; const counts = state.store.counts;
  const set = (patch: Partial<GuidedSetup>) => { dispatch({ type: 'SETUP_SET', patch }); setError(''); };
  const [error, setError] = useState(''); const [kw, setKw] = useState(''); const [rival, setRival] = useState(''); const [fieldError, setFieldError] = useState('');
  const [picker, setPicker] = useState<{ id: string; property: string } | null>(null);
  // Sync: runs once on a fresh install, then prefills every step. A store that already has answers skips it.
  const syncItems: [string, string][] = [['Products', fmtNum(counts.products)], ['Collections', fmtNum(counts.collections)], ['Pages', fmtNum(counts.pages)], ['Blog posts', fmtNum(counts.articles)], ['Images', fmtNum(counts.products * 3)], ['Reading your content', 'industry, keywords, competitors']];
  const fresh = !isLive && !done && s.industries.length === 0; const [synced, setSynced] = useState(fresh ? 0 : syncItems.length); const syncing = !isLive && synced < syncItems.length;
  const liveKeywords = useEverSeen(s.targetKeywords); const liveRivals = useEverSeen(s.competitors);
  useEffect(() => {
    if (!syncing) return;
    const id = window.setTimeout(() => { const n = synced + 1; setSynced(n); if (n === syncItems.length) { dispatch({ type: 'SYNC_SHOPIFY' }); dispatch({ type: 'SETUP_SET', patch: { ...SUGGESTED, storeName: s.storeName || state.store.name, brandName: s.brandName || state.store.name } }); } }, 520);
    return () => window.clearTimeout(id);
  }, [synced]); // eslint-disable-line react-hooks/exhaustive-deps
  const custom = s.targetKeywords.filter((k) => !KEYWORDS.some((x) => x.keyword === k)).map(estimate); const kwRows = [...KEYWORDS, ...custom];
  const customRivals: Rival[] = s.competitors.filter((c) => !RIVALS.some((r) => r.domain === c)).map((domain) => ({ domain, shared: 0, visits: 0, top: '' })); const rivalRows = [...RIVALS, ...customRivals];
  const market = s.markets.length === 2 ? 'both' : s.markets[0] ?? ''; const mode = state.permissions.mode === 'autopilot' ? 'autopilot' : 'analysis';
  const google = state.connections.filter((c) => c.id === 'gsc' || c.id === 'ga4');
  // Connected store: the lists the server accepts, and what each select shows.
  const industryOptions = live?.industryOptions.length ? live.industryOptions : INDUSTRIES.map(([, l]) => l);
  const liveIndustry = s.industries[0] ? industryLabel(s.industries[0], industryOptions) ?? s.industries[0] : '';
  const languageOptions = [...new Set([...(sug?.languages ? sug.languages.map((l) => l.locale) : languageChoices(null)), ...(s.language ? [s.language] : [])])];
  const marketChoices = countryNames().filter((c) => !s.markets.includes(c));
  const sugKeywords = sug?.keywords ?? [];
  const liveKwRows: LiveKw[] = [...new Set([...liveKeywords, ...sugKeywords.map((k) => k.value)])].map((keyword) => ({ keyword, source: sugKeywords.find((k) => k.value === keyword)?.source || 'Added by you' }));
  const consentChoices = [...AUTOMATION_CONSENT_OPTIONS, ...(s.automationConsent === 'low_risk' ? [{ value: 'low_risk' as const, label: consentLabel('low_risk') }] : [])];
  const missing = (i: number): string => { const id = steps[i]?.id;
    if (isLive) {
      if (id === 'store') { if (!s.storeName.trim() || !s.brandName.trim()) return 'Enter your store and brand name.'; if (!s.industries.length) return REQUIRED_FIELD_MESSAGE.industries; if (s.industries.some((v) => industryLabel(v, industryOptions) === null)) return 'Choose an industry from the list.'; if (!s.markets.length) return REQUIRED_FIELD_MESSAGE.targetCountries; if (!s.language) return REQUIRED_FIELD_MESSAGE.contentLanguage; }
      if (id === 'goals' && !s.improveFirst.some((v) => pillarFor(v))) return REQUIRED_FIELD_MESSAGE.priorityPillars;
      if (id === 'finish' && !s.automationConsent) return REQUIRED_FIELD_MESSAGE.automationConsent;
      return '';
    }
    if (id === 'store') { if (!s.storeName.trim() || !s.brandName.trim()) return 'Enter your store and brand name.'; if (!s.industries.length) return 'Choose your industry.'; if (!s.markets.length) return 'Choose your target market.'; if (!s.language) return 'Choose your language.'; }
    if (id === 'goals') { if (!s.improveFirst.length) return 'Choose what you want to improve first.'; if (!s.targetKeywords.length) return 'Keep at least one keyword.'; }
    if (id === 'ai') { if (!s.crawlerPolicy) return 'Choose how AI crawlers may read your store.'; }
    return ''; };
  const go = (i: number) => { if (i < 0 || i > last) return; setError(''); setFieldError(''); setPicker(null); if (!done && i + 1 > state.onboarding.step) dispatch({ type: 'ONBOARDING_STEP', step: i + 1 }); setTab(steps[i].id); document.getElementById('ob-body')?.scrollTo({ top: 0 }); };
  const next = () => { const e = missing(idx); if (e) { setError(e); return; } go(idx + 1); };
  const finish = () => {
    const bad = steps.findIndex((_, i) => missing(i)); if (bad >= 0) { const e = missing(bad); go(bad); setError(e); return; }
    if (isLive) {
      // The server does the work and the store reports the real outcome: one operation saves the answers, finishes setup and starts the first audit.
      if (done) { dispatch({ type: 'ONBOARDING_SAVE' }); return; }
      dispatch({ type: 'ONBOARDING_COMPLETE' }); navigate(state.onboarding.audit?.firstAuditAt ? '/dashboard' : '/audit-store'); return;
    }
    if (done) { toast('Onboarding answers saved'); navigate('/dashboard'); return; }
    dispatch({ type: 'KEYWORDS_TRACK', keywords: s.targetKeywords });
    if (s.publishAiFiles) { dispatch({ type: 'AI_GENERATE_LLMS' }); dispatch({ type: 'AI_SET_LLMS_PUBLISHED', published: true }); }
    dispatch({ type: 'ONBOARDING_COMPLETE' }); dispatch({ type: 'START_SCAN', trigger: 'onboarding' }); toast('You are set up. First audit started.'); navigate('/dashboard/audits/scan-015');
  };
  const addKeyword = () => { const v = kw.trim().toLowerCase(); if (v.length < 3) { setFieldError('Enter a keyword of at least three letters.'); return; } if (s.targetKeywords.includes(v)) { setFieldError('Already on the list.'); return; } if (isLive && v.length > LIVE_LIMITS.keywordLength) { setFieldError(`A keyword can be at most ${LIVE_LIMITS.keywordLength} characters.`); return; } if (isLive && s.targetKeywords.length >= LIVE_LIMITS.keywords) { setFieldError(`${LIVE_LIMITS.keywords} keywords is the limit. Untick one first.`); return; } set({ targetKeywords: [...s.targetKeywords, v] }); setKw(''); setFieldError(''); };
  const addRival = () => { const v = rival.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''); if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) { setFieldError('Enter a domain such as example-store.com.'); return; } if (s.competitors.includes(v)) { setFieldError('Already on the list.'); return; } if (s.competitors.length >= 5) { setFieldError('Five competitors is the limit. Untick one first.'); return; } set({ competitors: [...s.competitors, v] }); setRival(''); setFieldError(''); };
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const toggleRival = (d: string) => { if (!s.competitors.includes(d) && s.competitors.length >= 5) { setFieldError('Five competitors is the limit. Untick one first.'); return; } setFieldError(''); set({ competitors: toggleIn(s.competitors, d) }); };
  const toggleLiveKeyword = (k: string) => { if (!s.targetKeywords.includes(k) && s.targetKeywords.length >= LIVE_LIMITS.keywords) { setFieldError(`${LIVE_LIMITS.keywords} keywords is the limit. Untick one first.`); return; } setFieldError(''); set({ targetKeywords: toggleIn(s.targetKeywords, k) }); };
  const industry = isLive ? liveIndustry || undefined : INDUSTRIES.find((x) => x[0] === s.industries[0])?.[1];
  const suggestionRow = (text: string, onUse: () => void) => <div className="rv-row" style={{ gap: 8 }}><span className="rv-muted">{text}</span><s-button variant="tertiary" onClick={onUse}>Use this</s-button></div>;
  return (
    <div className="ob-wrap">
      <div className="ob-modal" role="dialog" aria-labelledby="ob-title">
        <header className="ob-head">
          <div><h1 id="ob-title">{done ? 'Onboarding' : 'Welcome to Rankvora AI'}</h1><p>{isLive ? (done ? 'Your answers stay editable. Press Save changes to keep a change.' : 'Five short steps, about two minutes. Suggestions come from your own store. Nothing is saved until you finish.') : done ? 'Your answers stay editable. Rankvora works from them every day.' : 'Five short steps, about two minutes. We filled in what we could from your store.'}</p></div>
          <button type="button" className="rv-dialog-x" aria-label={done ? 'Close onboarding' : isLive ? 'Close setup. Your answers are not saved until you finish.' : 'Save and finish later'} onClick={() => navigate('/dashboard')}>×</button>
        </header>
        <ol className="ob-steps" aria-label="Onboarding steps">
          {steps.map((t, i) => { const reached = done || i < state.onboarding.step; const cls = i === idx ? 'current' : i < idx || (done && i !== idx) ? 'done' : ''; return <li key={t.id} className={cls}><button type="button" disabled={!reached || syncing} aria-current={i === idx ? 'step' : undefined} onClick={() => go(i)}><span className="n" aria-hidden="true">{cls === 'done' ? '✓' : i + 1}</span><span>{t.label}</span></button></li>; })}
        </ol>
        <div className="ob-body" id="ob-body" tabIndex={-1}>
          {error && <div className="ob-error" role="alert">{error}</div>}
          {tab === 'store' && isLive && (<>
            <Block title="Your store" hint="Read from Shopify. Nothing in your store is changed.">
              {live && !live.detection.available && <p className="rv-muted" style={{ margin: 0 }}>Rankvora could not read your store details{live.detection.reason ? `: ${live.detection.reason}` : ''}. Fill in the answers yourself.</p>}
              {sug && !sug.available && <p className="rv-muted" style={{ margin: 0 }}>Suggestions are not available{sug.reason ? `: ${sug.reason}` : ''}. Fill in the answers yourself.</p>}
              {counts.products + counts.collections + counts.pages + counts.articles > 0
                ? <ul className="ob-sync" aria-live="polite">{[['Products', counts.products], ['Collections', counts.collections], ['Pages', counts.pages], ['Blog posts', counts.articles]].map(([label, value]) => <li key={label} className="ok"><span className="dot" aria-hidden="true">✓</span><span>{label}</span><b>{fmtNum(Number(value))}</b></li>)}</ul>
                : <p className="rv-muted" style={{ margin: 0 }}>No products, pages or posts have been read from Shopify yet. Sync your store to read them.</p>}
              <div><s-button variant="tertiary" icon="refresh" onClick={() => dispatch({ type: 'SYNC_SHOPIFY' })}>Sync store</s-button></div>
            </Block>
            <Block title="About your store">
              <Fields>
                <s-text-field label="Store name" value={s.storeName} onInput={(e) => set({ storeName: e.currentTarget.value })} />
                <s-text-field label="Brand name" value={s.brandName} details="Shown at the end of your meta titles." onInput={(e) => set({ brandName: e.currentTarget.value })} />
              </Fields>
              <Fields min={180}>
                <div className="rv-col" style={{ gap: 6 }}>
                  <s-select label="Industry" value={liveIndustry} details="What your store mainly sells." onChange={(e) => set({ industries: e.currentTarget.value ? [e.currentTarget.value, ...s.industries.slice(1).filter((v) => v !== e.currentTarget.value)] : [] })}>
                    <s-option value="">Choose an industry</s-option>
                    {[...new Set([...industryOptions, ...(liveIndustry && !industryOptions.includes(liveIndustry) ? [liveIndustry] : [])])].map((l) => <s-option key={l} value={l}>{l}</s-option>)}
                  </s-select>
                  {sug?.industry && !s.industries.includes(sug.industry.value) && suggestionRow(`Suggested: ${sug.industry.value}. ${sug.industry.basis}`, () => set({ industries: [sug.industry!.value] }))}
                </div>
                <div className="rv-col" style={{ gap: 6 }}>
                  <s-select label="Language" value={s.language} details="The language your store is written in." onChange={(e) => set({ language: e.currentTarget.value })}>
                    <s-option value="">Choose a language</s-option>
                    {languageOptions.map((code) => <s-option key={code} value={code}>{languageLabel(code)}</s-option>)}
                  </s-select>
                  {!s.language && sug?.languages?.find((l) => l.primary) && suggestionRow(`Your store's main language: ${languageLabel(sug.languages.find((l) => l.primary)!.locale)}.`, () => set({ language: sug.languages!.find((l) => l.primary)!.locale }))}
                </div>
              </Fields>
              <div className="rv-col" style={{ gap: 6 }}>
                <b>Target markets</b>
                <span className="rv-muted">Where most of your customers are.</span>
                <div className="rv-row" style={{ gap: 6 }}>{s.markets.length === 0 ? <span className="rv-muted">None chosen yet.</span> : s.markets.map((m) => <s-button key={m} variant="tertiary" accessibilityLabel={`Remove ${m}`} onClick={() => set({ markets: s.markets.filter((x) => x !== m) })}>{m} ×</s-button>)}</div>
                <s-select label="Add a market" value="" onChange={(e) => { const v = e.currentTarget.value; if (v) set({ markets: [...new Set([...s.markets, v])] }); }}>
                  <s-option value="">Choose a country</s-option>
                  {marketChoices.map((c) => <s-option key={c} value={c}>{c}</s-option>)}
                </s-select>
                {sug?.detectedCountry && !s.markets.includes(countryNameFor(sug.detectedCountry)) && suggestionRow(`Your store is based in ${sug.detectedCountry}.`, () => set({ markets: [...new Set([...s.markets, countryNameFor(sug.detectedCountry!)])] }))}
              </div>
            </Block>
          </>)}
          {tab === 'store' && !isLive && (<>
            <Block title={syncing ? 'Syncing your store' : 'Store synced'} hint={syncing ? 'Rankvora is reading your catalogue so it can suggest the rest. Nothing in your store is changed.' : 'Everything below was suggested from what we read. Change anything that looks wrong.'}>
              <ul className="ob-sync" aria-live="polite">{syncItems.map(([label, value], i) => <li key={label} className={i < synced ? 'ok' : i === synced ? 'run' : ''}><span className="dot" aria-hidden="true">{i < synced ? '✓' : ''}</span><span>{label}</span><b>{i < synced ? value : i === synced ? 'Syncing…' : 'Waiting'}</b></li>)}</ul>
              {!syncing && <div><s-button variant="tertiary" icon="refresh" onClick={() => { setSynced(0); }}>Sync again</s-button></div>}
            </Block>
            {!syncing && (
              <Block title="About your store">
                <Fields>
                  <s-text-field label="Store name" value={s.storeName} onInput={(e) => set({ storeName: e.currentTarget.value })} />
                  <s-text-field label="Brand name" value={s.brandName} details="Shown at the end of your meta titles." onInput={(e) => set({ brandName: e.currentTarget.value })} />
                </Fields>
                <Fields min={180}>
                  <s-select label="Industry" value={s.industries[0] ?? ''} details={`Suggested from your ${fmtNum(counts.products)} products.`} onChange={(e) => set({ industries: [e.currentTarget.value] })}>{INDUSTRIES.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}</s-select>
                  <s-select label="Target market" value={market} details="Where most of your customers are." onChange={(e) => set({ markets: e.currentTarget.value === 'both' ? ['US', 'CA'] : [e.currentTarget.value as 'US' | 'CA'] })}><s-option value="US">United States</s-option><s-option value="CA">Canada</s-option><s-option value="both">United States and Canada</s-option></s-select>
                  <s-select label="Language" value={s.language || 'en'} details="The language your store is written in." onChange={(e) => set({ language: e.currentTarget.value as GuidedSetup['language'] })}><s-option value="en">English</s-option><s-option value="fr">French</s-option></s-select>
                </Fields>
              </Block>
            )}
          </>)}
          {tab === 'goals' && isLive && (<>
            <Block title="What do you want to improve first?" hint="Rankvora puts these at the top of your dashboard. You still get everything else. Choose one or more.">
              <div className="ob-checks">{LIVE_GOALS.map(([v, label, text]) => <label key={v} className={s.improveFirst.includes(v) ? 'on' : ''}><input type="checkbox" checked={s.improveFirst.includes(v)} onChange={() => set({ improveFirst: toggleIn(s.improveFirst, v) })} /><span><b>{label}</b><span className="rv-muted">{text}</span></span></label>)}</div>
            </Block>
            <Block title="Your keywords" hint={`${s.targetKeywords.length} of ${LIVE_LIMITS.keywords} selected. These are keywords you added or ones found in your own products and collections. Untick any you do not want to rank for. Optional.${sug && !sug.available ? ` Keyword suggestions are not available${sug.reason ? `: ${sug.reason}` : ''}.` : ''}`}>
              {liveKwRows.length > 0 && (
                <div className="ob-table">
                  <DataTable<LiveKw> rows={liveKwRows} getId={(k) => k.keyword} page={0} pageCount={1} onPage={() => {}} noun="keywords" selected={new Set(s.targetKeywords)} onToggle={toggleLiveKeyword} onTogglePage={() => set({ targetKeywords: liveKwRows.every((k) => s.targetKeywords.includes(k.keyword)) ? [] : liveKwRows.slice(0, LIVE_LIMITS.keywords).map((k) => k.keyword) })}
                    columns={[
                      { key: 'keyword', title: 'Keyword', listSlot: 'primary', render: (k) => <span className="rv-strong">{k.keyword}</span> },
                      { key: 'source', title: 'Where it came from', listSlot: 'secondary', render: (k) => k.source },
                    ]} />
                </div>
              )}
              <div className="rv-searchrow"><div className="grow"><s-text-field label="Add your own keyword" labelAccessibilityVisibility="exclusive" placeholder="Add your own keyword" value={kw} error={fieldError || undefined} onInput={(e) => { setKw(e.currentTarget.value); setFieldError(''); }} /></div><s-button onClick={addKeyword}>Add keyword</s-button></div>
            </Block>
          </>)}
          {tab === 'goals' && !isLive && (<>
            <Block title="What do you want to improve first?" hint="Rankvora puts this at the top of your dashboard. You still get everything else.">
              <fieldset className="rv-choice ob-two"><legend className="rv-visually-hidden">Main goal</legend>
                {IMPROVE.map(([v, label, text]) => <label key={v} className={s.improveFirst[0] === v ? 'on' : ''}><input type="radio" name="goal" checked={s.improveFirst[0] === v} onChange={() => set({ improveFirst: [v] })} /><span><b>{label}</b><span className="rv-muted">{text}</span></span></label>)}
              </fieldset>
            </Block>
            <Block title="Your keywords" hint={`Found in your products, collections and blog posts. ${s.targetKeywords.length} selected. Untick any you do not want to rank for.`}>
              <div className="ob-table">
                <DataTable<Kw> rows={kwRows} getId={(k) => k.keyword} page={0} pageCount={1} onPage={() => {}} noun="keywords" selected={new Set(s.targetKeywords)} onToggle={(id) => set({ targetKeywords: toggleIn(s.targetKeywords, id) })} onTogglePage={() => set({ targetKeywords: kwRows.every((k) => s.targetKeywords.includes(k.keyword)) ? [] : kwRows.map((k) => k.keyword) })}
                  columns={[
                    { key: 'keyword', title: 'Keyword', listSlot: 'primary', render: (k) => <span className="rv-strong">{k.keyword}</span> },
                    { key: 'kind', title: 'Type', listSlot: 'kicker', render: (k) => <s-badge tone={k.kind === 'Main' ? 'info' : k.kind === 'Long-tail' ? 'neutral' : 'success'}>{k.kind}</s-badge> },
                    { key: 'volume', title: 'Searches / month', format: 'numeric', listSlot: 'labeled', render: (k) => fmtNum(k.volume) },
                    { key: 'difficulty', title: 'Difficulty', listSlot: 'labeled', text: (k) => String(k.difficulty), render: (k) => <Difficulty value={k.difficulty} /> },
                    { key: 'cpc', title: 'CPC', format: 'numeric', listSlot: 'labeled', render: (k) => `$${k.cpc.toFixed(2)}` },
                  ]} />
              </div>
              <div className="rv-searchrow"><div className="grow"><s-text-field label="Add your own keyword" labelAccessibilityVisibility="exclusive" placeholder="Add your own keyword" value={kw} error={fieldError || undefined} onInput={(e) => { setKw(e.currentTarget.value); setFieldError(''); }} /></div><s-button onClick={addKeyword}>Add keyword</s-button></div>
            </Block>
          </>)}
          {tab === 'competitors' && isLive && (
            <Block title="Your competitors" hint={`${s.competitors.length} of ${LIVE_LIMITS.competitors} selected. Add the stores you compete with. Rankvora compares your rankings and AI mentions with theirs on the first audit. Optional.`}>
              {liveRivals.length > 0 && (
                <div className="ob-table">
                  <DataTable<string> rows={liveRivals} getId={(d) => d} page={0} pageCount={1} onPage={() => {}} noun="competitors" selected={new Set(s.competitors)} onToggle={toggleRival} onTogglePage={() => set({ competitors: s.competitors.length ? [] : liveRivals.slice(0, LIVE_LIMITS.competitors) })}
                    columns={[
                      { key: 'domain', title: 'Store', listSlot: 'primary', render: (d) => <span className="rv-strong">{d}</span> },
                      { key: 'note', title: 'Status', listSlot: 'secondary', render: () => <s-text color="subdued">Checked on the first audit</s-text> },
                    ]} />
                </div>
              )}
              <div className="rv-searchrow"><div className="grow"><s-text-field label="Add a competitor" labelAccessibilityVisibility="exclusive" placeholder="Add a competitor, for example example-store.com" value={rival} error={fieldError || undefined} onInput={(e) => { setRival(e.currentTarget.value); setFieldError(''); }} /></div><s-button onClick={addRival}>Add competitor</s-button></div>
            </Block>
          )}
          {tab === 'competitors' && !isLive && (
            <Block title="Your competitors" hint={`Stores that rank for the keywords you picked. ${s.competitors.length} of 5 selected. Rankvora compares your rankings and AI mentions with theirs.`}>
              <div className="ob-table">
                <DataTable<Rival> rows={rivalRows} getId={(r) => r.domain} page={0} pageCount={1} onPage={() => {}} noun="competitors" selected={new Set(s.competitors)} onToggle={toggleRival} onTogglePage={() => set({ competitors: s.competitors.length ? [] : rivalRows.slice(0, 5).map((r) => r.domain) })}
                  columns={[
                    { key: 'domain', title: 'Store', listSlot: 'primary', render: (r) => <span className="rv-strong">{r.domain}</span> },
                    { key: 'shared', title: 'Shared keywords', listSlot: 'labeled', text: (r) => String(r.shared), render: (r) => (r.top ? `${r.shared} of ${KEYWORDS.length}` : <s-badge tone="success">Added by you</s-badge>) },
                    { key: 'top', title: 'Ranks best for', listSlot: 'secondary', render: (r) => r.top || <s-text color="subdued">Checked on the first audit</s-text> },
                    { key: 'visits', title: 'Search visits / month', format: 'numeric', listSlot: 'labeled', render: (r) => (r.visits ? fmtNum(r.visits) : '—') },
                  ]} />
              </div>
              <div className="rv-searchrow"><div className="grow"><s-text-field label="Add a competitor" labelAccessibilityVisibility="exclusive" placeholder="Add a competitor, for example example-store.com" value={rival} error={fieldError || undefined} onInput={(e) => { setRival(e.currentTarget.value); setFieldError(''); }} /></div><s-button onClick={addRival}>Add competitor</s-button></div>
            </Block>
          )}
          {tab === 'ai' && isLive && (
            <Block title="AI search" hint="Nothing on this step needs an answer from you.">
              <p className="rv-muted" style={{ margin: 0 }}>Which AI assistants Rankvora asks, who may crawl your store and the llms.txt and agents.md files are managed after setup, under AI Discovery. They are not part of what setup saves, so this screen offers no choices for them.</p>
            </Block>
          )}
          {tab === 'ai' && !isLive && (<>
            <Block title="Where do you want to be recommended?" hint="Rankvora checks these assistants for your keywords and reports whether they name your store.">
              <div className="ob-checks">{ASSISTANTS.map(([name, by]) => <label key={name} className={s.assistants.includes(name) ? 'on' : ''}><input type="checkbox" checked={s.assistants.includes(name)} onChange={() => set({ assistants: toggleIn(s.assistants, name) })} /><span><b>{name}</b><span className="rv-muted">{by}</span></span></label>)}</div>
            </Block>
            <Block title="AI crawler access" hint="Whether AI assistants may read your storefront.">
              <fieldset className="rv-choice"><legend className="rv-visually-hidden">AI crawler access</legend>
                {CRAWLERS.map(([v, label, text]) => <label key={v} className={s.crawlerPolicy === v ? 'on' : ''}><input type="radio" name="crawlers" checked={s.crawlerPolicy === v} onChange={() => set({ crawlerPolicy: v })} /><span><b>{label}</b><span className="rv-muted">{text}</span></span></label>)}
              </fieldset>
            </Block>
            <Block title="AI files">
              <s-switch label="Create llms.txt and agents.md for my store" details="Plain-text guides that tell AI assistants what you sell and where your products, policies and FAQs are. Rankvora writes them from your synced content and keeps them up to date." checked={s.publishAiFiles} onChange={(e) => set({ publishAiFiles: e.currentTarget.checked })} />
            </Block>
          </>)}
          {tab === 'finish' && isLive && (<>
            <Block title="How should changes to your store be approved?" hint="This is the permission Rankvora works within. You can change it later.">
              <fieldset className="rv-choice ob-two"><legend className="rv-visually-hidden">Approval of changes</legend>
                {consentChoices.map(({ value, label }) => <label key={value} className={s.automationConsent === value ? 'on' : ''}><input type="radio" name="consent" checked={s.automationConsent === value} onChange={() => set({ automationConsent: value })} /><span><b>{label}</b><span className="rv-muted">{CONSENT_TEXT[value]}</span></span></label>)}
              </fieldset>
            </Block>
            <Block title="Connect Google (optional)" hint="Adds real clicks, rankings and traffic to your reports. Connect it under Integrations, now or after setup.">
              <div className="rv-grid rv-g2">{google.map((c) => { const on = c.status === 'connected';
                return <div key={c.id} className="ob-conn"><div className="rv-row rv-between"><b>{c.provider}</b><Pill tone={on ? 'success' : 'neutral'}>{on ? 'Connected' : 'Not connected'}</Pill></div><span className="rv-muted">{on ? `${c.property ?? 'Connected'}` : c.id === 'gsc' ? 'Clicks, impressions and rankings from Google Search.' : 'Visits and sales that come from search and AI.'}</span>
                  {!on && <div><s-button onClick={() => navigate(`/integrations/${c.id}`)}>Open Integrations</s-button></div>}
                </div>; })}</div>
            </Block>
            <Block title="Ready to go">
              <ul className="ob-summary">
                <li><span>Store</span><b>{s.storeName} · {industry ?? 'Industry not set'}</b></li>
                <li><span>Markets</span><b>{s.markets.length ? s.markets.join(', ') : 'Not chosen'}</b></li>
                <li><span>Lead with</span><b>{s.improveFirst.map((v) => LIVE_GOALS.find((x) => x[0] === pillarFor(v))?.[1]).filter(Boolean).join(', ') || 'Not chosen'}</b></li>
                <li><span>Tracking</span><b>{s.targetKeywords.length} keywords · {s.competitors.length} competitors</b></li>
                <li><span>Approval</span><b>{s.automationConsent ? consentLabel(s.automationConsent) : 'Not chosen'}</b></li>
              </ul>
              <p className="rv-muted" style={{ margin: 0 }}>{done ? 'Save changes to keep your answers. This does not start another audit.' : 'Finishing saves your answers, then starts your first audit. Results appear on the dashboard when it finishes.'}</p>
            </Block>
          </>)}
          {tab === 'finish' && !isLive && (<>
            <Block title="How should Rankvora work?" hint="You can switch at any time.">
              <fieldset className="rv-choice ob-two"><legend className="rv-visually-hidden">Working mode</legend>
                <label className={mode === 'analysis' ? 'on' : ''}><input type="radio" name="mode" checked={mode === 'analysis'} onChange={() => dispatch({ type: 'SET_PERMISSIONS', patch: { mode: 'analysis' } })} /><span><b>Audit only</b><span className="rv-muted">Rankvora audits your store every week and shows what to fix. Nothing changes unless you press Fix and confirm.</span></span></label>
                <label className={mode === 'autopilot' ? 'on' : ''}><input type="radio" name="mode" checked={mode === 'autopilot'} onChange={() => dispatch({ type: 'SET_PERMISSIONS', patch: { mode: 'autopilot' } })} /><span><b>Autopilot</b><span className="rv-muted">Rankvora audits every week and applies the fixes your settings allow, on its own. Every change can be undone.</span></span></label>
              </fieldset>
            </Block>
            <Block title="Connect Google (optional)" hint="Adds real clicks, rankings and traffic to your reports. You can skip this and connect later under Integrations.">
              <div className="rv-grid rv-g2">{google.map((c) => { const on = c.status === 'connected'; const open = picker?.id === c.id;
                return <div key={c.id} className="ob-conn"><div className="rv-row rv-between"><b>{c.provider}</b><Pill tone={on ? 'success' : 'neutral'}>{on ? 'Connected' : 'Not connected'}</Pill></div><span className="rv-muted">{on ? `${c.property}` : c.id === 'gsc' ? 'Clicks, impressions and rankings from Google Search.' : 'Visits and sales that come from search and AI.'}</span>
                  {open ? <div className="rv-col" style={{ gap: 8 }}><s-select label="Property" value={picker!.property} details="Simulated in this preview. No Google sign-in is opened." onChange={(e) => setPicker({ id: c.id, property: e.currentTarget.value })}>{c.availableProperties.map((pr) => <s-option key={pr.id} value={pr.id}>{pr.label}</s-option>)}</s-select><div className="rv-row"><s-button variant="primary" onClick={() => { dispatch({ type: 'CONNECT', id: c.id, propertyId: picker!.property }); toast(`${c.provider} connected`); setPicker(null); }}>Connect</s-button><s-button onClick={() => setPicker(null)}>Cancel</s-button></div></div>
                    : !on && <div><s-button onClick={() => setPicker({ id: c.id, property: c.availableProperties[0]?.id ?? '' })}>Connect</s-button></div>}
                </div>; })}</div>
            </Block>
            <Block title="Ready to go">
              <ul className="ob-summary">
                <li><span>Store</span><b>{s.storeName} · {industry ?? 'Industry not set'}</b></li>
                <li><span>First goal</span><b>{IMPROVE.find((x) => x[0] === s.improveFirst[0])?.[1] ?? 'Not chosen'}</b></li>
                <li><span>Tracking</span><b>{s.targetKeywords.length} keywords · {s.competitors.length} competitors · {s.assistants.length} AI assistants</b></li>
                <li><span>AI files</span><b>{s.publishAiFiles ? 'llms.txt and agents.md will be created' : 'Not created'}</b></li>
              </ul>
              <p className="rv-muted" style={{ margin: 0 }}>Everything else starts with sensible defaults: a weekly audit every Monday, and an email only when something critical is found.</p>
            </Block>
          </>)}
        </div>
        <footer className="ob-foot">
          <span className="rv-muted">Step {idx + 1} of {steps.length}</span>
          <span className="rv-row">
            {idx > 0 && <s-button onClick={() => go(idx - 1)}>Back</s-button>}
            {idx < last ? <s-button variant="primary" disabled={syncing} onClick={next}>{syncing ? 'Syncing…' : 'Continue'}</s-button> : <s-button variant="primary" onClick={finish}>{done ? (isLive ? 'Save changes' : 'Save and close') : isLive ? 'Finish and start first audit' : 'Finish and run first audit'}</s-button>}
          </span>
        </footer>
      </div>
    </div>
  );
}
