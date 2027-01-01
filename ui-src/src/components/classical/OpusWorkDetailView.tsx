import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ListPlus, ListStart, Play } from 'lucide-react';
import type { DynamicPalette } from '@/types/models';
import type {
  ClassicalLibraryIndex,
  ClassicalPerformerRole,
  ClassicalRecordingEntry,
  ClassicalWorkEntry,
} from '@/classical/types';
import { normalizeLookupText } from '@/classical/composerDictionary';
import {
  formatClassicalTechSpec,
  formatFormLabel,
  formatPeriodLabel,
  pluralizeClassical,
} from '@/classical/labels';
import { CoverArt } from '@/components/CoverArt';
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
  classicalIndex?: ClassicalLibraryIndex;
  compareMode?: boolean;
  backLabel?: string;
  currentTrackKey: string | null;
  playingRecordingId: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onBack: () => void;
  onSelectComposer: (composerId: string) => void;
  onSelectPerformer?: (performerId: string, role: ClassicalPerformerRole) => void;
  onPlayRecording: (recording: ClassicalRecordingEntry, startMovementIndex?: number) => void;
  onPlayNext: (recording: ClassicalRecordingEntry) => void;
  onQueueRecording: (recording: ClassicalRecordingEntry) => void;
  onToast?: (msg: string) => void;
}

interface CastMemberRef {
  name: string;
  role: ClassicalPerformerRole;
  performerId: string | null;
}

const RECORDING_SORT_OPTIONS: readonly { value: RecordingSortMode; label: string }[] = [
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

function lookupPerformerId(
  classicalIndex: ClassicalLibraryIndex | undefined,
  role: ClassicalPerformerRole,
  name: string,
): string | null {
  if (!classicalIndex) return null;
  const pool =
    role === 'conductor'
      ? classicalIndex.performers.conductors
      : role === 'ensemble'
        ? classicalIndex.performers.ensembles
        : classicalIndex.performers.soloists;

  const normalizedTarget = normalizeLookupText(name);
  if (!normalizedTarget) return null;
  if (pool.has(normalizedTarget)) return normalizedTarget;

  for (const entry of pool.values()) {
    if (normalizeLookupText(entry.name) === normalizedTarget) {
      return entry.id;
    }
  }
  return null;
}

function buildRecordingCast(
  rec: ClassicalRecordingEntry,
  classicalIndex: ClassicalLibraryIndex | undefined,
): CastMemberRef[] {
  const seen = new Set<string>();
  const cast: CastMemberRef[] = [];

  const pushGroup = (names: readonly string[], role: ClassicalPerformerRole) => {
    for (let i = 0; i < names.length; i++) {
      const name = names[i]?.trim();
      if (!name) continue;
      const key = `${role}:${normalizeLookupText(name)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cast.push({
        name,
        role,
        performerId: lookupPerformerId(classicalIndex, role, name),
      });
    }
  };

  pushGroup(rec.soloists, 'soloist');
  pushGroup(rec.conductors, 'conductor');
  pushGroup(rec.ensembles, 'ensemble');

  return cast;
}

export const OpusWorkDetailView: React.FC<OpusWorkDetailViewProps> = React.memo(
  ({
    work,
    classicalIndex,
    compareMode = false,
    backLabel = 'Back to Works',
    currentTrackKey,
    playingRecordingId,
    isPlaying,
    cacheVersion,
    onBack,
    onSelectComposer,
    onSelectPerformer,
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

    const [selectedRecordingId, setSelectedRecordingId] = useState<string | null>(null);

    useEffect(() => {
      setSelectedRecordingId(null);
    }, [work.workKey]);

    const activeRecording = useMemo<ClassicalRecordingEntry | null>(() => {
      if (sortedRecordings.length === 0) return null;
      if (selectedRecordingId) {
        const match = sortedRecordings.find((r) => r.id === selectedRecordingId);
        if (match) return match;
      }
      if (playingRecordingId) {
        const liveMatch = sortedRecordings.find((r) => r.id === playingRecordingId);
        if (liveMatch) return liveMatch;
      }
      return sortedRecordings[0] ?? null;
    }, [sortedRecordings, selectedRecordingId, playingRecordingId]);

    // Ambient backdrop extracted from active recording cover
    const heroCoverUrl = useArtwork(activeRecording?.coverTrackPath, cacheVersion);
    const heroPaletteKey = activeRecording ? buildRecordingPaletteKey(activeRecording) : '';

    const [heroPalette, setHeroPalette] = useState<DynamicPalette>(() => {
      const cached = heroPaletteKey ? getCachedPaletteForPath(heroPaletteKey) : null;
      return cached ?? DEFAULT_PALETTE;
    });
    const seqRef = useRef(0);

    useEffect(() => {
      if (!activeRecording) {
        setHeroPalette(DEFAULT_PALETTE);
        return;
      }

      const seq = ++seqRef.current;
      const releaseUrl = heroCoverUrl ? artworkCache.retainUrl(heroCoverUrl) : null;

      const cached =
        getCachedPaletteForPath(heroPaletteKey) ??
        (activeRecording.coverTrackSubsong === 0
          ? getCachedPaletteForPath(activeRecording.coverTrackPath)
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
    }, [activeRecording, heroCoverUrl, heroPaletteKey]);

    const activeCast = useMemo(
      () => (activeRecording ? buildRecordingCast(activeRecording, classicalIndex) : []),
      [activeRecording, classicalIndex],
    );

    const periodLabel = formatPeriodLabel(work.period);
    const formLabel = formatFormLabel(work.form);
    const showCatalog = Boolean(
      work.catalogNumber && !work.title.toLowerCase().includes(work.catalogNumber.toLowerCase()),
    );
    const workEyebrowParts = [periodLabel, formLabel, showCatalog ? work.catalogNumber : ''].filter(
      Boolean,
    );

    const backdropGradient = useMemo(() => buildWorkHeroBackdrop(heroPalette), [heroPalette]);
    const hasMultipleRecordings = sortedRecordings.length >= 2;
    const isComparing = compareMode && hasMultipleRecordings;
    const selectorAriaLabel = isComparing ? 'Compare interpretations' : 'Recordings';
    const selectorHeading = isComparing ? 'Compare Interpretations' : 'Recordings';

    if (!activeRecording) {
      return null;
    }

    const activeLead = buildRecordingCreditLines(activeRecording).lead;
    const activeTechSpec = formatClassicalTechSpec(
      activeRecording.codecSummary,
      activeRecording.bitDepth,
      activeRecording.maxSampleRate,
    );
    const activeDuration = formatWorkDuration(activeRecording.totalDuration);
    const activeMetaFacts = [
      activeRecording.year,
      activeDuration,
      activeRecording.movements.length > 1
        ? pluralizeClassical(activeRecording.movements.length, 'movement', 'movements')
        : '',
    ].filter(Boolean);
    const isActiveRecPlaying = playingRecordingId === activeRecording.id && isPlaying;

    return (
      <div className="opus-work-detail">
        {/* Unified Cinematic Editorial Header (1 large cover + clickable cast + actions) */}
        <div className="opus-hero-stage-shell opus-work-hero-shell">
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
                  <span>{backLabel}</span>
                </button>
              </div>

              <div className="opus-album-hero-content opus-work-unified-hero">
                <div className="opus-album-hero-art-wrap opus-work-unified-art-wrap">
                  <CoverArt
                    src={heroCoverUrl}
                    path={activeRecording.coverTrackPath}
                    cacheVersion={cacheVersion}
                    alt={activeRecording.albumTitle || work.title}
                    className="opus-album-hero-art"
                    iconSize={64}
                  />
                  {isActiveRecPlaying && (
                    <div className="album-playing-pill" aria-label="Now playing">
                      <span className="eq-bars">
                        <i />
                        <i />
                        <i />
                      </span>
                    </div>
                  )}
                </div>

                <div className="opus-album-hero-copy opus-work-hero-copy">
                  {workEyebrowParts.length > 0 && (
                    <div className="opus-work-hero-eyebrow">{workEyebrowParts.join(' · ')}</div>
                  )}

                  <button
                    type="button"
                    className="opus-hero-composer"
                    onClick={() => onSelectComposer(work.composerId)}
                  >
                    {work.composerName}
                  </button>

                  <h1 className="opus-work-hero-title">{work.title}</h1>

                  {activeCast.length > 0 ? (
                    <div className="opus-work-hero-cast" aria-label="Performers">
                      {activeCast.map((member, idx) => (
                        <React.Fragment key={`${member.role}-${member.name}-${idx}`}>
                          {idx > 0 && <span className="opus-meta-dot"> · </span>}
                          {onSelectPerformer && member.performerId ? (
                            <button
                              type="button"
                              className="opus-cast-link"
                              onClick={() => onSelectPerformer(member.performerId!, member.role)}
                            >
                              {member.name}
                            </button>
                          ) : (
                            <span>{member.name}</span>
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  ) : (
                    activeRecording.albumTitle &&
                    activeRecording.albumTitle !== work.title && (
                      <div className="opus-work-hero-cast">{activeRecording.albumTitle}</div>
                    )
                  )}

                  <div className="opus-recording-meta opus-album-hero-meta">
                    {activeMetaFacts.length > 0 && (
                      <span className="opus-recording-facts">{activeMetaFacts.join(' · ')}</span>
                    )}
                    {activeTechSpec && (
                      <span
                        className={`opus-recording-tech ${activeRecording.isHiRes ? 'is-hires' : ''}`}
                      >
                        {activeRecording.isLossless && (
                          <LosslessWaveGlyph
                            className="opus-recording-wave"
                            width={15}
                            height={10}
                          />
                        )}
                        <span>{activeTechSpec}</span>
                      </span>
                    )}
                  </div>

                  <div className="opus-recording-actions opus-album-hero-actions">
                    <button
                      type="button"
                      className="opus-rec-play-btn opus-album-play-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPlayRecording(activeRecording, 0)}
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
                      className="opus-rec-action-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPlayNext(activeRecording)}
                    >
                      <ListStart size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span>Play Next</span>
                    </button>

                    <button
                      type="button"
                      className="opus-rec-action-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onQueueRecording(activeRecording)}
                    >
                      <ListPlus size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span>Add to Queue</span>
                    </button>

                    <BookletButton
                      albumDir={activeRecording.albumDir}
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

        {/* Body: Compact Recording Selector (2+ recordings only) + Direct Movements List */}
        <div className="opus-work-detail-body">
          {hasMultipleRecordings && (
            <section className="opus-interpretations-section" aria-label={selectorAriaLabel}>
              <div className="opus-work-section-bar">
                <div className="opus-section-heading opus-work-section-heading">
                  <span>
                    {selectorHeading} ({sortedRecordings.length})
                  </span>
                </div>

                <div className="opus-open-tabs" role="radiogroup" aria-label="Sort recordings">
                  {RECORDING_SORT_OPTIONS.map((opt) => {
                    const active = recordingSort === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`opus-open-tab ${active ? 'is-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setRecordingSort(opt.value)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className="opus-interpretations-bar"
                role="list"
                aria-label="Available interpretations"
              >
                {sortedRecordings.map((rec) => {
                  const isSelected = rec.id === activeRecording.id;
                  const isRecPlaying = playingRecordingId === rec.id && isPlaying;
                  const { lead, secondary } = buildRecordingCreditLines(rec);
                  const spec = formatClassicalTechSpec(
                    rec.codecSummary,
                    rec.bitDepth,
                    rec.maxSampleRate,
                  );
                  const metaLine = [rec.year, formatWorkDuration(rec.totalDuration), spec]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <article
                      key={rec.id}
                      role="listitem"
                      aria-label={lead}
                      className={`opus-interpretation-item ${isSelected ? 'is-selected' : ''} ${isRecPlaying ? 'is-playing' : ''}`}
                    >
                      <button
                        type="button"
                        className="opus-interpretation-select-btn"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedRecordingId(rec.id)}
                      >
                        <CoverArt
                          path={rec.coverTrackPath}
                          cacheVersion={cacheVersion}
                          alt={rec.albumTitle || work.title}
                          className="opus-interpretation-thumb"
                          iconSize={20}
                        />
                        <span className="opus-interpretation-copy">
                          <span className="opus-interpretation-lead">{lead}</span>
                          {secondary && secondary !== lead && (
                            <span className="opus-interpretation-sub">{secondary}</span>
                          )}
                          {metaLine && <span className="opus-interpretation-meta">{metaLine}</span>}
                        </span>
                      </button>

                      <button
                        type="button"
                        className="opus-interpretation-play-btn"
                        aria-label={`Play Work — ${lead}`}
                        title={`Play Work — ${lead}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setSelectedRecordingId(rec.id);
                          onPlayRecording(rec, 0);
                        }}
                      >
                        <Play
                          size={13}
                          fill="currentColor"
                          style={{ marginLeft: 1 }}
                          aria-hidden="true"
                        />
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {activeRecording.movements.length > 0 && (
            <section className="opus-work-movements-section" aria-label="Work movements">
              <ol className="opus-movements-list" aria-label={`Movements — ${activeLead}`}>
                {activeRecording.movements.map((mov, movIndex) => {
                  const isMovCurrent = currentTrackKey === mov.trackKey;
                  const movTitle =
                    mov.movementTitle ||
                    mov.track.track.title ||
                    `Movement ${mov.movementPosition}`;

                  return (
                    <li key={`${activeRecording.id}-${mov.trackKey}-${movIndex}`}>
                      <button
                        type="button"
                        className={`opus-movement-row ${isMovCurrent ? 'is-current' : ''} ${isMovCurrent && isPlaying ? 'is-playing' : ''}`}
                        aria-current={isMovCurrent ? 'true' : undefined}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onPlayRecording(activeRecording, movIndex)}
                      >
                        <span className="opus-movement-num">
                          {isMovCurrent && isPlaying ? (
                            <span className="eq-bars opus-movement-eq" aria-label="Playing">
                              <i />
                              <i />
                              <i />
                            </span>
                          ) : (
                            <>
                              <span className="opus-movement-num-text">{mov.movementPosition}</span>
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
                        <span className="opus-movement-dur">{formatDuration(mov.duration)}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
        </div>
      </div>
    );
  },
);

OpusWorkDetailView.displayName = 'OpusWorkDetailView';
