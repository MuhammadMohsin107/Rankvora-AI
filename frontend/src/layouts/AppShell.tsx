import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Header from '../components/Header';
import AnalysisBanner from '../components/audit/AnalysisBanner';
import {
  useAppLinkInterception,
  usePolarisChangeOnce,
  usePolarisTableBorders,
  useSlotAssignmentFix,
} from '../components/polaris/nav';
import { isEmbedded } from '../lib/embedded';
import EmbeddedShell from './EmbeddedShell';

interface AppShellProps {
  children: React.ReactNode;
}

/**
 * The frame around every in-app page. Inside the Shopify admin the admin supplies the chrome, so the
 * app draws none (EmbeddedShell); anywhere else — local development — it draws its own sidebar and
 * header as it always has. Which one is fixed for the life of the page, so the choice is made once
 * here rather than inside the hooks of either.
 */
export default function AppShell({ children }: AppShellProps) {
  if (isEmbedded()) return <EmbeddedShell>{children}</EmbeddedShell>;
  return <StandaloneShell>{children}</StandaloneShell>;
}

function StandaloneShell({ children }: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('scorelo-sidebar-collapsed') === 'true';
  });
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);

  useAppLinkInterception('app-main');
  useSlotAssignmentFix('app-main');
  usePolarisChangeOnce('app-main');
  usePolarisTableBorders();

  useEffect(() => {
    window.localStorage.setItem('scorelo-sidebar-collapsed', String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname, location.search, location.hash]);

  return (
    <div className="flex h-screen min-h-0 overflow-hidden bg-[#1a1a1a]">
      {/* Sidebar */}
      <Sidebar
        isOpen={sidebarOpen}
        isCollapsed={sidebarCollapsed}
        onClose={() => setSidebarOpen(false)}
        onToggleCollapse={() => setSidebarCollapsed((collapsed) => !collapsed)}
      />

      {/* Main Content Area — Shopify Admin rounded light panel */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#f1f1f1] lg:mt-[6px] lg:rounded-tl-[14px]">
        {/* Header */}
        <Header onMenuClick={() => setSidebarOpen(true)} />

        {/* The analysis running, finished or failed — the same on every page. Renders nothing when
            no analysis is going and there is nothing to report. */}
        <AnalysisBanner />

        <main ref={mainRef} id="app-main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus:outline-none">
          <div className="rv-app rv-container py-3.5 pb-10">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
