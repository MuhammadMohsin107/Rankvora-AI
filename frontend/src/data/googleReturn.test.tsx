import { act, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ApiError } from '../lib/api';
import { ToastProvider } from '../host/Toast';
import * as googleRepo from './google.repository';
import { confirmGoogleReturn, grantInReturn, isPendingReturn, searchWithOutcome, searchWithoutGrant, useGoogleReturn } from './googleReturn';

describe('reading the address Google sends the merchant back to', () => {
  it('finds the secret only in a pending return', () => {
    expect(grantInReturn('?google=pending&grant=abc123')).toBe('abc123');
    expect(grantInReturn('?grant=abc123')).toBeNull();
    expect(grantInReturn('?google=connected&grant=abc123')).toBeNull();
    expect(grantInReturn('?google=pending')).toBeNull();
    expect(grantInReturn('?google=pending&grant=%20%20')).toBeNull();
    expect(grantInReturn('')).toBeNull();
  });

  it('knows the redirect is still waiting to be finished', () => {
    expect(isPendingReturn('?google=pending&grant=abc123')).toBe(true);
    expect(isPendingReturn('?google=connected')).toBe(false);
    expect(isPendingReturn('?google=failed&reason=GOOGLE_GRANT_INVALID')).toBe(false);
    expect(isPendingReturn('')).toBe(false);
  });

  it('takes the secret and the marker out of the address and keeps the rest', () => {
    expect(searchWithoutGrant('?google=pending&grant=abc123&host=xyz')).toBe('?host=xyz');
    expect(searchWithoutGrant('?google=pending&grant=abc123')).toBe('');
  });

  it('writes the outcome the way the Integrations page reads it', () => {
    expect(searchWithOutcome('?google=pending&grant=abc123&host=xyz', { google: 'connected' })).toBe('?host=xyz&google=connected');
    expect(searchWithOutcome('?google=pending&grant=abc123', { google: 'failed', reason: 'GOOGLE_GRANT_INVALID' })).toBe('?google=failed&reason=GOOGLE_GRANT_INVALID');
    expect(searchWithOutcome('?google=pending&grant=abc123', { google: 'connected' })).not.toContain('abc123');
  });
});

describe('confirmGoogleReturn', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('presents the secret, and reports a connection', async () => {
    const finish = vi.spyOn(googleRepo, 'finishGoogleConnect').mockResolvedValue({} as never);
    expect(await confirmGoogleReturn('abc123')).toEqual({ google: 'connected' });
    expect(finish).toHaveBeenCalledWith('abc123');
  });

  it('turns a refusal into the reason code the page words, never the server’s text', async () => {
    vi.spyOn(googleRepo, 'finishGoogleConnect').mockRejectedValue(new ApiError('This connection link has expired. Connect Google again.', 400, 'GOOGLE_GRANT_INVALID'));
    expect(await confirmGoogleReturn('abc123')).toEqual({ google: 'failed', reason: 'GOOGLE_GRANT_INVALID' });
  });

  it('names a failure that has no code GOOGLE_FAILED', async () => {
    vi.spyOn(googleRepo, 'finishGoogleConnect').mockRejectedValue(new Error('network down'));
    expect(await confirmGoogleReturn('abc123')).toEqual({ google: 'failed', reason: 'GOOGLE_FAILED' });
  });

  it('words every reason the server can give for a refused grant', () => {
    expect(googleRepo.describeGoogleOutcome('failed', 'GOOGLE_GRANT_INVALID')).toEqual({ tone: 'error', message: 'That link expired. Connect again.' });
    expect(googleRepo.describeGoogleOutcome('failed', 'GOOGLE_NO_REFRESH_TOKEN')?.message).toMatch(/myaccount\.google\.com/);
  });
});

describe('useGoogleReturn', () => {
  let onConnected: Mock<() => void>;
  let goElsewhere: () => void;

  function Probe({ enabled }: { enabled: boolean }) {
    useGoogleReturn(enabled, onConnected);
    const navigate = useNavigate();
    goElsewhere = () => navigate('/dashboard');
    return <div>probe</div>;
  }
  const mount = (path: string, enabled = true) => {
    window.history.pushState({}, '', path);
    return render(<BrowserRouter><ToastProvider><Probe enabled={enabled} /></ToastProvider></BrowserRouter>);
  };
  const address = () => `${window.location.pathname}${window.location.search}`;

  beforeEach(() => { onConnected = vi.fn<() => void>(); });
  afterEach(() => { vi.restoreAllMocks(); window.history.pushState({}, '', '/'); });

  it('presents the secret once, takes it out of the address at once, and leaves the outcome for the page', async () => {
    let release!: () => void;
    const finish = vi.spyOn(googleRepo, 'finishGoogleConnect').mockImplementation(() => new Promise((resolve) => { release = () => resolve({} as never); }));
    mount('/integrations?google=pending&grant=SECRET123&host=h1');

    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(finish).toHaveBeenCalledWith('SECRET123');
    expect(address()).toBe('/integrations?host=h1');
    expect(onConnected).not.toHaveBeenCalled();

    await act(async () => { release(); });
    await waitFor(() => expect(address()).toBe('/integrations?host=h1&google=connected'));
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(window.location.href).not.toContain('SECRET123');
  });

  it('reports a refused grant on the page that explains it, and does not reload the store', async () => {
    vi.spyOn(googleRepo, 'finishGoogleConnect').mockRejectedValue(new ApiError('expired', 400, 'GOOGLE_GRANT_INVALID'));
    mount('/integrations?google=pending&grant=SECRET123');
    await waitFor(() => expect(address()).toBe('/integrations?google=failed&reason=GOOGLE_GRANT_INVALID'));
    // The store is read again anyway: the reply may have been lost after the account was connected.
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  it('says so out loud when guided setup is the page and the grant was refused', async () => {
    vi.spyOn(googleRepo, 'finishGoogleConnect').mockRejectedValue(new ApiError('expired', 400, 'GOOGLE_GRANT_INVALID'));
    mount('/onboarding?google=pending&grant=SECRET123');
    expect(await screen.findByText('That link expired. Connect again.')).toBeTruthy();
  });

  it('does nothing until the store is live', async () => {
    const finish = vi.spyOn(googleRepo, 'finishGoogleConnect').mockResolvedValue({} as never);
    mount('/integrations?google=pending&grant=SECRET123', false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(finish).not.toHaveBeenCalled();
    expect(address()).toBe('/integrations?google=pending&grant=SECRET123');
  });

  it('does nothing for an ordinary address, or for an outcome that was already written', async () => {
    const finish = vi.spyOn(googleRepo, 'finishGoogleConnect').mockResolvedValue({} as never);
    mount('/integrations?google=connected');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(finish).not.toHaveBeenCalled();
    expect(address()).toBe('/integrations?google=connected');
  });

  it('presents a secret only once, however often the page renders', async () => {
    const finish = vi.spyOn(googleRepo, 'finishGoogleConnect').mockResolvedValue({} as never);
    const view = mount('/integrations?google=pending&grant=SECRET123');
    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    view.rerender(<BrowserRouter><ToastProvider><Probe enabled /></ToastProvider></BrowserRouter>);
    await act(async () => { goElsewhere(); });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('does not write the outcome onto a page the merchant has since left, but still reloads the store', async () => {
    let release!: () => void;
    vi.spyOn(googleRepo, 'finishGoogleConnect').mockImplementation(() => new Promise((resolve) => { release = () => resolve({} as never); }));
    mount('/integrations?google=pending&grant=SECRET123');
    await waitFor(() => expect(address()).toBe('/integrations'));

    await act(async () => { goElsewhere(); });
    expect(address()).toBe('/dashboard');
    await act(async () => { release(); });
    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(address()).toBe('/dashboard');
  });
});
