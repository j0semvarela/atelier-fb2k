// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { readJson, readStorage, usePersistedState, writeJson, writeStorage } from '@/utils/storage';

describe('storage utilities & usePersistedState', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearDiagLog();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearDiagLog();
    window.localStorage.clear();
  });

  it('reads/writes raw strings and JSON values safely, falling back on corrupt JSON', () => {
    expect(readStorage('missing')).toBeNull();
    expect(writeStorage('atelier:raw', 'log')).toBe(true);
    expect(readStorage('atelier:raw')).toBe('log');

    expect(writeJson('atelier:obj', { a: 1, b: true })).toBe(true);
    expect(readJson('atelier:obj', { a: 0, b: false })).toEqual({ a: 1, b: true });

    expect(writeStorage('atelier:corrupt', '{bad-json')).toBe(true);
    expect(readJson('atelier:corrupt', 'fallback')).toBe('fallback');
  });

  it('[EM-079/TM-052] returns false without throwing and logs exact settings diag entries on QuotaExceededError / SecurityError', () => {
    const getItemSpy = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      expect(readStorage('k')).toBeNull();
      expect(writeStorage('k', 'v')).toBe(false);
      expect(readJson('k', 42)).toBe(42);
      expect(writeJson('k', { x: 1 })).toBe(false);
    } finally {
      getItemSpy.mockRestore();
      setItemSpy.mockRestore();
    }

    const entries = getDiagEntries();
    expect(
      entries.some(
        (e) =>
          e.scope === 'settings' &&
          e.level === 'warn' &&
          e.message === 'Failed to read localStorage preference' &&
          e.detail === 'SecurityError',
      ),
    ).toBe(true);
    expect(
      entries.some(
        (e) =>
          e.scope === 'settings' &&
          e.level === 'warn' &&
          e.message === 'Failed to persist localStorage preference' &&
          e.detail === 'QuotaExceededError',
      ),
    ).toBe(true);
  });

  it('hydrates with sanitize() and persists updates in usePersistedState', async () => {
    const user = userEvent.setup();
    writeJson('atelier:mode', 'invalid-mode');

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

    render(<Probe />);
    const btn = screen.getByRole('button', { name: 'grid' });
    expect(btn).toHaveTextContent('grid');

    await user.click(btn);
    expect(btn).toHaveTextContent('showcase');
    expect(readJson('atelier:mode', 'grid')).toBe('showcase');
  });
});
