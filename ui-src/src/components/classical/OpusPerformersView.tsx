import React, { useMemo, useState } from 'react';
import type { ClassicalLibraryIndex, ClassicalPerformerRole } from '@/classical/types';
import { CLASSICAL_PERFORMER_ROLE_LABELS, pluralizeClassical } from '@/classical/labels';
import { PerformerPortrait } from '@/components/classical/PerformerPortrait';

export type PerformerRoleFilter = 'all' | ClassicalPerformerRole;
export type PerformerSortMode = 'most-recordings' | 'name';

export interface OpusPerformersViewProps {
  classicalIndex: ClassicalLibraryIndex;
  cacheVersion?: number;
  onSelectPerformer: (performerId: string, role: ClassicalPerformerRole) => void;
}

const PERFORMER_SORT_OPTIONS: readonly { value: PerformerSortMode; label: string }[] = [
  { value: 'most-recordings', label: 'Most recordings' },
  { value: 'name', label: 'Name' },
];

export const OpusPerformersView: React.FC<OpusPerformersViewProps> = React.memo(
  ({ classicalIndex, onSelectPerformer }) => {
    const [roleFilter, setRoleFilter] = useState<PerformerRoleFilter>('all');
    const [sortMode, setSortMode] = useState<PerformerSortMode>('most-recordings');

    const { conductors, ensembles, soloists, allPerformers } = useMemo(() => {
      const conds = Array.from(classicalIndex.performers.conductors.values());
      const enss = Array.from(classicalIndex.performers.ensembles.values());
      const sols = Array.from(classicalIndex.performers.soloists.values());
      return {
        conductors: conds,
        ensembles: enss,
        soloists: sols,
        allPerformers: [...conds, ...enss, ...sols],
      };
    }, [classicalIndex]);

    const roleOptions = useMemo<readonly { value: PerformerRoleFilter; label: string }[]>(
      () => [
        { value: 'all', label: `All (${allPerformers.length})` },
        { value: 'conductor', label: `Conductors (${conductors.length})` },
        { value: 'ensemble', label: `Orchestras & Ensembles (${ensembles.length})` },
        { value: 'soloist', label: `Soloists (${soloists.length})` },
      ],
      [allPerformers.length, conductors.length, ensembles.length, soloists.length],
    );

    const visiblePerformers = useMemo(() => {
      const source =
        roleFilter === 'conductor'
          ? conductors
          : roleFilter === 'ensemble'
            ? ensembles
            : roleFilter === 'soloist'
              ? soloists
              : allPerformers;

      const copy = [...source];
      if (sortMode === 'name') {
        copy.sort((a, b) => {
          const cmp = a.name.localeCompare(b.name);
          if (cmp !== 0) return cmp;
          return a.role.localeCompare(b.role);
        });
      } else {
        copy.sort((a, b) => {
          if (b.recordingCount !== a.recordingCount) return b.recordingCount - a.recordingCount;
          if (b.workCount !== a.workCount) return b.workCount - a.workCount;
          const cmp = a.name.localeCompare(b.name);
          if (cmp !== 0) return cmp;
          return a.role.localeCompare(b.role);
        });
      }
      return copy;
    }, [roleFilter, sortMode, conductors, ensembles, soloists, allPerformers]);

    return (
      <div className="opus-performers-view">
        <div className="opus-controls-bar opus-performers-controls">
          <div className="opus-open-tabs" role="radiogroup" aria-label="Filter performers by role">
            {roleOptions.map((opt) => {
              const active = roleFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`opus-open-tab ${active ? 'is-active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setRoleFilter(opt.value)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="opus-open-tabs" role="radiogroup" aria-label="Sort performers">
            {PERFORMER_SORT_OPTIONS.map((opt) => {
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

        {visiblePerformers.length === 0 ? (
          <div className="empty-state compact opus-empty-state">
            <h2 className="opus-empty-title">No performers in this role</h2>
            <p>
              {roleFilter === 'all'
                ? 'No performer credits were indexed from your classical library yet.'
                : 'No recordings in your library match this performer role.'}
            </p>
          </div>
        ) : (
          <div className="opus-performers-grid" role="list" aria-label="Performers">
            {visiblePerformers.map((performer) => {
              const instrumentLabel =
                performer.instrumentLabel || CLASSICAL_PERFORMER_ROLE_LABELS[performer.role];
              const countsLine = `${pluralizeClassical(performer.recordingCount, 'recording', 'recordings')} · ${pluralizeClassical(performer.workCount, 'work', 'works')}`;
              const tileKey = `${performer.role}:${performer.id}`;

              return (
                <button
                  key={tileKey}
                  type="button"
                  role="listitem"
                  className="opus-performer-tile"
                  onClick={() => onSelectPerformer(performer.id, performer.role)}
                  aria-label={`${performer.name}, ${instrumentLabel}`}
                >
                  <div className="opus-composer-tile-portrait-wrap">
                    <PerformerPortrait
                      name={performer.name}
                      instrumentLabel={instrumentLabel}
                      size="md"
                    />
                  </div>

                  <div className="opus-performer-tile-copy">
                    <div className="opus-performer-tile-name" title={performer.name}>
                      {performer.name}
                    </div>
                    <div className="opus-performer-tile-role">{instrumentLabel}</div>
                    <div className="opus-performer-tile-counts">{countsLine}</div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  },
);

OpusPerformersView.displayName = 'OpusPerformersView';
