import React, { useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  GalleryHorizontalEnd,
  LayoutGrid,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { AlbumSortMode, SidebarFilter } from '@/types/models';
import { ThinSlider } from '@/components/ThinSlider';
import { useDismissable } from '@/hooks/useDismissable';

export type LibraryDisplayMode = 'grid' | 'showcase';

const SORT_OPTIONS: Array<{ value: AlbumSortMode; label: string }> = [
  { value: 'album-asc', label: 'Album (A–Z)' },
  { value: 'artist-asc', label: 'Artist (A–Z)' },
  { value: 'year-desc', label: 'Year (Newest)' },
  { value: 'year-asc', label: 'Year (Oldest)' },
];

interface LibrarySubbarProps {
  inline?: boolean;
  title: string;
  albumCount: number;
  totalTracks: number;
  trimmedSearch: string;
  activeFilter: SidebarFilter | null;
  filterTypeLabel: string;
  onClearFilter: () => void;
  sortMode: AlbumSortMode;
  onSortModeChange: (mode: AlbumSortMode) => void;
  displayMode: LibraryDisplayMode;
  isShowcaseActive: boolean;
  onDisplayModeChange: (mode: LibraryDisplayMode) => void;
  coverSize: number;
  onCoverSizeChange: (size: number) => void;
  pureArt: boolean;
  onTogglePureArt: () => void;
  isReloading: boolean;
  onReloadLibrary: () => void;
}

export const LibrarySubbar: React.FC<LibrarySubbarProps> = React.memo(
  ({
    inline = false,
    title,
    albumCount,
    totalTracks,
    trimmedSearch,
    activeFilter,
    filterTypeLabel,
    onClearFilter,
    sortMode,
    onSortModeChange,
    displayMode,
    isShowcaseActive,
    onDisplayModeChange,
    coverSize,
    onCoverSizeChange,
    pureArt,
    onTogglePureArt,
    isReloading,
    onReloadLibrary,
  }) => {
    const sortMenuRef = useRef<HTMLDivElement>(null);
    const viewMenuRef = useRef<HTMLDivElement>(null);
    const [sortMenuOpen, setSortMenuOpen] = useState(false);
    const [viewMenuOpen, setViewMenuOpen] = useState(false);

    useDismissable(sortMenuOpen, sortMenuRef, () => setSortMenuOpen(false));
    useDismissable(viewMenuOpen, viewMenuRef, () => setViewMenuOpen(false));

    const sortLabel = SORT_OPTIONS.find((o) => o.value === sortMode)?.label ?? 'Album (A–Z)';

    return (
      <div className={`library-subbar ${inline ? 'is-inline-catalog' : ''}`}>
        <div className="library-subbar-left">
          <h2 className="library-subbar-title">{title}</h2>
          <span className="library-subbar-count">
            {albumCount.toLocaleString()}
            {!trimmedSearch && !activeFilter && totalTracks > 0
              ? ` · ${totalTracks.toLocaleString()} tracks`
              : albumCount === 1
                ? ' album'
                : ' albums'}
          </span>
          {activeFilter && (
            <button
              type="button"
              className="active-filter-chip"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onClearFilter}
              title="Clear sidebar filter"
            >
              <span>{filterTypeLabel}</span>
              <X size={12} />
            </button>
          )}
        </div>

        <div className="library-subbar-right">
          <div className="sort-dropdown" ref={sortMenuRef}>
            <button
              type="button"
              className={`sort-dropdown-trigger ${sortMenuOpen ? 'is-open' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setViewMenuOpen(false);
                setSortMenuOpen((v) => !v);
              }}
              aria-haspopup="listbox"
              aria-expanded={sortMenuOpen}
              title="Sort albums"
            >
              <ArrowUpDown size={13} strokeWidth={1.7} className="sort-icon" />
              <span className="sort-dropdown-label">{sortLabel}</span>
              <ChevronDown size={13} strokeWidth={1.8} className="sort-chevron" />
            </button>

            {sortMenuOpen && (
              <div className="sort-dropdown-menu">
                <div className="sort-dropdown-menu-scroll" role="listbox" aria-label="Sort albums">
                  {SORT_OPTIONS.map((opt) => {
                    const isSelected = sortMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`sort-dropdown-option ${isSelected ? 'is-selected' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onSortModeChange(opt.value);
                          setSortMenuOpen(false);
                        }}
                      >
                        <span>{opt.label}</span>
                        <span className="sort-option-check">
                          {isSelected && <Check size={13} strokeWidth={2} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="view-options-wrap" ref={viewMenuRef}>
            <button
              type="button"
              className={`view-options-trigger ${viewMenuOpen || pureArt || isShowcaseActive ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setSortMenuOpen(false);
                setViewMenuOpen((v) => !v);
              }}
              aria-haspopup="dialog"
              aria-expanded={viewMenuOpen}
              title="View options"
              aria-label="View options"
            >
              <SlidersHorizontal size={14} strokeWidth={1.75} />
            </button>

            {viewMenuOpen && (
              <div className="view-options-menu" role="dialog" aria-label="View options">
                <div className="view-options-menu-scroll">
                  <div className="view-opt-section">
                    <span className="view-opt-label">Display</span>
                    <div className="view-opt-segment">
                      <button
                        type="button"
                        className={`view-opt-seg-btn ${displayMode === 'grid' ? 'is-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onDisplayModeChange('grid')}
                      >
                        <LayoutGrid size={13} />
                        <span>Gallery</span>
                      </button>
                      <button
                        type="button"
                        className={`view-opt-seg-btn ${displayMode === 'showcase' ? 'is-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onDisplayModeChange('showcase')}
                      >
                        <GalleryHorizontalEnd size={13} />
                        <span>Showcase</span>
                      </button>
                    </div>
                  </div>

                  {displayMode === 'grid' && (
                    <>
                      <div className="view-opt-section">
                        <div className="view-opt-row-head">
                          <span className="view-opt-label">Artwork Scale</span>
                          <span className="view-opt-val">{coverSize}px</span>
                        </div>
                        <ThinSlider
                          min={156}
                          max={284}
                          step={4}
                          value={coverSize}
                          onChange={onCoverSizeChange}
                          ariaLabel="Album cover size"
                          className="view-opt-slider"
                        />
                      </div>

                      <button
                        type="button"
                        className="view-opt-toggle-row"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onTogglePureArt}
                        role="switch"
                        aria-checked={pureArt}
                      >
                        <div className="view-opt-toggle-copy">
                          <span className="view-opt-toggle-title">Pure Art</span>
                          <span className="view-opt-toggle-sub">Reveal titles on hover</span>
                        </div>
                        <span className={`view-switch ${pureArt ? 'is-on' : ''}`}>
                          <span className="view-switch-thumb" />
                        </span>
                      </button>
                    </>
                  )}

                  <div className="view-opt-divider" />

                  <button
                    type="button"
                    className="view-opt-action-btn"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onReloadLibrary();
                      setViewMenuOpen(false);
                    }}
                    disabled={isReloading}
                  >
                    <RefreshCw
                      size={13}
                      strokeWidth={1.75}
                      className={isReloading ? 'spin-icon' : ''}
                    />
                    <span>{isReloading ? 'Reloading library…' : 'Reload Library'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  },
);

LibrarySubbar.displayName = 'LibrarySubbar';
