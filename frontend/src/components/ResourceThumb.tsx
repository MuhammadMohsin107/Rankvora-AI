import type { ReactNode } from 'react';

/**
 * Image slot for a product, collection or article. The store data carries only an image count, not an address, so this
 * shows Polaris' image placeholder and never a drawn stand-in.
 */
export function ResourceThumb(_props: { type: string; id: string }) {
  return <s-thumbnail alt="" size="small" />;
}
/** Table cell for a resource: image placeholder beside the name, with an optional second line. */
export function ResourceCell({ type, id, children, sub }: { type: string; id: string; children: ReactNode; sub?: ReactNode }) {
  const withImage = ['product', 'collection', 'article'].includes(type);
  return <span className="rv-res">{withImage && <ResourceThumb type={type} id={id} />}<span className="rv-col" style={{ gap: 1 }}><span>{children}</span>{sub && <span className="rv-muted" style={{ fontSize: 12 }}>{sub}</span>}</span></span>;
}
