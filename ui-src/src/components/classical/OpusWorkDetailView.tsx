import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ListPlus, ListStart, Play } from 'lucide-react';
import type { DynamicPalette } from '@/types/models';
import type { ClassicalRecordingEntry, ClassicalWorkEntry } from '@/classical/types';
import {
  formatClassicalTechSpec,
  formatFormLabel,
  formatPeriodLabel,
  pluralizeClassical,
} from '@/classical/labels';
import { CoverArt } from '@/components/CoverArt';
import { SegmentedControl, type SegmentedOption } from '@/components/FloatingControls';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { BookletButton } from '@/components/classical/BookletButton';
import { useArtwork } from '@/hooks/useArtwork';
import { artworkCache } from '@/services/artworkCache';
import {
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
} from '@/utils/colorExtract';
import { formatDuration, formatTotalDuration } from '@/utils/format';

export type RecordingSortMode = 'quality' | 'year-desc' | 'year-asc';

export interface OpusWorkDetailViewProps {
  work: ClassicalWorkEntry;
  compareMode?: boolean;
  backLabel?: string;
  currentTrackKey: string | null;
  playingRecordingId: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onBack: () => void;
  onSelectComposer: (composerId: string) => void;
  onPlayRecording: (recording: ClassicalRecordingEntry, startMovementIndex?: number) => void;
  onPlayNext: (recording: ClassicalRecordingEntry) => void;
  onQueueRecording: (recording: ClassicalRecordingEntry) => void;
  onToast?: (msg: string) => void;
}

const RECORDING_SORT_OPTIONS: readonly SegmentedOption<RecordingSortMode>[] = [
  { value: 'quality', label: 'Quality' },
  { value: 'year-desc', label: 'Newest' },
  { value: 'year-asc', label: 'Oldest' },
];

function buildRecordingPaletteKey(
  rec: Pick<ClassicalRecordingEntry, 'coverTrackPath' | 'coverTrackSubsong'>,
): string {
  const path = rec.coverTrackPath;
  if (!path) return '';
  if (/\|subsong:\d+$/i.test(path)) return path;
  return rec.coverTrackSubsong > 0 ? `${path}|subsong:${rec.coverTrackSubsong}` : path;
}

function buildWorkHeroBackdrop(palette: DynamicPalette): string {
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

function recordingQualityScore(rec: ClassicalRecordingEntry): number {
  let score = 0;
  if (rec.isDsd) score += 4_000_000;
  else if (rec.isHiRes) score += 3_000_000;
  else if (rec.isLossless) score += 2_000_000;
  score += (rec.bitDepth ?? 0) * 10_000;
  score += Math.min(rec.maxSampleRate || 0, 999_999);
  return score;
}

function sortRecordings(
  recordings: readonly ClassicalRecordingEntry[],
  mode: RecordingSortMode,
): ClassicalRecordingEntry[] {
  const copy = [...recordings];
  copy.sort((a, b) => {
    if (mode === 'year-desc') {
      const ya = a.yearNum > 0 ? a.yearNum : -1;
      const yb = b.yearNum > 0 ? b.yearNum : -1;
      if (ya !== yb) return yb - ya;
      const qDiff = recordingQualityScore(b) - recordingQualityScore(a);
      if (qDiff !== 0) return qDiff;
      return a.id.localeCompare(b.id);
    }
    if (mode === 'year-asc') {
      const ya = a.yearNum > 0 ? a.yearNum : Number.POSITIVE_INFINITY;
      const yb = b.yearNum > 0 ? b.yearNum : Number.POSITIVE_INFINITY;
      if (ya !== yb) return ya - yb;
      const qDiff = recordingQualityScore(b) - recordingQualityScore(a);
      if (qDiff !== 0) return qDiff;
      return a.id.localeCompare(b.id);
    }
    const qDiff = recordingQualityScore(b) - recordingQualityScore(a);
    if (qDiff !== 0) return qDiff;
    const ya = a.yearNum > 0 ? a.yearNum : -1;
    const yb = b.yearNum > 0 ? b.yearNum : -1;
    if (ya !== yb) return yb - ya;
    return a.id.localeCompare(b.id);
  });
  return copy;
}

function buildRecordingCreditLines(rec: ClassicalRecordingEntry): {
  lead: string;
  secondary: string;
} {
  const conductors = rec.conductors.join(', ');
  const ensembles = rec.ensembles.join(', ');
  const soloists = rec.soloists.join(', ');

  if (conductors) {
    const rest = [ensembles, soloists].filter(Boolean).join(' · ');
    return { lead: conductors, secondary: rest || rec.albumTitle };
  }
  if (ensembles && soloists) {
    return { lead: soloists, secondary: ensembles };
  }
  if (soloists) {
    return { lead: soloists, secondary: rec.albumTitle };
  }
  if (ensembles) {
    return { lead: ensembles, secondary: rec.albumTitle };
  }
  return { lead: rec.albumTitle || rec.workTitle, secondary: '' };
}

export const OpusWorkDetailView: React.FC<OpusWorkDetailViewProps> = React.memo(
  ({
    work,
    compareMode = false,
    backLabel = 'Back to Works',
    currentTrackKey,
    playingRecordingId,
    isPlaying,
    cacheVersion,
    onBack,
    onSelectComposer,
    onPlayRecording,
    onPlayNext,
    onQueueRecording,
    onToast,
  }) => {
    const [recordingSort, setRecordingSort] = useState<RecordingSortMode>('quality');

    const sortedRecordings = useMemo(
      () => sortRecordings(work.recordings, recordingSort),
      [work.recordings, recordingSort],
    );

    // Expanded by default when the work has a single recording; collapsed when comparing multiple
    const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
      work.recordings.length === 1 && work.recordings[0]
        ? new Set([work.recordings[0].id])
        : new Set(),
    );

    useEffect(() => {
      setExpandedIds(
        work.recordings.length === 1 && work.recordings[0]
          ? new Set([work.recordings[0].id])
          : new Set(),
      );
    }, [work.workKey, work.recordings]);

    const toggleRecordingMovements = useCallback((recordingId: string) => {
      setExpandedIds((prev) => {
        const next = new Set(prev);
        if (next.has(recordingId)) {
          next.delete(recordingId);
        } else {
          next.add(recordingId);
        }
        return next;
      });
    }, []);

    // Ambient backdrop extracted from primary recording cover
    const primaryRecording = sortedRecordings[0] ?? work.recordings[0] ?? null;
    const heroCoverUrl = useArtwork(primaryRecording?.coverTrackPath, cacheVersion);
    const heroPaletteKey = primaryRecording ? buildRecordingPaletteKey(primaryRecording) : '';

    const [heroPalette, setHeroPalette] = useState<DynamicPalette>(() => {
      const cached = heroPaletteKey ? getCachedPaletteForPath(heroPaletteKey) : null;
      return cached ?? DEFAULT_PALETTE;
    });
    const seqRef = useRef(0);

    useEffect(() => {
      if (!primaryRecording) {
        setHeroPalette(DEFAULT_PALETTE);
        return;
      }

      const seq = ++seqRef.current;
      const releaseUrl = heroCoverUrl ? artworkCache.retainUrl(heroCoverUrl) : null;

      const cached =
        getCachedPaletteForPath(heroPaletteKey) ??
        (primaryRecording.coverTrackSubsong === 0
          ? getCachedPaletteForPath(primaryRecording.coverTrackPath)
          : null);

      if (cached) {
        setHeroPalette(cached);
        return () => {
          releaseUrl?.();
        };
      }

      if (!heroCoverUrl) {
        setHeroPalette(DEFAULT_PALETTE);
        return () => {
          releaseUrl?.();
        };
      }

      let active = true;
      void extractPaletteFromUrl(heroCoverUrl, heroPaletteKey)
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
    }, [primaryRecording, heroCoverUrl, heroPaletteKey]);

    const periodLabel = formatPeriodLabel(work.period);
    const formLabel = formatFormLabel(work.form);
    const showCatalog = Boolean(
      work.catalogNumber && !work.title.toLowerCase().includes(work.catalogNumber.toLowerCase()),
    );
    const headerMetaParts = [
      periodLabel,
      formLabel,
      showCatalog ? work.catalogNumber : '',
      pluralizeClassical(work.recordingCount, 'recording', 'recordings'),
    ].filter(Boolean);

    const backdropGradient = useMemo(() => buildWorkHeroBackdrop(heroPalette), [heroPalette]);
    const isComparing = compareMode && sortedRecordings.length >= 2;
    const sectionAriaLabel = isComparing ? 'Compare interpretations' : 'Work recordings';
    const sectionTitle = isComparing ? 'Compare Interpretations' : 'Recordings';

    return (
      <div className="opus-work-detail">
        {/* Cinematic Editorial Work Header with Ambient Cover Glow */}
        <div className="opus-hero-stage-shell opus-work-hero-shell">
          <div className="opus-hero-backdrop" aria-hidden="true">
            <div
              className="lib-hero-backdrop-layer"
              data-phase="active"
              style={{ backgroundImage: backdropGradient }}
            />
            <div className="opus-hero-backdrop-scrim" />
          </div>

          <header className="opus-work-hero-stage">
            <div className="opus-work-hero-inner-wrap">
              <div className="opus-detail-nav">
                <button
                  type="button"
                  className="opus-back-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onBack}
                >
                  <ArrowLeft size={14} strokeWidth={1.8} aria-hidden="true" />
                  <span>{backLabel}</span>
                </button>
              </div>

              <div className="opus-work-hero-content">
                {primaryRecording && (
                  <div className="opus-work-hero-art-wrap">
                    <CoverArt
                      src={heroCoverUrl}
                      path={primaryRecording.coverTrackPath}
                      cacheVersion={cacheVersion}
                      alt={primaryRecording.albumTitle || work.title}
                      className="opus-work-hero-art"
                      iconSize={52}
                    />
                  </div>
                )}

                <div className="opus-work-hero-copy">
                  <button
                    type="button"
                    className="opus-hero-composer"
                    onClick={() => onSelectComposer(work.composerId)}
                  >
                    {work.composerName}
                  </button>
                  <h1 className="opus-work-hero-title">{work.title}</h1>
                  {headerMetaParts.length > 0 && (
                    <div className="opus-work-focus-meta">{headerMetaParts.join(' · ')}</div>
                  )}
                </div>
              </div>
            </div>
          </header>
        </div>

        {/* Comparable Recordings & Collapsible Movements */}
        <div className="opus-work-detail-body">
          <section className="opus-list-section" aria-label={sectionAriaLabel}>
            <div className="opus-work-section-bar">
              <div className="opus-section-heading opus-work-section-heading">
                <span>{sectionTitle}</span>
                <span className="opus-section-count">{sortedRecordings.length}</span>
              </div>

              {sortedRecordings.length >= 2 && (
                <div className="opus-sort-seg-wrap">
                  <SegmentedControl
                    options={RECORDING_SORT_OPTIONS}
                    value={recordingSort}
                    onChange={setRecordingSort}
                    ariaLabel="Sort recordings"
                  />
                </div>
              )}
            </div>

            <div className="opus-recordings-list">
              {sortedRecordings.map((rec, recIdx) => {
                const isRecCurrent = playingRecordingId === rec.id;
                const isExpanded = expandedIds.has(rec.id);
                const movementsPanelId = `opus-movements-${recIdx}-${rec.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                const { lead, secondary } = buildRecordingCreditLines(rec);
                const techSpec = formatClassicalTechSpec(
                  rec.codecSummary,
                  rec.bitDepth,
                  rec.maxSampleRate,
                );
                const totalDur = formatWorkDuration(rec.totalDuration);
                const metaFacts = [
                  rec.year,
                  totalDur,
                  rec.movements.length > 1
                    ? pluralizeClassical(rec.movements.length, 'movement', 'movements')
                    : '',
                ].filter(Boolean);

                return (
                  <article
                    key={rec.id}
                    className={`opus-recording-block ${isRecCurrent ? 'is-current' : ''} ${isRecCurrent && isPlaying ? 'is-playing' : ''}`}
                    aria-label={lead}
                  >
                    <div className="opus-recording-main">
                      <div className="opus-recording-cover-wrap">
                        <CoverArt
                          path={rec.coverTrackPath}
                          cacheVersion={cacheVersion}
                          alt={rec.albumTitle || work.title}
                          className="opus-recording-cover"
                          iconSize={28}
                        />
                        {isRecCurrent && isPlaying && (
                          <div
                            className="album-playing-pill opus-rec-playing-pill"
                            aria-label="Now playing"
                          >
                            <span className="eq-bars">
                              <i />
                              <i />
                              <i />
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="opus-recording-info">
                        <div className="opus-recording-lead">{lead}</div>
                        {secondary && secondary !== lead && (
                          <div className="opus-recording-credits">{secondary}</div>
                        )}

                        <div className="opus-recording-meta">
                          {metaFacts.length > 0 && (
                            <span className="opus-recording-facts">{metaFacts.join(' · ')}</span>
                          )}
                          {techSpec && (
                            <span
                              className={`opus-recording-tech ${rec.isHiRes ? 'is-hires' : ''}`}
                            >
                              {rec.isLossless && (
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

                        <div className="opus-recording-actions">
                          <button
                            type="button"
                            className="opus-rec-play-btn"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => onPlayRecording(rec, 0)}
                          >
                            <Play
                              size={13}
                              fill="currentColor"
                              style={{ marginLeft: 1 }}
                              aria-hidden="true"
                            />
                            <span>Play Work</span>
                          </button>

                          <button
                            type="button"
                            className="opus-rec-action-btn"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => onPlayNext(rec)}
                          >
                            <ListStart size={13} strokeWidth={1.75} aria-hidden="true" />
                            <span>Play Next</span>
                          </button>

                          <button
                            type="button"
                            className="opus-rec-action-btn"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => onQueueRecording(rec)}
                          >
                            <ListPlus size={13} strokeWidth={1.75} aria-hidden="true" />
                            <span>Add to Queue</span>
                          </button>

                          <BookletButton
                            albumDir={rec.albumDir}
                            cacheVersion={cacheVersion}
                            variant="header"
                            onToast={onToast}
                          />
                        </div>
                      </div>
                    </div>

                    {rec.movements.length > 0 && (
                      <div className="opus-recording-movements-wrap">
                        <button
                          type="button"
                          className={`opus-movements-toggle ${isExpanded ? 'is-expanded' : ''}`}
                          aria-expanded={isExpanded}
                          aria-controls={movementsPanelId}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => toggleRecordingMovements(rec.id)}
                        >
                          <ChevronDown
                            size={14}
                            strokeWidth={1.8}
                            className="opus-movements-chevron"
                            aria-hidden="true"
                          />
                          <span>{isExpanded ? 'Hide movements' : 'Show movements'}</span>
                          <span className="opus-movements-toggle-count">
                            · {pluralizeClassical(rec.movements.length, 'movement', 'movements')}
                          </span>
                        </button>

                        {isExpanded && (
                          <ol
                            id={movementsPanelId}
                            className="opus-movements-list"
                            aria-label={`Movements — ${lead}`}
                          >
                            {rec.movements.map((mov, movIndex) => {
                              const isMovCurrent = currentTrackKey === mov.trackKey;
                              const movTitle =
                                mov.movementTitle ||
                                mov.track.track.title ||
                                `Movement ${mov.movementPosition}`;
                              return (
                                <li key={`${rec.id}-${mov.trackKey}-${movIndex}`}>
                                  <button
                                    type="button"
                                    className={`opus-movement-row ${isMovCurrent ? 'is-current' : ''} ${isMovCurrent && isPlaying ? 'is-playing' : ''}`}
                                    aria-current={isMovCurrent ? 'true' : undefined}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => onPlayRecording(rec, movIndex)}
                                  >
                                    <span className="opus-movement-num">
                                      {isMovCurrent && isPlaying ? (
                                        <span
                                          className="eq-bars opus-movement-eq"
                                          aria-label="Playing"
                                        >
                                          <i />
                                          <i />
                                          <i />
                                        </span>
                                      ) : (
                                        <>
                                          <span className="opus-movement-num-text">
                                            {mov.movementPosition}
                                          </span>
                                          <Play
                                            size={11}
                                            fill="currentColor"
                                            className="opus-movement-play-icon"
                                            aria-hidden="true"
                                          />
                                        </>
                                      )}
                                    </span>
                                    <span className="opus-movement-title">{movTitle}</span>
                                    <span className="opus-movement-dur">
                                      {formatDuration(mov.duration)}
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ol>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    );
  },
);

OpusWorkDetailView.displayName = 'OpusWorkDetailView';
