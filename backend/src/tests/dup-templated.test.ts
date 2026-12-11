// ─── Duplicate copy: every script, and any number of copies (npm test) ──

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dupTemplatedCheck } from '../audit-engine/checks/content/dup-templated.js';
import { comparableTokens, contentFingerprint } from '../audit-engine/checks/shared/html.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { SubPillarResult } from '../audit-engine/types.js';

function run(bodies: string[]): SubPillarResult {
  return dupTemplatedCheck.execute({
    coverage: { products: true },
    products: bodies.map((bodyHtml, index) => ({ id: String(index), title: `P${index}`, url: `/products/${index}`, bodyHtml })),
  } as unknown as StoreSnapshot) as SubPillarResult;
}

const statuses = (result: SubPillarResult) => {
  const counts: Record<string, number> = {};
  for (const row of result.details.evidenceRows!) counts[row.status] = (counts[row.status] ?? 0) + 1;
  return counts;
};

/** `count` words nothing else in the test uses. */
const words = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}w${index}`).join(' ');

const BLURB = words('blurb', 60);

describe('content/dup-templated · many identical descriptions', () => {
  for (const copies of [2, 51, 300]) {
    it(`calls all ${copies} copies of one description highly templated`, () => {
      const result = run(Array.from({ length: copies }, () => BLURB));
      assert.deepEqual(statuses(result), { 'Highly Templated': Math.min(copies, result.details.evidenceRows!.length) });
      assert.equal(result.healthyCount, 0);
      assert.equal(result.findings[0]!.affectedCount, copies);
      const first = result.details.evidenceRows![0]!;
      assert.equal(first.cells.similarity, 100);
      assert.match(String(first.cells.pattern), /^Closest match: P\d+$/);
      assert.notEqual(first.cells.pattern, `Closest match: ${first.cells.page}`, 'a product is not its own match');
    });
  }

  it('finds near-copies that differ in a few words even when hundreds share them', () => {
    const result = run(Array.from({ length: 400 }, (_, index) => `${BLURB} item number ${index}`));
    assert.equal(result.healthyCount, 0, 'every one of them is a near-copy of the others');
    assert.equal(result.analyzedCount, 400);
  });

  it('leaves distinct descriptions unique beside the copies', () => {
    const result = run([...Array.from({ length: 60 }, () => BLURB), words('alpha', 40), words('beta', 40)]);
    assert.equal(result.healthyCount, 2);
  });

  it('stays quick when thousands of products share a blurb', () => {
    const bodies = Array.from({ length: 6000 }, (_, index) => `${words(`own${index}x`, 30)} ${words('ship', 20)}`);
    const started = Date.now();
    const result = run(bodies);
    assert.equal(result.analyzedCount, 6000);
    assert.equal(result.healthyCount, 6000, 'a shared blurb under half the text is not duplication');
    assert.ok(Date.now() - started < 15_000, `took ${Date.now() - started} ms`);
  });
});

describe('content/dup-templated · every script', () => {
  const japanese = (subject: string) => `この${subject}は手作りの陶器で作られており、毎日の食卓に温かみを添えます。電子レンジと食洗機に対応しています。`;

  it('compares Japanese copy instead of erasing it', () => {
    const other = '軽量で丈夫なアウトドア用のバックパックです。雨に強い素材を使い、長い旅でも肩が疲れにくい設計にしました。';
    const result = run([japanese('カップ'), japanese('カップ'), other]);
    assert.equal(result.analyzedCount, 3);
    assert.deepEqual(statuses(result), { 'Highly Templated': 2, Unique: 1 });
  });

  it('keeps accented, Cyrillic, Arabic and Hindi words whole', () => {
    assert.deepEqual(comparableTokens('Café crème, déjà-vu!'), ['café', 'crème', 'déjà', 'vu']);
    assert.deepEqual(comparableTokens('Кружка ручной работы'), ['кружка', 'ручной', 'работы']);
    assert.deepEqual(comparableTokens('كوب مصنوع يدويًا'), ['كوب', 'مصنوع', 'يدويًا']);
    assert.deepEqual(comparableTokens('हाथ से बना कप'), ['हाथ', 'से', 'बना', 'कप']);
    assert.deepEqual(comparableTokens('手作りcup'), ['手', '作', 'り', 'cup']);
  });

  it('gives different non-Latin descriptions different fingerprints', () => {
    assert.notEqual(contentFingerprint('<p>手作りのカップ</p>'), contentFingerprint('<p>軽量なバックパック</p>'));
    assert.notEqual(contentFingerprint('<p>Кружка</p>'), '');
    // Latin text is normalised exactly as before.
    assert.equal(contentFingerprint('<p>Soft, warm &amp; light!</p>'), 'soft warm light');
  });
});
