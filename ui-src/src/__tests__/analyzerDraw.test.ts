import { describe, expect, it } from 'vitest';
import { dbToNorm, formatDbfs, formatFreq } from '@/utils/analyzerDraw';
import { clamp, clamp01, shuffleCopy } from '@/utils/math';
import { playbackClock } from '@/services/playbackClock';

describe('analyzerDraw & math utilities', () => {
  it('normalizes dB ranges and formats frequencies and dBFS cleanly', () => {
    expect(dbToNorm(-60, -60, 0)).toBe(0);
    expect(dbToNorm(0, -60, 0)).toBe(1);
    expect(dbToNorm(-30, -60, 0)).toBeCloseTo(0.5);
    expect(dbToNorm(Number.NaN, -60, 0)).toBe(0);

    expect(formatFreq(440)).toBe('440 Hz');
    expect(formatFreq(2500)).toBe('2.50 kHz');
    expect(formatFreq(22050)).toBe('22.1 kHz');

    expect(formatDbfs(-12.34)).toBe('-12.3 dB');
    expect(formatDbfs(-95)).toBe('−∞ dB');
    expect(formatDbfs(Number.NEGATIVE_INFINITY)).toBe('−∞ dB');
  });

  it('clamps values safely and shuffles without mutating source arrays', () => {
    expect(clamp(50, 0, 10)).toBe(10);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(Number.NaN, 2, 10)).toBe(2);
    expect(clamp01(1.4)).toBe(1);

    const original = [1, 2, 3, 4, 5, 6];
    const shuffled = shuffleCopy(original);
    expect(original).toEqual([1, 2, 3, 4, 5, 6]);
    expect(shuffled.slice().sort((a, b) => a - b)).toEqual(original);
  });

  it('syncs and clamps playbackClock snapshots cleanly when paused/stopped', () => {
    playbackClock.sync({ position: 42.5, duration: 240, playing: false });
    expect(playbackClock.getSnapshot()).toEqual({ position: 42.5, duration: 240 });

    playbackClock.sync({ position: -10, duration: 180, playing: false });
    expect(playbackClock.getSnapshot()).toEqual({ position: 0, duration: 180 });
  });
});
