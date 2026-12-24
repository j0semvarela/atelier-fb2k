import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CloudDownload, Minus, Plus, RefreshCw } from 'lucide-react';
import type { Track } from '@/types/models';
import {
  checkTrackLyricsExists,
  httpGetText,
  isHostAvailable,
  saveTrackLyricsFile,
} from '@/services/fbActions';
import { logDiag } from '@/services/diagLog';
import { usePlaybackTime } from '@/services/playbackClock';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import {
  findActiveLyricIndex,
  findActiveWordIndex,
  parseLyricsText,
  type LrcLine,
} from '@/utils/lrcParser';
import { clamp } from '@/utils/math';

interface SyncedLyricsPanelProps {
  track: Track | null;
  lyricsText: string;
  sourceLabel?: string;
  isLoading?: boolean;
  onSeek: (seconds: number) => Promise<void>;
  onLyricsFetched?: (text: string, sourceLabel: string, trackPath: string) => void;
  onToast?: (msg: string) => void;
}

const MAX_TRACK_OFFSETS = 200;
const trackOffsets = new Map<string, number>();

function getTrackOffset(key: string): number {
  return key ? (trackOffsets.get(key) ?? 0) : 0;
}

function touchTrackOffset(key: string): number {
  if (!key) return 0;
  const hit = trackOffsets.get(key);
  if (hit === undefined) return 0;
  trackOffsets.delete(key);
  trackOffsets.set(key, hit);
  return hit;
}

function setTrackOffset(key: string, value: number): void {
  if (!key) return;
  if (value === 0) {
    trackOffsets.delete(key);
    return;
  }
  if (trackOffsets.has(key)) {
    trackOffsets.delete(key);
  } else if (trackOffsets.size >= MAX_TRACK_OFFSETS) {
    const oldest = trackOffsets.keys().next().value;
    if (oldest !== undefined) trackOffsets.delete(oldest);
  }
  trackOffsets.set(key, value);
}

const SCROLL_NAV_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
const RECENTER_DELAY_MS = 4550;
const PROGRAMMATIC_SCROLL_FALLBACK_MS = 800;

function safeParseJson(body: string, context: string): unknown {
  try {
    return JSON.parse(body);
  } catch (err) {
    logDiag('playback', context, err);
    return null;
  }
}

function normalizeMatchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matchesLrclibField(expected: string | undefined, actual: unknown): boolean {
  if (!expected || !expected.trim()) return true;
  if (typeof actual !== 'string' || !actual.trim()) return false;
  const exp = normalizeMatchText(expected);
  const act = normalizeMatchText(actual);
  if (!exp || !act) return true;
  return act === exp || act.includes(exp) || exp.includes(act);
}

function buildCanonicalTrackKey(track: Pick<Track, 'path' | 'subsong'> | null): string {
  if (!track?.path) return '';
  if (/\|subsong:\d+$/i.test(track.path)) return track.path;
  return track.subsong && track.subsong > 0 ? `${track.path}|subsong:${track.subsong}` : track.path;
}

function formatLyricsOriginLabel(
  sourceLabel: string | undefined,
  synced: boolean,
  enhanced: boolean,
): string {
  const raw = sourceLabel?.trim() ?? '';
  if (!raw) return '';
  if (enhanced) {
    if (/\b(?:karaoke|enhanced)\b/i.test(raw)) return raw;
    const base = raw.replace(/\s*·\s*synced$/i, '');
    return `${base} · Karaoke`;
  }
  if (synced) {
    if (/\bsynced\b/i.test(raw)) return raw;
    return `${raw} · Synced`;
  }
  return raw;
}

interface LrcLineRowProps {
  line: LrcLine;
  isActive: boolean;
  isPast: boolean;
  isFar: boolean;
  effectivePos: number;
  offsetSec: number;
  activeLineRef: React.RefObject<HTMLButtonElement | null>;
  onJump: (targetSeconds: number) => void;
}

const LrcLineRow: React.FC<LrcLineRowProps> = React.memo(
  ({ line, isActive, isPast, isFar, effectivePos, offsetSec, activeLineRef, onJump }) => {
    if (!line.text) {
      return (
        <div className={`lrc-interlude ${isActive ? 'is-active' : ''}`} aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      );
    }

    const activeWordIdx =
      isActive && line.words ? findActiveWordIndex(line.words, effectivePos) : -1;

    return (
      <button
        ref={isActive ? activeLineRef : undefined}
        type="button"
        className={`lrc-line ${isActive ? 'is-active' : isPast ? 'is-past' : ''} ${isFar ? 'is-far' : ''}`}
        onClick={() => onJump(Math.max(0, line.time - offsetSec))}
        title="Click to jump to this line"
      >
        {line.words && isActive ? (
          <span className="lrc-word-row">
            {line.words.map((w, wIdx) => (
              <span
                key={`${wIdx}-${w.time}`}
                className={`lrc-word ${
                  wIdx === activeWordIdx
                    ? 'is-sung-now'
                    : activeWordIdx >= 0 && wIdx < activeWordIdx
                      ? 'is-sung-past'
                      : 'is-sung-next'
                }`}
              >
                {w.text}
              </span>
            ))}
          </span>
        ) : (
          line.text
        )}
      </button>
    );
  },
);

LrcLineRow.displayName = 'LrcLineRow';

export const SyncedLyricsPanel: React.FC<SyncedLyricsPanelProps> = React.memo(
  ({ track, lyricsText, sourceLabel, isLoading = false, onSeek, onLyricsFetched, onToast }) => {
    const { position } = usePlaybackTime();
    const parsed = useMemo(() => parseLyricsText(lyricsText), [lyricsText]);

    const trackKeyStr = buildCanonicalTrackKey(track);
    const [offsetSec, setOffsetSec] = useState<number>(() => getTrackOffset(trackKeyStr));
    const [fetchingOnline, setFetchingOnline] = useState(false);
    const [savingLrc, setSavingLrc] = useState(false);
    const [fetchedOnline, setFetchedOnline] = useState(false);
    const [confirmOverwrite, setConfirmOverwrite] = useState<'exists' | 'unknown' | null>(null);

    const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const setScrollNode = useCallback((node: HTMLDivElement | null) => {
      scrollRef.current = node;
      setScrollEl(node);
    }, []);
    const activeLineRef = useRef<HTMLButtonElement>(null);
    const lastUserScrollAtRef = useRef<number>(0);
    const userScrolledUntilRef = useRef<number>(0);
    const isProgrammaticScrollRef = useRef<boolean>(false);
    const programmaticTimerRef = useRef<number | null>(null);
    const recenterTimerRef = useRef<number | null>(null);
    const trackPathRef = useRef(trackKeyStr);
    trackPathRef.current = trackKeyStr;
    const fetchSeqRef = useRef(0);
    const saveSeqRef = useRef(0);
    const savingKeysRef = useRef<Set<string>>(new Set());
    const mountedRef = useRef(true);

    const clearRecenterTimer = useCallback(() => {
      if (recenterTimerRef.current !== null) {
        window.clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
    }, []);

    const clearProgrammaticGuard = useCallback(() => {
      isProgrammaticScrollRef.current = false;
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
        programmaticTimerRef.current = null;
      }
    }, []);

    useEffect(() => {
      fetchSeqRef.current++;
      saveSeqRef.current++;
      setOffsetSec(touchTrackOffset(trackKeyStr));
      setFetchedOnline(false);
      setFetchingOnline(false);
      setSavingLrc(savingKeysRef.current.has(trackKeyStr));
      setConfirmOverwrite(null);
      lastUserScrollAtRef.current = 0;
      userScrolledUntilRef.current = 0;
      clearRecenterTimer();
      clearProgrammaticGuard();
    }, [trackKeyStr, clearRecenterTimer, clearProgrammaticGuard]);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        clearRecenterTimer();
        clearProgrammaticGuard();
      };
    }, [clearRecenterTimer, clearProgrammaticGuard]);

    const adjustOffset = (next: number) => {
      const clamped = clamp(Math.round(next * 10) / 10, -5, 5);
      setOffsetSec(clamped);
      if (trackKeyStr) {
        setTrackOffset(trackKeyStr, clamped);
      }
    };

    const effectivePos = Math.max(0, position + offsetSec);
    const activeIndex = parsed.synced ? findActiveLyricIndex(parsed.lines, effectivePos) : -1;

    const scrollActiveIntoCenter = useCallback(() => {
      const container = scrollRef.current;
      const node = activeLineRef.current;
      if (!container || !node) return;
      const targetTop = Math.max(
        0,
        node.offsetTop - container.clientHeight / 2 + node.offsetHeight / 2,
      );
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
      isProgrammaticScrollRef.current = true;
      programmaticTimerRef.current = window.setTimeout(() => {
        programmaticTimerRef.current = null;
        isProgrammaticScrollRef.current = false;
      }, PROGRAMMATIC_SCROLL_FALLBACK_MS);
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    }, []);

    // Smoothly keep the current sung line centered unless user manually scrolled recently
    useEffect(() => {
      if (!parsed.synced || activeIndex < 0) return;
      if (Date.now() < userScrolledUntilRef.current) return;
      scrollActiveIntoCenter();
    }, [parsed.synced, activeIndex, scrollActiveIntoCenter]);

    const markUserScroll = useCallback(() => {
      const now = Date.now();
      lastUserScrollAtRef.current = now;
      userScrolledUntilRef.current = now + RECENTER_DELAY_MS;
      if (recenterTimerRef.current !== null) return;
      const schedule = (delay: number) => {
        recenterTimerRef.current = window.setTimeout(() => {
          recenterTimerRef.current = null;
          if (!mountedRef.current) return;
          const remaining = RECENTER_DELAY_MS - (Date.now() - lastUserScrollAtRef.current);
          if (remaining > 0) {
            schedule(remaining);
          } else {
            scrollActiveIntoCenter();
          }
        }, delay);
      };
      schedule(RECENTER_DELAY_MS);
    }, [scrollActiveIntoCenter]);

    useEffect(() => {
      if (!scrollEl) return;
      const handleScroll = () => {
        if (isProgrammaticScrollRef.current) {
          return;
        }
        markUserScroll();
      };
      const handleUserIntent = () => {
        clearProgrammaticGuard();
        markUserScroll();
      };
      const handleScrollEnd = () => {
        clearProgrammaticGuard();
      };
      scrollEl.addEventListener('scroll', handleScroll, { passive: true });
      scrollEl.addEventListener('wheel', handleUserIntent, { passive: true });
      scrollEl.addEventListener('pointerdown', handleUserIntent, { passive: true });
      scrollEl.addEventListener('touchstart', handleUserIntent, { passive: true });
      scrollEl.addEventListener('scrollend', handleScrollEnd, { passive: true });
      return () => {
        scrollEl.removeEventListener('scroll', handleScroll);
        scrollEl.removeEventListener('wheel', handleUserIntent);
        scrollEl.removeEventListener('pointerdown', handleUserIntent);
        scrollEl.removeEventListener('touchstart', handleUserIntent);
        scrollEl.removeEventListener('scrollend', handleScrollEnd);
      };
    }, [scrollEl, clearProgrammaticGuard, markUserScroll]);

    // Register MSD wheel scroller after SyncedLyricsPanel's passive wheel listener so
    // user intent clears isProgrammaticScrollRef before scrollTo({ behavior: 'instant' }).
    useSmoothWheelScroll(scrollEl);

    const handleLyricsKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (SCROLL_NAV_KEYS.has(e.key)) {
        clearProgrammaticGuard();
        markUserScroll();
      }
    };

    const handleJumpLine = useCallback(
      (targetSeconds: number) => {
        lastUserScrollAtRef.current = 0;
        userScrolledUntilRef.current = 0;
        clearRecenterTimer();
        void onSeek(targetSeconds);
      },
      [onSeek, clearRecenterTimer],
    );

    const handleFetchLrclib = async () => {
      if (!track || !trackKeyStr || fetchingOnline || !isHostAvailable()) return;
      const reqKey = trackKeyStr;
      const seq = ++fetchSeqRef.current;
      const isStale = () =>
        !mountedRef.current || fetchSeqRef.current !== seq || trackPathRef.current !== reqKey;
      setFetchingOnline(true);
      try {
        const params = new URLSearchParams();
        if (track.title) params.set('track_name', track.title);
        if (track.artist) params.set('artist_name', track.artist);
        if (track.album) params.set('album_name', track.album);
        if (track.duration && track.duration > 0) {
          params.set('duration', String(Math.round(track.duration)));
        }

        let found = '';
        let isSynced = false;
        let hadRequestError = false;
        let lastError = '';

        if (track.title && track.artist && track.album && track.duration && track.duration > 0) {
          const res = await httpGetText(`https://lrclib.net/api/get?${params.toString()}`);
          if (isStale()) return;
          if (!res.success) {
            hadRequestError = true;
            lastError = res.error || '';
          } else if (res.status === 200 && res.body) {
            const rawData = safeParseJson(res.body, 'LRCLIB /api/get returned invalid JSON');
            if (rawData && typeof rawData === 'object' && !Array.isArray(rawData)) {
              const data = rawData as {
                syncedLyrics?: unknown;
                plainLyrics?: unknown;
              };
              const syncedStr = typeof data.syncedLyrics === 'string' ? data.syncedLyrics : '';
              const plainStr = typeof data.plainLyrics === 'string' ? data.plainLyrics : '';
              found = (syncedStr || plainStr).trim();
              isSynced = Boolean(syncedStr.trim());
            }
          } else if (res.status === 429) {
            hadRequestError = true;
            lastError = 'Rate limited (HTTP 429)';
            logDiag('playback', 'LRCLIB /api/get returned HTTP 429', lastError);
          } else if (typeof res.status === 'number' && res.status >= 500) {
            hadRequestError = true;
            lastError = `HTTP ${res.status}`;
            logDiag('playback', `LRCLIB /api/get returned HTTP ${res.status}`, lastError);
          }
        }

        if (!found && (track.title || track.artist)) {
          const sParams = new URLSearchParams();
          if (track.title) sParams.set('track_name', track.title);
          if (track.artist) sParams.set('artist_name', track.artist);
          if (track.album) sParams.set('album_name', track.album);
          const sRes = await httpGetText(`https://lrclib.net/api/search?${sParams.toString()}`);
          if (isStale()) return;
          if (!sRes.success) {
            hadRequestError = true;
            lastError = sRes.error || lastError;
          } else if (sRes.status === 200 && sRes.body) {
            const rawItems = safeParseJson(sRes.body, 'LRCLIB /api/search returned invalid JSON');
            if (Array.isArray(rawItems)) {
              hadRequestError = false;
              const targetDur = track.duration && track.duration > 0 ? track.duration : 0;
              const matching = rawItems.filter((entry): entry is Record<string, unknown> => {
                if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
                const it = entry as Record<string, unknown>;
                if (targetDur > 0) {
                  if (
                    typeof it.duration !== 'number' ||
                    !Number.isFinite(it.duration) ||
                    Math.abs(it.duration - targetDur) > 5
                  ) {
                    return false;
                  }
                }
                if (!matchesLrclibField(track.title, it.trackName ?? it.name)) return false;
                if (!matchesLrclibField(track.artist, it.artistName)) return false;
                return true;
              });
              const best =
                matching.find(
                  (it) => typeof it.syncedLyrics === 'string' && it.syncedLyrics.trim().length > 0,
                ) ||
                matching.find(
                  (it) => typeof it.plainLyrics === 'string' && it.plainLyrics.trim().length > 0,
                );
              if (best) {
                const syncedStr = typeof best.syncedLyrics === 'string' ? best.syncedLyrics : '';
                const plainStr = typeof best.plainLyrics === 'string' ? best.plainLyrics : '';
                found = (syncedStr || plainStr).trim();
                isSynced = Boolean(syncedStr.trim());
              }
            }
          } else if (sRes.status === 429) {
            hadRequestError = true;
            lastError = 'Rate limited (HTTP 429)';
            logDiag('playback', 'LRCLIB /api/search returned HTTP 429', lastError);
          } else if (typeof sRes.status === 'number' && sRes.status >= 500) {
            hadRequestError = true;
            lastError = `HTTP ${sRes.status}`;
            logDiag('playback', `LRCLIB /api/search returned HTTP ${sRes.status}`, lastError);
          } else if (sRes.status === 404 && !hadRequestError) {
            hadRequestError = false;
          }
        }

        if (isStale()) return;
        if (found) {
          onLyricsFetched?.(found, isSynced ? 'LRCLIB · Synced' : 'LRCLIB', reqKey);
          setFetchedOnline(true);
          onToast?.('Lyrics fetched from LRCLIB');
          return;
        }
        if (hadRequestError) {
          onToast?.(lastError ? `Unable to reach LRCLIB: ${lastError}` : 'Unable to reach LRCLIB');
          return;
        }
        onToast?.('No matching lyrics found on LRCLIB');
      } catch (err) {
        logDiag('playback', 'LRCLIB fetch failed', err);
        if (!isStale()) {
          onToast?.('Unable to reach LRCLIB');
        }
      } finally {
        if (!isStale()) {
          setFetchingOnline(false);
        }
      }
    };

    const handleSaveSidecar = async (forceOverwrite = false) => {
      if (
        !trackKeyStr ||
        !lyricsText.trim() ||
        savingLrc ||
        savingKeysRef.current.has(trackKeyStr) ||
        !isHostAvailable()
      ) {
        return;
      }
      const saveKey = trackKeyStr;
      const saveSeq = ++saveSeqRef.current;
      const isSaveStale = () =>
        !mountedRef.current || saveSeqRef.current !== saveSeq || trackPathRef.current !== saveKey;
      savingKeysRef.current.add(saveKey);
      setSavingLrc(true);
      try {
        if (!forceOverwrite) {
          const check = await checkTrackLyricsExists(saveKey);
          if (isSaveStale()) return;
          const needsConfirm =
            !check.success || check.hasFileSidecar || (check.exists && check.sources.length === 0);
          if (needsConfirm) {
            setConfirmOverwrite(check.success ? 'exists' : 'unknown');
            return;
          }
        }
        setConfirmOverwrite(null);
        const ok = await saveTrackLyricsFile(saveKey, lyricsText);
        if (isSaveStale()) return;
        if (ok) {
          setFetchedOnline(false);
          onToast?.('Saved sidecar .lrc next to audio file');
        } else {
          onToast?.('Failed to save .lrc file');
        }
      } catch (err) {
        logDiag('playback', 'Failed to save sidecar .lrc file', err);
        if (!isSaveStale()) {
          onToast?.('Failed to save .lrc file');
        }
      } finally {
        savingKeysRef.current.delete(saveKey);
        if (mountedRef.current && trackPathRef.current === saveKey) {
          setSavingLrc(savingKeysRef.current.has(saveKey));
        }
      }
    };

    const hostAvailable = isHostAvailable();

    if (isLoading) {
      return <div className="np-empty-list">Loading lyrics…</div>;
    }

    if (!lyricsText.trim()) {
      return (
        <div className="np-empty-list lyrics-empty-wrap">
          <p>No embedded or sidecar (.lrc / .txt) lyrics found for this track.</p>
          {track && hostAvailable && (
            <button
              type="button"
              className="lyrics-action-btn"
              disabled={fetchingOnline}
              onClick={() => void handleFetchLrclib()}
            >
              {fetchingOnline ? (
                <RefreshCw size={13} className="spin-icon" />
              ) : (
                <CloudDownload size={13} />
              )}
              <span>{fetchingOnline ? 'Searching LRCLIB…' : 'Fetch Synced Lyrics (LRCLIB)'}</span>
            </button>
          )}
        </div>
      );
    }

    const hasTools = parsed.synced || fetchedOnline || (Boolean(track) && hostAvailable);
    const pinTools =
      offsetSec !== 0 || fetchedOnline || confirmOverwrite !== null || savingLrc || fetchingOnline;
    const originLabel = formatLyricsOriginLabel(sourceLabel, parsed.synced, parsed.enhanced);
    const showSaveBtn = fetchedOnline && confirmOverwrite === null;
    const showOverwriteDialog = fetchedOnline && confirmOverwrite !== null;
    const showFindSyncedBtn = !parsed.synced && Boolean(track) && hostAvailable;

    const floatingTools = hasTools ? (
      <div className="lyrics-tools-footer">
        <div className={`lyrics-floating-tools ${pinTools ? 'is-pinned' : ''}`}>
          {originLabel && <span className="lyrics-subtle-origin">{originLabel}</span>}

          {originLabel &&
            (parsed.synced || showSaveBtn || showOverwriteDialog || showFindSyncedBtn) && (
              <span className="lyrics-tool-divider" aria-hidden="true" />
            )}

          {parsed.synced && (
            <div className="lyrics-offset-group" title="Adjust lyrics sync offset">
              <button
                type="button"
                onClick={() => adjustOffset(offsetSec - 0.1)}
                aria-label="Delay lyrics by 100ms"
              >
                <Minus size={11} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="lyrics-offset-val"
                onClick={() => adjustOffset(0)}
                title="Reset sync offset to 0.0s"
              >
                {offsetSec > 0 ? `+${offsetSec.toFixed(1)}s` : `${offsetSec.toFixed(1)}s`}
              </button>
              <button
                type="button"
                onClick={() => adjustOffset(offsetSec + 0.1)}
                aria-label="Advance lyrics by 100ms"
              >
                <Plus size={11} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          )}

          {parsed.synced && (showSaveBtn || showOverwriteDialog || showFindSyncedBtn) && (
            <span className="lyrics-tool-divider" aria-hidden="true" />
          )}

          {showSaveBtn && (
            <button
              type="button"
              className="lyrics-mini-btn is-accent"
              disabled={savingLrc}
              onClick={() => void handleSaveSidecar(false)}
              title="Save fetched lyrics as sidecar .lrc file"
            >
              <svg
                width={12}
                height={12}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M12 4.5V14.5" />
                <path d="M8 10.5L12 14.5L16 10.5" />
                <path d="M5 18.5H19" />
              </svg>
              <span>Save .lrc</span>
            </button>
          )}

          {showOverwriteDialog && (
            <div
              role="alertdialog"
              aria-label="Confirm overwrite sidecar lyrics"
              className="lyrics-overwrite-group"
            >
              <span className="lyrics-subtle-origin">
                {confirmOverwrite === 'exists'
                  ? 'Existing .lrc — overwrite?'
                  : 'Cannot verify .lrc — overwrite?'}
              </span>
              <button
                type="button"
                className="lyrics-mini-btn is-accent"
                disabled={savingLrc}
                onClick={() => void handleSaveSidecar(true)}
              >
                Overwrite
              </button>
              <button
                type="button"
                className="lyrics-mini-btn"
                disabled={savingLrc}
                onClick={() => setConfirmOverwrite(null)}
              >
                Cancel
              </button>
            </div>
          )}

          {showFindSyncedBtn && (
            <button
              type="button"
              className="lyrics-mini-btn"
              disabled={fetchingOnline}
              onClick={() => void handleFetchLrclib()}
              title="Search synced lyrics on LRCLIB"
            >
              {fetchingOnline ? (
                <RefreshCw size={11} strokeWidth={1.8} className="spin-icon" aria-hidden="true" />
              ) : (
                <CloudDownload size={11} strokeWidth={1.8} aria-hidden="true" />
              )}
              <span>Find Synced</span>
            </button>
          )}
        </div>
      </div>
    ) : null;

    if (parsed.synced) {
      return (
        <div className="lyrics-stage">
          <div
            ref={setScrollNode}
            className="np-lyrics-body is-synced"
            tabIndex={0}
            onKeyDown={handleLyricsKeyDown}
          >
            <div className="lrc-list">
              {parsed.lines.map((line, idx) => {
                const isActive = idx === activeIndex;
                const isPast = activeIndex >= 0 && idx < activeIndex;
                const dist = activeIndex >= 0 ? Math.abs(idx - activeIndex) : 0;
                const isFar = activeIndex >= 0 && dist >= 3;

                return (
                  <LrcLineRow
                    key={line.text ? `lrc-${idx}-${line.time}` : `gap-${idx}-${line.time}`}
                    line={line}
                    isActive={isActive}
                    isPast={isPast}
                    isFar={isFar}
                    effectivePos={isActive ? effectivePos : 0}
                    offsetSec={offsetSec}
                    activeLineRef={activeLineRef}
                    onJump={handleJumpLine}
                  />
                );
              })}
            </div>
          </div>
          {floatingTools}
        </div>
      );
    }

    return (
      <div className="lyrics-stage">
        <div className="np-lyrics-body">
          <div className="lyrics-plain-lines">
            {parsed.plainParagraphs.map((line, idx) =>
              line.trim() === '' ? (
                <div key={`sp-${idx}`} className="lyrics-plain-gap" />
              ) : (
                <p key={`ln-${idx}`} className="lyrics-plain-line">
                  {line}
                </p>
              ),
            )}
          </div>
        </div>
        {floatingTools}
      </div>
    );
  },
);

SyncedLyricsPanel.displayName = 'SyncedLyricsPanel';
