/**
 * ─── The text format content drafts are written in ───────────────────
 *
 * A draft body is plain text with a small set of marks (a subset of Markdown):
 *
 *   ## Heading          ### Smaller heading
 *   - bullet            1. numbered item          > quote
 *   **bold**            *italic*                  [link text](https://…)
 *   ![image description](https://…)
 *   | Column | Column |    followed by  |---|---|  for a table with a header row
 *   A blank line starts a new paragraph. A backslash keeps the next mark literal.
 *
 * WHY NOT HTML. A body written by a merchant or a model is turned into HTML HERE and nowhere else,
 * and this converter only ever emits the tags it writes itself. Everything it was given is escaped,
 * so there is no input that reaches a preview or a storefront as markup of its own: `<script>` typed
 * into a draft is published as the visible characters "<script>". There is no sanitiser to get wrong.
 *
 * `htmlToMarkup` goes the other way, for starting a rewrite from a product's current description. It
 * is lossy on purpose (no styles, scripts, embeds or forms) and counts what it could not keep, so
 * the merchant is told before the old description is replaced.
 */

/** Marks a backslash can make literal. */
const ESCAPABLE = '\\`*_[]()#>|-!.';
const PLACEHOLDER_BASE = 0xe000;
const PRIVATE_USE = /[\uE000-\uE0FF]/g;

const LINK_TARGET = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i;
const IMAGE_SOURCE = /^https:\/\//i;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** `\*` becomes a placeholder, so the inline rules do not see it; `restore` puts the character back. */
function protect(value: string): string {
  return value
    .replace(PRIVATE_USE, '')
    .replace(/\\([\\`*_[\]()#>|\-!.])/g, (_match, char: string) => String.fromCharCode(PLACEHOLDER_BASE + ESCAPABLE.indexOf(char)));
}

const restore = (value: string) => value.replace(PRIVATE_USE, (char) => ESCAPABLE[char.charCodeAt(0) - PLACEHOLDER_BASE] ?? '');

const INLINE = /(!?)\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)|\*\*(?=\S)([\s\S]*?\S)\*\*|\*(?=[^\s*])([^*\n]*?[^\s*])\*/;

function inline(text: string, depth = 0): string {
  // A pathological nest of marks is written out as text rather than recursed into.
  if (depth > 6) return escapeHtml(text);
  let rest = text;
  let out = '';
  for (;;) {
    const match = INLINE.exec(rest);
    if (!match) return out + escapeHtml(rest);
    out += escapeHtml(rest.slice(0, match.index));
    rest = rest.slice(match.index + match[0].length);

    const [, bang, label, target, bold, italic] = match;
    if (bold !== undefined) out += `<strong>${inline(bold, depth + 1)}</strong>`;
    else if (italic !== undefined) out += `<em>${inline(italic, depth + 1)}</em>`;
    else {
      const url = restore(target ?? '').trim();
      if (bang) {
        out += IMAGE_SOURCE.test(url) ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(restore(label ?? ''))}">` : escapeHtml(label ?? '');
      } else {
        // An address that is not a web page, an email or a path is dropped; its words stay.
        out += LINK_TARGET.test(url) ? `<a href="${escapeHtml(url)}">${inline(label ?? '', depth + 1)}</a>` : inline(label ?? '', depth + 1);
      }
    }
  }
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*\d{1,3}[.)]\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const TABLE_ROW = /^\s*\|(.*)\|\s*$/;
const TABLE_RULE = /^\s*:?-+:?\s*(\|\s*:?-+:?\s*)*$/;

/** The HTML for a draft body. Contains only h2–h4, p, br, ul, ol, li, blockquote, table, strong, em, a and img. */
export function markupToHtml(markup: string): string {
  const lines = protect(markup.replace(/\r\n?/g, '\n')).split('\n');
  const blocks: string[] = [];
  let index = 0;

  /** Consecutive lines matching `pattern`, with the captured text of each. */
  const take = (pattern: RegExp): string[] => {
    const taken: string[] = [];
    while (index < lines.length) {
      const match = pattern.exec(lines[index]!);
      if (!match) break;
      taken.push(match[1] ?? '');
      index += 1;
    }
    return taken;
  };

  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      // The page already has its own h1, its title, so a heading in the body starts at h2.
      const level = Math.min(4, Math.max(2, heading[1]!.length));
      blocks.push(`<h${level}>${inline(heading[2]!.trim())}</h${level}>`);
      index += 1;
    } else if (BULLET.test(line)) {
      blocks.push(`<ul>${take(BULLET).map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`);
    } else if (NUMBERED.test(line)) {
      blocks.push(`<ol>${take(NUMBERED).map((item) => `<li>${inline(item)}</li>`).join('')}</ol>`);
    } else if (QUOTE.test(line)) {
      blocks.push(`<blockquote><p>${take(QUOTE).map((part) => inline(part)).join('<br>')}</p></blockquote>`);
    } else if (TABLE_ROW.test(line)) {
      const rows = take(TABLE_ROW);
      const headed = rows.length > 1 && TABLE_RULE.test(rows[1]!);
      const cells = (row: string, tag: 'th' | 'td') => `<tr>${row.split('|').map((cell) => `<${tag}>${inline(cell.trim())}</${tag}>`).join('')}</tr>`;
      const head = headed ? `<thead>${cells(rows[0]!, 'th')}</thead>` : '';
      const body = (headed ? rows.slice(2) : rows).map((row) => cells(row, 'td')).join('');
      blocks.push(`<table>${head}<tbody>${body}</tbody></table>`);
    } else {
      const paragraph: string[] = [];
      while (index < lines.length) {
        const next = lines[index]!;
        if (!next.trim() || HEADING.test(next) || BULLET.test(next) || NUMBERED.test(next) || QUOTE.test(next) || TABLE_ROW.test(next)) break;
        paragraph.push(inline(next.trim()));
        index += 1;
      }
      blocks.push(`<p>${paragraph.join('<br>')}</p>`);
    }
  }

  // A mark kept literal with a backslash is put back here, escaped like any other character.
  return blocks.join('\n').replace(PRIVATE_USE, (char) => escapeHtml(restore(char)));
}

/** Notes the writer (a person or the model) left to be filled in: "[add: your return window]". */
export function unfilledNotes(text: string): string[] {
  // A link whose words start with "add:" is a link, not a note.
  return [...text.matchAll(/\[\s*add\s*:[^\]\n]*\](?!\()|lorem ipsum/gi)].map((match) => match[0]);
}

// ─── From HTML ───────────────────────────────────────────────────────

/** What a description holds that a draft cannot, so replacing it would remove it. */
export interface LostContent {
  videos: number;
  embeds: number;
  forms: number;
  scripts: number;
  /** Images whose address is not https, which a draft cannot carry. */
  images: number;
  /** Custom classes, inline styles or style blocks. */
  styling: boolean;
}

export const nothingLost = (lost: LostContent) =>
  lost.videos + lost.embeds + lost.forms + lost.scripts + lost.images === 0 && !lost.styling;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', deg: '°', times: '×',
  frac12: '½', frac14: '¼', eacute: 'é', egrave: 'è', agrave: 'à', uuml: 'ü', ouml: 'ö', auml: 'ä',
  ccedil: 'ç', ntilde: 'ñ', euro: '€', pound: '£', bull: '•', middot: '·',
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

// A tag's name must be followed by space, "/" or ">", and "<" is only part of a tag inside a quoted
// value. Both keep the match linear on broken markup.
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\/?[a-zA-Z][a-zA-Z0-9:-]*(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'"<>])*>/g;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const inner = tag.replace(/^<\/?[a-zA-Z][a-zA-Z0-9:-]*/, '').replace(/\/?>$/, '');
  for (const match of inner.matchAll(ATTRIBUTE)) {
    out[match[1]!.toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return out;
}

/** Elements whose whole content is dropped. */
const DROPPED = new Set(['script', 'style', 'iframe', 'video', 'audio', 'object', 'form', 'svg', 'noscript', 'template', 'select', 'button', 'canvas']);
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'figure', 'figcaption', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'tr', 'hr', 'center']);
const INLINE_MARKS: Record<string, string> = { strong: '**', b: '**', em: '*', i: '*' };

type BlockKind = 'text' | 'list' | 'quote' | 'table';

const escapeMarks = (text: string) => text.replace(/[\\*[\]|]/g, '\\$&');

/** A paragraph that happens to begin like a mark is kept as a paragraph. */
const keepAsText = (block: string) => block.replace(/^(#|>|-(?=\s))/, '\\$1').replace(/^(\d{1,3})([.)])(?=\s)/, '$1\\$2');

/**
 * The draft text for an existing HTML description, and what could not be carried over.
 */
export function htmlToMarkup(html: string): { markup: string; lost: LostContent } {
  const lost: LostContent = { videos: 0, embeds: 0, forms: 0, scripts: 0, images: 0, styling: false };
  const blocks: Array<{ kind: BlockKind; text: string }> = [];
  /** The text being collected; inline marks and links push a frame of their own. */
  const frames: Array<{ tag: string; text: string; href?: string }> = [{ tag: '', text: '' }];
  const lists: Array<{ ordered: boolean; count: number }> = [];
  let prefix = '';
  let kind: BlockKind = 'text';
  let quoteDepth = 0;
  let row: string[] | null = null;
  let headerRow = false;
  let rowsInTable = 0;
  let skipping: { tag: string; depth: number } | null = null;

  const top = () => frames[frames.length - 1]!;
  const write = (text: string) => { top().text += text; };

  const closeFrame = () => {
    const frame = frames.pop()!;
    const lead = /^\s*/.exec(frame.text)![0];
    const trail = /\s*$/.exec(frame.text.slice(lead.length))![0];
    const inner = frame.text.trim().replace(/\n+/g, ' ');
    if (!inner) {
      write(frame.text);
    } else if (frame.tag === 'a' && inner.includes('![')) {
      // A linked picture keeps the picture; the format has no way to link one.
      write(`${lead}${inner}${trail}`);
    } else if (frame.tag === 'a') {
      const href = frame.href ?? '';
      write(`${lead}${LINK_TARGET.test(href) ? `[${inner}](${href.replace(/[\s()]/g, (char) => encodeURIComponent(char).replace('(', '%28').replace(')', '%29'))})` : inner}${trail}`);
    } else {
      const mark = INLINE_MARKS[frame.tag]!;
      write(`${lead}${mark}${inner}${mark}${trail}`);
    }
  };

  const flush = () => {
    while (frames.length > 1) closeFrame();
    const text = frames[0]!.text.replace(/[ \t]*\n[ \t]*/g, '\n').trim();
    frames[0]!.text = '';
    if (!text || row) return;
    if (quoteDepth > 0 && !prefix) {
      blocks.push({ kind: 'quote', text: text.split('\n').map((line) => `> ${line}`).join('\n') });
    } else {
      blocks.push({ kind, text: prefix ? `${prefix}${text.replace(/\n+/g, ' ')}` : keepAsText(text) });
    }
    prefix = '';
    kind = 'text';
  };

  const open = (name: string, tag: string) => {
    const attrs = attributes(tag);
    if (attrs.style || attrs.class) lost.styling = true;
    if (name === 'br') { write('\n'); return; }
    if (name === 'img') {
      const src = (attrs.src ?? '').trim().replace(/^\/\//, 'https://');
      if (IMAGE_SOURCE.test(src)) write(`![${escapeMarks((attrs.alt ?? '').replace(/\s+/g, ' ').trim())}](${src.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})`);
      else if (src) lost.images += 1;
      return;
    }
    if (name === 'embed') { lost.embeds += 1; return; }
    if (INLINE_MARKS[name] || name === 'a') { frames.push({ tag: name, text: '', ...(name === 'a' ? { href: (attrs.href ?? '').trim() } : {}) }); return; }
    if (name === 'td' || name === 'th') { frames[0]!.text = ''; if (name === 'th') headerRow = true; return; }
    if (!BLOCKS.has(name)) return;
    // A cell's own paragraphs stay inside the cell.
    if (row && name !== 'tr' && name !== 'table') { write(' '); return; }
    flush();
    if (name === 'ul' || name === 'ol') lists.push({ ordered: name === 'ol', count: 0 });
    else if (name === 'li') {
      const list = lists[lists.length - 1];
      if (list) list.count += 1;
      prefix = list?.ordered ? `${list.count}. ` : '- ';
      kind = 'list';
    } else if (/^h[1-6]$/.test(name)) prefix = `${'#'.repeat(Math.min(4, Math.max(2, Number(name[1]))))} `;
    else if (name === 'blockquote') quoteDepth += 1;
    else if (name === 'table') rowsInTable = 0;
    else if (name === 'tr') { row = []; headerRow = false; }
  };

  const close = (name: string) => {
    if (INLINE_MARKS[name] || name === 'a') {
      if (frames.some((frame, at) => at > 0 && frame.tag === name)) {
        while (top().tag !== name) closeFrame();
        closeFrame();
      }
      return;
    }
    if (name === 'td' || name === 'th') {
      while (frames.length > 1) closeFrame();
      row?.push(frames[0]!.text.replace(/\s+/g, ' ').trim());
      frames[0]!.text = '';
      return;
    }
    if (!BLOCKS.has(name) || (row && name !== 'tr' && name !== 'table')) return;
    if (name === 'tr') {
      if (row && row.length > 0) {
        blocks.push({ kind: 'table', text: `| ${row.join(' | ')} |` });
        if (headerRow && rowsInTable === 0) blocks.push({ kind: 'table', text: `|${row.map(() => '---').join('|')}|` });
        rowsInTable += 1;
      }
      row = null;
      return;
    }
    flush();
    // An empty item or heading must not hand its mark to whatever comes next.
    if (name === 'li' || /^h[1-6]$/.test(name)) { prefix = ''; kind = 'text'; }
    if (name === 'ul' || name === 'ol') lists.pop();
    else if (name === 'blockquote') quoteDepth = Math.max(0, quoteDepth - 1);
    else if (name === 'table') row = null;
  };

  const text = (value: string) => {
    if (!value || skipping) return;
    write(escapeMarks(decodeEntities(value.replace(/\s+/g, ' '))));
  };

  let at = 0;
  for (const match of html.matchAll(TOKEN)) {
    text(html.slice(at, match.index));
    at = match.index + match[0].length;
    const tag = match[0];
    if (tag.startsWith('<!')) continue;
    const closing = tag.startsWith('</');
    const name = /^<\/?([a-zA-Z][a-zA-Z0-9:-]*)/.exec(tag)![1]!.toLowerCase();

    if (skipping) {
      if (name === skipping.tag) {
        if (closing) skipping.depth -= 1;
        else if (!tag.endsWith('/>')) skipping.depth += 1;
        if (skipping.depth === 0) skipping = null;
      }
      continue;
    }
    if (!closing && DROPPED.has(name)) {
      if (name === 'iframe' || name === 'object') lost.embeds += 1;
      else if (name === 'video' || name === 'audio') lost.videos += 1;
      else if (name === 'form') lost.forms += 1;
      else if (name === 'script') lost.scripts += 1;
      else if (name === 'style') lost.styling = true;
      if (!tag.endsWith('/>')) skipping = { tag: name, depth: 1 };
      continue;
    }
    if (closing) close(name);
    else open(name, tag);
  }
  text(html.slice(at));
  flush();

  const markup = blocks
    .map((block, position) => {
      if (position === 0) return block.text;
      const previous = blocks[position - 1]!;
      const together = block.kind === previous.kind && block.kind !== 'text';
      return `${together ? '\n' : '\n\n'}${block.text}`;
    })
    .join('');

  return { markup, lost };
}
