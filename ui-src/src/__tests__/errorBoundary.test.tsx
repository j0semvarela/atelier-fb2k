// @vitest-environment happy-dom
import type React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';

function Boom({ getShouldThrow }: { getShouldThrow: () => boolean }) {
  if (getShouldThrow()) {
    throw new Error('Synthetic rendering explosion');
  }
  return <div data-testid="healthy">Recovered UI</div>;
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    clearDiagLog();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('catches render errors, shows fallback with label & dismiss, and recovers on Retry', async () => {
    const user = userEvent.setup();
    let shouldThrow = true;
    const onDismiss = vi.fn();

    render(
      <ErrorBoundary label="Spectral Audit" onDismiss={onDismiss}>
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/Spectral Audit encountered an unexpected error/i)).toBeInTheDocument();
    expect(screen.getByText('Synthetic rendering explosion')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Close/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    shouldThrow = false;
    await user.click(screen.getByRole('button', { name: /Retry/i }));

    expect(screen.getByTestId('healthy')).toHaveTextContent('Recovered UI');
  });

  it('resets automatically when resetKey changes', () => {
    let shouldThrow = true;

    const { rerender } = render(
      <ErrorBoundary label="Now Playing" resetKey="track-1">
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Now Playing encountered an unexpected error/i)).toBeInTheDocument();

    shouldThrow = false;
    rerender(
      <ErrorBoundary label="Now Playing" resetKey="track-2">
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('healthy')).toHaveTextContent('Recovered UI');
  });

  it('clears state.error inside Close handler without unmounting and logs crash to diagLog', async () => {
    const user = userEvent.setup();
    let shouldThrow = true;
    const onDismiss = vi.fn(() => {
      shouldThrow = false;
    });

    render(
      <ErrorBoundary label="Audio Console" onDismiss={onDismiss}>
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/Audio Console encountered an unexpected error/i)).toBeInTheDocument();
    expect(
      getDiagEntries().some(
        (e) =>
          e.scope === 'audio-console' &&
          e.level === 'error' &&
          e.detail === 'Synthetic rendering explosion',
      ),
    ).toBe(true);

    // Closing clears state.error without unmounting the boundary so healthy content renders directly
    await user.click(screen.getByRole('button', { name: /Close/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('healthy')).toHaveTextContent('Recovered UI');
  });

  it('resolves playlists and default diag scopes, compact mode, and fallback message when error.message is empty', () => {
    function EmptyMessageBoom(): React.ReactElement {
      throw new Error('');
    }

    const { container, unmount } = render(
      <ErrorBoundary label="Playlists" compact>
        <EmptyMessageBoom />
      </ErrorBoundary>,
    );
    expect(container.querySelector('.error-boundary-stage')).toHaveClass('is-compact');
    expect(screen.getByText('An unexpected rendering failure occurred.')).toBeInTheDocument();
    expect(getDiagEntries().some((e) => e.scope === 'library')).toBe(true);
    unmount();

    clearDiagLog();
    render(
      <ErrorBoundary>
        <EmptyMessageBoom />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/This view encountered an unexpected error/i)).toBeInTheDocument();
    expect(getDiagEntries().some((e) => e.scope === 'settings')).toBe(true);
  });

  it('[TM-064] resets on CUE subsong resetKey change and omits Close button when onDismiss is omitted', () => {
    let shouldThrow = true;
    const { rerender } = render(
      <ErrorBoundary label="CUE View" resetKey="C:\\Music\\Live.cue|subsong:1">
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/CUE View encountered an unexpected error/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Close/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();

    shouldThrow = false;
    rerender(
      <ErrorBoundary label="CUE View" resetKey="C:\\Music\\Live.cue|subsong:2">
        <Boom getShouldThrow={() => shouldThrow} />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('healthy')).toHaveTextContent('Recovered UI');
  });
});
