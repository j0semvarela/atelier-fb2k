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
  HttpGetSuccess,
  HttpRequestOptions,
  LibraryEnumerateTracksPage,
  LibraryEnumerateTracksSummary,
  PcmBuffer,
  PcmStream,
  PlaybackOrder,
  PlaybackPlayPathsResponse,
  SpectrumBinsFrame,
  SpectrumSubscription,
  TrackInfo,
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
  | { success: true; results?: MockEvalFieldsBatchRow[] }
  | { success: false; error?: string; code?: string };

export interface MockFbReactiveState {
  volume: number;
  isPlaying: boolean;
  currentTrack: TrackInfo | null;
  position: number;
}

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

type HttpRequestMock = Mock<
  (url: string, opts?: HttpRequestOptions) => Promise<MockResponse<HttpGetSuccess>>
>;

type HttpDownloadMock = MockedMethod<FbSdk['http']['download']>;

type HttpAbortMock = Mock<
  (
    requestId: string,
  ) => Promise<MockResponse<{ success: true } | { success: false; error: string }>>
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
  ready: Mock<() => Promise<boolean>>;
  on: Mock<(event: string, handler: EventHandler) => () => void>;
  off: Mock<(event: string, handler: EventHandler) => void>;
  once: Mock<(event: string, handler: EventHandler) => () => void>;
  invoke: Mock<(method: string, params?: Record<string, unknown>) => Promise<unknown>>;
  state: MockFbReactiveState;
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
    | 'getRoots'
    | 'query'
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
  metadata: MockedNamespace<'metadata', 'read' | 'write' | 'writeBatch'>;
  shell: MockedNamespace<'shell', 'showInExplorer' | 'openWith' | 'openExternal' | 'spawn'>;
  file: MockedNamespace<'file', 'read' | 'list' | 'delete'>;
  dialog: MockedNamespace<'dialog', 'openFolder'>;
  lyrics: MockedNamespace<'lyrics', 'get' | 'exists' | 'save'>;
  http: {
    get: HttpGetMock;
    request: HttpRequestMock;
    download: HttpDownloadMock;
    abort: HttpAbortMock;
  };
  menu: MockedNamespace<'menu', 'showNativePopup'>;
  misc: MockedNamespace<'misc', 'showPreferences' | 'getProfilePath'>;
  webview: MockedNamespace<'webview', 'getSource'>;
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

const PLAYBACK_ORDERS: readonly PlaybackOrder[] = [
  'default',
  'repeat-playlist',
  'repeat-track',
  'random',
  'shuffle-tracks',
  'shuffle-albums',
  'shuffle-folders',
];

const listenersBySdk = new WeakMap<MockFbSdk, Map<string, Set<EventHandler>>>();
let httpRequestSeq = 0;

function getListenerMap(sdk: MockFbSdk): Map<string, Set<EventHandler>> {
  let map = listenersBySdk.get(sdk);
  if (!map) {
    map = new Map<string, Set<EventHandler>>();
    listenersBySdk.set(sdk, map);
  }
  return map;
}

function hostUnavailableFailure(method: string) {
  return {
    success: false as const,
    code: 'NOT_SUPPORTED' as const,
    error: 'No foobar2000 host is available',
    details: { method },
  };
}

function extractSubsong(path: string): number {
  const m = path.match(/\|subsong:(\d+)$/i);
  return m ? parseInt(m[1], 10) : 0;
}

function resolvePlaybackOrder(order: PlaybackOrder | number): {
  success: true;
  order: number;
  orderName: PlaybackOrder;
} {
  if (typeof order === 'number') {
    const idx = Math.max(0, Math.min(Math.trunc(order), PLAYBACK_ORDERS.length - 1));
    return { success: true, order: idx, orderName: PLAYBACK_ORDERS[idx] };
  }
  const idx = PLAYBACK_ORDERS.indexOf(order);
  return { success: true, order: idx >= 0 ? idx : 0, orderName: order };
}

function attachEventBus(sdk: MockFbSdk): void {
  const map = getListenerMap(sdk);
  sdk.on.mockImplementation((event: string, handler: EventHandler) => {
    if (!sdk.isAvailable()) {
      return () => {};
    }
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

  sdk.off.mockImplementation((event: string, handler: EventHandler) => {
    if (!sdk.isAvailable()) return;
    const set = map.get(event);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) {
      map.delete(event);
    }
  });

  sdk.once.mockImplementation((event: string, handler: EventHandler) => {
    const wrapper: EventHandler = (data) => {
      sdk.off(event, wrapper);
      handler(data);
    };
    return sdk.on(event, wrapper);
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

export function createDefaultSpectrumSub(
  options: AudioSubscribeSpectrumParams = {},
): SpectrumSubscription {
  return Object.assign(vi.fn(), {
    ready: Promise.resolve({
      ok: true as const,
      subscriptionId: options.subscriptionId ?? 'spec-1',
      fftSize: options.fftSize ?? 2048,
      bands: options.bands ?? 64,
      fps: options.fps ?? 60,
      scale: options.scale ?? ('db' as const),
      output: options.output ?? ('bins' as const),
      channels: options.channels ?? ('mix' as const),
      backgroundThrottle: options.backgroundThrottle ?? false,
      minFrequency: options.minFrequency ?? 20,
      maxFrequency: options.maxFrequency ?? null,
      streamReady: true,
    }),
  });
}

export function createFailedSpectrumSub(
  code = 'NOT_SUPPORTED',
  error = 'Spectrum subscription not supported',
): SpectrumSubscription {
  return Object.assign(vi.fn(), {
    ready: Promise.resolve({
      ok: false as const,
      code,
      error,
    }),
  });
}

export function createDefaultPcmStream(options?: {
  format?: MockPcmStream['format'];
}): MockPcmStream {
  const format =
    options && 'format' in options
      ? (options.format ?? null)
      : { sampleRate: 48000, channels: 2, capacityFrames: 16384, epoch: 1 };
  return {
    subscriptionId: 'stream-1',
    ready: Promise.resolve({ ok: true as const, subscriptionId: 'stream-1' }),
    format,
    ended: false,
    onFormat: vi.fn(() => () => {}),
    onEnded: vi.fn(() => () => {}),
    read: vi.fn(() => null),
    unsubscribe: vi.fn(),
  };
}

function createDefaultFullWaveform(): FullWaveformResult {
  return {
    success: true,
    status: 'ready',
    waveform: [],
    taskId: 'wf-default',
    cached: false,
    resolution: 200,
    method: 'rms',
    scale: 'linear',
  };
}

function createHttpRequestImpl(sdk: MockFbSdk) {
  return async (url: string, opts?: HttpRequestOptions): Promise<MockResponse<HttpGetSuccess>> => {
    const init = await sdk.http.get(url, opts);
    if (!init || init.success === false) {
      const msg =
        init && 'error' in init && typeof init.error === 'string' && init.error
          ? init.error
          : 'HTTP request failed';
      throw new Error(msg);
    }
    if (!init.async) {
      return init;
    }
    const requestId = init.requestId;
    if (!requestId) {
      throw new Error('HTTP async response missing requestId (host contract violation).');
    }
    const clientTimeoutMs = typeof opts?.timeout === 'number' ? opts.timeout + 5_000 : 35_000;
    return new Promise<MockResponse<HttpGetSuccess>>((resolve, reject) => {
      let timerId: ReturnType<typeof setTimeout> | null = null;
      let off: (() => void) | null = null;
      const cleanup = () => {
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        if (off !== null) {
          off();
          off = null;
        }
      };
      timerId = setTimeout(() => {
        cleanup();
        void sdk.http.abort(requestId).catch(() => undefined);
        reject(
          new Error(
            `HTTP request timeout (clientTimeout=${clientTimeoutMs}ms, requestId=${requestId})`,
          ),
        );
      }, clientTimeoutMs);
      off = sdk.on('http:response', (raw) => {
        const data = raw as
          | (MockResponse<HttpGetSuccess> & {
              requestId?: string;
              error?: string;
            })
          | null;
        if (!data || data.requestId !== requestId) return;
        cleanup();
        if (data.success) {
          resolve(data);
        } else {
          const err = new Error(data.error || 'HTTP request failed') as Error & {
            response?: unknown;
          };
          err.response = data;
          reject(err);
        }
      });
    });
  };
}

function createMetadataWriteImpl(sdk: MockFbSdk) {
  return async (
    path: string,
    tags: Parameters<FbSdk['metadata']['write']>[1],
    opts?: Parameters<FbSdk['metadata']['write']>[2],
  ) => {
    if (!sdk.isAvailable()) return hostUnavailableFailure('metadata.write');
    const subsong =
      typeof opts?.cueIndex === 'number' && opts.cueIndex >= 0
        ? opts.cueIndex
        : extractSubsong(path);
    const hasTags = Boolean(tags && Object.keys(tags).length > 0);
    if (!hasTags) {
      return {
        success: true as const,
        path,
        note: 'No tags to update',
        dispatched: false,
      };
    }
    queueMicrotask(() => {
      sdk.emit('metadata:writeComplete', {
        operation: 'write',
        path,
        subsong,
        code: 0,
        success: true,
        status: 'success',
      });
    });
    return {
      success: true as const,
      path,
      handlePath: path,
      subsong,
      dispatched: true,
      note: 'Write queued; await metadata:writeComplete',
    };
  };
}

function createMetadataWriteBatchImpl(sdk: MockFbSdk) {
  return async (items: Parameters<FbSdk['metadata']['writeBatch']>[0]) => {
    if (!sdk.isAvailable()) return hostUnavailableFailure('metadata.writeBatch');
    const list = Array.isArray(items) ? items : [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item.path !== 'string') continue;
      const tags = item.tags;
      const hasTags = Boolean(
        tags && typeof tags === 'object' && !Array.isArray(tags) && Object.keys(tags).length > 0,
      );
      if (!hasTags) continue;
      const subsong =
        typeof item.cueIndex === 'number' && item.cueIndex >= 0
          ? item.cueIndex
          : extractSubsong(item.path);
      queueMicrotask(() => {
        sdk.emit('metadata:writeComplete', {
          operation: 'write',
          path: item.path,
          subsong,
          code: 0,
          success: true,
          status: 'success',
        });
      });
    }
    return {
      success: true as const,
      successCount: list.length,
      failCount: 0,
      errors: [],
    };
  };
}

function wireDefaultImplementations(sdk: MockFbSdk): void {
  const gated =
    <Args extends unknown[], R>(method: string, factory: (...args: Args) => R | Promise<R>) =>
    async (...args: Args): Promise<R> => {
      if (!sdk.isAvailable()) {
        return hostUnavailableFailure(method) as unknown as R;
      }
      return await factory(...args);
    };

  sdk.ready.mockImplementation(async () => sdk.isAvailable());
  sdk.invoke.mockImplementation(async (method: string) =>
    sdk.isAvailable() ? { success: true } : hostUnavailableFailure(method),
  );

  sdk.player.getState.mockImplementation(
    gated('playback.getState', () => ({ success: true as const, state: 'stopped' as const })),
  );
  sdk.player.getCurrentTrack.mockImplementation(
    gated('playback.getCurrentTrack', () => ({
      success: true as const,
      found: false,
      track: undefined,
    })),
  );
  sdk.player.getPosition.mockImplementation(
    gated('playback.getPosition', () => ({ success: true as const, position: 0, duration: 0 })),
  );
  sdk.player.getVolume.mockImplementation(
    gated('playback.getVolume', () => ({
      success: true as const,
      volume: 100,
      volumeDb: 0,
      isMuted: false,
    })),
  );
  sdk.player.getOrder.mockImplementation(
    gated('playback.getPlaybackOrder', () => ({
      success: true as const,
      order: 0,
      orderName: 'default' as const,
    })),
  );
  sdk.player.getStopAfterCurrent.mockImplementation(
    gated('playback.getStopAfterCurrent', () => ({ success: true as const, enabled: false })),
  );
  sdk.player.getPlayingPlaylist.mockImplementation(
    gated('playback.getPlayingPlaylist', () => ({
      success: true as const,
      found: true,
      playlist: 0,
    })),
  );
  sdk.player.getCurrentTrackIndex.mockImplementation(
    gated('playback.getCurrentTrackIndex', () => ({
      success: true as const,
      found: false,
      index: -1,
    })),
  );
  sdk.player.toggle.mockImplementation(
    gated('playback.toggle', () => ({ success: true as const })),
  );
  sdk.player.next.mockImplementation(gated('playback.next', () => ({ success: true as const })));
  sdk.player.prev.mockImplementation(gated('playback.prev', () => ({ success: true as const })));
  sdk.player.stop.mockImplementation(gated('playback.stop', () => ({ success: true as const })));
  sdk.player.seek.mockImplementation(gated('playback.seek', () => ({ success: true as const })));
  sdk.player.setVolume.mockImplementation(
    gated('playback.setVolume', () => ({ success: true as const })),
  );
  sdk.player.mute.mockImplementation(gated('playback.mute', () => ({ success: true as const })));
  sdk.player.toggleMute.mockImplementation(
    gated('playback.toggleMute', () => ({ success: true as const })),
  );
  sdk.player.setOrder.mockImplementation(
    gated('playback.setPlaybackOrder', (order: PlaybackOrder | number) =>
      resolvePlaybackOrder(order),
    ),
  );
  sdk.player.toggleStopAfterCurrent.mockImplementation(
    gated('playback.toggleStopAfterCurrent', () => ({ success: true as const, enabled: true })),
  );
  sdk.player.playPaths.mockImplementation(
    gated('playback.playPaths', () => ({ success: true as const })),
  );

  sdk.dnd.getPaths.mockImplementation(() => []);
  sdk.dnd.getPathsAsync.mockImplementation(
    gated('dnd.getPathsAsync', () => ({ success: true as const, paths: [] })),
  );

  sdk.library.getStatus.mockImplementation(
    gated('library.getStatus', () => ({
      success: true as const,
      enabled: true,
      initialized: true,
      scanning: false,
      count: 0,
      itemCount: 0,
    })),
  );
  sdk.library.getAll.mockImplementation(
    gated('library.getAll', () => ({ success: true as const, tracks: [], items: [], total: 0 })),
  );
  sdk.library.enumerateTracks.mockImplementation(() => emptyTrackGenerator());
  sdk.library.getChanges.mockImplementation(
    gated('library.getChanges', () => ({
      success: true as const,
      epoch: 'epoch-1',
      revision: 1,
      resync: false,
      changed: [],
      removed: [],
    })),
  );
  sdk.library.getTracks.mockImplementation(
    gated('library.getTracks', () => ({ success: true as const, tracks: [] })),
  );
  sdk.library.getRecentlyAdded.mockImplementation(
    gated('library.getRecentlyAdded', () => ({ success: true as const, tracks: [] })),
  );
  sdk.library.getRoots.mockImplementation(
    gated('library.getRoots', () => ({ success: true as const, enabled: true, roots: [] })),
  );
  sdk.library.query.mockImplementation(
    gated('library.query', () => ({ success: true as const, total: 0, tracks: [] })),
  );
  sdk.library.invalidateCache.mockImplementation(
    gated('library.invalidateCache', () => ({ success: true as const })),
  );
  sdk.library.rescan.mockImplementation(
    gated('library.rescan', () => ({ success: true as const })),
  );
  sdk.library.refresh.mockImplementation(
    gated('library.refresh', () => ({ success: true as const })),
  );

  sdk.rating.get.mockImplementation(
    gated('rating.get', () => ({ success: true as const, rating: 0 })),
  );
  sdk.rating.set.mockImplementation(gated('rating.set', () => ({ success: true as const })));

  sdk.queue.get.mockImplementation(
    gated('queue.get', () => ({ success: true as const, items: [] })),
  );
  sdk.queue.getCount.mockImplementation(
    gated('queue.getCount', () => ({ success: true as const, count: 0 })),
  );
  sdk.queue.add.mockImplementation(gated('queue.add', () => ({ success: true as const })));
  sdk.queue.addPaths.mockImplementation(
    gated('queue.addPaths', () => ({ success: true as const })),
  );
  sdk.queue.insertNext.mockImplementation(
    gated('queue.insertNext', () => ({ success: true as const })),
  );
  sdk.queue.remove.mockImplementation(gated('queue.remove', () => ({ success: true as const })));
  sdk.queue.clear.mockImplementation(gated('queue.clear', () => ({ success: true as const })));
  sdk.queue.playNow.mockImplementation(gated('queue.playNow', () => ({ success: true as const })));

  sdk.playlist.getAll.mockImplementation(
    gated('playlist.getAll', () => ({ success: true as const, playlists: [] })),
  );
  sdk.playlist.getActive.mockImplementation(
    gated('playlist.getActive', () => ({ success: true as const, index: 0, guid: 'pl-0' })),
  );
  sdk.playlist.getPlaying.mockImplementation(
    gated('playlist.getPlaying', () => ({ success: true as const, index: 0, guid: 'pl-0' })),
  );
  sdk.playlist.getCount.mockImplementation(
    gated('playlist.getCount', () => ({ success: true as const, count: 0 })),
  );
  sdk.playlist.getTracks.mockImplementation(
    gated('playlist.getTracks', () => ({ success: true as const, tracks: [] })),
  );
  sdk.playlist.getTracksAt.mockImplementation(
    gated('playlist.getTracksAt', () => ({ success: true as const, tracks: [] })),
  );
  sdk.playlist.create.mockImplementation(
    gated('playlist.create', () => ({ success: true as const, index: 0, guid: 'pl-1' })),
  );
  sdk.playlist.createManagedAutoplaylist.mockImplementation(
    gated('playlist.createManagedAutoplaylist', () => ({
      success: true as const,
      playlistGuid: 'pl-auto-1',
    })),
  );
  sdk.playlist.rename.mockImplementation(
    gated('playlist.rename', () => ({ success: true as const })),
  );
  sdk.playlist.duplicate.mockImplementation(
    gated('playlist.duplicate', () => ({ success: true as const, index: 1, guid: 'pl-copy-1' })),
  );
  sdk.playlist.remove.mockImplementation(
    gated('playlist.remove', () => ({ success: true as const })),
  );
  sdk.playlist.moveTracks.mockImplementation(
    gated('playlist.moveTracks', () => ({ success: true as const })),
  );
  sdk.playlist.insertTracks.mockImplementation(
    gated('playlist.insertTracks', () => ({ success: true as const })),
  );
  sdk.playlist.removeTracks.mockImplementation(
    gated('playlist.removeTracks', () => ({ success: true as const })),
  );
  sdk.playlist.reorder.mockImplementation(
    gated('playlist.reorder', () => ({ success: true as const })),
  );
  sdk.playlist.sort.mockImplementation(gated('playlist.sort', () => ({ success: true as const })));
  sdk.playlist.shuffle.mockImplementation(
    gated('playlist.shuffle', () => ({ success: true as const })),
  );
  sdk.playlist.clear.mockImplementation(
    gated('playlist.clear', () => ({ success: true as const })),
  );
  sdk.playlist.addHandles.mockImplementation(
    gated(
      'playlist.addHandles',
      (playlist: string | number, handles: Parameters<FbSdk['playlist']['addHandles']>[1]) => ({
        success: true as const,
        playlist: typeof playlist === 'number' ? playlist : 0,
        playlistGuid: typeof playlist === 'string' ? playlist : 'pl-0',
        requestedCount: Array.isArray(handles) ? handles.length : 0,
        addedCount: 0,
        invalidCount: 0,
        countBefore: 0,
        totalCount: 0,
      }),
    ),
  );
  sdk.playlist.add.mockImplementation(gated('playlist.add', () => ({ success: true as const })));
  sdk.playlist.setActive.mockImplementation(
    gated('playlist.setActive', () => ({ success: true as const })),
  );
  sdk.playlist.playTrack.mockImplementation(
    gated('playlist.playTrack', () => ({ success: true as const })),
  );
  sdk.playlist.replaceAllAndPlay.mockImplementation(
    gated('playlist.replaceAllAndPlay', () => ({ success: true as const })),
  );

  sdk.metadata.read.mockImplementation(
    gated('metadata.read', () => ({
      success: true as const,
      tags: {},
      info: { duration: 0, bitrate: 0, sampleRate: 0, channels: 0, codec: '' },
    })),
  );
  sdk.metadata.write.mockImplementation(createMetadataWriteImpl(sdk));
  sdk.metadata.writeBatch.mockImplementation(createMetadataWriteBatchImpl(sdk));

  sdk.shell.showInExplorer.mockImplementation(
    gated('shell.showInExplorer', () => ({ success: true as const })),
  );
  sdk.shell.openWith.mockImplementation(
    gated('shell.openWith', () => ({ success: true as const })),
  );
  sdk.shell.openExternal.mockImplementation(
    gated('shell.openExternal', () => ({ success: true as const })),
  );
  sdk.shell.spawn.mockImplementation(
    gated('shell.spawn', () => ({
      success: true as const,
      processId: 1234,
      exited: true,
      exitCode: 0,
    })),
  );
  sdk.file.read.mockImplementation(
    gated('file.read', () => ({ success: false as const, error: 'Not found' })),
  );
  sdk.file.list.mockImplementation(
    gated('file.list', () => ({ success: true as const, files: [], directories: [], items: [] })),
  );
  sdk.file.delete.mockImplementation(gated('file.delete', () => ({ success: true as const })));
  sdk.dialog.openFolder.mockImplementation(
    gated('dialog.openFolder', () => ({
      success: true as const,
      canceled: true,
      folderPath: '',
    })),
  );
  sdk.lyrics.get.mockImplementation(
    gated('lyrics.get', () => ({ success: true as const, available: false, lyrics: '' })),
  );
  sdk.lyrics.exists.mockImplementation(
    gated('lyrics.exists', () => ({ success: true as const, exists: false, sources: [] })),
  );
  sdk.lyrics.save.mockImplementation(gated('lyrics.save', () => ({ success: true as const })));

  sdk.http.get.mockImplementation(
    gated('http.get', (_url: string, opts?: HttpRequestOptions) => {
      if (opts?.async === false) {
        return { success: false as const, error: 'Not found' };
      }
      return {
        success: true as const,
        async: true,
        requestId: `http_mock_${++httpRequestSeq}`,
      };
    }),
  );
  sdk.http.request.mockImplementation(createHttpRequestImpl(sdk));
  sdk.http.download.mockImplementation(
    gated('http.download', (_url: string, saveTo: string) => ({
      success: true as const,
      status: 200,
      bytesWritten: 1024,
      path: saveTo,
    })),
  );
  sdk.http.abort.mockImplementation(gated('http.abort', () => ({ success: true as const })));

  sdk.menu.showNativePopup.mockImplementation(
    gated('menu.showNativePopup', () => ({ success: true as const })),
  );
  sdk.misc.showPreferences.mockImplementation(
    gated('misc.showPreferences', () => ({ success: true as const })),
  );
  sdk.misc.getProfilePath.mockImplementation(
    gated('misc.getProfilePath', () => ({
      success: false as const,
      error: 'Profile path not mocked',
    })),
  );
  sdk.webview.getSource.mockImplementation(
    gated('webview.getSource', () => ({
      success: false as const,
      error: 'Webview source not mocked',
    })),
  );

  sdk.ui.startDrag.mockImplementation(gated('ui.startDrag', () => ({ success: true as const })));
  sdk.ui.toggleMaximize.mockImplementation(
    gated('ui.toggleMaximize', () => ({ success: true as const })),
  );
  sdk.ui.toggleFullscreen.mockImplementation(
    gated('ui.toggleFullscreen', () => ({ success: true as const })),
  );
  sdk.ui.minimize.mockImplementation(gated('ui.minimize', () => ({ success: true as const })));
  sdk.ui.close.mockImplementation(gated('ui.close', () => ({ success: true as const })));
  sdk.ui.focus.mockImplementation(gated('ui.focus', () => ({ success: true as const })));
  sdk.ui.setMica.mockImplementation(gated('ui.setMica', () => ({ success: true as const })));
  sdk.ui.setDarkMode.mockImplementation(
    gated('ui.setDarkMode', () => ({ success: true as const })),
  );
  sdk.ui.setCornerPreference.mockImplementation(
    gated('ui.setCornerPreference', () => ({ success: true as const })),
  );
  sdk.ui.setSize.mockImplementation(gated('ui.setSize', () => ({ success: true as const })));
  sdk.ui.setMinSize.mockImplementation(gated('ui.setMinSize', () => ({ success: true as const })));
  sdk.ui.setTitle.mockImplementation(gated('ui.setTitle', () => ({ success: true as const })));
  sdk.ui.isMaximized.mockImplementation(
    gated('ui.isMaximized', () => ({ success: true as const, isMaximized: false })),
  );
  sdk.ui.getDpiScale.mockImplementation(
    gated('ui.getDpiScale', () => ({ success: true as const, dpi: 96, scale: 1 })),
  );
  sdk.ui.getAllWindows.mockImplementation(
    gated('ui.getAllWindows', () => ({ success: true as const, items: [] })),
  );
  sdk.ui.createPopup.mockImplementation(
    gated('ui.createPopup', () => ({ success: true as const, windowId: 'popup-1' })),
  );
  sdk.ui.setTitlebarHeight.mockImplementation(
    gated('ui.setTitlebarHeight', () => ({ success: true as const })),
  );
  sdk.ui.setDragRegions.mockImplementation(
    gated('ui.setDragRegions', () => ({ success: true as const })),
  );
  sdk.ui.clearDragRegions.mockImplementation(
    gated('ui.clearDragRegions', () => ({ success: true as const })),
  );
  sdk.ui.setNoDragRegions.mockImplementation(
    gated('ui.setNoDragRegions', () => ({ success: true as const })),
  );
  sdk.ui.clearNoDragRegions.mockImplementation(
    gated('ui.clearNoDragRegions', () => ({ success: true as const })),
  );
  sdk.ui.setMaximizeButtonRegion.mockImplementation(
    gated('ui.setMaximizeButtonRegion', () => ({ success: true as const })),
  );

  sdk.taskbar.setProgress.mockImplementation(
    gated('taskbar.setProgress', () => ({ success: true as const })),
  );
  sdk.tray.create.mockImplementation(gated('tray.create', () => ({ success: true as const })));
  sdk.tray.destroy.mockImplementation(gated('tray.destroy', () => ({ success: true as const })));
  sdk.tray.setIcon.mockImplementation(gated('tray.setIcon', () => ({ success: true as const })));
  sdk.tray.setTooltip.mockImplementation(
    gated('tray.setTooltip', () => ({ success: true as const })),
  );
  sdk.tray.setContextMenu.mockImplementation(
    gated('tray.setContextMenu', () => ({ success: true as const })),
  );
  sdk.tray.setMinimizeToTray.mockImplementation(
    gated('tray.setMinimizeToTray', () => ({ success: true as const })),
  );
  sdk.tray.setCloseToTray.mockImplementation(
    gated('tray.setCloseToTray', () => ({ success: true as const })),
  );
  sdk.tray.setClickAction.mockImplementation(
    gated('tray.setClickAction', () => ({ success: true as const })),
  );

  sdk.keyboard.setReservedKeys.mockImplementation(
    gated('keyboard.setReservedKeys', () => ({ success: true as const })),
  );

  sdk.config.get.mockImplementation(
    gated('config.get', () => ({ success: true as const, found: false, value: null })),
  );
  sdk.config.set.mockImplementation(gated('config.set', () => ({ success: true as const })));
  sdk.config.getOutputConfig.mockImplementation(
    gated('config.getOutputConfig', () => ({
      success: true as const,
      outputId: '{00000000-0000-0000-0000-000000000000}',
      deviceId: '{00000000-0000-0000-0000-000000000000}',
      bufferLength: 0.25,
      bitDepth: 24,
      useDither: false,
      useFades: false,
      outputName: 'Default Output',
      deviceName: 'Default Device',
    })),
  );
  sdk.config.getOutputDevices.mockImplementation(
    gated('config.getOutputDevices', () => ({ success: true as const, devices: [], count: 0 })),
  );
  sdk.config.setOutputDevice.mockImplementation(
    gated('config.setOutputDevice', () => ({ success: true as const })),
  );
  sdk.config.setOutputBuffer.mockImplementation(
    gated('config.setOutputBuffer', () => ({ success: true as const })),
  );
  sdk.config.getComponents.mockImplementation(
    gated('config.getComponents', () => ({ success: true as const, components: [] })),
  );
  sdk.config.getVersionInfo.mockImplementation(
    gated('config.getVersionInfo', () => ({
      success: false as const,
      code: 'NOT_FOUND' as const,
      error: 'Version info not mocked',
    })),
  );
  sdk.config.showLibraryPreferences.mockImplementation(
    gated('config.showLibraryPreferences', () => ({ success: true as const })),
  );

  sdk.output.getEntries.mockImplementation(
    gated('output.getEntries', () => ({ success: true as const, entries: [], count: 0 })),
  );
  sdk.output.getDevices.mockImplementation(
    gated('output.getDevices', () => ({ success: true as const, devices: [], count: 0 })),
  );
  sdk.discovery.getComponents.mockImplementation(
    gated('discovery.getComponents', () => ({ success: true as const, components: [], count: 0 })),
  );
  sdk.discovery.getInputFormats.mockImplementation(
    gated('discovery.getInputFormats', () => ({
      success: true as const,
      fileTypes: [],
      count: 0,
    })),
  );

  sdk.dsp.getChain.mockImplementation(
    gated('dsp.getChain', () => ({
      success: true as const,
      dsps: [],
      activePreset: '',
      activePresetIndex: -1,
    })),
  );
  sdk.dsp.getPresets.mockImplementation(
    gated('dsp.getPresets', () => ({
      success: true as const,
      presets: [],
      count: 0,
      selectedIndex: -1,
    })),
  );
  sdk.dsp.getAvailable.mockImplementation(
    gated('dsp.getAvailable', () => ({ success: true as const, dsps: [] })),
  );
  sdk.dsp.applyPreset.mockImplementation(
    gated('dsp.applyPreset', () => ({ success: true as const })),
  );
  sdk.dsp.setChain.mockImplementation(gated('dsp.setChain', () => ({ success: true as const })));
  sdk.dsp.addDsp.mockImplementation(gated('dsp.addDsp', () => ({ success: true as const })));
  sdk.dsp.removeDsp.mockImplementation(gated('dsp.removeDsp', () => ({ success: true as const })));
  sdk.dsp.moveDsp.mockImplementation(gated('dsp.moveDsp', () => ({ success: true as const })));

  sdk.replaygain.getSettings.mockImplementation(
    gated('replaygain.getSettings', () => ({
      success: true as const,
      sourceMode: 'none' as const,
      processingMode: 'none' as const,
      preampWithRg: 0,
      preampWithoutRg: 0,
      active: false,
    })),
  );
  sdk.replaygain.get.mockImplementation(
    gated('replaygain.get', (...args: unknown[]) => {
      const first = args[0];
      const paths =
        typeof first === 'string'
          ? [first]
          : Array.isArray(first)
            ? first.filter((p): p is string => typeof p === 'string')
            : first &&
                typeof first === 'object' &&
                'paths' in first &&
                Array.isArray((first as { paths: unknown }).paths)
              ? (first as { paths: unknown[] }).paths.filter(
                  (p): p is string => typeof p === 'string',
                )
              : [];
      return {
        success: true as const,
        results: paths.map((path) => ({ path, hasReplayGain: false, success: true as const })),
      };
    }),
  );
  sdk.replaygain.setMode.mockImplementation(
    gated('replaygain.setMode', () => ({ success: true as const })),
  );
  sdk.replaygain.setPreamp.mockImplementation(
    gated('replaygain.setPreamp', () => ({ success: true as const })),
  );
  sdk.replaygain.scan.mockImplementation(
    gated('replaygain.scan', () => ({ success: true as const })),
  );
  sdk.replaygain.clear.mockImplementation(
    gated('replaygain.clear', () => ({ success: true as const })),
  );

  sdk.titleformat.eval.mockImplementation(
    gated('titleformat.eval', () => ({ success: true as const, result: '' })),
  );
  sdk.titleformat.evalFieldsBatch.mockImplementation(
    gated('titleformat.evalFieldsBatch', () => ({ success: true as const, results: [] })),
  );

  sdk.audio.decodePcm.mockImplementation(async () => {
    throw new Error('decodePcm mock not configured');
  });
  sdk.audio.generateFullWaveform.mockImplementation(
    gated('audio.generateFullWaveform', () => createDefaultFullWaveform()),
  );
  sdk.audio.subscribeSpectrum.mockImplementation((_cb, options) => {
    if (!sdk.isAvailable()) {
      return createFailedSpectrumSub('NOT_SUPPORTED', 'No foobar2000 host is available');
    }
    return createDefaultSpectrumSub(options);
  });
  sdk.audio.subscribeStream.mockImplementation(() => createDefaultPcmStream());

  sdk.artwork.getFb2kUrlByPathBatch.mockImplementation(
    gated('artwork.getFb2kUrlByPathBatch', () => ({ success: true as const, artworks: [] })),
  );
  sdk.artwork.getFb2kUrlByPath.mockImplementation(
    gated('artwork.getFb2kUrlByPath', () => ({ success: true as const, available: false })),
  );
  sdk.artwork.getFb2kUrl.mockImplementation(
    gated('artwork.getFb2kUrl', () => ({ success: true as const, available: false })),
  );
  sdk.artwork.getCurrent.mockImplementation(
    gated('artwork.getCurrent', () => ({ success: true as const, available: false })),
  );
  sdk.artwork.getAvailableArtwork.mockImplementation(
    gated('artwork.getAvailableArtwork', () => ({ success: true as const, artworks: [] })),
  );
  sdk.artwork.getFolderImages.mockImplementation(
    gated('artwork.getFolderImages', () => ({ success: true as const, images: [] })),
  );
  sdk.artwork.getLyrics.mockImplementation(
    gated('artwork.getLyrics', () => ({ success: true as const, available: false, lyrics: '' })),
  );
}

export function createMockFbSdk(): MockFbSdk {
  const sdk: MockFbSdk = {
    isAvailable: vi.fn(() => false),
    ready: vi.fn(),
    on: vi.fn(() => () => {}),
    off: vi.fn(),
    once: vi.fn(() => () => {}),
    invoke: vi.fn(),
    state: {
      volume: 0,
      isPlaying: false,
      currentTrack: null,
      position: 0,
    },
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
      getState: vi.fn(),
      getCurrentTrack: vi.fn(),
      getPosition: vi.fn(),
      getVolume: vi.fn(),
      getOrder: vi.fn(),
      getStopAfterCurrent: vi.fn(),
      getPlayingPlaylist: vi.fn(),
      getCurrentTrackIndex: vi.fn(),
      toggle: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      stop: vi.fn(),
      seek: vi.fn(),
      setVolume: vi.fn(),
      mute: vi.fn(),
      toggleMute: vi.fn(),
      setOrder: vi.fn(),
      toggleStopAfterCurrent: vi.fn(),
      playPaths: vi.fn(),
    },
    dnd: {
      getPaths: vi.fn(),
      getPathsAsync: vi.fn(),
    },
    library: {
      getStatus: vi.fn(),
      getAll: vi.fn(),
      enumerateTracks: vi.fn(),
      getChanges: vi.fn(),
      getTracks: vi.fn(),
      getRecentlyAdded: vi.fn(),
      getRoots: vi.fn(),
      query: vi.fn(),
      invalidateCache: vi.fn(),
      rescan: vi.fn(),
      refresh: vi.fn(),
    },
    rating: {
      get: vi.fn(),
      set: vi.fn(),
    },
    queue: {
      get: vi.fn(),
      getCount: vi.fn(),
      add: vi.fn(),
      addPaths: vi.fn(),
      insertNext: vi.fn(),
      remove: vi.fn(),
      clear: vi.fn(),
      playNow: vi.fn(),
    },
    playlist: {
      getAll: vi.fn(),
      getActive: vi.fn(),
      getPlaying: vi.fn(),
      getCount: vi.fn(),
      getTracks: vi.fn(),
      getTracksAt: vi.fn(),
      create: vi.fn(),
      createManagedAutoplaylist: vi.fn(),
      rename: vi.fn(),
      duplicate: vi.fn(),
      remove: vi.fn(),
      moveTracks: vi.fn(),
      insertTracks: vi.fn(),
      removeTracks: vi.fn(),
      reorder: vi.fn(),
      sort: vi.fn(),
      shuffle: vi.fn(),
      clear: vi.fn(),
      addHandles: vi.fn(),
      add: vi.fn(),
      setActive: vi.fn(),
      playTrack: vi.fn(),
      replaceAllAndPlay: vi.fn(),
    },
    metadata: {
      read: vi.fn(),
      write: vi.fn(),
      writeBatch: vi.fn(),
    },
    shell: {
      showInExplorer: vi.fn(),
      openWith: vi.fn(),
      openExternal: vi.fn(),
      spawn: vi.fn(),
    },
    file: {
      read: vi.fn(),
      list: vi.fn(),
      delete: vi.fn(),
    },
    dialog: {
      openFolder: vi.fn(),
    },
    lyrics: {
      get: vi.fn(),
      exists: vi.fn(),
      save: vi.fn(),
    },
    http: {
      get: vi.fn(),
      request: vi.fn(),
      download: vi.fn(),
      abort: vi.fn(),
    },
    menu: {
      showNativePopup: vi.fn(),
    },
    misc: {
      showPreferences: vi.fn(),
      getProfilePath: vi.fn(),
    },
    webview: {
      getSource: vi.fn(),
    },
    ui: {
      startDrag: vi.fn(),
      toggleMaximize: vi.fn(),
      toggleFullscreen: vi.fn(),
      minimize: vi.fn(),
      close: vi.fn(),
      focus: vi.fn(),
      setMica: vi.fn(),
      setDarkMode: vi.fn(),
      setCornerPreference: vi.fn(),
      setSize: vi.fn(),
      setMinSize: vi.fn(),
      setTitle: vi.fn(),
      isMaximized: vi.fn(),
      getDpiScale: vi.fn(),
      getAllWindows: vi.fn(),
      createPopup: vi.fn(),
      setTitlebarHeight: vi.fn(),
      setDragRegions: vi.fn(),
      clearDragRegions: vi.fn(),
      setNoDragRegions: vi.fn(),
      clearNoDragRegions: vi.fn(),
      setMaximizeButtonRegion: vi.fn(),
    },
    taskbar: {
      setProgress: vi.fn(),
    },
    tray: {
      create: vi.fn(),
      destroy: vi.fn(),
      setIcon: vi.fn(),
      setTooltip: vi.fn(),
      setContextMenu: vi.fn(),
      setMinimizeToTray: vi.fn(),
      setCloseToTray: vi.fn(),
      setClickAction: vi.fn(),
    },
    keyboard: {
      setReservedKeys: vi.fn(),
    },
    config: {
      get: vi.fn(),
      set: vi.fn(),
      getOutputConfig: vi.fn(),
      getOutputDevices: vi.fn(),
      setOutputDevice: vi.fn(),
      setOutputBuffer: vi.fn(),
      getComponents: vi.fn(),
      getVersionInfo: vi.fn(),
      showLibraryPreferences: vi.fn(),
    },
    output: {
      getEntries: vi.fn(),
      getDevices: vi.fn(),
    },
    discovery: {
      getComponents: vi.fn(),
      getInputFormats: vi.fn(),
    },
    dsp: {
      getChain: vi.fn(),
      getPresets: vi.fn(),
      getAvailable: vi.fn(),
      applyPreset: vi.fn(),
      setChain: vi.fn(),
      addDsp: vi.fn(),
      removeDsp: vi.fn(),
      moveDsp: vi.fn(),
    },
    replaygain: {
      getSettings: vi.fn(),
      get: vi.fn(),
      setMode: vi.fn(),
      setPreamp: vi.fn(),
      scan: vi.fn(),
      clear: vi.fn(),
    },
    titleformat: {
      eval: vi.fn(),
      evalFieldsBatch: vi.fn(),
    },
    audio: {
      decodePcm: vi.fn(),
      generateFullWaveform: vi.fn(),
      subscribeSpectrum: vi.fn(),
      subscribeStream: vi.fn(),
    },
    artwork: {
      getFb2kUrlByPathBatch: vi.fn(),
      getFb2kUrlByPath: vi.fn(),
      getFb2kUrl: vi.fn(),
      getCurrent: vi.fn(),
      getAvailableArtwork: vi.fn(),
      getFolderImages: vi.fn(),
      getLyrics: vi.fn(),
    },
  };

  attachEventBus(sdk);
  wireDefaultImplementations(sdk);
  return sdk;
}

export const mockFbSdk = createMockFbSdk();

function resetAllMocks(obj: object): void {
  for (const val of Object.values(obj)) {
    if (typeof val === 'function' && 'mockReset' in val && typeof val.mockReset === 'function') {
      val.mockReset();
    } else if (val && typeof val === 'object') {
      resetAllMocks(val);
    }
  }
}

export function resetMockFbSdk(sdk: MockFbSdk = mockFbSdk): void {
  sdk.clearListeners();
  httpRequestSeq = 0;
  sdk.state.volume = 0;
  sdk.state.isPlaying = false;
  sdk.state.currentTrack = null;
  sdk.state.position = 0;

  resetAllMocks(sdk);
  sdk.isAvailable.mockReturnValue(false);
  attachEventBus(sdk);
  wireDefaultImplementations(sdk);
}
