import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Layers, ListPlus, Play } from 'lucide-react';
import type { DynamicPalette } from '@/types/models';
import type {
  ClassicalAlbumDisc,
  ClassicalAlbumEntry,
  NormalizedClassicalTrack,
} from '@/classical/types';
import { formatClassicalTechSpec, pluralizeClassical } from '@/classical/labels';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { BookletButton } from '@/components/classical/BookletButton';
import type { HeroAmbientSnapshot } from '@/components/library/LibraryHeroStage';
import { useArtwork } from '@/hooks/useArtwork';
import { artworkCache } from '@/services/artworkCache';
import {
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
} from '@/utils/colorExtract';
import { formatDuration, formatLongDuration, formatTotalDuration } from '@/utils/format';

const GroupAsWorkModal = lazy(() =>
  import('@/components/classical/GroupAsWorkModal').then((m) => ({
    default: m.GroupAsWorkModal,
  })),
);

export interface OpusAlbumDetailViewProps {
  album: ClassicalAlbumEntry;
  currentTrackKey: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onBack: () => void;
  onPlayAlbum: (album: ClassicalAlbumEntry, startIndex?: number) => void;
  onPlayDisc: (disc: ClassicalAlbumDisc) => void;
  onQueueAlbum: (album: ClassicalAlbumEntry) => void;
  onSelectComposer?: (composerId: string) => void;
  onSelectWork?: (workKey: string) => void;
  onTagsUpdated?: (trackKeys?: readonly string[]) => void;
  onToast?: (msg: string) => void;
  onHeroAmbientChange?: (ambient: HeroAmbientSnapshot | null) => void;
}

interface IndexedAlbumTrack {
  item: NormalizedClassicalTrack;
  flatIndex: number;
}

interface DiscWorkRun {
  workKey: string;
  workTitle: string;
  composerId: string;
  composerName: string;
  catalogNumber: string;
  grouped: boolean;
  entries: IndexedAlbumTrack[];
}

function buildAlbumPaletteKey(
  album: Pick<ClassicalAlbumEntry, 'coverTrackPath' | 'coverTrackSubsong'>,
): string {
  const path = album.coverTrackPath;
  if (!path) return '';
  if (/\|subsong:\d+$/i.test(path)) return path;
  return album.coverTrackSubsong > 0 ? `${path}|subsong:${album.coverTrackSubsong}` : path;
}

function buildAlbumHeroBackdrop(palette: DynamicPalette): string {
  return [
    `radial-gradient(ellipse 74% 88% at 18% 30%, ${palette.glow1} 0%, transparent 68%)`,
    `radial-gradient(ellipse 68% 76% at 78% 18%, ${palette.glow2} 0%, transparent 64%)`,
    `radial-gradient(ellipse 60% 70% at 48% 68%, ${palette.glow3} 0%, transparent 72%)`,
    `linear-gradient(180deg, ${palette.canvasTop} 0%, ${palette.canvasMid} 52%, transparent 100%)`,
  ].join(', ');
}

function formatDiscDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return formatDuration(seconds);
  return formatTotalDuration(seconds);
}

function computeInitialExpandedDiscs(
  album: ClassicalAlbumEntry,
  currentTrackKey: string | null,
): Set<number> {
  if (!album.collapseDiscsByDefault) {
    return new Set(album.discs.map((d) => d.discNumber));
  }
  if (currentTrackKey) {
    for (let i = 0; i < album.discs.length; i++) {
      const disc = album.discs[i];
      if (disc.tracks.some((t) => t.trackKey === currentTrackKey)) {
        return new Set([disc.discNumber]);
      }
    }
  }
  const firstDisc = album.discs[0];
  return firstDisc ? new Set([firstDisc.discNumber]) : new Set();
}

function groupDiscTrackRuns(entries: readonly IndexedAlbumTrack[]): DiscWorkRun[] {
  const runs: DiscWorkRun[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const { workKey, workTitle, composerId, composerName, catalogNumber } = entry.item;
    const prev = runs[runs.length - 1];
    if (prev && prev.workKey === workKey) {
      prev.entries.push(entry);
      prev.grouped = prev.entries.length >= 2;
      if (!prev.catalogNumber && catalogNumber) prev.catalogNumber = catalogNumber;
    } else {
      runs.push({
        workKey,
        workTitle,
        composerId,
        composerName,
        catalogNumber,
        grouped: false,
        entries: [entry],
      });
    }
  }
  return runs;
}

export const OpusAlbumDetailView: React.FC<OpusAlbumDetailViewProps> = React.memo(
  ({
    album,
    currentTrackKey,
    isPlaying,
    cacheVersion,
    onBack,
    onPlayAlbum,
    onPlayDisc,
    onQueueAlbum,
    onSelectComposer,
    onSelectWork,
    onTagsUpdated,
    onToast,
    onHeroAmbientChange,
  }) => {
    const [groupModalOpen, setGroupModalOpen] = useState(false);
    const [showAllComposers, setShowAllComposers] = useState(false);
    const modalTracks = useMemo(() => album.tracks.map((item) => item.track), [album.tracks]);
    const albumTrackKeys = useMemo(() => album.tracks.map((item) => item.trackKey), [album.tracks]);
    const handleCloseGroupModal = useCallback(() => setGroupModalOpen(false), []);
    const handleGroupTagsUpdated = useCallback(() => {
      onTagsUpdated?.(albumTrackKeys);
    }, [onTagsUpdated, albumTrackKeys]);

    useEffect(() => {
      setShowAllComposers(false);
    }, [album.id]);
    const albumCoverUrl = useArtwork(album.coverTrackPath, cacheVersion);
    const paletteKey = buildAlbumPaletteKey(album);

    const [heroPalette, setHeroPalette] = useState<DynamicPalette>(() => {
      const cached = paletteKey ? getCachedPaletteForPath(paletteKey) : null;
      return cached ?? DEFAULT_PALETTE;
    });
    const seqRef = useRef(0);

    useEffect(() => {
      const seq = ++seqRef.current;
      const releaseUrl = albumCoverUrl ? artworkCache.retainUrl(albumCoverUrl) : null;

      const cached =
        getCachedPaletteForPath(paletteKey) ??
        (album.coverTrackSubsong === 0 ? getCachedPaletteForPath(album.coverTrackPath) : null);

      if (cached) {
        setHeroPalette(cached);
        return () => {
          releaseUrl?.();
        };
      }

      if (!albumCoverUrl) {
        setHeroPalette(DEFAULT_PALETTE);
        return () => {
          releaseUrl?.();
        };
      }

      let active = true;
      void extractPaletteFromUrl(albumCoverUrl, paletteKey)
        .then((palette) => {
          if (active && seq === seqRef.current) {
            setHeroPalette(palette);
          }
        })
        .catch(() => {
          if (active && seq === seqRef.current) {
            setHeroPalette(DEFAULT_PALETTE);
          }
        });

      return () => {
        active = false;
        releaseUrl?.();
      };
    }, [album.coverTrackPath, album.coverTrackSubsong, albumCoverUrl, paletteKey]);

    // Track disc collapse state (large box sets 10+ discs collapse by default except active or Disc 1)
    const [expandedDiscs, setExpandedDiscs] = useState<Set<number>>(() =>
      computeInitialExpandedDiscs(album, currentTrackKey),
    );

    const currentTrackKeyRef = useRef(currentTrackKey);
    currentTrackKeyRef.current = currentTrackKey;

    useEffect(() => {
      setExpandedDiscs(computeInitialExpandedDiscs(album, currentTrackKeyRef.current));
    }, [album]);

    const toggleDisc = useCallback((discNumber: number) => {
      setExpandedDiscs((prev) => {
        const next = new Set(prev);
        if (next.has(discNumber)) {
          next.delete(discNumber);
        } else {
          next.add(discNumber);
        }
        return next;
      });
    }, []);

    const handleExpandAll = useCallback(() => {
      setExpandedDiscs(new Set(album.discs.map((d) => d.discNumber)));
    }, [album.discs]);

    const handleCollapseAll = useCallback(() => {
      setExpandedDiscs(new Set());
    }, []);

    // Map each disc's tracks to their exact flatIndex inside album.tracks
    const indexedDiscs = useMemo(() => {
      let flatCursor = 0;
      return album.discs.map((disc) => {
        const entries: IndexedAlbumTrack[] = disc.tracks.map((item) => {
          const flatIndex = flatCursor;
          flatCursor += 1;
          return { item, flatIndex };
        });
        return {
          disc,
          runs: groupDiscTrackRuns(entries),
        };
      });
    }, [album.discs]);

    const isMultiComposer = album.composerIds.length > 1;
    const composerPairs = useMemo(
      () =>
        album.composerNames.map((name, idx) => ({
          id: album.composerIds[idx] ?? '',
          name,
        })),
      [album.composerIds, album.composerNames],
    );

    const performersSummary = useMemo(() => {
      const parts: string[] = [];
      if (album.conductors.length > 0) parts.push(album.conductors.join(', '));
      if (album.ensembles.length > 0) parts.push(album.ensembles.join(', '));
      if (album.soloists.length > 0) parts.push(album.soloists.join(', '));
      return parts.join(' · ');
    }, [album.conductors, album.ensembles, album.soloists]);

    const techSpec = formatClassicalTechSpec(
      album.codecSummary,
      album.bitDepth,
      album.maxSampleRate,
    );
    const metaFacts = [
      album.year,
      album.discCount > 1 ? pluralizeClassical(album.discCount, 'disc', 'discs') : '',
      pluralizeClassical(album.trackCount, 'track', 'tracks'),
      album.totalDuration > 0 ? formatLongDuration(album.totalDuration) : '',
    ].filter(Boolean);

    const backdropGradient = useMemo(() => buildAlbumHeroBackdrop(heroPalette), [heroPalette]);

    useEffect(() => {
      if (!onHeroAmbientChange) return;
      const key = paletteKey || album.id;
      onHeroAmbientChange({
        slots: [{ key, gradient: backdropGradient }, null],
        phases: ['active', 'idle'],
        hasRecentShelf: false,
      });
    }, [onHeroAmbientChange, paletteKey, album.id, backdropGradient]);

    useEffect(() => {
      if (!onHeroAmbientChange) return;
      return () => {
        onHeroAmbientChange(null);
      };
    }, [onHeroAmbientChange]);
    const isCompactBoxSet = album.discCount >= 4 || album.trackCount >= 28;
    const allExpanded = album.discCount > 1 && expandedDiscs.size === album.discs.length;
    const allCollapsed = album.discCount > 1 && expandedDiscs.size === 0;

    const renderDiscRuns = (runs: readonly DiscWorkRun[]) =>
      runs.map((run, runIdx) => {
        const showCatalog = Boolean(
          run.catalogNumber &&
          !run.workTitle.toLowerCase().includes(run.catalogNumber.toLowerCase()),
        );
        const hasPrevWork = runIdx > 0;

        return (
          <div
            key={`${run.workKey}-${runIdx}`}
            className={`opus-album-work-group ${run.grouped ? 'is-grouped' : ''} ${hasPrevWork ? 'has-prev-work' : ''}`.trim()}
          >
            {run.grouped && (
              <div className="opus-album-work-header">
                {isMultiComposer && (
                  <span className="opus-album-work-composer">{run.composerName}</span>
                )}
                {onSelectWork ? (
                  <button
                    type="button"
                    className="opus-album-work-title-btn"
                    onClick={() => onSelectWork(run.workKey)}
                  >
                    <span>{run.workTitle}</span>
                    {showCatalog && (
                      <span className="opus-row-catalog"> · {run.catalogNumber}</span>
                    )}
                  </button>
                ) : (
                  <div className="opus-album-work-title">
                    <span>{run.workTitle}</span>
                    {showCatalog && (
                      <span className="opus-row-catalog"> · {run.catalogNumber}</span>
                    )}
                  </div>
                )}
              </div>
            )}

            <ol className="opus-album-tracks-list">
              {run.entries.map(({ item, flatIndex }) => {
                const isCurrent = currentTrackKey === item.trackKey;
                const displayTitle = run.grouped
                  ? item.movementTitle || item.track.title || item.workTitle
                  : item.track.title || item.workTitle;
                const trackNumLabel = item.trackNumber > 0 ? item.trackNumber : flatIndex + 1;

                return (
                  <li key={`${item.trackKey}-${flatIndex}`}>
                    <button
                      type="button"
                      className={`opus-album-track-row ${run.grouped ? 'is-indented' : ''} ${isCurrent ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
                      aria-current={isCurrent ? 'true' : undefined}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPlayAlbum(album, flatIndex)}
                    >
                      <span className="opus-movement-num">
                        {isCurrent && isPlaying ? (
                          <span className="eq-bars opus-movement-eq" aria-label="Playing">
                            <i />
                            <i />
                            <i />
                          </span>
                        ) : (
                          <>
                            <span className="opus-movement-num-text">{trackNumLabel}</span>
                            <Play
                              size={11}
                              fill="currentColor"
                              className="opus-movement-play-icon"
                              aria-hidden="true"
                            />
                          </>
                        )}
                      </span>

                      <span className="opus-album-track-title">{displayTitle}</span>

                      <span className="opus-movement-dur">
                        {formatDuration(item.track.duration)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        );
      });

    return (
      <div className={`opus-album-detail ${isCompactBoxSet ? 'is-compact-boxset' : ''}`.trim()}>
        {/* Cinematic Editorial Album Header with Ambient Cover Glow */}
        <div className="opus-hero-stage-shell opus-album-hero-shell">
          <div className="opus-hero-backdrop" aria-hidden="true">
            <div
              className="lib-hero-backdrop-layer"
              data-phase="active"
              style={{ backgroundImage: backdropGradient }}
            />
            <div className="opus-hero-backdrop-scrim" />
          </div>

          <header className="opus-work-hero-stage opus-album-hero-stage">
            <div className="opus-work-hero-inner-wrap">
              <div className="opus-detail-nav">
                <button
                  type="button"
                  className="opus-back-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onBack}
                >
                  <ArrowLeft size={14} strokeWidth={1.8} aria-hidden="true" />
                  <span>Back to Albums</span>
                </button>
              </div>

              <div className="opus-album-hero-content">
                <div className="opus-album-hero-art-wrap">
                  <CoverArt
                    src={albumCoverUrl}
                    path={album.coverTrackPath}
                    cacheVersion={cacheVersion}
                    alt={album.title}
                    className="opus-album-hero-art"
                    iconSize={64}
                  />
                </div>

                <div className="opus-album-hero-copy">
                  {album.isBoxSet && (
                    <div className="opus-album-hero-eyebrow">
                      Box Set · {pluralizeClassical(album.discCount, 'disc', 'discs')}
                    </div>
                  )}

                  <h1 className="opus-album-hero-title">{album.title}</h1>

                  {composerPairs.length > 0 && (
                    <div className="opus-album-hero-composers">
                      {(showAllComposers ? composerPairs : composerPairs.slice(0, 4)).map(
                        (c, idx) => (
                          <React.Fragment key={c.id || `${c.name}-${idx}`}>
                            {idx > 0 && <span className="opus-meta-dot"> · </span>}
                            {onSelectComposer && c.id ? (
                              <button
                                type="button"
                                className="opus-album-composer-link"
                                onClick={() => onSelectComposer(c.id)}
                              >
                                {c.name}
                              </button>
                            ) : (
                              <span>{c.name}</span>
                            )}
                          </React.Fragment>
                        ),
                      )}
                      {composerPairs.length > 4 && (
                        <button
                          type="button"
                          className="opus-album-composers-more-btn"
                          onClick={() => setShowAllComposers((prev) => !prev)}
                        >
                          {showAllComposers ? 'Show less' : `+${composerPairs.length - 4} more`}
                        </button>
                      )}
                    </div>
                  )}

                  {performersSummary && (
                    <div className="opus-album-hero-performers">{performersSummary}</div>
                  )}

                  <div className="opus-recording-meta opus-album-hero-meta">
                    {metaFacts.length > 0 && (
                      <span className="opus-recording-facts">{metaFacts.join(' · ')}</span>
                    )}
                    {techSpec && (
                      <span className={`opus-recording-tech ${album.isHiRes ? 'is-hires' : ''}`}>
                        {album.isLossless && (
                          <LosslessWaveGlyph
                            className="opus-recording-wave"
                            width={15}
                            height={10}
                          />
                        )}
                        <span>{techSpec}</span>
                      </span>
                    )}
                  </div>

                  <div className="opus-recording-actions opus-album-hero-actions">
                    <button
                      type="button"
                      className="opus-rec-play-btn opus-album-play-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPlayAlbum(album, 0)}
                    >
                      <Play
                        size={14}
                        fill="currentColor"
                        style={{ marginLeft: 1 }}
                        aria-hidden="true"
                      />
                      <span>Play Album</span>
                    </button>

                    <button
                      type="button"
                      className="opus-rec-action-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onQueueAlbum(album)}
                    >
                      <ListPlus size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span>Add to Queue</span>
                    </button>

                    {album.tracks.length > 0 && (
                      <button
                        type="button"
                        className="opus-rec-action-btn"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setGroupModalOpen(true)}
                      >
                        <Layers size={14} strokeWidth={1.75} aria-hidden="true" />
                        <span>Group as Work</span>
                      </button>
                    )}

                    <BookletButton
                      albumDir={album.albumDir}
                      cacheVersion={cacheVersion}
                      variant="header"
                      onToast={onToast}
                    />
                  </div>
                </div>
              </div>
            </div>
          </header>
        </div>

        {/* Tracklist (Single-disc or Multi-disc / Box Set with Collapsible Discs) */}
        <div className="opus-work-detail-body opus-album-detail-body">
          {album.discCount === 1 ? (
            <section className="opus-album-single-disc" aria-label="Album tracklist">
              {indexedDiscs[0] && renderDiscRuns(indexedDiscs[0].runs)}
            </section>
          ) : (
            <section className="opus-album-multidisc" aria-label="Album discs">
              <div className="opus-album-discs-toolbar">
                <div className="opus-section-heading opus-work-section-heading">
                  <span>Discs</span>
                  <span className="opus-section-count">{album.discCount}</span>
                </div>

                <div className="opus-disc-bulk-actions">
                  <button
                    type="button"
                    className="opus-disc-bulk-btn"
                    disabled={allExpanded}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleExpandAll}
                  >
                    Expand all
                  </button>
                  <span className="opus-meta-dot" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    className="opus-disc-bulk-btn"
                    disabled={allCollapsed}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleCollapseAll}
                  >
                    Collapse all
                  </button>
                </div>
              </div>

              <div className="opus-discs-stack">
                {indexedDiscs.map(({ disc, runs }) => {
                  const isExpanded = expandedDiscs.has(disc.discNumber);
                  const panelId = `opus-disc-panel-${disc.discNumber}`;
                  const discDur = formatDiscDuration(disc.totalDuration);
                  const discMeta = [pluralizeClassical(disc.trackCount, 'track', 'tracks'), discDur]
                    .filter(Boolean)
                    .join(' · ');
                  const discHasCurrentTrack = Boolean(
                    currentTrackKey && disc.tracks.some((t) => t.trackKey === currentTrackKey),
                  );

                  return (
                    <div
                      key={disc.discNumber}
                      className={`opus-disc-block ${isExpanded ? 'is-expanded' : 'is-collapsed'} ${discHasCurrentTrack ? 'has-current' : ''}`}
                    >
                      <div className="opus-disc-header-bar">
                        <button
                          type="button"
                          className="opus-disc-toggle-btn"
                          aria-expanded={isExpanded}
                          aria-controls={panelId}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => toggleDisc(disc.discNumber)}
                        >
                          <ChevronDown
                            size={15}
                            strokeWidth={1.8}
                            className="opus-disc-chevron"
                            aria-hidden="true"
                          />
                          <span className="opus-disc-label">Disc {disc.discNumber}</span>
                          {disc.subtitle && (
                            <span className="opus-disc-subtitle">{disc.subtitle}</span>
                          )}
                          <span className="opus-disc-meta">{discMeta}</span>
                        </button>

                        <button
                          type="button"
                          className="opus-disc-play-btn"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onPlayDisc(disc)}
                          aria-label={`Play Disc ${disc.discNumber}`}
                        >
                          <Play
                            size={11}
                            fill="currentColor"
                            style={{ marginLeft: 1 }}
                            aria-hidden="true"
                          />
                          <span>Play Disc</span>
                        </button>
                      </div>

                      {isExpanded && (
                        <div id={panelId} className="opus-disc-tracks-panel">
                          {renderDiscRuns(runs)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {groupModalOpen && (
          <Suspense fallback={null}>
            <GroupAsWorkModal
              isOpen={groupModalOpen}
              tracks={modalTracks}
              initialComposer={album.composerNames.length === 1 ? album.composerNames[0] : ''}
              albumTitle={album.title}
              onClose={handleCloseGroupModal}
              onTagsUpdated={handleGroupTagsUpdated}
              onToast={onToast}
            />
          </Suspense>
        )}
      </div>
    );
  },
);

OpusAlbumDetailView.displayName = 'OpusAlbumDetailView';
