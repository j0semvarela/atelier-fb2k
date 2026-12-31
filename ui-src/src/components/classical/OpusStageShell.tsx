import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Play, RefreshCw, SlidersHorizontal, X } from 'lucide-react';
import type { Track } from '@/types/models';
import {
  CLASSICAL_FORM_LABELS,
  CLASSICAL_PERFORMER_ROLE_LABELS,
  CLASSICAL_PERIOD_LABELS,
  formatClassicalTechSpec,
  formatFormLabel,
  formatPeriodLabel,
  formatRecordingCredits,
  pluralizeClassical,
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
import { OpusComposerDetailView } from '@/components/classical/OpusComposerDetailView';
import { OpusComposersView } from '@/components/classical/OpusComposersView';
import { OpusExploreView } from '@/components/classical/OpusExploreView';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import { playAlbumTracks } from '@/services/fbActions';
import { formatDuration, trackKey } from '@/utils/format';

export interface OpusWorkFilter {
  period?: ClassicalPeriod;
  form?: ClassicalForm;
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
  navigationResetKey?: number;
}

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
    navigationResetKey = 0,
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
    const [compareMode, setCompareMode] = useState(false);
    const [workFilter, setWorkFilter] = useState<OpusWorkFilter | null>(null);
    const [selectedPerformerId, setSelectedPerformerId] = useState<string | null>(null);
    const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);

    const programmaticNavRef = useRef(false);
    const prevResetKeyRef = useRef(navigationResetKey);

    const clearDrilldownState = useCallback(() => {
      setSelectedComposerId(null);
      setSelectedWorkKey(null);
      setCompareMode(false);
      setWorkFilter(null);
      setSelectedPerformerId(null);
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

    // Reset scroll position when changing section or entering/exiting detail views
    useEffect(() => {
      if (scrollEl) {
        scrollEl.scrollTop = 0;
      }
    }, [scrollEl, effectiveSection, selectedComposerId, selectedWorkKey]);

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
        setCompareMode(false);
        setWorkFilter(null);
        setSelectedPerformerId(null);
        setSelectedAlbumId(null);
        onClearSearch?.();
        navigateToSection('composers');
      },
      [navigateToSection, onClearSearch],
    );

    const handleSelectWork = useCallback(
      (workKey: string, opts?: { compare?: boolean }) => {
        setSelectedWorkKey(workKey);
        setCompareMode(Boolean(opts?.compare));
        setSelectedComposerId(null);
        setWorkFilter(null);
        setSelectedPerformerId(null);
        setSelectedAlbumId(null);
        onClearSearch?.();
        navigateToSection('works');
      },
      [navigateToSection, onClearSearch],
    );

    const handleBrowsePeriod = useCallback(
      (period: ClassicalPeriod) => {
        setWorkFilter({ period });
        setSelectedWorkKey(null);
        setCompareMode(false);
        setSelectedComposerId(null);
        setSelectedPerformerId(null);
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
        setCompareMode(false);
        setSelectedComposerId(null);
        setSelectedPerformerId(null);
        setSelectedAlbumId(null);
        onClearSearch?.();
        navigateToSection('works');
      },
      [navigateToSection, onClearSearch],
    );

    const handleSelectPerformer = useCallback(
      (performerId: string) => {
        setSelectedPerformerId(performerId);
        setSelectedComposerId(null);
        setSelectedWorkKey(null);
        setCompareMode(false);
        setWorkFilter(null);
        setSelectedAlbumId(null);
        onClearSearch?.();
        navigateToSection('performers');
      },
      [navigateToSection, onClearSearch],
    );

    const handleSelectAlbum = useCallback(
      (albumId: string) => {
        setSelectedAlbumId(albumId);
        setSelectedComposerId(null);
        setSelectedWorkKey(null);
        setCompareMode(false);
        setWorkFilter(null);
        setSelectedPerformerId(null);
        onClearSearch?.();
        navigateToSection('albums');
      },
      [navigateToSection, onClearSearch],
    );

    const handlePlayRecording = useCallback((recording: ClassicalRecordingEntry) => {
      const tracks = recording.movements.map((m) => m.track.track);
      if (tracks.length > 0) {
        void playAlbumTracks(tracks, 0);
      }
    }, []);

    const handlePlayAlbum = useCallback((album: ClassicalAlbumEntry) => {
      const tracks = album.tracks.map((t) => t.track);
      if (tracks.length > 0) {
        void playAlbumTracks(tracks, 0);
      }
    }, []);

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

    const filteredWorksList = useMemo(() => {
      const all = Array.from(classicalIndex.byWork.values());
      if (!workFilter) return all;
      return all.filter((w) => {
        if (workFilter.period && w.period !== workFilter.period) return false;
        if (workFilter.form && w.form !== workFilter.form) return false;
        return true;
      });
    }, [classicalIndex, workFilter]);

    const performersList = useMemo(
      () => [
        ...Array.from(classicalIndex.performers.conductors.values()),
        ...Array.from(classicalIndex.performers.ensembles.values()),
        ...Array.from(classicalIndex.performers.soloists.values()),
      ],
      [classicalIndex],
    );

    const renderRecordingRow = (rec: ClassicalRecordingEntry, onRowClick?: () => void) => {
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
          {onRowClick ? (
            <button type="button" className="opus-row-main-btn" onClick={onRowClick}>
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
          ) : (
            <div className="opus-row-main">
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
            </div>
          )}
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

    const renderAlbumRow = (album: ClassicalAlbumEntry, onRowClick?: () => void) => {
      const isCurrent = playingAlbumId === album.id;
      const isHighlighted = selectedAlbumId === album.id;
      const spec = formatClassicalTechSpec(album.codecSummary, album.bitDepth, album.maxSampleRate);
      const subtitleParts = [
        album.composerNames.slice(0, 2).join(', ') || album.albumArtist,
        album.year,
        album.discCount > 1 ? `${album.discCount} discs` : '',
      ].filter(Boolean);

      return (
        <div
          key={album.id}
          className={`opus-row ${isCurrent || isHighlighted ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
        >
          <button
            type="button"
            className="opus-row-play-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePlayAlbum(album)}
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
          {onRowClick ? (
            <button type="button" className="opus-row-main-btn" onClick={onRowClick}>
              <div className="opus-row-work">{album.title}</div>
              {subtitleParts.length > 0 && (
                <div className="opus-row-sub">{subtitleParts.join(' · ')}</div>
              )}
            </button>
          ) : (
            <div className="opus-row-main">
              <div className="opus-row-work">{album.title}</div>
              {subtitleParts.length > 0 && (
                <div className="opus-row-sub">{subtitleParts.join(' · ')}</div>
              )}
            </div>
          )}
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

    const activeWorkFilterLabel = workFilter?.period
      ? `Period: ${CLASSICAL_PERIOD_LABELS[workFilter.period]}`
      : workFilter?.form
        ? `Form: ${CLASSICAL_FORM_LABELS[workFilter.form]}`
        : null;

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
                        {searchResult.recordings.map((rec) =>
                          renderRecordingRow(rec, () => handleSelectWork(rec.workKey)),
                        )}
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
                        {searchResult.performers.map((performer) => (
                          <button
                            key={performer.id}
                            type="button"
                            className="opus-row opus-row--interactive opus-row--text"
                            onClick={() => handleSelectPerformer(performer.id)}
                          >
                            <div className="opus-row-main">
                              <div className="opus-row-work">{performer.name}</div>
                              <div className="opus-row-sub">
                                {CLASSICAL_PERFORMER_ROLE_LABELS[performer.role]}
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
                        ))}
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
                        {searchResult.albums.map((album) =>
                          renderAlbumRow(album, () => handleSelectAlbum(album.id)),
                        )}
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
                isPlaying={isPlaying}
                cacheVersion={cacheVersion}
                onPlayRecording={handlePlayRecording}
                onSelectWork={handleSelectWork}
                onSelectComposer={handleSelectComposer}
                onBrowsePeriod={handleBrowsePeriod}
                onBrowseForm={handleBrowseForm}
              />
            </>
          ) : (
            <div className="opus-stage-inner">
              {isHydrating && (
                <div className="opus-hydrating-inline" role="status">
                  <RefreshCw size={12} className="spin-icon" aria-hidden="true" />
                  <span>Indexing classical metadata…</span>
                </div>
              )}

              {effectiveSection === 'composers' &&
                (selectedComposer ? (
                  <OpusComposerDetailView
                    composer={selectedComposer}
                    works={selectedComposerWorks}
                    playingWorkKey={playingWorkKey}
                    isPlaying={isPlaying}
                    cacheVersion={cacheVersion}
                    onBack={() => setSelectedComposerId(null)}
                    onSelectWork={handleSelectWork}
                    onPlayRecording={handlePlayRecording}
                  />
                ) : (
                  <OpusComposersView
                    classicalIndex={classicalIndex}
                    onSelectComposer={handleSelectComposer}
                  />
                ))}

              {effectiveSection === 'works' &&
                (selectedWork ? (
                  <div className="opus-work-focus">
                    <div className="opus-detail-nav">
                      <button
                        type="button"
                        className="opus-back-btn"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setSelectedWorkKey(null);
                          setCompareMode(false);
                        }}
                      >
                        <ArrowLeft size={14} strokeWidth={1.8} aria-hidden="true" />
                        <span>Back to Works</span>
                      </button>
                    </div>

                    <div className="opus-work-focus-head">
                      <button
                        type="button"
                        className="opus-hero-composer"
                        onClick={() => handleSelectComposer(selectedWork.composerId)}
                      >
                        {selectedWork.composerName}
                      </button>
                      <h1 className="opus-work-focus-title">{selectedWork.title}</h1>
                      <div className="opus-work-focus-meta">
                        {[
                          formatPeriodLabel(selectedWork.period),
                          formatFormLabel(selectedWork.form),
                          selectedWork.catalogNumber &&
                          !selectedWork.title.includes(selectedWork.catalogNumber)
                            ? selectedWork.catalogNumber
                            : '',
                          pluralizeClassical(
                            selectedWork.recordingCount,
                            'recording',
                            'recordings',
                          ),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>

                    <section
                      className="opus-list-section"
                      aria-label={
                        compareMode && selectedWork.recordingCount >= 2
                          ? 'Compare interpretations'
                          : 'Work recordings'
                      }
                    >
                      <div className="opus-section-heading">
                        <span>
                          {compareMode && selectedWork.recordingCount >= 2
                            ? 'Compare Interpretations'
                            : 'Recordings'}
                        </span>
                        <span className="opus-section-count">{selectedWork.recordingCount}</span>
                      </div>
                      <div className="opus-list">
                        {selectedWork.recordings.map((rec) => renderRecordingRow(rec))}
                      </div>
                    </section>
                  </div>
                ) : (
                  <div className="opus-sections-stack">
                    {activeWorkFilterLabel && (
                      <div className="opus-active-filter-bar">
                        <span className="opus-active-filter-label">{activeWorkFilterLabel}</span>
                        <button
                          type="button"
                          className="opus-clear-filter-btn"
                          onClick={() => setWorkFilter(null)}
                        >
                          <X size={12} strokeWidth={2} aria-hidden="true" />
                          <span>Clear filter</span>
                        </button>
                      </div>
                    )}

                    <section className="opus-list-section" aria-label="Works catalog">
                      <div className="opus-section-heading">
                        <span>Works</span>
                        <span className="opus-section-count">{filteredWorksList.length}</span>
                      </div>
                      <div className="opus-list">
                        {filteredWorksList.map((work) => {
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
                  </div>
                ))}

              {effectiveSection === 'performers' && (
                <section className="opus-list-section" aria-label="Performers directory">
                  <div className="opus-section-heading">
                    <span>Performers</span>
                    <span className="opus-section-count">{performersList.length}</span>
                  </div>
                  <div className="opus-list">
                    {performersList.map((performer) => (
                      <div
                        key={performer.id}
                        className={`opus-row opus-row--text ${selectedPerformerId === performer.id ? 'is-current' : ''}`}
                      >
                        <div className="opus-row-main">
                          <div className="opus-row-work">{performer.name}</div>
                          <div className="opus-row-sub">
                            {CLASSICAL_PERFORMER_ROLE_LABELS[performer.role]}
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
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {effectiveSection === 'albums' && (
                <section className="opus-list-section" aria-label="Albums & Box Sets">
                  <div className="opus-section-heading">
                    <span>Albums &amp; Box Sets</span>
                    <span className="opus-section-count">{classicalIndex.albums.length}</span>
                  </div>
                  <div className="opus-list">
                    {classicalIndex.albums.map((album) => renderAlbumRow(album))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    );
  },
);

OpusStageShell.displayName = 'OpusStageShell';
