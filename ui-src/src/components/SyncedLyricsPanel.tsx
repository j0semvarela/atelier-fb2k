import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CloudDownload, Minus, Plus, RefreshCw, Save } from 'lucide-react';
import type { Track } from '@/types/models';
import { httpGetText, isHostAvailable, saveTrackLyricsFile } from '@/services/fbActions';
import { usePlaybackTime } from '@/services/playbackClock';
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

const trackOffsets = new Map<string, number>();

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

    const trackKeyStr = track?.path || '';
    const [offsetSec, setOffsetSec] = useState<number>(() => trackOffsets.get(trackKeyStr) ?? 0);
    const [fetchingOnline, setFetchingOnline] = useState(false);
    const [savingLrc, setSavingLrc] = useState(false);
    const [fetchedOnline, setFetchedOnline] = useState(false);

    const scrollRef = useRef<HTMLDivElement>(null);
    const activeLineRef = useRef<HTMLButtonElement>(null);
    const userScrolledUntilRef = useRef<number>(0);
    const recenterTimerRef = useRef<number | null>(null);
    const trackPathRef = useRef(trackKeyStr);
    trackPathRef.current = trackKeyStr;
    const fetchSeqRef = useRef(0);
    const mountedRef = useRef(true);

    useEffect(() => {
      fetchSeqRef.current++;
      setOffsetSec(trackOffsets.get(trackKeyStr) ?? 0);
      setFetchedOnline(false);
      setFetchingOnline(false);
      setSavingLrc(false);
      userScrolledUntilRef.current = 0;
      if (recenterTimerRef.current !== null) {
        window.clearTimeout(recenterTimerRef.current);
        recenterTimerRef.current = null;
      }
    }, [trackKeyStr]);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        if (recenterTimerRef.current !== null) {
          window.clearTimeout(recenterTimerRef.current);
          recenterTimerRef.current = null;
        }
      };
    }, []);

    const adjustOffset = (next: number) => {
      const clamped = clamp(Math.round(next * 10) / 10, -5, 5);
      setOffsetSec(clamped);
      if (trackKeyStr) {
        if (clamped === 0) trackOffsets.delete(trackKeyStr);
        else trackOffsets.set(trackKeyStr, clamped);
      }
    };

    const effectivePos = Math.max(0, position + offsetSec);
    const activeIndex = parsed.synced ? findActiveLyricIndex(parsed.lines, effectivePos) : -1;

    const scrollActiveIntoCenter = useCallback(() => {
      const container = scrollRef.current;
      const node = activeLineRef.current;
      if (!container || !node) return;
      const targetTop = node.offsetTop - container.clientHeight / 2 + node.offsetHeight / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }, []);

    // Smoothly keep the current sung line centered unless user manually scrolled recently
    useEffect(() => {
      if (!parsed.synced || activeIndex < 0) return;
      if (Date.now() < userScrolledUntilRef.current) return;
      scrollActiveIntoCenter();
    }, [parsed.synced, activeIndex, scrollActiveIntoCenter]);

    const markUserScroll = () => {
      userScrolledUntilRef.current = Date.now() + 4500;
      if (recenterTimerRef.current !== null) window.clearTimeout(recenterTimerRef.current);
      recenterTimerRef.current = window.setTimeout(() => {
        recenterTimerRef.current = null;
        if (Date.now() >= userScrolledUntilRef.current) {
          scrollActiveIntoCenter();
        }
      }, 4550);
    };

    const handleJumpLine = useCallback(
      (targetSeconds: number) => {
        userScrolledUntilRef.current = 0;
        if (recenterTimerRef.current !== null) {
          window.clearTimeout(recenterTimerRef.current);
          recenterTimerRef.current = null;
        }
        void onSeek(targetSeconds);
      },
      [onSeek],
    );

    const handleFetchLrclib = async () => {
      if (!track || fetchingOnline || !isHostAvailable()) return;
      const reqPath = track.path;
      const seq = ++fetchSeqRef.current;
      const isStale = () =>
        !mountedRef.current || fetchSeqRef.current !== seq || trackPathRef.current !== reqPath;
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

        if (track.title && track.artist && track.album && track.duration && track.duration > 0) {
          const res = await httpGetText(`https://lrclib.net/api/get?${params.toString()}`);
          if (isStale()) return;
          if (res.success && res.status === 200 && res.body) {
            const data = JSON.parse(res.body) as {
              syncedLyrics?: string | null;
              plainLyrics?: string | null;
            };
            found = (data.syncedLyrics || data.plainLyrics || '').trim();
            isSynced = Boolean(data.syncedLyrics);
          }
        }

        if (!found && (track.title || track.artist)) {
          const sParams = new URLSearchParams();
          if (track.title) sParams.set('track_name', track.title);
          if (track.artist) sParams.set('artist_name', track.artist);
          if (track.album) sParams.set('album_name', track.album);
          const sRes = await httpGetText(`https://lrclib.net/api/search?${sParams.toString()}`);
          if (isStale()) return;
          if (sRes.success && sRes.status === 200 && sRes.body) {
            const items = JSON.parse(sRes.body) as Array<{
              syncedLyrics?: string | null;
              plainLyrics?: string | null;
              duration?: number;
            }>;
            if (Array.isArray(items) && items.length > 0) {
              const targetDur = track.duration || 0;
              const best =
                items.find(
                  (it) =>
                    it.syncedLyrics &&
                    (!targetDur || !it.duration || Math.abs(it.duration - targetDur) <= 5),
                ) ||
                items.find((it) => it.syncedLyrics) ||
                items.find((it) => it.plainLyrics);
              if (best) {
                found = (best.syncedLyrics || best.plainLyrics || '').trim();
                isSynced = Boolean(best.syncedLyrics);
              }
            }
          }
        }

        if (isStale()) return;
        if (found) {
          onLyricsFetched?.(found, isSynced ? 'LRCLIB · Synced' : 'LRCLIB', reqPath);
          setFetchedOnline(true);
          onToast?.('Lyrics fetched from LRCLIB');
          return;
        }
        onToast?.('No matching lyrics found on LRCLIB');
      } catch {
        if (!isStale()) {
          onToast?.('Unable to reach LRCLIB');
        }
      } finally {
        if (!isStale()) {
          setFetchingOnline(false);
        }
      }
    };

    const handleSaveSidecar = async () => {
      if (!track?.path || !lyricsText.trim() || savingLrc || !isHostAvailable()) return;
      const savePath = track.path;
      setSavingLrc(true);
      try {
        const ok = await saveTrackLyricsFile(savePath, lyricsText);
        if (!mountedRef.current || trackPathRef.current !== savePath) return;
        if (ok) {
          setFetchedOnline(false);
          onToast?.('Saved sidecar .lrc next to audio file');
        } else {
          onToast?.('Failed to save .lrc file');
        }
      } catch {
        if (mountedRef.current && trackPathRef.current === savePath) {
          onToast?.('Failed to save .lrc file');
        }
      } finally {
        if (mountedRef.current && trackPathRef.current === savePath) {
          setSavingLrc(false);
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
    const pinTools = offsetSec !== 0 || fetchedOnline;

    const floatingTools = hasTools ? (
      <div className={`lyrics-floating-tools ${pinTools ? 'is-pinned' : ''}`}>
        {sourceLabel && (
          <span className="lyrics-subtle-origin">
            {sourceLabel}
            {parsed.enhanced ? ' · Karaoke' : parsed.synced ? ' · Synced' : ''}
          </span>
        )}

        {parsed.synced && (
          <div className="lyrics-offset-pill" title="Adjust lyrics sync offset">
            <button
              type="button"
              onClick={() => adjustOffset(offsetSec - 0.1)}
              aria-label="Delay lyrics by 100ms"
            >
              <Minus size={10} />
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
              <Plus size={10} />
            </button>
          </div>
        )}

        {fetchedOnline && (
          <button
            type="button"
            className="lyrics-mini-btn is-accent"
            disabled={savingLrc}
            onClick={() => void handleSaveSidecar()}
            title="Save fetched lyrics as sidecar .lrc file"
          >
            <Save size={11} />
            <span>Save .lrc</span>
          </button>
        )}

        {!parsed.synced && track && hostAvailable && (
          <button
            type="button"
            className="lyrics-mini-btn"
            disabled={fetchingOnline}
            onClick={() => void handleFetchLrclib()}
            title="Search synced lyrics on LRCLIB"
          >
            {fetchingOnline ? (
              <RefreshCw size={11} className="spin-icon" />
            ) : (
              <CloudDownload size={11} />
            )}
            <span>Find Synced</span>
          </button>
        )}
      </div>
    ) : null;

    if (parsed.synced) {
      return (
        <div className="lyrics-stage">
          <div
            ref={scrollRef}
            className="np-lyrics-body is-synced"
            onWheel={markUserScroll}
            onTouchMove={markUserScroll}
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
