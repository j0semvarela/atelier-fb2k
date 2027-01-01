import React, { useMemo, useState } from 'react';
import type {
  ClassicalLibraryIndex,
  ClassicalPerformerEntry,
  ClassicalPerformerRole,
} from '@/classical/types';
import { CLASSICAL_PERFORMER_ROLE_LABELS, pluralizeClassical } from '@/classical/labels';
import { CoverArt } from '@/components/CoverArt';
import { SegmentedControl, type SegmentedOption } from '@/components/FloatingControls';

export type PerformerRoleFilter = 'all' | ClassicalPerformerRole;
export type PerformerSortMode = 'most-recordings' | 'name';

export interface OpusPerformersViewProps {
  classicalIndex: ClassicalLibraryIndex;
  cacheVersion: number;
  onSelectPerformer: (performerId: string, role: ClassicalPerformerRole) => void;
}

const PERFORMER_SORT_OPTIONS: readonly SegmentedOption<PerformerSortMode>[] = [
  { value: 'most-recordings', label: 'Most recordings' },
  { value: 'name', label: 'Name' },
];

function collectPerformerCovers(
  performer: ClassicalPerformerEntry,
  classicalIndex: ClassicalLibraryIndex,
): string[] {
  const seen = new Set<string>();
  const covers: string[] = [];
  for (let i = 0; i < performer.recordingIds.length; i++) {
    const rec = classicalIndex.recordingsById.get(performer.recordingIds[i]);
    if (!rec || !rec.coverTrackPath) continue;
    if (seen.has(rec.coverTrackPath)) continue;
    seen.add(rec.coverTrackPath);
    covers.push(rec.coverTrackPath);
    if (covers.length >= 4) break;
  }
  return covers;
}

export const OpusPerformersView: React.FC<OpusPerformersViewProps> = React.memo(
  ({ classicalIndex, cacheVersion, onSelectPerformer }) => {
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

    const roleOptions = useMemo<readonly SegmentedOption<PerformerRoleFilter>[]>(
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
          <div className="opus-sort-seg-wrap opus-performer-role-seg">
            <SegmentedControl
              options={roleOptions}
              value={roleFilter}
              onChange={setRoleFilter}
              ariaLabel="Filter performers by role"
            />
          </div>

          <div className="opus-sort-seg-wrap">
            <SegmentedControl
              options={PERFORMER_SORT_OPTIONS}
              value={sortMode}
              onChange={setSortMode}
              ariaLabel="Sort performers"
            />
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
              const covers = collectPerformerCovers(performer, classicalIndex);
              const roleLabel =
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
                  aria-label={`${performer.name}, ${roleLabel}`}
                >
                  <div className="opus-performer-art-wrap">
                    {covers.length >= 4 ? (
                      <div className="opus-performer-mosaic opus-performer-mosaic--4">
                        {covers.slice(0, 4).map((coverPath, idx) => (
                          <CoverArt
                            key={`${tileKey}-c-${idx}`}
                            path={coverPath}
                            cacheVersion={cacheVersion}
                            alt=""
                            className="opus-performer-mosaic-cell"
                            iconSize={20}
                          />
                        ))}
                      </div>
                    ) : covers.length >= 2 ? (
                      <div className="opus-performer-mosaic opus-performer-mosaic--2">
                        {covers.slice(0, 2).map((coverPath, idx) => (
                          <CoverArt
                            key={`${tileKey}-c-${idx}`}
                            path={coverPath}
                            cacheVersion={cacheVersion}
                            alt=""
                            className="opus-performer-mosaic-cell"
                            iconSize={24}
                          />
                        ))}
                      </div>
                    ) : (
                      <CoverArt
                        path={covers[0]}
                        cacheVersion={cacheVersion}
                        alt={performer.name}
                        className="opus-performer-cover"
                        iconSize={36}
                      />
                    )}
                  </div>

                  <div className="opus-performer-tile-copy">
                    <div className="opus-performer-tile-name" title={performer.name}>
                      {performer.name}
                    </div>
                    <div className="opus-performer-tile-role">{roleLabel}</div>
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
