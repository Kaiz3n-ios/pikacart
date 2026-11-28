import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('PikaCart UI error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4 text-center">
            <h1 className="font-display text-xl font-semibold">
              Something went wrong
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Your saved weekly plans and pantry selections are safe. Reload to
              resume planning.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-11 px-5 rounded-xl bg-[var(--accent-basil-solid)] hover:bg-[var(--accent-basil-solid-hover)] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-basil)]"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Reload PikaCart</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
