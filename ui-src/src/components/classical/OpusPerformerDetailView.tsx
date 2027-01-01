import React, { useMemo } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import type { ClassicalPerformerEntry, ClassicalRecordingEntry } from '@/classical/types';
import {
  CLASSICAL_PERFORMER_ROLE_LABELS,
  formatClassicalTechSpec,
  formatRecordingCredits,
  pluralizeClassical,
} from '@/classical/labels';
import { CoverArt } from '@/components/CoverArt';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { formatDuration, formatTotalDuration } from '@/utils/format';

export interface OpusPerformerDetailViewProps {
  performer: ClassicalPerformerEntry;
  recordings: readonly ClassicalRecordingEntry[];
  playingRecordingId: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onBack: () => void;
  onSelectWork: (workKey: string, opts?: { compare?: boolean }) => void;
  onSelectComposer?: (composerId: string) => void;
  onPlayRecording: (recording: ClassicalRecordingEntry, startMovementIndex?: number) => void;
}

function formatRecordingDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return formatDuration(seconds);
  return formatTotalDuration(seconds);
}

export const OpusPerformerDetailView: React.FC<OpusPerformerDetailViewProps> = React.memo(
  ({
    performer,
    recordings,
    playingRecordingId,
    isPlaying,
    cacheVersion,
    onBack,
    onSelectWork,
    onSelectComposer,
    onPlayRecording,
  }) => {
    const roleLabel = performer.instrumentLabel || CLASSICAL_PERFORMER_ROLE_LABELS[performer.role];

    const sortedRecordings = useMemo(() => {
      const copy = [...recordings];
      copy.sort((a, b) => {
        const ya = a.yearNum > 0 ? a.yearNum : -1;
        const yb = b.yearNum > 0 ? b.yearNum : -1;
        if (ya !== yb) return yb - ya;
        const compCmp = a.composerName.localeCompare(b.composerName);
        if (compCmp !== 0) return compCmp;
        return a.workTitle.localeCompare(b.workTitle);
      });
      return copy;
    }, [recordings]);

    const featuredCovers = useMemo(() => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (let i = 0; i < sortedRecordings.length; i++) {
        const path = sortedRecordings[i].coverTrackPath;
        if (!path || seen.has(path)) continue;
        seen.add(path);
        out.push(path);
        if (out.length >= 4) break;
      }
      return out;
    }, [sortedRecordings]);

    const factualSummary = `${pluralizeClassical(performer.recordingCount, 'recording', 'recordings')} · ${pluralizeClassical(performer.workCount, 'work', 'works')}`;

    return (
      <div className="opus-performer-detail">
        <div className="opus-detail-nav">
          <button
            type="button"
            className="opus-back-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onBack}
          >
            <ArrowLeft size={14} strokeWidth={1.8} aria-hidden="true" />
            <span>Back to Performers</span>
          </button>
        </div>

        <header className="opus-performer-detail-head">
          <div className="opus-performer-detail-art">
            {featuredCovers.length >= 4 ? (
              <div className="opus-performer-mosaic opus-performer-mosaic--4">
                {featuredCovers.slice(0, 4).map((coverPath, idx) => (
                  <CoverArt
                    key={`detail-c-${idx}`}
                    path={coverPath}
                    cacheVersion={cacheVersion}
                    alt=""
                    className="opus-performer-mosaic-cell"
                    iconSize={18}
                  />
                ))}
              </div>
            ) : featuredCovers.length >= 2 ? (
              <div className="opus-performer-mosaic opus-performer-mosaic--2">
                {featuredCovers.slice(0, 2).map((coverPath, idx) => (
                  <CoverArt
                    key={`detail-c-${idx}`}
                    path={coverPath}
                    cacheVersion={cacheVersion}
                    alt=""
                    className="opus-performer-mosaic-cell"
                    iconSize={22}
                  />
                ))}
              </div>
            ) : (
              <CoverArt
                path={featuredCovers[0]}
                cacheVersion={cacheVersion}
                alt={performer.name}
                className="opus-performer-cover"
                iconSize={38}
              />
            )}
          </div>

          <div className="opus-composer-detail-copy">
            <div className="opus-composer-detail-eyebrow">{roleLabel}</div>
            <h1 className="opus-composer-detail-name">{performer.name}</h1>
            <div className="opus-composer-detail-meta">{factualSummary}</div>
          </div>
        </header>

        <section className="opus-list-section" aria-label="Performer recordings">
          <div className="opus-section-heading">
            <span>Recordings</span>
            <span className="opus-section-count">{sortedRecordings.length}</span>
          </div>

          <div className="opus-performer-recordings-list" role="list" aria-label="Recordings">
            {sortedRecordings.map((rec) => {
              const isCurrent = playingRecordingId === rec.id;
              const techSpec = formatClassicalTechSpec(
                rec.codecSummary,
                rec.bitDepth,
                rec.maxSampleRate,
              );
              const credits = formatRecordingCredits(rec);
              const duration = formatRecordingDuration(rec.totalDuration);
              const metaFacts = [
                rec.year,
                rec.trackCount > 1
                  ? pluralizeClassical(rec.trackCount, 'movement', 'movements')
                  : '',
                duration,
              ].filter(Boolean);
              const showCatalog = Boolean(
                rec.catalogNumber &&
                !rec.workTitle.toLowerCase().includes(rec.catalogNumber.toLowerCase()),
              );

              return (
                <article
                  key={rec.id}
                  role="listitem"
                  className={`opus-performer-rec-row ${isCurrent ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
                >
                  <div className="opus-performer-rec-cover-wrap">
                    <CoverArt
                      path={rec.coverTrackPath}
                      cacheVersion={cacheVersion}
                      alt={rec.albumTitle || rec.workTitle}
                      className="opus-performer-rec-cover"
                      iconSize={26}
                    />
                    {isCurrent && isPlaying && (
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

                  <div className="opus-performer-rec-body">
                    {onSelectComposer ? (
                      <button
                        type="button"
                        className="opus-inline-composer-btn"
                        onClick={() => onSelectComposer(rec.composerId)}
                      >
                        {rec.composerName}
                      </button>
                    ) : (
                      <div className="opus-row-composer">{rec.composerName}</div>
                    )}

                    <button
                      type="button"
                      className="opus-performer-rec-work-btn"
                      onClick={() => onSelectWork(rec.workKey)}
                    >
                      <span>{rec.workTitle}</span>
                      {showCatalog && (
                        <span className="opus-row-catalog"> · {rec.catalogNumber}</span>
                      )}
                    </button>

                    {(credits || rec.albumTitle) && (
                      <div className="opus-performer-rec-sub">
                        {credits || rec.albumTitle}
                        {credits && rec.albumTitle && rec.albumTitle !== rec.workTitle
                          ? ` · ${rec.albumTitle}`
                          : ''}
                      </div>
                    )}

                    <div className="opus-recording-meta">
                      {metaFacts.length > 0 && (
                        <span className="opus-recording-facts">{metaFacts.join(' · ')}</span>
                      )}
                      {techSpec && (
                        <span className={`opus-recording-tech ${rec.isHiRes ? 'is-hires' : ''}`}>
                          {rec.isLossless && (
                            <LosslessWaveGlyph
                              className="opus-recording-wave"
                              width={14}
                              height={10}
                            />
                          )}
                          <span>{techSpec}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="opus-performer-rec-actions">
                    <button
                      type="button"
                      className="opus-rec-play-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPlayRecording(rec, 0)}
                      aria-label={`Play Work: ${rec.workTitle}`}
                    >
                      <Play
                        size={13}
                        fill="currentColor"
                        style={{ marginLeft: 1 }}
                        aria-hidden="true"
                      />
                      <span>Play Work</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>
    );
  },
);

OpusPerformerDetailView.displayName = 'OpusPerformerDetailView';
