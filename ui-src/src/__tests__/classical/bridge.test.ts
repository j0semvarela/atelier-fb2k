import { beforeEach, describe, expect, it, vi } from 'vitest';
import type fbSdk from 'foo-webview-sdk';
import type {
  DialogOpenFolderParams,
  DialogOpenFolderResponse,
  FileListResponse,
  LibraryGetRootsResponse,
  LibraryQueryResponse,
  ShellOpenWithResponse,
  TitleformatEvalFieldsBatchResponse,
} from 'foo-webview-sdk';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

type FbSdk = typeof fbSdk;
type EvalFieldsBatchFields = Parameters<FbSdk['titleformat']['evalFieldsBatch']>[1];
type EvalFieldsBatchResultRow = Extract<
  TitleformatEvalFieldsBatchResponse,
  { success: true }
>['results'][number];

const sdkMock = vi.hoisted(() => ({
  isAvailable: vi.fn<() => boolean>(() => true),
  library: {
    query:
      vi.fn<
        (
          query: string,
          sort?: string,
          limit?: number,
          fields?: string[],
        ) => Promise<LibraryQueryResponse>
      >(),
    getRoots: vi.fn<() => Promise<LibraryGetRootsResponse>>(),
  },
  titleformat: {
    evalFieldsBatch:
      vi.fn<
        (
          paths: string[],
          fields: EvalFieldsBatchFields,
        ) => Promise<TitleformatEvalFieldsBatchResponse>
      >(),
  },
  file: {
    list: vi.fn<
      (path: string, opts?: { pattern?: string; recursive?: boolean }) => Promise<FileListResponse>
    >(),
  },
  shell: {
    openWith: vi.fn<(path: string) => Promise<ShellOpenWithResponse>>(),
  },
  dialog: {
    openFolder: vi.fn<(opts?: DialogOpenFolderParams) => Promise<DialogOpenFolderResponse>>(),
  },
}));

vi.mock('foo-webview-sdk', () => ({ default: sdkMock }));

import {
  CLASSICAL_TITLEFORMAT_FIELDS,
  clearClassicalTagCache,
  DEFAULT_HYDRATE_CHUNK_SIZE,
  EXPLICIT_MODE_QUERY,
  getLibraryRoots,
  hydrateClassicalTags,
  invalidateClassicalTagCache,
  listAlbumPdfBooklets,
  openBookletPdf,
  pickClassicalFolder,
  queryExplicitModePaths,
} from '@/classical/bridge';

function makeBatchRow(path: string, fields: Record<string, string> = {}): EvalFieldsBatchResultRow {
  return Object.assign(
    { path, success: true, infoAvailable: true },
    fields,
  ) as EvalFieldsBatchResultRow;
}

describe('classical/bridge — titleformat fields & queryExplicitModePaths', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clearClassicalTagCache();
    sdkMock.isAvailable.mockReturnValue(true);
  });

  it('defines the complete classical titleformat field map with bitDepth and encoding', () => {
    expect(CLASSICAL_TITLEFORMAT_FIELDS.bitDepth).toBe('$info(bitspersample)');
    expect(CLASSICAL_TITLEFORMAT_FIELDS.encoding).toBe('$info(encoding)');
    expect(Object.keys(CLASSICAL_TITLEFORMAT_FIELDS).sort()).toEqual([
      'atelierMode',
      'bitDepth',
      'catalogNumber',
      'composer',
      'conductor',
      'contentGroup',
      'discSubtitle',
      'encoding',
      'ensemble',
      'form',
      'grouping',
      'movement',
      'movementName',
      'orchestra',
      'performer',
      'period',
      'style',
      'work',
    ]);
  });

  it('queries %atelier_mode% PRESENT in a single IPC call and deduplicates track keys', async () => {
    sdkMock.library.query.mockResolvedValueOnce({
      success: true,
      total: 3,
      tracks: [
        { path: 'C:\\Music\\A\\01.flac', subsong: 0 },
        { path: 'C:\\Music\\A\\01.flac', subsong: 0 },
        { path: 'C:\\Music\\B\\Cue.flac', subsong: 2 },
      ],
    });

    const paths = await queryExplicitModePaths();
    expect(sdkMock.library.query).toHaveBeenCalledTimes(1);
    expect(sdkMock.library.query).toHaveBeenCalledWith(EXPLICIT_MODE_QUERY, '', 100_000, [
      'path',
      'subsong',
    ]);
    expect(paths).toEqual(['C:\\Music\\A\\01.flac', 'C:\\Music\\B\\Cue.flac|subsong:2']);
  });

  it('returns empty array safely when host is unavailable, fails, or throws', async () => {
    sdkMock.isAvailable.mockReturnValueOnce(false);
    expect(await queryExplicitModePaths()).toEqual([]);
    expect(sdkMock.library.query).not.toHaveBeenCalled();

    sdkMock.library.query.mockResolvedValueOnce({
      success: false,
      code: 'LIBRARY_DISABLED',
      error: 'Library disabled',
    });
    expect(await queryExplicitModePaths()).toEqual([]);

    sdkMock.library.query.mockRejectedValueOnce(new Error('IPC timeout'));
    expect(await queryExplicitModePaths()).toEqual([]);
  });
});

describe('classical/bridge — hydrateClassicalTags chunking, caching, invalidation & AbortSignal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clearClassicalTagCache();
    sdkMock.isAvailable.mockReturnValue(true);
  });

  it('chunks 750 tracks into 3 IPC calls (300 + 300 + 150) and serves the second call from memory cache', async () => {
    expect(DEFAULT_HYDRATE_CHUNK_SIZE).toBe(300);

    const tracks = Array.from({ length: 750 }, (_, idx) =>
      makeTrack({
        handle: `h-${idx}`,
        path: `C:\\Music\\Classical\\Track_${idx.toString().padStart(4, '0')}.flac`,
      }),
    );

    sdkMock.titleformat.evalFieldsBatch.mockImplementation(async (paths) => ({
      success: true,
      total: paths.length,
      successCount: paths.length,
      errorCount: 0,
      results: paths.map((p, i) =>
        makeBatchRow(p, {
          composer: 'Ludwig van Beethoven',
          work: 'Symphony No. 9 in D minor, Op. 125',
          catalogNumber: 'Op. 125',
          conductor: i === 0 ? 'Herbert von Karajan' : '?',
          orchestra: 'Berliner Philharmoniker',
          bitDepth: '24',
          encoding: 'LOSSLESS',
        }),
      ),
    }));

    const first = await hydrateClassicalTags(tracks);
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(3);
    expect(sdkMock.titleformat.evalFieldsBatch.mock.calls[0][0]).toHaveLength(300);
    expect(sdkMock.titleformat.evalFieldsBatch.mock.calls[1][0]).toHaveLength(300);
    expect(sdkMock.titleformat.evalFieldsBatch.mock.calls[2][0]).toHaveLength(150);
    expect(sdkMock.titleformat.evalFieldsBatch.mock.calls[0][1]).toEqual(
      CLASSICAL_TITLEFORMAT_FIELDS,
    );

    expect(first.size).toBe(750);
    expect(first.get(tracks[0].path)).toEqual({
      composer: 'Ludwig van Beethoven',
      work: 'Symphony No. 9 in D minor, Op. 125',
      catalogNumber: 'Op. 125',
      conductor: 'Herbert von Karajan',
      orchestra: 'Berliner Philharmoniker',
      bitDepth: 24,
      encoding: 'lossless',
    });
    // '?' values are omitted cleanly
    expect(first.get(tracks[1].path)?.conductor).toBeUndefined();

    // Second call hits memory cache with zero IPC calls
    const second = await hydrateClassicalTags(tracks);
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(3);
    expect(second.size).toBe(750);
    expect(second.get(tracks[749].path)?.composer).toBe('Ludwig van Beethoven');

    // Force refresh bypasses cache
    await hydrateClassicalTags([tracks[0]], { force: true });
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(4);
    expect(sdkMock.titleformat.evalFieldsBatch.mock.calls[3][0]).toEqual([tracks[0].path]);
  });

  it('supports partial cache invalidation across casing, file:// URIs, and cue subsongs', async () => {
    const t1 = makeTrack({ path: 'C:\\Music\\Classical\\Bach.flac', subsong: 0 });
    const t2 = makeTrack({ path: 'C:\\Music\\Classical\\CueSheet.flac', subsong: 1 });
    const t3 = makeTrack({ path: 'C:\\Music\\Classical\\CueSheet.flac', subsong: 2 });

    let callNum = 0;
    sdkMock.titleformat.evalFieldsBatch.mockImplementation(async (paths) => {
      callNum++;
      return {
        success: true,
        total: paths.length,
        successCount: paths.length,
        errorCount: 0,
        results: paths.map((p) =>
          makeBatchRow(p, {
            composer: `Composer v${callNum}`,
            bitDepth: '16',
          }),
        ),
      };
    });

    const initial = await hydrateClassicalTags([t1, t2, t3]);
    expect(initial.get(t1.path)?.composer).toBe('Composer v1');
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    // Invalidate only CueSheet.flac (all subsongs) via normalized file:/// URI
    invalidateClassicalTagCache(['file:///c:/music/classical/cuesheet.flac']);

    const refreshed = await hydrateClassicalTags([t1, t2, t3]);
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
    expect(sdkMock.titleformat.evalFieldsBatch.mock.calls[1][0]).toEqual([
      'C:\\Music\\Classical\\CueSheet.flac|subsong:1',
      'C:\\Music\\Classical\\CueSheet.flac|subsong:2',
    ]);
    // t1 stayed cached from v1 while both cue subsongs updated to v2
    expect(refreshed.get(t1.path)?.composer).toBe('Composer v1');
    expect(refreshed.get('C:\\Music\\Classical\\CueSheet.flac|subsong:1')?.composer).toBe(
      'Composer v2',
    );
    expect(refreshed.get('C:\\Music\\Classical\\CueSheet.flac|subsong:2')?.composer).toBe(
      'Composer v2',
    );

    // Subsong-specific invalidation only drops that single subsong
    invalidateClassicalTagCache(['C:\\Music\\Classical\\CueSheet.flac|subsong:2']);
    const afterSubsongInv = await hydrateClassicalTags([t2, t3]);
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(3);
    expect(sdkMock.titleformat.evalFieldsBatch.mock.calls[2][0]).toEqual([
      'C:\\Music\\Classical\\CueSheet.flac|subsong:2',
    ]);
    expect(afterSubsongInv.get('C:\\Music\\Classical\\CueSheet.flac|subsong:1')?.composer).toBe(
      'Composer v2',
    );
    expect(afterSubsongInv.get('C:\\Music\\Classical\\CueSheet.flac|subsong:2')?.composer).toBe(
      'Composer v3',
    );

    // Calling invalidateClassicalTagCache() without arguments clears everything
    invalidateClassicalTagCache();
    await hydrateClassicalTags([t1]);
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(4);
  });

  it('prevents stale in-flight hydration results from repopulating cache after clearClassicalTagCache', async () => {
    const tr = makeTrack({ path: 'C:\\Music\\Classical\\Race.flac' });
    const deferred = createDeferred<TitleformatEvalFieldsBatchResponse>();

    sdkMock.titleformat.evalFieldsBatch
      .mockReturnValueOnce(deferred.promise)
      .mockResolvedValueOnce({
        success: true,
        total: 1,
        successCount: 1,
        errorCount: 0,
        results: [makeBatchRow(tr.path, { composer: 'Fresh Composer' })],
      });

    const staleCall = hydrateClassicalTags([tr]);
    await Promise.resolve();
    clearClassicalTagCache();

    deferred.resolve({
      success: true,
      total: 1,
      successCount: 1,
      errorCount: 0,
      results: [makeBatchRow(tr.path, { composer: 'Stale Composer' })],
    });
    await staleCall;

    const fresh = await hydrateClassicalTags([tr]);
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
    expect(fresh.get(tr.path)?.composer).toBe('Fresh Composer');
  });

  it('respects AbortSignal before starting and between chunks', async () => {
    const tracks = Array.from({ length: 10 }, (_, idx) =>
      makeTrack({ path: `C:\\Music\\Classical\\Abort_${idx}.flac` }),
    );

    // Pre-aborted controller makes 0 IPC calls
    const preAborted = new AbortController();
    preAborted.abort();
    const empty = await hydrateClassicalTags(tracks, { chunkSize: 3, signal: preAborted.signal });
    expect(empty.size).toBe(0);
    expect(sdkMock.titleformat.evalFieldsBatch).not.toHaveBeenCalled();

    // Abort during chunk 1 prevents chunks 2..4 from being invoked
    const controller = new AbortController();
    sdkMock.titleformat.evalFieldsBatch.mockImplementation(async (paths) => {
      controller.abort();
      return {
        success: true,
        total: paths.length,
        successCount: paths.length,
        errorCount: 0,
        results: paths.map((p) => makeBatchRow(p, { composer: 'Mozart' })),
      };
    });

    const aborted = await hydrateClassicalTags(tracks, {
      chunkSize: 3,
      signal: controller.signal,
    });
    expect(sdkMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);
    expect(aborted.size).toBe(0);
  });

  it('skips rows where infoAvailable is false and handles IPC failures without throwing', async () => {
    const t1 = makeTrack({ path: 'C:\\Music\\Classical\\Good.flac' });
    const t2 = makeTrack({ path: 'C:\\Music\\Classical\\Unavailable.flac' });

    sdkMock.titleformat.evalFieldsBatch.mockResolvedValueOnce({
      success: true,
      total: 2,
      successCount: 1,
      errorCount: 1,
      results: [
        makeBatchRow(t1.path, { composer: 'Mahler', bitDepth: '0' }),
        { path: t2.path, success: true, infoAvailable: false } as EvalFieldsBatchResultRow,
      ],
    });

    const map = await hydrateClassicalTags([t1, t2]);
    expect(map.has(t1.path)).toBe(true);
    expect(map.get(t1.path)?.bitDepth).toBeNull();
    expect(map.has(t2.path)).toBe(false);

    sdkMock.titleformat.evalFieldsBatch.mockRejectedValueOnce(new Error('bridge crash'));
    const failed = await hydrateClassicalTags([t2]);
    expect(failed.size).toBe(0);
  });
});

describe('classical/bridge — PDF booklets, folder picker & library roots', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sdkMock.isAvailable.mockReturnValue(true);
  });

  it('lists and resolves only .pdf files in an album directory', async () => {
    sdkMock.file.list.mockResolvedValueOnce({
      success: true,
      files: [
        'Digital Booklet.pdf',
        'notes.PDF',
        'readme.txt',
        'fake.pdf.exe',
        'C:\\Music\\Classical\\Alb\\AlreadyAbsolute.pdf',
        'notes.pdf',
      ],
      directories: ['Scans'],
      items: [],
    });

    const booklets = await listAlbumPdfBooklets('C:\\Music\\Classical\\Alb\\');
    expect(sdkMock.file.list).toHaveBeenCalledWith('C:\\Music\\Classical\\Alb\\', {
      pattern: '*.pdf',
    });
    expect(booklets).toEqual([
      'C:\\Music\\Classical\\Alb\\AlreadyAbsolute.pdf',
      'C:\\Music\\Classical\\Alb\\Digital Booklet.pdf',
      'C:\\Music\\Classical\\Alb\\notes.PDF',
    ]);
  });

  it('opens valid .pdf booklets and strictly blocks .exe, .bat, scripts, URLs, and malformed paths', async () => {
    sdkMock.shell.openWith.mockResolvedValue({ success: true });

    // Rejected before touching IPC
    const forbidden = [
      'C:\\Music\\Classical\\installer.exe',
      'C:\\Music\\Classical\\run.bat',
      'C:\\Music\\Classical\\run.CMD',
      'C:\\Music\\Classical\\script.ps1',
      'C:\\Music\\Classical\\booklet.pdf.exe',
      'C:\\Music\\Classical\\shortcut.lnk',
      'https://example.com/booklet.pdf',
      'javascript:alert(1).pdf',
      'C:\\Music\\Classical\\.pdf',
      'C:\\Music\\Classical\\evil.pdf\0.exe',
      '   ',
    ];

    for (const candidate of forbidden) {
      expect(await openBookletPdf(candidate)).toBe(false);
    }
    expect(sdkMock.shell.openWith).not.toHaveBeenCalled();

    // Valid local PDFs pass through
    expect(await openBookletPdf('C:\\Music\\Classical\\Booklet.pdf')).toBe(true);
    expect(sdkMock.shell.openWith).toHaveBeenCalledWith('C:\\Music\\Classical\\Booklet.pdf');

    expect(await openBookletPdf('file:///C:/Music/Classical/Liner%20Notes.PDF')).toBe(true);
    expect(sdkMock.shell.openWith).toHaveBeenLastCalledWith('C:/Music/Classical/Liner Notes.PDF');

    // Host failure returns false cleanly
    sdkMock.shell.openWith.mockResolvedValueOnce({
      success: false,
      code: 'PERMISSION_DENIED',
      error: 'Denied',
    });
    expect(await openBookletPdf('C:\\Music\\Classical\\Booklet.pdf')).toBe(false);
  });

  it('picks a classical folder via fb.dialog.openFolder and handles cancellation/errors', async () => {
    sdkMock.dialog.openFolder.mockResolvedValueOnce({
      success: true,
      canceled: false,
      folderPath: 'D:\\Audio\\Classical',
    });
    expect(await pickClassicalFolder({ title: 'Select Classical Folder' })).toBe(
      'D:\\Audio\\Classical',
    );
    expect(sdkMock.dialog.openFolder).toHaveBeenCalledWith({
      title: 'Select Classical Folder',
    });

    sdkMock.dialog.openFolder.mockResolvedValueOnce({
      success: true,
      canceled: true,
      folderPath: '',
    });
    expect(await pickClassicalFolder()).toBeNull();

    sdkMock.isAvailable.mockReturnValueOnce(false);
    expect(await pickClassicalFolder()).toBeNull();
  });

  it('fetches configured library roots via fb.library.getRoots safely', async () => {
    sdkMock.library.getRoots.mockResolvedValueOnce({
      success: true,
      enabled: true,
      total: 1,
      indexedTracks: 420,
      skippedTracks: 0,
      fromCache: true,
      roots: [
        {
          id: 'D:\\Music',
          displayName: 'Music',
          rawPath: 'D:\\Music',
          absolutePath: 'D:\\Music',
          trackCount: 420,
        },
      ],
    });

    const roots = await getLibraryRoots();
    expect(roots).toHaveLength(1);
    expect(roots[0].absolutePath).toBe('D:\\Music');

    sdkMock.library.getRoots.mockResolvedValueOnce({
      success: true,
      enabled: false,
      total: 0,
      indexedTracks: 0,
      skippedTracks: 0,
      fromCache: false,
      roots: [],
    });
    expect(await getLibraryRoots()).toEqual([]);

    sdkMock.library.getRoots.mockRejectedValueOnce(new Error('failed'));
    expect(await getLibraryRoots()).toEqual([]);
  });
});
