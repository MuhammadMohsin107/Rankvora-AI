import { useEffect, useRef } from 'react';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Plain text to simple HTML. In an article a paragraph that starts with one of its outline headings becomes a heading. */
export function textToHtml(text: string, headings: string[] = []): string {
  return text.split(/\n\n+/).filter((p) => p.trim()).map((para) => { const h = headings.find((x) => para.startsWith(`${x}. `) || para === x); return h ? `<h2>${esc(h)}</h2>${para.length > h.length + 2 ? `<p>${esc(para.slice(h.length + 2))}</p>` : ''}` : `<p>${esc(para)}</p>`; }).join('');
}
const BLOCKS: [string, string, string][] = [['H2', 'Heading', 'h2'], ['H3', 'Subheading', 'h3'], ['¶', 'Paragraph', 'p']];

/**
 * Small rich text editor: bold, italic, headings, lists and links. Pasted content is inserted as plain text so no
 * outside markup enters the page. `resetKey` reloads the content (after Discard or an AI rewrite).
 */
export function RichEditor({ html, resetKey, label, onChange, minHeight = 220, readOnly = false }: { readOnly?: boolean; html: string; resetKey: string | number; label: string; onChange: (html: string, text: string, headings: number) => void; minHeight?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current) ref.current.innerHTML = html; }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const emit = () => { const el = ref.current; if (!el) return; const text = [...el.children].length ? [...el.children].map((c) => (c as HTMLElement).innerText.trim()).filter(Boolean).join('\n\n') : el.innerText.trim(); onChange(el.innerHTML, text, el.querySelectorAll('h2, h3').length); };
  const run = (cmd: string, value?: string) => { ref.current?.focus(); document.execCommand(cmd, false, value); emit(); };
  const link = () => { const url = window.prompt('Link address', 'https://'); if (url && /^(https?:\/\/|\/)/.test(url)) run('createLink', url); };
  const btn = (text: string, name: string, onClick: () => void, style?: React.CSSProperties) => <button type="button" key={name} aria-label={name} title={name} onMouseDown={(e) => e.preventDefault()} onClick={onClick} style={style} disabled={readOnly}>{text}</button>;
  return (
    <div className="rv-editor">
      <div className="rv-editor-bar" role="toolbar" aria-label={`${label} formatting`}>
        {btn('B', 'Bold', () => run('bold'), { fontWeight: 800 })}{btn('I', 'Italic', () => run('italic'), { fontStyle: 'italic' })}
        <span className="sep" aria-hidden="true" />
        {BLOCKS.map(([text, name, tag]) => btn(text, name, () => run('formatBlock', tag)))}
        <span className="sep" aria-hidden="true" />
        {btn('• List', 'Bulleted list', () => run('insertUnorderedList'))}{btn('1. List', 'Numbered list', () => run('insertOrderedList'))}{btn('Link', 'Add link', link)}
        <span className="sep" aria-hidden="true" />
        {btn('Clear', 'Clear formatting', () => { run('removeFormat'); run('formatBlock', 'p'); })}
      </div>
      <div ref={ref} className="rv-editor-body" style={{ minHeight }} contentEditable={!readOnly} suppressContentEditableWarning role="textbox" aria-multiline="true" aria-readonly={readOnly} aria-label={label} onInput={emit}
        onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }} />
    </div>
  );
}
