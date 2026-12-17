import { vi, type Mock } from 'vitest';
import type fb from 'foo-webview-sdk';
import type {
  AudioSpectrumPayload,
  AudioSubscribeSpectrumParams,
  ConfigSetOutputBufferParams,
  ConfigSetOutputBufferResponse,
  DecodePcmOptions,
  FullWaveformResult,
  HttpGetResponse,
  HttpRequestOptions,
  LibraryEnumerateTracksPage,
  LibraryEnumerateTracksSummary,
  PcmBuffer,
  PcmStream,
  PlaybackOrder,
  PlaybackPlayPathsResponse,
  SpectrumBinsFrame,
  SpectrumSubscription,
} from 'foo-webview-sdk';

type FbSdk = typeof fb;

type MockResponse<T> = T extends { success: true }
  ? { success: true } & Partial<Omit<T, 'success'>>
  : T extends { success: false }
    ? { success: false; error?: string } & Partial<Omit<T, 'success' | 'error'>>
    : T;

type MockReturn<R> =
  R extends Promise<infer U>
    ? Promise<MockResponse<U>>
    : R extends PcmStream
      ? MockPcmStream
      : R extends AsyncGenerator<infer Y, infer TRet, infer TNext>
        ? AsyncGenerator<Partial<Y>, TRet | void, TNext>
        : R;

type MockedMethod<F> = F extends (...args: infer A) => infer R
  ? Mock<(...args: A) => MockReturn<R>>
  : never;

type MockedNamespace<N extends keyof FbSdk, K extends keyof FbSdk[N]> = {
  [P in K]: MockedMethod<FbSdk[N][P]>;
};

export type MockPcmStream = Pick<
  PcmStream,
  'subscriptionId' | 'ready' | 'format' | 'ended' | 'onFormat' | 'onEnded' | 'read' | 'unsubscribe'
>;

export type MockPcmBuffer = Pick<
  PcmBuffer,
  'sampleRate' | 'channels' | 'getChannelView' | 'release'
> &
  Partial<PcmBuffer>;

export type MockEvalFieldsBatchRow = {
  path: string;
  success: boolean;
  infoAvailable?: boolean;
  error?: string;
} & Record<string, string | boolean | undefined>;

export type MockEvalFieldsBatchResponse =
  { success: true; results?: MockEvalFieldsBatchRow[] } | { success: false; error?: string };

type EventHandler = (data?: unknown) => void;

type PlayPathsMock = Mock<
  (
    paths: string[],
    opts?: number | { startIndex?: number; replace?: boolean },
  ) => Promise<MockResponse<PlaybackPlayPathsResponse>>
>;

type SetOutputBufferMock = Mock<
  (
    arg: number | ConfigSetOutputBufferParams,
  ) => Promise<MockResponse<ConfigSetOutputBufferResponse>>
>;

type HttpGetMock = Mock<
  (url: string, opts?: HttpRequestOptions) => Promise<MockResponse<HttpGetResponse>>
>;

type EvalFieldsBatchMock = Mock<
  (
    paths: Parameters<FbSdk['titleformat']['evalFieldsBatch']>[0],
    fields: Parameters<FbSdk['titleformat']['evalFieldsBatch']>[1],
  ) => Promise<MockEvalFieldsBatchResponse>
>;

type DecodePcmMock = Mock<(path: string, opts?: DecodePcmOptions) => Promise<MockPcmBuffer>>;

type SubscribeSpectrumMock = Mock<
  (
    callback: ((frame: SpectrumBinsFrame) => void) | ((frame: AudioSpectrumPayload) => void),
    options?: AudioSubscribeSpectrumParams,
  ) => SpectrumSubscription
>;

export interface MockFbSdk {
  isAvailable: MockedMethod<FbSdk['isAvailable']>;
  on: Mock<(event: string, handler: EventHandler) => () => void>;
  emit: (event: string, data?: unknown) => void;
  listenerCount: (event?: string) => number;
  clearListeners: () => void;
  player: MockedNamespace<
    'player',
    | 'getState'
    | 'getCurrentTrack'
    | 'getPosition'
    | 'getVolume'
    | 'getOrder'
    | 'getStopAfterCurrent'
    | 'getPlayingPlaylist'
    | 'getCurrentTrackIndex'
    | 'toggle'
    | 'next'
    | 'prev'
    | 'stop'
    | 'seek'
    | 'setVolume'
    | 'mute'
    | 'toggleMute'
    | 'setOrder'
    | 'toggleStopAfterCurrent'
  > & {
    playPaths: PlayPathsMock;
  };
  dnd: MockedNamespace<'dnd', 'getPaths' | 'getPathsAsync'>;
  library: MockedNamespace<
    'library',
    | 'getStatus'
    | 'getAll'
    | 'enumerateTracks'
    | 'getChanges'
    | 'getTracks'
    | 'getRecentlyAdded'
    | 'invalidateCache'
    | 'rescan'
    | 'refresh'
  >;
  rating: MockedNamespace<'rating', 'get' | 'set'>;
  queue: MockedNamespace<
    'queue',
    'get' | 'getCount' | 'add' | 'addPaths' | 'insertNext' | 'remove' | 'clear' | 'playNow'
  >;
  playlist: MockedNamespace<
    'playlist',
    | 'getAll'
    | 'getActive'
    | 'getPlaying'
    | 'getCount'
    | 'getTracks'
    | 'getTracksAt'
    | 'create'
    | 'createManagedAutoplaylist'
    | 'rename'
    | 'duplicate'
    | 'remove'
    | 'moveTracks'
    | 'insertTracks'
    | 'removeTracks'
    | 'reorder'
    | 'sort'
    | 'shuffle'
    | 'clear'
    | 'addHandles'
    | 'add'
    | 'setActive'
    | 'playTrack'
    | 'replaceAllAndPlay'
  >;
  metadata: MockedNamespace<'metadata', 'read' | 'write'>;
  shell: MockedNamespace<'shell', 'showInExplorer'>;
  file: MockedNamespace<'file', 'read'>;
  lyrics: MockedNamespace<'lyrics', 'get' | 'save'>;
  http: {
    get: HttpGetMock;
  };
  menu: MockedNamespace<'menu', 'showNativePopup'>;
  misc: MockedNamespace<'misc', 'showPreferences'>;
  ui: MockedNamespace<
    'ui',
    | 'startDrag'
    | 'toggleMaximize'
    | 'toggleFullscreen'
    | 'minimize'
    | 'close'
    | 'focus'
    | 'setMica'
    | 'setDarkMode'
    | 'setCornerPreference'
    | 'setSize'
    | 'setMinSize'
    | 'setTitle'
    | 'isMaximized'
    | 'getDpiScale'
    | 'getAllWindows'
    | 'createPopup'
    | 'setTitlebarHeight'
    | 'setDragRegions'
    | 'clearDragRegions'
    | 'setNoDragRegions'
    | 'clearNoDragRegions'
    | 'setMaximizeButtonRegion'
  >;
  taskbar: MockedNamespace<'taskbar', 'setProgress'>;
  tray: MockedNamespace<
    'tray',
    | 'create'
    | 'destroy'
    | 'setIcon'
    | 'setTooltip'
    | 'setContextMenu'
    | 'setMinimizeToTray'
    | 'setCloseToTray'
    | 'setClickAction'
  >;
  keyboard: MockedNamespace<'keyboard', 'setReservedKeys'>;
  config: MockedNamespace<
    'config',
    | 'get'
    | 'set'
    | 'getOutputConfig'
    | 'getOutputDevices'
    | 'setOutputDevice'
    | 'getComponents'
    | 'getVersionInfo'
    | 'showLibraryPreferences'
  > & {
    setOutputBuffer: SetOutputBufferMock;
  };
  output: MockedNamespace<'output', 'getEntries' | 'getDevices'>;
  discovery: MockedNamespace<'discovery', 'getComponents' | 'getInputFormats'>;
  dsp: MockedNamespace<
    'dsp',
    | 'getChain'
    | 'getPresets'
    | 'getAvailable'
    | 'applyPreset'
    | 'setChain'
    | 'addDsp'
    | 'removeDsp'
    | 'moveDsp'
  >;
  replaygain: MockedNamespace<
    'replaygain',
    'getSettings' | 'get' | 'setMode' | 'setPreamp' | 'scan' | 'clear'
  >;
  titleformat: MockedNamespace<'titleformat', 'eval'> & {
    evalFieldsBatch: EvalFieldsBatchMock;
  };
  audio: MockedNamespace<'audio', 'generateFullWaveform' | 'subscribeStream'> & {
    decodePcm: DecodePcmMock;
    subscribeSpectrum: SubscribeSpectrumMock;
  };
  artwork: MockedNamespace<
    'artwork',
    | 'getFb2kUrlByPathBatch'
    | 'getFb2kUrlByPath'
    | 'getFb2kUrl'
    | 'getCurrent'
    | 'getAvailableArtwork'
    | 'getFolderImages'
    | 'getLyrics'
  >;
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

function emptyTrackGenerator(): AsyncGenerator<
  Partial<LibraryEnumerateTracksPage>,
  LibraryEnumerateTracksSummary,
  void
> {
  const summary: LibraryEnumerateTracksSummary = {
    total: 0,
    fetched: 0,
    pages: 0,
    fromCacheHits: 0,
    aborted: false,
  };
  const gen: AsyncGenerator<
    Partial<LibraryEnumerateTracksPage>,
    LibraryEnumerateTracksSummary,
    void
  > = {
    async next() {
      return { value: summary, done: true };
    },
    async return(value) {
      return { value: (await value) ?? summary, done: true };
    },
    async throw(err) {
      throw err;
    },
    async [Symbol.asyncDispose]() {},
    [Symbol.asyncIterator]() {
      return gen;
    },
  };
  return gen;
}

function createDefaultSpectrumSub(): SpectrumSubscription {
  return Object.assign(vi.fn(), {
    ready: Promise.resolve({
      ok: true as const,
      subscriptionId: 'spec-1',
      fftSize: 2048,
      bands: 64,
      fps: 60,
      scale: 'db' as const,
      output: 'bins' as const,
      channels: 'mix' as const,
      backgroundThrottle: false,
      minFrequency: 20,
      maxFrequency: null,
      streamReady: true,
    }),
  });
}

function createDefaultPcmStream(): MockPcmStream {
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

const DEFAULT_FULL_WAVEFORM: FullWaveformResult = {
  success: true,
  status: 'ready',
  waveform: [],
  taskId: 'wf-default',
  fromCache: false,
};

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
      getState: vi.fn(async () => ({ success: true as const, state: 'stopped' as const })),
      getCurrentTrack: vi.fn(async () => ({
        success: true as const,
        found: false,
        track: undefined,
      })),
      getPosition: vi.fn(async () => ({ success: true as const, position: 0, duration: 0 })),
      getVolume: vi.fn(async () => ({
        success: true as const,
        volume: 100,
        volumeDb: 0,
        isMuted: false,
      })),
      getOrder: vi.fn(async () => ({ success: true as const, orderName: 'default' as const })),
      getStopAfterCurrent: vi.fn(async () => ({ success: true as const, enabled: false })),
      getPlayingPlaylist: vi.fn(async () => ({
        success: true as const,
        found: true,
        playlist: 0,
      })),
      getCurrentTrackIndex: vi.fn(async () => ({
        success: true as const,
        found: false,
        index: -1,
      })),
      toggle: vi.fn(async () => ({ success: true as const })),
      next: vi.fn(async () => ({ success: true as const })),
      prev: vi.fn(async () => ({ success: true as const })),
      stop: vi.fn(async () => ({ success: true as const })),
      seek: vi.fn(async () => ({ success: true as const })),
      setVolume: vi.fn(async () => ({ success: true as const })),
      mute: vi.fn(async () => ({ success: true as const })),
      toggleMute: vi.fn(async () => ({ success: true as const })),
      setOrder: vi.fn(async (order: PlaybackOrder | number) => ({
        success: true as const,
        order: typeof order === 'number' ? order : 0,
        orderName: typeof order === 'string' ? order : ('default' as const),
      })),
      toggleStopAfterCurrent: vi.fn(async () => ({ success: true as const, enabled: true })),
      playPaths: vi.fn(async () => ({ success: true as const })),
    },
    dnd: {
      getPaths: vi.fn(() => []),
      getPathsAsync: vi.fn(async () => ({ success: true as const, paths: [] })),
    },
    library: {
      getStatus: vi.fn(async () => ({
        success: true as const,
        enabled: true,
        count: 0,
        itemCount: 0,
      })),
      getAll: vi.fn(async () => ({ success: true as const, tracks: [], items: [], total: 0 })),
      enumerateTracks: vi.fn(() => emptyTrackGenerator()),
      getChanges: vi.fn(async () => ({
        success: true as const,
        epoch: 'epoch-1',
        revision: 1,
        resync: false,
        changed: [],
        removed: [],
      })),
      getTracks: vi.fn(async () => ({ success: true as const, tracks: [] })),
      getRecentlyAdded: vi.fn(async () => ({ success: true as const, tracks: [] })),
      invalidateCache: vi.fn(async () => ({ success: true as const })),
      rescan: vi.fn(async () => ({ success: true as const })),
      refresh: vi.fn(async () => ({ success: true as const })),
    },
    rating: {
      get: vi.fn(async () => ({ success: true as const, rating: 0 })),
      set: vi.fn(async () => ({ success: true as const })),
    },
    queue: {
      get: vi.fn(async () => ({ success: true as const, items: [] })),
      getCount: vi.fn(async () => ({ success: true as const, count: 0 })),
      add: vi.fn(async () => ({ success: true as const })),
      addPaths: vi.fn(async () => ({ success: true as const })),
      insertNext: vi.fn(async () => ({ success: true as const })),
      remove: vi.fn(async () => ({ success: true as const })),
      clear: vi.fn(async () => ({ success: true as const })),
      playNow: vi.fn(async () => ({ success: true as const })),
    },
    playlist: {
      getAll: vi.fn(async () => ({ success: true as const, playlists: [] })),
      getActive: vi.fn(async () => ({ success: true as const, index: 0, guid: 'pl-0' })),
      getPlaying: vi.fn(async () => ({ success: true as const, index: 0, guid: 'pl-0' })),
      getCount: vi.fn(async () => ({ success: true as const, count: 0 })),
      getTracks: vi.fn(async () => ({ success: true as const, tracks: [] })),
      getTracksAt: vi.fn(async () => ({ success: true as const, tracks: [] })),
      create: vi.fn(async () => ({ success: true as const, index: 0, guid: 'pl-1' })),
      createManagedAutoplaylist: vi.fn(async () => ({
        success: true as const,
        playlistGuid: 'pl-auto-1',
      })),
      rename: vi.fn(async () => ({ success: true as const })),
      duplicate: vi.fn(async () => ({ success: true as const, index: 1, guid: 'pl-copy-1' })),
      remove: vi.fn(async () => ({ success: true as const })),
      moveTracks: vi.fn(async () => ({ success: true as const })),
      insertTracks: vi.fn(async () => ({ success: true as const })),
      removeTracks: vi.fn(async () => ({ success: true as const })),
      reorder: vi.fn(async () => ({ success: true as const })),
      sort: vi.fn(async () => ({ success: true as const })),
      shuffle: vi.fn(async () => ({ success: true as const })),
      clear: vi.fn(async () => ({ success: true as const })),
      addHandles: vi.fn(async () => ({
        success: true as const,
        addedCount: 0,
        countBefore: 0,
      })),
      add: vi.fn(async () => ({ success: true as const })),
      setActive: vi.fn(async () => ({ success: true as const })),
      playTrack: vi.fn(async () => ({ success: true as const })),
      replaceAllAndPlay: vi.fn(async () => ({ success: true as const })),
    },
    metadata: {
      read: vi.fn(async () => ({
        success: true as const,
        tags: {},
        info: { duration: 0, bitrate: 0, sampleRate: 0, channels: 0, codec: '' },
      })),
      write: vi.fn(async () => ({ success: true as const })),
    },
    shell: {
      showInExplorer: vi.fn(async () => ({ success: true as const })),
    },
    file: {
      read: vi.fn(async () => ({ success: false as const, error: 'Not found' })),
    },
    lyrics: {
      get: vi.fn(async () => ({ success: true as const, available: false, lyrics: '' })),
      save: vi.fn(async () => ({ success: true as const })),
    },
    http: {
      get: vi.fn(async () => ({ success: false as const, error: 'Not found' })),
    },
    menu: {
      showNativePopup: vi.fn(async () => ({ success: true as const })),
    },
    misc: {
      showPreferences: vi.fn(async () => ({ success: true as const })),
    },
    ui: {
      startDrag: vi.fn(async () => ({ success: true as const })),
      toggleMaximize: vi.fn(async () => ({ success: true as const })),
      toggleFullscreen: vi.fn(async () => ({ success: true as const })),
      minimize: vi.fn(async () => ({ success: true as const })),
      close: vi.fn(async () => ({ success: true as const })),
      focus: vi.fn(async () => ({ success: true as const })),
      setMica: vi.fn(async () => ({ success: true as const })),
      setDarkMode: vi.fn(async () => ({ success: true as const })),
      setCornerPreference: vi.fn(async () => ({ success: true as const })),
      setSize: vi.fn(async () => ({ success: true as const })),
      setMinSize: vi.fn(async () => ({ success: true as const })),
      setTitle: vi.fn(async () => ({ success: true as const })),
      isMaximized: vi.fn(async () => ({ success: true as const, isMaximized: false })),
      getDpiScale: vi.fn(async () => ({ success: true as const, dpi: 96, scale: 1 })),
      getAllWindows: vi.fn(async () => ({ success: true as const, items: [] })),
      createPopup: vi.fn(async () => ({ success: true as const, windowId: 'popup-1' })),
      setTitlebarHeight: vi.fn(async () => ({ success: true as const })),
      setDragRegions: vi.fn(async () => ({ success: true as const })),
      clearDragRegions: vi.fn(async () => ({ success: true as const })),
      setNoDragRegions: vi.fn(async () => ({ success: true as const })),
      clearNoDragRegions: vi.fn(async () => ({ success: true as const })),
      setMaximizeButtonRegion: vi.fn(async () => ({ success: true as const })),
    },
    taskbar: {
      setProgress: vi.fn(async () => ({ success: true as const })),
    },
    tray: {
      create: vi.fn(async () => ({ success: true as const })),
      destroy: vi.fn(async () => ({ success: true as const })),
      setIcon: vi.fn(async () => ({ success: true as const })),
      setTooltip: vi.fn(async () => ({ success: true as const })),
      setContextMenu: vi.fn(async () => ({ success: true as const })),
      setMinimizeToTray: vi.fn(async () => ({ success: true as const })),
      setCloseToTray: vi.fn(async () => ({ success: true as const })),
      setClickAction: vi.fn(async () => ({ success: true as const })),
    },
    keyboard: {
      setReservedKeys: vi.fn(async () => ({ success: true as const })),
    },
    config: {
      get: vi.fn(async () => ({ success: true as const, found: false, value: null })),
      set: vi.fn(async () => ({ success: true as const })),
      getOutputConfig: vi.fn(async () => ({ success: false as const })),
      getOutputDevices: vi.fn(async () => ({ success: true as const, devices: [] })),
      setOutputDevice: vi.fn(async () => ({ success: true as const })),
      setOutputBuffer: vi.fn(async () => ({ success: true as const })),
      getComponents: vi.fn(async () => ({ success: true as const, components: [] })),
      getVersionInfo: vi.fn(async () => ({ success: false as const })),
      showLibraryPreferences: vi.fn(async () => ({ success: true as const })),
    },
    output: {
      getEntries: vi.fn(async () => ({ success: true as const, entries: [], count: 0 })),
      getDevices: vi.fn(async () => ({ success: true as const, devices: [], count: 0 })),
    },
    discovery: {
      getComponents: vi.fn(async () => ({ success: true as const, components: [], count: 0 })),
      getInputFormats: vi.fn(async () => ({ success: true as const, fileTypes: [], count: 0 })),
    },
    dsp: {
      getChain: vi.fn(async () => ({
        success: true as const,
        dsps: [],
        activePreset: '',
        activePresetIndex: -1,
      })),
      getPresets: vi.fn(async () => ({ success: true as const, presets: [] })),
      getAvailable: vi.fn(async () => ({ success: true as const, dsps: [] })),
      applyPreset: vi.fn(async () => ({ success: true as const })),
      setChain: vi.fn(async () => ({ success: true as const })),
      addDsp: vi.fn(async () => ({ success: true as const })),
      removeDsp: vi.fn(async () => ({ success: true as const })),
      moveDsp: vi.fn(async () => ({ success: true as const })),
    },
    replaygain: {
      getSettings: vi.fn(async () => ({
        success: true as const,
        sourceMode: 'none' as const,
        processingMode: 'none' as const,
        preampWithRg: 0,
        preampWithoutRg: 0,
      })),
      get: vi.fn(async () => ({ success: true as const, results: [] })),
      setMode: vi.fn(async () => ({ success: true as const })),
      setPreamp: vi.fn(async () => ({ success: true as const })),
      scan: vi.fn(async () => ({ success: true as const })),
      clear: vi.fn(async () => ({ success: true as const })),
    },
    titleformat: {
      eval: vi.fn(async () => ({ success: true as const, result: '' })),
      evalFieldsBatch: vi.fn(async () => ({ success: true as const, results: [] })),
    },
    audio: {
      decodePcm: vi.fn(async () => {
        throw new Error('decodePcm mock not configured');
      }),
      generateFullWaveform: vi.fn(async () => ({ ...DEFAULT_FULL_WAVEFORM })),
      subscribeSpectrum: vi.fn(() => createDefaultSpectrumSub()),
      subscribeStream: vi.fn(() => createDefaultPcmStream()),
    },
    artwork: {
      getFb2kUrlByPathBatch: vi.fn(async () => ({ success: true as const, artworks: [] })),
      getFb2kUrlByPath: vi.fn(async () => ({ success: true as const, available: false })),
      getFb2kUrl: vi.fn(async () => ({ success: true as const, available: false })),
      getCurrent: vi.fn(async () => ({ success: true as const, available: false })),
      getAvailableArtwork: vi.fn(async () => ({ success: true as const, artworks: [] })),
      getFolderImages: vi.fn(async () => ({ success: true as const, images: [] })),
      getLyrics: vi.fn(async () => ({ success: true as const, available: false, lyrics: '' })),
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
    .mockResolvedValue({ success: true, found: false, track: undefined });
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
  sdk.player.setOrder.mockReset().mockImplementation(async (order: PlaybackOrder | number) => ({
    success: true,
    order: typeof order === 'number' ? order : 0,
    orderName: typeof order === 'string' ? order : 'default',
  }));
  sdk.player.toggleStopAfterCurrent.mockReset().mockResolvedValue({ success: true, enabled: true });
  sdk.player.playPaths.mockReset().mockResolvedValue({ success: true });
  sdk.dnd.getPaths.mockReset().mockReturnValue([]);
  sdk.dnd.getPathsAsync.mockReset().mockResolvedValue({ success: true, paths: [] });

  sdk.library.getStatus
    .mockReset()
    .mockResolvedValue({ success: true, enabled: true, count: 0, itemCount: 0 });
  sdk.library.getAll
    .mockReset()
    .mockResolvedValue({ success: true, tracks: [], items: [], total: 0 });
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
  sdk.playlist.getActive.mockReset().mockResolvedValue({ success: true, index: 0, guid: 'pl-0' });
  sdk.playlist.getPlaying.mockReset().mockResolvedValue({ success: true, index: 0, guid: 'pl-0' });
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
  sdk.playlist.insertTracks.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.removeTracks.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.reorder.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.sort.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.shuffle.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.clear.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.addHandles
    .mockReset()
    .mockResolvedValue({ success: true, addedCount: 0, countBefore: 0 });
  sdk.playlist.add.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.setActive.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.playTrack.mockReset().mockResolvedValue({ success: true });
  sdk.playlist.replaceAllAndPlay.mockReset().mockResolvedValue({ success: true });

  sdk.metadata.read.mockReset().mockResolvedValue({
    success: true,
    tags: {},
    info: { duration: 0, bitrate: 0, sampleRate: 0, channels: 0, codec: '' },
  });
  sdk.metadata.write.mockReset().mockResolvedValue({ success: true });
  sdk.shell.showInExplorer.mockReset().mockResolvedValue({ success: true });
  sdk.file.read.mockReset().mockResolvedValue({ success: false, error: 'Not found' });
  sdk.lyrics.get.mockReset().mockResolvedValue({ success: true, available: false, lyrics: '' });
  sdk.lyrics.save.mockReset().mockResolvedValue({ success: true });
  sdk.http.get.mockReset().mockResolvedValue({ success: false, error: 'Not found' });

  sdk.menu.showNativePopup.mockReset().mockResolvedValue({ success: true });
  sdk.misc.showPreferences.mockReset().mockResolvedValue({ success: true });
  sdk.ui.startDrag.mockReset().mockResolvedValue({ success: true });
  sdk.ui.toggleMaximize.mockReset().mockResolvedValue({ success: true });
  sdk.ui.toggleFullscreen.mockReset().mockResolvedValue({ success: true });
  sdk.ui.minimize.mockReset().mockResolvedValue({ success: true });
  sdk.ui.close.mockReset().mockResolvedValue({ success: true });
  sdk.ui.focus.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setMica.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setDarkMode.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setCornerPreference.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setSize.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setMinSize.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setTitle.mockReset().mockResolvedValue({ success: true });
  sdk.ui.isMaximized.mockReset().mockResolvedValue({ success: true, isMaximized: false });
  sdk.ui.getDpiScale.mockReset().mockResolvedValue({ success: true, dpi: 96, scale: 1 });
  sdk.ui.getAllWindows.mockReset().mockResolvedValue({ success: true, items: [] });
  sdk.ui.createPopup.mockReset().mockResolvedValue({ success: true, windowId: 'popup-1' });
  sdk.ui.setTitlebarHeight.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setDragRegions.mockReset().mockResolvedValue({ success: true });
  sdk.ui.clearDragRegions.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setNoDragRegions.mockReset().mockResolvedValue({ success: true });
  sdk.ui.clearNoDragRegions.mockReset().mockResolvedValue({ success: true });
  sdk.ui.setMaximizeButtonRegion.mockReset().mockResolvedValue({ success: true });

  sdk.taskbar.setProgress.mockReset().mockResolvedValue({ success: true });
  sdk.tray.create.mockReset().mockResolvedValue({ success: true });
  sdk.tray.destroy.mockReset().mockResolvedValue({ success: true });
  sdk.tray.setIcon.mockReset().mockResolvedValue({ success: true });
  sdk.tray.setTooltip.mockReset().mockResolvedValue({ success: true });
  sdk.tray.setContextMenu.mockReset().mockResolvedValue({ success: true });
  sdk.tray.setMinimizeToTray.mockReset().mockResolvedValue({ success: true });
  sdk.tray.setCloseToTray.mockReset().mockResolvedValue({ success: true });
  sdk.tray.setClickAction.mockReset().mockResolvedValue({ success: true });

  sdk.keyboard.setReservedKeys.mockReset().mockResolvedValue({ success: true });

  sdk.config.get.mockReset().mockResolvedValue({ success: true, found: false, value: null });
  sdk.config.set.mockReset().mockResolvedValue({ success: true });
  sdk.config.getOutputConfig.mockReset().mockResolvedValue({ success: false });
  sdk.config.getOutputDevices.mockReset().mockResolvedValue({ success: true, devices: [] });
  sdk.config.setOutputDevice.mockReset().mockResolvedValue({ success: true });
  sdk.config.setOutputBuffer.mockReset().mockResolvedValue({ success: true });
  sdk.config.getComponents.mockReset().mockResolvedValue({ success: true, components: [] });
  sdk.config.getVersionInfo.mockReset().mockResolvedValue({ success: false });
  sdk.config.showLibraryPreferences.mockReset().mockResolvedValue({ success: true });

  sdk.output.getEntries.mockReset().mockResolvedValue({ success: true, entries: [], count: 0 });
  sdk.output.getDevices.mockReset().mockResolvedValue({ success: true, devices: [], count: 0 });
  sdk.discovery.getComponents
    .mockReset()
    .mockResolvedValue({ success: true, components: [], count: 0 });
  sdk.discovery.getInputFormats
    .mockReset()
    .mockResolvedValue({ success: true, fileTypes: [], count: 0 });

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
  sdk.audio.generateFullWaveform.mockReset().mockResolvedValue({ ...DEFAULT_FULL_WAVEFORM });
  sdk.audio.subscribeSpectrum.mockReset().mockImplementation(() => createDefaultSpectrumSub());
  sdk.audio.subscribeStream.mockReset().mockImplementation(() => createDefaultPcmStream());
  sdk.artwork.getFb2kUrlByPathBatch.mockReset().mockResolvedValue({ success: true, artworks: [] });
  sdk.artwork.getFb2kUrlByPath.mockReset().mockResolvedValue({ success: true, available: false });
  sdk.artwork.getFb2kUrl.mockReset().mockResolvedValue({ success: true, available: false });
  sdk.artwork.getCurrent.mockReset().mockResolvedValue({ success: true, available: false });
  sdk.artwork.getAvailableArtwork.mockReset().mockResolvedValue({ success: true, artworks: [] });
  sdk.artwork.getFolderImages.mockReset().mockResolvedValue({ success: true, images: [] });
  sdk.artwork.getLyrics
    .mockReset()
    .mockResolvedValue({ success: true, available: false, lyrics: '' });
}
