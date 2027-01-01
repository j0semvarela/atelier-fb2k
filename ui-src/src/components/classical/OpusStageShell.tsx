import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Play, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type { Track } from '@/types/models';
import {
  CLASSICAL_PERFORMER_ROLE_LABELS,
  SHUFFLE_PAUSED_TOAST,
  formatClassicalTechSpec,
  formatRecordingCredits,
  isShuffleOrder,
  playClassicalWork,
  playClassicalWorkNext,
  pluralizeClassical,
  queueClassicalWork,
  type ClassicalAlbumDisc,
  type ClassicalAlbumEntry,
  type ClassicalForm,
  type ClassicalLibraryIndex,
  type ClassicalPeriod,
  type ClassicalRecordingEntry,
  type ClassicalSearchResult,
  type ClassicalSection,
  type ClassicalWorkEntry,
} from '@/classical';
import { CoverArt } from '@/components/CoverArt';
import { ComposerPortrait } from '@/components/classical/ComposerPortrait';
import { OpusAlbumDetailView } from '@/components/classical/OpusAlbumDetailView';
import { OpusAlbumsView } from '@/components/classical/OpusAlbumsView';
import { OpusComposerDetailView } from '@/components/classical/OpusComposerDetailView';
import { OpusComposersView } from '@/components/classical/OpusComposersView';
import { OpusExploreView } from '@/components/classical/OpusExploreView';
import { OpusWorkDetailView } from '@/components/classical/OpusWorkDetailView';
import { OpusWorksView, type OpusWorkFilter } from '@/components/classical/OpusWorksView';
import type { HeroAmbientSnapshot } from '@/components/library/LibraryHeroStage';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import {
  getPlaybackOrder,
  playAlbumTracks,
  queueTracks,
  setPlaybackOrder,
} from '@/services/fbActions';
import { formatDuration, trackKey } from '@/utils/format';

export type { OpusWorkFilter };

export type OpusSidebarNavTarget =
  | { kind: 'composer'; composerId: string; nonce: number }
  | { kind: 'album'; albumId: string; nonce: number }
  | { kind: 'period'; period: ClassicalPeriod; nonce: number }
  | { kind: 'form'; form: ClassicalForm; nonce: number };

export interface OpusActiveSelection {
  composerId: string | null;
  albumId: string | null;
  period: ClassicalPeriod | null;
  form: ClassicalForm | null;
}

export interface OpusStageShellProps {
  classicalIndex: ClassicalLibraryIndex;
  activeSection: ClassicalSection;
  searchQuery: string;
  searchResult: ClassicalSearchResult | null;
  isHydrating: boolean;
  currentTrack: Track | null;
  isPlaying: boolean;
  cacheVersion: number;
  onOpenOpusSettings: () => void;
  onNavigateSection?: (section: ClassicalSection) => void;
  onClearSearch?: () => void;
  onTagsUpdated?: (trackKeys?: readonly string[]) => void;
  onToast?: (msg: string) => void;
  navigationResetKey?: number;
  externalNavTarget?: OpusSidebarNavTarget | null;
  onActiveSelectionChange?: (selection: OpusActiveSelection) => void;
  heroAmbientStageRef?: React.RefObject<HTMLDivElement | null>;
  isHeroAmbientMounted?: boolean;
  onHeroAmbientChange?: (ambient: HeroAmbientSnapshot | null) => void;
}

type WorkOriginRef = { kind: 'composer'; id: string } | { kind: 'album'; id: string };

export const OpusStageShell: React.FC<OpusStageShellProps> = React.memo(
  ({
    classicalIndex,
    activeSection,
    searchQuery,
    searchResult,
    isHydrating,
    currentTrack,
    isPlaying,
    cacheVersion,
    onOpenOpusSettings,
    onNavigateSection,
    onClearSearch,
    onTagsUpdated,
    onToast,
    navigationResetKey = 0,
    externalNavTarget = null,
    onActiveSelectionChange,
    heroAmbientStageRef,
    isHeroAmbientMounted = false,
    onHeroAmbientChange,
  }) => {
    const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
    useSmoothWheelScroll(scrollEl);

    // Support both controlled section navigation (from App) and standalone uncontrolled usage
    const [localSection, setLocalSection] = useState<ClassicalSection>(activeSection);
    useEffect(() => {
      setLocalSection(activeSection);
    }, [activeSection]);
    const effectiveSection = onNavigateSection ? activeSection : localSection;

    const [selectedComposerId, setSelectedComposerId] = useState<string | null>(null);
    const [selectedWorkKey, setSelectedWorkKey] = useState<string | null>(null);
    const [workOrigin, setWorkOrigin] = useState<WorkOriginRef | null>(null);
    const [compareMode, setCompareMode] = useState(false);
    const [workFilter, setWorkFilter] = useState<OpusWorkFilter | null>(null);
    const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);

    const programmaticNavRef = useRef(false);
    const prevResetKeyRef = useRef(navigationResetKey);
    const lastExternalNonceRef = useRef<number | null>(null);

    const clearDrilldownState = useCallback(() => {
      setSelectedComposerId(null);
      setSelectedWorkKey(null);
      setWorkOrigin(null);
      setCompareMode(false);
      setWorkFilter(null);
      setSelectedAlbumId(null);
    }, []);

    // External section changes (e.g., clicking a Sidebar item) reset drill-down sub-views
    useEffect(() => {
      if (programmaticNavRef.current) {
        programmaticNavRef.current = false;
        return;
      }
      clearDrilldownState();
    }, [effectiveSection, clearDrilldownState]);

    // Re-clicking the active Sidebar section resets drill-down to section root
    useEffect(() => {
      if (prevResetKeyRef.current === navigationResetKey) return;
      prevResetKeyRef.current = navigationResetKey;
      clearDrilldownState();
    }, [navigationResetKey, clearDrilldownState]);

    // Handle direct jump targets triggered from the live Opus sidebar index
    useEffect(() => {
      if (!externalNavTarget || externalNavTarget.nonce === lastExternalNonceRef.current) return;
      lastExternalNonceRef.current = externalNavTarget.nonce;
      programmaticNavRef.current = true;
      if (externalNavTarget.kind === 'composer') {
        setSelectedComposerId(externalNavTarget.composerId);
        setSelectedWorkKey(null);
        setWorkOrigin(null);
        setCompareMode(false);
        setWorkFilter(null);
        setSelectedAlbumId(null);
      } else if (externalNavTarget.kind === 'album') {
        setSelectedAlbumId(externalNavTarget.albumId);
        setSelectedComposerId(null);
        setSelectedWorkKey(null);
        setWorkOrigin(null);
        setCompareMode(false);
        setWorkFilter(null);
      } else if (externalNavTarget.kind === 'period') {
        setWorkFilter({ period: externalNavTarget.period });
        setSelectedComposerId(null);
        setSelectedWorkKey(null);
        setWorkOrigin(null);
        setCompareMode(false);
        setSelectedAlbumId(null);
      } else if (externalNavTarget.kind === 'form') {
        setWorkFilter({ form: externalNavTarget.form });
        setSelectedComposerId(null);
        setSelectedWorkKey(null);
        setWorkOrigin(null);
        setCompareMode(false);
        setSelectedAlbumId(null);
      }
    }, [externalNavTarget]);

    // Report active drilldown/filter selection back to Sidebar live index
    useEffect(() => {
      onActiveSelectionChange?.({
        composerId: effectiveSection === 'composers' ? selectedComposerId : null,
        albumId: effectiveSection === 'albums' ? selectedAlbumId : null,
        period: effectiveSection === 'works' ? (workFilter?.period ?? null) : null,
        form: effectiveSection === 'works' ? (workFilter?.form ?? null) : null,
      });
    }, [
      onActiveSelectionChange,
      effectiveSection,
      selectedComposerId,
      selectedAlbumId,
      workFilter,
    ]);

    // Reset scroll position when changing section or entering/exiting detail views
    useEffect(() => {
      if (scrollEl) {
        scrollEl.scrollTop = 0;
      }
    }, [scrollEl, effectiveSection, selectedComposerId, selectedWorkKey, selectedAlbumId]);

    const navigateToSection = useCallback(
      (target: ClassicalSection) => {
        if (target !== effectiveSection) {
          programmaticNavRef.current = true;
        }
        if (onNavigateSection) {
          onNavigateSection(target);
        } else {
          setLocalSection(target);
        }
      },
      [effectiveSection, onNavigateSection],
    );

    const handleSelectComposer = useCallback(
      (composerId: string) => {
        setSelectedComposerId(composerId);
        setSelectedWorkKey(null);
        setWorkOrigin(null);
        setCompareMode(false);
        setWorkFilter(null);
        setSelectedAlbumId(null);
        onClearSearch?.();
        navigateToSection('composers');
      },
      [navigateToSection, onClearSearch],
    );

    const handleSelectWork = useCallback(
      (
        workKey: string,
        opts?: {
          compare?: boolean;
          origin?: WorkOriginRef;
        },
      ) => {
        setSelectedWorkKey(workKey);
        setWorkOrigin(opts?.origin ?? null);
        setCompareMode(Boolean(opts?.compare));
        setSelectedComposerId(null);
        setSelectedAlbumId(null);
        onClearSearch?.();
        navigateToSection('works');
      },
      [navigateToSection, onClearSearch],
    );

    const handleBackFromWork = useCallback(() => {
      const origin = workOrigin;
      setSelectedWorkKey(null);
      setWorkOrigin(null);
      setCompareMode(false);
      if (origin?.kind === 'composer' && classicalIndex.byComposer.has(origin.id)) {
        setSelectedComposerId(origin.id);
        navigateToSection('composers');
      } else if (origin?.kind === 'album' && classicalIndex.albumsById.has(origin.id)) {
        setSelectedAlbumId(origin.id);
        navigateToSection('albums');
      }
    }, [workOrigin, classicalIndex, navigateToSection]);

    const handleBrowsePeriod = useCallback(
      (period: ClassicalPeriod) => {
        setWorkFilter({ period });
        setSelectedWorkKey(null);
        setWorkOrigin(null);
        setCompareMode(false);
        setSelectedComposerId(null);
        setSelectedAlbumId(null);
        onClearSearch?.();
        navigateToSection('works');
      },
      [navigateToSection, onClearSearch],
    );

    const handleBrowseForm = useCallback(
      (form: ClassicalForm) => {
        setWorkFilter({ form });
        setSelectedWorkKey(null);
        setWorkOrigin(null);
        setCompareMode(false);
        setSelectedComposerId(null);
        setSelectedAlbumId(null);
        onClearSearch?.();
        navigateToSection('works');
      },
      [navigateToSection, onClearSearch],
    );

    const handleSelectAlbum = useCallback(
      (albumId: string) => {
        setSelectedAlbumId(albumId);
        setSelectedComposerId(null);
        setSelectedWorkKey(null);
        setWorkOrigin(null);
        setCompareMode(false);
        setWorkFilter(null);
        onClearSearch?.();
        navigateToSection('albums');
      },
      [navigateToSection, onClearSearch],
    );

    const handlePlayRecording = useCallback(
      (recording: ClassicalRecordingEntry, startMovementIndex = 0) => {
        void playClassicalWork(recording, startMovementIndex).then((res) => {
          if (res.ok && res.shuffleDisabled) {
            onToast?.(SHUFFLE_PAUSED_TOAST);
          }
        });
      },
      [onToast],
    );

    const handlePlayComposerAll = useCallback(
      (composerWorks: readonly ClassicalWorkEntry[]) => {
        const seen = new Set<string>();
        const orderedTracks: Track[] = [];
        for (let i = 0; i < composerWorks.length; i++) {
          const primary = composerWorks[i].recordings[0];
          if (!primary) continue;
          for (let m = 0; m < primary.movements.length; m++) {
            const mov = primary.movements[m];
            if (seen.has(mov.trackKey)) continue;
            seen.add(mov.trackKey);
            orderedTracks.push(mov.track.track);
          }
        }
        if (orderedTracks.length === 0) return;

        void (async () => {
          let shuffleDisabled = false;
          const currentOrder = await getPlaybackOrder();
          if (currentOrder && isShuffleOrder(currentOrder)) {
            shuffleDisabled = await setPlaybackOrder('default');
          }
          const ok = await playAlbumTracks(orderedTracks, 0);
          if (ok && shuffleDisabled) {
            onToast?.(SHUFFLE_PAUSED_TOAST);
          }
        })();
      },
      [onToast],
    );

    const handlePlayRecordingNext = useCallback(
      (recording: ClassicalRecordingEntry) => {
        void playClassicalWorkNext(recording).then((ok) => {
          if (ok) {
            onToast?.(`Playing “${recording.workTitle}” next`);
          }
        });
      },
      [onToast],
    );

    const handleQueueRecording = useCallback(
      (recording: ClassicalRecordingEntry) => {
        void queueClassicalWork(recording).then((ok) => {
          if (ok) {
            onToast?.(`Added “${recording.workTitle}” to queue`);
          }
        });
      },
      [onToast],
    );

    const handlePlayAlbum = useCallback((album: ClassicalAlbumEntry, startIndex = 0) => {
      const tracks = album.tracks.map((t) => t.track);
      if (tracks.length > 0) {
        const clampedIndex = Math.max(0, Math.min(startIndex, tracks.length - 1));
        void playAlbumTracks(tracks, clampedIndex);
      }
    }, []);

    const handlePlayDisc = useCallback((disc: ClassicalAlbumDisc) => {
      const tracks = disc.tracks.map((t) => t.track);
      if (tracks.length > 0) {
        void playAlbumTracks(tracks, 0);
      }
    }, []);

    const handleQueueAlbum = useCallback(
      (album: ClassicalAlbumEntry) => {
        const tracks = album.tracks.map((t) => t.track);
        if (tracks.length === 0) return;
        void queueTracks(tracks).then((ok) => {
          if (ok) {
            onToast?.(`Added “${album.title}” to queue`);
          }
        });
      },
      [onToast],
    );

    const trimmedQuery = searchQuery.trim();
    const currentKey = currentTrack ? trackKey(currentTrack) : null;
    const currentLookup = currentKey ? classicalIndex.byTrackKey.get(currentKey) : undefined;
    const playingWorkKey = currentLookup?.workKey ?? null;
    const playingRecordingId = currentLookup?.recordingId ?? null;
    const playingAlbumId = currentLookup
      ? (classicalIndex.recordingsById.get(currentLookup.recordingId)?.albumId ?? null)
      : null;

    const selectedComposer = selectedComposerId
      ? (classicalIndex.byComposer.get(selectedComposerId) ?? null)
      : null;

    const selectedComposerWorks = useMemo<ClassicalWorkEntry[]>(() => {
      if (!selectedComposer) return [];
      const out: ClassicalWorkEntry[] = [];
      for (let i = 0; i < selectedComposer.workIds.length; i++) {
        const w = classicalIndex.byWork.get(selectedComposer.workIds[i]);
        if (w) out.push(w);
      }
      return out;
    }, [selectedComposer, classicalIndex]);

    const selectedWork = selectedWorkKey
      ? (classicalIndex.byWork.get(selectedWorkKey) ?? null)
      : null;

    const selectedAlbum = selectedAlbumId
      ? (classicalIndex.albumsById.get(selectedAlbumId) ?? null)
      : null;

    const workBackLabel = useMemo(() => {
      if (workOrigin?.kind === 'composer') {
        const comp = classicalIndex.byComposer.get(workOrigin.id);
        if (comp) return `Back to ${comp.name}`;
      }
      if (workOrigin?.kind === 'album') {
        const alb = classicalIndex.albumsById.get(workOrigin.id);
        if (alb) return `Back to ${alb.title}`;
      }
      return 'Back to Works';
    }, [workOrigin, classicalIndex]);

    const renderSearchRecordingRow = (rec: ClassicalRecordingEntry) => {
      const isCurrent = playingRecordingId === rec.id;
      const credits = formatRecordingCredits(rec);
      const spec = formatClassicalTechSpec(rec.codecSummary, rec.bitDepth, rec.maxSampleRate);
      return (
        <div
          key={rec.id}
          className={`opus-row ${isCurrent ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
        >
          <button
            type="button"
            className="opus-row-play-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePlayRecording(rec)}
            aria-label={`Play ${rec.workTitle}`}
            title={`Play ${rec.workTitle}`}
          >
            <Play size={13} fill="currentColor" strokeWidth={1.8} aria-hidden="true" />
          </button>
          <CoverArt
            path={rec.coverTrackPath}
            cacheVersion={cacheVersion}
            alt={rec.albumTitle || rec.workTitle}
            className="opus-row-cover"
            iconSize={15}
          />
          <button
            type="button"
            className="opus-row-main-btn"
            onClick={() => handleSelectWork(rec.workKey)}
          >
            <div className="opus-row-composer">{rec.composerName}</div>
            <div className="opus-row-work">
              {rec.workTitle}
              {rec.catalogNumber && !rec.workTitle.includes(rec.catalogNumber) && (
                <span className="opus-row-catalog"> · {rec.catalogNumber}</span>
              )}
            </div>
            {(credits || rec.albumTitle) && (
              <div className="opus-row-sub">
                {credits || rec.albumTitle}
                {rec.year ? ` · ${rec.year}` : ''}
              </div>
            )}
          </button>
          <div className="opus-row-tech">
            {spec && <span className="opus-tech-meta">{spec}</span>}
            <span className="opus-tech-dur">
              {rec.trackCount > 1 ? `${rec.trackCount} mov. · ` : ''}
              {formatDuration(rec.totalDuration)}
            </span>
          </div>
        </div>
      );
    };

    const renderSearchAlbumRow = (album: ClassicalAlbumEntry) => {
      const isCurrent = playingAlbumId === album.id;
      const spec = formatClassicalTechSpec(album.codecSummary, album.bitDepth, album.maxSampleRate);
      const subtitleParts = [
        album.composerNames.slice(0, 2).join(', ') || album.albumArtist,
        album.year,
        album.discCount > 1 ? `${album.discCount} discs` : '',
      ].filter(Boolean);

      return (
        <div
          key={album.id}
          className={`opus-row ${isCurrent ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
        >
          <button
            type="button"
            className="opus-row-play-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePlayAlbum(album, 0)}
            aria-label={`Play album ${album.title}`}
            title={`Play ${album.title}`}
          >
            <Play size={13} fill="currentColor" strokeWidth={1.8} aria-hidden="true" />
          </button>
          <CoverArt
            path={album.coverTrackPath}
            cacheVersion={cacheVersion}
            alt={album.title}
            className="opus-row-cover"
            iconSize={15}
          />
          <button
            type="button"
            className="opus-row-main-btn"
            onClick={() => handleSelectAlbum(album.id)}
          >
            <div className="opus-row-work">{album.title}</div>
            {subtitleParts.length > 0 && (
              <div className="opus-row-sub">{subtitleParts.join(' · ')}</div>
            )}
          </button>
          <div className="opus-row-tech">
            {spec && <span className="opus-tech-meta">{spec}</span>}
            <span className="opus-tech-dur">
              {pluralizeClassical(album.trackCount, 'track', 'tracks')} ·{' '}
              {formatDuration(album.totalDuration)}
            </span>
          </div>
        </div>
      );
    };

    const isEmpty = classicalIndex.trackCount === 0;
    const isSearching = Boolean(!isEmpty && trimmedQuery && searchResult);
    const isExploreHome = !isEmpty && !isSearching && effectiveSection === 'explore';
    const isComposerDetailOpen = Boolean(
      !isEmpty && !isSearching && effectiveSection === 'composers' && selectedComposer,
    );
    const isWorkDetailOpen = Boolean(
      !isEmpty && !isSearching && effectiveSection === 'works' && selectedWork,
    );
    const isAlbumDetailOpen = Boolean(
      !isEmpty && !isSearching && effectiveSection === 'albums' && selectedAlbum,
    );
    const isAlbumsGridOpen = Boolean(
      !isEmpty && !isSearching && effectiveSection === 'albums' && !selectedAlbum,
    );
    const hasHeroAmbientView =
      isExploreHome || isComposerDetailOpen || isWorkDetailOpen || isAlbumDetailOpen;

    useEffect(() => {
      if (!onHeroAmbientChange) return;
      if (!hasHeroAmbientView) {
        onHeroAmbientChange(null);
      }
    }, [onHeroAmbientChange, hasHeroAmbientView]);

    const applyHeroAmbientScroll = useCallback(
      (scrollTop: number) => {
        const stageEl = heroAmbientStageRef?.current;
        if (!stageEl) return;
        const range = 360;
        const clampedY = Math.min(Math.max(0, scrollTop), range);
        const nextOpacity = Math.max(0, 1 - clampedY / range);
        stageEl.style.transform = `translate3d(0, ${-clampedY}px, 0)`;
        stageEl.style.opacity = nextOpacity.toFixed(3);
      },
      [heroAmbientStageRef],
    );

    const heroAmbientRafRef = useRef(0);
    const cancelHeroAmbientRaf = useCallback(() => {
      if (heroAmbientRafRef.current !== 0) {
        cancelAnimationFrame(heroAmbientRafRef.current);
        heroAmbientRafRef.current = 0;
      }
    }, []);

    useLayoutEffect(() => {
      if (!scrollEl || !hasHeroAmbientView || !isHeroAmbientMounted) return;
      cancelHeroAmbientRaf();
      applyHeroAmbientScroll(scrollEl.scrollTop);
    }, [
      scrollEl,
      hasHeroAmbientView,
      isHeroAmbientMounted,
      applyHeroAmbientScroll,
      cancelHeroAmbientRaf,
    ]);

    useEffect(() => {
      if (!scrollEl || !heroAmbientStageRef || !hasHeroAmbientView) return;
      const targetEl = scrollEl;
      const onScroll = () => {
        if (heroAmbientRafRef.current !== 0) return;
        heroAmbientRafRef.current = requestAnimationFrame(() => {
          heroAmbientRafRef.current = 0;
          applyHeroAmbientScroll(targetEl.scrollTop);
        });
      };
      targetEl.addEventListener('scroll', onScroll, { passive: true });
      return () => {
        targetEl.removeEventListener('scroll', onScroll);
        cancelHeroAmbientRaf();
      };
    }, [
      scrollEl,
      heroAmbientStageRef,
      hasHeroAmbientView,
      applyHeroAmbientScroll,
      cancelHeroAmbientRaf,
    ]);

    return (
      <div className="opus-stage" data-opus-section={effectiveSection}>
        <div ref={setScrollEl} className="opus-stage-scroll">
          {isEmpty ? (
            <div className="opus-stage-inner">
              <div className="empty-state opus-empty-state">
                {isHydrating ? (
                  <>
                    <RefreshCw size={24} className="spin-icon muted-icon" aria-hidden="true" />
                    <h2 className="opus-empty-title">Indexing classical library…</h2>
                    <p>Reading composer, work, and movement tags from foobar2000.</p>
                  </>
                ) : (
                  <>
                    <h2 className="opus-empty-title">Your Opus library is empty</h2>
                    <p>
                      Assign your classical music folders or adjust included genres to separate your
                      classical repertoire without duplicating your foobar2000 library.
                    </p>
                    <div className="empty-actions">
                      <button
                        type="button"
                        className="btn-secondary opus-empty-btn"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onOpenOpusSettings}
                      >
                        <SlidersHorizontal size={14} strokeWidth={1.8} aria-hidden="true" />
                        <span>Open Opus Settings</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ) : isSearching && searchResult ? (
            <div className="opus-stage-inner">
              <div className="opus-search-bar-summary">
                <span className="opus-search-query-heading">Results for “{trimmedQuery}”</span>
                <span className="opus-search-match-count">
                  {pluralizeClassical(searchResult.totalMatches, 'match', 'matches')}
                </span>
              </div>

              {searchResult.totalMatches === 0 ? (
                <div className="empty-state compact opus-empty-state">
                  <h2 className="opus-empty-title">No matches</h2>
                  <p>No composers, works, performers, or recordings found for “{trimmedQuery}”.</p>
                </div>
              ) : (
                <div className="opus-sections-stack">
                  {searchResult.composers.length > 0 && (
                    <section className="opus-list-section" aria-label="Matching composers">
                      <div className="opus-section-heading">
                        <span>Composers</span>
                        <span className="opus-section-count">{searchResult.composers.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.composers.map((composer) => (
                          <button
                            key={composer.id}
                            type="button"
                            className="opus-row opus-row--interactive opus-row--text"
                            onClick={() => handleSelectComposer(composer.id)}
                          >
                            <ComposerPortrait
                              name={composer.name}
                              deathYear={composer.deathYear}
                              size="sm"
                            />
                            <div className="opus-row-main">
                              <div className="opus-row-work">{composer.name}</div>
                              {composer.lifespan && (
                                <div className="opus-row-sub">{composer.lifespan}</div>
                              )}
                            </div>
                            <div className="opus-row-tech">
                              <span className="opus-tech-dur">
                                {pluralizeClassical(composer.workCount, 'work', 'works')} ·{' '}
                                {pluralizeClassical(
                                  composer.recordingCount,
                                  'recording',
                                  'recordings',
                                )}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {searchResult.works.length > 0 && (
                    <section className="opus-list-section" aria-label="Matching works">
                      <div className="opus-section-heading">
                        <span>Works</span>
                        <span className="opus-section-count">{searchResult.works.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.works.map((work) => {
                          const firstRec = work.recordings[0];
                          return (
                            <div key={work.workKey} className="opus-row opus-row--text">
                              {firstRec && (
                                <button
                                  type="button"
                                  className="opus-row-play-btn"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => handlePlayRecording(firstRec)}
                                  aria-label={`Play ${work.title}`}
                                >
                                  <Play
                                    size={13}
                                    fill="currentColor"
                                    strokeWidth={1.8}
                                    aria-hidden="true"
                                  />
                                </button>
                              )}
                              <button
                                type="button"
                                className="opus-row-main-btn"
                                onClick={() => handleSelectWork(work.workKey)}
                              >
                                <div className="opus-row-composer">{work.composerName}</div>
                                <div className="opus-row-work">{work.title}</div>
                              </button>
                              <div className="opus-row-tech">
                                <span className="opus-tech-dur">
                                  {pluralizeClassical(
                                    work.recordingCount,
                                    'recording',
                                    'recordings',
                                  )}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {searchResult.recordings.length > 0 && (
                    <section className="opus-list-section" aria-label="Matching recordings">
                      <div className="opus-section-heading">
                        <span>Recordings</span>
                        <span className="opus-section-count">{searchResult.recordings.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.recordings.map((rec) => renderSearchRecordingRow(rec))}
                      </div>
                    </section>
                  )}

                  {searchResult.performers.length > 0 && (
                    <section className="opus-list-section" aria-label="Matching performers">
                      <div className="opus-section-heading">
                        <span>Performers</span>
                        <span className="opus-section-count">{searchResult.performers.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.performers.map((performer) => {
                          const firstRec = performer.recordingIds[0]
                            ? classicalIndex.recordingsById.get(performer.recordingIds[0])
                            : undefined;
                          return (
                            <button
                              key={`${performer.role}:${performer.id}`}
                              type="button"
                              className="opus-row opus-row--interactive opus-row--text"
                              onClick={() => {
                                if (firstRec) {
                                  handleSelectWork(firstRec.workKey);
                                }
                              }}
                            >
                              <div className="opus-row-main">
                                <div className="opus-row-work">{performer.name}</div>
                                <div className="opus-row-sub">
                                  {performer.instrumentLabel ||
                                    CLASSICAL_PERFORMER_ROLE_LABELS[performer.role]}
                                </div>
                              </div>
                              <div className="opus-row-tech">
                                <span className="opus-tech-dur">
                                  {pluralizeClassical(
                                    performer.recordingCount,
                                    'recording',
                                    'recordings',
                                  )}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {searchResult.albums.length > 0 && (
                    <section className="opus-list-section" aria-label="Matching albums">
                      <div className="opus-section-heading">
                        <span>Albums</span>
                        <span className="opus-section-count">{searchResult.albums.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.albums.map((album) => renderSearchAlbumRow(album))}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </div>
          ) : isExploreHome ? (
            <>
              {isHydrating && (
                <div className="opus-hydrating-strip" role="status">
                  <RefreshCw size={12} className="spin-icon" aria-hidden="true" />
                  <span>Indexing classical metadata…</span>
                </div>
              )}
              <OpusExploreView
                classicalIndex={classicalIndex}
                playingWorkKey={playingWorkKey}
                playingRecordingId={playingRecordingId}
                playingAlbumId={playingAlbumId}
                isPlaying={isPlaying}
                cacheVersion={cacheVersion}
                onPlayRecording={handlePlayRecording}
                onPlayAlbum={handlePlayAlbum}
                onSelectWork={handleSelectWork}
                onSelectComposer={handleSelectComposer}
                onSelectAlbum={handleSelectAlbum}
                onBrowsePeriod={handleBrowsePeriod}
                onBrowseForm={handleBrowseForm}
                onHeroAmbientChange={onHeroAmbientChange}
              />
            </>
          ) : isComposerDetailOpen && selectedComposer ? (
            <>
              {isHydrating && (
                <div className="opus-hydrating-strip" role="status">
                  <RefreshCw size={12} className="spin-icon" aria-hidden="true" />
                  <span>Indexing classical metadata…</span>
                </div>
              )}
              <OpusComposerDetailView
                composer={selectedComposer}
                works={selectedComposerWorks}
                classicalIndex={classicalIndex}
                playingWorkKey={playingWorkKey}
                isPlaying={isPlaying}
                cacheVersion={cacheVersion}
                onBack={() => setSelectedComposerId(null)}
                onSelectWork={(workKey, opts) =>
                  handleSelectWork(workKey, {
                    ...opts,
                    origin: { kind: 'composer', id: selectedComposer.id },
                  })
                }
                onSelectAlbum={handleSelectAlbum}
                onPlayRecording={handlePlayRecording}
                onPlayAll={handlePlayComposerAll}
                onHeroAmbientChange={onHeroAmbientChange}
              />
            </>
          ) : isWorkDetailOpen && selectedWork ? (
            <>
              {isHydrating && (
                <div className="opus-hydrating-strip" role="status">
                  <RefreshCw size={12} className="spin-icon" aria-hidden="true" />
                  <span>Indexing classical metadata…</span>
                </div>
              )}
              <OpusWorkDetailView
                work={selectedWork}
                compareMode={compareMode}
                backLabel={workBackLabel}
                currentTrackKey={currentKey}
                playingRecordingId={playingRecordingId}
                isPlaying={isPlaying}
                cacheVersion={cacheVersion}
                onBack={handleBackFromWork}
                onSelectComposer={handleSelectComposer}
                onPlayRecording={handlePlayRecording}
                onPlayNext={handlePlayRecordingNext}
                onQueueRecording={handleQueueRecording}
                onToast={onToast}
                onHeroAmbientChange={onHeroAmbientChange}
              />
            </>
          ) : isAlbumDetailOpen && selectedAlbum ? (
            <>
              {isHydrating && (
                <div className="opus-hydrating-strip" role="status">
                  <RefreshCw size={12} className="spin-icon" aria-hidden="true" />
                  <span>Indexing classical metadata…</span>
                </div>
              )}
              <OpusAlbumDetailView
                album={selectedAlbum}
                currentTrackKey={currentKey}
                isPlaying={isPlaying}
                cacheVersion={cacheVersion}
                onBack={() => setSelectedAlbumId(null)}
                onPlayAlbum={handlePlayAlbum}
                onPlayDisc={handlePlayDisc}
                onQueueAlbum={handleQueueAlbum}
                onSelectComposer={handleSelectComposer}
                onSelectWork={(workKey) =>
                  handleSelectWork(workKey, {
                    origin: { kind: 'album', id: selectedAlbum.id },
                  })
                }
                onTagsUpdated={onTagsUpdated}
                onToast={onToast}
                onHeroAmbientChange={onHeroAmbientChange}
              />
            </>
          ) : isAlbumsGridOpen ? (
            <div className="opus-stage-inner opus-stage-inner--wide">
              {isHydrating && (
                <div className="opus-hydrating-inline" role="status">
                  <RefreshCw size={12} className="spin-icon" aria-hidden="true" />
                  <span>Indexing classical metadata…</span>
                </div>
              )}
              <OpusAlbumsView
                classicalIndex={classicalIndex}
                playingAlbumId={playingAlbumId}
                isPlaying={isPlaying}
                cacheVersion={cacheVersion}
                onSelectAlbum={handleSelectAlbum}
                onPlayAlbum={handlePlayAlbum}
              />
            </div>
          ) : (
            <div className="opus-stage-inner">
              {isHydrating && (
                <div className="opus-hydrating-inline" role="status">
                  <RefreshCw size={12} className="spin-icon" aria-hidden="true" />
                  <span>Indexing classical metadata…</span>
                </div>
              )}

              {effectiveSection === 'composers' && !selectedComposer && (
                <OpusComposersView
                  classicalIndex={classicalIndex}
                  onSelectComposer={handleSelectComposer}
                />
              )}

              {effectiveSection === 'works' && (
                <OpusWorksView
                  classicalIndex={classicalIndex}
                  filter={workFilter}
                  onFilterChange={setWorkFilter}
                  playingWorkKey={playingWorkKey}
                  isPlaying={isPlaying}
                  cacheVersion={cacheVersion}
                  onSelectWork={handleSelectWork}
                  onSelectComposer={handleSelectComposer}
                  onPlayRecording={handlePlayRecording}
                />
              )}
            </div>
          )}
        </div>
      </div>
    );
  },
);
