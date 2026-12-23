// @vitest-environment happy-dom
import { Profiler } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlbumGroup } from '@/types/models';
import { makeTrack } from './helpers/testFixtures';

const { useArtworkMock, useAmbientThumbUrlMock } = vi.hoisted(() => ({
  useArtworkMock: vi.fn<(path: string | undefined, cacheVersion?: number) => string | null>(),
  useAmbientThumbUrlMock: vi.fn<(src: string | null | undefined) => string | null>(),
}));

vi.mock('@/hooks/useArtwork', () => ({
  useArtwork: (path: string | undefined, cacheVersion?: number) =>
    useArtworkMock(path, cacheVersion),
}));

vi.mock('@/utils/ambientThumb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/ambientThumb')>();
  return {
    ...actual,
    useAmbientThumbUrl: (src: string | null | undefined) => useAmbientThumbUrlMock(src),
  };
});

vi.mock('@/components/CoverArt', () => ({
  CoverArt: ({ alt, className }: { alt: string; className?: string }) => (
    <div className={className} data-testid="cover-art" aria-label={alt} />
  ),
}));

vi.mock('@/services/fbActions', () => ({
  playAlbumTracks: vi.fn(async () => {}),
  showNativeContextMenu: vi.fn(async () => {}),
}));

import { playAlbumTracks, showNativeContextMenu } from '@/services/fbActions';
import { AlbumCard } from '@/components/library/AlbumCard';

function makeAlbum(id: string, title = `Album ${id}`): AlbumGroup {
  const track = makeTrack({
    path: `C:\\Music\\${id}\\01.flac`,
    album: title,
    artist: 'Artist',
    genre: 'Electronic',
    date: '2024',
    sampleRate: 44100,
    codec: 'FLAC',
    duration: 200,
  });
  return {
    id,
    title,
    artist: 'Artist',
    year: '2024',
    yearNum: 2024,
    genre: 'Electronic',
    coverTrackPath: track.path,
    coverTrackSubsong: track.subsong,
    tracks: [track],
    trackCount: 1,
    discCount: 1,
    totalDuration: 200,
    codecSummary: 'FLAC',
    maxSampleRate: 44100,
    bitDepth: 16,
    isLossless: true,
    isHiRes: false,
    isDsd: false,
    searchBlob: `${title} Artist Electronic`.toLowerCase(),
  };
}

describe('AlbumCard — hover intent debounce & scroll cancellation (PERF-05)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useArtworkMock.mockReset();
    useAmbientThumbUrlMock.mockReset();
    useArtworkMock.mockImplementation((path) => (path ? `blob:cover:${path}` : null));
    useAmbientThumbUrlMock.mockImplementation((src) =>
      src ? `data:image/webp;base64,thumb-${src}` : null,
    );
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ignores rapid mouse sweeps (< 80 ms) with 0 extra renders, 0 glow artwork fetches, 0 under-glow mounts, and 0 onHoverStart calls', () => {
    const album = makeAlbum('sweep-1');
    const onHoverStart = vi.fn();
    let renderCount = 0;

    const { container, unmount } = render(
      <Profiler
        id="album-card"
        onRender={() => {
          renderCount++;
        }}
      >
        <AlbumCard
          album={album}
          cardWidth={200}
          cacheVersion={0}
          isSelected={false}
          isCurrAlbum={false}
          isPlaying={false}
          pureArt={false}
          onSelect={vi.fn()}
          onHoverStart={onHoverStart}
        />
      </Profiler>,
    );

    const initialRenders = renderCount;
    expect(initialRenders).toBe(1);
    useArtworkMock.mockClear();
    useAmbientThumbUrlMock.mockClear();

    const card = container.querySelector<HTMLElement>('.album-card')!;
    act(() => {
      fireEvent.mouseEnter(card);
      vi.advanceTimersByTime(60);
      fireEvent.mouseLeave(card);
      vi.advanceTimersByTime(200);
    });

    expect(renderCount).toBe(initialRenders);
    expect(useArtworkMock.mock.calls.filter(([p]) => p !== undefined)).toHaveLength(0);
    expect(useAmbientThumbUrlMock.mock.calls.filter(([src]) => src != null)).toHaveLength(0);
    expect(container.querySelector('.album-card-under-glow')).toBeNull();
    expect(onHoverStart).not.toHaveBeenCalled();

    unmount();
  });

  it('does not mount under-glow, trigger extra re-renders, call glow hooks, or attach scroll listeners during sustained hover (>= 100 ms) while preserving interactions', () => {
    const album = makeAlbum('sustain-1');
    const onSelect = vi.fn();
    const onHoverStart = vi.fn();
    let renderCount = 0;

    const addSpy = vi.spyOn(document, 'addEventListener');

    const { container, unmount } = render(
      <Profiler
        id="album-card-sustain"
        onRender={() => {
          renderCount++;
        }}
      >
        <AlbumCard
          album={album}
          cardWidth={200}
          cacheVersion={0}
          isSelected={false}
          isCurrAlbum={false}
          isPlaying={false}
          pureArt={false}
          onSelect={onSelect}
          onHoverStart={onHoverStart}
        />
      </Profiler>,
    );

    const initialRenders = renderCount;
    expect(initialRenders).toBe(1);
    const initialArtworkCalls = useArtworkMock.mock.calls.filter(([p]) => p !== undefined).length;
    const initialThumbCalls = useAmbientThumbUrlMock.mock.calls.filter(
      ([src]) => src != null,
    ).length;

    const card = container.querySelector<HTMLElement>('.album-card')!;
    act(() => {
      fireEvent.mouseEnter(card);
      vi.advanceTimersByTime(150);
    });

    expect(container.querySelector('.album-card-under-glow')).toBeNull();
    expect(renderCount - initialRenders).toBe(0);
    expect(initialArtworkCalls).toBe(0);
    expect(initialThumbCalls).toBe(0);
    expect(useArtworkMock.mock.calls.filter(([p]) => p !== undefined)).toHaveLength(0);
    expect(useAmbientThumbUrlMock.mock.calls.filter(([src]) => src != null)).toHaveLength(0);
    expect(addSpy.mock.calls.filter(([type]) => type === 'scroll')).toHaveLength(0);

    // Leaving after sustained hover keeps DOM clean with 0 extra renders
    act(() => {
      fireEvent.mouseLeave(card);
      vi.advanceTimersByTime(150);
    });
    expect(container.querySelector('.album-card-under-glow')).toBeNull();
    expect(renderCount - initialRenders).toBe(0);

    // Click, play button, and keyboard activation remain intact
    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(album);

    fireEvent.keyDown(card, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(card, { key: ' ' });
    expect(onSelect).toHaveBeenCalledTimes(3);

    const playBtn = container.querySelector<HTMLButtonElement>('.album-card-play')!;
    fireEvent.click(playBtn);
    expect(playAlbumTracks).toHaveBeenCalledWith(album.tracks, 0);
    // Play button click stops propagation so onSelect is not triggered again
    expect(onSelect).toHaveBeenCalledTimes(3);

    fireEvent.contextMenu(card);
    expect(showNativeContextMenu).toHaveBeenCalledWith(album.tracks);

    unmount();
  });

  it('attaches 0 document scroll listeners across 3+ AlbumCard instances on sustained hover', () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const albums = [makeAlbum('s-1'), makeAlbum('s-2'), makeAlbum('s-3')];

    const { container, unmount } = render(
      <div>
        {albums.map((album) => (
          <AlbumCard
            key={album.id}
            album={album}
            cardWidth={200}
            cacheVersion={0}
            isSelected={false}
            isCurrAlbum={false}
            isPlaying={false}
            pureArt={false}
            onSelect={vi.fn()}
            onHoverStart={vi.fn()}
          />
        ))}
      </div>,
    );

    const cards = Array.from(container.querySelectorAll<HTMLElement>('.album-card'));
    expect(cards).toHaveLength(3);

    act(() => {
      for (const card of cards) {
        fireEvent.mouseEnter(card);
      }
      vi.advanceTimersByTime(250);
    });

    expect(container.querySelectorAll('.album-card-under-glow')).toHaveLength(0);
    expect(addSpy.mock.calls.filter(([t]) => t === 'scroll')).toHaveLength(0);

    unmount();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
