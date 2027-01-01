import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, Check, ChevronDown, Layers, Play, X } from 'lucide-react';
import type {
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
import { CoverArt } from '@/components/CoverArt';
import { useDismissable } from '@/hooks/useDismissable';
import { formatDuration, formatTotalDuration } from '@/utils/format';

export type WorksSortMode = 'composer' | 'title' | 'recordings' | 'duration';
export type WorksViewMode = 'catalog' | 'gallery';

export interface OpusWorkFilter {
  period?: ClassicalPeriod;
  form?: ClassicalForm;
}

export interface OpusWorksViewProps {
  classicalIndex: ClassicalLibraryIndex;
  filter: OpusWorkFilter | null;
  onFilterChange: (next: OpusWorkFilter | null) => void;
  playingWorkKey: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onSelectWork: (workKey: string, opts?: { compare?: boolean }) => void;
  onSelectComposer?: (composerId: string) => void;
  onPlayRecording: (recording: ClassicalRecordingEntry, startMovementIndex?: number) => void;
}

type OpenMenuKind = 'period' | 'form' | 'sort' | null;

const VIEW_MODE_OPTIONS: readonly { value: WorksViewMode; label: string }[] = [
  { value: 'catalog', label: 'Catalog' },
  { value: 'gallery', label: 'Gallery' },
];

const SORT_OPTIONS: readonly { value: WorksSortMode; label: string }[] = [
  { value: 'composer', label: 'Composer' },
  { value: 'title', label: 'Title' },
  { value: 'recordings', label: 'Recordings' },
  { value: 'duration', label: 'Duration' },
];

interface ComposerWorkGroup {
  composerId: string;
  composerName: string;
  composer: ClassicalComposerEntry | undefined;
  works: ClassicalWorkEntry[];
}

function formatWorkDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return formatDuration(seconds);
  return formatTotalDuration(seconds);
}

function getPrimaryDuration(work: ClassicalWorkEntry): number {
  return work.recordings[0]?.totalDuration ?? 0;
}

export const OpusWorksView: React.FC<OpusWorksViewProps> = React.memo(
  ({
    classicalIndex,
    filter,
    onFilterChange,
    playingWorkKey,
    isPlaying,
    cacheVersion,
    onSelectWork,
    onSelectComposer,
    onPlayRecording,
  }) => {
    const [sortMode, setSortMode] = useState<WorksSortMode>('composer');
    const [viewMode, setViewMode] = useState<WorksViewMode>('catalog');
    const [openMenu, setOpenMenu] = useState<OpenMenuKind>(null);

    const periodMenuRef = useRef<HTMLDivElement>(null);
    const formMenuRef = useRef<HTMLDivElement>(null);
    const sortMenuRef = useRef<HTMLDivElement>(null);

    const closeMenu = useCallback(() => setOpenMenu(null), []);
    useDismissable(openMenu === 'period', periodMenuRef, closeMenu);
    useDismissable(openMenu === 'form', formMenuRef, closeMenu);
    useDismissable(openMenu === 'sort', sortMenuRef, closeMenu);

    const allWorks = useMemo(
      () => Array.from(classicalIndex.byWork.values()).filter((w) => w.recordings.length > 0),
      [classicalIndex],
    );

    const availablePeriods = useMemo(() => {
      const counts = new Map<ClassicalPeriod, number>();
      for (let i = 0; i < allWorks.length; i++) {
        const p = allWorks[i].period;
        if (p === 'unknown') continue;
        counts.set(p, (counts.get(p) ?? 0) + 1);
      }
      return CLASSICAL_PERIOD_ORDER.filter((p) => (counts.get(p) ?? 0) > 0).map((period) => ({
        period,
        label: CLASSICAL_PERIOD_LABELS[period],
        count: counts.get(period) ?? 0,
      }));
    }, [allWorks]);

    const availableForms = useMemo(() => {
      const counts = new Map<ClassicalForm, number>();
      for (let i = 0; i < allWorks.length; i++) {
        const f = allWorks[i].form;
        if (f === 'other') continue;
        counts.set(f, (counts.get(f) ?? 0) + 1);
      }
      return CLASSICAL_FORM_ORDER.filter((f) => (counts.get(f) ?? 0) > 0).map((form) => ({
        form,
        label: CLASSICAL_FORM_LABELS[form],
        count: counts.get(form) ?? 0,
      }));
    }, [allWorks]);

    const activePeriod = filter?.period;
    const activeForm = filter?.form;
    const hasActiveFilter = Boolean(activePeriod || activeForm);

    const handleSelectPeriod = useCallback(
      (nextPeriod: ClassicalPeriod | undefined) => {
        setOpenMenu(null);
        const next: OpusWorkFilter = {};
        if (nextPeriod) next.period = nextPeriod;
        if (activeForm) next.form = activeForm;
        onFilterChange(next.period || next.form ? next : null);
      },
      [activeForm, onFilterChange],
    );

    const handleSelectForm = useCallback(
      (nextForm: ClassicalForm | undefined) => {
        setOpenMenu(null);
        const next: OpusWorkFilter = {};
        if (activePeriod) next.period = activePeriod;
        if (nextForm) next.form = nextForm;
        onFilterChange(next.period || next.form ? next : null);
      },
      [activePeriod, onFilterChange],
    );

    const handleClearFilters = useCallback(() => {
      setOpenMenu(null);
      onFilterChange(null);
    }, [onFilterChange]);

    const visibleWorks = useMemo(() => {
      const filtered = hasActiveFilter
        ? allWorks.filter((w) => {
            if (activePeriod && w.period !== activePeriod) return false;
            if (activeForm && w.form !== activeForm) return false;
            return true;
          })
        : allWorks;

      const copy = [...filtered];
      const getComposerSort = (w: ClassicalWorkEntry) =>
        classicalIndex.byComposer.get(w.composerId)?.sortName ?? w.composerName;

      if (sortMode === 'title') {
        copy.sort((a, b) => {
          const cmp = a.title.localeCompare(b.title);
          if (cmp !== 0) return cmp;
          return getComposerSort(a).localeCompare(getComposerSort(b));
        });
      } else if (sortMode === 'recordings') {
        copy.sort((a, b) => {
          if (b.recordingCount !== a.recordingCount) return b.recordingCount - a.recordingCount;
          const cmp = getComposerSort(a).localeCompare(getComposerSort(b));
          if (cmp !== 0) return cmp;
          return a.title.localeCompare(b.title);
        });
      } else if (sortMode === 'duration') {
        copy.sort((a, b) => {
          const diff = getPrimaryDuration(b) - getPrimaryDuration(a);
          if (diff !== 0) return diff;
          return a.title.localeCompare(b.title);
        });
      } else {
        copy.sort((a, b) => {
          const cmp = getComposerSort(a).localeCompare(getComposerSort(b));
          if (cmp !== 0) return cmp;
          return a.title.localeCompare(b.title);
        });
      }
      return copy;
    }, [allWorks, hasActiveFilter, activePeriod, activeForm, sortMode, classicalIndex]);

    const groupedByComposer = useMemo<ComposerWorkGroup[]>(() => {
      if (sortMode !== 'composer') return [];
      const groups: ComposerWorkGroup[] = [];
      let current: ComposerWorkGroup | null = null;

      for (let i = 0; i < visibleWorks.length; i++) {
        const work = visibleWorks[i];
        if (!current || current.composerId !== work.composerId) {
          current = {
            composerId: work.composerId,
            composerName: work.composerName,
            composer: classicalIndex.byComposer.get(work.composerId),
            works: [work],
          };
          groups.push(current);
        } else {
          current.works.push(work);
        }
      }
      return groups;
    }, [visibleWorks, sortMode, classicalIndex]);

    const periodTriggerLabel = activePeriod
      ? `Period: ${CLASSICAL_PERIOD_LABELS[activePeriod]}`
      : 'All periods';
    const formTriggerLabel = activeForm
      ? `Form: ${CLASSICAL_FORM_LABELS[activeForm]}`
      : 'All forms';
    const activeSortLabel = SORT_OPTIONS.find((opt) => opt.value === sortMode)?.label ?? 'Composer';

    const renderCatalogRow = (work: ClassicalWorkEntry, showComposerInline: boolean) => {
      const primaryRec = work.recordings[0];
      if (!primaryRec) return null;

      const isCurrent = playingWorkKey === work.workKey;
      const formLabel = formatFormLabel(work.form);
      const showCatalog = Boolean(
        work.catalogNumber && !work.title.toLowerCase().includes(work.catalogNumber.toLowerCase()),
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
          aria-label={`${work.title} by ${work.composerName}`}
          className={`opus-row opus-work-row opus-catalog-row ${isCurrent ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
        >
          <button
            type="button"
            className="opus-row-cover-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPlayRecording(primaryRec, 0)}
            aria-label={`Play Work: ${work.title}`}
            title={`Play Work: ${work.title}`}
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

          <div className="opus-row-main">
            {showComposerInline &&
              (onSelectComposer ? (
                <button
                  type="button"
                  className="opus-inline-composer-btn"
                  onClick={() => onSelectComposer(work.composerId)}
                >
                  {work.composerName}
                </button>
              ) : (
                <div className="opus-row-composer">{work.composerName}</div>
              ))}
            <button
              type="button"
              className="opus-row-main-btn"
              onClick={() => onSelectWork(work.workKey, { compare: work.recordingCount >= 2 })}
            >
              <div className="opus-row-work">
                {work.title}
                {showCatalog && <span className="opus-row-catalog"> · {work.catalogNumber}</span>}
              </div>
              {subParts.length > 0 && <div className="opus-row-sub">{subParts.join(' · ')}</div>}
            </button>
          </div>

          <div className="opus-row-tech">
            <span className="opus-tech-meta">
              {pluralizeClassical(work.recordingCount, 'recording', 'recordings')}
            </span>
            <span className="opus-tech-dur">
              {[formatWorkDuration(primaryRec.totalDuration), techSpec].filter(Boolean).join(' · ')}
            </span>
          </div>
        </div>
      );
    };

    return (
      <div className="opus-works-view">
        <div className="opus-controls-bar opus-works-controls">
          <div className="opus-works-filters" role="group" aria-label="Filter works">
            <div className="sort-dropdown" ref={periodMenuRef}>
              <button
                type="button"
                className={`sort-dropdown-trigger opus-filter-trigger ${openMenu === 'period' ? 'is-open' : ''} ${activePeriod ? 'is-filtered' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={openMenu === 'period'}
                aria-label="Filter works by period"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setOpenMenu((prev) => (prev === 'period' ? null : 'period'))}
              >
                <span>{periodTriggerLabel}</span>
                <ChevronDown
                  size={13}
                  strokeWidth={1.8}
                  className="sort-chevron"
                  aria-hidden="true"
                />
              </button>
              {openMenu === 'period' && (
                <div
                  className="sort-dropdown-menu opus-dropdown-menu-left"
                  role="listbox"
                  aria-label="Period options"
                >
                  <div className="sort-dropdown-menu-scroll">
                    <button
                      type="button"
                      role="option"
                      aria-selected={!activePeriod}
                      className={`sort-dropdown-option ${!activePeriod ? 'is-selected' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSelectPeriod(undefined)}
                    >
                      <span>All periods</span>
                      <span className="sort-option-check">
                        {!activePeriod && <Check size={13} strokeWidth={2} aria-hidden="true" />}
                      </span>
                    </button>
                    {availablePeriods.map(({ period, label, count }) => {
                      const selected = activePeriod === period;
                      return (
                        <button
                          key={period}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`sort-dropdown-option ${selected ? 'is-selected' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleSelectPeriod(period)}
                        >
                          <span>{label}</span>
                          <span className="opus-dropdown-option-right">
                            <span className="opus-dropdown-option-count">{count}</span>
                            <span className="sort-option-check">
                              {selected && <Check size={13} strokeWidth={2} aria-hidden="true" />}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="sort-dropdown" ref={formMenuRef}>
              <button
                type="button"
                className={`sort-dropdown-trigger opus-filter-trigger ${openMenu === 'form' ? 'is-open' : ''} ${activeForm ? 'is-filtered' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={openMenu === 'form'}
                aria-label="Filter works by form"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setOpenMenu((prev) => (prev === 'form' ? null : 'form'))}
              >
                <span>{formTriggerLabel}</span>
                <ChevronDown
                  size={13}
                  strokeWidth={1.8}
                  className="sort-chevron"
                  aria-hidden="true"
                />
              </button>
              {openMenu === 'form' && (
                <div
                  className="sort-dropdown-menu opus-dropdown-menu-left"
                  role="listbox"
                  aria-label="Form options"
                >
                  <div className="sort-dropdown-menu-scroll">
                    <button
                      type="button"
                      role="option"
                      aria-selected={!activeForm}
                      className={`sort-dropdown-option ${!activeForm ? 'is-selected' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSelectForm(undefined)}
                    >
                      <span>All forms</span>
                      <span className="sort-option-check">
                        {!activeForm && <Check size={13} strokeWidth={2} aria-hidden="true" />}
                      </span>
                    </button>
                    {availableForms.map(({ form, label, count }) => {
                      const selected = activeForm === form;
                      return (
                        <button
                          key={form}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`sort-dropdown-option ${selected ? 'is-selected' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleSelectForm(form)}
                        >
                          <span>{label}</span>
                          <span className="opus-dropdown-option-right">
                            <span className="opus-dropdown-option-count">{count}</span>
                            <span className="sort-option-check">
                              {selected && <Check size={13} strokeWidth={2} aria-hidden="true" />}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                className="opus-clear-filter-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleClearFilters}
              >
                <X size={12} strokeWidth={2} aria-hidden="true" />
                <span>Clear filter</span>
              </button>
            )}

            <span className="opus-works-count">
              {pluralizeClassical(visibleWorks.length, 'work', 'works')}
            </span>
          </div>

          <div className="opus-works-right-controls">
            <div className="sort-dropdown" ref={sortMenuRef}>
              <button
                type="button"
                className={`sort-dropdown-trigger opus-filter-trigger ${openMenu === 'sort' ? 'is-open' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={openMenu === 'sort'}
                aria-label="Sort works"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setOpenMenu((prev) => (prev === 'sort' ? null : 'sort'))}
              >
                <ArrowUpDown
                  size={13}
                  strokeWidth={1.75}
                  className="sort-icon"
                  aria-hidden="true"
                />
                <span>{activeSortLabel}</span>
                <ChevronDown
                  size={13}
                  strokeWidth={1.8}
                  className="sort-chevron"
                  aria-hidden="true"
                />
              </button>
              {openMenu === 'sort' && (
                <div className="sort-dropdown-menu" role="listbox" aria-label="Sort works options">
                  <div className="sort-dropdown-menu-scroll">
                    {SORT_OPTIONS.map((opt) => {
                      const selected = sortMode === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`sort-dropdown-option ${selected ? 'is-selected' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setSortMode(opt.value);
                            setOpenMenu(null);
                          }}
                        >
                          <span>{opt.label}</span>
                          <span className="sort-option-check">
                            {selected && <Check size={13} strokeWidth={2} aria-hidden="true" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <span className="opus-controls-divider" aria-hidden="true" />

            <div className="opus-open-tabs" role="radiogroup" aria-label="Works view mode">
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

        {visibleWorks.length === 0 ? (
          <div className="empty-state compact opus-empty-state">
            <h2 className="opus-empty-title">No matching works</h2>
            <p>No works match the current period and form filters.</p>
            {hasActiveFilter && (
              <div className="empty-actions">
                <button
                  type="button"
                  className="btn-secondary opus-empty-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleClearFilters}
                >
                  <span>Reset filters</span>
                </button>
              </div>
            )}
          </div>
        ) : viewMode === 'catalog' ? (
          sortMode === 'composer' ? (
            <div className="opus-works-catalog" role="list" aria-label="Works catalog">
              {groupedByComposer.map((group) => {
                const periodLabel = group.composer ? formatPeriodLabel(group.composer.period) : '';
                const composerSub = [group.composer?.lifespan, periodLabel]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <section
                    key={group.composerId}
                    className="opus-catalog-composer-group"
                    aria-label={group.composerName}
                  >
                    <div className="opus-catalog-composer-head">
                      {onSelectComposer ? (
                        <button
                          type="button"
                          className="opus-catalog-composer-btn"
                          onClick={() => onSelectComposer(group.composerId)}
                        >
                          {group.composerName}
                        </button>
                      ) : (
                        <span className="opus-catalog-composer-name">{group.composerName}</span>
                      )}
                      {composerSub && (
                        <span className="opus-catalog-composer-sub">{composerSub}</span>
                      )}
                    </div>
                    <div className="opus-list">
                      {group.works.map((work) => renderCatalogRow(work, false))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="opus-list opus-works-catalog" role="list" aria-label="Works catalog">
              {visibleWorks.map((work) => renderCatalogRow(work, true))}
            </div>
          )
        ) : (
          <div className="opus-works-gallery" role="list" aria-label="Works gallery">
            {visibleWorks.map((work) => {
              const primaryRec = work.recordings[0];
              if (!primaryRec) return null;

              const isCurrent = playingWorkKey === work.workKey;
              const formLabel = formatFormLabel(work.form);
              const durationLabel = formatWorkDuration(primaryRec.totalDuration);
              const showCatalog = Boolean(
                work.catalogNumber &&
                !work.title.toLowerCase().includes(work.catalogNumber.toLowerCase()),
              );
              const subLine = [showCatalog ? work.catalogNumber : '', formLabel, durationLabel]
                .filter(Boolean)
                .join(' · ');

              return (
                <article
                  key={work.workKey}
                  role="listitem"
                  className={`opus-work-card opus-works-gallery-card ${isCurrent ? 'is-playing' : ''}`}
                  tabIndex={0}
                  aria-label={`${work.title} by ${work.composerName}`}
                  onClick={() => onSelectWork(work.workKey, { compare: work.recordingCount >= 2 })}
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
                      iconSize={44}
                    />
                    <button
                      type="button"
                      className="album-card-play"
                      title={`Play Work: ${work.title}`}
                      aria-label={`Play Work: ${work.title}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayRecording(primaryRec, 0);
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
                    {onSelectComposer ? (
                      <button
                        type="button"
                        className="opus-work-card-composer opus-work-card-composer--btn"
                        title={work.composerName}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectComposer(work.composerId);
                        }}
                      >
                        {work.composerName}
                      </button>
                    ) : (
                      <div className="opus-work-card-composer" title={work.composerName}>
                        {work.composerName}
                      </div>
                    )}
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
      </div>
    );
  },
);

OpusWorksView.displayName = 'OpusWorksView';
