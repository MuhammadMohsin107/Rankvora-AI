import { useEffect, useRef, useState } from 'react';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import Panel, { Pager } from '../dashboard/Panel';
import { plural } from '../dashboard/format';
import { CopyButton, Steps, messageOf } from '../publishing/shared';
import { useToast } from '../Toast';
import { saveFile } from '../../data/dashboard/report';
import { downloadResizedImage, fetchOversizedImages, type OversizedImage } from '../../data/speedHelp.repository';
import { csvFile } from '../../lib/csv';

/**
 * The oversized product images, each with a smaller copy from Shopify's CDN and the way to swap it in.
 * The app changes nothing: replacing an image is the merchant's own step in the Shopify admin.
 */

const PAGE_SIZE = 20;

interface Scan {
  images: OversizedImage[];
  products: number;
  looked: number;
  partial: number;
  /** Where to carry on from; null once every product has been looked at. */
  cursor: string | null;
}

export default function OversizedImagesHelp() {
  const toast = useToast();
  const [scan, setScan] = useState<Scan | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [downloading, setDownloading] = useState<string | null>(null);
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => { stop.current = true; };
  }, []);

  const find = async (from: Scan | null) => {
    stop.current = false;
    setRunning(true);
    setError(null);
    let found: Scan = from ?? { images: [], products: 0, looked: 0, partial: 0, cursor: null };
    if (!from) {
      setScan(null);
      setPage(0);
    }
    try {
      do {
        const next = await fetchOversizedImages(found.cursor);
        found = {
          images: [...found.images, ...next.images],
          products: found.products + next.scannedProducts,
          looked: found.looked + next.scannedImages,
          partial: found.partial + next.partialProducts,
          cursor: next.nextCursor,
        };
        setScan(found);
      } while (found.cursor && !stop.current);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setRunning(false);
    }
  };

  const download = async (image: OversizedImage) => {
    setDownloading(image.id);
    try {
      const file = await downloadResizedImage(image.id);
      saveFile(file.blob, file.filename);
    } catch (failure) {
      toast(messageOf(failure), { error: true });
    } finally {
      setDownloading(null);
    }
  };

  const exportList = () => saveFile(
    csvFile(
      ['Product', 'Current width', 'Current height', 'Smaller width', 'Smaller height', 'Alt text', 'Smaller copy', 'Product in Shopify'],
      scan!.images.map((image) => [image.productTitle, image.width, image.height, image.targetWidth, image.targetHeight, image.alt, image.resizedUrl, image.adminUrl]),
    ),
    'rankvora-ai-oversized-images.csv',
  );

  const shown = scan?.images.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) ?? [];

  return (
    <Panel
      title="Smaller copies of your oversized images"
      subtitle="Finds product images over 5.5 megapixels and gives you a smaller copy of each. Nothing in your store is changed."
      actions={(
        <div className="flex flex-wrap gap-2">
          {running ? (
            <Button variant="secondary" onClick={() => { stop.current = true; }}>Stop</Button>
          ) : (
            <>
              {scan?.cursor && <Button variant="secondary" onClick={() => void find(scan)}>Continue searching</Button>}
              <Button variant="primary" onClick={() => void find(null)}>{scan ? 'Search again' : 'Find oversized images'}</Button>
            </>
          )}
          {scan && scan.images.length > 0 && <Button variant="secondary" onClick={exportList}>Export CSV</Button>}
        </div>
      )}
    >
      {/* Before the first search there is nothing under the heading, so no empty body is drawn. */}
      <div className={error || running || scan ? 'space-y-3 px-4 pb-4 pt-3' : 'h-3.5'}>
        {error && <Banner key={error} tone="critical" heading="The images could not be read">{error}</Banner>}
        {(running || scan) && (
          <p className="text-[12px] text-surface-600" role="status">
            {running ? 'Looking… ' : ''}
            {(scan?.looked ?? 0).toLocaleString()} {plural(scan?.looked ?? 0, 'image')} on {(scan?.products ?? 0).toLocaleString()} {plural(scan?.products ?? 0, 'product')} looked at, {(scan?.images.length ?? 0).toLocaleString()} oversized.
            {!running && scan?.cursor ? ' Not every product has been looked at yet.' : ''}
          </p>
        )}
        {scan && scan.partial > 0 && (
          <p className="text-[11.5px] text-surface-500">{plural(scan.partial, 'One product has', `${scan.partial} products have`)} more than 20 images; only the first 20 of each were looked at.</p>
        )}
        {scan && !running && !scan.cursor && scan.images.length === 0 && (
          <p className="text-[12px] text-surface-700">No product image looked at is over 5.5 megapixels.</p>
        )}

        {shown.length > 0 && (
          <>
            <ul className="divide-y divide-surface-200/60">
              {shown.map((image) => (
                <li key={image.id} className="flex flex-wrap items-center gap-3 py-2">
                  <img src={`${image.url}${image.url.includes('?') ? '&' : '?'}width=96`} alt="" width={48} height={48} loading="lazy" className="h-12 w-12 rounded-lg border border-surface-200 object-cover" />
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="truncate text-[12px] font-medium text-surface-900">{image.productTitle}</p>
                    <p className="text-[11.5px] tabular-nums text-surface-500">{image.width}×{image.height} now, {image.targetWidth}×{image.targetHeight} smaller copy</p>
                    {image.alt && (
                      <p className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-surface-500">
                        <span className="min-w-0 truncate">Alt text: {image.alt}</span>
                        <CopyButton value={image.alt} label={`alt text for ${image.productTitle}`} />
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button variant="secondary" href={image.resizedUrl} newTab accessibilityLabel={`Open the smaller copy for ${image.productTitle}`}>Open copy</Button>
                    <Button variant="secondary" loading={downloading === image.id} onClick={() => void download(image)} accessibilityLabel={`Download the smaller copy for ${image.productTitle}`}>Download</Button>
                    <Button variant="secondary" href={image.adminUrl} newTab accessibilityLabel={`Edit ${image.productTitle} in Shopify`}>Edit in Shopify</Button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex justify-end">
              <Pager page={page} pages={Math.ceil(scan!.images.length / PAGE_SIZE)} onChange={setPage} label="oversized images" />
            </div>
            <div className="rounded-lg border border-surface-200 px-3 py-2.5">
              <p className="mb-1 text-[12px] font-semibold text-surface-900">To replace an image</p>
              <Steps>
                <li>Download the smaller copy.</li>
                <li>Open the product with <strong>Edit in Shopify</strong> and add the copy under <strong>Media</strong>.</li>
                <li>Drag it to where the old image was. The first one is the product’s main image.</li>
                <li>Give it the same alt text, and if a variant used the old image, choose the new one for that variant.</li>
                <li>Remove the old image from the product, then save. The file stays in your store until you delete it under Content, Files; delete it only if nothing else uses it.</li>
              </Steps>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
