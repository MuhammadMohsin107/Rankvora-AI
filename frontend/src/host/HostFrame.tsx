import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { PRIMARY_NAV, SECTION_TABS, sectionForPath } from '../routes';
import { TitleBarCtx, type TrailItem } from '../components/viz';
import { useStore } from '../state/store';
import { isEmbedded } from '../lib/embedded';
import { AUDIT_STORE_PATH } from '../state/firstAudit';
import { useBack } from '../components/nav';
import { DevToolbar } from './DevToolbar';

const icons: Record<string, ReactNode> = {
  home: <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1z" />, orders: <path d="M4 6h16v12H4zM4 13h5l1 2h4l1-2h5" />, products: <path d="M4 12 12 4h7v7l-8 8zM15.5 8.5h.01" />,
  customers: <path d="M16 19a4 4 0 0 0-8 0M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />, growth: <path d="M4 16a8 8 0 1 1 16 0M12 16l4-6" />, discounts: <path d="M7 17 17 7M8 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM16 17a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM4 4h16v16H4z" />,
  content: <path d="M4 5h16v11H4zM8 20h8M7 13l3-3 3 2 4-4" />, markets: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />, analytics: <path d="M5 20V11M10 20V5M15 20v-7M20 20V8" />, settings: <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4" />,
};
const Icon = ({ name }: { name: string }) => <svg viewBox="0 0 24 24" aria-hidden="true">{icons[name]}</svg>;

export function HostFrame({ children }: { children: ReactNode }) {
  const { state, isLive } = useStore(); const location = useLocation(); const navigate = useNavigate();
  const embedded = isEmbedded();
  const issueId = location.pathname.startsWith('/issue/') ? location.pathname.split('/')[2] : null;
  const areaId = location.pathname.startsWith('/area/') ? location.pathname.split('/')[2] : null;
  const issuePillar = issueId ? state.issueTypes.find((i) => i.id === issueId)?.pillar : areaId ? state.subAreas.find((a) => a.id === areaId)?.pillar : undefined;
  const section = issuePillar ? ({ seo: 'seo', content: 'content', speed: 'speed', ai: 'ai' } as const)[issuePillar] : sectionForPath(location.pathname);
  // Onboarding is a pop-up over the content area; the sidebar and top bar stay where they are.
  const onboarding = section === 'onboarding';
  const [open, setOpen] = useState(false);
  // Breadcrumb trail for the top bar: section, then its tab, or the crumbs and title a detail page publishes.
  const [pageInfo, setPageInfo] = useState<{ heading: string; crumbs: TrailItem[] } | null>(null);
  const publish = useCallback((v: { heading: string; crumbs: TrailItem[] } | null) => setPageInfo(v), []);
  const secDef = PRIMARY_NAV.find((p) => p.id === section)!; const tabs = SECTION_TABS[section]; const seg = location.pathname.split('/').filter(Boolean);
  // SEO and Speed open one page per area instead of switching tabs, so their overview has no tab in the trail.
  const drill = section === 'seo' || section === 'speed' || section === 'integrations';
  const onSectionRoute = seg[0] === section && seg.length <= 2 && (seg.length === 1 || tabs.some((t) => t.id === seg[1]));
  const trail: TrailItem[] = onSectionRoute
    ? (tabs.length && (seg.length === 2 || !drill) ? [{ label: secDef.title, href: secDef.path }, { label: (tabs.find((t) => t.id === seg[1]) ?? tabs[0]).label }] : [{ label: secDef.title }])
    : [{ label: secDef.title, href: secDef.path }, ...(pageInfo ? [...pageInfo.crumbs.filter((c) => c.href !== secDef.path), { label: pageInfo.heading }] : [])];
  const parent = (!onSectionRoute || (drill && seg.length === 2)) && trail.length > 1 ? trail[trail.length - 2].href : undefined;
  // Inside the admin the way back is the arrow in Shopify's title bar. Home, setup and the first analysis have
  // nowhere to fall back to, so they show it only after another page.
  const noWayOut = location.pathname === '/dashboard' || location.pathname === AUDIT_STORE_PATH || onboarding;
  const { path, to, goBack } = useBack(noWayOut ? undefined : parent ?? '/dashboard');
  // The title bar writes the way back as a link, so it carries the name of the page it goes to.
  const headings = useRef(new Map<string, string>());
  const heading = pageInfo?.heading;
  useEffect(() => { if (heading) headings.current.set(path, heading); else headings.current.delete(path); }, [path, heading]);
  const backName = to === null ? '' : headings.current.get(to) ?? PRIMARY_NAV.find((p) => p.id === sectionForPath(to.split('?')[0]))!.title;
  useEffect(() => { setOpen(false); }, [location.pathname]);
  // Moving to another section moves keyboard and screen-reader focus to the content, not back to the top of the sidebar.
  const firstSection = useRef(true);
  useEffect(() => { if (firstSection.current) { firstSection.current = false; return; } document.getElementById('app-main')?.focus({ preventScroll: true }); }, [section]);
  const waiting = state.approvals.filter((a) => a.status === 'waiting').length;

  // Inside Shopify admin: let App Bridge's <s-app-nav> provide the sidebar navigation cleanly.
  if (embedded) {
    return (
      <div className="host-embedded">
        <a className="skip-link" href="#app-main" onClick={(e) => { e.preventDefault(); document.getElementById('app-main')?.focus(); }}>Skip to content</a>
        <s-app-nav>
          <s-link href="/dashboard">Dashboard</s-link>
          {PRIMARY_NAV.filter((p) => p.id !== 'dashboard' && (p.id !== 'onboarding' || !state.onboarding.completed)).map((p) => (
            <s-link key={p.id} href={p.path}>{p.title}</s-link>
          ))}
        </s-app-nav>
        {goBack && (
          // App Bridge draws this in the admin's title bar; nothing of it appears inside the page.
          <ui-title-bar title={heading ?? secDef.title}>
            <button variant="breadcrumb" type="button" onClick={goBack}>{backName}</button>
          </ui-title-bar>
        )}
        <main className="host-main" id="app-main" tabIndex={-1}>
          <TitleBarCtx.Provider value={publish}><div className="rv-app rv-container">{children}</div></TitleBarCtx.Provider>
        </main>
      </div>
    );
  }

  return (
    <div className={`host${onboarding ? ' onboarding' : ''}`}>
      <a className="skip-link" href="#app-main" onClick={(e) => { e.preventDefault(); document.getElementById('app-main')?.focus(); }}>Skip to content</a>
      {!isLive && <DevToolbar />}
      <div className="host-body">
        {open && <div className="host-backdrop" onClick={() => setOpen(false)} />}
        <aside className={`host-sidebar${open ? ' open' : ''}`}>
          <div className="host-logo"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M9 9l14-2 2 19-17 2z" fill="#95bf47" /><path d="M13 19c2 1.5 5 1 5-1s-4-2-4-4 3-3 5-1" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" /></svg><span style={{ fontSize: 11, color: '#8a8a8a' }}>{isLive ? 'Rankvora AI' : 'simulated admin'}</span></div>
          {!isLive && (
            <>
              <div className="host-search" aria-hidden="true"><span>⌕ Search</span><span>⌘K</span></div>
              <nav aria-label="Shopify (simulated)" className="shopify-nav"><ul>
                {[['home', 'Home'], ['orders', 'Orders', '45'], ['products', 'Products'], ['customers', 'Customers'], ['growth', 'Growth'], ['discounts', 'Discounts'], ['content', 'Content'], ['markets', 'Markets'], ['analytics', 'Analytics']].map(([i, t, tag]) => <li key={i}><a href="#" tabIndex={-1} aria-disabled="true"><Icon name={i} />{t}{tag && <span className="tag">{tag}</span>}</a></li>)}
              </ul></nav>
            </>
          )}
          <div className="group-title">{isLive ? 'Navigation' : 'Apps ›'}</div>
          <nav aria-label="Rankvora AI" className="app-nav"><ul>
            <li><Link to="/dashboard" className="app-name" aria-current={section === 'dashboard' ? 'page' : undefined}><span className="app-ico" aria-hidden="true">R</span>Rankvora AI{!state.onboarding.completed ? <span className="badge">Setup</span> : null}</Link></li>
            {PRIMARY_NAV.filter((p) => p.id !== 'onboarding' && p.id !== 'dashboard').map((p) => <li key={p.id} className="sub"><Link to={p.path} aria-current={section === p.id ? 'page' : undefined}>{p.title}{p.id === 'content' && waiting > 0 ? <span className="badge" aria-label={`${waiting} approvals waiting`}>{waiting}</span> : null}{p.id === 'onboarding' && !state.onboarding.completed ? <span className="badge">Setup</span> : null}</Link></li>)}
          </ul></nav>
          {!isLive && <nav aria-label="Admin settings (simulated)" className="shopify-nav" style={{ marginTop: 8 }}><ul><li><a href="#" tabIndex={-1} aria-disabled="true"><Icon name="settings" />Settings</a></li></ul></nav>}
        </aside>
        <div className="host-panel">
          <div className="host-titlebar">
            <button type="button" className="round menu-btn" aria-label="Open navigation" aria-expanded={open} onClick={() => setOpen((o) => !o)}>☰</button>
            {parent && <button type="button" className="round" aria-label={`Back to ${typeof trail[trail.length - 2].label === 'string' ? trail[trail.length - 2].label : 'previous page'}`} onClick={() => navigate(parent)}>‹</button>}
            <nav className="trail" aria-label="Breadcrumb">
              <ol>
                <li className="app"><Link to="/dashboard"><span className="app-ico" aria-hidden="true">R</span><span>Rankvora AI</span></Link></li>
                {trail.map((t, i) => { const last = i === trail.length - 1; return <li key={i} className={last ? 'current' : i === trail.length - 2 ? 'parent' : undefined}><span className="sep" aria-hidden="true">›</span>{!last && t.href ? <Link to={t.href}>{t.label}</Link> : <span aria-current={last ? 'page' : undefined}>{t.label}</span>}</li>; })}
              </ol>
            </nav>
            <span className="spacer" />
            <span className="demo-tag">{isLive ? (state.store.name || state.store.myshopifyDomain || 'Connected store') : `Demo · Test data · ${state.store.name}`}</span>
          </div>
          <main className="host-main" id="app-main" tabIndex={-1}>
            <TitleBarCtx.Provider value={publish}><div className="rv-app rv-container">{children}</div></TitleBarCtx.Provider>
            {!isLive && <p className="host-footer-note">Preview host frame is simulated. Inside Shopify, these items come from <code>s-app-nav</code> using the same route manifest.</p>}
          </main>
        </div>
      </div>
    </div>
  );
}
