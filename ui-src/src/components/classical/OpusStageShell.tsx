import React, { useMemo, useState } from 'react';
import { Play, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type { Track } from '@/types/models';
import {
  type ClassicalAlbumEntry,
  type ClassicalLibraryIndex,
  type ClassicalPerformerRole,
  type ClassicalRecordingEntry,
  type ClassicalSearchResult,
  type ClassicalSection,
} from '@/classical';
import { CoverArt } from '@/components/CoverArt';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import { playAlbumTracks } from '@/services/fbActions';
import { formatDuration, formatSampleRate, trackKey } from '@/utils/format';

export interface OpusStageShellProps {
  classicalIndex: ClassicalLibraryIndex;
  activeSection: ClassicalSection;
  searchQuery: string;
  searchResult: ClassicalSearchResult | null;
  isHydrating: boolean;
  currentTrack: Track | null;
  isPlaying: boolean;
  cacheVersion: number;
  onOpenOpusSettings: () => void;
}

const SECTION_TITLES: Record<ClassicalSection, string> = {
  explore: 'Explorar',
  composers: 'Compositores',
  works: 'Obras',
  performers: 'Intérpretes',
  albums: 'Álbumes y Box Sets',
};

const PERFORMER_ROLE_LABELS: Record<ClassicalPerformerRole, string> = {
  conductor: 'Director',
  ensemble: 'Orquesta / Ensamble',
  soloist: 'Solista',
};

function formatRecordingCredits(rec: ClassicalRecordingEntry): string {
  const parts: string[] = [];
  if (rec.conductors.length > 0) parts.push(rec.conductors.join(', '));
  if (rec.ensembles.length > 0) parts.push(rec.ensembles.join(', '));
  if (rec.soloists.length > 0) parts.push(rec.soloists.join(', '));
  return parts.join(' · ');
}

function formatTechSpec(
  codecSummary: string,
  bitDepth: number | null,
  maxSampleRate: number,
): string {
  const parts: string[] = [];
  if (codecSummary) parts.push(codecSummary);
  const sr = formatSampleRate(maxSampleRate);
  if (bitDepth && sr) {
    parts.push(`${bitDepth}-bit / ${sr}`);
  } else if (sr) {
    parts.push(sr);
  }
  return parts.join(' · ');
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export const OpusStageShell: React.FC<OpusStageShellProps> = React.memo(
  ({
    classicalIndex,
    activeSection,
    searchQuery,
    searchResult,
    isHydrating,
    currentTrack,
    isPlaying,
    cacheVersion,
    onOpenOpusSettings,
  }) => {
    const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
    useSmoothWheelScroll(scrollEl);

    const trimmedQuery = searchQuery.trim();
    const currentKey = currentTrack ? trackKey(currentTrack) : null;
    const currentLookup = currentKey ? classicalIndex.byTrackKey.get(currentKey) : undefined;
    const playingRecordingId = currentLookup?.recordingId ?? null;
    const playingAlbumId = currentLookup
      ? (classicalIndex.recordingsById.get(currentLookup.recordingId)?.albumId ?? null)
      : null;

    const allRecordings = useMemo(() => {
      if (classicalIndex.recentRecordings.length > 0) {
        return classicalIndex.recentRecordings;
      }
      return Array.from(classicalIndex.recordingsById.values());
    }, [classicalIndex]);

    const composersList = useMemo(
      () => Array.from(classicalIndex.byComposer.values()),
      [classicalIndex],
    );

    const worksList = useMemo(() => Array.from(classicalIndex.byWork.values()), [classicalIndex]);

    const performersList = useMemo(
      () => [
        ...Array.from(classicalIndex.performers.conductors.values()),
        ...Array.from(classicalIndex.performers.ensembles.values()),
        ...Array.from(classicalIndex.performers.soloists.values()),
      ],
      [classicalIndex],
    );

    const handlePlayRecording = (recording: ClassicalRecordingEntry) => {
      const tracks = recording.movements.map((m) => m.track.track);
      if (tracks.length > 0) {
        void playAlbumTracks(tracks, 0);
      }
    };

    const handlePlayAlbum = (album: ClassicalAlbumEntry) => {
      const tracks = album.tracks.map((t) => t.track);
      if (tracks.length > 0) {
        void playAlbumTracks(tracks, 0);
      }
    };

    const renderRecordingRow = (rec: ClassicalRecordingEntry) => {
      const isCurrent = playingRecordingId === rec.id;
      const credits = formatRecordingCredits(rec);
      const spec = formatTechSpec(rec.codecSummary, rec.bitDepth, rec.maxSampleRate);
      return (
        <div
          key={rec.id}
          className={`opus-row ${isCurrent ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
        >
          <button
            type="button"
            className="opus-row-play-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePlayRecording(rec)}
            aria-label={`Reproducir ${rec.workTitle}`}
            title={`Reproducir ${rec.workTitle}`}
          >
            <Play size={13} fill="currentColor" strokeWidth={1.8} aria-hidden="true" />
          </button>
          <CoverArt
            path={rec.coverTrackPath}
            cacheVersion={cacheVersion}
            alt={rec.albumTitle || rec.workTitle}
            className="opus-row-cover"
            iconSize={15}
          />
          <div className="opus-row-main">
            <div className="opus-row-composer">{rec.composerName}</div>
            <div className="opus-row-work">
              {rec.workTitle}
              {rec.catalogNumber && !rec.workTitle.includes(rec.catalogNumber) && (
                <span className="opus-row-catalog"> · {rec.catalogNumber}</span>
              )}
            </div>
            {(credits || rec.albumTitle) && (
              <div className="opus-row-sub">
                {credits || rec.albumTitle}
                {rec.year ? ` · ${rec.year}` : ''}
              </div>
            )}
          </div>
          <div className="opus-row-tech">
            {spec && <span className="opus-tech-meta">{spec}</span>}
            <span className="opus-tech-dur">
              {rec.trackCount > 1 ? `${rec.trackCount} mov. · ` : ''}
              {formatDuration(rec.totalDuration)}
            </span>
          </div>
        </div>
      );
    };

    const renderAlbumRow = (album: ClassicalAlbumEntry) => {
      const isCurrent = playingAlbumId === album.id;
      const spec = formatTechSpec(album.codecSummary, album.bitDepth, album.maxSampleRate);
      const subtitleParts = [
        album.composerNames.slice(0, 2).join(', ') || album.albumArtist,
        album.year,
        album.discCount > 1 ? `${album.discCount} discos` : '',
      ].filter(Boolean);

      return (
        <div
          key={album.id}
          className={`opus-row ${isCurrent ? 'is-current' : ''} ${isCurrent && isPlaying ? 'is-playing' : ''}`}
        >
          <button
            type="button"
            className="opus-row-play-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePlayAlbum(album)}
            aria-label={`Reproducir álbum ${album.title}`}
            title={`Reproducir ${album.title}`}
          >
            <Play size={13} fill="currentColor" strokeWidth={1.8} aria-hidden="true" />
          </button>
          <CoverArt
            path={album.coverTrackPath}
            cacheVersion={cacheVersion}
            alt={album.title}
            className="opus-row-cover"
            iconSize={15}
          />
          <div className="opus-row-main">
            <div className="opus-row-work">{album.title}</div>
            {subtitleParts.length > 0 && (
              <div className="opus-row-sub">{subtitleParts.join(' · ')}</div>
            )}
          </div>
          <div className="opus-row-tech">
            {spec && <span className="opus-tech-meta">{spec}</span>}
            <span className="opus-tech-dur">
              {pluralize(album.trackCount, 'pista', 'pistas')} ·{' '}
              {formatDuration(album.totalDuration)}
            </span>
          </div>
        </div>
      );
    };

    const headingTitle = trimmedQuery
      ? `Resultados para “${trimmedQuery}”`
      : SECTION_TITLES[activeSection];

    const summaryLine = `${pluralize(classicalIndex.composerCount, 'compositor', 'compositores')} · ${pluralize(classicalIndex.workCount, 'obra', 'obras')} · ${pluralize(classicalIndex.recordingCount, 'grabación', 'grabaciones')}`;

    const isEmpty = classicalIndex.trackCount === 0;

    return (
      <div className="opus-stage" data-opus-section={activeSection}>
        <div ref={setScrollEl} className="opus-stage-scroll">
          <div className="opus-stage-inner">
            <header className="opus-stage-header">
              <div className="opus-stage-header-copy">
                <h1 className="opus-stage-title">{headingTitle}</h1>
                <div className="opus-stage-summary">
                  <span>{summaryLine}</span>
                  {isHydrating && (
                    <span className="opus-hydrating-note" role="status">
                      <span className="opus-meta-dot" aria-hidden="true">
                        ·
                      </span>
                      <RefreshCw size={12} className="spin-icon" aria-hidden="true" />
                      <span>Indexando metadatos clásicos…</span>
                    </span>
                  )}
                </div>
              </div>

              {!isEmpty && (
                <button
                  type="button"
                  className="opus-header-settings-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onOpenOpusSettings}
                >
                  <SlidersHorizontal size={13} strokeWidth={1.8} aria-hidden="true" />
                  <span>Configurar Opus</span>
                </button>
              )}
            </header>

            {isEmpty ? (
              <div className="empty-state opus-empty-state">
                {isHydrating ? (
                  <>
                    <RefreshCw size={24} className="spin-icon muted-icon" aria-hidden="true" />
                    <h2 className="opus-empty-title">Indexando biblioteca clásica…</h2>
                    <p>Leyendo etiquetas de compositor, obra y movimiento desde foobar2000.</p>
                  </>
                ) : (
                  <>
                    <h2 className="opus-empty-title">Tu biblioteca de Opus está vacía</h2>
                    <p>
                      Asigna tus carpetas de música clásica o ajusta los géneros incluidos para
                      separar tu repertorio clásico sin duplicar la biblioteca de foobar2000.
                    </p>
                    <div className="empty-actions">
                      <button
                        type="button"
                        className="btn-secondary opus-empty-btn"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onOpenOpusSettings}
                      >
                        <SlidersHorizontal size={14} strokeWidth={1.8} aria-hidden="true" />
                        <span>Configurar Opus</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : trimmedQuery && searchResult ? (
              searchResult.totalMatches === 0 ? (
                <div className="empty-state compact opus-empty-state">
                  <h2 className="opus-empty-title">Sin coincidencias</h2>
                  <p>
                    No se encontraron compositores, obras, intérpretes ni grabaciones para “
                    {trimmedQuery}”.
                  </p>
                </div>
              ) : (
                <div className="opus-sections-stack">
                  {searchResult.composers.length > 0 && (
                    <section className="opus-list-section" aria-label="Compositores coincidentes">
                      <div className="opus-section-heading">
                        <span>Compositores</span>
                        <span className="opus-section-count">{searchResult.composers.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.composers.map((composer) => (
                          <div key={composer.id} className="opus-row opus-row--text">
                            <div className="opus-row-main">
                              <div className="opus-row-work">{composer.name}</div>
                              {composer.lifespan && (
                                <div className="opus-row-sub">{composer.lifespan}</div>
                              )}
                            </div>
                            <div className="opus-row-tech">
                              <span className="opus-tech-dur">
                                {pluralize(composer.workCount, 'obra', 'obras')} ·{' '}
                                {pluralize(composer.recordingCount, 'grabación', 'grabaciones')}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {searchResult.works.length > 0 && (
                    <section className="opus-list-section" aria-label="Obras coincidentes">
                      <div className="opus-section-heading">
                        <span>Obras</span>
                        <span className="opus-section-count">{searchResult.works.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.works.map((work) => {
                          const firstRec = work.recordings[0];
                          return (
                            <div key={work.workKey} className="opus-row opus-row--text">
                              {firstRec && (
                                <button
                                  type="button"
                                  className="opus-row-play-btn"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => handlePlayRecording(firstRec)}
                                  aria-label={`Reproducir ${work.title}`}
                                >
                                  <Play
                                    size={13}
                                    fill="currentColor"
                                    strokeWidth={1.8}
                                    aria-hidden="true"
                                  />
                                </button>
                              )}
                              <div className="opus-row-main">
                                <div className="opus-row-composer">{work.composerName}</div>
                                <div className="opus-row-work">{work.title}</div>
                              </div>
                              <div className="opus-row-tech">
                                <span className="opus-tech-dur">
                                  {pluralize(work.recordingCount, 'grabación', 'grabaciones')}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {searchResult.recordings.length > 0 && (
                    <section className="opus-list-section" aria-label="Grabaciones coincidentes">
                      <div className="opus-section-heading">
                        <span>Grabaciones</span>
                        <span className="opus-section-count">{searchResult.recordings.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.recordings.map((rec) => renderRecordingRow(rec))}
                      </div>
                    </section>
                  )}

                  {searchResult.performers.length > 0 && (
                    <section className="opus-list-section" aria-label="Intérpretes coincidentes">
                      <div className="opus-section-heading">
                        <span>Intérpretes</span>
                        <span className="opus-section-count">{searchResult.performers.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.performers.map((performer) => (
                          <div key={performer.id} className="opus-row opus-row--text">
                            <div className="opus-row-main">
                              <div className="opus-row-work">{performer.name}</div>
                              <div className="opus-row-sub">
                                {PERFORMER_ROLE_LABELS[performer.role]}
                              </div>
                            </div>
                            <div className="opus-row-tech">
                              <span className="opus-tech-dur">
                                {pluralize(performer.recordingCount, 'grabación', 'grabaciones')}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {searchResult.albums.length > 0 && (
                    <section className="opus-list-section" aria-label="Álbumes coincidentes">
                      <div className="opus-section-heading">
                        <span>Álbumes</span>
                        <span className="opus-section-count">{searchResult.albums.length}</span>
                      </div>
                      <div className="opus-list">
                        {searchResult.albums.map((album) => renderAlbumRow(album))}
                      </div>
                    </section>
                  )}
                </div>
              )
            ) : (
              <div className="opus-sections-stack">
                {activeSection === 'composers' && (
                  <section className="opus-list-section" aria-label="Catálogo de compositores">
                    <div className="opus-section-heading">
                      <span>Compositores</span>
                      <span className="opus-section-count">{composersList.length}</span>
                    </div>
                    <div className="opus-list">
                      {composersList.map((composer) => (
                        <div key={composer.id} className="opus-row opus-row--text">
                          <div className="opus-row-main">
                            <div className="opus-row-work">{composer.name}</div>
                            {composer.lifespan && (
                              <div className="opus-row-sub">{composer.lifespan}</div>
                            )}
                          </div>
                          <div className="opus-row-tech">
                            <span className="opus-tech-dur">
                              {pluralize(composer.workCount, 'obra', 'obras')} ·{' '}
                              {pluralize(composer.recordingCount, 'grabación', 'grabaciones')}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {activeSection === 'works' && (
                  <section className="opus-list-section" aria-label="Catálogo de obras">
                    <div className="opus-section-heading">
                      <span>Obras</span>
                      <span className="opus-section-count">{worksList.length}</span>
                    </div>
                    <div className="opus-list">
                      {worksList.map((work) => {
                        const firstRec = work.recordings[0];
                        return (
                          <div key={work.workKey} className="opus-row opus-row--text">
                            {firstRec && (
                              <button
                                type="button"
                                className="opus-row-play-btn"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => handlePlayRecording(firstRec)}
                                aria-label={`Reproducir ${work.title}`}
                              >
                                <Play
                                  size={13}
                                  fill="currentColor"
                                  strokeWidth={1.8}
                                  aria-hidden="true"
                                />
                              </button>
                            )}
                            <div className="opus-row-main">
                              <div className="opus-row-composer">{work.composerName}</div>
                              <div className="opus-row-work">{work.title}</div>
                            </div>
                            <div className="opus-row-tech">
                              <span className="opus-tech-dur">
                                {pluralize(work.recordingCount, 'grabación', 'grabaciones')}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {activeSection === 'performers' && (
                  <section className="opus-list-section" aria-label="Directorio de intérpretes">
                    <div className="opus-section-heading">
                      <span>Intérpretes</span>
                      <span className="opus-section-count">{performersList.length}</span>
                    </div>
                    <div className="opus-list">
                      {performersList.map((performer) => (
                        <div key={performer.id} className="opus-row opus-row--text">
                          <div className="opus-row-main">
                            <div className="opus-row-work">{performer.name}</div>
                            <div className="opus-row-sub">
                              {PERFORMER_ROLE_LABELS[performer.role]}
                            </div>
                          </div>
                          <div className="opus-row-tech">
                            <span className="opus-tech-dur">
                              {pluralize(performer.recordingCount, 'grabación', 'grabaciones')}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {activeSection === 'albums' && (
                  <section className="opus-list-section" aria-label="Álbumes y Box Sets">
                    <div className="opus-section-heading">
                      <span>Álbumes y Box Sets</span>
                      <span className="opus-section-count">{classicalIndex.albums.length}</span>
                    </div>
                    <div className="opus-list">
                      {classicalIndex.albums.map((album) => renderAlbumRow(album))}
                    </div>
                  </section>
                )}

                {activeSection === 'explore' && (
                  <>
                    {allRecordings.length > 0 && (
                      <section className="opus-list-section" aria-label="Grabaciones recientes">
                        <div className="opus-section-heading">
                          <span>Grabaciones</span>
                          <span className="opus-section-count">{allRecordings.length}</span>
                        </div>
                        <div className="opus-list">
                          {allRecordings.slice(0, 30).map((rec) => renderRecordingRow(rec))}
                        </div>
                      </section>
                    )}

                    {classicalIndex.albums.length > 0 && (
                      <section className="opus-list-section" aria-label="Álbumes clásicos">
                        <div className="opus-section-heading">
                          <span>Álbumes</span>
                          <span className="opus-section-count">{classicalIndex.albums.length}</span>
                        </div>
                        <div className="opus-list">
                          {classicalIndex.albums.slice(0, 24).map((album) => renderAlbumRow(album))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  },
);

OpusStageShell.displayName = 'OpusStageShell';
