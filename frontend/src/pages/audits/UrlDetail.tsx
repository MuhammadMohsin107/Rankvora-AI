import { useParams } from 'react-router-dom';
import { Page, Section } from '../../components/viz';
import { useStore } from '../../state/store';
import { findings } from '../../state/selectors';
import { Crumb } from '../../components/nav';
import { Empty, PageSub, RGrid, KeyValue, SeverityBadge, SerpPreview } from '../../components/ui';
import { fmtDateTime, fmtRelative } from '../../fixtures/util';

export function UrlDetail() {
  const params = useParams();
  const { state } = useStore();
  const path = '/' + (params['*'] ?? '');
  const product = state.products.find((p) => `/products/${p.handle}` === path);
  const collection = state.collections.find((c) => `/collections/${c.handle}` === path);
  const page = state.pages.find((p) => `/pages/${p.handle}` === path);
  const article = state.articles.find((a) => `/blogs/journal/${a.handle}` === path);
  const res = product ? { type: 'product', id: product.id, title: product.title, seoTitle: product.seoTitle, seoDescription: product.seoDescription, href: `/content/products/${product.id}`, template: 'tpl-product', status: product.status, updated: product.updatedAt }
    : collection ? { type: 'collection', id: collection.id, title: collection.title, seoTitle: collection.seoTitle, seoDescription: collection.seoDescription, href: `/content/collections/${collection.id}`, template: 'tpl-collection', status: collection.status, updated: collection.updatedAt }
    : page ? { type: 'page', id: page.id, title: page.title, seoTitle: page.seoTitle, seoDescription: page.seoDescription, href: `/content/pages/${page.id}`, template: 'tpl-page', status: page.status, updated: page.updatedAt }
    : article ? { type: 'article', id: article.id, title: article.title, seoTitle: article.seoTitle, seoDescription: article.seoDescription, href: `/content/articles/${article.id}`, template: 'tpl-article', status: article.status, updated: article.updatedAt }
    : path === '/' ? { type: 'homepage', id: 'home', title: 'Homepage', seoTitle: 'Northline Home | Furniture made to be repaired', seoDescription: 'Solid-wood furniture, lighting and textiles. Showrooms in Manhattan and Brooklyn.', href: '/dashboard', template: 'tpl-home', status: 'active', updated: state.clock.now } : null;
  if (!res) return <Page heading="URL not audited"><Crumb href="/seo">SEO</Crumb><Empty heading={`${path} is not in the audited URL set`}>The last scan covered the 285 public URLs in the sitemap and navigation.</Empty></Page>;
  const related = findings(state, { open: true }).filter((f) => f.result.affectedIds.includes(res.id));
  const tpl = state.speedTemplates.find((t) => t.id === res.template);
  const test = state.speedTests.find((t) => t.templateId === res.template && t.device === 'mobile');
  const scan = state.scans.find((s) => s.status !== 'running');
  const robots = state.results.find((r) => r.issueId === 'noindex')?.affectedIds.includes(res.id) ? 'noindex (unintended)' : 'index, follow';
  const canonical = state.results.find((r) => r.issueId === 'canonical-404')?.affectedIds.includes(res.id) ? '/collections/all-furniture (404)' : path;
  return (
    <Page heading={path}>
      <Crumb href="/seo">SEO</Crumb>
      <PageSub>{`${res.type[0].toUpperCase() + res.type.slice(1)} · ${res.title} · last crawled ${scan ? fmtRelative(scan.startedAt) : 'never'}`}</PageSub>
      <s-button slot="primary-action" variant="primary" href={res.href}>Open content</s-button>
      <RGrid cols="1fr 1fr" bp={820}>
        <Section heading="Crawl results">
          <KeyValue items={[['HTTP status', '200'], ['Robots meta', robots], ['Canonical', canonical], ['Search title', res.seoTitle], ['Search description', res.seoDescription || '(missing)'], ['Template', tpl?.name ?? '—'], ['Publication state', res.status], ['Resource updated', fmtDateTime(res.updated)]]} />
        </Section>
        <Section heading="Search result preview"><SerpPreview url={path} title={res.seoTitle} description={res.seoDescription} /></Section>
      </RGrid>
      <Section heading="Findings affecting this URL" subheading={`${related.length} finding${related.length === 1 ? '' : 's'}`} padding="none">
        <s-table variant="auto">
          <s-table-header-row><s-table-header listSlot="primary">Finding</s-table-header><s-table-header listSlot="inline">Severity</s-table-header><s-table-header listSlot="secondary">Status</s-table-header></s-table-header-row>
          <s-table-body>
            {related.map((f) => <s-table-row key={f.issue.id} clickDelegate={`u-${f.issue.id}`}><s-table-cell><s-link id={`u-${f.issue.id}`} href={`/issue/${f.issue.id}`}>{f.issue.title}</s-link></s-table-cell><s-table-cell><SeverityBadge severity={f.severity} /></s-table-cell><s-table-cell>{f.result.findingStatus.replace('-', ' ')}</s-table-cell></s-table-row>)}
            {related.length === 0 && <s-table-row><s-table-cell>No open findings affect this URL.</s-table-cell><s-table-cell></s-table-cell><s-table-cell></s-table-cell></s-table-row>}
          </s-table-body>
        </s-table>
      </Section>
      {test && tpl && (
        <Section heading="Speed (template sample)" subheading={`This URL is represented by the ${tpl.name} template sample (${tpl.sampleUrl}), one of ${tpl.urlsRepresented} URLs using it. Individual URLs are not tested separately.`}>
          <s-stack direction="inline" gap="large"><s-text>LCP {test.lab.lcp} s</s-text><s-text>CLS {test.lab.cls}</s-text><s-text>TBT {test.lab.tbt} ms</s-text><s-link href={`/audits/speed/core-web-vitals`}>Core Web Vitals</s-link></s-stack>
        </Section>
      )}
    </Page>
  );
}
