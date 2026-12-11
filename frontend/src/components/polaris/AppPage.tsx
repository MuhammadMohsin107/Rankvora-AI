import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { isEmbedded } from '../../lib/embedded';
import PageHeader from '../layout/PageHeader';
import Button from './Button';

/**
 * ─── The frame every page sits in ────────────────────────────────────
 *
 * A Polaris `<s-page>` holding the Dashboard's column: one maximum width, one header (title, a line
 * under it, actions at the right) and one gap between cards. So a page that uses this draws NO heading
 * and no outer wrapper of its own — it passes `description` and the actions here and renders its cards.
 *
 * Inside the Shopify admin the heading is also handed to the admin's title bar, as is the "back" link.
 * The Dashboard passes `headingInContent` and draws its own column and header.
 *
 * The column is an `@container`: lay cards out by its width (`@md:`, `@2xl:`, `@4xl:`), not by the
 * window's, because the admin's sidebar takes part of the window.
 */
export interface PageAction {
  label: string;
  onClick: () => void;
  /** Polaris's spinner inside the button. A loading button ignores clicks. */
  loading?: boolean;
  disabled?: boolean;
  /** For a screen reader, when the visible label alone does not say enough. */
  accessibilityLabel?: string;
}

interface AppPageProps {
  heading: string;
  /** The line under the title: what the page is for. */
  description?: ReactNode;
  /** The page draws its own column and header (the Dashboard, a 404 whose card is its heading). */
  headingInContent?: boolean;
  /** The one thing the page is for (Re-analyze). Drawn last, as the filled button. */
  primaryAction?: PageAction;
  secondaryActions?: PageAction[];
  /** Anything else that belongs among the header's actions (a link, a picker). Drawn first. */
  actions?: ReactNode;
  /** The page this one belongs to — a product's page goes back to the products list. */
  back?: { label: string; to: string };
  /**
   * How wide Polaris's page is. "large" (the default) leaves the width to the app's own column;
   * "base" is Polaris's narrower reading width, for a settings-style form.
   */
  inlineSize?: 'small' | 'base' | 'large';
  children: ReactNode;
}

export default function AppPage({
  heading,
  description,
  headingInContent = false,
  primaryAction,
  secondaryActions,
  actions,
  back,
  inlineSize = 'large',
  children,
}: AppPageProps) {
  const navigate = useNavigate();
  const embedded = isEmbedded();
  const hasActions = Boolean(actions || primaryAction || secondaryActions?.length);

  return (
    <s-page heading={embedded ? heading : ''} inlineSize={inlineSize}>
      {/* The admin's title bar follows `href` itself. Outside the admin the header draws the link. */}
      {back && embedded && (
        <s-link
          slot="breadcrumb-actions"
          href={back.to}
          onClick={(event) => {
            event.preventDefault();
            navigate(back.to);
          }}
        >
          {back.label}
        </s-link>
      )}
      {headingInContent ? children : (
        <div className="dashboard-shell @container space-y-3 motion-safe:animate-fade-in">
          <PageHeader
            title={heading}
            description={description}
            back={embedded ? undefined : back}
            actions={hasActions ? (
              <>
                {actions}
                {secondaryActions?.map((action) => (
                  <Button
                    key={action.label}
                    variant="secondary"
                    onClick={action.onClick}
                    loading={action.loading}
                    disabled={action.disabled}
                    accessibilityLabel={action.accessibilityLabel}
                  >
                    {action.label}
                  </Button>
                ))}
                {primaryAction && (
                  <Button
                    variant="primary"
                    onClick={primaryAction.onClick}
                    loading={primaryAction.loading}
                    disabled={primaryAction.disabled}
                    accessibilityLabel={primaryAction.accessibilityLabel}
                  >
                    {primaryAction.label}
                  </Button>
                )}
              </>
            ) : undefined}
          />
          {children}
        </div>
      )}
    </s-page>
  );
}
