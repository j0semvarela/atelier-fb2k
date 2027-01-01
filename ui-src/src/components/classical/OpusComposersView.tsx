import React, { useMemo, useState } from 'react';
import type { ClassicalLibraryIndex, ClassicalPeriod } from '@/classical/types';
import {
  CLASSICAL_PERIOD_LABELS,
  CLASSICAL_PERIOD_ORDER,
  formatPeriodLabel,
  pluralizeClassical,
} from '@/classical/labels';
import { ComposerPortrait } from '@/components/classical/ComposerPortrait';

export type ComposerSortMode = 'last-name' | 'chronological' | 'most-works';

export interface OpusComposersViewProps {
  classicalIndex: ClassicalLibraryIndex;
  onSelectComposer: (composerId: string) => void;
}

const COMPOSER_SORT_OPTIONS: readonly { value: ComposerSortMode; label: string }[] = [
  { value: 'last-name', label: 'Last name' },
  { value: 'chronological', label: 'Chronological' },
  { value: 'most-works', label: 'Most works' },
];

export const OpusComposersView: React.FC<OpusComposersViewProps> = React.memo(
  ({ classicalIndex, onSelectComposer }) => {
    const [selectedPeriod, setSelectedPeriod] = useState<ClassicalPeriod | 'all'>('all');
    const [sortMode, setSortMode] = useState<ComposerSortMode>('last-name');

    const allComposers = useMemo(
      () => Array.from(classicalIndex.byComposer.values()),
      [classicalIndex],
    );

    const availablePeriods = useMemo(() => {
      const counts = new Map<ClassicalPeriod, number>();
      for (let i = 0; i < allComposers.length; i++) {
        const p = allComposers[i].period;
        if (p === 'unknown') continue;
        counts.set(p, (counts.get(p) ?? 0) + 1);
      }
      return CLASSICAL_PERIOD_ORDER.filter((p) => (counts.get(p) ?? 0) > 0).map((period) => ({
        period,
        label: CLASSICAL_PERIOD_LABELS[period],
        count: counts.get(period) ?? 0,
      }));
    }, [allComposers]);

    const effectivePeriod: ClassicalPeriod | 'all' =
      selectedPeriod === 'all' || availablePeriods.some((p) => p.period === selectedPeriod)
        ? selectedPeriod
        : 'all';

    const visibleComposers = useMemo(() => {
      const filtered =
        effectivePeriod === 'all'
          ? allComposers
          : allComposers.filter((c) => c.period === effectivePeriod);

      const copy = [...filtered];
      if (sortMode === 'chronological') {
        copy.sort((a, b) => {
          const yearA = a.birthYear ?? Number.POSITIVE_INFINITY;
          const yearB = b.birthYear ?? Number.POSITIVE_INFINITY;
          if (yearA !== yearB) return yearA - yearB;
          return a.sortName.localeCompare(b.sortName);
        });
      } else if (sortMode === 'most-works') {
        copy.sort((a, b) => {
          if (b.workCount !== a.workCount) return b.workCount - a.workCount;
          if (b.recordingCount !== a.recordingCount) return b.recordingCount - a.recordingCount;
          return a.sortName.localeCompare(b.sortName);
        });
      } else {
        copy.sort((a, b) => a.sortName.localeCompare(b.sortName));
      }
      return copy;
    }, [allComposers, effectivePeriod, sortMode]);

    return (
      <div className="opus-composers-view">
        <div className="opus-controls-bar">
          <div className="opus-period-filters" role="group" aria-label="Filter composers by period">
            {availablePeriods.length > 0 && (
              <>
                <button
                  type="button"
                  className={`opus-open-tab ${effectivePeriod === 'all' ? 'is-active' : ''}`}
                  aria-pressed={effectivePeriod === 'all'}
                  onClick={() => setSelectedPeriod('all')}
                >
                  All
                </button>
                {availablePeriods.map(({ period, label }) => {
                  const active = effectivePeriod === period;
                  return (
                    <button
                      key={period}
                      type="button"
                      className={`opus-open-tab ${active ? 'is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => setSelectedPeriod(active ? 'all' : period)}
                    >
                      {label}
                    </button>
                  );
                })}
              </>
            )}
          </div>

          <div className="opus-open-tabs" role="radiogroup" aria-label="Sort composers">
            {COMPOSER_SORT_OPTIONS.map((opt) => {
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
        </div>

        <div className="opus-composers-grid" role="list" aria-label="Composers">
          {visibleComposers.map((composer) => {
            const periodLabel = formatPeriodLabel(composer.period);
            const factualLine = [composer.lifespan, periodLabel].filter(Boolean).join(' · ');
            const countsLine = `${pluralizeClassical(composer.workCount, 'work', 'works')} · ${pluralizeClassical(composer.recordingCount, 'recording', 'recordings')}`;

            return (
              <button
                key={composer.id}
                type="button"
                role="listitem"
                className="opus-composer-tile"
                onClick={() => onSelectComposer(composer.id)}
                aria-label={`${composer.name}${composer.lifespan ? `, ${composer.lifespan}` : ''}`}
              >
                <div className="opus-composer-tile-portrait-wrap">
                  <ComposerPortrait name={composer.name} deathYear={composer.deathYear} size="md" />
                </div>
                <div className="opus-composer-tile-copy">
                  <div className="opus-composer-tile-name" title={composer.name}>
                    {composer.name}
                  </div>
                  {factualLine && <div className="opus-composer-tile-meta">{factualLine}</div>}
                  <div className="opus-composer-tile-counts">{countsLine}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  },
);

OpusComposersView.displayName = 'OpusComposersView';
