import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Search,
  FileText,
  Zap,
  Target,
  Sparkles,
  Puzzle,
  CreditCard,
  BarChart3,
  CircleHelp,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { pillarList, pillarRoutes } from '../data/pillarMeta';
import { fetchCurrentUser, initialsFor, subscribeCurrentUser } from '../data/user.repository';
import { planInfo } from '../data/plan';
import { CATALOG_KIND_LIST } from '../data/catalogKinds';
import { TOOL_PAGES } from '../data/toolPages';
import { Bell, FileBarChart, FileSearch, PackageSearch, PenLine, Radar, Send, Telescope, Wrench } from 'lucide-react';
import { KIND_ICON } from './catalog/CatalogBits';
import type { UserRow } from '../data/api.types';

interface SidebarProps {
  isOpen: boolean;
  isCollapsed: boolean;
  onClose: () => void;
  onToggleCollapse: () => void;
}

// Map pillar keys to icons
const pillarIcons: Record<string, React.ReactNode> = {
  seo: <Search size={16} strokeWidth={2} />,
  content: <FileText size={16} strokeWidth={2} />,
  speed: <Zap size={16} strokeWidth={2} />,
  cro: <Target size={16} strokeWidth={2} />,
  'ai-discovery': <Sparkles size={16} strokeWidth={2} />,
};

interface GroupLink {
  to: string;
  label: string;
  icon: React.ReactNode;
}

// Core: the five audit pillars, one row each. A pillar opens its own page, which lists its
// sub-pillars — they are not repeated here, so the sidebar stays five rows long however many areas
// a pillar grows. Names, order and routes come from pillarMeta, the catalogue the router uses.
const CORE_GROUP_LABEL = 'Core';
const coreLinks: GroupLink[] = pillarList.map((pillar) => ({
  to: pillarRoutes[pillar.key],
  label: pillar.label,
  icon: pillarIcons[pillar.key],
}));

// Your store: its products, collections and blog articles. Labels and paths come from the same
// config the pages read (data/catalogKinds.ts) and the icons from the same place the lists'
// placeholders do, so the sidebar cannot drift from the pages it opens.
const STORE_GROUP_LABEL = 'Your store';
const storeLinks: GroupLink[] = CATALOG_KIND_LIST.map((config) => {
  const Icon = KIND_ICON[config.kind];
  return { to: config.listPath, label: config.navLabel, icon: <Icon size={16} strokeWidth={2} /> };
});

// The tool pages (data/toolPages.ts), each with its icon.
const TOOL_GROUP_LABEL = 'Tools';
const TOOL_ICONS: Record<string, typeof Wrench> = {
  '/fix-center': Wrench,
  '/ai-visibility': Radar,
  '/content-studio': PenLine,
  '/research': Telescope,
  '/product-readiness': PackageSearch,
  '/index-coverage': FileSearch,
  '/publishing': Send,
  '/reports': FileBarChart,
  '/notifications': Bell,
};
const toolLinks: GroupLink[] = TOOL_PAGES.map(({ to, label }) => {
  const Icon = TOOL_ICONS[to] ?? Wrench;
  return { to, label, icon: <Icon size={16} strokeWidth={2} /> };
});

// Bottom utility links
const utilityLinks = [
  { id: 'integrations', label: 'Integrations', icon: <Puzzle size={16} strokeWidth={2} /> },
  { id: 'billing', label: 'Billing', icon: <CreditCard size={16} strokeWidth={2} /> },
  { id: 'help', label: 'Help', icon: <CircleHelp size={16} strokeWidth={2} /> },
];

function SidebarGroup({ label, links, isCollapsed, onClose }: { label: string; links: GroupLink[]; isCollapsed: boolean; onClose: () => void }) {
  return (
    <div className="mb-1.5">
      <p className={`px-2.5 pb-1 pt-3 text-[12px] font-medium text-[#a3a3a3] ${isCollapsed ? 'lg:hidden' : ''}`}>
        {label}
      </p>
      {isCollapsed && <div className="mx-1 my-1.5 hidden border-t border-[#2b2b2b] lg:block" aria-hidden="true" />}
      <div className="space-y-0.5">
        {links.map(({ to, label: linkLabel, icon }) => (
          // Not `end`: a pillar stays highlighted on its sub-pillar pages (/seo/title-tags), so the
          // merchant can see which pillar they are inside.
          <NavLink
            key={to}
            to={to}
            onClick={onClose}
            title={linkLabel}
            className={({ isActive }) => `relative flex items-center gap-2.5 w-full rounded-[9px] text-[13px] font-medium transition-colors duration-150 group ${isCollapsed ? 'justify-center px-2 py-1.5 lg:px-2' : 'px-2.5 py-1.5'} ${isActive ? 'text-white bg-[#303030] font-semibold' : 'text-[#cfcfcf] hover:bg-[#2b2b2b] hover:text-white'}`}
          >
            <span className="flex-shrink-0 text-[#a3a3a3] group-hover:text-white">{icon}</span>
            <span className={isCollapsed ? 'lg:sr-only' : ''}>{linkLabel}</span>
          </NavLink>
        ))}
      </div>
    </div>
  );
}

export default function Sidebar({ isOpen, isCollapsed, onClose, onToggleCollapse }: SidebarProps) {
  const [user, setUser] = useState<UserRow | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchCurrentUser()
      .then((current) => { if (mounted) setUser(current); })
      .catch((error) => console.error('Failed to load current user', error));
    const unsubscribe = subscribeCurrentUser((current) => { if (mounted) setUser(current); });
    return () => { mounted = false; unsubscribe(); };
  }, []);

  return (
    <>
      {/* Mobile backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/20 backdrop-blur-sm z-40 lg:hidden transition-opacity duration-300"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      {/* Sidebar
       *
       * MOBILE ONLY — the `lg:` rules below are untouched, so the desktop column is unchanged.
       *
       * Two base-layer bugs made the drawer eat the left of every phone screen:
       *
       *   1. `fixed` and `relative` were both present. Tailwind emits both and the winner is
       *      decided by their order in the generated stylesheet, not in this string — `relative`
       *      won, so the drawer stayed IN THE FLEX FLOW. `-translate-x-full` slid it out of sight
       *      while it kept reserving its width, leaving a dead band with the page squeezed beside
       *      it. Dropping `relative` changes nothing at lg, where `lg:static` already governed.
       *
       *   2. Width was declared only at `lg:`, so on a phone the element had no width and sized
       *      itself to its content — a band about as wide as the nav labels. The base width added
       *      here is overridden by the `lg:w-*` pair, and 288px is below both desktop widths, so
       *      the cap never binds there either. */}
      <aside
        className={`
          fixed top-0 left-0 z-50 h-full w-[82vw] max-w-[288px] flex-shrink-0 bg-[#1a1a1a] text-[#e3e3e3] flex flex-col
          border-r border-[#2b2b2b] overflow-hidden
          transition-[width,transform] duration-300 ease-in-out
          lg:translate-x-0 lg:static lg:z-auto
          ${isCollapsed ? 'lg:w-[60px]' : 'lg:w-[248px]'}
          ${isOpen ? 'translate-x-0' : '-translate-x-full'}
        `}
        role="navigation"
        aria-label="Main navigation"
      >
        <div className={`flex h-[52px] flex-shrink-0 items-center justify-between border-b border-[#2b2b2b] bg-[#1a1a1a] px-3 ${isCollapsed ? 'lg:justify-center lg:px-2' : ''}`}>
          <NavLink to="/" onClick={onClose} aria-label="Rankvora AI home" className={`flex items-center gap-2.5 ${isCollapsed ? 'lg:justify-center' : ''}`}>
            <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-[6px] bg-white text-[#1a1a1a]">
              <BarChart3 size={14} strokeWidth={2.5} aria-hidden="true" />
            </div>
            <span className={`flex flex-col justify-center ${isCollapsed ? 'lg:hidden' : ''}`}>
              <span className="text-[15px] font-bold leading-[1.1] tracking-tight text-white">
                Rankvora AI
              </span>
              <span className="mt-px text-[9px] font-medium tracking-[0.06em] text-[#a3a3a3] leading-[1.2]">
                Store optimization
              </span>
            </span>
          </NavLink>

          <button
            type="button"
            onClick={onToggleCollapse}
            className={`
              hidden h-7 w-7 flex-shrink-0 cursor-pointer items-center justify-center rounded-md
              border border-[#383838] bg-[#262626] text-[#cfcfcf]
              transition-colors duration-150 ease-in-out
              hover:border-[#4a4a4a] hover:bg-[#303030] hover:text-white
              focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8]
              lg:flex
            `}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {isCollapsed
              ? <PanelLeftOpen size={15} aria-hidden="true" />
              : <PanelLeftClose size={15} aria-hidden="true" />}
          </button>
          <button
            onClick={onClose}
            className="lg:hidden rounded-md p-1 text-[#a3a3a3] transition-colors hover:bg-[#2b2b2b] hover:text-white"
            aria-label="Close sidebar"
          >
            <X size={17} />
          </button>
        </div>

        <nav className={`flex-1 overflow-y-auto sidebar-scroll py-2.5 ${isCollapsed ? 'px-2' : 'px-3'}`}>
          {/* Dashboard Link */}
          <div className="mb-1">
            <NavLink
              to="/"
              end
              onClick={onClose}
              title="Dashboard"
              className={({ isActive }) => `
                relative flex items-center gap-2.5 w-full rounded-[9px] text-[13.5px] font-medium
                transition-colors duration-150
                ${isCollapsed ? 'justify-center px-2 py-1.5 lg:px-2' : 'px-2.5 py-1.5'}
                ${isActive
                  ? 'text-white bg-[#303030] font-semibold'
                  : 'text-[#e3e3e3] hover:bg-[#2b2b2b] hover:text-white'
                }
              `}
            >
              <span className="flex-shrink-0 text-[#a3a3a3]">
                <LayoutDashboard size={16} strokeWidth={2} />
              </span>
              <span className={isCollapsed ? 'lg:sr-only' : ''}>Dashboard</span>
            </NavLink>
          </div>

          <SidebarGroup label={CORE_GROUP_LABEL} links={coreLinks} isCollapsed={isCollapsed} onClose={onClose} />
          <SidebarGroup label={STORE_GROUP_LABEL} links={storeLinks} isCollapsed={isCollapsed} onClose={onClose} />
          <SidebarGroup label={TOOL_GROUP_LABEL} links={toolLinks} isCollapsed={isCollapsed} onClose={onClose} />

          <div className="my-2 border-t border-[#2b2b2b]" />

          {/* Utility Links */}
          <div className="space-y-0.5">
            {utilityLinks.map((link) => (
              <NavLink
                key={link.id}
                to={`/${link.id}`}
                onClick={onClose}
                title={link.label}
                className={({ isActive }) => `relative flex items-center gap-2.5 w-full rounded-[9px] text-[13px] font-medium transition-colors duration-150 group ${isCollapsed ? 'justify-center px-2 py-1.5 lg:px-2' : 'px-2.5 py-1.5'} ${isActive ? 'text-white bg-[#303030] font-semibold' : 'text-[#cfcfcf] hover:bg-[#2b2b2b] hover:text-white'}`}
              >
                <span className="flex-shrink-0 text-[#a3a3a3] group-hover:text-white">
                  {link.icon}
                </span>
                <span className={isCollapsed ? 'lg:sr-only' : ''}>{link.label}</span>
              </NavLink>
            ))}
          </div>
        </nav>

        {/* User Profile Bottom Area */}
        <div className={`flex-shrink-0 border-t border-[#2b2b2b] ${isCollapsed ? 'p-2' : 'p-2.5'}`}>
          <div className={`flex w-full items-center gap-2.5 py-1 ${isCollapsed ? 'justify-center px-2' : 'px-2'}`}>
            <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md border border-[#3a3a3a] bg-[#2a2a2a] text-white">
              <span className="text-[10.5px] font-bold">{user ? initialsFor(user.fullName) : '··'}</span>
            </div>
            <div className={`flex-1 min-w-0 text-left ${isCollapsed ? 'lg:sr-only' : ''}`}>
              <p className="truncate text-[12px] font-semibold text-white">
                {user?.fullName ?? 'Loading…'}
              </p>
              <p className="truncate text-[10.5px] font-medium text-[#a3a3a3]">
                {planInfo.name} Plan
              </p>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
