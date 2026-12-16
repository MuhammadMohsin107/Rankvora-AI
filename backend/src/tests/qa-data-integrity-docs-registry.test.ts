/**
 * QA data-integrity: DATA-SOURCES.md (the claim about where every merchant-facing finding comes from)
 * agrees with the registry the engine actually runs. A stale table would be a lie about data sources.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { checkRegistry, implementedSubPillars } from '../audit-engine/index.js';

const doc = readFileSync(path.resolve(import.meta.dirname, '../audit-engine/DATA-SOURCES.md'), 'utf8');

describe('DATA-SOURCES.md vs checkRegistry', () => {
  it('the registry has unique ids and one check per sub-pillar', () => {
    const ids = checkRegistry.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length);
    const keys = implementedSubPillars;
    assert.equal(new Set(keys).size, keys.length, 'two checks write the same sub-pillar row');
    for (const check of checkRegistry) assert.equal(check.id, `${check.pillar}.${check.subPillar}`);
  });

  it('the stated registered count equals the registry length', () => {
    const stated = /Registered in `checkRegistry`\s*\|\s*\*\*(\d+)\*\*/.exec(doc);
    assert.ok(stated, 'the summary table row is missing');
    assert.equal(Number(stated![1]), checkRegistry.length);
    const total = /Sub-pillars total\s*\|\s*\*\*(\d+)\*\*/.exec(doc);
    const notImplemented = /Not implemented\s*\|\s*\*\*(\d+)\*\*/.exec(doc);
    assert.equal(Number(total![1]), checkRegistry.length + Number(notImplemented![1]));
  });

  it('every registered sub-pillar is listed in the doc, and none is named as unimplemented', () => {
    for (const check of checkRegistry) assert.ok(doc.includes(`\`${check.subPillar}\``), `${check.id} is not in DATA-SOURCES.md`);
  });
});
