import { useMemo } from 'react';
import type { AlbumGroup, AlbumSortMode, SidebarFilter, Track } from '@/types/models';
import { getAlbumKey, getArtistKey, sortAlbums, trackKey } from '@/utils/format';
import {
  applySidebarFilter,
  buildTrackSearchIndex,
  orderRecentAlbums,
  searchAlbums,
  searchTracks,
} from '@/utils/libraryQueries';

const TRACK_MATCH_LIMIT = 80;

export interface LibraryDerivedParams {
  albums: AlbumGroup[];
  tracks: Track[];
  recentTrackKeys: string[];
  sortMode: AlbumSortMode;
  activeFilter: SidebarFilter | null;
  debouncedQuery: string;
  selectedAlbumId: string | null;
  currentTrack: Track | null;
}

export interface LibraryDerivedResult {
  trackToAlbumId: Map<string, string>;
  albumById: Map<string, AlbumGroup>;
  sortedAllAlbums: AlbumGroup[];
  recentAlbums: AlbumGroup[];
  filteredAlbums: AlbumGroup[];
  matchingTracks: Track[];
  selectedAlbum: AlbumGroup | null;
  playingAlbumKey: string | null;
  playingArtistKey: string | null;
  matchBadge: string | undefined;
}

export function useLibraryDerived({
  albums,
  tracks,
  recentTrackKeys,
  sortMode,
  activeFilter,
  debouncedQuery,
  selectedAlbumId,
  currentTrack,
}: LibraryDerivedParams): LibraryDerivedResult {
  const trackToAlbumId = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 0; i < albums.length; i++) {
      const alb = albums[i];
      for (let j = 0; j < alb.tracks.length; j++) {
        map.set(trackKey(alb.tracks[j]), alb.id);
      }
    }
    return map;
  }, [albums]);

  const albumById = useMemo(() => {
    const map = new Map<string, AlbumGroup>();
    for (let i = 0; i < albums.length; i++) {
      map.set(albums[i].id, albums[i]);
    }
    return map;
  }, [albums]);

  const sortedAllAlbums = useMemo(() => sortAlbums(albums, sortMode), [albums, sortMode]);

  const allRecentAlbums = useMemo(
    () => orderRecentAlbums(recentTrackKeys, trackToAlbumId, albumById),
    [recentTrackKeys, trackToAlbumId, albumById],
  );
  const recentAlbums = useMemo(() => allRecentAlbums.slice(0, 16), [allRecentAlbums]);

  const filteredAlbums = useMemo(
    () =>
      searchAlbums(
        applySidebarFilter(sortedAllAlbums, activeFilter, allRecentAlbums),
        debouncedQuery,
      ),
    [sortedAllAlbums, activeFilter, allRecentAlbums, debouncedQuery],
  );

  const trackSearchIndex = useMemo(() => buildTrackSearchIndex(tracks), [tracks]);

  const matchingTracks = useMemo(
    () => searchTracks(tracks, trackSearchIndex, debouncedQuery, TRACK_MATCH_LIMIT),
    [tracks, trackSearchIndex, debouncedQuery],
  );

  const selectedAlbum = useMemo<AlbumGroup | null>(() => {
    if (!selectedAlbumId) return null;
    return albumById.get(selectedAlbumId) ?? null;
  }, [albumById, selectedAlbumId]);

  const playingAlbumKey = useMemo(() => {
    if (!currentTrack) return null;
    return trackToAlbumId.get(trackKey(currentTrack)) ?? getAlbumKey(currentTrack);
  }, [currentTrack, trackToAlbumId]);

  const playingArtistKey = useMemo(
    () => (currentTrack ? getArtistKey(currentTrack) : null),
    [currentTrack],
  );

  const matchBadge = debouncedQuery.trim()
    ? `${filteredAlbums.length} alb · ${matchingTracks.length}${matchingTracks.length >= TRACK_MATCH_LIMIT ? '+' : ''} trk`
    : undefined;

  return {
    trackToAlbumId,
    albumById,
    sortedAllAlbums,
    recentAlbums,
    filteredAlbums,
    matchingTracks,
    selectedAlbum,
    playingAlbumKey,
    playingArtistKey,
    matchBadge,
  };
}
