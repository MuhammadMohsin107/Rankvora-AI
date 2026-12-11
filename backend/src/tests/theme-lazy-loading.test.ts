/**
 * Theme weight's lazy-loading half: what the crawled HTML says about images a shopper has not
 * reached, and that nothing is said where no page was loaded.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { themeWeightCheck } from '../audit-engine/checks/speed/theme-weight.js';
import { extractImages } from '../audit-engine/storefront/html-parser.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { SubPillarResult } from '../audit-engine/types.js';

const ORIGIN = 'https://lazy.myshopify.com';

/** A crawled page whose images are read by the real parser, from HTML written as a theme writes it. */
const page = (path: string, html: string) => ({
  url: `${ORIGIN}${path}`,
  finalUrl: `${ORIGIN}${path}`,
  pageType: path === '/' ? 'home' : 'product',
  images: extractImages(html, ORIGIN),
});

const img = (attributes = '') => `<img src="/cdn/photo.jpg" ${attributes}>`;
const eager = (count: number) => Array.from({ length: count }, () => img()).join('');
const lazy = (count: number) => Array.from({ length: count }, () => img('loading="lazy"')).join('');

function snapshot(pages: Array<ReturnType<typeof page>> | null): StoreSnapshot {
  return {
    theme: { name: 'Dawn', assetsTruncated: false, assets: [{ filename: 'assets/a.js', size: 1024, contentType: null }] },
    crawl: pages === null ? null : { available: true, pages, failures: [] },
    coverage: { theme: true },
  } as unknown as StoreSnapshot;
}

function run(input: StoreSnapshot): SubPillarResult {
  const result = themeWeightCheck.execute(input);
  if (result instanceof Promise) throw new Error('unexpectedly returned a promise');
  return result;
}

describe('image facts from the HTML', () => {
  it('marks script-loaded images and ones a browser never loads', () => {
    const images = extractImages(
      `<img src="/a.jpg" loading="lazy"><noscript><img src="/b.jpg"></noscript><img data-src="/c.jpg" class="lazyload">`
      + `<template><img src="/d.jpg"></template><img src="/e.jpg">`,
      ORIGIN,
    );
    assert.deepEqual(images.map((image) => [new URL(image.src).pathname, image.inert, image.scriptLazy]), [
      ['/a.jpg', false, false],
      ['/b.jpg', true, false],
      ['/c.jpg', false, true],
      ['/d.jpg', true, false],
      ['/e.jpg', false, false],
    ]);
  });
});

describe('lazy loading in theme weight', () => {
  it('reports a page with several eager images below the first five', () => {
    const result = run(snapshot([page('/', eager(8))]));
    const finding = result.findings.find((entry) => entry.details.issueType === 'Eager Images');
    assert.equal(finding?.affectedCount, 1);
    assert.match(finding!.evidence[0]!, /Homepage: 3 of 3 images/);
    assert.equal(result.healthyCount, 1);
    assert.equal(result.analyzedCount, 1);
    assert.equal(result.score, 50);
    assert.deepEqual(result.details.issueUnits, [{ unit: 'asset', flagged: 0, of: 1 }, { unit: 'page', flagged: 1, of: 1 }]);
    assert.equal(result.details.issueCount, 1);
  });

  it('passes a page that defers them, by attribute or by script', () => {
    const scripted = Array.from({ length: 4 }, () => '<img data-src="/cdn/x.jpg" src="data:image/gif;base64,AA">').join('');
    const result = run(snapshot([page('/', eager(5) + lazy(10)), page('/products/a', eager(5) + scripted)]));
    assert.deepEqual(result.findings, []);
    assert.equal(result.score, 100);
    assert.match(result.details.summary, /2 of 2 loaded pages defer/);
  });

  it('allows a couple of eager images below the fold, and counts no icons or fallbacks', () => {
    const icons = Array.from({ length: 12 }, () => img('width="24" height="24"')).join('');
    const fallbacks = `<noscript>${eager(6)}</noscript>`;
    const result = run(snapshot([page('/', icons + eager(7) + lazy(2) + fallbacks)]));
    assert.deepEqual(result.findings, []);
  });

  it('says it was not checked when no page was loaded, and scores the files alone', () => {
    const result = run(snapshot(null));
    assert.equal(result.score, 100);
    assert.equal(result.details.issueUnits, undefined);
    assert.match(result.details.summary, /lazy loading/);
    assert.doesNotMatch(result.details.summary, /loaded pages defer/);
  });

  it('has nothing to check on pages with only a few images', () => {
    const result = run(snapshot([page('/', eager(5))]));
    assert.match(result.details.summary, /No loaded page had more than 5 images/);
    assert.equal(result.score, 100);
  });
});
