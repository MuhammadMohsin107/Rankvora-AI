import { AlertCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { describeOpenFailure } from '../../data/auth.repository';
import Button from '../../components/polaris/Button';

/**
 * What the merchant sees when the app could not open inside their Shopify admin.
 *
 * It stands where the sign-in page would, and deliberately offers none: there is no form to fill in
 * and nothing to approve — the shop is identified by Shopify itself — so the useful things are the
 * reason, in words the merchant can act on, and a way to try again. The reason is the server's code
 * (kept by AuthContext as `openFailure`), never raw text.
 */
export default function EmbeddedUnavailable() {
  const { openFailure } = useAuth();

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-50 px-4" role="alert">
      <div className="w-full max-w-md rounded-xl border border-surface-200 bg-surface-0 shadow-[0_1px_2px_var(--c-shadow-sm)] p-5 text-center">
        <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-critical-50 text-critical-700">
          <AlertCircle size={20} aria-hidden="true" />
        </span>
        <h1 className="mt-3 text-[13px] font-semibold text-surface-950">Rankvora AI could not open</h1>
        <p className="mt-1 text-[12px] leading-relaxed text-surface-600">{describeOpenFailure(openFailure)}</p>
        <div className="mt-3">
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      </div>
    </div>
  );
}
