import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Dices, Disc3, Layers, Play } from 'lucide-react';
import type { DynamicPalette } from '@/types/models';
import type {
  ClassicalAlbumEntry,
  ClassicalComposerEntry,
  ClassicalForm,
  ClassicalLibraryIndex,
  ClassicalPeriod,
  ClassicalRecordingEntry,
  ClassicalWorkEntry,
} from '@/classical/types';
import {
  CLASSICAL_FORM_LABELS,
  CLASSICAL_FORM_ORDER,
  CLASSICAL_PERIOD_LABELS,
  CLASSICAL_PERIOD_ORDER,
  formatClassicalTechSpec,
  formatFormLabel,
  formatPeriodLabel,
  formatRecordingCredits,
  pluralizeClassical,
} from '@/classical/labels';
import { getPeriodArtPage } from '@/classical/wikimediaMedia';
import { useWikimediaThumbnail } from '@/classical/useWikimediaThumbnail';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { ComposerPortrait } from '@/components/classical/ComposerPortrait';
import { useArtwork } from '@/hooks/useArtwork';
import { artworkCache } from '@/services/artworkCache';
import {
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
} from '@/utils/colorExtract';
import { formatDuration, formatSampleRate, formatTotalDuration } from '@/utils/format';

export interface OpusExploreViewProps {
  classicalIndex: ClassicalLibraryIndex;
  playingWorkKey: string | null;
  playingRecordingId: string | null;
  playingAlbumId?: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onPlayRecording: (recording: ClassicalRecordingEntry) => void;
  onPlayAlbum?: (album: ClassicalAlbumEntry, startIndex?: number) => void;
  onSelectWork: (workKey: string, opts?: { compare?: boolean }) => void;
  onSelectComposer: (composerId: string) => void;
  onSelectAlbum?: (albumId: string) => void;
  onBrowsePeriod: (period: ClassicalPeriod) => void;
  onBrowseForm: (form: ClassicalForm) => void;
}

type ListeningBucket = 'short' | 'medium' | 'long';
type ScaleBucket = 'chamber' | 'orchestral';
type SlotIndex = 0 | 1;
type HeroSlotPhase = 'idle' | 'outgoing' | 'active';

interface HeroBackdropSlot {
  key: string;
  gradient: string;
}

const CROSSFADE_CLEANUP_MS = 680;
const MAX_HERO_PALETTE_CACHE = 80;
const opusHeroPaletteCache = new Map<string, DynamicPalette>();

const CHAMBER_FORMS = new Set<ClassicalForm>(['solo', 'sonata', 'quartet', 'chamber', 'suite']);
const ORCHESTRAL_FORMS = new Set<ClassicalForm>(['symphony', 'concerto', 'opera', 'choral']);

const LISTENING_BUCKETS: readonly { value: ListeningBucket; label: string }[] = [
  { value: 'short', label: 'Under 20 min' },
  { value: 'medium', label: '20–45 min' },
  { value: 'long', label: '45+ min' },
];

const SCALE_BUCKETS: readonly { value: ScaleBucket; label: string }[] = [
  { value: 'chamber', label: 'Chamber & Solo' },
  { value: 'orchestral', label: 'Orchestral & Concertos' },
];

function buildRecordingPaletteKey(
  rec: Pick<ClassicalRecordingEntry, 'coverTrackPath' | 'coverTrackSubsong'>,
): string {
  const path = rec.coverTrackPath;
  if (!path) return '';
  if (/\|subsong:\d+$/i.test(path)) return path;
  return rec.coverTrackSubsong > 0 ? `${path}|subsong:${rec.coverTrackSubsong}` : path;
}

function storeOpusHeroPalette(key: string, palette: DynamicPalette): void {
  if (!key) return;
  if (opusHeroPaletteCache.has(key)) {
    opusHeroPaletteCache.delete(key);
  } else if (opusHeroPaletteCache.size >= MAX_HERO_PALETTE_CACHE) {
    const oldest = opusHeroPaletteCache.keys().next().value;
    if (oldest !== undefined) opusHeroPaletteCache.delete(oldest);
  }
  opusHeroPaletteCache.set(key, palette);
}

function buildBackdropGradient(palette: DynamicPalette): string {
  return [
    `radial-gradient(ellipse 74% 88% at 18% 30%, ${palette.glow1} 0%, transparent 68%)`,
    `radial-gradient(ellipse 68% 76% at 78% 18%, ${palette.glow2} 0%, transparent 64%)`,
    `radial-gradient(ellipse 60% 70% at 48% 68%, ${palette.glow3} 0%, transparent 72%)`,
    `linear-gradient(180deg, ${palette.canvasTop} 0%, ${palette.canvasMid} 52%, transparent 100%)`,
  ].join(', ');
}

function formatWorkDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return formatDuration(seconds);
  return formatTotalDuration(seconds);
}

function matchesListeningBucket(durationSec: number, bucket: ListeningBucket): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return false;
  if (bucket === 'short') return durationSec < 20 * 60;
  if (bucket === 'medium') return durationSec >= 20 * 60 && durationSec <= 45 * 60;
  return durationSec > 45 * 60;
}

function getAlbumPrimaryCredit(album: ClassicalAlbumEntry): string {
  if (album.composerNames.length > 0) {
    if (album.composerNames.length <= 2) return album.composerNames.join(', ');
    return `${album.composerNames.slice(0, 2).join(', ')} +${album.composerNames.length - 2}`;
  }
  return album.albumArtist;
}

function formatCompactAlbumQuality(album: ClassicalAlbumEntry): string {
  const sr = formatSampleRate(album.maxSampleRate);
  if (album.isDsd) return sr || 'DSD';
  if (album.bitDepth && sr) return `${album.bitDepth}-bit/${sr.replace(/\s+/g, '')}`;
  if (sr) return sr.replace(/\s+/g, '');
  return album.codecSummary;
}

function recordingQualityScore(rec: ClassicalRecordingEntry): number {
  let score = 0;
  if (rec.isDsd) score += 4_000_000;
  else if (rec.isHiRes) score += 3_000_000;
  else if (rec.isLossless) score += 2_000_000;
  score += (rec.bitDepth ?? 0) * 10_000;
  score += Math.min(rec.maxSampleRate || 0, 999_999);
  return score;
}

interface PeriodEditorialCardProps {
  period: ClassicalPeriod;
  label: string;
  count: number;
  onSelect: () => void;
}

const PeriodEditorialCard: React.FC<PeriodEditorialCardProps> = React.memo(
  ({ period, label, count, onSelect }) => {
    const artPage = getPeriodArtPage(period);
    const { url } = useWikimediaThumbnail(artPage, {
      allowLiveFallbackForPublicDomain: true,
      thumbWidth: 520,
    });
    const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
    const [failedUrl, setFailedUrl] = useState<string | null>(null);

    useEffect(() => {
      setFailedUrl((prev) => (prev && prev !== url ? null : prev));
    }, [url]);

    const showImage = Boolean(url && failedUrl !== url);
    const isLoaded = Boolean(showImage && loadedUrl === url);

    return (
      <button
        type="button"
        className={`opus-editorial-card opus-period-card opus-period-card--${period} ${isLoaded ? 'has-art' : ''}`}
        onClick={onSelect}
      >
        {showImage && url && (
          <img
            src={url}
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            className={`opus-editorial-card-bg ${isLoaded ? 'is-loaded' : ''}`}
            onLoad={() => setLoadedUrl(url)}
            onError={() => setFailedUrl(url)}
          />
        )}
        <div className="opus-editorial-card-scrim" aria-hidden="true" />
        <div className="opus-editorial-card-copy">
          <span className="opus-editorial-card-title">{label}</span>
          <span className="opus-editorial-card-count">
            {pluralizeClassical(count, 'work', 'works')}
          </span>
        </div>
      </button>
    );
  },
);

PeriodEditorialCard.displayName = 'PeriodEditorialCard';

interface FormEditorialCardProps {
  form: ClassicalForm;
  label: string;
  count: number;
  sampleCoverPath?: string;
  cacheVersion: number;
  onSelect: () => void;
}

const FormEditorialCard: React.FC<FormEditorialCardProps> = React.memo(
  ({ label, count, sampleCoverPath, cacheVersion, onSelect }) => {
    const coverUrl = useArtwork(sampleCoverPath, cacheVersion);

    return (
      <button
        type="button"
        className={`opus-editorial-card opus-form-card ${coverUrl ? 'has-art' : ''}`}
        onClick={onSelect}
      >
        {coverUrl && (
          <img
            src={coverUrl}
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
            draggable={false}
            className="opus-editorial-card-bg opus-form-card-bg is-loaded"
          />
        )}
        <div className="opus-editorial-card-scrim opus-form-card-scrim" aria-hidden="true" />
        <div className="opus-editorial-card-copy">
          <span className="opus-editorial-card-title">{label}</span>
          <span className="opus-editorial-card-count">
            {pluralizeClassical(count, 'work', 'works')}
          </span>
        </div>
      </button>
    );
  },
);

FormEditorialCard.displayName = 'FormEditorialCard';

interface OpusHorizontalShelfProps {
  title: string;
  ariaLabel: string;
  headerRight?: React.ReactNode;
  itemCount: number;
  emptyMessage?: string;
  children: React.ReactNode;
}

const OpusHorizontalShelf: React.FC<OpusHorizontalShelfProps> = ({
  title,
  ariaLabel,
  headerRight,
  itemCount,
  emptyMessage,
  children,
}) => {
  const railRef = useRef<HTMLDivElement>(null);
  const leftBtnRef = useRef<HTMLButtonElement>(null);
  const rightBtnRef = useRef<HTMLButtonElement>(null);
  const boundsRef = useRef({ measured: false, maxScroll: 0 });

  const applyArrowState = useCallback((scrollLeft: number) => {
    const rail = railRef.current;
    const leftBtn = leftBtnRef.current;
    const rightBtn = rightBtnRef.current;
    const { measured, maxScroll } = boundsRef.current;

    if (!measured) {
      if (rail) {
        rail.removeAttribute('data-fade-left');
        rail.removeAttribute('data-fade-right');
      }
      if (leftBtn && rightBtn) {
        leftBtn.setAttribute('aria-disabled', 'true');
        rightBtn.setAttribute('aria-disabled', 'true');
      }
      return;
    }

    const canLeft = scrollLeft > 1;
    const canRight = maxScroll - scrollLeft > 1;

    if (rail) {
      if (canLeft) rail.setAttribute('data-fade-left', 'true');
      else rail.removeAttribute('data-fade-left');

      if (canRight) rail.setAttribute('data-fade-right', 'true');
      else rail.removeAttribute('data-fade-right');
    }

    if (leftBtn && rightBtn) {
      leftBtn.setAttribute('aria-disabled', canLeft ? 'false' : 'true');
      rightBtn.setAttribute('aria-disabled', canRight ? 'false' : 'true');
    }
  }, []);

  const measureAndSync = useCallback(() => {
    const rail = railRef.current;
    if (!rail) return;
    const vw = rail.clientWidth;
    const cw = rail.scrollWidth;
    boundsRef.current = {
      measured: vw > 0 && cw > 0,
      maxScroll: Math.max(0, cw - vw),
    };
    applyArrowState(rail.scrollLeft);
  }, [applyArrowState]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || itemCount === 0) return;

    let rafId = 0;
    const cancelPending = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    measureAndSync();

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        applyArrowState(rail.scrollLeft);
      });
    };

    rail.addEventListener('scroll', onScroll, { passive: true });
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            cancelPending();
            measureAndSync();
          })
        : null;
    ro?.observe(rail);

    return () => {
      cancelPending();
      rail.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [itemCount, measureAndSync, applyArrowState]);

  const scrollRail = useCallback((dir: -1 | 1) => {
    const rail = railRef.current;
    if (!rail) return;
    const step = Math.max(320, Math.round(rail.clientWidth * 0.72));
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.scrollBy({ left: dir * step, behavior: prefersReduced ? 'auto' : 'smooth' });
  }, []);

  return (
    <section className="opus-shelf" aria-label={ariaLabel}>
      <div className="opus-shelf-header">
        <div className="opus-shelf-header-left">
          <h2 className="opus-shelf-title">{title}</h2>
          {headerRight}
        </div>
        {itemCount > 0 && (
          <div className="lib-shelf-arrows">
            <button
              ref={leftBtnRef}
              type="button"
              className="lib-shelf-arrow"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => scrollRail(-1)}
              aria-label={`Scroll ${title} left`}
            >
              <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              ref={rightBtnRef}
              type="button"
              className="lib-shelf-arrow"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => scrollRail(1)}
              aria-label={`Scroll ${title} right`}
            >
              <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {itemCount === 0 ? (
        emptyMessage ? (
          <p className="opus-shelf-empty">{emptyMessage}</p>
        ) : null
      ) : (
        <div ref={railRef} className="opus-shelf-rail">
          {children}
        </div>
      )}
    </section>
  );
};

interface OpusWorkCardProps {
  work: ClassicalWorkEntry;
  recording: ClassicalRecordingEntry;
  cacheVersion: number;
  isCurrent: boolean;
  isPlaying: boolean;
  badgeText?: string;
  subtitleOverride?: string;
  showHiResGlyph?: boolean;
  onSelect: () => void;
  onPlay: () => void;
}

const OpusWorkCard: React.FC<OpusWorkCardProps> = React.memo(
  ({
    work,
    recording,
    cacheVersion,
    isCurrent,
    isPlaying,
    badgeText,
    subtitleOverride,
    showHiResGlyph = false,
    onSelect,
    onPlay,
  }) => {
    const durationLabel = formatWorkDuration(recording.totalDuration);
    const metaLine =
      subtitleOverride ??
      [durationLabel, recording.trackCount > 1 ? `${recording.trackCount} mov.` : '']
        .filter(Boolean)
        .join(' · ');

    return (
      <article
        className={`opus-work-card ${isCurrent ? 'is-playing' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={`View ${work.title} by ${work.composerName}`}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            onSelect();
          }
        }}
      >
        <div className="opus-work-card-art-wrap">
          <CoverArt
            path={recording.coverTrackPath}
            cacheVersion={cacheVersion}
            alt={recording.albumTitle || work.title}
            className="opus-work-card-cover"
            iconSize={40}
          />
          <button
            type="button"
            className="album-card-play"
            title={`Play ${work.title}`}
            aria-label={`Play ${work.title}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onPlay();
            }}
          >
            <Play size={16} fill="currentColor" style={{ marginLeft: 1 }} aria-hidden="true" />
          </button>
          {badgeText && (
            <span className="opus-work-card-badge">
              <Layers size={10} strokeWidth={1.9} aria-hidden="true" />
              <span>{badgeText}</span>
            </span>
          )}
          {isCurrent && isPlaying && (
            <div className="album-playing-pill" aria-label="Now playing">
              <span className="eq-bars">
                <i />
                <i />
                <i />
              </span>
            </div>
          )}
        </div>

        <div className="opus-work-card-meta">
          <div className="opus-work-card-composer" title={work.composerName}>
            {work.composerName}
          </div>
          <div className="opus-work-card-title" title={work.title}>
            {work.title}
          </div>
          {metaLine && (
            <div className={`opus-work-card-sub ${showHiResGlyph ? 'is-hires' : ''}`}>
              {showHiResGlyph && (
                <LosslessWaveGlyph className="opus-recording-wave" width={13} height={9} />
              )}
              <span>{metaLine}</span>
            </div>
          )}
        </div>
      </article>
    );
  },
);

OpusWorkCard.displayName = 'OpusWorkCard';

interface OpusRecentAlbumCardProps {
  album: ClassicalAlbumEntry;
  cacheVersion: number;
  isCurrent: boolean;
  isPlaying: boolean;
  onSelect: () => void;
  onPlay?: () => void;
}

const OpusRecentAlbumCard: React.FC<OpusRecentAlbumCardProps> = React.memo(
  ({ album, cacheVersion, isCurrent, isPlaying, onSelect, onPlay }) => {
    const primaryCredit = getAlbumPrimaryCredit(album);
    const qualityTag = formatCompactAlbumQuality(album);
    const metaLine = [album.year, qualityTag].filter(Boolean).join(' · ');

    return (
      <article
        className={`opus-work-card opus-recent-album-card ${isCurrent ? 'is-playing' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={`Open album ${album.title}`}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            onSelect();
          }
        }}
      >
        <div className="opus-work-card-art-wrap">
          <CoverArt
            path={album.coverTrackPath}
            cacheVersion={cacheVersion}
            alt={album.title}
            className="opus-work-card-cover"
            iconSize={40}
          />
          {onPlay && (
            <button
              type="button"
              className="album-card-play"
              title={`Play ${album.title}`}
              aria-label={`Play ${album.title}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onPlay();
              }}
            >
              <Play size={16} fill="currentColor" style={{ marginLeft: 1 }} aria-hidden="true" />
            </button>
          )}
          {album.discCount > 1 && (
            <span className="opus-work-card-badge">
              <Disc3 size={10} strokeWidth={1.9} aria-hidden="true" />
              <span>{album.discCount} discs</span>
            </span>
          )}
          {isCurrent && isPlaying && (
            <div className="album-playing-pill" aria-label="Now playing">
              <span className="eq-bars">
                <i />
                <i />
                <i />
              </span>
            </div>
          )}
        </div>

        <div className="opus-work-card-meta">
          <div className="opus-work-card-title" title={album.title}>
            {album.title}
          </div>
          {primaryCredit && (
            <div className="opus-recent-album-composer" title={primaryCredit}>
              {primaryCredit}
            </div>
          )}
          {metaLine && <div className="opus-work-card-sub">{metaLine}</div>}
        </div>
      </article>
    );
  },
);

OpusRecentAlbumCard.displayName = 'OpusRecentAlbumCard';

export const OpusExploreView: React.FC<OpusExploreViewProps> = React.memo(
  ({
    classicalIndex,
    playingWorkKey,
    playingRecordingId,
    playingAlbumId = null,
    isPlaying,
    cacheVersion,
    onPlayRecording,
    onPlayAlbum,
    onSelectWork,
    onSelectComposer,
    onSelectAlbum,
    onBrowsePeriod,
    onBrowseForm,
  }) => {
    const allWorks = useMemo(
      () => Array.from(classicalIndex.byWork.values()).filter((w) => w.recordings.length > 0),
      [classicalIndex],
    );

    const allComposers = useMemo(
      () =>
        Array.from(classicalIndex.byComposer.values())
          .filter((c) => c.workCount > 0)
          .sort((a, b) => {
            if (b.workCount !== a.workCount) return b.workCount - a.workCount;
            if (b.recordingCount !== a.recordingCount) return b.recordingCount - a.recordingCount;
            return a.sortName.localeCompare(b.sortName);
          }),
      [classicalIndex],
    );

    const [manualWorkKey, setManualWorkKey] = useState<string | null>(null);
    const [focusComposerIndex, setFocusComposerIndex] = useState(0);
    const visitedWorkKeysRef = useRef<Set<string>>(new Set());

    // Reset manual hero pick when a new classical work starts playing so Hero follows live playback
    useEffect(() => {
      if (playingWorkKey) {
        setManualWorkKey(null);
      }
    }, [playingWorkKey]);

    const featuredWork = useMemo<ClassicalWorkEntry | null>(() => {
      if (allWorks.length === 0) return null;
      if (manualWorkKey) {
        const picked = classicalIndex.byWork.get(manualWorkKey);
        if (picked && picked.recordings.length > 0) return picked;
      }
      if (playingWorkKey) {
        const live = classicalIndex.byWork.get(playingWorkKey);
        if (live && live.recordings.length > 0) return live;
      }
      const firstRecent = classicalIndex.recentRecordings[0];
      if (firstRecent) {
        const recentWork = classicalIndex.byWork.get(firstRecent.workKey);
        if (recentWork && recentWork.recordings.length > 0) return recentWork;
      }
      return allWorks[0] ?? null;
    }, [allWorks, manualWorkKey, playingWorkKey, classicalIndex]);

    const featuredRecording = useMemo<ClassicalRecordingEntry | null>(() => {
      if (!featuredWork) return null;
      if (playingWorkKey === featuredWork.workKey && playingRecordingId) {
        const liveRec = featuredWork.recordings.find((r) => r.id === playingRecordingId);
        if (liveRec) return liveRec;
      }
      return featuredWork.recordings[0] ?? null;
    }, [featuredWork, playingWorkKey, playingRecordingId]);

    const handleRotateComposer = useCallback(() => {
      if (allComposers.length < 2) return;
      setFocusComposerIndex((prev) => (prev + 1) % allComposers.length);
    }, [allComposers.length]);

    const handleAnotherWork = useCallback(() => {
      if (allWorks.length < 2 || !featuredWork) return;
      const visited = visitedWorkKeysRef.current;
      visited.add(featuredWork.workKey);

      let candidates = allWorks.filter(
        (w) => w.workKey !== featuredWork.workKey && !visited.has(w.workKey),
      );
      if (candidates.length === 0) {
        visited.clear();
        visited.add(featuredWork.workKey);
        candidates = allWorks.filter((w) => w.workKey !== featuredWork.workKey);
      }

      const differentComposer = candidates.find((w) => w.composerId !== featuredWork.composerId);
      const next = differentComposer ?? candidates[0];
      if (next) {
        visited.add(next.workKey);
        setManualWorkKey(next.workKey);
      }
    }, [allWorks, featuredWork]);

    // Extract chromatic Hero backdrop from featured recording cover
    const heroCoverUrl = useArtwork(featuredRecording?.coverTrackPath, cacheVersion);
    const heroPaletteKey = featuredRecording ? buildRecordingPaletteKey(featuredRecording) : '';
    const heroCacheKey = `${heroPaletteKey}#v${cacheVersion}`;

    const [slots, setSlots] = useState<[HeroBackdropSlot | null, HeroBackdropSlot | null]>([
      null,
      null,
    ]);
    const [phases, setPhases] = useState<[HeroSlotPhase, HeroSlotPhase]>(['idle', 'idle']);

    const mountedRef = useRef(true);
    const seqRef = useRef(0);
    const activeSlotRef = useRef<SlotIndex | null>(null);
    const activeKeyRef = useRef<string | null>(null);
    const cleanupTimerRef = useRef<number | null>(null);
    const phasesRef = useRef<[HeroSlotPhase, HeroSlotPhase]>(['idle', 'idle']);

    const clearCleanupTimer = useCallback(() => {
      if (cleanupTimerRef.current !== null) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }
    }, []);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        clearCleanupTimer();
      };
    }, [clearCleanupTimer]);

    const commitBackdropPalette = useCallback(
      (key: string, palette: DynamicPalette) => {
        if (!mountedRef.current || activeKeyRef.current === key) return;

        const gradient = buildBackdropGradient(palette);
        const prevSlot = activeSlotRef.current;
        const nextSlot: SlotIndex = prevSlot === 0 ? 1 : 0;

        setSlots((prev) => {
          const next: [HeroBackdropSlot | null, HeroBackdropSlot | null] = [prev[0], prev[1]];
          next[nextSlot] = { key, gradient };
          return next;
        });

        activeSlotRef.current = nextSlot;
        activeKeyRef.current = key;

        const nextPhases: [HeroSlotPhase, HeroSlotPhase] =
          prevSlot === null
            ? nextSlot === 0
              ? ['active', 'idle']
              : ['idle', 'active']
            : nextSlot === 0
              ? ['active', 'outgoing']
              : ['outgoing', 'active'];

        phasesRef.current = nextPhases;
        setPhases(nextPhases);

        clearCleanupTimer();
        if (prevSlot !== null) {
          const outgoingSlot = prevSlot;
          cleanupTimerRef.current = window.setTimeout(() => {
            cleanupTimerRef.current = null;
            if (!mountedRef.current) return;
            const settled: [HeroSlotPhase, HeroSlotPhase] = [...phasesRef.current];
            if (settled[outgoingSlot] === 'outgoing') {
              settled[outgoingSlot] = 'idle';
              phasesRef.current = settled;
              setPhases(settled);
            }
          }, CROSSFADE_CLEANUP_MS);
        }
      },
      [clearCleanupTimer],
    );

    useEffect(() => {
      if (!featuredRecording) return;
      const seq = ++seqRef.current;
      const releaseUrl = heroCoverUrl ? artworkCache.retainUrl(heroCoverUrl) : null;

      const cached =
        opusHeroPaletteCache.get(heroCacheKey) ??
        getCachedPaletteForPath(heroPaletteKey) ??
        (featuredRecording.coverTrackSubsong === 0
          ? getCachedPaletteForPath(featuredRecording.coverTrackPath)
          : null);

      if (cached) {
        storeOpusHeroPalette(heroCacheKey, cached);
        commitBackdropPalette(heroCacheKey, cached);
        return () => {
          releaseUrl?.();
        };
      }

      if (!heroCoverUrl) {
        commitBackdropPalette(`${heroCacheKey}#neutral`, DEFAULT_PALETTE);
        return () => {
          releaseUrl?.();
        };
      }

      let active = true;
      void extractPaletteFromUrl(heroCoverUrl, heroPaletteKey)
        .then((palette) => {
          if (!active || !mountedRef.current || seq !== seqRef.current) return;
          storeOpusHeroPalette(heroCacheKey, palette);
          commitBackdropPalette(heroCacheKey, palette);
        })
        .catch(() => {
          if (!active || !mountedRef.current || seq !== seqRef.current) return;
          commitBackdropPalette(`${heroCacheKey}#neutral`, DEFAULT_PALETTE);
        });

      return () => {
        active = false;
        releaseUrl?.();
      };
    }, [featuredRecording, heroCacheKey, heroPaletteKey, heroCoverUrl, commitBackdropPalette]);

    // Editorial Periods & Forms cards — strictly populated items only
    const populatedPeriods = useMemo(
      () =>
        CLASSICAL_PERIOD_ORDER.map((period) => ({
          period,
          label: CLASSICAL_PERIOD_LABELS[period],
          count: classicalIndex.byPeriod.get(period)?.length ?? 0,
        })).filter((item) => item.count > 0),
      [classicalIndex],
    );

    const populatedForms = useMemo(
      () =>
        CLASSICAL_FORM_ORDER.map((form) => {
          const workKeys = classicalIndex.byForm.get(form) ?? [];
          let sampleCoverPath: string | undefined;
          for (let i = 0; i < workKeys.length; i++) {
            const w = classicalIndex.byWork.get(workKeys[i]);
            const path = w?.recordings[0]?.coverTrackPath;
            if (path) {
              sampleCoverPath = path;
              break;
            }
          }
          return {
            form,
            label: CLASSICAL_FORM_LABELS[form],
            count: workKeys.length,
            sampleCoverPath,
          };
        }).filter((item) => item.count > 0),
      [classicalIndex],
    );

    // Shelf 1: Recently Added Albums (unique albums only — avoids repeated covers from multi-work discs)
    const recentAlbums = useMemo<ClassicalAlbumEntry[]>(() => {
      const seen = new Set<string>();
      const out: ClassicalAlbumEntry[] = [];
      for (let i = 0; i < classicalIndex.recentRecordings.length; i++) {
        const rec = classicalIndex.recentRecordings[i];
        if (!rec.albumId || seen.has(rec.albumId)) continue;
        const album = classicalIndex.albumsById.get(rec.albumId);
        if (!album) continue;
        seen.add(rec.albumId);
        out.push(album);
      }
      if (out.length === 0) {
        for (let i = 0; i < classicalIndex.albums.length && out.length < 18; i++) {
          const album = classicalIndex.albums[i];
          if (seen.has(album.id)) continue;
          seen.add(album.id);
          out.push(album);
        }
      }
      return out.slice(0, 18);
    }, [classicalIndex]);

    // Editorial Strip: Composer in Focus
    const focusComposer = useMemo<ClassicalComposerEntry | null>(() => {
      if (allComposers.length === 0) return null;
      return allComposers[focusComposerIndex % allComposers.length] ?? allComposers[0] ?? null;
    }, [allComposers, focusComposerIndex]);

    const focusComposerWorks = useMemo(() => {
      if (!focusComposer) return [];
      const items: Array<{ work: ClassicalWorkEntry; recording: ClassicalRecordingEntry }> = [];
      for (let i = 0; i < focusComposer.workIds.length && items.length < 4; i++) {
        const work = classicalIndex.byWork.get(focusComposer.workIds[i]);
        const rec = work?.recordings[0];
        if (work && rec) items.push({ work, recording: rec });
      }
      return items;
    }, [focusComposer, classicalIndex]);

    // Shelf 2: By Listening Time
    const worksByBucket = useMemo(() => {
      const buckets: Record<
        ListeningBucket,
        Array<{ work: ClassicalWorkEntry; recording: ClassicalRecordingEntry }>
      > = {
        short: [],
        medium: [],
        long: [],
      };
      for (let i = 0; i < allWorks.length; i++) {
        const work = allWorks[i];
        const primary = work.recordings[0];
        if (!primary) continue;
        if (matchesListeningBucket(primary.totalDuration, 'short')) {
          buckets.short.push({ work, recording: primary });
        } else if (matchesListeningBucket(primary.totalDuration, 'medium')) {
          buckets.medium.push({ work, recording: primary });
        } else if (matchesListeningBucket(primary.totalDuration, 'long')) {
          buckets.long.push({ work, recording: primary });
        }
      }
      return buckets;
    }, [allWorks]);

    const defaultBucket: ListeningBucket =
      worksByBucket.short.length > 0
        ? 'short'
        : worksByBucket.medium.length > 0
          ? 'medium'
          : worksByBucket.long.length > 0
            ? 'long'
            : 'short';

    const [selectedBucket, setSelectedBucket] = useState<ListeningBucket | null>(null);
    const activeBucket = selectedBucket ?? defaultBucket;
    const activeBucketItems = worksByBucket[activeBucket];

    // Shelf 3: Hi-Res Masterworks (deduplicated by albumId, rendered only when Hi-Res / DSD exists)
    const hiResMasterworks = useMemo(() => {
      const candidates: Array<{ work: ClassicalWorkEntry; recording: ClassicalRecordingEntry }> =
        [];
      for (let i = 0; i < allWorks.length; i++) {
        const work = allWorks[i];
        const hiResRec = work.recordings.find((r) => r.isHiRes || r.isDsd);
        if (hiResRec) {
          candidates.push({ work, recording: hiResRec });
        }
      }
      candidates.sort((a, b) => {
        const qDiff = recordingQualityScore(b.recording) - recordingQualityScore(a.recording);
        if (qDiff !== 0) return qDiff;
        return a.work.title.localeCompare(b.work.title);
      });

      const seenAlbums = new Set<string>();
      const deduped: Array<{ work: ClassicalWorkEntry; recording: ClassicalRecordingEntry }> = [];
      for (let i = 0; i < candidates.length && deduped.length < 16; i++) {
        const item = candidates[i];
        const dedupeKey =
          item.recording.albumId || item.recording.coverTrackPath || item.work.workKey;
        if (seenAlbums.has(dedupeKey)) continue;
        seenAlbums.add(dedupeKey);
        deduped.push(item);
      }
      return deduped;
    }, [allWorks]);

    // Shelf 4: By Scale (Chamber & Solo | Orchestral & Concertos)
    const worksByScale = useMemo(() => {
      const chamber: Array<{ work: ClassicalWorkEntry; recording: ClassicalRecordingEntry }> = [];
      const orchestral: Array<{ work: ClassicalWorkEntry; recording: ClassicalRecordingEntry }> =
        [];
      for (let i = 0; i < allWorks.length; i++) {
        const work = allWorks[i];
        const primary = work.recordings[0];
        if (!primary) continue;
        if (CHAMBER_FORMS.has(work.form)) {
          chamber.push({ work, recording: primary });
        } else if (ORCHESTRAL_FORMS.has(work.form)) {
          orchestral.push({ work, recording: primary });
        }
      }
      return { chamber, orchestral };
    }, [allWorks]);

    const hasScaleContent = worksByScale.chamber.length > 0 || worksByScale.orchestral.length > 0;
    const defaultScale: ScaleBucket = worksByScale.chamber.length > 0 ? 'chamber' : 'orchestral';
    const [selectedScale, setSelectedScale] = useState<ScaleBucket | null>(null);
    const activeScale = selectedScale ?? defaultScale;
    const activeScaleItems = worksByScale[activeScale];

    // Shelf 5: Compare Interpretations (strictly only when >= 2 recordings exist for a work)
    const comparableWorks = useMemo(
      () =>
        allWorks
          .filter((w) => w.recordings.length >= 2)
          .sort((a, b) => {
            if (b.recordingCount !== a.recordingCount) return b.recordingCount - a.recordingCount;
            return a.title.localeCompare(b.title);
          }),
      [allWorks],
    );

    if (!featuredWork || !featuredRecording) {
      return null;
    }

    const isHeroLive = playingWorkKey === featuredWork.workKey;
    const heroCredits = formatRecordingCredits(featuredRecording);
    const heroTechSpec = formatClassicalTechSpec(
      featuredRecording.codecSummary,
      featuredRecording.bitDepth,
      featuredRecording.maxSampleRate,
    );
    const heroPeriodLabel = formatPeriodLabel(featuredWork.period);
    const heroFormLabel = formatFormLabel(featuredWork.form);
    const heroDuration = formatWorkDuration(featuredRecording.totalDuration);

    return (
      <div className="opus-explore">
        {/* Featured Work Hero with extracted cover ambient glow */}
        <div className="opus-hero-stage-shell">
          <div className="opus-hero-backdrop" aria-hidden="true">
            <div
              className="lib-hero-backdrop-layer"
              data-phase={phases[0]}
              data-key={slots[0]?.key ?? ''}
              style={slots[0] ? { backgroundImage: slots[0].gradient } : undefined}
            />
            <div
              className="lib-hero-backdrop-layer"
              data-phase={phases[1]}
              data-key={slots[1]?.key ?? ''}
              style={slots[1] ? { backgroundImage: slots[1].gradient } : undefined}
            />
            <div className="opus-hero-backdrop-scrim" />
          </div>

          <section className="opus-hero-stage" aria-label={`Featured work: ${featuredWork.title}`}>
            <div className="opus-hero-inner">
              <div
                className="lib-hero-art-wrap opus-hero-art-wrap"
                role="button"
                tabIndex={0}
                aria-label={`View ${featuredWork.title}`}
                onClick={() => onSelectWork(featuredWork.workKey)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectWork(featuredWork.workKey);
                  }
                }}
              >
                <CoverArt
                  src={heroCoverUrl}
                  path={featuredRecording.coverTrackPath}
                  cacheVersion={cacheVersion}
                  alt={featuredRecording.albumTitle || featuredWork.title}
                  className="lib-hero-art"
                  iconSize={64}
                />
              </div>

              <div className="opus-hero-copy">
                <div className="lib-hero-eyebrow opus-hero-eyebrow">
                  {isHeroLive ? (
                    <span className="is-live">Now Playing</span>
                  ) : (
                    <span>Featured Work</span>
                  )}
                  {heroPeriodLabel && (
                    <>
                      <span className="lib-hero-dot">·</span>
                      <span>{heroPeriodLabel}</span>
                    </>
                  )}
                  {heroFormLabel && (
                    <>
                      <span className="lib-hero-dot">·</span>
                      <span>{heroFormLabel}</span>
                    </>
                  )}
                  {featuredRecording.year && (
                    <>
                      <span className="lib-hero-dot">·</span>
                      <span>{featuredRecording.year}</span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  className="opus-hero-composer"
                  onClick={() => onSelectComposer(featuredWork.composerId)}
                >
                  {featuredWork.composerName}
                </button>

                <h1 className="opus-hero-title" title={featuredWork.title}>
                  <button
                    type="button"
                    className="opus-hero-title-btn"
                    onClick={() => onSelectWork(featuredWork.workKey)}
                  >
                    {featuredWork.title}
                  </button>
                </h1>

                {heroCredits && <div className="opus-hero-performers">{heroCredits}</div>}

                <div className="lib-hero-meta-row opus-hero-meta-row">
                  {heroTechSpec && (
                    <span
                      className={`lib-hero-quality ${featuredRecording.isHiRes ? 'is-hires' : ''}`}
                    >
                      {featuredRecording.isLossless && (
                        <LosslessWaveGlyph className="lib-hero-wave" width={17} height={11} />
                      )}
                      <span className="lib-hero-q-spec">{heroTechSpec}</span>
                    </span>
                  )}
                  <span className="lib-hero-tracks">
                    {featuredRecording.trackCount > 1
                      ? `${pluralizeClassical(featuredRecording.trackCount, 'movement', 'movements')}${heroDuration ? ` · ${heroDuration}` : ''}`
                      : heroDuration}
                  </span>
                  {featuredWork.recordingCount >= 2 && (
                    <span className="opus-hero-compare-note">
                      {pluralizeClassical(featuredWork.recordingCount, 'recording', 'recordings')}
                    </span>
                  )}
                </div>

                <div className="lib-hero-actions opus-hero-actions">
                  <button
                    type="button"
                    className="lib-hero-play-btn opus-hero-play-btn"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onPlayRecording(featuredRecording)}
                  >
                    <Play
                      size={14}
                      fill="currentColor"
                      style={{ marginLeft: 1 }}
                      aria-hidden="true"
                    />
                    <span>Play Work</span>
                  </button>
                  <button
                    type="button"
                    className="opus-hero-ghost-btn"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onSelectWork(featuredWork.workKey)}
                  >
                    <span>View Work</span>
                  </button>
                  {allWorks.length > 1 && (
                    <button
                      type="button"
                      className="opus-hero-rotate-btn opus-icon-dice-btn"
                      aria-label="Another work"
                      title="Another work"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleAnotherWork}
                    >
                      <Dices size={16} strokeWidth={1.7} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Editorial Periods (public-domain classical art) & Forms (softened library covers) */}
        {(populatedPeriods.length > 0 || populatedForms.length > 0) && (
          <section className="opus-editorial-strips" aria-label="Browse by period and form">
            {populatedPeriods.length > 0 && (
              <div className="opus-editorial-strip-block">
                <div className="opus-editorial-strip-head">
                  <h2 className="opus-editorial-strip-title">Periods</h2>
                </div>
                <div className="opus-editorial-card-grid" role="group" aria-label="Periods">
                  {populatedPeriods.map(({ period, label, count }) => (
                    <PeriodEditorialCard
                      key={period}
                      period={period}
                      label={label}
                      count={count}
                      onSelect={() => onBrowsePeriod(period)}
                    />
                  ))}
                </div>
              </div>
            )}

            {populatedForms.length > 0 && (
              <div className="opus-editorial-strip-block">
                <div className="opus-editorial-strip-head">
                  <h2 className="opus-editorial-strip-title">Forms</h2>
                </div>
                <div className="opus-editorial-card-grid" role="group" aria-label="Forms">
                  {populatedForms.map(({ form, label, count, sampleCoverPath }) => (
                    <FormEditorialCard
                      key={form}
                      form={form}
                      label={label}
                      count={count}
                      sampleCoverPath={sampleCoverPath}
                      cacheVersion={cacheVersion}
                      onSelect={() => onBrowseForm(form)}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Horizontal Shelf: Recently Added Albums (unique covers, no work repetition) */}
        {recentAlbums.length > 0 && (
          <OpusHorizontalShelf
            title="Recently Added Albums"
            ariaLabel="Recently Added Albums"
            itemCount={recentAlbums.length}
          >
            {recentAlbums.map((album) => (
              <div key={`recent-album-${album.id}`} className="opus-shelf-item">
                <OpusRecentAlbumCard
                  album={album}
                  cacheVersion={cacheVersion}
                  isCurrent={playingAlbumId === album.id}
                  isPlaying={isPlaying}
                  onSelect={() => {
                    if (onSelectAlbum) {
                      onSelectAlbum(album.id);
                    } else if (album.workKeys[0]) {
                      onSelectWork(album.workKeys[0]);
                    }
                  }}
                  onPlay={onPlayAlbum ? () => onPlayAlbum(album, 0) : undefined}
                />
              </div>
            ))}
          </OpusHorizontalShelf>
        )}

        {/* Editorial Spotlight: Composer in Focus */}
        {focusComposer && focusComposerWorks.length > 0 && (
          <section className="opus-composer-focus" aria-label="Composer in Focus">
            <div className="opus-composer-focus-header">
              <div className="opus-composer-focus-eyebrow-group">
                <h2 className="opus-shelf-title">Composer in Focus</h2>
                {allComposers.length > 1 && (
                  <button
                    type="button"
                    className="opus-icon-dice-btn"
                    aria-label="Another composer"
                    title="Another composer"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleRotateComposer}
                  >
                    <Dices size={15} strokeWidth={1.7} aria-hidden="true" />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="opus-inline-link-btn"
                onClick={() => onSelectComposer(focusComposer.id)}
              >
                <span>Explore repertoire</span>
                <ArrowRight size={13} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>

            <div className="opus-composer-focus-body">
              <button
                type="button"
                className="opus-composer-focus-identity"
                onClick={() => onSelectComposer(focusComposer.id)}
              >
                <ComposerPortrait
                  name={focusComposer.name}
                  deathYear={focusComposer.deathYear}
                  size="lg"
                  className="opus-composer-focus-portrait"
                />
                <div className="opus-composer-focus-copy">
                  <div className="opus-composer-focus-name">{focusComposer.name}</div>
                  <div className="opus-composer-focus-sub">
                    {[focusComposer.lifespan, formatPeriodLabel(focusComposer.period)]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  <div className="opus-composer-focus-counts">
                    {pluralizeClassical(focusComposer.workCount, 'work', 'works')} ·{' '}
                    {pluralizeClassical(focusComposer.recordingCount, 'recording', 'recordings')}
                  </div>
                </div>
              </button>

              <div className="opus-composer-focus-works" role="list" aria-label="Highlighted works">
                {focusComposerWorks.map(({ work, recording }) => (
                  <div
                    key={`focus-${work.workKey}`}
                    role="listitem"
                    className="opus-focus-work-row"
                  >
                    <button
                      type="button"
                      className="opus-row-cover-btn opus-focus-work-cover-btn"
                      aria-label={`Play ${work.title}`}
                      title={`Play ${work.title}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPlayRecording(recording)}
                    >
                      <CoverArt
                        path={recording.coverTrackPath}
                        cacheVersion={cacheVersion}
                        alt={recording.albumTitle || work.title}
                        className="opus-work-row-cover"
                        iconSize={16}
                      />
                      <span className="opus-row-cover-play" aria-hidden="true">
                        <Play size={13} fill="currentColor" style={{ marginLeft: 1 }} />
                      </span>
                    </button>
                    <button
                      type="button"
                      className="opus-focus-work-main"
                      onClick={() => onSelectWork(work.workKey)}
                    >
                      <span className="opus-focus-work-title">{work.title}</span>
                      <span className="opus-focus-work-meta">
                        {[formatFormLabel(work.form), formatWorkDuration(recording.totalDuration)]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Horizontal Shelf: By Listening Time (open borderless inline tabs) */}
        <OpusHorizontalShelf
          title="By Listening Time"
          ariaLabel="By Listening Time"
          itemCount={activeBucketItems.length}
          emptyMessage="No works in this listening time range yet."
          headerRight={
            <div
              className="opus-open-tabs"
              role="radiogroup"
              aria-label="Filter works by listening time"
            >
              {LISTENING_BUCKETS.map((opt) => {
                const active = activeBucket === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`opus-open-tab ${active ? 'is-active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setSelectedBucket(opt.value)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          }
        >
          {activeBucketItems.map(({ work, recording }) => (
            <div key={`dur-${activeBucket}-${work.workKey}`} className="opus-shelf-item">
              <OpusWorkCard
                work={work}
                recording={recording}
                cacheVersion={cacheVersion}
                isCurrent={playingWorkKey === work.workKey}
                isPlaying={isPlaying}
                onSelect={() => onSelectWork(work.workKey)}
                onPlay={() => onPlayRecording(recording)}
              />
            </div>
          ))}
        </OpusHorizontalShelf>

        {/* Horizontal Shelf: Hi-Res Masterworks (audiophile shelf, rendered only when populated) */}
        {hiResMasterworks.length > 0 && (
          <OpusHorizontalShelf
            title="Hi-Res Masterworks"
            ariaLabel="Hi-Res Masterworks"
            itemCount={hiResMasterworks.length}
          >
            {hiResMasterworks.map(({ work, recording }) => {
              const spec = formatClassicalTechSpec(
                recording.codecSummary,
                recording.bitDepth,
                recording.maxSampleRate,
              );
              return (
                <div key={`hires-${recording.id}`} className="opus-shelf-item">
                  <OpusWorkCard
                    work={work}
                    recording={recording}
                    cacheVersion={cacheVersion}
                    isCurrent={playingWorkKey === work.workKey}
                    isPlaying={isPlaying}
                    subtitleOverride={spec || formatWorkDuration(recording.totalDuration)}
                    showHiResGlyph
                    onSelect={() => onSelectWork(work.workKey)}
                    onPlay={() => onPlayRecording(recording)}
                  />
                </div>
              );
            })}
          </OpusHorizontalShelf>
        )}

        {/* Horizontal Shelf: By Scale (Chamber & Solo | Orchestral & Concertos) */}
        {hasScaleContent && (
          <OpusHorizontalShelf
            title="By Scale"
            ariaLabel="By Scale"
            itemCount={activeScaleItems.length}
            emptyMessage="No works in this ensemble scale yet."
            headerRight={
              <div className="opus-open-tabs" role="radiogroup" aria-label="Filter works by scale">
                {SCALE_BUCKETS.map((opt) => {
                  const active = activeScale === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`opus-open-tab ${active ? 'is-active' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setSelectedScale(opt.value)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            }
          >
            {activeScaleItems.map(({ work, recording }) => (
              <div key={`scale-${activeScale}-${work.workKey}`} className="opus-shelf-item">
                <OpusWorkCard
                  work={work}
                  recording={recording}
                  cacheVersion={cacheVersion}
                  isCurrent={playingWorkKey === work.workKey}
                  isPlaying={isPlaying}
                  onSelect={() => onSelectWork(work.workKey)}
                  onPlay={() => onPlayRecording(recording)}
                />
              </div>
            ))}
          </OpusHorizontalShelf>
        )}

        {/* Horizontal Shelf: Compare Interpretations (only when >= 2 recordings exist) */}
        {comparableWorks.length > 0 && (
          <OpusHorizontalShelf
            title="Compare Interpretations"
            ariaLabel="Compare Interpretations"
            itemCount={comparableWorks.length}
          >
            {comparableWorks.map((work) => {
              const primary = work.recordings[0];
              if (!primary) return null;
              const recCountLabel = pluralizeClassical(
                work.recordingCount,
                'recording',
                'recordings',
              );
              const interpreterPreview = work.recordings
                .slice(0, 2)
                .map((r) => r.conductors[0] || r.soloists[0] || r.ensembles[0] || r.year)
                .filter(Boolean)
                .join(' · ');

              return (
                <div key={`compare-${work.workKey}`} className="opus-shelf-item">
                  <OpusWorkCard
                    work={work}
                    recording={primary}
                    cacheVersion={cacheVersion}
                    isCurrent={playingWorkKey === work.workKey}
                    isPlaying={isPlaying}
                    badgeText={recCountLabel}
                    subtitleOverride={interpreterPreview || recCountLabel}
                    onSelect={() => onSelectWork(work.workKey, { compare: true })}
                    onPlay={() => onPlayRecording(primary)}
                  />
                </div>
              );
            })}
          </OpusHorizontalShelf>
        )}
      </div>
    );
  },
);

OpusExploreView.displayName = 'OpusExploreView';
