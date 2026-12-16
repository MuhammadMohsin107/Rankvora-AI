/**
 * Loading placeholders shaped like the screen that is coming, so the page does not jump when the data lands.
 * Plain light DOM on purpose: several of these show before the Polaris web components are registered.
 */

export type SkeletonVariant = 'dashboard' | 'pillar' | 'speed' | 'content' | 'ai' | 'area' | 'table' | 'detail' | 'cards' | 'form';

/** Which layout the page at this address has. Kept beside the placeholders so the two change together. */
export function skeletonVariant(pathname: string): SkeletonVariant {
  const [section, second, third] = pathname.split('/').filter(Boolean);
  switch (section) {
    case undefined: return 'dashboard';
    case 'dashboard': return second ? 'detail' : 'dashboard';
    case 'seo': return second === 'url' ? 'detail' : second ? 'area' : 'pillar';
    case 'speed': return second ? 'area' : 'speed';
    case 'content': return third ? 'detail' : !second || second === 'home' ? 'content' : 'table';
    case 'ai': return second === 'prompts' && third ? 'detail' : !second || second === 'overview' ? 'ai' : 'area';
    case 'area': return 'area';
    case 'studio': return third ? 'detail' : 'table';
    case 'keywords': return 'table';
    case 'integrations':
    case 'billing':
    case 'support': return 'cards';
    case 'onboarding':
    case 'audit-store': return 'form';
    case 'issue': return 'detail';
    default: return 'dashboard';
  }
}

const times = <T,>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));

function Bone({ w = '100%', h = 12, round }: { w?: number | string; h?: number; round?: boolean }) {
  return <span className="rv-skel" style={{ width: w, height: h, borderRadius: round ? '50%' : undefined }} />;
}

export function SkeletonLines({ rows = 3 }: { rows?: number }) {
  const widths = ['92%', '76%', '84%', '64%'];
  return <div className="rv-skel-lines">{times(rows, (i) => <Bone key={i} w={widths[i % widths.length]} />)}</div>;
}

const Box = ({ children }: { children: React.ReactNode }) => <div className="rv-skel-card">{children}</div>;

const Header = ({ action }: { action?: boolean }) => (
  <div className="rv-skel-head">
    <div className="rv-skel-lines"><Bone w={180} h={22} /><Bone w="min(60ch, 70vw)" /></div>
    {action && <Bone w={110} h={32} />}
  </div>
);

const Tabs = ({ count }: { count: number }) => <div className="rv-skel-row">{times(count, (i) => <Bone key={i} w={96} h={30} />)}</div>;

/** Score ring beside its text and the severity split: the strip on top of each pillar page. */
const Summary = ({ ring }: { ring: number }) => (
  <Box>
    <div className="rv-grid rv-summary">
      <div className="rv-skel-row nowrap"><Bone w={ring} h={ring} round /><div className="rv-skel-lines grow"><Bone w={160} h={16} /><Bone w="90%" /><Bone w={90} h={18} /></div></div>
      <div className="rv-skel-lines"><Bone w="55%" /><Bone h={10} /><Bone w="70%" /></div>
    </div>
  </Box>
);

const Tiles = ({ count }: { count: number }) => <div className="rv-tiles">{times(count, (i) => <Box key={i}><Bone w="60%" /><Bone w={70} h={24} /><Bone w="80%" h={10} /></Box>)}</div>;

/** Area cards: name and badge, then a small ring with two lines. */
const Areas = ({ count }: { count: number }) => (
  <div className="rv-grid rv-g3">{times(count, (i) => (
    <Box key={i}>
      <div className="rv-skel-head"><Bone w="55%" h={14} /><Bone w={64} h={18} /></div>
      <div className="rv-skel-row nowrap"><Bone w={56} h={56} round /><div className="rv-skel-lines grow"><Bone w="80%" /><Bone w="50%" h={10} /></div></div>
    </Box>
  ))}</div>
);

const Chart = ({ height = 160 }: { height?: number }) => <Box><Bone w="40%" h={14} /><Bone h={height} /></Box>;

const Rows = ({ count }: { count: number }) => (
  <div className="rv-skel-table">{times(count, (i) => (
    <div key={i} className="rv-skel-tr"><Bone w={32} h={32} /><Bone w="70%" /><Bone w="60%" /><Bone w={64} h={20} /></div>
  ))}</div>
);

const TableCard = ({ rows = 6 }: { rows?: number }) => (
  <Box><div className="rv-skel-row"><Bone w={220} h={30} /><Bone w={130} h={30} /><Bone w={130} h={30} /></div><Rows count={rows} /></Box>
);

function Body({ variant }: { variant: SkeletonVariant }) {
  switch (variant) {
    case 'dashboard': return (
      <>
        <Box><div className="rv-grid rv-hero"><div className="rv-skel-center"><Bone w={180} h={180} round /></div><div className="rv-skel-lines"><Bone w="40%" h={18} /><SkeletonLines rows={4} /></div></div></Box>
        <Tiles count={4} />
        <div className="rv-grid rv-split"><TableCard rows={5} /><Chart height={220} /></div>
      </>
    );
    case 'pillar': return <><Summary ring={104} /><Areas count={6} /></>;
    case 'speed': return <><Summary ring={104} /><Areas count={3} /><Chart height={200} /></>;
    case 'content': return <><Tabs count={5} /><Summary ring={104} /><Areas count={6} /></>;
    case 'ai': return <><Tabs count={6} /><Summary ring={104} /><Tiles count={4} /><Areas count={8} /></>;
    case 'area': return (
      <>
        <Box><div className="rv-grid rv-hero"><div className="rv-skel-center"><Bone w={200} h={100} /><Bone w={120} /></div><Tiles count={3} /></div></Box>
        <Box><Bone w={160} h={14} /><Tabs count={3} /><Rows count={3} /></Box>
        <TableCard />
      </>
    );
    case 'table': return <><Tabs count={4} /><TableCard rows={8} /></>;
    case 'detail': return <div className="rv-grid rv-split"><Box><Bone w="45%" h={16} /><SkeletonLines rows={4} /><Bone h={180} /></Box><Box><Bone w="60%" h={14} /><SkeletonLines rows={6} /></Box></div>;
    case 'cards': return <div className="rv-grid rv-g3">{times(6, (i) => <Box key={i}><div className="rv-skel-row nowrap"><Bone w={36} h={36} /><Bone w="60%" h={14} /></div><SkeletonLines rows={3} /><Bone w={100} h={30} /></Box>)}</div>;
    case 'form': return <div className="rv-skel-narrow"><Box><Bone w="50%" h={18} /><SkeletonLines rows={2} />{times(4, (i) => <Bone key={i} h={36} />)}<Bone w={120} h={32} /></Box></div>;
  }
}

/**
 * A whole page, or with `header={false}` only its body (inside a page that already shows its heading).
 * The label is read out by screen readers; nothing of it is drawn.
 */
export function PageSkeleton({ variant, label = 'Loading', header = true }: { variant: SkeletonVariant; label?: string; header?: boolean }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}…</span>
      <div className="rv-stack" aria-hidden="true">
        {header && <Header action={['pillar', 'speed', 'content', 'ai', 'dashboard'].includes(variant)} />}
        <Body variant={variant} />
      </div>
    </div>
  );
}

/** A few grey lines for something small that is loading inside a page or a dialog. */
export function InlineSkeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}…</span>
      <div aria-hidden="true"><SkeletonLines rows={rows} /></div>
    </div>
  );
}
