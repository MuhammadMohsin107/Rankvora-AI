/**
 * Shows a piece of store HTML without letting it do anything. The HTML goes into an iframe with an
 * empty `sandbox` (no scripts, no forms, no popups, no way to reach this page) and a content policy
 * that loads nothing but images. It is never inserted into the app's own document, so this holds for
 * a description a merchant wrote by hand as much as for one a model drafted.
 */
const POLICY = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'";

const STYLE = [
  'body{margin:0;padding:12px 14px;font:13px/1.55 system-ui,sans-serif;color:#1f2430;background:#fff;overflow-wrap:break-word}',
  'img,table{max-width:100%;height:auto}',
  'table{border-collapse:collapse}',
  'td,th{border:1px solid #d8dbe0;padding:4px 8px;text-align:left}',
  'blockquote{margin:0 0 1em;padding-left:12px;border-left:3px solid #d8dbe0}',
  'h1,h2,h3{line-height:1.3}',
].join('');

export function previewDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>${STYLE}</style></head><body>${html || '<p>Nothing written yet.</p>'}</body></html>`;
}

export default function HtmlPreview({ html, title, className = 'h-72' }: { html: string; title: string; className?: string }) {
  return (
    <iframe
      sandbox=""
      srcDoc={previewDocument(html)}
      title={title}
      referrerPolicy="no-referrer"
      className={`w-full rounded-lg border border-surface-200 bg-white ${className}`}
    />
  );
}
