import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildAmbientThumb,
  clearAmbientThumbCache,
  getCachedAmbientThumb,
} from '@/utils/ambientThumb';

describe('ambientThumb — shared 96px GPU texture cache', () => {
  beforeEach(() => {
    clearAmbientThumbCache();
  });

  afterEach(() => {
    clearAmbientThumbCache();
  });

  it('returns null on empty input and falls back safely in non-DOM environments', async () => {
    expect(await buildAmbientThumb('')).toBeNull();
    expect(getCachedAmbientThumb('')).toBeNull();

    const info = await buildAmbientThumb('blob:cover-1');
    expect(info).not.toBeNull();
    expect(info?.dataUrl).toBe('blob:cover-1');
    expect(getCachedAmbientThumb('blob:cover-1')).toEqual(info);
  });

  it('enforces the 60-entry LRU cap while preserving recently touched entries', async () => {
    for (let i = 0; i < 60; i++) {
      await buildAmbientThumb(`blob:cover-${i}`);
    }
    // Touch entry 0 so entry 1 becomes the oldest
    expect(getCachedAmbientThumb('blob:cover-0')).not.toBeNull();

    // Insert 61st entry -> entry 1 should be evicted, entry 0 should survive
    await buildAmbientThumb('blob:cover-60');

    expect(getCachedAmbientThumb('blob:cover-0')).not.toBeNull();
    expect(getCachedAmbientThumb('blob:cover-1')).toBeNull();
    expect(getCachedAmbientThumb('blob:cover-60')).not.toBeNull();
  });
});
