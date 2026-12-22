import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../state/store';
import { Pill } from '../../components/viz';
import { DataTable } from '../../components/table';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { fmtNum } from '../../lib/format';
import type { GuidedSetup } from '../../state/types';
import { AUTOMATION_CONSENT_OPTIONS, consentLabel, countryNames, languageChoices, languageLabel, REQUIRED_FIELD_MESSAGE } from '../../data/onboarding.repository';
import { INDUSTRY_CHOICES, LIVE_LIMITS, countryNameFor, industryLabel, pillarFor } from '../../state/onboardingMapping';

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
const Fields = ({ children, min = 220 }: { children: ReactNode; min?: number }) => <div className="rv-grid" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))`, alignItems: 'start' }}>{children}</div>;
const Block = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => <section className="ob-block"><div><h3>{title}</h3>{hint && <p>{hint}</p>}</div>{children}</section>;

/**
 * First-run onboarding: five short steps shown as a pop-up over the app, with the sidebar left in place.
 * Suggestions come from the merchant's own store; nothing is filled in that the server did not return.
 */
export function Onboarding() {
  const { state, dispatch } = useStore(); const navigate = useNavigate(); const [tab, setTab] = useSectionTab('onboarding');
  // Everything shown is what the server returned or what the merchant typed.
  const live = state.onboarding.live; const sug = live?.suggestions ?? null;
  const steps = SECTION_TABS.onboarding; const idx = Math.max(0, steps.findIndex((t) => t.id === tab)); const last = steps.length - 1;
  const s = state.onboarding.setup; const done = state.onboarding.completed; const counts = state.store.counts;
  const set = (patch: Partial<GuidedSetup>) => { dispatch({ type: 'SETUP_SET', patch }); setError(''); };
  const [error, setError] = useState(''); const [kw, setKw] = useState(''); const [rival, setRival] = useState(''); const [fieldError, setFieldError] = useState('');
  const liveKeywords = useEverSeen(s.targetKeywords); const liveRivals = useEverSeen(s.competitors);
  const google = state.connections.filter((c) => c.id === 'gsc' || c.id === 'ga4');
  // The lists the server accepts, and what each select shows.
  const industryOptions = live?.industryOptions.length ? live.industryOptions : INDUSTRY_CHOICES.map(([, l]) => l);
  const liveIndustry = s.industries[0] ? industryLabel(s.industries[0], industryOptions) ?? s.industries[0] : '';
  const languageOptions = [...new Set([...(sug?.languages ? sug.languages.map((l) => l.locale) : languageChoices(null)), ...(s.language ? [s.language] : [])])];
  const marketChoices = countryNames().filter((c) => !s.markets.includes(c));
  const sugKeywords = sug?.keywords ?? [];
  const liveKwRows: LiveKw[] = [...new Set([...liveKeywords, ...sugKeywords.map((k) => k.value)])].map((keyword) => ({ keyword, source: sugKeywords.find((k) => k.value === keyword)?.source || 'Added by you' }));
  const consentChoices = [...AUTOMATION_CONSENT_OPTIONS, ...(s.automationConsent === 'low_risk' ? [{ value: 'low_risk' as const, label: consentLabel('low_risk') }] : [])];
  const missing = (i: number): string => { const id = steps[i]?.id;
    if (id === 'store') { if (!s.storeName.trim() || !s.brandName.trim()) return 'Enter your store and brand name.'; if (!s.industries.length) return REQUIRED_FIELD_MESSAGE.industries; if (s.industries.some((v) => industryLabel(v, industryOptions) === null)) return 'Choose an industry from the list.'; if (!s.markets.length) return REQUIRED_FIELD_MESSAGE.targetCountries; if (!s.language) return REQUIRED_FIELD_MESSAGE.contentLanguage; }
    if (id === 'goals' && !s.improveFirst.some((v) => pillarFor(v))) return REQUIRED_FIELD_MESSAGE.priorityPillars;
    if (id === 'finish' && !s.automationConsent) return REQUIRED_FIELD_MESSAGE.automationConsent;
    return ''; };
  const go = (i: number) => { if (i < 0 || i > last) return; setError(''); setFieldError(''); if (!done && i + 1 > state.onboarding.step) dispatch({ type: 'ONBOARDING_STEP', step: i + 1 }); setTab(steps[i].id); document.getElementById('ob-body')?.scrollTo({ top: 0 }); };
  const next = () => { const e = missing(idx); if (e) { setError(e); return; } go(idx + 1); };
  const finish = () => {
    const bad = steps.findIndex((_, i) => missing(i)); if (bad >= 0) { const e = missing(bad); go(bad); setError(e); return; }
    // The server does the work and the store reports the real outcome: one operation saves the answers, finishes setup and starts the first audit.
    if (done) { dispatch({ type: 'ONBOARDING_SAVE' }); return; }
    dispatch({ type: 'ONBOARDING_COMPLETE' }); navigate(state.onboarding.audit?.firstAuditAt ? '/dashboard' : '/audit-store');
  };
  const addKeyword = () => { const v = kw.trim().toLowerCase(); if (v.length < 3) { setFieldError('Enter a keyword of at least three letters.'); return; } if (s.targetKeywords.includes(v)) { setFieldError('Already on the list.'); return; } if (v.length > LIVE_LIMITS.keywordLength) { setFieldError(`A keyword can be at most ${LIVE_LIMITS.keywordLength} characters.`); return; } if (s.targetKeywords.length >= LIVE_LIMITS.keywords) { setFieldError(`${LIVE_LIMITS.keywords} keywords is the limit. Untick one first.`); return; } set({ targetKeywords: [...s.targetKeywords, v] }); setKw(''); setFieldError(''); };
  const addRival = () => { const v = rival.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''); if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) { setFieldError('Enter a domain such as example-store.com.'); return; } if (s.competitors.includes(v)) { setFieldError('Already on the list.'); return; } if (s.competitors.length >= 5) { setFieldError('Five competitors is the limit. Untick one first.'); return; } set({ competitors: [...s.competitors, v] }); setRival(''); setFieldError(''); };
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const toggleRival = (d: string) => { if (!s.competitors.includes(d) && s.competitors.length >= 5) { setFieldError('Five competitors is the limit. Untick one first.'); return; } setFieldError(''); set({ competitors: toggleIn(s.competitors, d) }); };
  const toggleLiveKeyword = (k: string) => { if (!s.targetKeywords.includes(k) && s.targetKeywords.length >= LIVE_LIMITS.keywords) { setFieldError(`${LIVE_LIMITS.keywords} keywords is the limit. Untick one first.`); return; } setFieldError(''); set({ targetKeywords: toggleIn(s.targetKeywords, k) }); };
  const industry = liveIndustry || undefined;
  const suggestionRow = (text: string, onUse: () => void) => <div className="rv-row" style={{ gap: 8 }}><span className="rv-muted">{text}</span><s-button variant="tertiary" onClick={onUse}>Use this</s-button></div>;
  return (
    <div className="ob-wrap">
      <div className="ob-modal" role="dialog" aria-labelledby="ob-title">
        <header className="ob-head">
          <div><h1 id="ob-title">{done ? 'Onboarding' : 'Welcome to Rankvora AI'}</h1><p>{done ? 'Your answers stay editable. Press Save changes to keep a change.' : 'Five short steps. Suggestions come from your own store. Nothing is saved until you finish.'}</p></div>
          <button type="button" className="rv-dialog-x" aria-label={done ? 'Close onboarding' : 'Close setup. Your answers are not saved until you finish.'} onClick={() => navigate('/dashboard')}>×</button>
        </header>
        <ol className="ob-steps" aria-label="Onboarding steps">
          {steps.map((t, i) => { const reached = done || i < state.onboarding.step; const cls = i === idx ? 'current' : i < idx || (done && i !== idx) ? 'done' : ''; return <li key={t.id} className={cls}><button type="button" disabled={!reached} aria-current={i === idx ? 'step' : undefined} onClick={() => go(i)}><span className="n" aria-hidden="true">{cls === 'done' ? '✓' : i + 1}</span><span>{t.label}</span></button></li>; })}
        </ol>
        <div className="ob-body" id="ob-body" tabIndex={-1}>
          {error && <div className="ob-error" role="alert">{error}</div>}
          {tab === 'store' && (<>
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
          {tab === 'goals' && (<>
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
          {tab === 'competitors' && (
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
          {tab === 'ai' && (
            <Block title="AI search" hint="Nothing on this step needs an answer from you.">
              <p className="rv-muted" style={{ margin: 0 }}>Which AI assistants Rankvora asks, who may crawl your store and the llms.txt and agents.md files are managed after setup, under AI Discovery. They are not part of what setup saves, so this screen offers no choices for them.</p>
            </Block>
          )}
          {tab === 'finish' && (<>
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
        </div>
        <footer className="ob-foot">
          <span className="rv-muted">Step {idx + 1} of {steps.length}</span>
          <span className="rv-row">
            {idx > 0 && <s-button onClick={() => go(idx - 1)}>Back</s-button>}
            {idx < last ? <s-button variant="primary" onClick={next}>Continue</s-button> : <s-button variant="primary" onClick={finish}>{done ? 'Save changes' : 'Finish and start first audit'}</s-button>}
          </span>
        </footer>
      </div>
    </div>
  );
}
