// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '@/components/ErrorBoundary';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Boom({ getShouldThrow }: { getShouldThrow: () => boolean }) {
  if (getShouldThrow()) {
    throw new Error('Synthetic rendering explosion');
  }
  return <div data-testid="healthy">Recovered UI</div>;
}

describe('ErrorBoundary', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('catches render errors, shows fallback with label & dismiss, and recovers on Retry', () => {
    let shouldThrow = true;
    const onDismiss = vi.fn();

    act(() => {
      root.render(
        <ErrorBoundary label="Spectral Audit" onDismiss={onDismiss}>
          <Boom getShouldThrow={() => shouldThrow} />
        </ErrorBoundary>,
      );
    });

    expect(container.textContent).toContain('Spectral Audit encountered an unexpected error');
    expect(container.textContent).toContain('Synthetic rendering explosion');

    const buttons = Array.from(container.querySelectorAll('button'));
    const closeBtn = buttons.find((b) => b.textContent?.includes('Close'));
    expect(closeBtn).toBeDefined();
    act(() => {
      closeBtn!.click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // Clear the transient error and click Retry
    shouldThrow = false;
    const retryBtn = buttons.find((b) => b.textContent?.includes('Retry'));
    expect(retryBtn).toBeDefined();
    act(() => {
      retryBtn!.click();
    });

    expect(container.querySelector('[data-testid="healthy"]')?.textContent).toBe('Recovered UI');
  });

  it('resets automatically when resetKey changes', () => {
    let shouldThrow = true;

    act(() => {
      root.render(
        <ErrorBoundary label="Now Playing" resetKey="track-1">
          <Boom getShouldThrow={() => shouldThrow} />
        </ErrorBoundary>,
      );
    });
    expect(container.textContent).toContain('Now Playing encountered an unexpected error');

    shouldThrow = false;
    act(() => {
      root.render(
        <ErrorBoundary label="Now Playing" resetKey="track-2">
          <Boom getShouldThrow={() => shouldThrow} />
        </ErrorBoundary>,
      );
    });
    expect(container.querySelector('[data-testid="healthy"]')?.textContent).toBe('Recovered UI');
  });
});
