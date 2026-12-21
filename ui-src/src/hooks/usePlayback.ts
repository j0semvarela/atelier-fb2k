import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type { ConfigOutputDevice, PlaybackOrder, Track } from 'foo-webview-sdk';
import type { DynamicPalette, PlaybackSnapshot } from '@/types/models';
import { artworkCache, NOW_PLAYING_COVER_SIZE } from '@/services/artworkCache';
import {
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
} from '@/utils/colorExtract';
import { fetchTrackTechInfo } from '@/services/fbActions';
import { setOutputBufferMs as applyOutputBufferMs } from '@/services/audioEngine';
import { logDiag } from '@/services/diagLog';
import { playbackClock } from '@/services/playbackClock';
import { syncVolumeState } from '@/services/volumeStore';
import { getParentDir } from '@/utils/format';
import { clamp } from '@/utils/math';

export interface OutputDeviceState {
  devices: ConfigOutputDevice[];
  currentOutputName: string;
  currentOutputModule: string;
  currentDeviceName: string;
  bitDepth: number;
  bufferLength: number;
  useDither: boolean;
  useFades: boolean;
}

export type ToggleStopAfterResult = { ok: true; enabled: boolean } | { ok: false };

export interface PlaybackHookResult {
  playback: PlaybackSnapshot;
  coverUrl: string | null;
  palette: DynamicPalette;
  outputState: OutputDeviceState;
  togglePlayPause: () => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  stopPlayback: () => Promise<void>;
  seekTo: (seconds: number) => Promise<void>;
  setVolume: (percent: number) => Promise<void>;
  setBitPerfectVolume: () => Promise<boolean>;
  toggleMute: () => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
  setPlaybackOrder: (order: PlaybackOrder) => Promise<boolean>;
  toggleStopAfterCurrent: () => Promise<ToggleStopAfterResult>;
  refreshOutputDevices: () => Promise<void>;
  selectOutputDevice: (outputId: string, deviceId: string) => Promise<boolean>;
  setOutputBufferMs: (ms: number) => Promise<boolean>;
}

const INITIAL_PLAYBACK: PlaybackSnapshot = {
  state: 'stopped',
  track: null,
  position: 0,
  duration: 0,
  volume: 100,
  volumeDb: 0,
  isMuted: false,
  order: 'default',
  stopAfterCurrent: false,
  tech: null,
};

const INITIAL_OUTPUT: OutputDeviceState = {
  devices: [],
  currentOutputName: 'Default Output',
  currentOutputModule: '',
  currentDeviceName: '',
  bitDepth: 0,
  bufferLength: 0,
  useDither: false,
  useFades: false,
};

const PLAYBACK_ORDERS: PlaybackOrder[] = [
  'default',
  'repeat-playlist',
  'repeat-track',
  'random',
  'shuffle-tracks',
  'shuffle-albums',
  'shuffle-folders',
];

function percentToApproxDb(percent: number): number {
  if (percent <= 0) return -100;
  if (percent >= 100) return 0;
  return clamp(Math.round(50 * Math.log10(percent / 100) * 10) / 10, -100, 0);
}

function albumContinuityKey(track: Track): string {
  const canon = artworkCache.resolveCanonicalKey(track.path);
  const album = (track.album || '').trim().toLowerCase();
  if (!album || album === 'unknown album') return canon;
  const dir = getParentDir(track.absolutePath || track.path).toLowerCase();
  return dir ? `${dir}|${album}` : canon;
}

function preloadAndDecode(url: string): Promise<void> {
  if (artworkCache.isDecoded(url)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = (markOk: boolean) => {
      if (settled) return;
      settled = true;
      if (markOk) artworkCache.markDecoded(url);
      resolve();
    };
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = url;
    if (typeof img.decode === 'function') {
      img.decode().then(
        () => finish(true),
        () => {
          // onload/onerror handles fallback settlement
        },
      );
    }
  });
}

export function usePlayback(cacheVersion = 0): PlaybackHookResult {
  const [playback, setPlayback] = useState<PlaybackSnapshot>(INITIAL_PLAYBACK);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [palette, setPalette] = useState<DynamicPalette>(DEFAULT_PALETTE);
  const [outputState, setOutputState] = useState<OutputDeviceState>(INITIAL_OUTPUT);

  const mountedRef = useRef(true);
  const currentTrackRef = useRef<Track | null>(null);
  const coverUrlRef = useRef<string | null>(null);
  const lastAlbumKeyRef = useRef<string | null>(null);
  const coverIsHiResRef = useRef(false);
  const orderRef = useRef<PlaybackOrder>('default');
  const trackReqSeqRef = useRef(0);
  const trackChangeSeqRef = useRef(0);
  const dynamicInfoSeqRef = useRef(0);
  const orderSeqRef = useRef(0);
  const outputRefreshInFlightRef = useRef(false);
  const outputRefreshPendingRef = useRef(false);
  const outputSwitchInFlightRef = useRef(false);
  const volumeSendTimerRef = useRef<number | null>(null);
  const pendingVolumeRef = useRef<number | null>(null);
  const volumeSeqRef = useRef(0);
  const volumeInFlightSeqRef = useRef<number | null>(null);
  const lastSentVolumeRef = useRef<number | null>(null);
  const volumeHoldUntilRef = useRef(0);
  const coverRetainReleaseRef = useRef<(() => void) | null>(null);
  const retainedCoverKeyRef = useRef<string | null>(null);

  currentTrackRef.current = playback.track;
  coverUrlRef.current = coverUrl;
  orderRef.current = playback.order;

  const clearVolumeDragState = useCallback((bumpSeq = true) => {
    if (bumpSeq) volumeSeqRef.current++;
    if (volumeSendTimerRef.current !== null) {
      window.clearTimeout(volumeSendTimerRef.current);
      volumeSendTimerRef.current = null;
    }
    pendingVolumeRef.current = null;
    volumeInFlightSeqRef.current = null;
    lastSentVolumeRef.current = null;
    volumeHoldUntilRef.current = 0;
  }, []);

  const retainCoverPath = useCallback((path: string | null) => {
    const nextKey = path ? artworkCache.resolveCanonicalKey(path) : null;
    if (nextKey === retainedCoverKeyRef.current) return;
    coverRetainReleaseRef.current?.();
    coverRetainReleaseRef.current = null;
    retainedCoverKeyRef.current = nextKey;
    if (path) {
      coverRetainReleaseRef.current = artworkCache.retain(path);
    }
  }, []);

  const reconcileVolumeFromHost = useCallback(async (expectedSeq: number) => {
    if (!fb.isAvailable()) return;
    try {
      const actualVol = await fb.player.getVolume();
      if (!mountedRef.current || volumeSeqRef.current !== expectedSeq) return;
      if (actualVol.success) {
        syncVolumeState({
          volume: actualVol.volume,
          volumeDb: actualVol.volumeDb,
          isMuted: actualVol.isMuted,
        });
      }
    } catch (reconcileErr) {
      logDiag('playback', 'Failed to reconcile volume from host', reconcileErr);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearVolumeDragState(true);
      retainCoverPath(null);
    };
  }, [clearVolumeDragState, retainCoverPath]);

  const refreshTrackExtras = useCallback(
    async (track: Track | null, forceArtwork = false) => {
      const reqSeq = ++trackReqSeqRef.current;
      dynamicInfoSeqRef.current++;

      if (!track) {
        lastAlbumKeyRef.current = null;
        coverIsHiResRef.current = false;
        retainCoverPath(null);
        if (!mountedRef.current) return;
        setCoverUrl(null);
        setPalette(DEFAULT_PALETTE);
        setPlayback((prev) => (prev.tech === null ? prev : { ...prev, tech: null }));
        return;
      }

      const nextAlbumKey = albumContinuityKey(track);
      const sameAlbumActive =
        !forceArtwork &&
        Boolean(coverUrlRef.current) &&
        lastAlbumKeyRef.current === nextAlbumKey &&
        coverIsHiResRef.current === true;

      if (sameAlbumActive) {
        // Same album & folder with confirmed hi-res cover: keep cover & palette untouched (0 IPC, 0 flicker)
        try {
          const tech = await fetchTrackTechInfo(track);
          if (!mountedRef.current || reqSeq !== trackReqSeqRef.current) return;
          setPlayback((prev) => {
            if (prev.track?.path !== track.path || prev.track?.subsong !== track.subsong)
              return prev;
            return { ...prev, tech };
          });
        } catch (err) {
          logDiag('playback', 'Failed to refresh same-album track tech info', err);
        }
        return;
      }

      if (forceArtwork) {
        coverIsHiResRef.current = false;
      }

      // 0ms instant preview from session cache (preferring 1400px hi-res cache, then 720px canonical)
      const instantHiRes = !forceArtwork ? artworkCache.getCachedHighRes(track.path) : undefined;
      const instantCover =
        instantHiRes || (!forceArtwork ? artworkCache.getCached(track.path) : undefined);
      if (instantCover && mountedRef.current) {
        retainCoverPath(track.path);
        setCoverUrl(instantCover);
        lastAlbumKeyRef.current = nextAlbumKey;
        coverIsHiResRef.current = Boolean(instantHiRes);
      }
      const instantPalette = getCachedPaletteForPath(track.path);
      if (instantPalette && mountedRef.current) setPalette(instantPalette);

      try {
        const [artInfo, tech] = await Promise.all([
          instantHiRes
            ? Promise.resolve({ url: instantHiRes, isHiRes: true })
            : artworkCache
                .getCurrentHighResInfo(track.path, NOW_PLAYING_COVER_SIZE)
                .catch((err) => {
                  logDiag('artwork', 'Failed to load high-resolution track artwork', err);
                  return { url: null, isHiRes: false };
                }),
          fetchTrackTechInfo(track),
        ]);

        // Cancel stale async responses when rapidly skipping tracks
        if (!mountedRef.current || reqSeq !== trackReqSeqRef.current) return;

        setPlayback((prev) => {
          if (prev.track?.path !== track.path || prev.track?.subsong !== track.subsong) return prev;
          return { ...prev, tech };
        });

        if (artInfo.url) {
          // Pre-decode offscreen BEFORE swapping coverUrl so CoverArt upgrades seamlessly with 0 flicker
          await preloadAndDecode(artInfo.url);
          if (!mountedRef.current || reqSeq !== trackReqSeqRef.current) return;
          lastAlbumKeyRef.current = nextAlbumKey;
          coverIsHiResRef.current = artInfo.isHiRes;
          retainCoverPath(track.path);
          setCoverUrl((prev) => (prev === artInfo.url ? prev : artInfo.url));
          const extracted = await extractPaletteFromUrl(artInfo.url, track.path);
          if (mountedRef.current && reqSeq === trackReqSeqRef.current) {
            setPalette(extracted);
          }
        } else {
          lastAlbumKeyRef.current = null;
          coverIsHiResRef.current = false;
          retainCoverPath(null);
          setCoverUrl(null);
          setPalette(DEFAULT_PALETTE);
        }
      } catch (err) {
        logDiag('playback', 'Failed to load track artwork or tech metadata', err);
      }
    },
    [retainCoverPath],
  );

  const refreshOutputDevices = useCallback(async () => {
    if (!fb.isAvailable()) return;
    if (outputRefreshInFlightRef.current) {
      outputRefreshPendingRef.current = true;
      return;
    }
    outputRefreshInFlightRef.current = true;
    try {
      do {
        outputRefreshPendingRef.current = false;
        const [devRes, cfgRes] = await Promise.all([
          fb.config.getOutputDevices(),
          fb.config.getOutputConfig(),
        ]);
        if (!mountedRef.current) return;
        const devices = devRes.success ? devRes.devices : [];
        const currentDev = devices.find((d) => d.isCurrent);
        setOutputState({
          devices,
          currentOutputName:
            (cfgRes.success && (cfgRes.deviceName || cfgRes.outputName)) ||
            currentDev?.name ||
            'Audio Output',
          currentOutputModule: cfgRes.success ? cfgRes.outputName || '' : '',
          currentDeviceName: currentDev?.name || (cfgRes.success ? cfgRes.deviceName || '' : ''),
          bitDepth: cfgRes.success ? cfgRes.bitDepth : 0,
          bufferLength:
            cfgRes.success && Number.isFinite(cfgRes.bufferLength) ? cfgRes.bufferLength : 0,
          useDither: cfgRes.success ? Boolean(cfgRes.useDither) : false,
          useFades: cfgRes.success ? Boolean(cfgRes.useFades) : false,
        });
      } while (outputRefreshPendingRef.current && mountedRef.current && fb.isAvailable());
    } catch (err) {
      logDiag('playback', 'Failed to refresh audio output devices', err);
    } finally {
      outputRefreshInFlightRef.current = false;
      outputRefreshPendingRef.current = false;
    }
  }, []);

  const hydrateAll = useCallback(async () => {
    if (!fb.isAvailable()) return;
    const seq = ++trackChangeSeqRef.current;
    try {
      const [stateRes, trackRes, posRes, volRes, orderRes, sacRes] = await Promise.all([
        fb.player.getState(),
        fb.player.getCurrentTrack(),
        fb.player.getPosition(),
        fb.player.getVolume(),
        fb.player.getOrder(),
        fb.player.getStopAfterCurrent(),
      ]);
      if (!mountedRef.current || seq !== trackChangeSeqRef.current) return;

      const state = stateRes.success ? stateRes.state : 'stopped';
      const track = trackRes.success && trackRes.found && trackRes.track ? trackRes.track : null;
      const position = posRes.success ? posRes.position : 0;
      const duration =
        posRes.success && posRes.duration > 0 ? posRes.duration : track?.duration || 0;
      const order: PlaybackOrder = orderRes.success ? orderRes.orderName : 'default';
      const stopAfterCurrent = sacRes.success ? Boolean(sacRes.enabled) : false;

      playbackClock.sync({
        position,
        duration,
        playing: state === 'playing',
      });
      if (volRes.success) {
        syncVolumeState({
          volume: volRes.volume,
          volumeDb: volRes.volumeDb,
          isMuted: volRes.isMuted,
        });
      }

      setPlayback((prev) => ({
        ...prev,
        state,
        track,
        duration,
        order,
        stopAfterCurrent,
      }));

      void refreshTrackExtras(track);
      void refreshOutputDevices();
    } catch (err) {
      logDiag('playback', 'Initial playback hydration failed', err, 'error');
    }
  }, [refreshOutputDevices, refreshTrackExtras]);

  useEffect(() => {
    void hydrateAll();
  }, [hydrateAll]);

  useEffect(() => {
    if (cacheVersion === 0) return;
    void refreshTrackExtras(currentTrackRef.current, true);
  }, [cacheVersion, refreshTrackExtras]);

  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--accent', palette.accent);
    root.setProperty('--accent-bright', palette.accentBright);
    root.setProperty('--accent-rgb', palette.accentRgb);
    root.setProperty('--canvas-top', palette.canvasTop);
    root.setProperty('--canvas-mid', palette.canvasMid);
    root.setProperty('--canvas-bottom', palette.canvasBottom);
    root.setProperty('--glow-1', palette.glow1);
    root.setProperty('--glow-2', palette.glow2);
    root.setProperty('--glow-3', palette.glow3);
    root.setProperty('--surface-tint', palette.surfaceTint);
  }, [palette]);

  // Subscribe to live foobar2000 playback & audio events (position ticks go ONLY to playbackClock — 0 React renders!)
  useEffect(() => {
    if (!fb.isAvailable()) return;

    const unsubs = [
      fb.on('playback:stateChanged', (data) => {
        const st = (data?.state as 'playing' | 'paused' | 'stopped') || 'stopped';
        const pos = typeof data?.position === 'number' ? data.position : undefined;
        const dur =
          typeof data?.duration === 'number' && data.duration > 0 ? data.duration : undefined;
        playbackClock.sync({ position: pos, duration: dur, playing: st === 'playing' });
        setPlayback((prev) => {
          const nextDur = dur ?? prev.duration;
          if (prev.state === st && prev.duration === nextDur) return prev;
          return { ...prev, state: st, duration: nextDur };
        });
      }),

      fb.on('playback:paused', (data) => {
        const paused = Boolean(data?.paused);
        const st = paused ? 'paused' : 'playing';
        playbackClock.sync({ playing: !paused });
        setPlayback((prev) => (prev.state === st ? prev : { ...prev, state: st }));
      }),

      fb.on('playback:stopped', (data) => {
        if (data?.reason === 'starting_another') return;
        playbackClock.sync({ position: 0, playing: false });
        setPlayback((prev) => (prev.state === 'stopped' ? prev : { ...prev, state: 'stopped' }));
      }),

      fb.on('playback:trackChanged', async () => {
        const seq = ++trackChangeSeqRef.current;
        try {
          const [trackRes, posRes, stateRes] = await Promise.all([
            fb.player.getCurrentTrack(),
            fb.player.getPosition(),
            fb.player.getState(),
          ]);
          if (!mountedRef.current || seq !== trackChangeSeqRef.current) return;
          const track =
            trackRes.success && trackRes.found && trackRes.track ? trackRes.track : null;
          const position = posRes.success ? posRes.position : 0;
          const duration =
            posRes.success && posRes.duration > 0 ? posRes.duration : track?.duration || 0;
          const state = stateRes.success
            ? stateRes.state
            : track === null
              ? 'stopped'
              : 'playing';

          playbackClock.sync({ position, duration, playing: state === 'playing' });
          setPlayback((prev) => ({ ...prev, state, track, duration }));
          void refreshTrackExtras(track);
        } catch (err) {
          logDiag('playback', 'Failed to handle playback:trackChanged event', err);
        }
      }),

      fb.on('playback:time', (data) => {
        if (typeof data?.position === 'number') {
          playbackClock.sync({ position: data.position, playing: true });
        }
      }),

      fb.on('playback:seeked', (data) => {
        if (typeof data?.position === 'number') {
          playbackClock.sync({ position: data.position });
        }
      }),

      fb.on('playback:volumeChanged', (data) => {
        const vol = typeof data?.volume === 'number' ? data.volume : undefined;
        const db = typeof data?.volumeDb === 'number' ? data.volumeDb : undefined;
        const muted =
          typeof data?.muted === 'boolean'
            ? data.muted
            : typeof data?.isMuted === 'boolean'
              ? data.isMuted
              : undefined;

        const isDraggingOrSettling =
          volumeSendTimerRef.current !== null ||
          volumeInFlightSeqRef.current !== null ||
          performance.now() < volumeHoldUntilRef.current;

        if (isDraggingOrSettling && typeof vol === 'number' && lastSentVolumeRef.current !== null) {
          const isEchoMatch = Math.abs(Math.round(vol) - lastSentVolumeRef.current) <= 1;
          if (isEchoMatch) {
            if (volumeSendTimerRef.current === null && volumeInFlightSeqRef.current === null) {
              volumeHoldUntilRef.current = 0;
              lastSentVolumeRef.current = null;
            }
            syncVolumeState({
              volume: vol,
              ...(db !== undefined ? { volumeDb: db } : {}),
              ...(muted !== undefined ? { isMuted: muted } : {}),
            });
          } else if (muted !== undefined) {
            // Never discard external mute/unmute updates during optimistic volume drag/settle
            syncVolumeState({ isMuted: muted });
          }
          return;
        }

        syncVolumeState({
          ...(vol !== undefined ? { volume: vol } : {}),
          ...(db !== undefined ? { volumeDb: db } : {}),
          ...(muted !== undefined ? { isMuted: muted } : {}),
        });
      }),

      fb.on('playback:orderChanged', async (data) => {
        const orderSeq = ++orderSeqRef.current;
        const idx = typeof data?.orderIndex === 'number' ? data.orderIndex : data?.order;
        if (typeof idx === 'number' && PLAYBACK_ORDERS[idx]) {
          const nextOrder = PLAYBACK_ORDERS[idx];
          setPlayback((prev) => (prev.order === nextOrder ? prev : { ...prev, order: nextOrder }));
          return;
        }
        try {
          const orderRes = await fb.player.getOrder();
          if (!mountedRef.current || orderSeq !== orderSeqRef.current) return;
          if (orderRes.success) {
            setPlayback((prev) =>
              prev.order === orderRes.orderName ? prev : { ...prev, order: orderRes.orderName },
            );
          }
        } catch (err) {
          logDiag('playback', 'Failed to query playback order fallback', err);
        }
      }),

      fb.on('playback:dynamicInfo', (data) => {
        const activeTrack = currentTrackRef.current;
        if (!activeTrack) return;
        const dynSeq = ++dynamicInfoSeqRef.current;
        const pathSnap = activeTrack.path;
        const subSnap = activeTrack.subsong;
        const payloadBitrate =
          typeof data?.bitrate === 'number' && Number.isFinite(data.bitrate) && data.bitrate > 0
            ? Math.round(data.bitrate)
            : 0;
        void fetchTrackTechInfo(activeTrack, { useDynamicBitrate: true })
          .then((tech) => {
            if (!mountedRef.current || dynSeq !== dynamicInfoSeqRef.current) return;
            const resolvedTech =
              tech.bitrate > 0 || payloadBitrate === 0
                ? tech
                : { ...tech, bitrate: payloadBitrate };
            setPlayback((prev) => {
              if (prev.track?.path !== pathSnap || prev.track?.subsong !== subSnap) return prev;
              return { ...prev, tech: resolvedTech };
            });
          })
          .catch((err) => {
            logDiag('playback', 'Failed to refresh dynamicInfo track metadata', err);
          });
      }),

      fb.on('audio:outputDeviceChanged', () => {
        void refreshOutputDevices();
      }),

      fb.on('playback:stopAfterCurrentChanged', (data) => {
        const enabled = Boolean(data?.enabled);
        setPlayback((prev) =>
          prev.stopAfterCurrent === enabled ? prev : { ...prev, stopAfterCurrent: enabled },
        );
      }),
    ];

    return () => {
      clearVolumeDragState(true);
      for (const u of unsubs) u();
    };
  }, [clearVolumeDragState, refreshOutputDevices, refreshTrackExtras]);

  const togglePlayPause = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      await fb.player.toggle();
    } catch (err) {
      logDiag('playback', 'Toggle play/pause IPC failed', err);
    }
  }, []);

  const nextTrack = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      await fb.player.next();
    } catch (err) {
      logDiag('playback', 'Next track IPC failed', err);
    }
  }, []);

  const prevTrack = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      await fb.player.prev();
    } catch (err) {
      logDiag('playback', 'Previous track IPC failed', err);
    }
  }, []);

  const stopPlayback = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      await fb.player.stop();
    } catch (err) {
      logDiag('playback', 'Stop playback IPC failed', err);
    }
  }, []);

  const seekTo = useCallback(async (seconds: number) => {
    playbackClock.sync({ position: seconds });
    if (!fb.isAvailable()) return;
    try {
      await fb.player.seek(seconds);
    } catch (err) {
      logDiag('playback', 'Seek IPC failed', err);
    }
  }, []);

  // Coalesce rapid volume slider drags so we never flood C++ IPC on every pointermove pixel
  const setVolume = useCallback(
    async (percent: number) => {
      if (!Number.isFinite(percent)) return;
      const clamped = clamp(Math.round(percent), 0, 100);
      syncVolumeState({
        volume: clamped,
        volumeDb: percentToApproxDb(clamped),
        isMuted: clamped === 0,
      });
      if (!fb.isAvailable()) return;

      volumeSeqRef.current++;
      lastSentVolumeRef.current = clamped;
      pendingVolumeRef.current = clamped;
      volumeHoldUntilRef.current = performance.now() + 220;

      if (volumeSendTimerRef.current !== null) return;

      volumeSendTimerRef.current = window.setTimeout(() => {
        volumeSendTimerRef.current = null;
        if (!mountedRef.current) return;
        const target = pendingVolumeRef.current;
        pendingVolumeRef.current = null;
        if (target === null) return;
        const sentSeq = volumeSeqRef.current;
        volumeInFlightSeqRef.current = sentSeq;
        void fb.player
          .setVolume(target)
          .then((res) => {
            if (!mountedRef.current) return;
            if (volumeInFlightSeqRef.current === sentSeq) {
              volumeInFlightSeqRef.current = null;
            }
            if (volumeSeqRef.current !== sentSeq) return;
            if (res && !res.success) {
              logDiag('playback', 'Set volume IPC returned unsuccessful response');
              volumeHoldUntilRef.current = 0;
              lastSentVolumeRef.current = null;
              void reconcileVolumeFromHost(sentSeq);
              return;
            }
            volumeHoldUntilRef.current = performance.now() + 180;
          })
          .catch((err) => {
            logDiag('playback', 'Set volume IPC failed', err);
            if (!mountedRef.current) return;
            if (volumeInFlightSeqRef.current === sentSeq) {
              volumeInFlightSeqRef.current = null;
            }
            if (volumeSeqRef.current !== sentSeq) return;
            volumeHoldUntilRef.current = 0;
            lastSentVolumeRef.current = null;
            void reconcileVolumeFromHost(sentSeq);
          });
      }, 45);
    },
    [reconcileVolumeFromHost],
  );

  const setBitPerfectVolume = useCallback(async (): Promise<boolean> => {
    clearVolumeDragState(true);
    const opSeq = volumeSeqRef.current;
    syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });
    if (!fb.isAvailable()) return false;
    try {
      const muteRes = await fb.player.mute(false);
      const volRes = await fb.player.setVolume(100);
      if (muteRes.success && volRes.success) {
        return true;
      }
      logDiag('playback', 'Set Bit-Perfect unity volume returned unsuccessful response');
    } catch (err) {
      logDiag('playback', 'Set Bit-Perfect unity volume IPC failed', err);
    }

    await reconcileVolumeFromHost(opSeq);
    return false;
  }, [clearVolumeDragState, reconcileVolumeFromHost]);

  const toggleMute = useCallback(async () => {
    clearVolumeDragState(true);
    if (!fb.isAvailable()) return;
    try {
      await fb.player.toggleMute();
    } catch (err) {
      logDiag('playback', 'Toggle mute IPC failed', err);
    }
  }, [clearVolumeDragState]);

  const toggleShuffle = useCallback(async () => {
    if (!fb.isAvailable()) return;
    const isShuffled = orderRef.current.startsWith('shuffle') || orderRef.current === 'random';
    const nextOrder: PlaybackOrder = isShuffled ? 'default' : 'shuffle-tracks';
    try {
      const res = await fb.player.setOrder(nextOrder);
      if (mountedRef.current && res.success) {
        setPlayback((prev) => ({ ...prev, order: res.orderName || nextOrder }));
      }
    } catch (err) {
      logDiag('playback', 'Toggle shuffle IPC failed', err);
    }
  }, []);

  const cycleRepeat = useCallback(async () => {
    if (!fb.isAvailable()) return;
    let nextOrder: PlaybackOrder = 'repeat-playlist';
    if (orderRef.current === 'repeat-playlist') nextOrder = 'repeat-track';
    else if (orderRef.current === 'repeat-track') nextOrder = 'default';
    try {
      const res = await fb.player.setOrder(nextOrder);
      if (mountedRef.current && res.success) {
        setPlayback((prev) => ({ ...prev, order: res.orderName || nextOrder }));
      }
    } catch (err) {
      logDiag('playback', 'Cycle repeat IPC failed', err);
    }
  }, []);

  const setPlaybackOrder = useCallback(async (nextOrder: PlaybackOrder) => {
    if (!fb.isAvailable()) return false;
    try {
      const res = await fb.player.setOrder(nextOrder);
      if (mountedRef.current && res.success) {
        setPlayback((prev) => ({ ...prev, order: res.orderName || nextOrder }));
      }
      return Boolean(res.success);
    } catch (err) {
      logDiag('playback', 'Set playback order IPC failed', err);
      return false;
    }
  }, []);

  const toggleStopAfterCurrent = useCallback(async (): Promise<ToggleStopAfterResult> => {
    if (!fb.isAvailable()) return { ok: false };
    try {
      const res = await fb.player.toggleStopAfterCurrent();
      if (res.success) {
        const enabled = Boolean(res.enabled);
        if (mountedRef.current) {
          setPlayback((prev) => ({ ...prev, stopAfterCurrent: enabled }));
        }
        return { ok: true, enabled };
      }
      logDiag('playback', 'Toggle Stop After Current returned unsuccessful response');
      return { ok: false };
    } catch (err) {
      logDiag('playback', 'Toggle Stop After Current IPC failed', err);
      return { ok: false };
    }
  }, []);

  const setOutputBufferMs = useCallback(
    async (ms: number) => {
      try {
        const ok = await applyOutputBufferMs(ms);
        if (ok && mountedRef.current) {
          await refreshOutputDevices();
        }
        return ok;
      } catch (err) {
        logDiag('playback', 'Set output buffer length IPC failed', err);
        return false;
      }
    },
    [refreshOutputDevices],
  );

  const selectOutputDevice = useCallback(
    async (outputId: string, deviceId: string) => {
      if (!fb.isAvailable() || outputSwitchInFlightRef.current) return false;
      outputSwitchInFlightRef.current = true;
      try {
        const res = await fb.config.setOutputDevice(outputId, deviceId);
        if (res.success) {
          await refreshOutputDevices();
          return true;
        }
        return false;
      } catch (err) {
        logDiag('playback', 'Switch audio output device IPC failed', err);
        return false;
      } finally {
        outputSwitchInFlightRef.current = false;
      }
    },
    [refreshOutputDevices],
  );

  return useMemo(
    () => ({
      playback,
      coverUrl,
      palette,
      outputState,
      togglePlayPause,
      nextTrack,
      prevTrack,
      stopPlayback,
      seekTo,
      setVolume,
      setBitPerfectVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setPlaybackOrder,
      toggleStopAfterCurrent,
      refreshOutputDevices,
      selectOutputDevice,
      setOutputBufferMs,
    }),
    [
      playback,
      coverUrl,
      palette,
      outputState,
      togglePlayPause,
      nextTrack,
      prevTrack,
      stopPlayback,
      seekTo,
      setVolume,
      setBitPerfectVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setPlaybackOrder,
      toggleStopAfterCurrent,
      refreshOutputDevices,
      selectOutputDevice,
      setOutputBufferMs,
    ],
  );
}
