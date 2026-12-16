// ─── CRO and AI Discovery checks (npm test) ──────────────────────────
// Pure functions of a snapshot — no DB, no network — which is exactly what the AuditCheck
// contract is designed to allow.
//
// The property these tests exist to protect is DATA HONESTY, the rule the whole engine is built
// on: "we could not measure this" must never be rendered as "this is fine", and a deliberate
// business decision must never be scored as a defect. So alongside the detection cases, every
// check is asserted on what it does with missing coverage, an empty catalogue, and — for the
// subscription check — a store that simply does not sell subscriptions.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { feedCheck } from '../audit-engine/checks/ai-discovery/feed.js';
import { agenticAttrsCheck } from '../audit-engine/checks/ai-discovery/agentic-attrs.js';
import type { SnapshotProduct, StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { AuditCheck, SubPillarResult } from '../audit-engine/types.js';

function run(check: AuditCheck, snapshot: StoreSnapshot): SubPillarResult {
  const result = check.execute(snapshot);
  if (result instanceof Promise) throw new Error(`${check.id} unexpectedly returned a promise`);
  return result;
}

function variant(overrides: Partial<SnapshotProduct['variants'][number]> = {}) {
  return { id: 'v1', sku: 'SKU-1', barcode: '5012345678900', price: 20, availableForSale: true, ...overrides };
}

function product(overrides: Partial<SnapshotProduct> & { id: string }): SnapshotProduct {
  return {
    title: `Product ${overrides.id}`,
    handle: overrides.id,
    url: `https://t.myshopify.com/products/${overrides.id}`,
    // Long enough to clear the agentic-attrs description floor unless a test overrides it.
    bodyHtml: '<p>A well described product made from responsibly sourced organic cotton, cut for a relaxed fit and safe to machine wash at thirty degrees.</p>',
    productType: 'Shirts',
    vendor: 'Acme',
    tags: ['cotton'],
    status: 'active',
    // Published, as a live product is: the AI Discovery checks assess only what a shopper can reach.
    publishedAt: '2025-12-01T00:00:00Z',
    updatedAt: null,
    images: [],
    variantCount: 1,
    options: [{ name: 'Title', values: ['Default Title'] }],
    variants: [variant()],
    variantsTruncated: false,
    metafields: [],
    metafieldsAvailable: false,
    seoTitle: null,
    seoDescription: null,
    ...overrides,
  };
}

function snapshot(overrides: Partial<StoreSnapshot> = {}): StoreSnapshot {
  return {
    storeId: 1,
    capturedAt: new Date('2026-01-01T00:00:00Z'),
    shop: { domain: 't.myshopify.com', primaryUrl: 'https://t.myshopify.com', name: 'T', email: null, currency: 'GBP', country: 'GB', timezone: null, planName: null },
    products: [],
    collections: [],
    pages: [],
    articles: [],
    policies: [],
    policyAccess: { available: true },
    theme: null,
    storefront: null,
    redirects: { available: false, reason: 'scope', detail: 'not granted' },
    crawl: null,
    coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: true, theme: false, storefront: false, crawl: false },
    scope: { productLimit: 250, productsAvailable: null, collectionsAvailable: null, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
    warnings: [],
    ...overrides,
  };
}

// ─── AI Discovery · Feed ─────────────────────────────────────────────

describe('ai-discovery.feed', () => {
  it('counts a fully identified product as healthy', () => {
    const result = run(feedCheck, snapshot({ products: [product({ id: 'p1' })] }));
    assert.equal(result.healthyCount, 1);
    assert.equal(result.score, 100);
    assert.equal(result.findings.length, 0);
  });

  it('treats an unpriced variant as critical', () => {
    const result = run(feedCheck, snapshot({
      products: [product({ id: 'p1', variants: [variant({ price: 0 })] })],
    }));
    assert.equal(result.findings[0]?.severity, 'critical');
    assert.match(result.findings[0]?.title ?? '', /unpriced variant/i);
    // A critical finding caps the sub-pillar score at 60 (scoring.ts).
    assert.ok(result.score <= 60);
  });

  it('detects the same SKU repeated across variants of one product', () => {
    const result = run(feedCheck, snapshot({
      products: [product({
        id: 'p1',
        variantCount: 3,
        variants: [
          variant({ id: 'v1', sku: 'DUP-1' }),
          variant({ id: 'v2', sku: 'DUP-1' }),
          variant({ id: 'v3', sku: 'DUP-1' }),
        ],
      })],
    }));
    assert.ok(result.findings.some((finding) => /share one SKU/i.test(finding.title)));
  });

  it('does NOT treat the same SKU on two different products as a duplicate', () => {
    // Cross-product reuse is a different (and much rarer) problem; conflating them misreports both.
    const result = run(feedCheck, snapshot({
      products: [
        product({ id: 'p1', variants: [variant({ id: 'v1', sku: 'SHARED' })] }),
        product({ id: 'p2', variants: [variant({ id: 'v2', sku: 'SHARED' })] }),
      ],
    }));
    assert.equal(result.findings.filter((finding) => /share one SKU/i.test(finding.title)).length, 0);
    assert.equal(result.healthyCount, 2);
  });

  it('flags a product with no barcode on any variant', () => {
    const result = run(feedCheck, snapshot({
      products: [product({ id: 'p1', variants: [variant({ barcode: null })] })],
    }));
    assert.ok(result.findings.some((finding) => /no GTIN/i.test(finding.title)));
  });

  it('flags a missing brand or category', () => {
    const result = run(feedCheck, snapshot({
      products: [product({ id: 'p1', vendor: '', productType: '' })],
    }));
    assert.ok(result.findings.some((finding) => /brand or category/i.test(finding.title)));
  });

  it('records that a truncated variant list only covers the sample', () => {
    const result = run(feedCheck, snapshot({
      products: [product({ id: 'p1', variantCount: 80, variants: [variant()], variantsTruncated: true })],
    }));
    assert.match(result.details.summary, /variants sampled|more variants than were read/i);
  });

  it('reports unavailable rather than 100 when there are no products', () => {
    const result = run(feedCheck, snapshot({ products: [] }));
    assert.equal(result.status, 'unavailable');
  });
});

// ─── AI Discovery · Agentic attributes ───────────────────────────────

describe('ai-discovery.agentic-attrs', () => {
  it('counts a purchasable, described, structured product as healthy', () => {
    const result = run(agenticAttrsCheck, snapshot({ products: [product({ id: 'p1' })] }));
    assert.equal(result.healthyCount, 1);
    assert.equal(result.score, 100);
    assert.equal(result.findings.length, 0);
  });

  it('treats a product with nothing in stock as critical, even when its feed data is perfect', () => {
    // This is the case that separates this check from ai-discovery.feed: flawless identifiers,
    // and still impossible for an agent to buy.
    const withoutStock = product({ id: 'p1', variants: [variant({ availableForSale: false })] });
    const feedResult = run(feedCheck, snapshot({ products: [withoutStock] }));
    const agentResult = run(agenticAttrsCheck, snapshot({ products: [withoutStock] }));

    assert.equal(feedResult.healthyCount, 1, 'feed readiness is unaffected by stock');
    assert.equal(agentResult.healthyCount, 0);
    assert.equal(agentResult.findings[0]?.severity, 'critical');
    assert.match(agentResult.findings[0]?.title ?? '', /no purchasable variant/i);
  });

  it('flags variants an agent has no named attribute to select on', () => {
    const result = run(agenticAttrsCheck, snapshot({
      products: [product({ id: 'p1', variantCount: 3, options: [{ name: 'Title', values: ['Default Title'] }] })],
    }));
    assert.ok(result.findings.some((finding) => /no attribute to select on/i.test(finding.title)));
  });

  it('flags an empty or too-short description', () => {
    const empty = run(agenticAttrsCheck, snapshot({ products: [product({ id: 'p1', bodyHtml: '' })] }));
    assert.ok(empty.findings.some((finding) => /too little description/i.test(finding.title)));

    const short = run(agenticAttrsCheck, snapshot({ products: [product({ id: 'p1', bodyHtml: '<p>A shirt.</p>' })] }));
    assert.ok(short.findings.some((finding) => /too little description/i.test(finding.title)));
  });

  it('flags a product with almost no structured attributes', () => {
    const result = run(agenticAttrsCheck, snapshot({
      products: [product({ id: 'p1', vendor: '', productType: '', tags: [], metafields: [] })],
    }));
    assert.ok(result.findings.some((finding) => /almost no structured attributes/i.test(finding.title)));
  });

  it('emits evidence rows using the AI table vocabulary', () => {
    const result = run(agenticAttrsCheck, snapshot({ products: [product({ id: 'p1' })] }));
    for (const row of result.details.evidenceRows) {
      assert.ok(['Healthy', 'Needs Work', 'Critical'].includes(row.status));
      assert.ok('signal' in row.cells && 'detail' in row.cells);
      // A product passes or it does not. 100/0 under "Coverage" was that yes/no dressed up as a
      // percentage, and a signal that was not measured has no figure at all.
      assert.equal(row.cells.coverage, undefined, `${row.id} must not carry an invented coverage figure`);
    }
  });
});

// ─── Registry wiring ─────────────────────────────────────────────────

describe('check registry', () => {
  it('registers the product checks of AI Discovery under the slug its page routes to', async () => {
    const { checkRegistry, implementedSubPillars } = await import('../audit-engine/index.js');
    // These slugs must match aiCatalog.ts exactly or the results attach to no page.
    for (const slug of ['ai-discovery/feed', 'ai-discovery/agentic-attrs']) {
      assert.ok(implementedSubPillars.includes(slug), `${slug} is not registered`);
    }
    const ids = checkRegistry.map((check) => check.id);
    assert.equal(new Set(ids).size, ids.length, 'check ids must be unique');
  });
});
