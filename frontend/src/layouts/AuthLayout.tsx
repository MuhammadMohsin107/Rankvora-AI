import type { ReactNode } from 'react';
import RankvoraLogo from '../components/auth/RankvoraLogo';

interface AuthLayoutProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Signed-out shell built with Polaris Web Components so standalone sign-in / store selection shares
 * the same visual language as the rest of Rankvora AI.
 */
export default function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <div
      className="rv-app"
      style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#f1f1f1' }}
    >
      <div style={{ width: '100%', maxWidth: 480 }}>
        <s-stack direction="block" gap="large">
          <div>
            <RankvoraLogo />
          </div>
          <s-section heading={title}>
            <s-stack direction="block" gap="base">
              {subtitle && <s-text color="subdued">{subtitle}</s-text>}
              {children}
              {footer && (
                <s-box paddingBlockStart="base" borderWidth="base" borderColor="subdued">
                  <s-text color="subdued">{footer}</s-text>
                </s-box>
              )}
            </s-stack>
          </s-section>
        </s-stack>
      </div>
    </div>
  );
}
