import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Layers, Play } from 'lucide-react';
import type { DynamicPalette } from '@/types/models';
import type {
  ClassicalAlbumEntry,
  ClassicalComposerEntry,
  ClassicalForm,
  ClassicalLibraryIndex,
  ClassicalPerformerEntry,
  ClassicalPerformerRole,
  ClassicalRecordingEntry,
  ClassicalWorkEntry,
} from '@/classical/types';
import {
  CLASSICAL_FORM_LABELS,
  CLASSICAL_FORM_ORDER,
  CLASSICAL_PERFORMER_ROLE_LABELS,
  formatClassicalTechSpec,
  formatFormLabel,
  formatPeriodLabel,
  formatRecordingCredits,
  pluralizeClassical,
} from '@/classical/labels';
import { CoverArt } from '@/components/CoverArt';
import { ComposerPortrait } from '@/components/classical/ComposerPortrait';
import { useArtwork } from '@/hooks/useArtwork';
import { artworkCache } from '@/services/artworkCache';
import {
  DEFAULT_PALETTE,
  extractPaletteFromUrl,
  getCachedPaletteForPath,
} from '@/utils/colorExtract';
import { formatDuration, formatTotalDuration } from '@/utils/format';

export type ComposerWorksViewMode = 'list' | 'grid';
export type ComposerWorksSortMode = 'title' | 'duration' | 'recordings';

export interface OpusComposerDetailViewProps {
  composer: ClassicalComposerEntry;
  works: readonly ClassicalWorkEntry[];
  classicalIndex?: ClassicalLibraryIndex;
  playingWorkKey: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onBack: () => void;
  onSelectWork: (workKey: string, opts?: { compare?: boolean }) => void;
  onSelectAlbum?: (albumId: string) => void;
  onSelectPerformer?: (performerId: string, role: ClassicalPerformerRole) => void;
  onPlayRecording: (recording: ClassicalRecordingEntry) => void;
  onPlayAll?: (works: readonly ClassicalWorkEntry[]) => void;
}

const VIEW_MODE_OPTIONS: readonly { value: ComposerWorksViewMode; label: string }[] = [
  { value: 'list', label: 'List' },
  { value: 'grid', label: 'Grid' },
];

const SORT_OPTIONS: readonly { value: ComposerWorksSortMode; label: string }[] = [
  { value: 'title', label: 'Title' },
  { value: 'duration', label: 'Duration' },
  { value: 'recordings', label: 'Recordings' },
];

function buildBackdropGradient(palette: DynamicPalette): string {
  return [
    `radial-gradient(ellipse 70% 84% at 18% 30%, ${palette.glow1} 0%, transparent 68%)`,
    `radial-gradient(ellipse 64% 72% at 78% 18%, ${palette.glow2} 0%, transparent 64%)`,
    `linear-gradient(180deg, ${palette.canvasTop} 0%, ${palette.canvasMid} 54%, transparent 100%)`,
  ].join(', ');
}

function buildPaletteKey(
  rec: Pick<ClassicalRecordingEntry, 'coverTrackPath' | 'coverTrackSubsong'>,
): string {
  const path = rec.coverTrackPath;
  if (!path) return '';
  if (/\|subsong:\d+$/i.test(path)) return path;
  return rec.coverTrackSubsong > 0 ? `${path}|subsong:${rec.coverTrackSubsong}` : path;
}

function formatWorkDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return formatDuration(seconds);
  return formatTotalDuration(seconds);
}

export const OpusComposerDetailView: React.FC<OpusComposerDetailViewProps> = React.memo(
  ({
    composer,
    works,
    classicalIndex,
    playingWorkKey,
    isPlaying,
    cacheVersion,
    onBack,
    onSelectWork,
    onSelectAlbum,
    onSelectPerformer,
    onPlayRecording,
    onPlayAll,
  }) => {
    const [viewMode, setViewMode] = useState<ComposerWorksViewMode>('list');
    const [selectedForm, setSelectedForm] = useState<ClassicalForm | 'all'>('all');
    const [sortMode, setSortMode] = useState<ComposerWorksSortMode>('title');

    useEffect(() => {
      setSelectedForm('all');
    }, [composer.id]);

    // Extract subtle ambient glow from composer's first work cover
    const ambientRec = works[0]?.recordings[0] ?? null;
    const ambientCoverUrl = useArtwork(ambientRec?.coverTrackPath, cacheVersion);
    const ambientPaletteKey = ambientRec ? buildPaletteKey(ambientRec) : '';
    const [heroPalette, setHeroPalette] = useState<DynamicPalette>(() => {
      const cached = ambientPaletteKey ? getCachedPaletteForPath(ambientPaletteKey) : null;
      return cached ?? DEFAULT_PALETTE;
    });
    const seqRef = useRef(0);

    useEffect(() => {
      if (!ambientRec) {
        setHeroPalette(DEFAULT_PALETTE);
        return;
      }

      const seq = ++seqRef.current;
      const releaseUrl = ambientCoverUrl ? artworkCache.retainUrl(ambientCoverUrl) : null;

      const cached =
        getCachedPaletteForPath(ambientPaletteKey) ??
        (ambientRec.coverTrackSubsong === 0
          ? getCachedPaletteForPath(ambientRec.coverTrackPath)
          : null);

      if (cached) {
        setHeroPalette(cached);
        return () => {
          releaseUrl?.();
        };
      }

      if (!ambientCoverUrl) {
        setHeroPalette(DEFAULT_PALETTE);
        return () => {
          releaseUrl?.();
        };
      }

      let active = true;
      void extractPaletteFromUrl(ambientCoverUrl, ambientPaletteKey)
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
    }, [ambientRec, ambientCoverUrl, ambientPaletteKey]);

    const availableForms = useMemo(() => {
      const counts = new Map<ClassicalForm, number>();
      for (let i = 0; i < works.length; i++) {
        const f = works[i].form;
        if (f === 'other') continue;
        counts.set(f, (counts.get(f) ?? 0) + 1);
      }
      return CLASSICAL_FORM_ORDER.filter((f) => (counts.get(f) ?? 0) > 0).map((form) => ({
        form,
        label: CLASSICAL_FORM_LABELS[form],
        count: counts.get(form) ?? 0,
      }));
    }, [works]);

    const effectiveForm: ClassicalForm | 'all' =
      selectedForm === 'all' || availableForms.some((f) => f.form === selectedForm)
        ? selectedForm
        : 'all';

    const visibleWorks = useMemo(() => {
      const filtered =
        effectiveForm === 'all' ? works : works.filter((w) => w.form === effectiveForm);
      const copy = [...filtered];

      if (sortMode === 'duration') {
        copy.sort((a, b) => {
          const da = a.recordings[0]?.totalDuration ?? 0;
          const db = b.recordings[0]?.totalDuration ?? 0;
          if (db !== da) return db - da;
          return a.title.localeCompare(b.title);
        });
      } else if (sortMode === 'recordings') {
        copy.sort((a, b) => {
          if (b.recordingCount !== a.recordingCount) return b.recordingCount - a.recordingCount;
          return a.title.localeCompare(b.title);
        });
      } else {
        copy.sort((a, b) => a.title.localeCompare(b.title));
      }

      return copy;
    }, [works, effectiveForm, sortMode]);

    const relatedAlbums = useMemo<ClassicalAlbumEntry[]>(() => {
      if (!classicalIndex) return [];
      const seen = new Set<string>();
      const out: ClassicalAlbumEntry[] = [];

      for (let i = 0; i < works.length; i++) {
        const recs = works[i].recordings;
        for (let r = 0; r < recs.length; r++) {
          const albId = recs[r].albumId;
          if (!albId || seen.has(albId)) continue;
          const alb = classicalIndex.albumsById.get(albId);
          if (alb) {
            seen.add(albId);
            out.push(alb);
          }
        }
      }
      return out.slice(0, 12);
    }, [classicalIndex, works]);

    const relatedPerformers = useMemo<ClassicalPerformerEntry[]>(() => {
      if (!classicalIndex) return [];
      const composerRecIds = new Set<string>();
      for (let i = 0; i < works.length; i++) {
        const recs = works[i].recordings;
        for (let r = 0; r < recs.length; r++) {
          composerRecIds.add(recs[r].id);
        }
      }
      if (composerRecIds.size === 0) return [];

      const counts = new Map<string, { entry: ClassicalPerformerEntry; hits: number }>();
      const scanPool = (pool: Map<string, ClassicalPerformerEntry>) => {
        for (const entry of pool.values()) {
          let hits = 0;
          for (let i = 0; i < entry.recordingIds.length; i++) {
            if (composerRecIds.has(entry.recordingIds[i])) hits++;
          }
          if (hits > 0) {
            counts.set(`${entry.role}:${entry.id}`, { entry, hits });
          }
        }
      };

      scanPool(classicalIndex.performers.conductors);
      scanPool(classicalIndex.performers.soloists);
      scanPool(classicalIndex.performers.ensembles);

      return Array.from(counts.values())
        .sort((a, b) => {
          if (b.hits !== a.hits) return b.hits - a.hits;
          return a.entry.name.localeCompare(b.entry.name);
        })
        .slice(0, 12)
        .map((item) => item.entry);
    }, [classicalIndex, works]);

    const handlePlayAllClick = () => {
      if (visibleWorks.length === 0) return;
      if (onPlayAll) {
        onPlayAll(visibleWorks);
      } else {
        const firstRec = visibleWorks[0]?.recordings[0];
        if (firstRec) onPlayRecording(firstRec);
      }
    };

    const periodLabel = formatPeriodLabel(composer.period);
    const eyebrowParts = [periodLabel, composer.nationality].filter(Boolean);
    const countsParts = [
      pluralizeClassical(composer.workCount, 'work', 'works'),
      pluralizeClassical(composer.recordingCount, 'recording', 'recordings'),
    ].join(' · ');
    const backdropGradient = useMemo(() => buildBackdropGradient(heroPalette), [heroPalette]);

    return (
      <div className="opus-composer-detail">
        <div className="opus-hero-stage-shell opus-composer-hero-shell">
          <div className="opus-hero-backdrop" aria-hidden="true">
            <div
              className="lib-hero-backdrop-layer"
              data-phase="active"
              style={{ backgroundImage: backdropGradient }}
            />
            <div className="opus-hero-backdrop-scrim" />
          </div>

          <header className="opus-work-hero-stage opus-composer-hero-stage">
            <div className="opus-work-hero-inner-wrap">
              <div className="opus-detail-nav">
                <button
                  type="button"
                  className="opus-back-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onBack}
                >
                  <ArrowLeft size={14} strokeWidth={1.8} aria-hidden="true" />
                  <span>Back to Composers</span>
                </button>
              </div>

              <div className="opus-composer-detail-head">
                <div className="opus-composer-detail-portrait">
                  <ComposerPortrait name={composer.name} deathYear={composer.deathYear} size="lg" />
                </div>

                <div className="opus-composer-detail-copy">
                  {eyebrowParts.length > 0 && (
                    <div className="opus-composer-detail-eyebrow">{eyebrowParts.join(' · ')}</div>
                  )}
                  <h1 className="opus-composer-detail-name">{composer.name}</h1>
                  <div className="opus-composer-detail-meta">
                    {composer.lifespan && (
                      <span className="opus-composer-detail-lifespan">{composer.lifespan}</span>
                    )}
                    {composer.lifespan && <span className="opus-meta-dot"> · </span>}
                    <span>{countsParts}</span>
                  </div>

                  {works.length > 0 && (
                    <div className="opus-composer-detail-actions">
                      <button
                        type="button"
                        className="opus-rec-play-btn opus-album-play-btn"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handlePlayAllClick}
                      >
                        <Play
                          size={14}
                          fill="currentColor"
                          style={{ marginLeft: 1 }}
                          aria-hidden="true"
                        />
                        <span>Play All</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </header>
        </div>

        <div className="opus-work-detail-body opus-composer-detail-body">
          <section
            className="opus-list-section opus-composer-works-section"
            aria-label="Composer works"
          >
            <div className="opus-controls-bar opus-composer-works-controls">
              <div className="opus-composer-works-controls-left">
                <div className="opus-section-heading opus-work-section-heading">
                  <span>Works</span>
                  <span className="opus-section-count">{visibleWorks.length}</span>
                </div>

                {availableForms.length > 1 && (
                  <div
                    className="opus-open-tabs"
                    role="group"
                    aria-label="Filter composer works by form"
                  >
                    <button
                      type="button"
                      className={`opus-open-tab ${effectiveForm === 'all' ? 'is-active' : ''}`}
                      aria-pressed={effectiveForm === 'all'}
                      onClick={() => setSelectedForm('all')}
                    >
                      All
                    </button>
                    {availableForms.map(({ form, label }) => {
                      const active = effectiveForm === form;
                      return (
                        <button
                          key={form}
                          type="button"
                          className={`opus-open-tab ${active ? 'is-active' : ''}`}
                          aria-pressed={active}
                          onClick={() => setSelectedForm(active ? 'all' : form)}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="opus-composer-works-controls-right">
                <div className="opus-open-tabs" role="radiogroup" aria-label="Sort composer works">
                  {SORT_OPTIONS.map((opt) => {
                    const active = sortMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`opus-open-tab ${active ? 'is-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setSortMode(opt.value)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <span className="opus-controls-divider" aria-hidden="true" />

                <div
                  className="opus-open-tabs"
                  role="radiogroup"
                  aria-label="Composer works view mode"
                >
                  {VIEW_MODE_OPTIONS.map((opt) => {
                    const active = viewMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`opus-open-tab ${active ? 'is-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setViewMode(opt.value)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {viewMode === 'list' ? (
              <div className="opus-list" role="list" aria-label="Composer works list">
                {visibleWorks.map((work) => {
                  const primaryRec = work.recordings[0];
                  if (!primaryRec) return null;

                  const isCurrent = playingWorkKey === work.workKey;
                  const formLabel = formatFormLabel(work.form);
                  const showCatalog = Boolean(
                    work.catalogNumber &&
                    !work.title.toLowerCase().includes(work.catalogNumber.toLowerCase()),
                  );
                  const credits = formatRecordingCredits(primaryRec);
                  const techSpec = formatClassicalTechSpec(
                    primaryRec.codecSummary,
                    primaryRec.bitDepth,
                    primaryRec.maxSampleRate,
                  );
                  const subParts = [formLabel, credits || primaryRec.albumTitle].filter(Boolean);

                  return (
                    <div
                      key={work.workKey}
                      role="listitem"
                      className={`opus-row opus-work-row ${isCurrent ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
                    >
                      <button
                        type="button"
                        className="opus-row-cover-btn"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onPlayRecording(primaryRec)}
                        aria-label={`Play ${work.title}`}
                        title={`Play ${work.title}`}
                      >
                        <CoverArt
                          path={primaryRec.coverTrackPath}
                          cacheVersion={cacheVersion}
                          alt={primaryRec.albumTitle || work.title}
                          className="opus-work-row-cover"
                          iconSize={16}
                        />
                        <span className="opus-row-cover-play" aria-hidden="true">
                          <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                        </span>
                      </button>

                      <button
                        type="button"
                        className="opus-row-main-btn"
                        onClick={() =>
                          onSelectWork(work.workKey, { compare: work.recordingCount >= 2 })
                        }
                      >
                        <div className="opus-row-work">
                          {work.title}
                          {showCatalog && (
                            <span className="opus-row-catalog"> · {work.catalogNumber}</span>
                          )}
                        </div>
                        {subParts.length > 0 && (
                          <div className="opus-row-sub">{subParts.join(' · ')}</div>
                        )}
                      </button>

                      <div className="opus-row-tech">
                        <span className="opus-tech-meta">
                          {pluralizeClassical(work.recordingCount, 'recording', 'recordings')}
                        </span>
                        <span className="opus-tech-dur">
                          {[formatWorkDuration(primaryRec.totalDuration), techSpec]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                className="opus-works-gallery opus-composer-works-grid"
                role="list"
                aria-label="Composer works grid"
              >
                {visibleWorks.map((work) => {
                  const primaryRec = work.recordings[0];
                  if (!primaryRec) return null;

                  const isCurrent = playingWorkKey === work.workKey;
                  const formLabel = formatFormLabel(work.form);
                  const durationLabel = formatWorkDuration(primaryRec.totalDuration);
                  const subLine = [formLabel, durationLabel].filter(Boolean).join(' · ');

                  return (
                    <article
                      key={work.workKey}
                      role="listitem"
                      className={`opus-work-card opus-works-gallery-card ${isCurrent ? 'is-playing' : ''}`}
                      tabIndex={0}
                      aria-label={work.title}
                      onClick={() =>
                        onSelectWork(work.workKey, { compare: work.recordingCount >= 2 })
                      }
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          onSelectWork(work.workKey, { compare: work.recordingCount >= 2 });
                        }
                      }}
                    >
                      <div className="opus-work-card-art-wrap opus-works-gallery-art-wrap">
                        <CoverArt
                          path={primaryRec.coverTrackPath}
                          cacheVersion={cacheVersion}
                          alt={primaryRec.albumTitle || work.title}
                          className="opus-work-card-cover"
                          iconSize={42}
                        />
                        <button
                          type="button"
                          className="album-card-play"
                          title={`Play ${work.title}`}
                          aria-label={`Play ${work.title}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onPlayRecording(primaryRec);
                          }}
                        >
                          <Play
                            size={16}
                            fill="currentColor"
                            style={{ marginLeft: 1 }}
                            aria-hidden="true"
                          />
                        </button>
                        {work.recordingCount >= 2 && (
                          <span className="opus-work-card-badge">
                            <Layers size={10} strokeWidth={1.9} aria-hidden="true" />
                            <span>
                              {pluralizeClassical(work.recordingCount, 'recording', 'recordings')}
                            </span>
                          </span>
                        )}
                      </div>

                      <div className="opus-work-card-meta">
                        <div className="opus-work-card-title" title={work.title}>
                          {work.title}
                        </div>
                        {subLine && <div className="opus-work-card-sub">{subLine}</div>}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Discreet Related Albums strip */}
          {relatedAlbums.length > 0 && onSelectAlbum && (
            <section className="opus-related-section" aria-label="Related albums">
              <div className="opus-section-heading">
                <span>Albums</span>
                <span className="opus-section-count">{relatedAlbums.length}</span>
              </div>
              <div className="opus-related-albums-strip" role="list" aria-label="Composer albums">
                {relatedAlbums.map((alb) => (
                  <button
                    key={alb.id}
                    type="button"
                    role="listitem"
                    className="opus-related-album-chip"
                    onClick={() => onSelectAlbum(alb.id)}
                  >
                    <CoverArt
                      path={alb.coverTrackPath}
                      cacheVersion={cacheVersion}
                      alt={alb.title}
                      className="opus-related-album-cover"
                      iconSize={16}
                    />
                    <span className="opus-related-album-copy">
                      <span className="opus-related-album-title">{alb.title}</span>
                      {alb.year && <span className="opus-related-album-year">{alb.year}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Discreet Related Performers strip */}
          {relatedPerformers.length > 0 && onSelectPerformer && (
            <section className="opus-related-section" aria-label="Related performers">
              <div className="opus-section-heading">
                <span>Performers</span>
                <span className="opus-section-count">{relatedPerformers.length}</span>
              </div>
              <div
                className="opus-related-performers-strip"
                role="list"
                aria-label="Composer performers"
              >
                {relatedPerformers.map((perf) => (
                  <button
                    key={`${perf.role}:${perf.id}`}
                    type="button"
                    role="listitem"
                    className="opus-related-performer-link"
                    onClick={() => onSelectPerformer(perf.id, perf.role)}
                  >
                    <span className="opus-related-performer-name">{perf.name}</span>
                    <span className="opus-related-performer-role">
                      {perf.instrumentLabel || CLASSICAL_PERFORMER_ROLE_LABELS[perf.role]}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  },
);

OpusComposerDetailView.displayName = 'OpusComposerDetailView';
