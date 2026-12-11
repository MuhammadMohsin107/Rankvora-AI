import { useEffect, useMemo, useState } from 'react';
import { scrollChaining } from '../lib/scrollChaining';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, ChevronDown, ChevronUp, CircleCheck, ImageOff, Info, ListChecks, OctagonAlert, TriangleAlert } from 'lucide-react';
import { fetchCatalog, type Catalog, type CatalogCheckResult, type CatalogItem } from '../data/catalog.repository';
import { CATALOG_KINDS, FIXABLE_CHECKS, subPillarOfCheck, type CatalogKind } from '../data/catalogKinds';
import { isSubPillarFixable } from '../data/audits.capabilities';
import { isNotAuditedYet } from '../data/seo/subpillar.repository';
import { formatLastUpdated } from '../data/dashboard/dashboard.repository';
import AppPage from '../components/polaris/AppPage';
import Badge from '../components/polaris/Badge';
import PillarTag from '../components/dashboard/PillarTag';
import { IssueBadges, Thumbnail, formatCatalogDate, verdictStyle } from '../components/catalog/CatalogBits';
import FixEditor from '../components/catalog/FixEditor';
import MissingImagesPanel from '../components/images/MissingImagesPanel';
import { useAuditCompletion } from '../data/useAuditRun';
import { cardClass } from '../components/dashboard/scoreTone';
import Panel from '../components/dashboard/Panel';
import StatTile from '../components/dashboard/StatTile';
import EmptyState from '../components/layout/EmptyState';
import Button from '../components/polaris/Button';

const uniq = (values: (string | null | undefined)[]) =>
  [...new Set(values.filter((value): value is string => typeof value === 'string' && value.trim() !== '').map((value) => value.trim()))];

/** The row of check counts: one layout for the page and its skeleton. */
const tileRow = `${cardClass} grid grid-cols-2 gap-2 p-2.5 @2xl:grid-cols-4`;
/** A section's checks side by side, all one height, as many across as fit. */
const checkGrid = 'grid grid-cols-1 gap-2.5 @3xl:grid-cols-[repeat(auto-fit,minmax(17rem,1fr))]';

/**
 * A collapsible section, drawn as the dashboard's cards are. Every section is OPEN when the page loads,
 * so all of the item's details are on screen without a click; a section can still be folded away, and
 * opened again, from its header.
 */
function SectionCard({ id, title, aside, open, onToggle, children }: {
  id: string;
  title: string;
  aside?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section id={`section-${id}`} className={`${cardClass} min-w-0 scroll-mt-3`} aria-labelledby={`section-${id}-title`}>
      <h2>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-4 py-3.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
        >
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span id={`section-${id}-title`} className="text-[13px] font-semibold tracking-[-0.01em] text-surface-950">{title}</span>
            {aside}
          </span>
          {open ? <ChevronUp size={15} className="flex-shrink-0 text-surface-400" aria-hidden="true" /> : <ChevronDown size={15} className="flex-shrink-0 text-surface-400" aria-hidden="true" />}
        </button>
      </h2>
      {open && <div className="space-y-2.5 px-4 pb-4">{children}</div>}
    </section>
  );
}

/**
 * One check's result: what it found, why, and how it is fixed — in Rankvora AI. A check Rankvora AI can
 * write gets its editor right here (`editor`); a failing one it cannot write says so plainly
 * (`readOnly`) instead of sending the merchant elsewhere to do it.
 */
function CheckCallout({ check, showCurrent, editor, readOnly }: {
  check: CatalogCheckResult;
  showCurrent: boolean;
  /** The in-app editor for this check's field, when Rankvora AI can write it. */
  editor?: React.ReactNode;
  /** The check is failing and Rankvora AI has no way to write its field yet. */
  readOnly?: boolean;
}) {
  const style = verdictStyle[check.verdict];
  const Icon = style.icon;
  const bullets = uniq([
    check.detail !== check.status ? check.detail : null,
    showCurrent && check.current && check.current.value !== check.detail ? `${check.current.label}: ${check.current.value}` : null,
    check.verdict !== 'passing' ? check.recommendation : null,
  ]);
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-surface-200 p-3">
      <div className="flex items-start gap-2.5">
        <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${style.tile}`} aria-hidden="true">
          <Icon size={14} />
        </span>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <p className="flex min-h-7 flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="text-[12.5px] font-semibold text-surface-900">{check.label}</span>
            <span className={`text-[11.5px] font-semibold ${style.text}`}>· {check.status}</span>
            <PillarTag pillar={check.pillar} label={check.pillarLabel} />
          </p>
          {bullets.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] leading-[1.5] text-surface-600">
              {bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
            </ul>
          )}
          {/* The check's own suggestion is what the editor starts from, so it is shown only when there is no editor. */}
          {check.verdict !== 'passing' && !editor && check.suggested && (
            <p className="mt-1.5 text-[12px] leading-[1.5] text-surface-600">
              <span className="font-semibold text-surface-800">{check.suggested.label}:</span> {check.suggested.value}
            </p>
          )}
          {readOnly && check.verdict !== 'passing' && (
            <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-[1.5] text-surface-500">
              <Info size={12} className="mt-0.5 flex-shrink-0 text-surface-400" aria-hidden="true" />
              Rankvora AI can’t change this yet.
            </p>
          )}
        </div>
      </div>
      {editor && <div className="mt-2.5 border-t border-surface-200/70 pt-2.5">{editor}</div>}
      {/* On the card's floor, so the links of cards side by side line up. */}
      <div className={`mt-auto pt-2 ${editor ? '' : 'pl-[38px]'}`}>
        <Link to={check.route} className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-brand-700 hover:underline">
          {editor ? `Fix many at once in ${check.label}` : `View in ${check.label}`}
          <ArrowRight size={12} className="flex-shrink-0" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

/** A fact of the item, read-only: its name and its value in a bordered box. */
function FactBox({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[11px] font-medium text-surface-500">{label}</p>
      <p className="rounded-lg border border-surface-200 px-3 py-2 text-[12px] text-surface-900">{children}</p>
    </div>
  );
}

/** The item's own text a check read (its title, meta description, description), read-only. */
function ReadOnlyField({ check }: { check: CatalogCheckResult }) {
  if (!check.current) return null;
  return (
    <div>
      <p className="mb-1 text-[11px] font-medium text-surface-500">{check.current.label.replace(/^Current /, '').replace(/^./, (c) => c.toUpperCase())}</p>
      <p ref={scrollChaining} className="max-h-32 overflow-y-auto rounded-lg border border-surface-200 px-3 py-2 text-[12px] leading-[1.5] text-surface-900 [overflow-wrap:anywhere]">
        {check.current.value}
      </p>
    </div>
  );
}

/**
 * How the item reads as a search result: its URL, title tag and meta description, exactly as the
 * title-tag and meta-description checks read them. A part a check did not record says so.
 */
function SearchPreview({ url, title, description }: { url: string | null; title: string | null; description: string | null }) {
  return (
    <div className="rounded-lg border border-surface-200 px-3 py-2.5">
      <p className="text-[11px] font-medium text-surface-500">Search result preview</p>
      <p className="mt-1.5 truncate text-[11.5px] text-surface-600">{url ?? 'URL not recorded'}</p>
      <p className={`mt-0.5 line-clamp-1 text-[15px] leading-snug ${title ? 'font-medium text-brand-700' : 'italic text-surface-400'}`}>
        {title ?? 'Title tag not recorded'}
      </p>
      <p className={`mt-0.5 line-clamp-2 text-[12px] leading-[1.5] ${description ? 'text-surface-600' : 'italic text-surface-400'}`}>
        {description ?? 'Meta description not recorded'}
      </p>
    </div>
  );
}

/**
 * A product's images and their alt text, as the alt-text check recorded them. An image the check
 * flagged can be given its alt text right here (`canFix`): one field per image, written to the store
 * through the same call as every other fix.
 */
function MediaTable({ item, name, canFix, savedAlts, onSaved, onAddImage, imageAdded }: {
  item: CatalogItem;
  name: string;
  canFix: boolean;
  /** Alt text written from this page, by image id — shown in place of what the audit read. */
  savedAlts: Record<string, string>;
  onSaved: (imageId: string, alt: string) => void;
  /** Opens the Missing images panel on this product. */
  onAddImage: () => void;
  /** An image was added to this product from this page; the audit this page shows predates it. */
  imageAdded: boolean;
}) {
  if (item.images.length === 0) {
    if (item.imageCount === 0 && imageAdded) {
      return (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-surface-200 px-3 py-2.5 @md:flex-row @md:items-center @md:justify-between">
          <p className="flex items-center gap-2.5 text-[12px] text-surface-800">
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-viz-good/10 text-viz-good-ink" aria-hidden="true">
              <CheckCircle2 size={14} />
            </span>
            Image added. This page updates after the next analysis.
          </p>
          <Button variant="secondary" onClick={onAddImage} className="flex-shrink-0">
            Add another image
          </Button>
        </div>
      );
    }
    return item.imageCount === 0 ? (
      <div className="flex flex-col items-start gap-2 rounded-lg border border-surface-200 px-3 py-2.5 @md:flex-row @md:items-center @md:justify-between">
        <p className="flex items-center gap-2.5 text-[12px] text-surface-800">
          <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-viz-high/10 text-viz-high-ink" aria-hidden="true">
            <ImageOff size={14} />
          </span>
          This product has no images.
        </p>
        <Button variant="primary" onClick={onAddImage} className="flex-shrink-0">
          Add an image
        </Button>
      </div>
    ) : (
      <p className="text-[12px] text-surface-500">Images not recorded in this audit.</p>
    );
  }
  const total = item.imageCount ?? item.images.length;
  const altCheck = FIXABLE_CHECKS['seo/image-alt-text'];
  return (
    <div className="overflow-hidden rounded-lg border border-surface-200">
      <div className="grid grid-cols-[56px_minmax(0,1fr)_40px] gap-3 border-b border-surface-200 px-3 py-1.5 text-[11px] font-medium text-surface-500">
        <span>Image</span>
        <span>Alt text</span>
        <span className="text-right">Status</span>
      </div>
      <ul ref={scrollChaining} className="max-h-96 divide-y divide-surface-200/60 overflow-y-auto">
        {item.images.map((image) => {
          const savedHere = savedAlts[image.id] !== undefined;
          const alt = savedAlts[image.id] ?? image.alt;
          const hasAlt = alt.trim() !== '';
          const editable = canFix && image.findingId !== null && Number.isInteger(Number(image.findingId));
          // An image the audit flagged stays flagged until the next audit re-reads it — unless it was
          // just written from this page.
          const described = hasAlt && (image.findingId === null || savedHere);
          return (
            <li key={image.id} className="grid grid-cols-[56px_minmax(0,1fr)_40px] items-start gap-3 px-3 py-2">
              <Thumbnail src={image.src} name={`${name}, image ${image.position ?? ''}`} size="md" />
              <div className="min-w-0 space-y-1">
                <p className="text-[10.5px] font-medium tabular-nums text-surface-500">Image {image.position ?? '—'}{total ? ` of ${total}` : ''}</p>
                {editable && image.findingId ? (
                  <FixEditor
                    key={image.id}
                    rowId={image.id}
                    findingId={image.findingId}
                    label={altCheck.field}
                    current={image.alt}
                    suggested={null}
                    draft={altCheck.draft}
                    multiline={false}
                    compact
                    onSaved={(value) => onSaved(image.id, value)}
                  />
                ) : (
                  <p className={`truncate rounded-md border px-2 py-1 text-[12px] ${hasAlt ? 'border-surface-200 text-surface-800' : 'border-viz-high/25 bg-viz-high/10 font-semibold text-viz-high-ink'}`} title={hasAlt ? alt : undefined}>
                    {hasAlt ? alt : 'No alt text'}
                  </p>
                )}
              </div>
              <span className="flex justify-end pt-4">
                {described
                  ? <CheckCircle2 size={16} className="text-viz-good-ink" aria-label="Described" />
                  : <AlertCircle size={16} className="text-viz-high-ink" aria-label="Not described" />}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * One item's own page — /products/:id, /collections/:id or /blog-articles/:id — laid out like the
 * dashboard. ONE page for all three kinds; data/catalogKinds.ts says how each is sectioned.
 *
 * Top down: the item's summary (photo, address, issue counts, dates); its result as number tiles (the
 * share of its checks it passed, with Passed / Warning / Critical); the validation details grouped by
 * section, each check jumping to its section; then the sections, all open when the page loads, each
 * showing how many of its checks need attention in its header. A section shows the item's own values
 * and a card per check saying what it found and where it is fixed.
 *
 * A product's page has two things the others do not, because only products have them: an image
 * gallery with alt text, and product organization (type and vendor).
 *
 * Everything is the latest audit's own record of this item (data/catalog.repository.ts). Fixes are
 * made HERE, in Rankvora AI: the SEO title, the SEO meta description and each image's alt text have an
 * editor that writes to the connected store when the merchant applies it (components/catalog/
 * FixEditor.tsx). A check whose field Rankvora AI cannot write yet says so — it never sends the merchant
 * to another site to do the work.
 */
export default function CatalogDetail({ kind }: { kind: CatalogKind }) {
  const config = CATALOG_KINDS[kind];
  const { itemId } = useParams<{ itemId: string }>();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  /** `silent` reloads without the loading skeleton, so a panel open over the page is not torn down. */
  const load = async (fresh = false, silent = false) => {
    if (!silent) setState('loading');
    try {
      setCatalog(await fetchCatalog(kind, { fresh }));
      setState('ready');
    } catch (error) {
      // A silent reload that fails keeps showing what the page already has.
      if (silent) return;
      setErrorMessage(error instanceof Error ? error.message : null);
      setState(isNotAuditedYet(error) ? 'empty' : 'error');
    }
  };

  useEffect(() => { void load(); }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // The analysis queued when an image is added (or a fix saved) finishes: show what it found.
  useAuditCompletion(() => load(true, true));

  // The Missing images panel, opened on this product from its Media section, and the products an
  // image was added to from it — the audit this page shows predates those images.
  const [imagesOpen, setImagesOpen] = useState(false);
  const [imageAddedFor, setImageAddedFor] = useState<Set<string>>(() => new Set());

  const item = useMemo(() => catalog?.items.find((candidate) => candidate.id === itemId) ?? null, [catalog, itemId]);

  // Which of the fixable checks the SERVER will write, asked once. Until it answers no editor is
  // offered and no "can't change this" note is shown: neither claim is made before it is known.
  const [writable, setWritable] = useState<Set<string> | null>(null);
  useEffect(() => {
    let live = true;
    const keys = Object.keys(FIXABLE_CHECKS);
    void Promise.all(keys.map(async (key) => [key, await isSubPillarFixable(subPillarOfCheck(key))] as const)).then((entries) => {
      if (live) setWritable(new Set(entries.filter(([, ok]) => ok).map(([key]) => key)));
    });
    return () => { live = false; };
  }, []);

  // What was written to the store from this page, so the preview and the gallery show it at once
  // instead of the audit's older reading. Cleared when another item is opened.
  const [savedValues, setSavedValues] = useState<Record<string, string>>({});
  const [savedAlts, setSavedAlts] = useState<Record<string, string>>({});
  useEffect(() => { setSavedValues({}); setSavedAlts({}); }, [itemId]);

  // Every section starts OPEN, so the item's details show without a click; folding one is the
  // merchant's choice. The validation list above brings the section it points to into view.
  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set(config.sections.map((section) => section.id)));
  // Opening another item shows its sections open too, whatever was folded on the last one.
  useEffect(() => { setOpenSections(new Set(config.sections.map((section) => section.id))); }, [itemId, config.sections]);
  const toggleSection = (id: string) => setOpenSections((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const openSection = (id: string) => {
    setOpenSections((current) => new Set(current).add(id));
    // After the section has rendered open.
    requestAnimationFrame(() => document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  // The page frame's back link (the arrow before the title, in the admin's title bar), and the title it
  // shows until the item has loaded and has a name of its own: "Product", "Collection", "Article".
  const back = { label: config.navLabel, to: config.listPath };
  const kindTitle = `${config.noun.charAt(0).toUpperCase()}${config.noun.slice(1)}`;

  const purpose = `What the latest audit found on this ${config.noun}, and where to fix it.`;

  if (state === 'loading') {
    return (
      <AppPage heading={kindTitle} back={back} description={purpose}>
        <div className="space-y-3" aria-busy="true" aria-label={`Loading ${config.noun}`}>
          <div className={`${cardClass} flex items-center gap-3 p-4`}>
            <div className="skeleton h-16 w-16 flex-shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="skeleton h-3.5 w-48 max-w-full" />
              <div className="skeleton h-5 w-64 max-w-full" />
            </div>
          </div>
          <div className={tileRow}>
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[72px] rounded-lg" />)}
          </div>
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className={`${cardClass} space-y-2.5 p-4`}>
              <div className="skeleton h-4 w-40" />
              <div className="skeleton h-24 w-full rounded-lg" />
            </div>
          ))}
        </div>
      </AppPage>
    );
  }

  if (state !== 'ready' || !catalog || !item) {
    const title = state === 'empty' ? config.emptyTitle : state === 'error' ? config.errorTitle : config.notFoundTitle;
    const body = state === 'error' ? errorMessage : null;
    return (
      <AppPage heading={kindTitle} back={back} description={purpose}>
        <EmptyState
          icon={state === 'error' ? AlertCircle : Info}
          tone={state === 'error' ? 'critical' : 'neutral'}
          title={title}
          action={state === 'error' ? <Button variant="primary" onClick={() => void load(true)}>Retry</Button> : undefined}
        >
          {body}
        </EmptyState>
      </AppPage>
    );
  }

  const name = item.name ?? `${config.noun[0].toUpperCase()}${config.noun.slice(1)} ${item.id}`;
  const path = item.url ? item.url.replace(/^https?:\/\/[^/]+/, '') : null;
  const byKey = new Map(item.checks.map((check) => [check.key, check]));
  const sectionChecks = (keys: string[]) => keys.map((key) => byKey.get(key)).filter((check): check is CatalogCheckResult => Boolean(check));
  const updated = formatCatalogDate(item.updatedAt);
  const published = formatCatalogDate(item.publishedAt);
  const rateTone = item.passRate >= 90 ? 'text-viz-good-ink' : item.passRate >= 50 ? 'text-viz-high-ink' : 'text-viz-critical-ink';
  const ofChecks = `of ${item.checks.length} ${item.checks.length === 1 ? 'check' : 'checks'}`;
  // The dates and counts the audit recorded for this item; one it did not record is left out.
  const facts: [string, string][] = [];
  if (catalog.lastAnalyzed) facts.push(['Analyzed', formatLastUpdated(catalog.lastAnalyzed)]);
  if (item.productCount !== null) facts.push([item.productCount === 1 ? 'Product' : 'Products', item.productCount.toLocaleString()]);
  if (published) facts.push(['Published', published]);
  if (updated) facts.push(['Updated in Shopify', updated]);
  const failingIn = (checks: CatalogCheckResult[]) => checks.filter((check) => check.verdict !== 'passing').length;
  const fieldChecks = new Set(config.fieldChecks);

  const needsAttention = (checks: CatalogCheckResult[]) => {
    const failing = failingIn(checks);
    return failing > 0
      ? <Badge tone="attention">{failing} need attention</Badge>
      : checks.length > 0
        ? <Badge tone="success">All passing</Badge>
        : null;
  };

  const sectionProps = (id: string) => ({ id, open: openSections.has(id), onToggle: () => toggleSection(id) });
  const altWritable = writable?.has('seo/image-alt-text') ?? false;

  /**
   * How one check is fixed, from what the server says it can write: an editor here for a field
   * Rankvora AI writes, an honest "can't yet" for a failing check it does not, and nothing for a passing
   * one. Image alt text is edited image by image in the gallery, so its callout has neither.
   */
  const fixFor = (check: CatalogCheckResult): Pick<Parameters<typeof CheckCallout>[0], 'editor' | 'readOnly'> => {
    if (check.verdict === 'passing' || writable === null) return {};
    const fixable = FIXABLE_CHECKS[check.key];
    if (fixable?.perImage) return {};
    if (fixable && writable.has(check.key) && check.findingId !== null && Number.isInteger(Number(check.findingId))) {
      return {
        editor: (
          <FixEditor
            key={check.rowId}
            rowId={check.rowId}
            findingId={check.findingId}
            label={fixable.field}
            current={check.current?.value ?? ''}
            suggested={check.suggested?.value ?? null}
            draft={fixable.draft}
            multiline={check.key === 'seo/meta-descriptions'}
            onSaved={(value) => setSavedValues((current) => ({ ...current, [check.key]: value }))}
          />
        ),
      };
    }
    return { readOnly: true };
  };

  /**
   * One section's body. The checks come from the kind's config; the few things only some sections
   * have — the search preview, a product's gallery and organization — are added here by section, so
   * what a section shows is decided in one place.
   */
  const renderSection = (section: { id: string; title: string; checks: string[] }) => {
    const checks = sectionChecks(section.checks);

    if (section.id === 'organization') {
      if (kind !== 'product' || !(item.productType || item.vendor)) return null;
      return (
        <SectionCard key={section.id} {...sectionProps(section.id)} title={section.title} aside={<span className="text-[11.5px] text-surface-500">View only.</span>}>
          <div className="grid gap-2.5 @md:grid-cols-2">
            <FactBox label="Type">{item.productType ?? <span className="italic text-surface-400">Not set</span>}</FactBox>
            <FactBox label="Vendor">{item.vendor ?? <span className="italic text-surface-400">Not set</span>}</FactBox>
          </div>
        </SectionCard>
      );
    }

    // A product's media section is always there — its gallery says what was and was not recorded.
    const always = kind === 'product' && section.id === 'media';
    if (checks.length === 0 && !always) return null;

    return (
      <SectionCard key={section.id} {...sectionProps(section.id)} title={section.title} aside={needsAttention(checks)}>
        {section.id === 'seo' && (
          <SearchPreview
            url={item.url}
            title={savedValues['seo/title-tags'] ?? byKey.get('seo/title-tags')?.current?.value ?? null}
            description={savedValues['seo/meta-descriptions'] ?? byKey.get('seo/meta-descriptions')?.current?.value ?? null}
          />
        )}
        {always && (
          <MediaTable
            item={item}
            name={name}
            canFix={altWritable}
            savedAlts={savedAlts}
            onSaved={(imageId, alt) => setSavedAlts((current) => ({ ...current, [imageId]: alt }))}
            onAddImage={() => setImagesOpen(true)}
            imageAdded={imageAddedFor.has(item.id)}
          />
        )}
        {/* The item's own text first, full width; then the checks that read it, side by side. */}
        {checks.filter((check) => fieldChecks.has(check.key)).map((check) => <ReadOnlyField key={check.key} check={check} />)}
        {checks.length > 0 && (
          <div className={checkGrid}>
            {checks.map((check) => (
              <CheckCallout
                key={check.key}
                check={check}
                // The search-listing checks' own values are already in the preview above; the alt-text
                // check's is one image's text, and the gallery above already shows every image's.
                showCurrent={section.id !== 'seo' && !fieldChecks.has(check.key) && check.key !== 'seo/image-alt-text'}
                {...fixFor(check)}
              />
            ))}
          </div>
        )}
      </SectionCard>
    );
  };

  return (
    // The item's name is the page frame's title (and, embedded, the Shopify admin's), with the way back
    // to its list. What is left is the content.
    <AppPage heading={name} back={back} description={purpose}>
      <section className={`${cardClass} flex flex-col gap-3 p-4 @2xl:flex-row @2xl:items-center @2xl:justify-between`} aria-label={`${kindTitle} summary`}>
        <div className="flex min-w-0 items-center gap-3">
          <Thumbnail src={item.imageSrc} name={name} size="lg" kind={kind} />
          <div className="min-w-0">
            {path && <p className="truncate font-mono text-[11.5px] text-surface-500">{path}</p>}
            <div className="mt-1.5"><IssueBadges item={item} /></div>
          </div>
        </div>
        {facts.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 @2xl:flex @2xl:flex-shrink-0">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-[11px] text-surface-500">{label}</dt>
                <dd className="mt-0.5 text-[12px] font-semibold tabular-nums text-surface-900">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {/* ── The item's result ── */}
      <section className={tileRow} aria-label={config.resultTitle}>
        <StatTile
          icon={ListChecks}
          iconClass="bg-brand-50 text-brand-700"
          label={config.resultTitle}
          value={<span className={rateTone}>{item.passRate}%</span>}
          caption={`${item.passing} of ${item.checks.length} checks`}
        />
        <StatTile icon={CircleCheck} iconClass="bg-viz-good/10 text-viz-good-ink" label="Passed" value={item.passing} caption={ofChecks} />
        <StatTile icon={TriangleAlert} iconClass="bg-viz-high/10 text-viz-high-ink" label="Warning" value={item.warnings} caption={ofChecks} />
        <StatTile icon={OctagonAlert} iconClass="bg-viz-critical/10 text-viz-critical-ink" label="Critical" value={item.critical} caption={ofChecks} />
      </section>

      <Panel title="Validation details" subtitle="Pick a check to go to its section.">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(11.5rem,1fr))] gap-2 px-4 pb-4 pt-3">
          {config.sections.map((section) => {
            const checks = sectionChecks(section.checks);
            if (checks.length === 0) return null;
            return (
              <div key={section.id} className="min-w-0 rounded-lg border border-surface-200 p-2">
                <p className="px-1 text-[11px] font-medium text-surface-500">{section.title}</p>
                <ul className="mt-1 space-y-0.5">
                  {checks.map((check) => {
                    const style = verdictStyle[check.verdict];
                    const Icon = style.icon;
                    return (
                      <li key={check.key}>
                        {/* Opens the section and brings it into view. A button, not an #anchor:
                            the app shell scrolls to the top on every change of address. */}
                        <button
                          type="button"
                          onClick={() => openSection(section.id)}
                          className="flex w-full cursor-pointer items-start gap-1.5 rounded-md px-1 py-1 text-left text-[12px] leading-[1.35] text-surface-800 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                        >
                          <Icon size={14} className={`mt-px flex-shrink-0 ${style.text}`} aria-label={style.label} />
                          <span className="min-w-0 flex-1">{check.label}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </Panel>

      {/* ── The item's sections ── */}
      {config.sections.map((section) => renderSection(section))}

      {kind === 'product' && (
        <MissingImagesPanel
          open={imagesOpen}
          onClose={() => setImagesOpen(false)}
          initialProductId={item.id}
          onImageAdded={() => setImageAddedFor((current) => new Set(current).add(item.id))}
        />
      )}
    </AppPage>
  );
}
