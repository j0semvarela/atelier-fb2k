// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { buildClassicalIndex } from '@/classical/classicalIndex';
import {
  clearClassicalTagCache,
  hydrateClassicalTags,
  writeWorkTagBatch,
} from '@/classical/bridge';
import { normalizeClassicalTracks } from '@/classical/normalizer';
import { GroupAsWorkModal } from '@/components/classical/GroupAsWorkModal';
import { OpusAlbumDetailView } from '@/components/classical/OpusAlbumDetailView';

describe('writeWorkTagBatch & GroupAsWorkModal', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearClassicalTagCache();
    fbMock.isAvailable.mockReturnValue(true);
  });

  afterEach(() => {
    clearClassicalTagCache();
    vi.restoreAllMocks();
  });

  it('validates input, writes WORK/COMPOSER/MOVEMENTNAME via fb.metadata.writeBatch, and immediately invalidates classical tag cache', async () => {
    const t1 = makeTrack({ path: 'D:\\Classical\\Eclipse\\03.flac', subsong: 0, trackNumber: 3 });
    const t2 = makeTrack({ path: 'D:\\Classical\\Eclipse\\04.flac', subsong: 2, trackNumber: 4 });

    // Input validation
    expect(await writeWorkTagBatch([], 'Carmen Fantasy')).toEqual({
      ok: false,
      updatedCount: 0,
      error: 'At least one track must be selected',
    });
    expect(await writeWorkTagBatch([t1], '   ')).toEqual({
      ok: false,
      updatedCount: 0,
      error: 'Work title is required',
    });
    expect(fbMock.metadata.writeBatch).not.toHaveBeenCalled();

    // Populate cache first so we can assert immediate invalidation
    fbMock.titleformat.evalFieldsBatch.mockResolvedValue({
      success: true,
      results: [
        { path: t1.path, success: true, infoAvailable: true, work: 'Old Work' },
        { path: `${t2.path}|subsong:2`, success: true, infoAvailable: true, work: 'Old Work' },
      ],
    });
    await hydrateClassicalTags([t1, t2]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    const res = await writeWorkTagBatch([t1, t2], '  Carmen Fantasy, Op. 25  ', {
      composer: 'Pablo de Sarasate',
      movementNames: ['Introduction. Allegro moderato', 'I. Moderato'],
    });

    expect(res).toEqual({ ok: true, updatedCount: 2 });
    expect(fbMock.metadata.writeBatch).toHaveBeenCalledWith([
      {
        path: t1.path,
        tags: {
          WORK: 'Carmen Fantasy, Op. 25',
          COMPOSER: 'Pablo de Sarasate',
          MOVEMENTNAME: 'Introduction. Allegro moderato',
        },
      },
      {
        path: t2.path,
        cueIndex: 2,
        tags: {
          WORK: 'Carmen Fantasy, Op. 25',
          COMPOSER: 'Pablo de Sarasate',
          MOVEMENTNAME: 'I. Moderato',
        },
      },
    ]);

    // Cache was invalidated -> subsequent hydrateClassicalTags triggers a fresh IPC fetch
    await hydrateClassicalTags([t1, t2]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);
  });

  it('falls back sequentially to fb.metadata.write when writeBatch returns NOT_SUPPORTED and handles errors safely', async () => {
    const t1 = makeTrack({ path: 'D:\\Classical\\Eclipse\\03.flac', subsong: 0 });
    const t2 = makeTrack({ path: 'D:\\Classical\\Eclipse\\04.flac', subsong: 0 });

    fbMock.metadata.writeBatch.mockResolvedValueOnce({
      success: false,
      code: 'NOT_SUPPORTED',
      error: 'Batch writes not supported by host',
    });

    const fallbackRes = await writeWorkTagBatch([t1, t2], 'Carmen Fantasy, Op. 25');
    expect(fallbackRes).toEqual({ ok: true, updatedCount: 2 });
    expect(fbMock.metadata.write).toHaveBeenCalledTimes(2);
    expect(fbMock.metadata.write).toHaveBeenNthCalledWith(
      1,
      t1.path,
      { WORK: 'Carmen Fantasy, Op. 25' },
      undefined,
    );

    // Non-NOT_SUPPORTED failure reports error cleanly
    fbMock.metadata.writeBatch.mockResolvedValueOnce({
      success: false,
      code: 'OPERATION_FAILED',
      error: 'File is read-only',
    });
    const failedRes = await writeWorkTagBatch([t1], 'Carmen Fantasy, Op. 25');
    expect(failedRes).toEqual({ ok: false, updatedCount: 0, error: 'File is read-only' });
  });

  it('renders GroupAsWorkModal, supports track selection/deselection, writes batch tags, and handles errors', async () => {
    const tracks = [
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\03.flac',
        title: 'Introduction. Allegro moderato',
        trackNumber: 3,
        duration: 130,
      }),
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\04.flac',
        title: 'I. Moderato',
        trackNumber: 4,
        duration: 145,
      }),
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\05.flac',
        title: 'II. Lento assai',
        trackNumber: 5,
        duration: 160,
      }),
    ];

    const onClose = vi.fn();
    const onTagsUpdated = vi.fn();
    const onToast = vi.fn();

    render(
      <GroupAsWorkModal
        isOpen
        tracks={tracks}
        albumTitle="Eclipse"
        onClose={onClose}
        onTagsUpdated={onTagsUpdated}
        onToast={onToast}
      />,
    );

    const workInput = screen.getByLabelText('Work title');
    const composerInput = screen.getByLabelText('Composer (optional)');
    const submitBtn = screen.getByRole('button', { name: /Group 3 tracks/i });
    expect(submitBtn).toBeDisabled();

    // Enter work title & composer
    fireEvent.change(workInput, { target: { value: 'Carmen Fantasy, Op. 25' } });
    fireEvent.change(composerInput, { target: { value: 'Pablo de Sarasate' } });
    expect(submitBtn).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent(
      '3 tracks will be grouped under “Carmen Fantasy, Op. 25”',
    );

    // Uncheck the third track -> preview updates to 2 tracks
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(3);
    fireEvent.click(checkboxes[2]);
    expect(screen.getByRole('status')).toHaveTextContent(
      '2 tracks will be grouped under “Carmen Fantasy, Op. 25”',
    );
    expect(screen.getByRole('button', { name: /Group 2 tracks/i })).toBeEnabled();

    // Simulate failure first -> shows alert and keeps modal open
    fbMock.metadata.writeBatch.mockResolvedValueOnce({
      success: false,
      code: 'OPERATION_FAILED',
      error: 'Permission denied',
    });

    fireEvent.click(screen.getByRole('button', { name: /Group 2 tracks/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Permission denied');
    expect(onClose).not.toHaveBeenCalled();
    expect(onTagsUpdated).not.toHaveBeenCalled();

    // Retry succeeds -> invokes writeBatch (which emits metadata:writeComplete), onTagsUpdated, onToast, and onClose
    fireEvent.click(screen.getByRole('button', { name: /Group 2 tracks/i }));

    await waitFor(() => {
      expect(onTagsUpdated).toHaveBeenCalledWith({
        workTitle: 'Carmen Fantasy, Op. 25',
        updatedCount: 2,
      });
    });
    expect(onToast).toHaveBeenCalledWith('Grouped 2 tracks as “Carmen Fantasy, Op. 25”');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fbMock.metadata.writeBatch).toHaveBeenLastCalledWith([
      {
        path: tracks[0].path,
        tags: { WORK: 'Carmen Fantasy, Op. 25', COMPOSER: 'Pablo de Sarasate' },
      },
      {
        path: tracks[1].path,
        tags: { WORK: 'Carmen Fantasy, Op. 25', COMPOSER: 'Pablo de Sarasate' },
      },
    ]);
  });

  it('awaits metadata:writeComplete before resolving and reports async error/abort outcomes accurately', async () => {
    const t1 = makeTrack({ path: 'D:\\Classical\\Eclipse\\03.flac', subsong: 0 });
    const t2 = makeTrack({ path: 'D:\\Classical\\Eclipse\\04.flac', subsong: 2 });

    // Seed classical tag cache for both tracks
    fbMock.titleformat.evalFieldsBatch.mockResolvedValue({
      success: true,
      results: [
        { path: t1.path, success: true, infoAvailable: true, work: 'Cached Work' },
        { path: `${t2.path}|subsong:2`, success: true, infoAvailable: true, work: 'Cached Work' },
      ],
    });
    await hydrateClassicalTags([t1, t2]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);

    // 1. Batch write dispatches immediately, but disk completion arrives asynchronously with 1 success + 1 error
    fbMock.metadata.writeBatch.mockImplementationOnce(async () => ({
      success: true as const,
      successCount: 2,
      failCount: 0,
      errors: [],
    }));

    let settled = false;
    const writePromise = writeWorkTagBatch([t1, t2], 'Carmen Fantasy, Op. 25').then((res) => {
      settled = true;
      return res;
    });

    await waitFor(() => {
      expect(fbMock.metadata.writeBatch).toHaveBeenCalledTimes(1);
    });
    expect(settled).toBe(false);

    // First track succeeds on disk; second track fails (e.g. locked / read-only)
    fbMock.emit('metadata:writeComplete', {
      operation: 'write',
      path: t1.path,
      subsong: 0,
      code: 0,
      success: true,
      status: 'success',
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    fbMock.emit('metadata:writeComplete', {
      operation: 'write',
      path: t2.path,
      subsong: 2,
      code: 2,
      success: false,
      status: 'error',
    });

    const partialRes = await writePromise;
    expect(partialRes).toEqual({
      ok: false,
      updatedCount: 1,
      error: 'Metadata write failed (error, code 2)',
    });

    // Only t1 (which succeeded on disk) had its cache invalidated; t2 remains cached
    await hydrateClassicalTags([t2]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(1);
    await hydrateClassicalTags([t1]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);

    // 2. Async abort on batch write returns failure and does not invalidate cache
    fbMock.metadata.writeBatch.mockImplementationOnce(async () => {
      queueMicrotask(() => {
        fbMock.emit('metadata:writeComplete', {
          operation: 'write',
          path: t2.path,
          subsong: 2,
          code: 1,
          success: false,
          status: 'aborted',
        });
      });
      return { success: true as const, successCount: 1, failCount: 0, errors: [] };
    });

    const abortedRes = await writeWorkTagBatch([t2], 'Carmen Fantasy, Op. 25');
    expect(abortedRes).toEqual({
      ok: false,
      updatedCount: 0,
      error: 'Metadata write aborted',
    });
    await hydrateClassicalTags([t2]);
    expect(fbMock.titleformat.evalFieldsBatch).toHaveBeenCalledTimes(2);

    // 3. Sequential fallback via writeTrackMetadata also propagates async writeComplete failure
    fbMock.metadata.writeBatch.mockResolvedValueOnce({
      success: false,
      code: 'NOT_SUPPORTED',
      error: 'Batch writes not supported',
    });
    fbMock.metadata.write.mockImplementationOnce(async (path) => {
      queueMicrotask(() => {
        fbMock.emit('metadata:writeComplete', {
          operation: 'write',
          path,
          subsong: 0,
          code: 2,
          success: false,
          status: 'error',
        });
      });
      return {
        success: true as const,
        path,
        handlePath: path,
        subsong: 0,
        dispatched: true,
        note: 'Write queued',
      };
    });

    const seqFailRes = await writeWorkTagBatch([t1], 'Carmen Fantasy, Op. 25');
    expect(seqFailRes).toEqual({
      ok: false,
      updatedCount: 0,
      error: 'Metadata write failed (error, code 2)',
    });
  });

  it('preserves user edits across parent re-renders and blocks close/re-submit while saving', async () => {
    const baseTracks = [
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\03.flac',
        title: 'Introduction. Allegro moderato',
        trackNumber: 3,
        duration: 130,
      }),
      makeTrack({
        path: 'D:\\Classical\\Eclipse\\04.flac',
        title: 'I. Moderato',
        trackNumber: 4,
        duration: 145,
      }),
    ];

    const onClose = vi.fn();
    const onTagsUpdated = vi.fn();
    const onToast = vi.fn();

    const { rerender } = render(
      <GroupAsWorkModal
        isOpen
        tracks={baseTracks}
        albumTitle="Eclipse"
        onClose={onClose}
        onTagsUpdated={onTagsUpdated}
        onToast={onToast}
      />,
    );

    const workInput = screen.getByLabelText('Work title') as HTMLInputElement;
    const composerInput = screen.getByLabelText('Composer (optional)') as HTMLInputElement;
    fireEvent.change(workInput, { target: { value: 'Carmen Fantasy, Op. 25' } });
    fireEvent.change(composerInput, { target: { value: 'Pablo de Sarasate' } });

    // Uncheck second track
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    fireEvent.click(checkboxes[1]);
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[1].checked).toBe(false);

    // Simulate parent re-render passing a new array instance (e.g. playback track change)
    rerender(
      <GroupAsWorkModal
        isOpen
        tracks={[...baseTracks]}
        albumTitle="Eclipse"
        onClose={onClose}
        onTagsUpdated={onTagsUpdated}
        onToast={onToast}
      />,
    );

    // User input and track selection must remain intact
    expect((screen.getByLabelText('Work title') as HTMLInputElement).value).toBe(
      'Carmen Fantasy, Op. 25',
    );
    expect((screen.getByLabelText('Composer (optional)') as HTMLInputElement).value).toBe(
      'Pablo de Sarasate',
    );
    const updatedCheckboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(updatedCheckboxes[0].checked).toBe(true);
    expect(updatedCheckboxes[1].checked).toBe(false);

    // Hold writeComplete so modal stays in saving state
    fbMock.metadata.writeBatch.mockImplementationOnce(async () => ({
      success: true as const,
      successCount: 1,
      failCount: 0,
      errors: [],
    }));

    const form = screen.getByRole('button', { name: /Group 1 track/i }).closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByText('Saving…')).toBeTruthy();
      expect(fbMock.metadata.writeBatch).toHaveBeenCalledTimes(1);
    });

    // Duplicate submit while saving must be ignored by savingRef guard
    fireEvent.submit(form);
    expect(fbMock.metadata.writeBatch).toHaveBeenCalledTimes(1);

    // Escape, close X button, and backdrop click must all be blocked while saving
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByLabelText('Close Group as Work dialog'));
    const backdrop = screen.getByRole('dialog');
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    // Parent re-render mid-save must not clear saving state
    rerender(
      <GroupAsWorkModal
        isOpen
        tracks={[...baseTracks]}
        albumTitle="Eclipse"
        onClose={onClose}
        onTagsUpdated={onTagsUpdated}
        onToast={onToast}
      />,
    );
    expect(screen.getByText('Saving…')).toBeTruthy();

    // Complete async disk write -> modal finishes and closes
    fbMock.emit('metadata:writeComplete', {
      operation: 'write',
      path: baseTracks[0].path,
      subsong: 0,
      code: 0,
      success: true,
      status: 'success',
    });

    await waitFor(() => {
      expect(onTagsUpdated).toHaveBeenCalledWith({
        workTitle: 'Carmen Fantasy, Op. 25',
        updatedCount: 1,
      });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('OpusAlbumDetailView keeps GroupAsWorkModal edits intact across playback re-renders and forwards album track keys on save', async () => {
    const t1 = makeTrack({
      path: 'D:\\Classical\\Eclipse\\03.flac',
      absolutePath: 'D:\\Classical\\Eclipse\\03.flac',
      title: 'Introduction. Allegro moderato',
      artist: 'Hilary Hahn',
      album: 'Eclipse',
      albumArtist: 'Hilary Hahn',
      genre: 'Classical',
      trackNumber: 3,
      discNumber: 1,
      duration: 130,
    });
    const t2 = makeTrack({
      path: 'D:\\Classical\\Eclipse\\04.flac',
      absolutePath: 'D:\\Classical\\Eclipse\\04.flac',
      title: 'I. Moderato',
      artist: 'Hilary Hahn',
      album: 'Eclipse',
      albumArtist: 'Hilary Hahn',
      genre: 'Classical',
      trackNumber: 4,
      discNumber: 1,
      duration: 145,
    });
    const normalized = normalizeClassicalTracks([t1, t2]);
    const index = buildClassicalIndex(normalized);
    const album = index.albums[0];
    expect(album).toBeDefined();

    const onTagsUpdated = vi.fn();
    const onToast = vi.fn();

    const { rerender } = render(
      <OpusAlbumDetailView
        album={album}
        currentTrackKey={t1.path}
        isPlaying={true}
        cacheVersion={0}
        onBack={vi.fn()}
        onPlayAlbum={vi.fn()}
        onPlayDisc={vi.fn()}
        onQueueAlbum={vi.fn()}
        onTagsUpdated={onTagsUpdated}
        onToast={onToast}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Group as Work/i }));
    const workInput = (await screen.findByLabelText('Work title')) as HTMLInputElement;
    fireEvent.change(workInput, { target: { value: 'Carmen Fantasy, Op. 25' } });

    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    fireEvent.click(checkboxes[1]);

    // Simulate playback advancing to track 2 & pausing while modal is open
    rerender(
      <OpusAlbumDetailView
        album={album}
        currentTrackKey={t2.path}
        isPlaying={false}
        cacheVersion={0}
        onBack={vi.fn()}
        onPlayAlbum={vi.fn()}
        onPlayDisc={vi.fn()}
        onQueueAlbum={vi.fn()}
        onTagsUpdated={onTagsUpdated}
        onToast={onToast}
      />,
    );

    expect((screen.getByLabelText('Work title') as HTMLInputElement).value).toBe(
      'Carmen Fantasy, Op. 25',
    );
    expect((screen.getAllByRole('checkbox') as HTMLInputElement[])[1].checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Group 1 track/i }));

    await waitFor(() => {
      expect(onTagsUpdated).toHaveBeenCalledWith([t1.path, t2.path]);
    });
    expect(onToast).toHaveBeenCalledWith('Grouped 1 track as “Carmen Fantasy, Op. 25”');
  });
});
