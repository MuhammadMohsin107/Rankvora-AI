import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer } from 'lucide-react';
import { saveFile } from '../../data/dashboard/report';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';

/**
 * ─── Printing a report ───────────────────────────────────────────────
 *
 * The report is drawn a second time as a plain black-on-white document, outside the app, which is the
 * only thing on the page when it is printed. "Save as PDF" is the browser's own, in its print window.
 *
 * Printing from inside the Shopify admin is not guaranteed: the app is in a frame there, and a frame
 * or an in-app browser may not be allowed to open the print window — silently. A browser that does
 * start printing announces it (`beforeprint`), so when it does not, the page says so and offers the
 * same document as a file to open and print.
 */

/** How long the browser is given to start printing before the page concludes it did not. */
export const PRINT_WAIT_MS = 1000;

/** The document's own look, used on the printed page and inside the downloaded file. */
const DOCUMENT_CSS = `
.report-print { font: 12px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; background: #fff; max-width: 800px; margin: 0 auto; padding: 12px; }
.report-print h1 { font-size: 18px; margin: 0 0 4px; }
.report-print h2 { font-size: 13px; margin: 18px 0 6px; break-after: avoid; }
.report-print p { margin: 0 0 4px; }
.report-print table { width: 100%; border-collapse: collapse; }
.report-print th, .report-print td { border-bottom: 1px solid #ddd; padding: 3px 6px; text-align: left; vertical-align: top; }
.report-print thead { display: table-header-group; }
.report-print tr { break-inside: avoid; }
.report-print .num { text-align: right; white-space: nowrap; }
.report-print .area td:first-child { padding-left: 18px; }
.report-print .group td { font-weight: 600; }
.report-print .muted { color: #555; }
`;

const SCREEN_CSS = `
.report-print-root { display: none; }
@media print {
  html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
  body > *:not(.report-print-root) { display: none !important; }
  .report-print-root { display: block !important; }
}
${DOCUMENT_CSS}
`;

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export default function PrintReport({ title, filename, children }: { title: string; filename: string; children: ReactNode }) {
  /** Counts the presses of the button; 0 until the first, when the document is not drawn at all. */
  const [presses, setPresses] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const documentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (presses === 0) return undefined;
    setBlocked(false);
    let started = false;
    const begin = () => { started = true; };
    window.addEventListener('beforeprint', begin);
    try {
      window.print();
    } catch {
      // Refused outright: reported below like a silent refusal.
    }
    const timer = window.setTimeout(() => { if (!started) setBlocked(true); }, PRINT_WAIT_MS);
    return () => {
      window.removeEventListener('beforeprint', begin);
      window.clearTimeout(timer);
    };
  }, [presses]);

  const download = () => {
    const body = documentRef.current?.innerHTML ?? '';
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${DOCUMENT_CSS}</style></head><body><div class="report-print">${body}</div></body></html>`;
    saveFile(new Blob([html], { type: 'text/html;charset=utf-8' }), filename);
  };

  return (
    <>
      <Button variant="secondary" onClick={() => setPresses((count) => count + 1)}>
        <span className="inline-flex items-center gap-1.5">
          <Printer size={14} aria-hidden="true" />
          Print or save as PDF
        </span>
      </Button>
      {presses > 0 && (
        <Button variant="ghost" onClick={download}>
          <span className="inline-flex items-center gap-1.5">
            <Download size={14} aria-hidden="true" />
            Download printable file
          </span>
        </Button>
      )}
      {blocked && (
        <div className="w-full basis-full">
          <Banner tone="warning" heading="No print window opened">
            <s-text>
              Your browser or the Shopify app may not allow printing from inside the admin. Use
              “Download printable file”, open the file in your browser and print or save it as PDF from there.
            </s-text>
          </Banner>
        </div>
      )}
      {presses > 0 && createPortal(
        <div className="report-print-root">
          <style>{SCREEN_CSS}</style>
          <div className="report-print" ref={documentRef}>
            <h1>{title}</h1>
            {children}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
