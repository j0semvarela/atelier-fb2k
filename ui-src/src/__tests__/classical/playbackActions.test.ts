// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaybackOrder } from 'foo-webview-sdk';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import {
  buildClassicalIndex,
  isShuffleOrder,
  normalizeClassicalTracks,
  playClassicalWork,
  playClassicalWorkNext,
  queueClassicalWork,
  type ClassicalRawTags,
  type ClassicalRecordingEntry,
} from '@/classical';
import * as fbActions from '@/services/fbActions';

function makeRecordingFixture(): ClassicalRecordingEntry {
  const t1 = makeTrack({
    path: 'D:\\Classical\\Beethoven9\\01.flac',
    absolutePath: 'D:\\Classical\\Beethoven9\\01.flac',
    title: 'I. Allegro ma non troppo',
    artist: 'Berliner Philharmoniker',
    album: 'Beethoven: Symphony No. 9',
    albumArtist: 'Herbert von Karajan',
    genre: 'Classical',
    date: '1963',
    trackNumber: 1,
    discNumber: 1,
    duration: 940,
    sampleRate: 96000,
    codec: 'FLAC',
  });
  const t2 = makeTrack({
    path: 'D:\\Classical\\Beethoven9\\02.flac',
    absolutePath: 'D:\\Classical\\Beethoven9\\02.flac',
    title: 'II. Molto vivace',
    artist: 'Berliner Philharmoniker',
    album: 'Beethoven: Symphony No. 9',
    albumArtist: 'Herbert von Karajan',
    genre: 'Classical',
    date: '1963',
    trackNumber: 2,
    discNumber: 1,
    duration: 645,
    sampleRate: 96000,
    codec: 'FLAC',
  });
  const t3 = makeTrack({
    path: 'D:\\Classical\\Beethoven9\\03.flac',
    absolutePath: 'D:\\Classical\\Beethoven9\\03.flac',
    title: 'III. Adagio molto e cantabile',
    artist: 'Berliner Philharmoniker',
    album: 'Beethoven: Symphony No. 9',
    albumArtist: 'Herbert von Karajan',
    genre: 'Classical',
    date: '1963',
    trackNumber: 3,
    discNumber: 1,
    duration: 950,
    sampleRate: 96000,
    codec: 'FLAC',
  });

  // Intentionally pass out of order into normalizeClassicalTracks to verify index precalculated order
  const rawTags = new Map<string, ClassicalRawTags>([
    [
      t1.path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'I. Allegro ma non troppo',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
    [
      t2.path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'II. Molto vivace',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
    [
      t3.path,
      {
        composer: 'Ludwig van Beethoven',
        work: 'Symphony No. 9 in D minor, Op. 125',
        movementName: 'III. Adagio molto e cantabile',
        conductor: 'Herbert von Karajan',
        orchestra: 'Berliner Philharmoniker',
        bitDepth: 24,
        encoding: 'lossless',
      },
    ],
  ]);

  const normalized = normalizeClassicalTracks([t3, t1, t2], rawTags);
  const index = buildClassicalIndex(normalized);
  const work = Array.from(index.byWork.values())[0];
  return work.recordings[0];
}

describe('classical/playbackActions', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('identifies shuffle and random playback orders accurately via isShuffleOrder', () => {
    const shuffleOrders: PlaybackOrder[] = [
      'random',
      'shuffle-tracks',
      'shuffle-albums',
      'shuffle-folders',
    ];
    const sequentialOrders: PlaybackOrder[] = ['default', 'repeat-playlist', 'repeat-track'];

    for (const order of shuffleOrders) {
      expect(isShuffleOrder(order)).toBe(true);
    }
    for (const order of sequentialOrders) {
      expect(isShuffleOrder(order)).toBe(false);
    }
  });

  it('disables shuffle-tracks and random by calling setOrder("default") BEFORE playAlbumTracks', async () => {
    const recording = makeRecordingFixture();
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks');

    for (const activeOrder of ['shuffle-tracks', 'random'] as const) {
      playSpy.mockClear();
      fbMock.player.setOrder.mockClear();
      fbMock.player.getOrder.mockResolvedValueOnce({
        success: true,
        order: activeOrder === 'random' ? 3 : 4,
        orderName: activeOrder,
      });

      const callOrder: string[] = [];
      fbMock.player.setOrder.mockImplementationOnce(async (nextOrder) => {
        callOrder.push(`setOrder:${String(nextOrder)}`);
        return { success: true, order: 0, orderName: 'default' };
      });
      playSpy.mockImplementationOnce(async () => {
        callOrder.push('playAlbumTracks');
        return true;
      });

      const res = await playClassicalWork(recording, 1);

      expect(res).toEqual({ ok: true, shuffleDisabled: true });
      expect(callOrder).toEqual(['setOrder:default', 'playAlbumTracks']);
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(playSpy).toHaveBeenCalledWith(
        recording.movements.map((m) => m.track.track),
        1,
      );
      expect(playSpy.mock.calls[0][0].map((t) => t.trackNumber)).toEqual([1, 2, 3]);
    }
  });

  it('does not call setOrder when playback order is already default or repeat-playlist', async () => {
    const recording = makeRecordingFixture();

    for (const orderName of ['default', 'repeat-playlist'] as const) {
      fbMock.player.setOrder.mockClear();
      fbMock.player.getOrder.mockResolvedValueOnce({
        success: true,
        order: orderName === 'default' ? 0 : 1,
        orderName,
      });
      const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValueOnce(true);

      const res = await playClassicalWork(recording, 0);

      expect(res).toEqual({ ok: true, shuffleDisabled: false });
      expect(fbMock.player.setOrder).not.toHaveBeenCalled();
      expect(playSpy).toHaveBeenCalledWith(
        recording.movements.map((m) => m.track.track),
        0,
      );
    }
  });

  it('clamps out-of-range startMovementIndex and handles empty or unavailable host safely', async () => {
    const recording = makeRecordingFixture();
    const playSpy = vi.spyOn(fbActions, 'playAlbumTracks').mockResolvedValue(true);

    await playClassicalWork(recording, 99);
    expect(playSpy).toHaveBeenLastCalledWith(
      recording.movements.map((m) => m.track.track),
      2,
    );

    await playClassicalWork(recording, -5);
    expect(playSpy).toHaveBeenLastCalledWith(
      recording.movements.map((m) => m.track.track),
      0,
    );

    const emptyRec: ClassicalRecordingEntry = { ...recording, movements: [] };
    expect(await playClassicalWork(emptyRec)).toEqual({ ok: false, shuffleDisabled: false });

    fbMock.isAvailable.mockReturnValue(false);
    expect(await playClassicalWork(recording)).toEqual({ ok: false, shuffleDisabled: false });
  });

  it('queues and plays next all movements in strict order via queueClassicalWork and playClassicalWorkNext', async () => {
    const recording = makeRecordingFixture();
    const expectedTracks = recording.movements.map((m) => m.track.track);

    const queueSpy = vi.spyOn(fbActions, 'queueTracks').mockResolvedValueOnce(true);
    const nextSpy = vi.spyOn(fbActions, 'playTracksNext').mockResolvedValueOnce(true);

    expect(await queueClassicalWork(recording)).toBe(true);
    expect(queueSpy).toHaveBeenCalledTimes(1);
    expect(queueSpy).toHaveBeenCalledWith(expectedTracks);
    expect(queueSpy.mock.calls[0][0].map((t) => t.trackNumber)).toEqual([1, 2, 3]);

    expect(await playClassicalWorkNext(recording)).toBe(true);
    expect(nextSpy).toHaveBeenCalledTimes(1);
    expect(nextSpy).toHaveBeenCalledWith(expectedTracks);
    expect(nextSpy.mock.calls[0][0].map((t) => t.trackNumber)).toEqual([1, 2, 3]);

    const emptyRec: ClassicalRecordingEntry = { ...recording, movements: [] };
    expect(await queueClassicalWork(emptyRec)).toBe(false);
    expect(await playClassicalWorkNext(emptyRec)).toBe(false);
  });
});
