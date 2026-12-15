/**
 * QA data-integrity: the score engine and the checks built on it.
 *
 * Proves, with no database content and no network (fetch is replaced by a stub that refuses):
 *   - weights / caps / rounding / clamping of audit-engine/scoring.ts at every boundary;
 *   - an empty store (0 products) produces "unavailable", not an invented 100 or 0;
 *   - the same snapshot always produces the same result (determinism);
 *   - for a few hundred generated catalogues, every registered check keeps its own arithmetic honest:
 *     finite numbers, score 0..100, healthy <= analyzed, no NaN, "unavailable" carries a reason.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { checkRegistry } from '../audit-engine/index.js';
import { scoreOverall, scorePillar, scoreSubPillar, worstSeverity } from '../audit-engine/scoring.js';
import type { SnapshotProduct, StoreSnapshot } from '../audit-engine/store-data/types.js';
import { unavailableResult, type Severity, type SubPillarFindingResult, type SubPillarResult } from '../audit-engine/types.js';

const ORIGIN = 'https://qa-di.myshopify.com';

function finding(severity: Severity): SubPillarFindingResult {
  return { title: 't', severity, affectedCount: 1, affectedLabel: 'x', scoreLift: 1, problem: 'p', why: 'w', recommendation: 'r', evidence: [], details: { issueType: 'x' } };
}

function measured(subPillar: string, score: number): SubPillarResult {
  return {
    subPillar, status: 'ok', score, analyzedCount: 1, healthyCount: 1, findings: [],
    details: { status: 'ok', summary: '', healthChip: '', contextLabel: '', contextValue: '', evidenceRows: [] },
  };
}

// Deterministic PRNG so a failure is reproducible.
function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function baseSnapshot(overrides: Partial<StoreSnapshot> = {}): StoreSnapshot {
  return {
    storeId: 1,
    capturedAt: new Date('2026-06-01T00:00:00Z'),
    shop: { domain: 'qa-di.myshopify.com', primaryUrl: ORIGIN, name: 'QA', email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
    products: [], collections: [], pages: [], articles: [], policies: [],
    policyAccess: { available: true }, theme: null, storefront: null,
    redirects: { available: true, items: [], truncated: false },
    crawl: null,
    coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: true, theme: false, storefront: false, crawl: false },
    scope: { productLimit: 250, productsAvailable: { count: 0, exact: true }, collectionsAvailable: { count: 0, exact: true }, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
    warnings: [],
    ...overrides,
  };
}

function randomProduct(rand: () => number, index: number): SnapshotProduct {
  const pick = <T,>(values: T[]) => values[Math.floor(rand() * values.length)]!;
  const words = Math.floor(rand() * 120);
  const variantCount = Math.floor(rand() * 4);
  return {
    id: `gid://shopify/Product/${index}`,
    title: pick(['Mug', 'Shirt', 'Mug', '', 'A very long title '.repeat(6)]),
    handle: pick([`p-${index}`, `p-${index}`, `copy-of-p-${index}`]),
    url: `${ORIGIN}/products/p-${index}`,
    bodyHtml: pick(['', '<p>' + 'word '.repeat(words) + '</p>', '<p>same text</p>']),
    productType: pick(['', 'Mug']), vendor: pick(['', 'Acme']), tags: [],
    status: pick(['active', 'active', 'draft']),
    publishedAt: pick([null, '2026-01-01T00:00:00Z']), updatedAt: pick([null, '2026-05-01T00:00:00Z']),
    images: Array.from({ length: Math.floor(rand() * 4) }, (_, i) => ({
      id: `i${index}-${i}`, src: `https://cdn.shopify.com/${index}-${i}.${pick(['jpg', 'png', 'webp'])}`,
      alt: pick<string | null>([null, '', 'a mug']), width: pick<number | null>([null, 800, 4000]), height: pick<number | null>([null, 800, 4000]),
    })),
    hasVideo: pick<boolean | null | undefined>([true, false, null, undefined]),
    variantCount,
    options: pick([[], [{ name: 'Title', values: ['Default Title'] }], [{ name: 'Size', values: ['S', 'M'] }]]),
    variants: Array.from({ length: variantCount }, (_, i) => ({
      id: `v${index}-${i}`, sku: pick<string | null>([null, `sku-${index}-${i}`]), barcode: pick<string | null>([null, '012345678905']),
      price: pick<number | null>([null, 0, 19.99]), availableForSale: rand() > 0.3,
    })),
    variantsTruncated: false, sellingPlanGroupCount: pick<number | null>([null, 0, 2]),
    metafields: pick([[], [{ namespace: 'custom', key: 'k', type: 'single_line_text_field', hasValue: true }]]),
    metafieldsAvailable: rand() > 0.2,
    seoTitle: pick<string | null>([null, '', 'Mug | Shop']), seoDescription: pick<string | null>([null, 'x'.repeat(Math.floor(rand() * 200))]),
  };
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  // Any check that tries the network gets a refusal: a real store is never contacted.
  globalThis.fetch = (async () => { throw new Error('qa-data-integrity: network is disabled'); }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

describe('scoring.ts — arithmetic at the boundaries', () => {
  it('severity caps are 60/80/95/100 and the worst severity wins', () => {
    assert.equal(scoreSubPillar(10, 10, [finding('critical')]), 60);
    assert.equal(scoreSubPillar(10, 10, [finding('high')]), 80);
    assert.equal(scoreSubPillar(10, 10, [finding('medium')]), 95);
    assert.equal(scoreSubPillar(10, 10, [finding('low')]), 100);
    assert.equal(scoreSubPillar(10, 10, [finding('low'), finding('high'), finding('medium')]), 80);
    assert.equal(worstSeverity([]), null);
  });

  it('rounds half up at .5 and never leaves 0..100', () => {
    assert.equal(scoreSubPillar(200, 1, []), 1); // 0.5 -> 1
    assert.equal(scoreSubPillar(3, 1, []), 33);
    assert.equal(scoreSubPillar(3, 2, []), 67);
    for (const analyzed of [1, 2, 3, 7, 10, 99, 1000]) {
      for (let healthy = -2; healthy <= analyzed + 2; healthy += 1) {
        for (const severity of [null, 'critical', 'high', 'medium', 'low'] as const) {
          const score = scoreSubPillar(analyzed, healthy, severity ? [finding(severity)] : []);
          assert.ok(Number.isInteger(score) && score >= 0 && score <= 100, `analyzed=${analyzed} healthy=${healthy} severity=${severity} -> ${score}`);
        }
      }
    }
  });

  it('0 analyzed is a defined 100 (not NaN, not 0) and negative analyzed does not divide', () => {
    assert.equal(scoreSubPillar(0, 0, []), 100);
    assert.equal(scoreSubPillar(-5, 3, []), 100);
    assert.equal(scoreSubPillar(0, 0, [finding('critical')]), 100, 'with nothing analyzed the cap is not applied (callers must not pass findings here)');
  });

  it('pillar and overall use the mean of MEASURED parts only and return null when nothing was measured', () => {
    assert.equal(scorePillar([measured('a', 100), measured('b', 0), unavailableResult('c', 'no data')]), 50);
    assert.equal(scorePillar([unavailableResult('c', 'no data')]), null);
    assert.equal(scoreOverall([null, 70, 71]), 71); // (70+71)/2 = 70.5 -> 71
    assert.equal(scoreOverall([null]), null);
    assert.equal(scoreOverall([0]), 0, 'a measured 0 is a score, distinct from null');
  });

  it('is order independent and deterministic', () => {
    const parts = [measured('a', 91), measured('b', 37), measured('c', 64)];
    const forward = scorePillar(parts);
    const reversed = scorePillar([...parts].reverse());
    assert.equal(forward, reversed);
    for (let i = 0; i < 20; i += 1) assert.equal(scorePillar(parts), forward);
  });
});

describe('every registered check — empty store', () => {
  it('reports "unavailable" with a reason (never an invented 100) when there is nothing to measure', async () => {
    const results: Array<[string, SubPillarResult]> = [];
    for (const check of checkRegistry) results.push([check.id, await check.execute(baseSnapshot())]);

    for (const [id, result] of results) {
      assert.ok(Number.isFinite(result.score) && result.score >= 0 && result.score <= 100, `${id} score ${result.score}`);
      if (result.status === 'unavailable') {
        assert.ok(result.details.unavailableReason && result.details.unavailableReason.length > 10, `${id} must say why it is unavailable`);
        assert.equal(result.analyzedCount, 0, `${id} unavailable must not report analyzed items`);
        assert.equal(result.findings.length, 0, `${id} unavailable must not raise findings`);
      } else {
        // The only legitimately measured check on a store with zero products is one that is
        // about the shop itself (the refund policy).
        assert.equal(id, 'cro.returns', `${id} claims to be measured on an empty store`);
        assert.ok(result.analyzedCount > 0);
      }
    }
    const measuredIds = results.filter(([, r]) => r.status === 'ok').map(([id]) => id);
    assert.deepEqual(measuredIds, ['cro.returns']);
  });
});

describe('every registered check — generated catalogues', () => {
  it('keeps finite numbers, 0..100 scores, healthy<=analyzed and is deterministic (300 stores)', async () => {
    const problems: string[] = [];
    for (let seed = 1; seed <= 300; seed += 1) {
      const rand = prng(seed);
      const count = [0, 1, 2, 3, 10, 40][Math.floor(rand() * 6)]!;
      const products = Array.from({ length: count }, (_, i) => randomProduct(rand, i));
      const make = () => baseSnapshot({ products, scope: { ...baseSnapshot().scope, productsAvailable: { count, exact: true } } });

      for (const check of checkRegistry) {
        let first: SubPillarResult;
        let second: SubPillarResult;
        try {
          first = await check.execute(make());
          second = await check.execute(make());
        } catch (error) {
          problems.push(`seed ${seed} ${check.id} THREW ${(error as Error).message}`);
          continue;
        }
        const tag = `seed ${seed} (${count} products) ${check.id}`;
        if (JSON.stringify(first) !== JSON.stringify(second)) problems.push(`${tag}: not deterministic`);
        if (!Number.isFinite(first.score) || first.score < 0 || first.score > 100) problems.push(`${tag}: score ${first.score}`);
        if (!Number.isInteger(first.analyzedCount) || !Number.isInteger(first.healthyCount)) problems.push(`${tag}: non-integer counts ${first.analyzedCount}/${first.healthyCount}`);
        if (first.healthyCount > first.analyzedCount) problems.push(`${tag}: healthy ${first.healthyCount} > analyzed ${first.analyzedCount}`);
        if (first.status === 'unavailable' && !first.details.unavailableReason) problems.push(`${tag}: unavailable without a reason`);
        if (first.status === 'ok' && first.analyzedCount > 0) {
          const expected = scoreSubPillar(first.analyzedCount, first.healthyCount, first.findings);
          // A check may apply its own documented adjustments; flag only a score ABOVE what the engine allows.
          if (first.score > expected) problems.push(`${tag}: score ${first.score} exceeds engine value ${expected}`);
        }
        for (const f of first.findings) {
          if (!Number.isFinite(f.affectedCount) || f.affectedCount < 0) problems.push(`${tag}: finding "${f.title}" affectedCount ${f.affectedCount}`);
          if (!Number.isFinite(f.scoreLift) || f.scoreLift < 0 || f.scoreLift > 100) problems.push(`${tag}: finding "${f.title}" scoreLift ${f.scoreLift}`);
          if (!['critical', 'high', 'medium', 'low'].includes(f.severity)) problems.push(`${tag}: finding "${f.title}" severity ${f.severity}`);
        }
      }
    }
    assert.deepEqual(problems.slice(0, 20), [], `${problems.length} invariant violations`);
  });
});
