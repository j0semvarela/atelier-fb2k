// @vitest-environment happy-dom
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { CoverArt } from '@/components/CoverArt';
import { artworkCache } from '@/services/artworkCache';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';

describe('CoverArt — double-buffered rendering & deterministic error recovery', () => {
  beforeEach(async () => {
    resetMockFbSdk(fbMock);
    await artworkCache.clear(false, false);
    clearDiagLog();
  });

  afterEach(() => {
    clearDiagLog();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('marks loaded artwork as decoded, double-buffers valid transitions, and clears ghost cover immediately on onError', () => {
    const urlA = 'http://fb2k/art/album-a.jpg';
    const urlB = 'http://fb2k/art/album-b-broken.jpg';
    const urlC = 'http://fb2k/art/album-c.jpg';

    // 1) Render URL A -> initially shows fallback until load fires
    const { container, rerender } = render(<CoverArt src={urlA} alt="Album A" />);
    expect(container.querySelector('.cover-art-fallback')).not.toBeNull();
    const imgA = container.querySelector<HTMLImageElement>('img[alt="Album A"]');
    expect(imgA).not.toBeNull();
    expect(imgA).not.toHaveClass('is-loaded');

    fireEvent.load(imgA!);
    expect(artworkCache.isDecoded(urlA)).toBe(true);
    expect(container.querySelector('img[alt="Album A"]')).toHaveClass('is-loaded');
    expect(container.querySelector('.cover-art-fallback')).toBeNull();

    // 2) Switch to un-decoded URL B -> double buffer keeps A in .cover-art-prev while B loads
    rerender(<CoverArt src={urlB} alt="Album B" />);
    const prevImg = container.querySelector<HTMLImageElement>('.cover-art-prev');
    expect(prevImg).not.toBeNull();
    expect(prevImg?.getAttribute('src')).toBe(urlA);
    expect(container.querySelector('.cover-art-fallback')).toBeNull();

    const imgB = container.querySelector<HTMLImageElement>('img[alt="Album B"]');
    expect(imgB).not.toBeNull();

    // 3) URL B fails -> .cover-art-prev disappears immediately (zero ghost cover) and fallback appears
    fireEvent.error(imgB!);
    expect(container.querySelector('.cover-art-prev')).toBeNull();
    expect(container.querySelector('img[alt="Album B"]')).toBeNull();
    expect(container.querySelector('.cover-art-fallback')).not.toBeNull();

    // 4) Switch to valid URL C -> loads C cleanly
    rerender(<CoverArt src={urlC} alt="Album C" />);
    const imgC = container.querySelector<HTMLImageElement>('img[alt="Album C"]');
    expect(imgC).not.toBeNull();
    fireEvent.load(imgC!);
    expect(container.querySelector('img[alt="Album C"]')).toHaveClass('is-loaded');
    expect(container.querySelector('.cover-art-fallback')).toBeNull();

    // 5) Navigating back to URL B retries cleanly instead of remaining permanently stuck in error
    rerender(<CoverArt src={urlB} alt="Album B Retry" />);
    const imgBRetry = container.querySelector<HTMLImageElement>('img[alt="Album B Retry"]');
    expect(imgBRetry).not.toBeNull();
    fireEvent.load(imgBRetry!);
    expect(container.querySelector('img[alt="Album B Retry"]')).toHaveClass('is-loaded');

    // 6) Switching back to already-decoded URL A commits immediately with no-fade and zero fallback
    rerender(<CoverArt src={urlA} alt="Album A Instant" />);
    const imgAInstant = container.querySelector<HTMLImageElement>('img[alt="Album A Instant"]');
    expect(imgAInstant).toHaveClass('is-loaded');
    expect(imgAInstant).toHaveClass('no-fade');
    expect(container.querySelector('.cover-art-fallback')).toBeNull();
  });

  it('clears frame on src={null} and retries failed URL when cacheVersion increments', () => {
    const urlA = 'http://fb2k/art/cover-a.jpg';
    const urlBroken = 'http://fb2k/art/transient-error.jpg';

    const { container, rerender } = render(<CoverArt src={urlA} alt="Cover A" cacheVersion={0} />);
    fireEvent.load(container.querySelector('img[alt="Cover A"]')!);
    expect(container.querySelector('.cover-art-fallback')).toBeNull();

    // Switch to src={null} -> clears committed frame and displays fallback
    rerender(<CoverArt src={null} alt="No Cover" cacheVersion={0} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.cover-art-fallback')).not.toBeNull();

    // Transient error on urlBroken -> enters fallback
    rerender(<CoverArt src={urlBroken} alt="Transient" cacheVersion={0} />);
    fireEvent.error(container.querySelector('img[alt="Transient"]')!);
    expect(container.querySelector('img[alt="Transient"]')).toBeNull();
    expect(container.querySelector('.cover-art-fallback')).not.toBeNull();

    // Bumping cacheVersion clears failed state and retries the same URL
    rerender(<CoverArt src={urlBroken} alt="Transient" cacheVersion={1} />);
    const retriedImg = container.querySelector<HTMLImageElement>('img[alt="Transient"]');
    expect(retriedImg).not.toBeNull();
    fireEvent.load(retriedImg!);
    expect(container.querySelector('img[alt="Transient"]')).toHaveClass('is-loaded');
    expect(container.querySelector('.cover-art-fallback')).toBeNull();
  });

  it('never renders a revoked blob URL in .cover-art-prev after cache clear and cacheVersion bump', async () => {
    const trackPath = 'C:\\Music\\Refresh\\01.flac';
    let blobSeq = 0;
    const revokedUrls: string[] = [];

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValue({
      success: true,
      artworks: [{ path: trackPath, available: true, dataUrl: 'http://fb2k/art/refresh.jpg' }],
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:cover-${++blobSeq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => {
      revokedUrls.push(u);
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      })),
    );

    // 1) Mount in path mode -> loads blob:cover-1
    const { container, rerender } = render(
      <CoverArt path={trackPath} cacheVersion={0} alt="Refresh Album" />,
    );
    await waitFor(() => {
      const img = container.querySelector<HTMLImageElement>('img[alt="Refresh Album"]');
      expect(img?.getAttribute('src')).toBe('blob:cover-1');
    });
    fireEvent.load(container.querySelector('img[alt="Refresh Album"]')!);
    expect(container.querySelector('.cover-art-fallback')).toBeNull();

    // 2) Clear caches & bump cacheVersion (exact flow of useLibrary.clearCaches / reloadLibrary)
    act(() => {
      void artworkCache.clear(false, false);
    });
    rerender(<CoverArt path={trackPath} cacheVersion={1} alt="Refresh Album" />);

    // Old blob:cover-1 is revoked after microtask grace when useArtwork releases previous hold
    await waitFor(() => {
      expect(revokedUrls).toContain('blob:cover-1');
    });

    // 3) New blob:cover-2 arrives -> .cover-art-prev MUST NOT mount revoked blob:cover-1
    await waitFor(() => {
      const img = container.querySelector<HTMLImageElement>('img[alt="Refresh Album"]');
      expect(img?.getAttribute('src')).toBe('blob:cover-2');
    });
    expect(container.querySelector('.cover-art-prev')).toBeNull();

    fireEvent.load(container.querySelector('img[alt="Refresh Album"]')!);
    expect(container.querySelector('img[alt="Refresh Album"]')).toHaveClass('is-loaded');
  });

  it('retains previous album path while .cover-art-prev is mounted and clears it if .cover-art-prev errors', async () => {
    const pathA = 'C:\\Music\\Cross\\A.flac';
    const pathB = 'C:\\Music\\Cross\\B.flac';
    let blobSeq = 0;

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementation(async (items) => ({
      success: true,
      artworks: items.map((it) => {
        const p = typeof it === 'string' ? it : it.path;
        return {
          path: p,
          available: true,
          dataUrl: `http://fb2k/art/${encodeURIComponent(p)}`,
        };
      }),
    }));
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:cross-${++blobSeq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      })),
    );
    const retainSpy = vi.spyOn(artworkCache, 'retain');

    const { container, rerender } = render(<CoverArt path={pathA} alt="Album A" />);
    await waitFor(() => {
      expect(container.querySelector('img[alt="Album A"]')?.getAttribute('src')).toBe(
        'blob:cross-1',
      );
    });
    fireEvent.load(container.querySelector('img[alt="Album A"]')!);

    retainSpy.mockClear();
    rerender(<CoverArt path={pathB} alt="Album B" />);

    // CoverArt retains pathA while .cover-art-prev crossfades to pathB
    await waitFor(() => {
      expect(container.querySelector('.cover-art-prev')?.getAttribute('src')).toBe('blob:cross-1');
    });
    expect(retainSpy).toHaveBeenCalledWith(pathA);

    // Defensive guard: if .cover-art-prev fires onError, it clears cleanly
    fireEvent.error(container.querySelector('.cover-art-prev')!);
    expect(container.querySelector('.cover-art-prev')).toBeNull();
  });

  it('does not revoke blobA while .cover-art-prev is mounted after clear() in path mode', async () => {
    const pathA = 'C:\\Music\\GracePath\\A.flac';
    const pathB = 'C:\\Music\\GracePath\\B.flac';
    let blobSeq = 0;
    const revokedUrls: string[] = [];

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementation(async (items) => ({
      success: true,
      artworks: items.map((it) => {
        const p = typeof it === 'string' ? it : it.path;
        return {
          path: p,
          available: true,
          dataUrl: `http://fb2k/art/${encodeURIComponent(p)}`,
        };
      }),
    }));
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:grace-path-${++blobSeq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => {
      revokedUrls.push(u);
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      })),
    );

    const { container, rerender } = render(<CoverArt path={pathA} alt="Album A" />);
    await waitFor(() => {
      expect(container.querySelector('img[alt="Album A"]')?.getAttribute('src')).toBe(
        'blob:grace-path-1',
      );
    });
    fireEvent.load(container.querySelector('img[alt="Album A"]')!);

    // Clear cache while blobA is committed, then switch to pathB (keep same cacheVersion so crossfade mounts .cover-art-prev)
    act(() => {
      void artworkCache.clear(false, false);
    });
    rerender(<CoverArt path={pathB} alt="Album B" />);

    // Wait for pathB's blob to arrive while .cover-art-prev still displays blobA
    await waitFor(() => {
      expect(container.querySelector('.cover-art-prev')?.getAttribute('src')).toBe(
        'blob:grace-path-1',
      );
      expect(container.querySelector('img[alt="Album B"]')?.getAttribute('src')).toBe(
        'blob:grace-path-2',
      );
    });
    // Flush microtasks — blobA must remain alive while .cover-art-prev is mounted
    await Promise.resolve();
    expect(revokedUrls).not.toContain('blob:grace-path-1');

    // Once Album B finishes loading, .cover-art-prev unmounts and blobA is cleanly revoked
    fireEvent.load(container.querySelector('img[alt="Album B"]')!);
    expect(container.querySelector('.cover-art-prev')).toBeNull();
    await waitFor(() => {
      expect(revokedUrls).toContain('blob:grace-path-1');
    });
  });

  it('does not revoke blobA while .cover-art-prev is mounted after clear() in src mode', async () => {
    const pathA = 'C:\\Music\\GraceSrc\\A.flac';
    const pathB = 'C:\\Music\\GraceSrc\\B.flac';
    let blobSeq = 0;
    const revokedUrls: string[] = [];

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.artwork.getFb2kUrlByPathBatch.mockImplementation(async (items) => ({
      success: true,
      artworks: items.map((it) => {
        const p = typeof it === 'string' ? it : it.path;
        return {
          path: p,
          available: true,
          dataUrl: `http://fb2k/art/${encodeURIComponent(p)}`,
        };
      }),
    }));
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:grace-src-${++blobSeq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => {
      revokedUrls.push(u);
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
      })),
    );

    // Obtain two real objectUrls managed by artworkCache
    const blobA = await new Promise<string | null>((res) => artworkCache.request(pathA, res));
    const blobB = await new Promise<string | null>((res) => artworkCache.request(pathB, res));
    expect(blobA).toBe('blob:grace-src-1');
    expect(blobB).toBe('blob:grace-src-2');

    // Render CoverArt in src mode (no path prop)
    const { container, rerender } = render(<CoverArt src={blobA} alt="Src A" />);
    fireEvent.load(container.querySelector('img[alt="Src A"]')!);

    // Clear cache while CoverArt displays blobA -> retainUrl keeps blobA alive
    act(() => {
      void artworkCache.clear(false, false);
    });
    await Promise.resolve();
    expect(revokedUrls).not.toContain('blob:grace-src-1');

    // Switch to blobB -> .cover-art-prev holds blobA during crossfade, must STILL not be revoked
    rerender(<CoverArt src={blobB} alt="Src B" />);
    expect(container.querySelector('.cover-art-prev')?.getAttribute('src')).toBe(
      'blob:grace-src-1',
    );
    await Promise.resolve();
    expect(revokedUrls).not.toContain('blob:grace-src-1');

    // Once Src B loads, .cover-art-prev unmounts and blobA is revoked
    fireEvent.load(container.querySelector('img[alt="Src B"]')!);
    expect(container.querySelector('.cover-art-prev')).toBeNull();
    await waitFor(() => {
      expect(revokedUrls).toContain('blob:grace-src-1');
    });
  });

  it('[EM-037, TM-064] does not poison memCache with raw fb2k:// on failed fetch and handles A->B->A out-of-order resolution', async () => {
    const pathFail = 'C:\\Music\\FetchFail\\01.flac';
    const rawFb2kUrl = 'fb2k://artwork/?path=fail&type=front&maxSize=720';
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.artwork.getFb2kUrlByPathBatch.mockResolvedValueOnce({
      success: true,
      artworks: [{ path: pathFail, available: true, dataUrl: rawFb2kUrl }],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 500, blob: async () => new Blob() })),
    );

    const { container, unmount } = render(<CoverArt path={pathFail} alt="Broken Fetch" />);
    await waitFor(() => {
      expect(getDiagEntries().length).toBeGreaterThan(0);
    });
    expect(artworkCache.getCached(pathFail)).toBeUndefined();
    expect(container.querySelector('img')?.getAttribute('src') ?? '').not.toMatch(/^fb2k:\/\//);
    expect(container.querySelector('.cover-art-fallback')).not.toBeNull();
    unmount();

    // A -> B -> A out-of-order src resolution: final committed image must match A
    const urlA = 'http://fb2k/art/race-a.jpg';
    const urlB = 'http://fb2k/art/race-b.jpg';
    const view = render(<CoverArt src={urlA} alt="Race Cover" />);
    const imgA1 = view.container.querySelector<HTMLImageElement>('img[alt="Race Cover"]')!;
    fireEvent.load(imgA1);
    view.rerender(<CoverArt src={urlB} alt="Race Cover" />);
    view.rerender(<CoverArt src={urlA} alt="Race Cover" />);
    await waitFor(() => {
      const curr = view.container.querySelector<HTMLImageElement>('img[alt="Race Cover"]');
      expect(curr?.getAttribute('src')).toBe(urlA);
      expect(curr).toHaveClass('is-loaded');
    });
    expect(view.container.querySelector('.cover-art-prev')).toBeNull();
  });
});
