import { describe, expect, it } from 'vitest';
import { notificationTarget, safeAppPath, visibleMessage } from './notifications.repository';

describe('where a notification leads', () => {
  // Every shape the backend writes (NOTIFICATION_LINKS in notification.service.ts).
  it.each(['/', '/integrations', '/reports', '/reports?audit=214', '/seo', '/content', '/speed', '/ai-discovery', '/fix-center?severity=critical'])(
    'follows %s',
    (link) => {
      expect(notificationTarget({ type: 'analysis_complete', link })).toBe(link);
    },
  );

  it.each(['//evil.example/x', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/\t/evil.example', 'reports'])(
    'never follows %j, and falls back to the page for that kind of notice',
    (link) => {
      expect(safeAppPath(link)).toBeNull();
      expect(notificationTarget({ type: 'integration_alert', link })).toBe('/integrations');
    },
  );

  it('falls back when the app has no such page, including a hidden pillar’s', () => {
    expect(notificationTarget({ type: 'score_change', link: '/cro' })).toBe('/reports');
    expect(notificationTarget({ type: 'analysis_complete', link: '/settings' })).toBe('/reports');
    expect(notificationTarget({ type: 'critical_issue', link: '/notifications' })).toBe('/');
    expect(notificationTarget({ type: 'weekly_summary', link: '/reports/extra' })).toBe('/reports');
    expect(notificationTarget({ type: 'weekly_summary', link: null })).toBe('/reports');
  });

  it('has nowhere to send a kind it does not know and that carries no link', () => {
    expect(notificationTarget({ type: 'product_update', link: null })).toBeNull();
  });
});

describe('visibleMessage', () => {
  it('leaves out the sentence about a hidden pillar and nothing else', () => {
    expect(visibleMessage('2 audits ran this week. CRO moved the most, from 40 to 52. 3 issues are open.'))
      .toBe('2 audits ran this week. 3 issues are open.');
    expect(visibleMessage('SEO moved the most, from 40 to 52.')).toBe('SEO moved the most, from 40 to 52.');
  });
});
