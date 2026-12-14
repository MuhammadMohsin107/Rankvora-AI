import { useEffect, useState, type KeyboardEvent } from 'react';
import AuthLayout from '../../layouts/AuthLayout';
import { ApiError } from '../../lib/api';
import { openStoreOnShopify } from '../../data/shopify.repository';

/** Answers worth showing as the server wrote them: they are plain-language and about what was typed. */
const SHOWN_AS_SENT = new Set(['SHOPIFY_SHOP_INVALID', 'RATE_LIMITED']);

function describeFailure(error: unknown): string {
  if (error instanceof ApiError && error.code && SHOWN_AS_SENT.has(error.code)) return error.message;
  return 'Could not reach Shopify. Please try again.';
}

export default function OpenFromShopify() {
  const [shop, setShop] = useState(() => new URLSearchParams(window.location.search).get('shop') ?? '');
  const [error, setError] = useState<string | undefined>();
  const [going, setGoing] = useState(false);

  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setGoing(false);
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  async function submit() {
    if (going) return;
    if (!shop.trim()) {
      setError('Enter your store’s Shopify address, for example my-store.myshopify.com.');
      return;
    }
    setError(undefined);
    setGoing(true);
    try {
      await openStoreOnShopify(shop);
    } catch (failure) {
      setError(describeFailure(failure));
      setGoing(false);
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <AuthLayout
      title="Open Rankvora AI"
      subtitle="Enter your Shopify store address to continue."
    >
      <div onKeyDown={onKeyDown}>
        <s-stack direction="block" gap="base">
          <s-text-field
            id="shop-domain"
            label="Store address"
            value={shop}
            placeholder="my-store.myshopify.com"
            error={error}
            disabled={going}
            onInput={(e) => {
              setShop(e.currentTarget.value);
              setError(undefined);
            }}
          />

          {going && (
            <s-banner tone="info">Taking you to Shopify…</s-banner>
          )}

          <s-button variant="primary" disabled={going} loading={going} onClick={() => void submit()}>
            Continue
          </s-button>
        </s-stack>
      </div>
    </AuthLayout>
  );
}
