// ─── The content studio's text format (npm test) ─────────────────────
// What a draft body is turned into before it reaches a preview or a storefront. Two promises are
// pinned: nothing a merchant or a model typed can arrive as markup of its own, and starting a
// rewrite from a product's current description says what it cannot carry over.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { htmlToMarkup, markupToHtml, nothingLost, unfilledNotes } from '../lib/content/markup.js';

describe('markupToHtml', () => {
  it('writes headings, lists, quotes, tables, bold, italic and links', () => {
    const html = markupToHtml([
      '## Care',
      '',
      'Wash **cold** and *gently*. See [our guide](https://example.com/guide).',
      'Second line.',
      '',
      '- one',
      '- two',
      '',
      '1. first',
      '2. second',
      '',
      '> quoted',
      '',
      '| Size | Fits |',
      '|---|---|',
      '| S | 34 |',
    ].join('\n'));

    assert.equal(html, [
      '<h2>Care</h2>',
      '<p>Wash <strong>cold</strong> and <em>gently</em>. See <a href="https://example.com/guide">our guide</a>.<br>Second line.</p>',
      '<ul><li>one</li><li>two</li></ul>',
      '<ol><li>first</li><li>second</li></ol>',
      '<blockquote><p>quoted</p></blockquote>',
      '<table><thead><tr><th>Size</th><th>Fits</th></tr></thead><tbody><tr><td>S</td><td>34</td></tr></tbody></table>',
    ].join('\n'));
  });

  it('shows typed HTML as text and never emits it', () => {
    const html = markupToHtml('<script>alert(1)</script>\n\n## <img src=x onerror=alert(1)>\n\n- <iframe src="https://x"></iframe>');
    assert.ok(!/<(script|img|iframe)/i.test(html), html);
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  });

  it('drops a link or picture whose address could run something, keeping the words', () => {
    for (const address of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'vbscript:x', '//evil.example/x']) {
      const html = markupToHtml(`[click](${address}) ![pic](${address})`);
      assert.ok(!/<a |<img /.test(html), `${address} -> ${html}`);
      assert.ok(html.includes('click'), html);
    }
    assert.equal(markupToHtml('[a](/pages/x) ![b](http://x.example/i.png)'), '<p><a href="/pages/x">a</a> b</p>');
  });

  it('cannot break out of an attribute', () => {
    const html = markupToHtml('[a](https://x.example/"onmouseover="alert(1)) ![q"onerror=1](https://x.example/i.png)');
    assert.ok(!/"\s*onmouseover=/.test(html), html);
    assert.ok(!/alt="q"onerror/.test(html), html);
    assert.ok(html.includes('alt="q&quot;onerror=1"'), html);
  });

  it('keeps a mark literal after a backslash', () => {
    assert.equal(markupToHtml('2 \\* 3 and \\[add\\]'), '<p>2 * 3 and [add]</p>');
    assert.equal(markupToHtml('\\- not a list'), '<p>- not a list</p>');
  });
});

describe('htmlToMarkup', () => {
  it('carries the structure of a description over', () => {
    const { markup, lost } = htmlToMarkup(
      '<h1>Blue Mug</h1><p>Holds <strong>350 ml </strong>of tea &amp; more.</p><ul><li><p>Dishwasher safe</p></li><li>Made of clay</li></ul>'
      + '<p><a href="https://example.com/care">Care</a><br>Rinse</p><img src="//cdn.shopify.com/mug (1).jpg" alt="The mug">'
      + '<table><tbody><tr><th>Size</th><th>Ml</th></tr><tr><td>One</td><td>350</td></tr></tbody></table>',
    );
    assert.equal(markup, [
      '## Blue Mug',
      '',
      'Holds **350 ml** of tea & more.',
      '',
      '- Dishwasher safe',
      '- Made of clay',
      '',
      '[Care](https://example.com/care)',
      'Rinse',
      '',
      '![The mug](https://cdn.shopify.com/mug%20%281%29.jpg)',
      '',
      '| Size | Ml |',
      '|---|---|',
      '| One | 350 |',
    ].join('\n'));
    assert.ok(nothingLost(lost));
  });

  it('counts what a draft cannot hold, and drops the contents', () => {
    const { markup, lost } = htmlToMarkup(
      '<p style="color:red">Intro</p><iframe src="https://youtube.example/v"></iframe><video><source src="a.mp4"></video>'
      + '<script>track()</script><style>p{}</style><form><input></form><img src="data:image/png;base64,AA">',
    );
    assert.equal(markup, 'Intro');
    assert.deepEqual(lost, { videos: 1, embeds: 1, forms: 1, scripts: 1, images: 1, styling: true });
  });

  it('does not let a description’s own text turn into marks', () => {
    const source = '<p>- not a list</p><p># not a heading</p><p>1. not numbered</p><p>[add: nothing] 2 * 3 * 4</p><p>&lt;b&gt;not bold&lt;/b&gt;</p>';
    const { markup } = htmlToMarkup(source);
    assert.equal(
      markupToHtml(markup),
      '<p>- not a list</p>\n<p># not a heading</p>\n<p>1. not numbered</p>\n<p>[add: nothing] 2 * 3 * 4</p>\n<p>&lt;b&gt;not bold&lt;/b&gt;</p>',
    );
  });

  it('survives broken markup', () => {
    assert.equal(htmlToMarkup('<ul><li></li></ul><p>After</p>').markup, 'After');
    assert.equal(htmlToMarkup('<p><strong>Open').markup, '**Open**');
    assert.equal(htmlToMarkup('a < b and <p').markup.startsWith('a < b'), true);
    // A long run of unclosed tags is read in a moment, not backtracked over.
    const started = Date.now();
    htmlToMarkup('<div class="'.repeat(5000));
    assert.ok(Date.now() - started < 3000);
  });
});

describe('unfilledNotes', () => {
  it('finds the notes left to be filled in, and not an ordinary link', () => {
    assert.deepEqual(unfilledNotes('Returns: [add: your window]. Lorem ipsum.'), ['[add: your window]', 'Lorem ipsum']);
    assert.deepEqual(unfilledNotes('[add: price](https://x.example), [Add to cart] and [our guide](/a)'), []);
  });
});
