import type { AuditCheck, SubPillarEvidenceRow, SubPillarFindingResult, SubPillarResult } from '../../types.js';
import { unavailableResult } from '../../types.js';
import { scoreSubPillar } from '../../scoring.js';
import type { StoreSnapshot } from '../../store-data/types.js';
import { formatCount, takeEvidenceSample } from '../seo/page-inventory.js';
import { comparableTokens, htmlToText } from '../shared/html.js';
import { DEFAULT_CHECK_SETTINGS } from '../../check-settings.js';

/**
 * ─── Content · Duplicate & templated copy ────────────────────────────
 * Finds product descriptions that are near-copies of each other.
 *
 * ALGORITHM — MinHash-free banded shingling
 * Naive pairwise similarity is O(n²): at 10,000 products that is 50 million comparisons per
 * audit, which is not viable inside a request-scoped job. Instead:
 *
 *   1. Reduce each description to a set of word 5-grams (shingles). Text in any script counts; in
 *      scripts written without spaces (Chinese, Japanese, Thai) each character is a word.
 *   2. Keep only the k lowest shingle hashes per document (a "sketch" — a deterministic,
 *      order-independent sample of the document's content).
 *   3. Documents with the SAME sketch are copies of each other and need no comparing. One of each
 *      distinct sketch goes on.
 *   4. Bucket those by each sketch value. Only documents that COLLIDE in at least one bucket are
 *      compared properly.
 *   5. For those candidate pairs only, compute exact Jaccard similarity on the sketches.
 *
 * COST. Step 3 settles any number of identical descriptions in one pass. In step 4 a small bucket is
 * compared pair by pair; in a large one (a shingle from a shared blurb) each document is compared
 * only with the next few in the bucket, which is ordered so that similar sketches sit together. The
 * work therefore grows with the number of products, never with its square.
 *
 * This is standard locality-sensitive hashing. It is approximate by construction: two documents
 * that share content but happen not to be compared are missed. It is therefore a RECALL-limited
 * detector — everything it reports is genuinely similar, but it does not promise to find every
 * similar pair. The summary says so rather than implying exhaustiveness.
 *
 * The similarity figure shown in the UI is a real Jaccard coefficient over shingle sketches, not
 * an invented percentage.
 *
 * BANDS (status vocabulary matches contentTables.ts):
 *   ≥ 90% similar   Highly Templated
 *   ≥ 60% similar   Potential Duplicate   (the merchant may raise this on the page's settings)
 *   otherwise       Unique
 */

const SHINGLE_SIZE = 5;
const SKETCH_SIZE = 24;
const HIGHLY_TEMPLATED_MIN = 0.9;
/** Documents shorter than this have too few shingles for similarity to mean anything. */
const MIN_WORDS_FOR_COMPARISON = 20;
/** Up to this many documents sharing a shingle are all compared with each other. */
const ALL_PAIRS_BUCKET = 50;
/** In a larger bucket, how many following documents each one is compared with. */
const NEIGHBOURS = 10;

const UNIQUE = 'Unique';
const POTENTIAL_DUPLICATE = 'Potential Duplicate';
const HIGHLY_TEMPLATED = 'Highly Templated';

/** FNV-1a — small, fast, deterministic. No crypto strength needed for bucketing. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value >>> 0;
}

/** The k smallest shingle hashes, ascending. Deterministic for identical input. */
function sketchOf(words: string[]): number[] {
  const hashes = new Set<number>();
  for (let i = 0; i + SHINGLE_SIZE <= words.length; i += 1) {
    hashes.add(hash(words.slice(i, i + SHINGLE_SIZE).join(' ')));
  }
  return [...hashes].sort((a, b) => a - b).slice(0, SKETCH_SIZE);
}

/** Jaccard similarity of two ascending lists of distinct numbers, by walking both once. */
function jaccard(a: number[], b: number[]): number {
  let i = 0;
  let j = 0;
  let intersection = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      intersection += 1;
      i += 1;
      j += 1;
    } else if (a[i]! < b[j]!) i += 1;
    else j += 1;
  }
  const union = a.length + b.length - intersection;
  return union === 0 ? 0 : intersection / union;
}

function bySketch(a: number[], b: number[]): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

interface Match {
  similarity: number;
  /** Index of the closest other document, or null when nothing was close enough to be compared. */
  other: number | null;
}

/** Each document's closest match among the rest. */
function closestMatches(sketches: number[][]): Match[] {
  const matches: Match[] = sketches.map(() => ({ similarity: 0, other: null }));

  // Documents with one sketch between them: 1,000 products sharing a description are one entry here.
  const copies = new Map<string, number[]>();
  sketches.forEach((sketch, index) => {
    const key = sketch.join(',');
    const group = copies.get(key);
    if (group) group.push(index);
    else copies.set(key, [index]);
  });
  const groups = [...copies.values()].sort((a, b) => bySketch(sketches[a[0]!]!, sketches[b[0]!]!));
  const distinct = groups.map((group) => sketches[group[0]!]!);

  const buckets = new Map<number, number[]>();
  /** For each distinct sketch, the buckets it is in and where in each. */
  const memberships = distinct.map((sketch, index) => sketch.map((value) => {
    let bucket = buckets.get(value);
    if (!bucket) buckets.set(value, (bucket = []));
    bucket.push(index);
    return { bucket, at: bucket.length - 1 };
  }));

  const best = distinct.map((): Match => ({ similarity: 0, other: null }));
  /** The last document each one was compared with, so a pair sharing many shingles is compared once. */
  const comparedWith = new Int32Array(distinct.length).fill(-1);
  memberships.forEach((membership, a) => {
    for (const { bucket, at } of membership) {
      const end = bucket.length <= ALL_PAIRS_BUCKET ? bucket.length : Math.min(bucket.length, at + 1 + NEIGHBOURS);
      for (let position = at + 1; position < end; position += 1) {
        const b = bucket[position]!;
        if (comparedWith[b] === a) continue;
        comparedWith[b] = a;
        const similarity = jaccard(distinct[a]!, distinct[b]!);
        if (similarity > best[a]!.similarity) best[a] = { similarity, other: b };
        if (similarity > best[b]!.similarity) best[b] = { similarity, other: a };
      }
    }
  });

  groups.forEach((group, index) => {
    const { similarity, other } = best[index]!;
    for (const doc of group) {
      matches[doc] = group.length > 1
        ? { similarity: 1, other: doc === group[0] ? group[1]! : group[0]! }
        : { similarity, other: other === null ? null : groups[other]![0]! };
    }
  });
  return matches;
}

export const dupTemplatedCheck: AuditCheck = {
  id: 'content.dup-templated',
  pillar: 'content',
  subPillar: 'dup-templated',

  execute(snapshot: StoreSnapshot): SubPillarResult {
    if (!snapshot.coverage.products) {
      return unavailableResult('dup-templated', 'Rankvora AI could not read products from this store, so duplicate copy could not be checked.');
    }

    const docs = snapshot.products
      .map((product) => {
        const words = comparableTokens(htmlToText(product.bodyHtml));
        return { id: `product:${product.id}`, title: product.title, url: product.url, words };
      })
      .filter((doc) => doc.words.length >= MIN_WORDS_FOR_COMPARISON);

    if (docs.length < 2) {
      return unavailableResult(
        'dup-templated',
        `Fewer than two products have at least ${MIN_WORDS_FOR_COMPARISON} words of description, so there is nothing to compare.`,
      );
    }

    const matches = closestMatches(docs.map((doc) => sketchOf(doc.words)));
    const potentialMin = snapshot.settings?.duplicateThreshold ?? DEFAULT_CHECK_SETTINGS.duplicateThreshold;

    const counts: Record<string, number> = { [UNIQUE]: 0, [POTENTIAL_DUPLICATE]: 0, [HIGHLY_TEMPLATED]: 0 };
    const rows: SubPillarEvidenceRow[] = [];

    docs.forEach((doc, index) => {
      const { similarity, other: matchIndex } = matches[index]!;
      const status = similarity >= HIGHLY_TEMPLATED_MIN ? HIGHLY_TEMPLATED
        : similarity >= potentialMin ? POTENTIAL_DUPLICATE
        : UNIQUE;
      counts[status] += 1;

      rows.push({
        id: doc.id,
        status,
        facet: status,
        cells: {
          page: doc.title,
          similarity: Math.round(similarity * 100),
          pattern: matchIndex !== null ? `Closest match: ${docs[matchIndex]!.title}` : 'No close match',
          recommendation: status === UNIQUE ? '—' : 'Rewrite the shared sections so this product describes only itself.',
        },
        current: {
          label: 'Closest match',
          value: matchIndex !== null ? docs[matchIndex]!.title : 'None',
          meta: `${Math.round(similarity * 100)}% similar`,
        },
      });
    });

    const analyzed = docs.length;
    const healthy = counts[UNIQUE];
    const findings: SubPillarFindingResult[] = [];
    const lift = (n: number) => Math.round((n / analyzed) * 100);

    if (counts[HIGHLY_TEMPLATED] > 0) {
      findings.push({
        title: 'Product descriptions that are near-identical',
        severity: 'high',
        affectedCount: counts[HIGHLY_TEMPLATED],
        affectedLabel: 'products',
        scoreLift: lift(counts[HIGHLY_TEMPLATED]),
        resolutionType: 'content',
        problem: `${formatCount(counts[HIGHLY_TEMPLATED])} products share at least ${Math.round(HIGHLY_TEMPLATED_MIN * 100)}% of their description with another product.`,
        why: 'Interchangeable copy gives search engines no basis to prefer one page over another, so they typically index a single representative and drop the rest from results.',
        recommendation: 'Replace the shared boilerplate with copy specific to each product — what differs, and who each one is for.',
        evidence: [`${formatCount(counts[HIGHLY_TEMPLATED])} of ${formatCount(analyzed)} descriptions exceed ${Math.round(HIGHLY_TEMPLATED_MIN * 100)}% similarity to their nearest neighbour.`],
        details: { issueType: HIGHLY_TEMPLATED },
      });
    }

    if (counts[POTENTIAL_DUPLICATE] > 0) {
      findings.push({
        title: 'Product descriptions built from a shared template',
        severity: 'medium',
        affectedCount: counts[POTENTIAL_DUPLICATE],
        affectedLabel: 'products',
        scoreLift: lift(counts[POTENTIAL_DUPLICATE]),
        resolutionType: 'content',
        problem: `${formatCount(counts[POTENTIAL_DUPLICATE])} products are ${Math.round(potentialMin * 100)}-${Math.round(HIGHLY_TEMPLATED_MIN * 100)}% similar to another product.`,
        why: 'Heavy templating leaves only a few distinguishing words per page, which weakens each page’s ability to answer a specific query.',
        recommendation: 'Keep the template for structure, but make the substantive paragraphs unique.',
        evidence: [`${formatCount(counts[POTENTIAL_DUPLICATE])} of ${formatCount(analyzed)} descriptions fall in the templated band.`],
        details: { issueType: POTENTIAL_DUPLICATE },
      });
    }

    return {
      subPillar: 'dup-templated',
      status: 'ok',
      score: scoreSubPillar(analyzed, healthy, findings),
      analyzedCount: analyzed,
      healthyCount: healthy,
      details: {
        status: 'ok',
        summary: `${formatCount(healthy)} of ${formatCount(analyzed)} comparable descriptions are distinct from every other product. Similarity is approximate (shingle sketches): reported matches are real, but very similar pairs can be missed. Products under ${MIN_WORDS_FOR_COMPARISON} words are excluded.${potentialMin === DEFAULT_CHECK_SETTINGS.duplicateThreshold ? '' : ` Duplicates are reported from ${Math.round(potentialMin * 100)}% similarity, the threshold set on this page.`}`,
        healthChip: `${((healthy / analyzed) * 100).toFixed(1)}% healthy`,
        contextLabel: 'Compared',
        contextValue: `${formatCount(analyzed)} products`,
        healthyStatus: UNIQUE,
        evidenceRows: takeEvidenceSample(rows, UNIQUE),
      },
      findings,
    };
  },
};
