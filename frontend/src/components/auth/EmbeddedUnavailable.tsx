import { useAuth } from '../../context/AuthContext';
import { describeOpenFailure } from '../../data/auth.repository';

/**
 * Shown inside the Shopify admin when the app could not open.
 * The copy comes from describeOpenFailure, which maps the backend's error code into merchant words.
 */
export default function EmbeddedUnavailable() {
  const { openFailure } = useAuth();

  return (
    <div
      className="rv-app"
      role="alert"
      style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, background: '#f1f1f1' }}
    >
      <div style={{ width: '100%', maxWidth: 460 }}>
        <s-section heading="Rankvora AI could not open">
          <s-stack direction="block" gap="base">
            <s-banner tone="critical" heading="Shopify session unavailable">
              <s-paragraph>{describeOpenFailure(openFailure)}</s-paragraph>
            </s-banner>
            <s-button variant="secondary" onClick={() => window.location.reload()}>
              Try again
            </s-button>
          </s-stack>
        </s-section>
      </div>
    </div>
  );
}
