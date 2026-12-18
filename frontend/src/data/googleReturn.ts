import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { useOptionalToast } from '../host/Toast';
import { describeGoogleOutcome, finishGoogleConnect } from './google.repository';

/**
 * ─── Coming back from Google ─────────────────────────────────────────
 *
 * Google sends the merchant's browser back to the app with `?google=pending&grant=<secret>`. The secret exists only in
 * that redirect, and presenting it from this signed-in session is what connects the account: it proves the person who
 * approved at Google is the merchant whose store this is, and not somebody who was sent another merchant's consent link
 * (see services/google-oauth.service.ts). So the app has to finish the trip, whichever page the merchant lands on.
 *
 * What it leaves in the address afterwards is what the Integrations page already reads: `google=connected`, or
 * `google=failed&reason=<code>`.
 */

/** The secret in the address, when the address is the redirect back from Google. */
export function grantInReturn(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get('google') !== 'pending') return null;
  const grant = params.get('grant')?.trim();
  return grant ? grant : null;
}

/**
 * True while the address is the redirect back from Google and the secret has not been presented yet. The page that
 * reads `google=connected|failed` must leave the address alone until then: if it removed `google` first, the app
 * would never find the secret and the connection would silently never finish.
 */
export function isPendingReturn(search: string): boolean {
  return new URLSearchParams(search).get('google') === 'pending';
}

/** The address without the secret or the marker, so a reload does not send it again and the history does not keep it. */
export function searchWithoutGrant(search: string): string {
  const params = new URLSearchParams(search);
  params.delete('google');
  params.delete('grant');
  const text = params.toString();
  return text ? `?${text}` : '';
}

export type GoogleReturnOutcome = { google: 'connected' } | { google: 'failed'; reason: string };

/** The address with the outcome written the way the Integrations page reads it. */
export function searchWithOutcome(search: string, outcome: GoogleReturnOutcome): string {
  const params = new URLSearchParams(searchWithoutGrant(search));
  params.set('google', outcome.google);
  if (outcome.google === 'failed') params.set('reason', outcome.reason);
  return `?${params.toString()}`;
}

/** Presents the secret to the server. Never throws: what went wrong becomes the reason code the page words. */
export async function confirmGoogleReturn(grant: string): Promise<GoogleReturnOutcome> {
  try {
    await finishGoogleConnect(grant);
    return { google: 'connected' };
  } catch (error) {
    return { google: 'failed', reason: error instanceof ApiError && error.code ? error.code : 'GOOGLE_FAILED' };
  }
}

/**
 * Finishes the connection when the address is the redirect back from Google. Runs once per secret.
 *
 * `onConnected` is for the store's data to be read again, so the Google cards show the new connection.
 */
export function useGoogleReturn(enabled: boolean, onConnected: () => void): void {
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useOptionalToast();
  const handled = useRef(false);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    if (!enabled || handled.current) return;
    // The address as it is NOW: a redirect to another page (the first-analysis gate) may already have replaced it.
    const grant = grantInReturn(window.location.search);
    if (!grant) return;
    handled.current = true;

    const page = window.location.pathname;
    const hash = window.location.hash;
    navigate({ pathname: page, search: searchWithoutGrant(window.location.search), hash }, { replace: true });

    void confirmGoogleReturn(grant).then((outcome) => {
      const stillThere = window.location.pathname === page;
      if (stillThere) navigate({ pathname: page, search: searchWithOutcome(window.location.search, outcome), hash: window.location.hash }, { replace: true });
      // Read the store again whatever the answer was: when the reply is lost (a dropped connection) the account may
      // well have been connected, and the cards must not keep showing the old state until a reload.
      onConnectedRef.current();
      // Integrations explains the outcome itself; anywhere else (guided setup) a failure must not go unsaid.
      if (outcome.google === 'failed' && !page.startsWith('/integrations')) {
        const said = describeGoogleOutcome('failed', outcome.reason);
        if (said) toastRef.current?.(said.message, { error: true, force: true });
      }
    });
    // Re-evaluated when the address changes, because the first render can be before the redirect has settled.
  }, [enabled, location.key, navigate]);
}
