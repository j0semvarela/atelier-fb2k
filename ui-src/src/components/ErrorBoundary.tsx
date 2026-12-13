import React from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { logDiag, type DiagScope } from '@/services/diagLog';

function resolveBoundaryScope(label?: string): DiagScope {
  const normalized = (label || '').toLowerCase();
  if (normalized.includes('audio console')) return 'audio-console';
  if (normalized.includes('spectral')) return 'spectral-audit';
  if (normalized.includes('now playing')) return 'playback';
  if (normalized.includes('playlist')) return 'library';
  return 'settings';
}

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  label?: string;
  compact?: boolean;
  resetKey?: string | number | null;
  onDismiss?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const scopeLabel = this.props.label || 'component';
    logDiag(
      resolveBoundaryScope(this.props.label),
      `Render error in ${scopeLabel}`,
      error,
      'error',
    );
    console.error(`[Atelier] View error in ${scopeLabel}:`, error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private readonly handleReset = () => {
    this.setState({ error: null });
  };

  private readonly handleDismiss = () => {
    this.setState({ error: null });
    this.props.onDismiss?.();
  };

  render(): React.ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const { label = 'This view', compact = false, onDismiss } = this.props;
    return (
      <div
        className={`error-boundary-stage ${compact ? 'is-compact' : ''}`}
        role="alert"
        aria-live="assertive"
      >
        <div className="error-boundary-card">
          <div className="error-boundary-icon" aria-hidden="true">
            <AlertTriangle size={20} strokeWidth={1.7} />
          </div>
          <h3 className="error-boundary-title">{label} encountered an unexpected error</h3>
          <p className="error-boundary-detail">
            {error.message || 'An unexpected rendering failure occurred.'}
          </p>
          <div className="error-boundary-actions">
            <button
              type="button"
              className="error-boundary-btn is-primary"
              onClick={this.handleReset}
            >
              <RefreshCw size={13} />
              <span>Retry</span>
            </button>
            {onDismiss && (
              <button type="button" className="error-boundary-btn" onClick={this.handleDismiss}>
                <X size={13} />
                <span>Close</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
