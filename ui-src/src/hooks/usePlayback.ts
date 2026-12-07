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
import { playbackClock } from '@/services/playbackClock';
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
  setBitPerfectVolume: () => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
  setPlaybackOrder: (order: PlaybackOrder) => Promise<boolean>;
  toggleStopAfterCurrent: () => Promise<boolean>;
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
  bufferLength: 1000,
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

  const currentTrackRef = useRef<Track | null>(null);
  const coverUrlRef = useRef<string | null>(null);
  const lastAlbumKeyRef = useRef<string | null>(null);
  const orderRef = useRef<PlaybackOrder>('default');
  const trackReqSeqRef = useRef(0);
  const trackChangeSeqRef = useRef(0);
  const outputRefreshInFlightRef = useRef(false);
  const outputSwitchInFlightRef = useRef(false);
  const volumeSendTimerRef = useRef<number | null>(null);
  const pendingVolumeRef = useRef<number | null>(null);

  currentTrackRef.current = playback.track;
  coverUrlRef.current = coverUrl;
  orderRef.current = playback.order;

  const refreshTrackExtras = useCallback(async (track: Track | null, forceArtwork = false) => {
    const reqSeq = ++trackReqSeqRef.current;

    if (!track) {
      lastAlbumKeyRef.current = null;
      setCoverUrl(null);
      setPalette(DEFAULT_PALETTE);
      setPlayback((prev) => (prev.tech === null ? prev : { ...prev, tech: null }));
      return;
    }

    const nextAlbumKey = albumContinuityKey(track);
    const sameAlbumActive =
      !forceArtwork &&
      Boolean(coverUrlRef.current) &&
      lastAlbumKeyRef.current === nextAlbumKey;

    if (sameAlbumActive) {
      // Same album & folder: keep the decoded 1400px cover & palette untouched (0 IPC, 0 flicker)
      const tech = await fetchTrackTechInfo(track);
      if (reqSeq !== trackReqSeqRef.current) return;
      setPlayback((prev) => {
        if (prev.track?.path !== track.path || prev.track?.subsong !== track.subsong) return prev;
        return { ...prev, tech };
      });
      return;
    }

    // 0ms instant preview from session cache (preferring 1400px hi-res cache, then 720px canonical)
    const instantHiRes = !forceArtwork ? artworkCache.getCachedHighRes(track.path) : undefined;
    const instantCover = instantHiRes || (!forceArtwork ? artworkCache.getCached(track.path) : undefined);
    if (instantCover) {
      setCoverUrl(instantCover);
      lastAlbumKeyRef.current = nextAlbumKey;
    }
    const instantPalette = getCachedPaletteForPath(track.path);
    if (instantPalette) setPalette(instantPalette);

    const [artUrl, tech] = await Promise.all([
      instantHiRes
        ? Promise.resolve(instantHiRes)
        : artworkCache.getCurrentHighRes(track.path, NOW_PLAYING_COVER_SIZE),
      fetchTrackTechInfo(track),
    ]);

    // Cancel stale async responses when rapidly skipping tracks
    if (reqSeq !== trackReqSeqRef.current) return;

    setPlayback((prev) => {
      if (prev.track?.path !== track.path || prev.track?.subsong !== track.subsong) return prev;
      return { ...prev, tech };
    });

    if (artUrl) {
      // Pre-decode offscreen BEFORE swapping coverUrl so CoverArt upgrades seamlessly with 0 flicker
      await preloadAndDecode(artUrl);
      if (reqSeq !== trackReqSeqRef.current) return;
      lastAlbumKeyRef.current = nextAlbumKey;
      setCoverUrl((prev) => (prev === artUrl ? prev : artUrl));
      const extracted = await extractPaletteFromUrl(artUrl, track.path);
      if (reqSeq === trackReqSeqRef.current) {
        setPalette(extracted);
      }
    } else {
      lastAlbumKeyRef.current = null;
      setCoverUrl(null);
      setPalette(DEFAULT_PALETTE);
    }
  }, []);

  const refreshOutputDevices = useCallback(async () => {
    if (!fb.isAvailable() || outputRefreshInFlightRef.current) return;
    outputRefreshInFlightRef.current = true;
    try {
      const [devRes, cfgRes] = await Promise.all([
        fb.config.getOutputDevices(),
        fb.config.getOutputConfig(),
      ]);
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
        bufferLength: cfgRes.success ? cfgRes.bufferLength : 1000,
        useDither: cfgRes.success ? Boolean(cfgRes.useDither) : false,
        useFades: cfgRes.success ? Boolean(cfgRes.useFades) : false,
      });
    } catch {
      // Non-fatal
    } finally {
      outputRefreshInFlightRef.current = false;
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
      if (seq !== trackChangeSeqRef.current) return;

      const state = stateRes.success ? stateRes.state : 'stopped';
      const track = trackRes.success && trackRes.found && trackRes.track ? trackRes.track : null;
      const position = posRes.success ? posRes.position : 0;
      const duration = posRes.success && posRes.duration > 0 ? posRes.duration : track?.duration || 0;
      const volume = volRes.success ? volRes.volume : 100;
      const volumeDb = volRes.success ? volRes.volumeDb : 0;
      const isMuted = volRes.success ? volRes.isMuted : false;
      const order: PlaybackOrder = orderRes.success ? orderRes.orderName : 'default';
      const stopAfterCurrent = sacRes.success ? Boolean(sacRes.enabled) : false;

      playbackClock.sync({
        position,
        duration,
        playing: state === 'playing',
      });

      setPlayback((prev) => ({
        ...prev,
        state,
        track,
        duration,
        volume,
        volumeDb,
        isMuted,
        order,
        stopAfterCurrent,
      }));

      void refreshTrackExtras(track);
      void refreshOutputDevices();
    } catch {
      // Ignore hydration failure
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
        const dur = typeof data?.duration === 'number' && data.duration > 0 ? data.duration : undefined;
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

      fb.on('playback:stopped', () => {
        playbackClock.sync({ position: 0, playing: false });
        setPlayback((prev) => (prev.state === 'stopped' ? prev : { ...prev, state: 'stopped' }));
      }),

      fb.on('playback:trackChanged', async () => {
        const seq = ++trackChangeSeqRef.current;
        const [trackRes, posRes, stateRes] = await Promise.all([
          fb.player.getCurrentTrack(),
          fb.player.getPosition(),
          fb.player.getState(),
        ]);
        if (seq !== trackChangeSeqRef.current) return;
        const track = trackRes.success && trackRes.found && trackRes.track ? trackRes.track : null;
        const position = posRes.success ? posRes.position : 0;
        const duration = posRes.success && posRes.duration > 0 ? posRes.duration : track?.duration || 0;
        const state = stateRes.success ? stateRes.state : 'playing';

        playbackClock.sync({ position, duration, playing: state === 'playing' });
        setPlayback((prev) => ({ ...prev, state, track, duration }));
        void refreshTrackExtras(track);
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
        setPlayback((prev) => {
          const nextVol = vol ?? prev.volume;
          const nextDb = db ?? prev.volumeDb;
          const nextMuted = muted ?? prev.isMuted;
          if (prev.volume === nextVol && prev.volumeDb === nextDb && prev.isMuted === nextMuted) {
            return prev;
          }
          return { ...prev, volume: nextVol, volumeDb: nextDb, isMuted: nextMuted };
        });
      }),

      fb.on('playback:orderChanged', async (data) => {
        const idx = typeof data?.orderIndex === 'number' ? data.orderIndex : data?.order;
        if (typeof idx === 'number' && PLAYBACK_ORDERS[idx]) {
          const nextOrder = PLAYBACK_ORDERS[idx];
          setPlayback((prev) => (prev.order === nextOrder ? prev : { ...prev, order: nextOrder }));
          return;
        }
        const orderRes = await fb.player.getOrder();
        if (orderRes.success) {
          setPlayback((prev) =>
            prev.order === orderRes.orderName ? prev : { ...prev, order: orderRes.orderName },
          );
        }
      }),

      fb.on('playback:dynamicInfo', () => {
        const activeTrack = currentTrackRef.current;
        if (!activeTrack) return;
        const pathSnap = activeTrack.path;
        const subSnap = activeTrack.subsong;
        void fetchTrackTechInfo(activeTrack).then((tech) => {
          setPlayback((prev) => {
            if (prev.track?.path !== pathSnap || prev.track?.subsong !== subSnap) return prev;
            return { ...prev, tech };
          });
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
      if (volumeSendTimerRef.current !== null) {
        window.clearTimeout(volumeSendTimerRef.current);
        volumeSendTimerRef.current = null;
      }
      for (const u of unsubs) u();
    };
  }, [refreshOutputDevices, refreshTrackExtras]);

  const togglePlayPause = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      await fb.player.toggle();
    } catch {
      // Non-fatal IPC disconnect
    }
  }, []);

  const nextTrack = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      await fb.player.next();
    } catch {
      // Non-fatal
    }
  }, []);

  const prevTrack = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      await fb.player.prev();
    } catch {
      // Non-fatal
    }
  }, []);

  const stopPlayback = useCallback(async () => {
    if (!fb.isAvailable()) return;
    try {
      await fb.player.stop();
    } catch {
      // Non-fatal
    }
  }, []);

  const seekTo = useCallback(async (seconds: number) => {
    playbackClock.sync({ position: seconds });
    if (!fb.isAvailable()) return;
    try {
      await fb.player.seek(seconds);
    } catch {
      // Non-fatal
    }
  }, []);

  // Coalesce rapid volume slider drags so we never flood C++ IPC on every pointermove pixel
  const setVolume = useCallback(async (percent: number) => {
    const clamped = clamp(Math.round(percent), 0, 100);
    setPlayback((prev) => ({
      ...prev,
      volume: clamped,
      volumeDb: percentToApproxDb(clamped),
      isMuted: clamped === 0,
    }));
    if (!fb.isAvailable()) return;

    pendingVolumeRef.current = clamped;
    if (volumeSendTimerRef.current !== null) return;

    volumeSendTimerRef.current = window.setTimeout(() => {
      volumeSendTimerRef.current = null;
      const target = pendingVolumeRef.current;
      pendingVolumeRef.current = null;
      if (target === null) return;
      void fb.player.setVolume(target).catch(() => {
        // Non-fatal IPC failure; next volumeChanged event reconciles state
      });
    }, 45);
  }, []);

  const setBitPerfectVolume = useCallback(async () => {
    if (volumeSendTimerRef.current !== null) {
      window.clearTimeout(volumeSendTimerRef.current);
      volumeSendTimerRef.current = null;
    }
    pendingVolumeRef.current = null;
    setPlayback((prev) => ({ ...prev, volume: 100, volumeDb: 0, isMuted: false }));
    if (!fb.isAvailable()) return;
    try {
      await fb.player.mute(false);
      await fb.player.setVolume(100);
    } catch {
      // Non-fatal
    }
  }, []);

  const toggleMute = useCallback(async () => {
    if (volumeSendTimerRef.current !== null) {
      window.clearTimeout(volumeSendTimerRef.current);
      volumeSendTimerRef.current = null;
    }
    pendingVolumeRef.current = null;
    if (!fb.isAvailable()) return;
    try {
      await fb.player.toggleMute();
    } catch {
      // Non-fatal
    }
  }, []);

  const toggleShuffle = useCallback(async () => {
    if (!fb.isAvailable()) return;
    const isShuffled = orderRef.current.startsWith('shuffle') || orderRef.current === 'random';
    const nextOrder: PlaybackOrder = isShuffled ? 'default' : 'shuffle-tracks';
    const res = await fb.player.setOrder(nextOrder);
    if (res.success) {
      setPlayback((prev) => ({ ...prev, order: res.orderName || nextOrder }));
    }
  }, []);

  const cycleRepeat = useCallback(async () => {
    if (!fb.isAvailable()) return;
    let nextOrder: PlaybackOrder = 'repeat-playlist';
    if (orderRef.current === 'repeat-playlist') nextOrder = 'repeat-track';
    else if (orderRef.current === 'repeat-track') nextOrder = 'default';
    const res = await fb.player.setOrder(nextOrder);
    if (res.success) {
      setPlayback((prev) => ({ ...prev, order: res.orderName || nextOrder }));
    }
  }, []);

  const setPlaybackOrder = useCallback(async (nextOrder: PlaybackOrder) => {
    if (!fb.isAvailable()) return false;
    const res = await fb.player.setOrder(nextOrder);
    if (res.success) {
      setPlayback((prev) => ({ ...prev, order: res.orderName || nextOrder }));
      return true;
    }
    return false;
  }, []);

  const toggleStopAfterCurrent = useCallback(async () => {
    if (!fb.isAvailable()) return false;
    const res = await fb.player.toggleStopAfterCurrent();
    if (res.success) {
      setPlayback((prev) => ({ ...prev, stopAfterCurrent: Boolean(res.enabled) }));
      return Boolean(res.enabled);
    }
    return false;
  }, []);

  const setOutputBufferMs = useCallback(
    async (ms: number) => {
      const ok = await applyOutputBufferMs(ms);
      if (ok) {
        await refreshOutputDevices();
      }
      return ok;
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
      } catch {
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
