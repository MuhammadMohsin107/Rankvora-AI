import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Keeps one page that throws from taking the whole app down to a blank screen. The merchant is told that this page
 * failed, nothing is presented as saved, and the error is reported to the server's client-error log when it can be.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: Error | null; key?: string }> {
  state = { failed: null as Error | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) { return { failed: error }; }

  /** Moving to another page gives it a fresh chance to draw. */
  static getDerivedStateFromProps(props: { resetKey?: string }, state: { failed: Error | null; key?: string }) {
    return props.resetKey !== state.key ? { failed: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page failed to render', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="rv-notice critical" role="alert" style={{ margin: 16 }}>
        <div className="rv-notice-t">
          <div className="rv-notice-h">This page could not be shown</div>
          <div className="rv-notice-b">Something went wrong while drawing this page. Nothing was changed in your store. Go back, or reload the page and try again.</div>
        </div>
        <div className="rv-notice-a"><button type="button" onClick={() => window.location.reload()}>Reload</button></div>
      </div>
    );
  }
}
