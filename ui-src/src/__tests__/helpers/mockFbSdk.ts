import { vi } from 'vitest';

type EventHandler = (data?: unknown) => void;

export interface MockFbSdk {
  isAvailable: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  emit: (event: string, data?: unknown) => void;
  listenerCount: (event?: string) => number;
  clearListeners: () => void;
  player: {
    getState: ReturnType<typeof vi.fn>;
    getCurrentTrack: ReturnType<typeof vi.fn>;
    getPosition: ReturnType<typeof vi.fn>;
    getVolume: ReturnType<typeof vi.fn>;
    getOrder: ReturnType<typeof vi.fn>;
    getStopAfterCurrent: ReturnType<typeof vi.fn>;
    getPlayingPlaylist: ReturnType<typeof vi.fn>;
    getCurrentTrackIndex: ReturnType<typeof vi.fn>;
    toggle: ReturnType<typeof vi.fn>;
    next: ReturnType<typeof vi.fn>;
    prev: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    seek: ReturnType<typeof vi.fn>;
    setVolume: ReturnType<typeof vi.fn>;
    mute: ReturnType<typeof vi.fn>;
    toggleMute: ReturnType<typeof vi.fn>;
    setOrder: ReturnType<typeof vi.fn>;
    toggleStopAfterCurrent: ReturnType<typeof vi.fn>;
    playPaths: ReturnType<typeof vi.fn>;
  };
  dnd: {
    getPaths: ReturnType<typeof vi.fn>;
    getPathsAsync: ReturnType<typeof vi.fn>;
  };
  library: {
    getStatus: ReturnType<typeof vi.fn>;
    getAll: ReturnType<typeof vi.fn>;
    enumerateTracks: ReturnType<typeof vi.fn>;
    getChanges: ReturnType<typeof vi.fn>;
    getTracks: ReturnType<typeof vi.fn>;
    getRecentlyAdded: ReturnType<typeof vi.fn>;
    invalidateCache: ReturnType<typeof vi.fn>;
    rescan: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
  };
  rating: {
    get: ReturnType<typeof vi.fn>;
    set: ReturnType<typeof vi.fn>;
  };
  queue: {
    get: ReturnType<typeof vi.fn>;
    getCount: ReturnType<typeof vi.fn>;
    add: ReturnType<typeof vi.fn>;
    addPaths: ReturnType<typeof vi.fn>;
    insertNext: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    playNow: ReturnType<typeof vi.fn>;
  };
  playlist: {
    getAll: ReturnType<typeof vi.fn>;
    getCount: ReturnType<typeof vi.fn>;
    getTracks: ReturnType<typeof vi.fn>;
    getTracksAt: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    createManagedAutoplaylist: ReturnType<typeof vi.fn>;
    rename: ReturnType<typeof vi.fn>;
    duplicate: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    moveTracks: ReturnType<typeof vi.fn>;
    removeTracks: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    addHandles: ReturnType<typeof vi.fn>;
    add: ReturnType<typeof vi.fn>;
    setActive: ReturnType<typeof vi.fn>;
    playTrack: ReturnType<typeof vi.fn>;
    replaceAllAndPlay: ReturnType<typeof vi.fn>;
  };
  metadata: {
    read: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
  };
  shell: {
    showInExplorer: ReturnType<typeof vi.fn>;
  };
  file: {
    read: ReturnType<typeof vi.fn>;
  };
  lyrics: {
    get: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
  };
  http: {
    get: ReturnType<typeof vi.fn>;
  };
  menu: {
    showNativePopup: ReturnType<typeof vi.fn>;
  };
  misc: {
    showPreferences: ReturnType<typeof vi.fn>;
  };
  ui: {
    startDrag: ReturnType<typeof vi.fn>;
    toggleMaximize: ReturnType<typeof vi.fn>;
    toggleFullscreen: ReturnType<typeof vi.fn>;
  };
  keyboard: {
    setReservedKeys: ReturnType<typeof vi.fn>;
  };
  config: {
    getOutputConfig: ReturnType<typeof vi.fn>;
    getOutputDevices: ReturnType<typeof vi.fn>;
    setOutputDevice: ReturnType<typeof vi.fn>;
    setOutputBuffer: ReturnType<typeof vi.fn>;
    getComponents: ReturnType<typeof vi.fn>;
    showLibraryPreferences: ReturnType<typeof vi.fn>;
  };
  dsp: {
    getChain: ReturnType<typeof vi.fn>;
    getPresets: ReturnType<typeof vi.fn>;
    getAvailable: ReturnType<typeof vi.fn>;
    applyPreset: ReturnType<typeof vi.fn>;
    setChain: ReturnType<typeof vi.fn>;
    addDsp: ReturnType<typeof vi.fn>;
    removeDsp: ReturnType<typeof vi.fn>;
    moveDsp: ReturnType<typeof vi.fn>;
  };
  replaygain: {
    getSettings: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    setMode: ReturnType<typeof vi.fn>;
    setPreamp: ReturnType<typeof vi.fn>;
    scan: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  };
  titleformat: {
    eval: ReturnType<typeof vi.fn>;
    evalFieldsBatch: ReturnType<typeof vi.fn>;
  };
  audio: {
    decodePcm: ReturnType<typeof vi.fn>;
    subscribeSpectrum: ReturnType<typeof vi.fn>;
    subscribeStream: ReturnType<typeof vi.fn>;
  };
  artwork: {
    getFb2kUrlByPathBatch: ReturnType<typeof vi.fn>;
    getFb2kUrlByPath: ReturnType<typeof vi.fn>;
    getFb2kUrl: ReturnType<typeof vi.fn>;
    getCurrent: ReturnType<typeof vi.fn>;
    getAvailableArtwork: ReturnType<typeof vi.fn>;
    getFolderImages: ReturnType<typeof vi.fn>;
    getLyrics: ReturnType<typeof vi.fn>;
  };
}

const listenersBySdk = new WeakMap<MockFbSdk, Map<string, Set<EventHandler>>>();

function getListenerMap(sdk: MockFbSdk): Map<string, Set<EventHandler>> {
  let map = listenersBySdk.get(sdk);
  if (!map) {
    map = new Map<string, Set<EventHandler>>();
    listenersBySdk.set(sdk, map);
  }
  return map;
}

function attachEventBus(sdk: MockFbSdk): void {
  const map = getListenerMap(sdk);
  sdk.on.mockImplementation((event: string, handler: EventHandler) => {
    let set = map.get(event);
    if (!set) {
      set = new Set<EventHandler>();
      map.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
      if (set && set.size === 0) {
        map.delete(event);
      }
    };
  });
}

async function* emptyTrackGenerator(): AsyncGenerator<{ tracks: unknown[] }> {
  // Default empty generator for library.enumerateTracks
}

function createDefaultSpectrumSub() {
  const stop = Object.assign(vi.fn(), {
    ready: Promise.resolve({ ok: true as const, output: 'bins' as const }),
  });
  return stop;
}

function createDefaultPcmStream() {
  return {
    subscriptionId: 'stream-1',
    ready: Promise.resolve({ ok: true as const, subscriptionId: 'stream-1' }),
    format: { sampleRate: 48000, channels: 2, capacityFrames: 16384, epoch: 1 },
    ended: false,
    onFormat: vi.fn(() => () => {}),
    onEnded: vi.fn(() => () => {}),
    read: vi.fn(() => null),
    unsubscribe: vi.fn(),
  };
}

export function createMockFbSdk(): MockFbSdk {
  const sdk: MockFbSdk = {
    isAvailable: vi.fn(() => false),
    on: vi.fn(() => () => {}),
    emit: (event: string, data?: unknown) => {
      const set = getListenerMap(sdk).get(event);
      if (!set) return;
      for (const handler of Array.from(set)) {
        handler(data);
      }
    },
    listenerCount: (event?: string) => {
      const map = getListenerMap(sdk);
      if (event !== undefined) {
        return map.get(event)?.size ?? 0;
      }
      let total = 0;
      for (const set of map.values()) {
        total += set.size;
      }
      return total;
    },
    clearListeners: () => {
      getListenerMap(sdk).clear();
    },
    player: {
      getState: vi.fn(async () => ({ success: true, state: 'stopped' as const })),
      getCurrentTrack: vi.fn(async () => ({ success: true, found: false, track: null })),
      getPosition: vi.fn(async () => ({ success: true, position: 0, duration: 0 })),
      getVolume: vi.fn(async () => ({ success: true, volume: 100, volumeDb: 0, isMuted: false })),
      getOrder: vi.fn(async () => ({ success: true, orderName: 'default' as const })),
      getStopAfterCurrent: vi.fn(async () => ({ success: true, enabled: false })),
      getPlayingPlaylist: vi.fn(async () => ({ success: true, found: true, playlist: 0 })),
      getCurrentTrackIndex: vi.fn(async () => ({ success: true, found: false, index: -1 })),
      toggle: vi.fn(async () => ({ success: true })),
      next: vi.fn(async () => ({ success: true })),
      prev: vi.fn(async () => ({ success: true })),
      stop: vi.fn(async () => ({ success: true })),
      seek: vi.fn(async () => ({ success: true })),
      setVolume: vi.fn(async () => ({ success: true })),
      mute: vi.fn(async () => ({ success: true })),
      toggleMute: vi.fn(async () => ({ success: true })),
      setOrder: vi.fn(async (orderName: string) => ({ success: true, orderName })),
      toggleStopAfterCurrent: vi.fn(async () => ({ success: true, enabled: true })),
      playPaths: vi.fn(async () => ({ success: true })),
    },
    dnd: {
      getPaths: vi.fn(() => []),
      getPathsAsync: vi.fn(async () => ({ success: true, paths: [] })),
    },
    library: {
      getStatus: vi.fn(async () => ({ success: true, enabled: true, count: 0, itemCount: 0 })),
      getAll: vi.fn(async () => ({ success: true, tracks: [] })),
      enumerateTracks: vi.fn(() => emptyTrackGenerator()),
      getChanges: vi.fn(async () => ({
        success: true,
        epoch: 'epoch-1',
        revision: 1,
        resync: false,
        changed: [],
        removed: [],
      })),
      getTracks: vi.fn(async () => ({ success: true, tracks: [] })),
      getRecentlyAdded: vi.fn(async () => ({ success: true, tracks: [] })),
      invalidateCache: vi.fn(async () => ({ success: true })),
      rescan: vi.fn(async () => ({ success: true })),
      refresh: vi.fn(async () => ({ success: true })),
    },
    rating: {
      get: vi.fn(async () => ({ success: true, rating: 0 })),
      set: vi.fn(async () => ({ success: true })),
    },
    queue: {
      get: vi.fn(async () => ({ success: true, items: [] })),
      getCount: vi.fn(async () => ({ success: true, count: 0 })),
      add: vi.fn(async () => ({ success: true })),
      addPaths: vi.fn(async () => ({ success: true })),
      insertNext: vi.fn(async () => ({ success: true })),
      remove: vi.fn(async () => ({ success: true })),
      clear: vi.fn(async () => ({ success: true })),
      playNow: vi.fn(async () => ({ success: true })),
    },
    playlist: {
      getAll: vi.fn(async () => ({ success: true, playlists: [] })),
      getCount: vi.fn(async () => ({ success: true, count: 0 })),
      getTracks: vi.fn(async () => ({ success: true, tracks: [] })),
      getTracksAt: vi.fn(async () => ({ success: true, tracks: [] })),
      create: vi.fn(async () => ({ success: true, index: 0, guid: 'pl-1' })),
      createManagedAutoplaylist: vi.fn(async () => ({ success: true, playlistGuid: 'pl-auto-1' })),
      rename: vi.fn(async () => ({ success: true })),
      duplicate: vi.fn(async () => ({ success: true, index: 1, guid: 'pl-copy-1' })),
      remove: vi.fn(async () => ({ success: true })),
      moveTracks: vi.fn(async () => ({ success: true })),
      removeTracks: vi.fn(async () => ({ success: true })),
      clear: vi.fn(async () => ({ success: true })),
      addHandles: vi.fn(async () => ({ success: true, addedCount: 0, countBefore: 0 })),
      add: vi.fn(async () => ({ success: true })),
      setActive: vi.fn(async () => ({ success: true })),
      playTrack: vi.fn(async () => ({ success: true })),
      replaceAllAndPlay: vi.fn(async () => ({ success: true })),
    },
    metadata: {
      read: vi.fn(async () => ({ success: true, tags: {}, info: {} })),
      write: vi.fn(async () => ({ success: true })),
    },
    shell: {
      showInExplorer: vi.fn(async () => ({ success: true })),
    },
    file: {
      read: vi.fn(async () => ({ success: false, error: 'Not found' })),
    },
    lyrics: {
      get: vi.fn(async () => ({ success: true, available: false, lyrics: '' })),
      save: vi.fn(async () => ({ success: true })),
    },
    http: {
      get: vi.fn(async () => ({ success: false, status: 404, body: '' })),
    },
    menu: {
      showNativePopup: vi.fn(async () => ({ success: true })),
    },
    misc: {
      showPreferences: vi.fn(async () => ({ success: true })),
    },
    ui: {
      startDrag: vi.fn(async () => ({ success: true })),
      toggleMaximize: vi.fn(async () => ({ success: true })),
      toggleFullscreen: vi.fn(async () => ({ success: true })),
    },
    keyboard: {
      setReservedKeys: vi.fn(async () => ({ success: true })),
    },
    config: {
      getOutputConfig: vi.fn(async () => ({ success: false })),
      getOutputDevices: vi.fn(async () => ({ success: true, devices: [] })),
      setOutputDevice: vi.fn(async () => ({ success: true })),
      setOutputBuffer: vi.fn(async () => ({ success: true })),
      getComponents: vi.fn(async () => ({ success: true, components: [] })),
      showLibraryPreferences: vi.fn(async () => ({ success: true })),
    },
    dsp: {
      getChain: vi.fn(async () => ({
        success: true,
        dsps: [],
        activePreset: '',
        activePresetIndex: -1,
      })),
      getPresets: vi.fn(async () => ({ success: true, presets: [] })),
      getAvailable: vi.fn(async () => ({ success: true, dsps: [] })),
      applyPreset: vi.fn(async () => ({ success: true })),
      setChain: vi.fn(async () => ({ success: true })),
      addDsp: vi.fn(async () => ({ success: true })),
      removeDsp: vi.fn(async () => ({ success: true })),
      moveDsp: vi.fn(async () => ({ success: true })),
    },
    replaygain: {
      getSettings: vi.fn(async () => ({
        success: true,
        sourceMode: 'none' as const,
        processingMode: 'none' as const,
        preampWithRg: 0,
        preampWithoutRg: 0,
      })),
      get: vi.fn(async () => ({ success: true, results: [] })),
      setMode: vi.fn(async () => ({ success: true })),
      setPreamp: vi.fn(async () => ({ success: true })),
      scan: vi.fn(async () => ({ success: true })),
      clear: vi.fn(async () => ({ success: true })),
    },
    titleformat: {
      eval: vi.fn(async () => ({ success: true, result: '' })),
      evalFieldsBatch: vi.fn(async () => ({ success: true, results: [] })),
    },
    audio: {
      decodePcm: vi.fn(async () => {
        throw new Error('decodePcm mock not configured');
      }),
      subscribeSpectrum: vi.fn(() => createDefaultSpectrumSub()),
      subscribeStream: vi.fn(() => createDefaultPcmStream()),
    },
    artwork: {
      getFb2kUrlByPathBatch: vi.fn(async () => ({ success: true, artworks: [] })),
      getFb2kUrlByPath: vi.fn(async () => ({ success: false, available: false })),
      getFb2kUrl: vi.fn(async () => ({ success: false, available: false })),
      getCurrent: vi.fn(async () => ({ success: false, available: false })),
      getAvailableArtwork: vi.fn(async () => ({ success: true, artworks: [] })),
      getFolderImages: vi.fn(async () => ({ success: true, images: [] })),
      getLyrics: vi.fn(async () => ({ success: true, available: false, lyrics: '' })),
    },
  };

  attachEventBus(sdk);
  return sdk;
}

export const mockFbSdk = createMockFbSdk();

export function resetMockFbSdk(sdk: MockFbSdk = mockFbSdk): void {
  sdk.clearListeners();
  sdk.isAvailable.mockReset().mockReturnValue(false);
  sdk.on.mockReset();
  attachEventBus(sdk);

  sdk.player.getState.mockReset().mockResolvedValue({ success: true, state: 'stopped' });
  sdk.player.getCurrentTrack
    .mockReset()
    .mockResolvedValue({ success: true, found: false, track: null });
  sdk.player.getPosition.mockReset().mockResolvedValue({ success: true, position: 0, duration: 0 });
  sdk.player.getVolume
    .mockReset()
    .mockResolvedValue({ success: true, volume: 100, volumeDb: 0, isMuted: false });
  sdk.player.getOrder.mockReset().mockResolvedValue({ success: true, orderName: 'default' });
  sdk.player.getStopAfterCurrent.mockReset().mockResolvedValue({ success: true, enabled: false });
  sdk.player.getPlayingPlaylist
    .mockReset()
    .mockResolvedValue({ success: true, found: true, playlist: 0 });
  sdk.player.getCurrentTrackIndex
    .mockReset()
    .mockResolvedValue({ success: true, found: false, index: -1 });
  sdk.player.toggle.mockReset().mockResolvedValue({ success: true });
  sdk.player.next.mockReset().mockResolvedValue({ success: true });
  sdk.player.prev.mockReset().mockResolvedValue({ success: true });
  sdk.player.stop.mockReset().mockResolvedValue({ success: true });
  sdk.player.seek.mockReset().mockResolvedValue({ success: true });
  sdk.player.setVolume.mockReset().mockResolvedValue({ success: true });
  sdk.player.mute.mockReset().mockResolvedValue({ success: true });
  sdk.player.toggleMute.mockReset().mockResolvedValue({ success: true });
  sdk.player.setOrder
    .mockReset()
    .mockImplementation(async (orderName: string) => ({ success: true, orderName }));
  sdk.player.toggleStopAfterCurrent.mockReset().mockResolvedValue({ success: true, enabled: true });
  sdk.player.playPaths.mockReset().mockResolvedValue({ success: true });
  sdk.dnd.getPaths.mockReset().mockReturnValue([]);
  sdk.dnd.getPathsAsync.mockReset().mockResolvedValue({ success: true, paths: [] });

  sdk.library.getStatus
    .mockReset()
    .mockResolvedValue({ success: true, enabled: true, count: 0, itemCount: 0 });
  sdk.library.getAll.mockReset().mockResolvedValue({ success: true, tracks: [] });
  sdk.library.enumerateTracks.mockReset().mockImplementation(() => emptyTrackGenerator());
  sdk.library.getChanges.mockReset().mockResolvedValue({
    success: true,
    epoch: 'epoch-1',
    revision: 1,
    resync: false,
    changed: [],
    removed: [],
  });
  sdk.library.getTracks.mockReset().mockResolvedValue({ success: true, tracks: [] });
  sdk.library.getRecentlyAdded.mockReset().mockResolvedValue({ success: true, tracks: [] });
  sdk.library.invalidateCache.mockReset().mockResolvedValue({ success: true });
  sdk.library.rescan.mockReset().mockResolvedValue({ success: true });
  sdk.library.refresh.mockReset().mockResolvedValue({ success: true });

  sdk.rating.get.mockReset().mockResolvedValue({ success: true, rating: 0 });
  sdk.rating.set.mockReset().mockResolvedValue({ success: true });

  sdk.queue.get.mockReset().mockResolvedValue({ success: true, items: [] });
  sdk.queue.getCount.mockReset().mockResolvedValue({ success: true, count: 0 });
  sdk.queue.add.mockReset().mockResolvedValue({ success: true });
  sdk.queue.addPaths.mockReset().mockResolvedValue({ success: true });
  sdk.queue.insertNext.mockReset().mockResolvedValue({ success: true });
  sdk.queue.remove.mockReset().mockResolvedValue({ success: true });
  sdk.queue.clear.mockReset().mockResolvedValue({ success: true });
  sdk.queue.playNow.mockReset().mockResolvedValue({ success: true });

  sdk.playlist.getAll.mockReset().mockResolvedValue({ success: true, playlists: [] });
  sdk.playlist.getCount.mockReset().mockResolvedValue({ success: true, count: 0 });
  sdk.playlist.getTracks.mockReset().mockResolvedValue({ success: true, tracks: [] });
  sdk.playlist.getTracksAt.mockReset().mockResolvedValue({ success: true, tracks: [] });
  sdk.playlist.create.mockReset().mockResolvedValue({ success: true, index: 0, guid: 'pl-1' });
  sdk.playlist.createManagedAutoplaylist
    .mockReset()
    .mockResolvedValue({ success: true, playlistGuid: 'pl-auto-1' });
  sdk.playlist.rename.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.duplicate
    .mockReset()
    .mockResolvedValue({ success: true, index: 1, guid: 'pl-copy-1' });
  sdk.playlist.remove.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.moveTracks.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.removeTracks.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.clear.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.addHandles
    .mockReset()
    .mockResolvedValue({ success: true, addedCount: 0, countBefore: 0 });
  sdk.playlist.add.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.setActive.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.playTrack.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.replaceAllAndPlay.mockReset().mockResolvedValue({ success: true });

  sdk.metadata.read.mockReset().mockResolvedValue({ success: true, tags: {}, info: {} });
  sdk.metadata.write.mockReset().mockResolvedValue({ success: true });
  sdk.shell.showInExplorer.mockReset().mockResolvedValue({ success: true });
  sdk.file.read.mockReset().mockResolvedValue({ success: false, error: 'Not found' });
  sdk.lyrics.get.mockReset().mockResolvedValue({ success: true, available: false, lyrics: '' });
  sdk.lyrics.save.mockReset().mockResolvedValue({ success: true });
  sdk.http.get.mockReset().mockResolvedValue({ success: false, status: 404, body: '' });

  sdk.menu.showNativePopup.mockReset().mockResolvedValue({ success: true });
  sdk.misc.showPreferences.mockReset().mockResolvedValue({ success: true });
  sdk.ui.startDrag.mockReset().mockResolvedValue({ success: true });
  sdk.ui.toggleMaximize.mockReset().mockResolvedValue({ success: true });
  sdk.ui.toggleFullscreen.mockReset().mockResolvedValue({ success: true });
  sdk.keyboard.setReservedKeys.mockReset().mockResolvedValue({ success: true });

  sdk.config.getOutputConfig.mockReset().mockResolvedValue({ success: false });
  sdk.config.getOutputDevices.mockReset().mockResolvedValue({ success: true, devices: [] });
  sdk.config.setOutputDevice.mockReset().mockResolvedValue({ success: true });
  sdk.config.setOutputBuffer.mockReset().mockResolvedValue({ success: true });
  sdk.config.getComponents.mockReset().mockResolvedValue({ success: true, components: [] });
  sdk.config.showLibraryPreferences.mockReset().mockResolvedValue({ success: true });

  sdk.dsp.getChain.mockReset().mockResolvedValue({
    success: true,
    dsps: [],
    activePreset: '',
    activePresetIndex: -1,
  });
  sdk.dsp.getPresets.mockReset().mockResolvedValue({ success: true, presets: [] });
  sdk.dsp.getAvailable.mockReset().mockResolvedValue({ success: true, dsps: [] });
  sdk.dsp.applyPreset.mockReset().mockResolvedValue({ success: true });
  sdk.dsp.setChain.mockReset().mockResolvedValue({ success: true });
  sdk.dsp.addDsp.mockReset().mockResolvedValue({ success: true });
  sdk.dsp.removeDsp.mockReset().mockResolvedValue({ success: true });
  sdk.dsp.moveDsp.mockReset().mockResolvedValue({ success: true });

  sdk.replaygain.getSettings.mockReset().mockResolvedValue({
    success: true,
    sourceMode: 'none',
    processingMode: 'none',
    preampWithRg: 0,
    preampWithoutRg: 0,
  });
  sdk.replaygain.get.mockReset().mockResolvedValue({ success: true, results: [] });
  sdk.replaygain.setMode.mockReset().mockResolvedValue({ success: true });
  sdk.replaygain.setPreamp.mockReset().mockResolvedValue({ success: true });
  sdk.replaygain.scan.mockReset().mockResolvedValue({ success: true });
  sdk.replaygain.clear.mockReset().mockResolvedValue({ success: true });

  sdk.titleformat.eval.mockReset().mockResolvedValue({ success: true, result: '' });
  sdk.titleformat.evalFieldsBatch.mockReset().mockResolvedValue({ success: true, results: [] });
  sdk.audio.decodePcm.mockReset().mockRejectedValue(new Error('decodePcm mock not configured'));
  sdk.audio.subscribeSpectrum.mockReset().mockImplementation(() => createDefaultSpectrumSub());
  sdk.audio.subscribeStream.mockReset().mockImplementation(() => createDefaultPcmStream());
  sdk.artwork.getFb2kUrlByPathBatch.mockReset().mockResolvedValue({ success: true, artworks: [] });
  sdk.artwork.getFb2kUrlByPath.mockReset().mockResolvedValue({ success: false, available: false });
  sdk.artwork.getFb2kUrl.mockReset().mockResolvedValue({ success: false, available: false });
  sdk.artwork.getCurrent.mockReset().mockResolvedValue({ success: false, available: false });
  sdk.artwork.getAvailableArtwork.mockReset().mockResolvedValue({ success: true, artworks: [] });
  sdk.artwork.getFolderImages.mockReset().mockResolvedValue({ success: true, images: [] });
  sdk.artwork.getLyrics
    .mockReset()
    .mockResolvedValue({ success: true, available: false, lyrics: '' });
}
