import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PageSkeleton, skeletonVariant, type SkeletonVariant } from './Skeleton';

describe('loading skeletons', () => {
  it.each<[string, SkeletonVariant]>([
    ['/', 'dashboard'], ['/dashboard', 'dashboard'], ['/dashboard/scores', 'detail'],
    ['/seo', 'pillar'], ['/seo/title-tags', 'area'], ['/seo/url/products/x', 'detail'],
    ['/speed', 'speed'], ['/speed/theme-weight', 'area'],
    ['/content', 'content'], ['/content/products', 'table'], ['/content/products/1', 'detail'], ['/content/history', 'table'],
    ['/ai', 'ai'], ['/ai/crawlers', 'area'], ['/ai/prompts/1', 'detail'],
    ['/keywords/tracker', 'table'], ['/studio', 'table'], ['/studio/articles/1', 'detail'],
    ['/integrations/ga4', 'cards'], ['/billing', 'cards'], ['/support', 'cards'],
    ['/onboarding', 'form'], ['/audit-store', 'form'], ['/issue/abc', 'detail'], ['/area/schema', 'area'],
  ])('%s has the %s layout', (path, variant) => {
    expect(skeletonVariant(path)).toBe(variant);
  });

  it.each<SkeletonVariant>(['dashboard', 'pillar', 'speed', 'content', 'ai', 'area', 'table', 'detail', 'cards', 'form'])(
    'draws the %s layout and tells screen readers what is loading', (variant) => {
      render(<PageSkeleton variant={variant} label="Loading store data" />);
      expect(screen.getByRole('status').textContent).toBe('Loading store data…');
      expect(screen.getByRole('status').querySelectorAll('.rv-skel').length).toBeGreaterThan(3);
    });
});
