// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readJson,
  readStorage,
  usePersistedState,
  writeJson,
  writeStorage,
} from '@/utils/storage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('storage utilities & usePersistedState', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('reads/writes raw strings and JSON values safely, falling back on corrupt JSON', () => {
    expect(readStorage('missing')).toBeNull();
    writeStorage('atelier:raw', 'log');
    expect(readStorage('atelier:raw')).toBe('log');

    writeJson('atelier:obj', { a: 1, b: true });
    expect(readJson('atelier:obj', { a: 0, b: false })).toEqual({ a: 1, b: true });

    writeStorage('atelier:corrupt', '{bad-json');
    expect(readJson('atelier:corrupt', 'fallback')).toBe('fallback');
  });

  it('swallows QuotaExceededError / disabled storage without throwing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(readStorage('k')).toBeNull();
    expect(() => writeStorage('k', 'v')).not.toThrow();
    expect(readJson('k', 42)).toBe(42);
    expect(() => writeJson('k', { x: 1 })).not.toThrow();
  });

  it('hydrates with sanitize() and persists updates in usePersistedState', () => {
    writeJson('atelier:mode', 'invalid-mode');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    const sanitize = (v: unknown): 'grid' | 'showcase' => (v === 'showcase' ? 'showcase' : 'grid');

    function Probe() {
      const [mode, setMode] = usePersistedState<'grid' | 'showcase'>(
        'atelier:mode',
        'grid',
        sanitize,
      );
      return (
        <button type="button" onClick={() => setMode('showcase')}>
          {mode}
        </button>
      );
    }

    act(() => {
      root.render(<Probe />);
    });
    expect(container.textContent).toBe('grid');

    act(() => {
      container.querySelector('button')!.click();
    });
    expect(container.textContent).toBe('showcase');
    expect(readJson('atelier:mode', 'grid')).toBe('showcase');

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
