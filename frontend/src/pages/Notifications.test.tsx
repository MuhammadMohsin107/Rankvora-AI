import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotificationsLink from '../components/notifications/NotificationsLink';
import { ToastProvider } from '../components/Toast';
import type { NotificationRow } from '../data/notifications.repository';
import { api } from '../lib/api';
import Notifications from './Notifications';

// Only the network is stood in for: a small in-memory server answering the same requests, with rows
// that exist for this test only. The page, its repository and its controls are the real code.
vi.mock('../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

let rows: NotificationRow[] = [];
let preferences: Record<string, unknown> = {};

const row = (id: number, over: Partial<NotificationRow> = {}): NotificationRow => ({
  id, storeId: 1, type: 'analysis_complete', title: `Notice ${id}`, message: `Message ${id}`, tone: 'success',
  link: `/reports?audit=${id}`, isRead: false, createdAt: new Date().toISOString(), ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  rows = [
    row(1),
    row(2, { type: 'integration_alert', title: 'Shopify sync failed', tone: 'warning', link: '/integrations', isRead: true }),
    row(3, { title: 'Off-site', type: 'score_change', link: '//evil.example' }),
  ];
  preferences = {
    notifyAnalysisComplete: true, notifyCriticalIssues: true, notifyScoreChanges: true,
    notifyWeeklySummary: true, notifyIntegrationAlerts: true, notifyProductUpdates: false,
  };
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/users/me') return { ...preferences } as never;
    const query = new URLSearchParams(path.split('?')[1]);
    const matching = rows.filter((entry) => (query.get('unread') !== 'true' || !entry.isRead)
      && (query.get('category') !== 'connection' || entry.type === 'integration_alert'));
    return {
      items: matching.slice(0, Number(query.get('limit'))),
      unreadCount: rows.filter((entry) => !entry.isRead).length,
      total: rows.length,
      matching: matching.length,
    } as never;
  });
  vi.mocked(api.patch).mockImplementation(async (path: string) => {
    const one = /^\/notifications\/(\d+)\/read$/.exec(path);
    rows = rows.map((entry) => (!one || entry.id === Number(one[1]) ? { ...entry, isRead: true } : entry));
    return {} as never;
  });
  vi.mocked(api.delete).mockImplementation(async (path: string) => {
    rows = path === '/notifications/read'
      ? rows.filter((entry) => !entry.isRead)
      : rows.filter((entry) => path !== `/notifications/${entry.id}`);
    return {} as never;
  });
  vi.mocked(api.put).mockImplementation(async (_path: string, body: unknown) => {
    preferences = { ...preferences, ...(body as object) };
    return { ...preferences } as never;
  });
});

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname}{search}</p>;
}

async function open() {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/notifications']}>
        <Where />
        <Routes>
          <Route path="/notifications" element={<Notifications />} />
          <Route path="*" element={<p>another page</p>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
  await screen.findByRole('list', { name: 'Notifications' });
}

const items = () => within(screen.getByRole('list', { name: 'Notifications' })).queryAllByRole('listitem');
const pageAction = (label: string) => screen.getByText(label, { selector: 's-button' });

describe('the notifications page', () => {
  it('lists the notices with the unread count, hiding pillars the app does not show', async () => {
    await open();
    expect(items()).toHaveLength(3);
    expect(screen.getByText('2 unread of 3')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/notifications?limit=20&exclude=cro');
  });

  it('asks the server for the filter chosen', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: /^Unread/ }));
    await waitFor(() => expect(items()).toHaveLength(2));
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }));
    expect(await screen.findByText('Nothing matches this filter.')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/notifications?limit=20&category=connection&unread=true&exclude=cro');
  });

  it('marks one read, then all', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Mark "Notice 1" as read' }));
    await screen.findByText('1 unread of 3');
    expect(api.patch).toHaveBeenCalledWith('/notifications/1/read');
    expect(await screen.findByText('Marked as read')).toBeInTheDocument();

    await act(async () => { fireEvent.click(pageAction('Mark all as read')); });
    await screen.findByText('0 unread of 3');
    expect(api.patch).toHaveBeenCalledWith('/notifications/read-all');
  });

  it('deletes one only after it is confirmed', async () => {
    await open();
    const remove = screen.getByRole('button', { name: 'Delete "Notice 1"' });
    remove.focus();
    fireEvent.click(remove);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.delete).not.toHaveBeenCalled();
    expect(remove).toHaveFocus();

    fireEvent.click(remove);
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(api.delete).toHaveBeenCalledWith('/notifications/1');
  });

  it('clears the read ones only after it is confirmed', async () => {
    await open();
    fireEvent.click(pageAction('Clear read'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Delete 1 read notification?');
    fireEvent.click(screen.getByRole('button', { name: 'Delete read' }));
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(api.delete).toHaveBeenCalledWith('/notifications/read');
  });

  it('opens what a notice is about and marks it read', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Notice 1' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/reports?audit=1');
    expect(api.patch).toHaveBeenCalledWith('/notifications/1/read');
  });

  it('never follows an off-site link', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Off-site' }));
    expect(screen.getByTestId('where').textContent).toBe('/reports');
  });

  it('says when the list could not be loaded, and tries again', async () => {
    const serve = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === '/users/me') return serve(path);
      throw new Error('The server is unavailable');
    });
    render(<ToastProvider><MemoryRouter><Notifications /></MemoryRouter></ToastProvider>);
    expect(await screen.findByText('The server is unavailable')).toBeInTheDocument();
    expect(screen.queryByText('No notifications yet.')).not.toBeInTheDocument();

    vi.mocked(api.get).mockImplementation(serve);
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByRole('list', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('says so when there is nothing yet', async () => {
    rows = [];
    render(<ToastProvider><MemoryRouter><Notifications /></MemoryRouter></ToastProvider>);
    expect(await screen.findByText('No notifications yet.')).toBeInTheDocument();
  });
});

describe('alert preferences', () => {
  const toggle = (id: string) => document.querySelector(`s-switch#${id}`) as HTMLElement & { checked: boolean };

  const flip = async (id: string, checked: boolean) => {
    await act(async () => {
      toggle(id).checked = checked;
      fireEvent(toggle(id), new Event('change'));
    });
  };

  it('shows the six switches, saves the one changed, and says no email is sent', async () => {
    await open();
    await waitFor(() => expect(document.querySelectorAll('s-switch')).toHaveLength(6));
    expect(screen.getByText(/does not send email/)).toBeInTheDocument();

    await flip('notifyScoreChanges', false);
    expect(api.put).toHaveBeenCalledWith('/users/me', { notifyScoreChanges: false });
    expect(await screen.findByText('Alert preference saved')).toBeInTheDocument();
  });

  it('puts a switch back when it could not be saved', async () => {
    vi.mocked(api.put).mockRejectedValue(new Error('no'));
    await open();
    await waitFor(() => expect(toggle('notifyWeeklySummary')).not.toBeNull());

    await flip('notifyWeeklySummary', false);
    expect(await screen.findByText(/could not be saved/)).toBeInTheDocument();
    expect(toggle('notifyWeeklySummary').hasAttribute('checked') || toggle('notifyWeeklySummary').checked).toBe(true);
  });
});

describe('the unread count in the dashboard header', () => {
  it('shows how many are unread and leads to the list', async () => {
    render(
      <MemoryRouter>
        <Where />
        <NotificationsLink />
      </MemoryRouter>,
    );
    expect(await screen.findByText('2')).toBeInTheDocument();
    const link = document.querySelector('s-button') as HTMLElement;
    expect(link.getAttribute('accessibilitylabel') ?? (link as unknown as { accessibilityLabel: string }).accessibilityLabel).toBe('Notifications, 2 unread');
    fireEvent.click(link);
    expect(screen.getByTestId('where')).toHaveTextContent('/notifications');
  });

  it('still leads there when the count cannot be read', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('down'));
    await act(async () => { render(<MemoryRouter><NotificationsLink /></MemoryRouter>); });
    expect(screen.getByText('Notifications')).toBeInTheDocument();
  });
});
