import type { Track } from 'foo-webview-sdk';
import { getParentDir, trackKey } from '@/utils/format';
import {
  getComposerById,
  matchesComposerName,
  normalizeLookupText,
  resolveComposer,
} from './composerDictionary';
import { normalizeClassicalTrack, parseMovementInfo } from './normalizer';
import type { ClassicalLibraryIndex, PartitionDecision } from './types';

export interface ClassicalPlaybackMeta {
  composerName: string;
  workTitle: string;
  movementTitle: string;
  movementPosition: number;
  movementTotal: number;
  movementProgressLabel: string;
  arrangementNote?: string;
  creditsList: string[];
  primaryCredits: string[];
  overflowCreditsCount: number;
  creditsLine: string;
  albumDir: string;
}

const MAX_PRIMARY_CREDITS = 3;

function buildMovementDisplayLabel(
  workTitle: string,
  movementTitle: string,
  movementTotal: number,
): string {
  const cleanMov = movementTitle.trim();
  const cleanWork = workTitle.trim();
  if (!cleanMov) return '';

  const differsFromWork = normalizeLookupText(cleanMov) !== normalizeLookupText(cleanWork);
  if (!differsFromWork) return '';

  if (movementTotal > 1) {
    return cleanMov;
  }

  return parseMovementInfo(cleanMov).isLikelyMovement ? cleanMov : '';
}

function buildCreditsList(
  soloists: readonly string[],
  conductors: readonly string[],
  ensembles: readonly string[],
  composerId: string,
  composerName: string,
): string[] {
  const composerEntry =
    (composerId ? getComposerById(composerId) : undefined) ?? resolveComposer(composerName);
  const seen = new Set<string>();
  const parts: string[] = [];

  const appendGroup = (names: readonly string[]): void => {
    for (let i = 0; i < names.length; i++) {
      const trimmed = names[i].trim();
      if (!trimmed) continue;
      if (matchesComposerName(trimmed, composerEntry, composerName)) continue;
      const key = normalizeLookupText(trimmed);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      parts.push(trimmed);
    }
  };

  // Priority order: soloists -> conductors -> ensembles
  appendGroup(soloists);
  appendGroup(conductors);
  appendGroup(ensembles);

  return parts;
}

/**
 * Resolves the classical typography hierarchy metadata for the currently playing track,
 * regardless of the active UI library mode (`Atelier` vs `Opus`).
 *
 * Returns `null` when `track` is `null` or does not belong to the classical universe.
 */
export function resolveClassicalPlaybackMeta(
  track: Track | null,
  classicalIndex?: ClassicalLibraryIndex | null,
  decisions?: ReadonlyMap<string, PartitionDecision> | null,
): ClassicalPlaybackMeta | null {
  if (!track) return null;

  const key = trackKey(track);
  const lookup = classicalIndex?.byTrackKey.get(key);

  if (lookup) {
    const recording = classicalIndex?.recordingsById.get(lookup.recordingId);
    const normalizedTrack = lookup.track;
    const composerId = recording?.composerId || normalizedTrack.composerId;
    const composerName = (recording?.composerName || normalizedTrack.composerName || '').trim();
    const workTitle = (
      recording?.workTitle ||
      normalizedTrack.workTitle ||
      track.album ||
      track.title ||
      'Untitled Work'
    ).trim();
    const movementTitle = (normalizedTrack.movementTitle || track.title || '').trim();
    const movementPosition = Math.max(1, lookup.movementPosition);
    const movementTotal = Math.max(1, lookup.movementTotal);
    const movementProgressLabel = buildMovementDisplayLabel(
      workTitle,
      movementTitle,
      movementTotal,
    );

    const soloists =
      recording && recording.soloists.length > 0 ? recording.soloists : normalizedTrack.soloists;
    const conductors =
      recording && recording.conductors.length > 0
        ? recording.conductors
        : normalizedTrack.conductors;
    const ensembles =
      recording && recording.ensembles.length > 0 ? recording.ensembles : normalizedTrack.ensembles;

    const creditsList = buildCreditsList(soloists, conductors, ensembles, composerId, composerName);
    const primaryCredits = creditsList.slice(0, MAX_PRIMARY_CREDITS);
    const overflowCreditsCount = Math.max(0, creditsList.length - MAX_PRIMARY_CREDITS);
    const creditsLine = creditsList.join(' · ');
    const albumDir = recording?.albumDir || getParentDir(track.absolutePath || track.path);

    const arrangementNote = normalizedTrack.arrangementNote;

    return {
      composerName,
      workTitle,
      movementTitle,
      movementPosition,
      movementTotal,
      movementProgressLabel,
      ...(arrangementNote ? { arrangementNote } : {}),
      creditsList,
      primaryCredits,
      overflowCreditsCount,
      creditsLine,
      albumDir,
    };
  }

  // Safe single-track fallback when the track is classified as classical but not yet indexed
  if (decisions?.get(key)?.mode !== 'classical') {
    return null;
  }

  const normalized = normalizeClassicalTrack(track);
  const composerName = normalized.composerName.trim();
  const workTitle = (normalized.workTitle || track.album || track.title || 'Untitled Work').trim();
  const movementTitle = (normalized.movementTitle || '').trim();
  const movementProgressLabel = buildMovementDisplayLabel(workTitle, movementTitle, 1);
  const creditsList = buildCreditsList(
    normalized.soloists,
    normalized.conductors,
    normalized.ensembles,
    normalized.composerId,
    composerName,
  );
  const primaryCredits = creditsList.slice(0, MAX_PRIMARY_CREDITS);
  const overflowCreditsCount = Math.max(0, creditsList.length - MAX_PRIMARY_CREDITS);
  const creditsLine = creditsList.join(' · ');
  const albumDir = getParentDir(track.absolutePath || track.path);

  const arrangementNote = normalized.arrangementNote;

  return {
    composerName,
    workTitle,
    movementTitle,
    movementPosition: 1,
    movementTotal: 1,
    movementProgressLabel,
    ...(arrangementNote ? { arrangementNote } : {}),
    creditsList,
    primaryCredits,
    overflowCreditsCount,
    creditsLine,
    albumDir,
  };
}
