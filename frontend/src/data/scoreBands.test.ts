import { describe, expect, it } from 'vitest';
import { SCORE_BANDS, scoreToStatus } from './pillarMeta';
import { SCORE_TARGET, statusFromScore as dashboardStatus } from '../components/dashboard/scoreTone';
import { statusFromScore as subPillarLabel } from '../components/seo/subpillar/tone';

const scores = Array.from({ length: 101 }, (_, score) => score);

describe('score bands', () => {
  it('draws the line at 90, 75 and 50', () => {
    expect([49, 50, 74, 75, 89, 90].map((score) => scoreToStatus(score).statusLabel))
      .toEqual(['Critical', 'Needs Work', 'Needs Work', 'Good', 'Good', 'Excellent']);
    expect(SCORE_TARGET).toBe(SCORE_BANDS.excellent);
  });

  it('calls every score the same thing wherever it is named', () => {
    for (const score of scores) {
      const { status, statusLabel } = scoreToStatus(score);
      expect(subPillarLabel(score), `label for ${score}`).toBe(statusLabel);
      expect(dashboardStatus(score), `status for ${score}`).toBe(status);
    }
  });
});
