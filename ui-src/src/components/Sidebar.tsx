import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AudioLines,
  BookOpen,
  Check,
  ChevronDown,
  Clock,
  Compass,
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
import type { AlbumGroup, PlaylistInfo, SidebarFilter, SidebarMode, ViewTab } from '@/types/models';
import {
  CLASSICAL_FORM_LABELS,
  CLASSICAL_FORM_ORDER,
  CLASSICAL_PERIOD_LABELS,
  CLASSICAL_PERIOD_ORDER,
  type ClassicalForm,
  type ClassicalLibraryIndex,
  type ClassicalPeriod,
  type ClassicalSection,
  type LibraryMode,
} from '@/classical';
import { CoverArt } from '@/components/CoverArt';
import { SegmentedControl } from '@/components/FloatingControls';
import { useDismissable } from '@/hooks/useDismissable';
import { useSmoothWheelScroll } from '@/hooks/useSmoothWheelScroll';
import {
  buildArtistEntries,
  buildAudioFacetSections,
  buildGenreEntries,
} from '@/utils/sidebarTaxonomy';
import { playAlbumTracks, playPlaylistTrack, showNativeContextMenu } from '@/services/fbActions';
import { startWindowDrag, toggleMaximizeWindow } from '@/services/windowsIntegration';
import { useShowRatings } from '@/services/uiPrefs';

const EMPTY_PLAYLISTS: PlaylistInfo[] = [];

const LIBRARY_MODE_OPTIONS: ReadonlyArray<{ value: LibraryMode; label: string }> = [
  { value: 'standard', label: 'Atelier' },
  { value: 'classical', label: 'Opus' },
];

type OpusIndexTab = 'composers' | 'albums' | 'periods';

const OPUS_INDEX_TABS: ReadonlyArray<{ value: OpusIndexTab; label: string }> = [
  { value: 'composers', label: 'Composers' },
  { value: 'albums', label: 'Albums' },
  { value: 'periods', label: 'Periods' },
];

function getPlaylistKey(pl: PlaylistInfo): string {
  return pl.guid || `idx:${pl.index}`;
}

interface SidebarProps {
  isOpen: boolean;
  activeTab: ViewTab;
  onTabChange: (tab: ViewTab) => void;
  onToggleSidebar: () => void;
  mode: SidebarMode;
  onModeChange: (mode: SidebarMode) => void;
  libraryMode?: LibraryMode;
  onLibraryModeChange?: (mode: LibraryMode) => void;
  classicalSection?: ClassicalSection;
  onClassicalSectionChange?: (section: ClassicalSection) => void;
  classicalIndex?: ClassicalLibraryIndex;
  playingClassicalComposerId?: string | null;
  playingClassicalAlbumId?: string | null;
  activeClassicalComposerId?: string | null;
  activeClassicalAlbumId?: string | null;
  activeClassicalPeriod?: ClassicalPeriod | null;
  activeClassicalForm?: ClassicalForm | null;
  onSelectClassicalComposer?: (composerId: string) => void;
  onSelectClassicalAlbum?: (albumId: string) => void;
  onBrowseClassicalPeriod?: (period: ClassicalPeriod) => void;
  onBrowseClassicalForm?: (form: ClassicalForm) => void;
  rawAlbums: AlbumGroup[];
  albums: AlbumGroup[];
  playlists?: PlaylistInfo[];
  selectedPlaylistKey?: string | null;
  onSelectPlaylist?: (playlist: PlaylistInfo) => void;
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
type SidebarListMode = SidebarMode | 'playlists';

interface SidebarVirtualListProps {
  listMode: SidebarListMode;
  scrollElement: HTMLDivElement | null;
  rowHeight: number;
  filteredArtists: ArtistEntry[];
  filteredGenres: GenreEntry[];
  filteredAlbums: AlbumGroup[];
  filteredPlaylists: PlaylistInfo[];
  selectedPlaylistKey: string | null;
  activeFilter: SidebarFilter | null;
  playingArtistKey: string | null;
  selectedAlbumId: string | null;
  playingAlbumKey: string | null;
  cacheVersion: number;
  onSelectFilter: (filter: SidebarFilter | null) => void;
  onSelectAlbum: (album: AlbumGroup) => void;
  onSelectPlaylist?: (playlist: PlaylistInfo) => void;
}

const SidebarVirtualList: React.FC<SidebarVirtualListProps> = React.memo(
  ({
    listMode,
    scrollElement,
    rowHeight,
    filteredArtists,
    filteredGenres,
    filteredAlbums,
    filteredPlaylists,
    selectedPlaylistKey,
    activeFilter,
    playingArtistKey,
    selectedAlbumId,
    playingAlbumKey,
    cacheVersion,
    onSelectFilter,
    onSelectAlbum,
    onSelectPlaylist,
  }) => {
    const itemCount =
      listMode === 'playlists'
        ? filteredPlaylists.length
        : listMode === 'artists'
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
          if (listMode === 'playlists') {
            const playlist = filteredPlaylists[vRow.index];
            if (!playlist) return null;
            const key = getPlaylistKey(playlist);
            const isSelected = selectedPlaylistKey
              ? selectedPlaylistKey === key
              : playlist.isActive;

            return (
              <div
                key={`pl-${key}`}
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
                  className={`sidebar-item is-playlist-row ${isSelected ? 'is-selected' : ''}`}
                  title={`${playlist.name} · ${playlist.trackCount} ${playlist.trackCount === 1 ? 'track' : 'tracks'}`}
                  onClick={() => onSelectPlaylist?.(playlist)}
                  onDoubleClick={() => void playPlaylistTrack(playlist.guid || playlist.index, 0)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectPlaylist?.(playlist);
                    }
                  }}
                >
                  <ListMusic
                    size={14}
                    strokeWidth={1.8}
                    className="sidebar-playlist-icon"
                    aria-hidden="true"
                  />
                  <div className="sidebar-item-text">
                    <div className="sidebar-item-title">{playlist.name}</div>
                  </div>
                  <span className="sidebar-item-count">{playlist.trackCount}</span>
                </div>
              </div>
            );
          }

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
                  <span className="sidebar-item-count">{artist.albumCount}</span>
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
    libraryMode = 'standard',
    onLibraryModeChange,
    classicalSection = 'explore',
    onClassicalSectionChange,
    classicalIndex,
    playingClassicalComposerId = null,
    playingClassicalAlbumId = null,
    activeClassicalComposerId = null,
    activeClassicalAlbumId = null,
    activeClassicalPeriod = null,
    activeClassicalForm = null,
    onSelectClassicalComposer,
    onSelectClassicalAlbum,
    onBrowseClassicalPeriod,
    onBrowseClassicalForm,
    rawAlbums,
    albums,
    playlists = EMPTY_PLAYLISTS,
    selectedPlaylistKey = null,
    onSelectPlaylist,
    selectedAlbumId,
    activeFilter,
    playingAlbumKey,
    playingArtistKey,
    isPlayingNow,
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
    const [menuOpen, setMenuOpen] = useState(false);
    const [opusIndexTab, setOpusIndexTab] = useState<OpusIndexTab>('composers');
    const showRatings = useShowRatings();
    const [listParentEl, setListParentEl] = useState<HTMLDivElement | null>(null);
    const [opusListEl, setOpusListEl] = useState<HTMLDivElement | null>(null);
    useSmoothWheelScroll(listParentEl);
    useSmoothWheelScroll(opusListEl);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const searchFocusRafRef = useRef<number | null>(null);
    const menuFocusTargetRef = useRef<'selected' | 'first' | 'last' | null>(null);
    const menuId = useId();

    useEffect(() => {
      if (!isOpen || !searchOpenRequest) return;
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
      if (!menuOpen || !menuFocusTargetRef.current) return;
      const targetMode = menuFocusTargetRef.current;
      menuFocusTargetRef.current = null;
      const options = Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [],
      );
      if (options.length === 0) return;
      if (targetMode === 'first') {
        options[0].focus();
      } else if (targetMode === 'last') {
        options[options.length - 1].focus();
      } else {
        const selected = options.find((btn) => btn.getAttribute('aria-selected') === 'true');
        (selected ?? options[0]).focus();
      }
    }, [menuOpen]);

    useEffect(() => {
      if (!menuOpen) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        const focusInMenu = Boolean(
          menuRef.current &&
          document.activeElement &&
          menuRef.current.contains(document.activeElement),
        );
        if (focusInMenu) {
          triggerRef.current?.focus();
        }
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [menuOpen]);

    const closeMenu = useCallback(() => setMenuOpen(false), []);
    useDismissable(menuOpen, dropdownRef, closeMenu);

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

    const filteredPlaylists = useMemo(() => {
      if (!query) return playlists;
      return playlists.filter((pl) => pl.name.toLowerCase().includes(query));
    }, [playlists, query]);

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

    // Live navigable Opus index lists (Composers | Albums | Periods & Forms)
    const opusComposers = useMemo(() => {
      if (!classicalIndex) return [];
      const list = Array.from(classicalIndex.byComposer.values())
        .filter((c) => c.workCount > 0)
        .sort((a, b) => a.sortName.localeCompare(b.sortName));
      if (!query) return list;
      return list.filter(
        (c) => c.name.toLowerCase().includes(query) || c.sortName.toLowerCase().includes(query),
      );
    }, [classicalIndex, query]);

    const opusAlbums = useMemo(() => {
      if (!classicalIndex) return [];
      const list = [...classicalIndex.albums].sort((a, b) => a.title.localeCompare(b.title));
      if (!query) return list;
      return list.filter(
        (a) =>
          a.title.toLowerCase().includes(query) ||
          a.composerNames.some((c) => c.toLowerCase().includes(query)) ||
          a.albumArtist.toLowerCase().includes(query),
      );
    }, [classicalIndex, query]);

    const opusPeriods = useMemo(() => {
      if (!classicalIndex) return [];
      const list = CLASSICAL_PERIOD_ORDER.map((period) => ({
        period,
        label: CLASSICAL_PERIOD_LABELS[period],
        count: classicalIndex.byPeriod.get(period)?.length ?? 0,
      })).filter((item) => item.count > 0);
      if (!query) return list;
      return list.filter((p) => p.label.toLowerCase().includes(query));
    }, [classicalIndex, query]);

    const opusForms = useMemo(() => {
      if (!classicalIndex) return [];
      const list = CLASSICAL_FORM_ORDER.map((form) => ({
        form,
        label: CLASSICAL_FORM_LABELS[form],
        count: classicalIndex.byForm.get(form)?.length ?? 0,
      })).filter((item) => item.count > 0);
      if (!query) return list;
      return list.filter((f) => f.label.toLowerCase().includes(query));
    }, [classicalIndex, query]);

    const isLibraryTab = activeTab === 'library';
    const isPlaylistsTab = activeTab === 'playlists';
    const isRecentActive = isLibraryTab && activeFilter?.type === 'recent';
    const isFavActive = isLibraryTab && activeFilter?.type === 'favorites';

    type DropdownCategory = 'recent' | 'favorites' | SidebarMode | 'playlists';
    const activeCategory: DropdownCategory = isPlaylistsTab
      ? 'playlists'
      : isRecentActive
        ? 'recent'
        : isFavActive
          ? 'favorites'
          : mode;

    const listMode: SidebarListMode =
      activeCategory === 'recent' || activeCategory === 'favorites' ? 'albums' : activeCategory;

    const rowHeight =
      listMode === 'genres' ? 34 : listMode === 'playlists' ? 38 : listMode === 'artists' ? 40 : 48;

    if (!isOpen) return null;

    const isClassicalMode = libraryMode === 'classical';
    const searchPlaceholder = isClassicalMode
      ? 'Search Opus…'
      : isPlaylistsTab
        ? 'Search playlists…'
        : 'Search library…';
    const searchAriaLabel = isClassicalMode
      ? 'Search Opus'
      : isPlaylistsTab
        ? 'Search playlists'
        : 'Search library';
    const effectiveMatchBadge = isClassicalMode
      ? matchBadge
      : isPlaylistsTab
        ? query
          ? `${filteredPlaylists.length}`
          : undefined
        : matchBadge;

    const classicalNavItems: ReadonlyArray<{
      id: ClassicalSection;
      label: string;
      count?: number;
      icon: React.ReactNode;
    }> = [
      {
        id: 'explore',
        label: 'Explore',
        icon: (
          <Compass size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />
        ),
      },
      {
        id: 'composers',
        label: 'Composers',
        count: classicalIndex?.composerCount ?? 0,
        icon: <Users size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />,
      },
      {
        id: 'works',
        label: 'Works',
        count: classicalIndex?.workCount ?? 0,
        icon: (
          <BookOpen size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />
        ),
      },
      {
        id: 'albums',
        label: 'Albums & Box Sets',
        count: classicalIndex?.albums.length ?? 0,
        icon: <Disc3 size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />,
      },
    ];

    const handleSelectClassicalSection = (section: ClassicalSection) => {
      if (activeTab !== 'library') {
        onTabChange('library');
      }
      onClassicalSectionChange?.(section);
    };

    const handleSelectCategory = (next: DropdownCategory) => {
      setMenuOpen(false);

      if (next === 'playlists') {
        if (activeTab !== 'playlists') {
          onTabChange('playlists');
        }
        return;
      }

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

    const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        menuFocusTargetRef.current = menuOpen ? 'first' : 'selected';
        setMenuOpen(true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        menuFocusTargetRef.current = 'last';
        setMenuOpen(true);
      } else if (e.key === 'Escape' && menuOpen) {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
      }
    };

    const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      const options = Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [],
      );
      if (options.length === 0) return;
      const currentIdx = options.indexOf(document.activeElement as HTMLButtonElement);

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % options.length;
        options[nextIdx].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx =
          currentIdx < 0 ? options.length - 1 : (currentIdx - 1 + options.length) % options.length;
        options[prevIdx].focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        options[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        options[options.length - 1].focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'Tab') {
        setMenuOpen(false);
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
        icon: <Clock size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />,
      },
      favorites: {
        label: 'Favorites',
        icon: <Star size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />,
      },
      artists: {
        label: 'Artists',
        count: artistEntries.length,
        icon: <Users size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />,
      },
      albums: {
        label: 'Albums',
        count: rawAlbums.length,
        icon: (
          <LayoutGrid size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />
        ),
      },
      genres: {
        label: 'Genres',
        count: genreEntries.length,
        icon: (
          <Music2 size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />
        ),
      },
      audio: {
        label: 'Audio Quality',
        icon: (
          <AudioLines size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />
        ),
      },
      playlists: {
        label: 'Playlists',
        count: playlists.length,
        icon: (
          <ListMusic size={14} strokeWidth={1.8} className="sidebar-cat-icon" aria-hidden="true" />
        ),
      },
    };

    const dropdownOptions: DropdownCategory[] = showRatings
      ? ['recent', 'playlists', 'favorites', 'artists', 'albums', 'genres', 'audio']
      : ['recent', 'playlists', 'artists', 'albums', 'genres', 'audio'];

    const currentCat = categoryMeta[activeCategory];
    const showReset = Boolean(isLibraryTab && activeFilter && !isRecentActive && !isFavActive);

    return (
      <aside className="sidebar" aria-label="Primary navigation sidebar">
        {/* 1. Full-Height Top Window Header (Preserves Native Window Drag) */}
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
            <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>

          <div className="sidebar-mode-wrap" data-no-drag="true" data-titlebar-no-drag="true">
            <SegmentedControl
              options={LIBRARY_MODE_OPTIONS}
              value={libraryMode}
              onChange={(next) => onLibraryModeChange?.(next)}
              ariaLabel="Library mode"
            />
          </div>
        </div>

        {/* 2. Always-Visible Monochrome Top Search */}
        <div className="sidebar-search-wrap">
          <div className="sidebar-search">
            <Search
              size={13}
              strokeWidth={1.8}
              className="sidebar-search-icon"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (searchQuery) {
                    onSearchChange('');
                  }
                  searchInputRef.current?.blur();
                }
              }}
              placeholder={searchPlaceholder}
              aria-label={searchAriaLabel}
              spellCheck={false}
            />
            {effectiveMatchBadge && searchQuery.trim() && (
              <span className="sidebar-search-badge">{effectiveMatchBadge}</span>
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
                <X size={12} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* 3. Classical Navigation (Opus Mode) or Unified Category Dropdown + List (Atelier Mode) */}
        {isClassicalMode ? (
          <>
            <nav className="opus-sidebar-nav" aria-label="Opus sections">
              {classicalNavItems.map((item) => {
                const isSelected = isLibraryTab && classicalSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`sidebar-item compact opus-sidebar-nav-item ${isSelected ? 'is-selected' : ''}`}
                    aria-current={isSelected ? 'page' : undefined}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectClassicalSection(item.id)}
                  >
                    {item.icon}
                    <span className="sidebar-item-text">
                      <span className="sidebar-item-title">{item.label}</span>
                    </span>
                    {item.count !== undefined && (
                      <span className="sidebar-item-count">{item.count}</span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Live Navigable Opus Index (Composers | Albums | Periods) */}
            <div className="opus-sidebar-index">
              <div
                className="opus-sidebar-index-tabs"
                role="radiogroup"
                aria-label="Opus sidebar index"
              >
                {OPUS_INDEX_TABS.map((tab) => {
                  const active = opusIndexTab === tab.value;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`opus-sidebar-index-tab ${active ? 'is-active' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setOpusIndexTab(tab.value)}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div
                ref={setOpusListEl}
                className="sidebar-list opus-sidebar-index-list"
                role="region"
                aria-label={`Opus ${opusIndexTab} index`}
              >
                {opusIndexTab === 'composers' ? (
                  opusComposers.length === 0 ? (
                    <div className="sidebar-empty">
                      {query ? 'No matching composers.' : 'No composers indexed yet.'}
                    </div>
                  ) : (
                    opusComposers.map((composer) => {
                      const isSelected = activeClassicalComposerId === composer.id;
                      const isLive = playingClassicalComposerId === composer.id;
                      return (
                        <button
                          key={composer.id}
                          type="button"
                          className={`sidebar-item compact opus-sidebar-index-item ${isSelected ? 'is-selected' : ''} ${isLive ? 'is-playing' : ''}`}
                          title={`${composer.name} · ${composer.workCount} ${composer.workCount === 1 ? 'work' : 'works'}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onSelectClassicalComposer?.(composer.id)}
                        >
                          <span className="sidebar-item-text">
                            <span className="sidebar-item-title">{composer.name}</span>
                          </span>
                          {isLive && isPlayingNow && (
                            <span className="eq-bars opus-sidebar-eq" aria-label="Playing">
                              <i />
                              <i />
                              <i />
                            </span>
                          )}
                          <span className="sidebar-item-count">{composer.workCount}</span>
                        </button>
                      );
                    })
                  )
                ) : opusIndexTab === 'albums' ? (
                  opusAlbums.length === 0 ? (
                    <div className="sidebar-empty">
                      {query ? 'No matching albums.' : 'No classical albums indexed yet.'}
                    </div>
                  ) : (
                    opusAlbums.map((album) => {
                      const isSelected = activeClassicalAlbumId === album.id;
                      const isLive = playingClassicalAlbumId === album.id;
                      const subLabel =
                        album.composerNames.slice(0, 2).join(', ') || album.albumArtist;
                      return (
                        <button
                          key={album.id}
                          type="button"
                          className={`sidebar-item opus-sidebar-index-item opus-sidebar-album-item ${isSelected ? 'is-selected' : ''} ${isLive ? 'is-playing' : ''}`}
                          title={subLabel ? `${album.title} · ${subLabel}` : album.title}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onSelectClassicalAlbum?.(album.id)}
                        >
                          <CoverArt
                            path={album.coverTrackPath}
                            cacheVersion={cacheVersion}
                            alt={album.title}
                            className="sidebar-thumb"
                            iconSize={15}
                          />
                          <span className="sidebar-item-text">
                            <span className="sidebar-item-title">{album.title}</span>
                            {subLabel && <span className="sidebar-item-artist">{subLabel}</span>}
                          </span>
                          {isLive && isPlayingNow && (
                            <span className="eq-bars opus-sidebar-eq" aria-label="Playing">
                              <i />
                              <i />
                              <i />
                            </span>
                          )}
                        </button>
                      );
                    })
                  )
                ) : opusPeriods.length === 0 && opusForms.length === 0 ? (
                  <div className="sidebar-empty">
                    {query ? 'No matching periods or forms.' : 'No periods or forms indexed yet.'}
                  </div>
                ) : (
                  <div className="opus-sidebar-taxonomy-groups">
                    {opusPeriods.length > 0 && (
                      <div className="opus-sidebar-taxonomy-group">
                        <div className="opus-sidebar-taxonomy-heading">Periods</div>
                        {opusPeriods.map(({ period, label, count }) => {
                          const isSelected = activeClassicalPeriod === period;
                          return (
                            <button
                              key={`period-${period}`}
                              type="button"
                              className={`sidebar-item compact opus-sidebar-index-item ${isSelected ? 'is-selected' : ''}`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => onBrowseClassicalPeriod?.(period)}
                            >
                              <span className="sidebar-genre-dot" aria-hidden="true" />
                              <span className="sidebar-item-text">
                                <span className="sidebar-item-title">{label}</span>
                              </span>
                              <span className="sidebar-item-count">{count}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {opusForms.length > 0 && (
                      <div className="opus-sidebar-taxonomy-group">
                        <div className="opus-sidebar-taxonomy-heading">Forms</div>
                        {opusForms.map(({ form, label, count }) => {
                          const isSelected = activeClassicalForm === form;
                          return (
                            <button
                              key={`form-${form}`}
                              type="button"
                              className={`sidebar-item compact opus-sidebar-index-item ${isSelected ? 'is-selected' : ''}`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => onBrowseClassicalForm?.(form)}
                            >
                              <span className="sidebar-genre-dot" aria-hidden="true" />
                              <span className="sidebar-item-text">
                                <span className="sidebar-item-title">{label}</span>
                              </span>
                              <span className="sidebar-item-count">{count}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="sidebar-cat-bar" ref={dropdownRef}>
              <button
                ref={triggerRef}
                type="button"
                className={`sidebar-cat-trigger ${menuOpen ? 'is-open' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setMenuOpen((v) => !v)}
                onKeyDown={handleTriggerKeyDown}
                aria-haspopup="listbox"
                aria-expanded={menuOpen}
                aria-controls={menuOpen ? menuId : undefined}
              >
                {currentCat.icon}
                <span className="sidebar-cat-label">{currentCat.label}</span>
                {currentCat.count !== undefined && (
                  <span className="sidebar-cat-count">{currentCat.count}</span>
                )}
                <ChevronDown
                  size={13}
                  strokeWidth={1.8}
                  className="sidebar-cat-chevron"
                  aria-hidden="true"
                />
              </button>

              {showReset && (
                <div className="sidebar-dir-actions">
                  <button
                    type="button"
                    className="sidebar-reset-link"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onSelectAll}
                    title={`Clear filter: ${activeFilter?.label}`}
                  >
                    Reset
                  </button>
                </div>
              )}

              {menuOpen && (
                <div ref={menuRef} className="sidebar-cat-menu" onKeyDown={handleMenuKeyDown}>
                  <div
                    id={menuId}
                    className="sidebar-cat-menu-scroll"
                    role="listbox"
                    aria-label="Sidebar view"
                  >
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
                          onClick={() => {
                            handleSelectCategory(opt);
                            triggerRef.current?.focus();
                          }}
                        >
                          {meta.icon}
                          <span className="sidebar-cat-option-label">{meta.label}</span>
                          {meta.count !== undefined && (
                            <span className="sidebar-cat-option-count">{meta.count}</span>
                          )}
                          <span className="sidebar-cat-option-check" aria-hidden="true">
                            {isSelected && <Check size={13} strokeWidth={2} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 4. Full-Height Clean Directory List (Strictly Matches Active Dropdown Mode) */}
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
              ) : listMode === 'playlists' && filteredPlaylists.length === 0 ? (
                <div className="sidebar-empty">
                  {query ? 'No playlists match your search.' : 'No playlists yet.'}
                </div>
              ) : (
                <SidebarVirtualList
                  listMode={listMode}
                  scrollElement={listParentEl}
                  rowHeight={rowHeight}
                  filteredArtists={filteredArtists}
                  filteredGenres={filteredGenres}
                  filteredAlbums={filteredAlbums}
                  filteredPlaylists={filteredPlaylists}
                  selectedPlaylistKey={selectedPlaylistKey}
                  activeFilter={activeFilter}
                  playingArtistKey={playingArtistKey}
                  selectedAlbumId={selectedAlbumId}
                  playingAlbumKey={playingAlbumKey}
                  cacheVersion={cacheVersion}
                  onSelectFilter={onSelectFilter}
                  onSelectAlbum={onSelectAlbum}
                  onSelectPlaylist={onSelectPlaylist}
                />
              )}
            </div>
          </>
        )}
      </aside>
    );
  },
);

Sidebar.displayName = 'Sidebar';
