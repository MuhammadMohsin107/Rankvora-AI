import type { ReactNode } from 'react';
import { useStore } from '../state/store';
import { thumb } from '../fixtures/util';

const shapeFor = (type: string): 'table' | 'sofa' | 'shelf' | 'lamp' | 'throw' | 'chair' | 'box' => /Table|Desk|Bench|Console/.test(type) ? 'table' : /Sofa/.test(type) ? 'sofa' : /Shelf|Dresser/.test(type) ? 'shelf' : /Lamp/.test(type) ? 'lamp' : /Throw|Rug|Cushion/.test(type) ? 'throw' : /Chair|Stool/.test(type) ? 'chair' : 'box';
const topicColor: Record<string, string> = { 'product-guide': '#b9c6f5', 'collection-guide': '#bfe3cf', 'product-care': '#f3d9b1', comparison: '#d9cdf6', 'policy-explanation': '#cfd8dc' };

/** Featured image of a product, collection or article. Shows the Polaris image placeholder when there is none. */
export function ResourceThumb({ type, id }: { type: string; id: string }) {
  const { state } = useStore(); let src: string | undefined;
  if (type === 'product') { const p = state.products.find((x) => x.id === id); if (p && p.imageCount > 0) src = thumb(p.color, p.title, shapeFor(p.type)); }
  else if (type === 'collection') { const c = state.collections.find((x) => x.id === id); if (c) src = thumb(c.color, c.title, 'box'); }
  else if (type === 'article') { const a = state.articles.find((x) => x.id === id); if (a && a.status === 'published') src = thumb(topicColor[a.topic] ?? '#d0d0d0', a.title, 'shelf'); }
  return src ? <s-thumbnail src={src} alt="" size="small" /> : <s-thumbnail alt="" size="small" />;
}
/** Table cell for a resource: image (or placeholder) beside the name, with an optional second line. */
export function ResourceCell({ type, id, children, sub }: { type: string; id: string; children: ReactNode; sub?: ReactNode }) {
  const withImage = ['product', 'collection', 'article'].includes(type);
  return <span className="rv-res">{withImage && <ResourceThumb type={type} id={id} />}<span className="rv-col" style={{ gap: 1 }}><span>{children}</span>{sub && <span className="rv-muted" style={{ fontSize: 12 }}>{sub}</span>}</span></span>;
}
