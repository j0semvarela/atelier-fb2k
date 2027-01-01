import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, Check, ChevronDown, Disc3, Play } from 'lucide-react';
import type { ClassicalAlbumEntry, ClassicalLibraryIndex } from '@/classical/types';
import { pluralizeClassical } from '@/classical/labels';
import { CoverArt } from '@/components/CoverArt';
import { ThinSlider } from '@/components/ThinSlider';
import { useDismissable } from '@/hooks/useDismissable';
import { formatSampleRate } from '@/utils/format';
import { clamp } from '@/utils/math';
import { usePersistedState } from '@/utils/storage';

export type OpusAlbumSortMode = 'title-asc' | 'artist-asc' | 'year-desc' | 'year-asc';
export type OpusAlbumFilterMode = 'all' | 'box-sets';

export interface OpusAlbumsViewProps {
  classicalIndex: ClassicalLibraryIndex;
  playingAlbumId: string | null;
  isPlaying: boolean;
  cacheVersion: number;
  onSelectAlbum: (albumId: string) => void;
  onPlayAlbum: (album: ClassicalAlbumEntry, startIndex?: number) => void;
}

const OPUS_ALBUM_SORT_KEY = 'atelier.opusAlbumSortMode';
const OPUS_COVER_SIZE_KEY = 'atelier.opusCoverSize';

const ALBUM_SORT_OPTIONS: readonly { value: OpusAlbumSortMode; label: string }[] = [
  { value: 'title-asc', label: 'Title A–Z' },
  { value: 'artist-asc', label: 'Composer / Artist' },
  { value: 'year-desc', label: 'Newest' },
  { value: 'year-asc', label: 'Oldest' },
];

const SORT_VALUES: readonly OpusAlbumSortMode[] = [
  'title-asc',
  'artist-asc',
  'year-desc',
  'year-asc',
];

const sanitizeAlbumSortMode = (v: unknown): OpusAlbumSortMode =>
  SORT_VALUES.includes(v as OpusAlbumSortMode) ? (v as OpusAlbumSortMode) : 'title-asc';

const sanitizeCoverSize = (v: unknown): number => clamp(typeof v === 'number' ? v : 216, 156, 284);

function formatCompactAlbumQuality(album: ClassicalAlbumEntry): string {
  const sr = formatSampleRate(album.maxSampleRate);
  if (album.isDsd) return sr || 'DSD';
  if (album.bitDepth && sr) return `${album.bitDepth}-bit/${sr.replace(/\s+/g, '')}`;
  if (sr) return sr.replace(/\s+/g, '');
  return album.codecSummary;
}

function getAlbumPrimaryCredit(album: ClassicalAlbumEntry): string {
  if (album.composerNames.length > 0) {
    if (album.composerNames.length <= 2) return album.composerNames.join(', ');
    return `${album.composerNames.slice(0, 2).join(', ')} +${album.composerNames.length - 2}`;
  }
  return album.albumArtist;
}

function getAlbumArtistSortKey(album: ClassicalAlbumEntry): string {
  if (album.composerNames.length > 0) return album.composerNames[0];
  return album.albumArtist || album.title;
}

export const OpusAlbumsView: React.FC<OpusAlbumsViewProps> = React.memo(
  ({ classicalIndex, playingAlbumId, isPlaying, cacheVersion, onSelectAlbum, onPlayAlbum }) => {
    const [sortMode, setSortMode] = usePersistedState<OpusAlbumSortMode>(
      OPUS_ALBUM_SORT_KEY,
      'title-asc',
      sanitizeAlbumSortMode,
    );
    const [coverSize, setCoverSize] = usePersistedState<number>(
      OPUS_COVER_SIZE_KEY,
      216,
      sanitizeCoverSize,
    );
    const [filterMode, setFilterMode] = useState<OpusAlbumFilterMode>('all');
    const [sortMenuOpen, setSortMenuOpen] = useState(false);
    const sortMenuRef = useRef<HTMLDivElement>(null);

    const closeSortMenu = useCallback(() => setSortMenuOpen(false), []);
    useDismissable(sortMenuOpen, sortMenuRef, closeSortMenu);

    const allAlbums = classicalIndex.albums;
    const boxSetCount = useMemo(
      () => allAlbums.reduce((acc, a) => acc + (a.isBoxSet ? 1 : 0), 0),
      [allAlbums],
    );
    const hasBoxSets = boxSetCount > 0;
    const effectiveFilter: OpusAlbumFilterMode = hasBoxSets ? filterMode : 'all';

    const filterOptions = useMemo<readonly { value: OpusAlbumFilterMode; label: string }[]>(
      () => [
        { value: 'all', label: `All (${allAlbums.length})` },
        { value: 'box-sets', label: `Box Sets (${boxSetCount})` },
      ],
      [allAlbums.length, boxSetCount],
    );

    const visibleAlbums = useMemo(() => {
      const filtered =
        effectiveFilter === 'box-sets' ? allAlbums.filter((a) => a.isBoxSet) : allAlbums;

      const copy = [...filtered];
      copy.sort((a, b) => {
        if (sortMode === 'artist-asc') {
          const cmp = getAlbumArtistSortKey(a).localeCompare(getAlbumArtistSortKey(b));
          if (cmp !== 0) return cmp;
          const tCmp = a.title.localeCompare(b.title);
          if (tCmp !== 0) return tCmp;
          return a.id.localeCompare(b.id);
        }
        if (sortMode === 'year-desc') {
          const ya = a.yearNum > 0 ? a.yearNum : -1;
          const yb = b.yearNum > 0 ? b.yearNum : -1;
          if (ya !== yb) return yb - ya;
          const tCmp = a.title.localeCompare(b.title);
          if (tCmp !== 0) return tCmp;
          return a.id.localeCompare(b.id);
        }
        if (sortMode === 'year-asc') {
          const ya = a.yearNum > 0 ? a.yearNum : Number.POSITIVE_INFINITY;
          const yb = b.yearNum > 0 ? b.yearNum : Number.POSITIVE_INFINITY;
          if (ya !== yb) return ya - yb;
          const tCmp = a.title.localeCompare(b.title);
          if (tCmp !== 0) return tCmp;
          return a.id.localeCompare(b.id);
        }
        const tCmp = a.title.localeCompare(b.title);
        if (tCmp !== 0) return tCmp;
        if (a.yearNum !== b.yearNum) return b.yearNum - a.yearNum;
        return a.id.localeCompare(b.id);
      });
      return copy;
    }, [allAlbums, effectiveFilter, sortMode]);

    const activeSortLabel =
      ALBUM_SORT_OPTIONS.find((opt) => opt.value === sortMode)?.label ?? 'Title A–Z';

    const gridStyle = useMemo(
      () =>
        ({
          '--opus-album-card-min': `${coverSize}px`,
        }) as React.CSSProperties,
      [coverSize],
    );

    return (
      <div className="opus-albums-view">
        <div className="opus-controls-bar opus-albums-controls">
          <div className="opus-albums-controls-left">
            {hasBoxSets && (
              <div className="opus-open-tabs" role="radiogroup" aria-label="Filter albums">
                {filterOptions.map((opt) => {
                  const active = effectiveFilter === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`opus-open-tab ${active ? 'is-active' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setFilterMode(opt.value)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}
            <span className="opus-albums-count">
              {pluralizeClassical(visibleAlbums.length, 'album', 'albums')}
            </span>
          </div>

          <div className="opus-albums-controls-right">
            <div className="sort-dropdown" ref={sortMenuRef}>
              <button
                type="button"
                className={`sort-dropdown-trigger opus-filter-trigger ${sortMenuOpen ? 'is-open' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={sortMenuOpen}
                aria-label="Sort albums"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setSortMenuOpen((prev) => !prev)}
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

              {sortMenuOpen && (
                <div className="sort-dropdown-menu" role="listbox" aria-label="Sort albums options">
                  <div className="sort-dropdown-menu-scroll">
                    {ALBUM_SORT_OPTIONS.map((opt) => {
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
                            setSortMenuOpen(false);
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

            <div className="opus-cover-size-control" title={`Cover size: ${coverSize}px`}>
              <span className="opus-cover-size-label" aria-hidden="true">
                Size
              </span>
              <ThinSlider
                min={156}
                max={284}
                step={4}
                value={coverSize}
                onChange={setCoverSize}
                ariaLabel="Album cover size"
                className="opus-cover-size-slider"
              />
            </div>
          </div>
        </div>

        <div
          className="opus-albums-grid"
          role="list"
          aria-label="Albums & Box Sets"
          style={gridStyle}
        >
          {visibleAlbums.map((album) => {
            const isCurrent = playingAlbumId === album.id;
            const primaryCredit = getAlbumPrimaryCredit(album);
            const qualityTag = formatCompactAlbumQuality(album);
            const metaLine = [album.year, qualityTag].filter(Boolean).join(' · ');

            return (
              <article
                key={album.id}
                role="listitem"
                className={`album-card opus-album-card ${isCurrent ? 'is-playing' : ''}`}
                tabIndex={0}
                aria-label={`Open album ${album.title}`}
                onClick={() => onSelectAlbum(album.id)}
                onDoubleClick={() => onPlayAlbum(album, 0)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectAlbum(album.id);
                  }
                }}
              >
                <div className="album-card-art-wrap opus-album-card-art-wrap">
                  <CoverArt
                    path={album.coverTrackPath}
                    cacheVersion={cacheVersion}
                    alt={album.title}
                    className="album-card-cover opus-album-card-cover"
                    iconSize={Math.round(coverSize * 0.24)}
                  />
                  <button
                    type="button"
                    className="album-card-play"
                    title={`Play ${album.title}`}
                    aria-label={`Play ${album.title}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayAlbum(album, 0);
                    }}
                  >
                    <Play
                      size={16}
                      fill="currentColor"
                      style={{ marginLeft: 1 }}
                      aria-hidden="true"
                    />
                  </button>

                  {album.discCount > 1 && (
                    <span className="opus-album-disc-badge">
                      <Disc3 size={10} strokeWidth={1.9} aria-hidden="true" />
                      <span>{album.discCount} discs</span>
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

                <div className="opus-album-card-meta">
                  <div className="opus-album-card-title" title={album.title}>
                    {album.title}
                  </div>
                  {primaryCredit && (
                    <div className="opus-album-card-artist" title={primaryCredit}>
                      {primaryCredit}
                    </div>
                  )}
                  {metaLine && <div className="opus-album-card-specs">{metaLine}</div>}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    );
  },
);

OpusAlbumsView.displayName = 'OpusAlbumsView';
