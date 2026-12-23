// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAlbum, makeTrack } from '@/__tests__/helpers/testFixtures';

const { useArtworkMock, useAmbientThumbUrlMock, useSmoothWheelScrollMock } = vi.hoisted(() => ({
  useArtworkMock: vi.fn<(path: string | undefined, cacheVersion?: number) => string | null>(),
  useAmbientThumbUrlMock: vi.fn<(src: string | null | undefined) => string | null>(),
  useSmoothWheelScrollMock: vi.fn<(el: HTMLElement | null) => void>(),
}));

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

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

vi.mock('@/hooks/useSmoothWheelScroll', () => ({
  useSmoothWheelScroll: (el: HTMLElement | null) => useSmoothWheelScrollMock(el),
}));

vi.mock('@/components/CoverArt', () => ({
  CoverArt: ({ alt, className, src }: { alt: string; className?: string; src?: string | null }) => (
    <img src={src ?? undefined} alt={alt} className={className} data-testid="cover-art" />
  ),
}));

import { AlbumDetailPanel } from '@/components/AlbumDetailPanel';

describe('AlbumDetailPanel — no shifted hero cover glow (Ola 1C.5)', () => {
  beforeEach(() => {
    useArtworkMock.mockReset();
    useAmbientThumbUrlMock.mockReset();
    useSmoothWheelScrollMock.mockReset();
    useArtworkMock.mockImplementation((path) => (path ? `blob:cover:${path}` : null));
    useAmbientThumbUrlMock.mockImplementation((src) =>
      src ? `data:image/webp;base64,album-glow-${src}` : null,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not render .album-hero-glow or invoke useAmbientThumbUrl with resolved artwork while keeping cover art and smooth wheel scroll', () => {
    const album = makeAlbum({
      id: 'ad-glow-check',
      title: 'Playboi Carti',
      artist: 'Playboi Carti',
      tracks: [
        makeTrack({
          path: 'C:\\Music\\Carti\\01.flac',
          album: 'Playboi Carti',
          artist: 'Playboi Carti',
        }),
      ],
    });

    const { container, unmount } = render(
      <AlbumDetailPanel
        album={album}
        currentTrack={null}
        isPlaying={false}
        cacheVersion={0}
        onClose={vi.fn()}
      />,
    );

    const mainCover = container.querySelector<HTMLImageElement>('.album-hero-art');
    expect(mainCover).not.toBeNull();
    expect(mainCover?.getAttribute('src')).toBe(`blob:cover:${album.coverTrackPath}`);

    // Shifted blurred halo behind the cover must be absent
    expect(container.querySelector('.album-hero-glow')).toBeNull();
    expect(useAmbientThumbUrlMock.mock.calls.filter(([src]) => src != null)).toHaveLength(0);

    // Smooth wheel scroll hook must remain wired to .album-page-scroll
    const scrollEl = container.querySelector('.album-page-scroll');
    expect(scrollEl).not.toBeNull();
    expect(useSmoothWheelScrollMock).toHaveBeenCalledWith(scrollEl);

    unmount();
  });
});
