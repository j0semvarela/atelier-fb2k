import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AudioLines,
  Check,
  ChevronDown,
  Clock,
  Disc3,
  LayoutGrid,
  ListMusic,
  Music2,
  PanelLeftClose,
  Search,
  Star,
  Users,
  X,
} from 'lucide-react';
import type { AlbumGroup, SidebarFilter, SidebarMode, ViewTab } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { useDismissable } from '@/hooks/useDismissable';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import {
  buildArtistEntries,
  buildAudioFacetSections,
  buildGenreEntries,
} from '@/utils/sidebarTaxonomy';
import { playAlbumTracks, showNativeContextMenu } from '@/services/fbActions';
import { startWindowDrag, toggleMaximizeWindow } from '@/services/windowsIntegration';
import { useShowRatings } from '@/services/uiPrefs';

interface SidebarProps {
  isOpen: boolean;
  activeTab: ViewTab;
  onTabChange: (tab: ViewTab) => void;
  onToggleSidebar: () => void;
  mode: SidebarMode;
  onModeChange: (mode: SidebarMode) => void;
  rawAlbums: AlbumGroup[];
  albums: AlbumGroup[];
  selectedAlbumId: string | null;
  activeFilter: SidebarFilter | null;
  playingAlbumKey: string | null;
  playingArtistKey: string | null;
  isPlayingNow: boolean;
  nowPlayingTitle?: string;
  cacheVersion: number;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchOpenRequest: boolean;
  onConsumeSearchOpenRequest: () => void;
  matchBadge?: string;
  onSelectAll: () => void;
  onSelectAlbum: (album: AlbumGroup) => void;
  onSelectFilter: (filter: SidebarFilter | null) => void;
}

type ArtistEntry = ReturnType<typeof buildArtistEntries>[number];
type GenreEntry = ReturnType<typeof buildGenreEntries>[number];

interface SidebarVirtualListProps {
  listMode: SidebarMode;
  scrollElement: HTMLDivElement | null;
  rowHeight: number;
  filteredArtists: ArtistEntry[];
  filteredGenres: GenreEntry[];
  filteredAlbums: AlbumGroup[];
  activeFilter: SidebarFilter | null;
  playingArtistKey: string | null;
  selectedAlbumId: string | null;
  playingAlbumKey: string | null;
  cacheVersion: number;
  onSelectFilter: (filter: SidebarFilter | null) => void;
  onSelectAlbum: (album: AlbumGroup) => void;
}

const SidebarVirtualList: React.FC<SidebarVirtualListProps> = React.memo(
  ({
    listMode,
    scrollElement,
    rowHeight,
    filteredArtists,
    filteredGenres,
    filteredAlbums,
    activeFilter,
    playingArtistKey,
    selectedAlbumId,
    playingAlbumKey,
    cacheVersion,
    onSelectFilter,
    onSelectAlbum,
  }) => {
    const itemCount =
      listMode === 'artists'
        ? filteredArtists.length
        : listMode === 'genres'
          ? filteredGenres.length
          : listMode === 'albums'
            ? filteredAlbums.length
            : 0;

    const rowVirtualizer = useVirtualizer({
      count: itemCount,
      getScrollElement: () => scrollElement,
      estimateSize: () => rowHeight,
      overscan: 3,
    });

    useEffect(() => {
      const raf = window.requestAnimationFrame(() => {
        if (scrollElement) {
          scrollElement.scrollTop = 0;
        }
        rowVirtualizer.measure();
      });
      return () => window.cancelAnimationFrame(raf);
    }, [listMode, rowHeight, scrollElement, rowVirtualizer]);

    return (
      <div
        style={{
          height: `${rowVirtualizer.getTotalSize()}px`,
          width: '100%',
          position: 'relative',
        }}
      >
        {rowVirtualizer.getVirtualItems().map((vRow) => {
          if (listMode === 'artists') {
            const artist = filteredArtists[vRow.index];
            if (!artist) return null;
            const isSelected = activeFilter?.type === 'artist' && activeFilter.value === artist.key;
            const isPlaying = playingArtistKey === artist.key;

            return (
              <div
                key={`art-${artist.key}`}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${vRow.size}px`,
                  transform: `translate3d(0, ${vRow.start}px, 0)`,
                }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  className={`sidebar-item is-artist-row ${isSelected ? 'is-selected' : ''} ${isPlaying ? 'is-playing' : ''}`}
                  title={`${artist.name} · ${artist.albumCount} ${artist.albumCount === 1 ? 'album' : 'albums'} · ${artist.trackCount} tracks`}
                  onClick={() =>
                    onSelectFilter(
                      isSelected ? null : { type: 'artist', value: artist.key, label: artist.name },
                    )
                  }
                  onDoubleClick={() =>
                    void playAlbumTracks(
                      artist.albumGroups.flatMap((g) => g.tracks),
                      0,
                    )
                  }
                  onContextMenu={(e) => {
                    e.preventDefault();
                    void showNativeContextMenu(artist.albumGroups.flatMap((g) => g.tracks));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectFilter(
                        isSelected
                          ? null
                          : { type: 'artist', value: artist.key, label: artist.name },
                      );
                    }
                  }}
                >
                  <CoverArt
                    path={artist.coverPath}
                    cacheVersion={cacheVersion}
                    alt={artist.name}
                    className="sidebar-thumb is-round"
                    iconSize={13}
                  />
                  <div className="sidebar-item-text">
                    <div className="sidebar-item-title">{artist.name}</div>
                  </div>
                  {isPlaying ? (
                    <span className="sidebar-playing-dot" aria-label="Playing" />
                  ) : (
                    <span className="sidebar-item-count">{artist.albumCount}</span>
                  )}
                </div>
              </div>
            );
          }

          if (listMode === 'genres') {
            const genre = filteredGenres[vRow.index];
            if (!genre) return null;
            const isSelected = activeFilter?.type === 'genre' && activeFilter.value === genre.key;

            return (
              <div
                key={`gen-${genre.key}`}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${vRow.size}px`,
                  transform: `translate3d(0, ${vRow.start}px, 0)`,
                }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  className={`sidebar-item compact ${isSelected ? 'is-selected' : ''}`}
                  onClick={() =>
                    onSelectFilter(
                      isSelected ? null : { type: 'genre', value: genre.key, label: genre.name },
                    )
                  }
                  onContextMenu={(e) => {
                    e.preventDefault();
                    void showNativeContextMenu(genre.albumGroups.flatMap((g) => g.tracks));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectFilter(
                        isSelected ? null : { type: 'genre', value: genre.key, label: genre.name },
                      );
                    }
                  }}
                >
                  <span className="sidebar-genre-dot" />
                  <div className="sidebar-item-text">
                    <div className="sidebar-item-title">{genre.name}</div>
                  </div>
                  <span className="sidebar-item-count">{genre.albumCount}</span>
                </div>
              </div>
            );
          }

          const album = filteredAlbums[vRow.index];
          if (!album) return null;
          const isSelected = selectedAlbumId === album.id;
          const isPlaying = playingAlbumKey === album.id;

          return (
            <div
              key={`alb-${album.id}`}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${vRow.size}px`,
                transform: `translate3d(0, ${vRow.start}px, 0)`,
              }}
            >
              <div
                role="button"
                tabIndex={0}
                className={`sidebar-item ${isSelected ? 'is-selected' : ''} ${isPlaying ? 'is-playing' : ''}`}
                onClick={() => onSelectAlbum(album)}
                onDoubleClick={() => void playAlbumTracks(album.tracks, 0)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  void showNativeContextMenu(album.tracks);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectAlbum(album);
                  }
                }}
              >
                <CoverArt
                  path={album.coverTrackPath}
                  cacheVersion={cacheVersion}
                  alt={album.title}
                  className="sidebar-thumb"
                  iconSize={16}
                />
                <div className="sidebar-item-text">
                  <div className="sidebar-item-title">{album.title}</div>
                  <div className="sidebar-item-artist">
                    {album.editionLabel ? `${album.artist} · ${album.editionLabel}` : album.artist}
                  </div>
                </div>
                {isPlaying && <span className="sidebar-playing-dot" aria-label="Playing" />}
              </div>
            </div>
          );
        })}
      </div>
    );
  },
);

SidebarVirtualList.displayName = 'SidebarVirtualList';

export const Sidebar: React.FC<SidebarProps> = React.memo(
  ({
    isOpen,
    activeTab,
    onTabChange,
    onToggleSidebar,
    mode,
    onModeChange,
    rawAlbums,
    albums,
    selectedAlbumId,
    activeFilter,
    playingAlbumKey,
    playingArtistKey,
    isPlayingNow,
    nowPlayingTitle,
    cacheVersion,
    searchQuery,
    onSearchChange,
    searchInputRef,
    searchOpenRequest,
    onConsumeSearchOpenRequest,
    matchBadge,
    onSelectAll,
    onSelectAlbum,
    onSelectFilter,
  }) => {
    const [searchOpen, setSearchOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const showRatings = useShowRatings();
    const [listParentEl, setListParentEl] = useState<HTMLDivElement | null>(null);
    useSmoothWheelScroll(listParentEl);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const searchFocusRafRef = useRef<number | null>(null);

    useEffect(() => {
      if (!isOpen || !searchOpenRequest) return;
      setSearchOpen(true);
      onConsumeSearchOpenRequest();
      if (searchFocusRafRef.current !== null) {
        window.cancelAnimationFrame(searchFocusRafRef.current);
      }
      searchFocusRafRef.current = window.requestAnimationFrame(() => {
        searchFocusRafRef.current = null;
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    }, [isOpen, searchOpenRequest, onConsumeSearchOpenRequest, searchInputRef]);

    useEffect(() => {
      return () => {
        if (searchFocusRafRef.current !== null) {
          window.cancelAnimationFrame(searchFocusRafRef.current);
          searchFocusRafRef.current = null;
        }
      };
    }, []);

    useEffect(() => {
      if (searchOpen) {
        searchInputRef.current?.focus();
      }
    }, [searchOpen, searchInputRef]);

    useDismissable(menuOpen, dropdownRef, () => setMenuOpen(false));

    // Build artist, genre & audiophile format groups from `rawAlbums` so changing Library sort NEVER rebuilds them
    const artistEntries = useMemo(() => buildArtistEntries(rawAlbums), [rawAlbums]);
    const genreEntries = useMemo(() => buildGenreEntries(rawAlbums), [rawAlbums]);
    const audioSections = useMemo(() => buildAudioFacetSections(rawAlbums), [rawAlbums]);

    const query = searchQuery.trim().toLowerCase();

    const filteredArtists = useMemo(() => {
      if (!query) return artistEntries;
      return artistEntries.filter((a) => a.name.toLowerCase().includes(query));
    }, [artistEntries, query]);

    const filteredAlbums = useMemo(() => {
      if (!query) return albums;
      return albums.filter(
        (a) => a.title.toLowerCase().includes(query) || a.artist.toLowerCase().includes(query),
      );
    }, [albums, query]);

    const filteredGenres = useMemo(() => {
      if (!query) return genreEntries;
      return genreEntries.filter((g) => g.name.toLowerCase().includes(query));
    }, [genreEntries, query]);

    const filteredAudioSections = useMemo(() => {
      if (!query) return audioSections;
      return audioSections
        .map((sec) => ({
          ...sec,
          items: sec.items.filter(
            (item) =>
              item.filter.label.toLowerCase().includes(query) ||
              (item.subtitle && item.subtitle.toLowerCase().includes(query)),
          ),
        }))
        .filter((sec) => sec.items.length > 0);
    }, [audioSections, query]);

    const isLibraryTab = activeTab === 'library';
    const isPlaylistsTab = activeTab === 'playlists';
    const isRecentActive = isLibraryTab && activeFilter?.type === 'recent';
    const isFavActive = isLibraryTab && activeFilter?.type === 'favorites';

    type DropdownCategory = 'recent' | 'favorites' | SidebarMode;
    const activeCategory: DropdownCategory = isRecentActive
      ? 'recent'
      : isFavActive
        ? 'favorites'
        : mode;

    const listMode: SidebarMode =
      activeCategory === 'recent' || activeCategory === 'favorites' ? 'albums' : activeCategory;

    const rowHeight = listMode === 'genres' ? 34 : listMode === 'artists' ? 40 : 48;

    if (!isOpen) return null;

    const placeholder = 'Search library…';

    const handleSelectCategory = (next: DropdownCategory) => {
      setMenuOpen(false);
      if (activeTab !== 'library') {
        onTabChange('library');
      }

      if (next === 'recent') {
        onModeChange('albums');
        onSelectFilter({ type: 'recent', value: 'recent', label: 'Recently Added' });
        return;
      }

      if (next === 'favorites') {
        onModeChange('albums');
        onSelectFilter({ type: 'favorites', value: 'favorites', label: 'Favorites (4★+)' });
        return;
      }

      onModeChange(next);
      if (next === 'albums') {
        onSelectAll();
      } else if (activeFilter?.type === 'recent' || activeFilter?.type === 'favorites') {
        onSelectFilter(null);
      }
    };

    const handleTopDragMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('[data-no-drag="true"]')) return;
      void startWindowDrag();
    };

    const handleTopDragDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-no-drag="true"]')) return;
      void toggleMaximizeWindow();
    };

    const categoryMeta: Record<
      DropdownCategory,
      { label: string; count?: number; icon: React.ReactNode }
    > = {
      recent: {
        label: 'Recently Added',
        icon: <Clock size={14} strokeWidth={1.7} className="sidebar-cat-icon" />,
      },
      favorites: {
        label: 'Favorites',
        icon: <Star size={14} strokeWidth={1.7} className="sidebar-cat-icon" />,
      },
      artists: {
        label: 'Artists',
        count: artistEntries.length,
        icon: <Users size={14} strokeWidth={1.7} className="sidebar-cat-icon" />,
      },
      albums: {
        label: 'Albums',
        count: rawAlbums.length,
        icon: <LayoutGrid size={14} strokeWidth={1.7} className="sidebar-cat-icon" />,
      },
      genres: {
        label: 'Genres',
        count: genreEntries.length,
        icon: <Music2 size={14} strokeWidth={1.7} className="sidebar-cat-icon" />,
      },
      audio: {
        label: 'Audio Quality',
        icon: <AudioLines size={14} strokeWidth={1.7} className="sidebar-cat-icon" />,
      },
    };

    const dropdownOptions: DropdownCategory[] = showRatings
      ? ['recent', 'favorites', 'artists', 'albums', 'genres', 'audio']
      : ['recent', 'artists', 'albums', 'genres', 'audio'];

    const currentCat = categoryMeta[activeCategory];
    const showReset = Boolean(activeFilter && !isRecentActive && !isFavActive);

    return (
      <aside className="sidebar" aria-label="Primary navigation sidebar">
        {/* Full-Height Top Window Header (Preserves Native Window Drag) */}
        <div
          className="sidebar-top-bar"
          onMouseDown={handleTopDragMouseDown}
          onDoubleClick={handleTopDragDoubleClick}
        >
          <button
            type="button"
            className="icon-btn sidebar-collapse-btn"
            data-no-drag="true"
            data-titlebar-no-drag="true"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggleSidebar}
            title="Hide Sidebar"
            aria-label="Hide Sidebar"
          >
            <PanelLeftClose size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* Primary Destinations (Now Playing & Playlists) */}
        <div className="sidebar-primary-section">
          <nav className="sidebar-nav-list" aria-label="Primary views">
            <button
              type="button"
              className="sidebar-nav-row is-destination"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onTabChange('now-playing')}
              title={nowPlayingTitle ? `Now Playing: ${nowPlayingTitle}` : 'Now Playing (3)'}
            >
              <Disc3 size={15} strokeWidth={1.65} className="sidebar-nav-icon" />
              <span className="sidebar-nav-label">Now Playing</span>
              {isPlayingNow && <span className="sidebar-playing-dot" aria-label="Playing" />}
            </button>

            <button
              type="button"
              className={`sidebar-nav-row is-destination ${isPlaylistsTab ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onTabChange('playlists')}
            >
              <ListMusic size={15} strokeWidth={1.65} className="sidebar-nav-icon" />
              <span className="sidebar-nav-label">Playlists</span>
            </button>
          </nav>
        </div>

        {/* Single Library Category Dropdown + Inline Search Toggle (Zero Duplication) */}
        <div className="sidebar-cat-bar" ref={dropdownRef}>
          <button
            type="button"
            className={`sidebar-cat-trigger ${menuOpen ? 'is-open' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMenuOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={menuOpen}
          >
            {currentCat.icon}
            <span className="sidebar-cat-label">{currentCat.label}</span>
            {currentCat.count !== undefined && (
              <span className="sidebar-cat-count">{currentCat.count}</span>
            )}
            <ChevronDown size={13} strokeWidth={1.8} className="sidebar-cat-chevron" />
          </button>

          <div className="sidebar-dir-actions">
            {showReset && (
              <button
                type="button"
                className="sidebar-reset-link"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onSelectAll}
                title={`Clear filter: ${activeFilter?.label}`}
              >
                Reset
              </button>
            )}
            <button
              type="button"
              className={`sidebar-search-toggle ${searchOpen || searchQuery ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (searchOpen && !searchQuery) {
                  setSearchOpen(false);
                } else if (searchOpen && searchQuery) {
                  onSearchChange('');
                  setSearchOpen(false);
                } else {
                  setSearchOpen(true);
                }
              }}
              title="Search library (Ctrl+F)"
              aria-label="Search library"
              aria-expanded={searchOpen || searchQuery.length > 0}
            >
              <Search size={13.5} strokeWidth={1.8} />
            </button>
          </div>

          {menuOpen && (
            <div className="sidebar-cat-menu" role="listbox" aria-label="Library view">
              {dropdownOptions.map((opt) => {
                const meta = categoryMeta[opt];
                const isSelected = activeCategory === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`sidebar-cat-option ${isSelected ? 'is-selected' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectCategory(opt)}
                  >
                    {meta.icon}
                    <span className="sidebar-cat-option-label">{meta.label}</span>
                    {meta.count !== undefined && (
                      <span className="sidebar-cat-option-count">{meta.count}</span>
                    )}
                    <span className="sidebar-cat-option-check">
                      {isSelected && <Check size={13} strokeWidth={2} />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {(searchOpen || searchQuery.length > 0) && (
          <div className="sidebar-search-wrap">
            <div className="sidebar-search">
              <Search size={12.5} className="sidebar-search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onBlur={() => {
                  if (!searchQuery.trim()) setSearchOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    onSearchChange('');
                    setSearchOpen(false);
                  }
                }}
                placeholder={placeholder}
                aria-label="Search library"
                spellCheck={false}
              />
              {matchBadge && searchQuery.trim() && (
                <span className="sidebar-search-badge">{matchBadge}</span>
              )}
              {searchQuery && (
                <button
                  type="button"
                  className="sidebar-search-clear"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onSearchChange('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Full-Height Clean Directory List */}
        <div ref={setListParentEl} className="sidebar-list">
          {listMode === 'audio' ? (
            <div className="sidebar-audio-groups">
              {filteredAudioSections.map((group) => (
                <div key={group.title} className="sidebar-audio-section">
                  <div className="sidebar-audio-heading">{group.title}</div>
                  {group.items.map((item) => {
                    const isSelected =
                      activeFilter?.type === item.filter.type &&
                      activeFilter.value === item.filter.value;
                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        className={`sidebar-item ${item.subtitle ? 'audio-tier' : 'compact'} ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => onSelectFilter(isSelected ? null : item.filter)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          void showNativeContextMenu(item.albumGroups.flatMap((g) => g.tracks));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            onSelectFilter(isSelected ? null : item.filter);
                          }
                        }}
                      >
                        <span className="sidebar-genre-dot" />
                        <div className="sidebar-item-text">
                          <div className="sidebar-item-title">{item.filter.label}</div>
                          {item.subtitle && (
                            <div className="sidebar-item-artist">{item.subtitle}</div>
                          )}
                        </div>
                        <span className="sidebar-item-count">{item.albumCount}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <SidebarVirtualList
              listMode={listMode}
              scrollElement={listParentEl}
              rowHeight={rowHeight}
              filteredArtists={filteredArtists}
              filteredGenres={filteredGenres}
              filteredAlbums={filteredAlbums}
              activeFilter={activeFilter}
              playingArtistKey={playingArtistKey}
              selectedAlbumId={selectedAlbumId}
              playingAlbumKey={playingAlbumKey}
              cacheVersion={cacheVersion}
              onSelectFilter={onSelectFilter}
              onSelectAlbum={onSelectAlbum}
            />
          )}
        </div>
      </aside>
    );
  },
);

Sidebar.displayName = 'Sidebar';
