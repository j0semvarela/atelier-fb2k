import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AlbumGroup, Track } from '@/types/models';
import { trackKey } from '@/utils/format';
import {
  clearClassicalTagCache,
  hydrateClassicalTags,
  invalidateClassicalTagCache,
  queryExplicitModePaths,
} from './bridge';
import { buildClassicalIndex } from './classicalIndex';
import { normalizeClassicalTracks } from './normalizer';
import { partitionLibrary } from './partition';
import type {
  ClassicalLibraryIndex,
  ClassicalPartitionConfig,
  ClassicalRawTags,
  PartitionDecision,
} from './types';

export interface UseClassicalLibraryParams {
  tracks: readonly Track[];
  albums: AlbumGroup[];
  recentTrackKeys: readonly string[];
  cacheVersion: number;
  partitionConfig: ClassicalPartitionConfig;
}

export interface UseClassicalLibraryResult {
  standardTracks: Track[];
  standardAlbums: AlbumGroup[];
  classicalTracks: Track[];
  classicalIndex: ClassicalLibraryIndex;
  decisions: Map<string, PartitionDecision>;
  isHydrating: boolean;
  classicalTrackCount: number;
  standardTrackCount: number;
  refreshClassicalTags: (trackKeys?: readonly string[]) => void;
}

const EMPTY_TRACKS: Track[] = [];
const EMPTY_KEYS: string[] = [];

export function useClassicalLibrary({
  tracks,
  albums,
  recentTrackKeys,
  cacheVersion,
  partitionConfig,
}: UseClassicalLibraryParams): UseClassicalLibraryResult {
  const [explicitModeKeys, setExplicitModeKeys] = useState<string[]>(EMPTY_KEYS);
  const [rawTagsByKey, setRawTagsByKey] = useState<Map<string, ClassicalRawTags>>(() => new Map());
  const [isHydrating, setIsHydrating] = useState(false);
  const [tagRefreshNonce, setTagRefreshNonce] = useState(0);

  const attemptedKeysRef = useRef<Set<string>>(new Set());
  const prevCacheVersionRef = useRef<number>(cacheVersion);

  const refreshClassicalTags = useCallback((trackKeys?: readonly string[]) => {
    if (trackKeys && trackKeys.length > 0) {
      invalidateClassicalTagCache([...trackKeys]);
      for (let i = 0; i < trackKeys.length; i++) {
        attemptedKeysRef.current.delete(trackKeys[i]);
      }
    } else {
      clearClassicalTagCache();
      attemptedKeysRef.current.clear();
    }
    setTagRefreshNonce((n) => n + 1);
  }, []);

  // Probe explicit `%ATELIER_MODE%` paths once per cacheVersion (non-blocking)
  useEffect(() => {
    let cancelled = false;
    if (prevCacheVersionRef.current !== cacheVersion) {
      prevCacheVersionRef.current = cacheVersion;
      attemptedKeysRef.current.clear();
      clearClassicalTagCache();
      setRawTagsByKey(new Map());
    }

    void queryExplicitModePaths().then((keys) => {
      if (cancelled) return;
      setExplicitModeKeys(keys.length > 0 ? keys : EMPTY_KEYS);
    });

    return () => {
      cancelled = true;
    };
  }, [cacheVersion]);

  const partitionResult = useMemo(
    () => partitionLibrary(tracks, partitionConfig, rawTagsByKey),
    [tracks, partitionConfig, rawTagsByKey],
  );

  const explicitModeKeySet = useMemo(() => new Set(explicitModeKeys), [explicitModeKeys]);

  const candidateTracks = useMemo(() => {
    if (partitionResult.classicalTracks.length === 0 && explicitModeKeySet.size === 0) {
      return EMPTY_TRACKS;
    }
    const seen = new Set<string>();
    const out: Track[] = [];
    for (let i = 0; i < partitionResult.classicalTracks.length; i++) {
      const tr = partitionResult.classicalTracks[i];
      const key = trackKey(tr);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(tr);
      }
    }
    if (explicitModeKeySet.size > 0) {
      for (let i = 0; i < tracks.length; i++) {
        const tr = tracks[i];
        const key = trackKey(tr);
        if (explicitModeKeySet.has(key) && !seen.has(key)) {
          seen.add(key);
          out.push(tr);
        }
      }
    }
    return out;
  }, [partitionResult.classicalTracks, explicitModeKeySet, tracks]);

  // Background non-blocking hydration for candidate classical + explicit-mode tracks
  useEffect(() => {
    const pending: Track[] = [];
    for (let i = 0; i < candidateTracks.length; i++) {
      const tr = candidateTracks[i];
      if (!attemptedKeysRef.current.has(trackKey(tr))) {
        pending.push(tr);
      }
    }

    if (pending.length === 0) {
      setIsHydrating(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setIsHydrating(true);

    void hydrateClassicalTags(pending, { signal: controller.signal })
      .then((fetched) => {
        if (cancelled || controller.signal.aborted) return;
        for (let i = 0; i < pending.length; i++) {
          attemptedKeysRef.current.add(trackKey(pending[i]));
        }
        if (fetched.size > 0) {
          setRawTagsByKey((prev) => {
            const next = new Map(prev);
            for (const [key, tags] of fetched.entries()) {
              next.set(key, tags);
            }
            return next;
          });
        }
      })
      .finally(() => {
        if (!cancelled && !controller.signal.aborted) {
          setIsHydrating(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [candidateTracks, cacheVersion, tagRefreshNonce]);

  const normalizedTracks = useMemo(
    () => normalizeClassicalTracks(partitionResult.classicalTracks, rawTagsByKey),
    [partitionResult.classicalTracks, rawTagsByKey],
  );

  const recentTrackKeySet = useMemo(
    () => (recentTrackKeys.length > 0 ? new Set(recentTrackKeys) : undefined),
    [recentTrackKeys],
  );

  const classicalIndex = useMemo(
    () => buildClassicalIndex(normalizedTracks, { recentTrackKeys: recentTrackKeySet }),
    [normalizedTracks, recentTrackKeySet],
  );

  // Zero-overhead Standard Mode fast path: preserve exact `albums` reference when 0 classical tracks
  const standardAlbums = useMemo<AlbumGroup[]>(() => {
    if (partitionResult.classicalTracks.length === 0) {
      return albums;
    }
    const classicalKeys = new Set<string>();
    for (let i = 0; i < partitionResult.classicalTracks.length; i++) {
      classicalKeys.add(trackKey(partitionResult.classicalTracks[i]));
    }
    const filtered: AlbumGroup[] = [];
    for (let i = 0; i < albums.length; i++) {
      const alb = albums[i];
      let hasClassical = false;
      for (let j = 0; j < alb.tracks.length; j++) {
        if (classicalKeys.has(trackKey(alb.tracks[j]))) {
          hasClassical = true;
          break;
        }
      }
      if (!hasClassical) {
        filtered.push(alb);
        continue;
      }
      const remaining = alb.tracks.filter((tr) => !classicalKeys.has(trackKey(tr)));
      if (remaining.length === 0) continue;
      const discNumbers = new Set<number>();
      let totalDuration = 0;
      for (let j = 0; j < remaining.length; j++) {
        totalDuration += Number.isFinite(remaining[j].duration) ? remaining[j].duration : 0;
        if (remaining[j].discNumber > 0) {
          discNumbers.add(remaining[j].discNumber);
        }
      }
      filtered.push({
        ...alb,
        tracks: remaining,
        trackCount: remaining.length,
        discCount: Math.max(1, discNumbers.size),
        totalDuration,
        coverTrackPath: remaining[0].path,
        coverTrackSubsong: remaining[0].subsong,
      });
    }
    return filtered;
  }, [albums, partitionResult.classicalTracks]);

  return {
    standardTracks: partitionResult.standardTracks,
    standardAlbums,
    classicalTracks: partitionResult.classicalTracks,
    classicalIndex,
    decisions: partitionResult.decisions,
    isHydrating,
    classicalTrackCount: partitionResult.classicalTracks.length,
    standardTrackCount: partitionResult.standardTracks.length,
    refreshClassicalTags,
  };
}
