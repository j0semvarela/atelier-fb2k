import React from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import type {
  ClassicalComposerEntry,
  ClassicalRecordingEntry,
  ClassicalWorkEntry,
} from '@/classical/types';
import {
  formatClassicalTechSpec,
  formatFormLabel,
  formatPeriodLabel,
  formatRecordingCredits,
  pluralizeClassical,
} from '@/classical/labels';
import { CoverArt } from '@/components/CoverArt';
import { ComposerPortrait } from '@/components/classical/ComposerPortrait';
import { formatDuration } from '@/utils/format';

export interface OpusComposerDetailViewProps {
  composer: ClassicalComposerEntry;
  works: readonly ClassicalWorkEntry[];
  playingWorkKey: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onBack: () => void;
  onSelectWork: (workKey: string, opts?: { compare?: boolean }) => void;
  onPlayRecording: (recording: ClassicalRecordingEntry) => void;
}

export const OpusComposerDetailView: React.FC<OpusComposerDetailViewProps> = React.memo(
  ({
    composer,
    works,
    playingWorkKey,
    isPlaying,
    cacheVersion,
    onBack,
    onSelectWork,
    onPlayRecording,
  }) => {
    const periodLabel = formatPeriodLabel(composer.period);
    const eyebrowParts = [periodLabel, composer.nationality].filter(Boolean);
    const factualSummary = [
      composer.lifespan,
      pluralizeClassical(composer.workCount, 'work', 'works'),
      pluralizeClassical(composer.recordingCount, 'recording', 'recordings'),
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <div className="opus-composer-detail">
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

        <header className="opus-composer-detail-head">
          <div className="opus-composer-detail-portrait">
            <ComposerPortrait name={composer.name} deathYear={composer.deathYear} size="lg" />
          </div>

          <div className="opus-composer-detail-copy">
            {eyebrowParts.length > 0 && (
              <div className="opus-composer-detail-eyebrow">{eyebrowParts.join(' · ')}</div>
            )}
            <h1 className="opus-composer-detail-name">{composer.name}</h1>
            {factualSummary && <div className="opus-composer-detail-meta">{factualSummary}</div>}
          </div>
        </header>

        <section
          className="opus-list-section opus-composer-works-section"
          aria-label="Composer works"
        >
          <div className="opus-section-heading">
            <span>Works</span>
            <span className="opus-section-count">{works.length}</span>
          </div>

          <div className="opus-list">
            {works.map((work) => {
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
                      {[formatDuration(primaryRec.totalDuration), techSpec]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    );
  },
);

OpusComposerDetailView.displayName = 'OpusComposerDetailView';
