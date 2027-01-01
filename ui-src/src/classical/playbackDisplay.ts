import type { Track } from 'foo-webview-sdk';
import { getParentDir, trackKey } from '@/utils/format';
import {
  getComposerById,
  matchesComposerName,
  normalizeLookupText,
  resolveComposer,
} from './composerDictionary';
import {
  extractArrangementNote,
  extractEditorialNote,
  normalizeClassicalTrack,
  parseMovementInfo,
} from './normalizer';
import type { ClassicalLibraryIndex, PartitionDecision } from './types';

export interface ClassicalPlaybackMeta {
  composerName: string;
  workTitle: string;
  movementTitle: string;
  movementPosition: number;
  movementTotal: number;
  movementProgressLabel: string;
  arrangementNote?: string;
  editorialNote?: string;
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
): { label: string; arrangementNote?: string; editorialNote?: string } {
  const rawMov = movementTitle.trim();
  const cleanWork = workTitle.trim();
  if (!rawMov) return { label: '' };

  const arr = extractArrangementNote(rawMov);
  const ed = extractEditorialNote(arr.cleanText);
  const cleanMov = ed.cleanText.trim();
  if (!cleanMov) return { label: '' };

  const differsFromWork = normalizeLookupText(cleanMov) !== normalizeLookupText(cleanWork);
  if (!differsFromWork) return { label: '' };

  if (movementTotal > 1 || parseMovementInfo(cleanMov).isLikelyMovement) {
    return {
      label: cleanMov,
      ...(arr.arrangementNote ? { arrangementNote: arr.arrangementNote } : {}),
      ...(ed.editorialNote ? { editorialNote: ed.editorialNote } : {}),
    };
  }

  return { label: '' };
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
      composerName
    ).trim();
    const rawMovementTitle = (normalizedTrack.movementTitle || track.title || '').trim();
    const movementPosition = Math.max(1, lookup.movementPosition);
    const movementTotal = Math.max(1, lookup.movementTotal);
    const movementDisplay = buildMovementDisplayLabel(workTitle, rawMovementTitle, movementTotal);
    const movementProgressLabel = movementDisplay.label;
    const movementTitle = movementDisplay.label || rawMovementTitle;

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

    const arrangementNote = normalizedTrack.arrangementNote || movementDisplay.arrangementNote;
    const editorialNote = normalizedTrack.editorialNote || movementDisplay.editorialNote;

    return {
      composerName,
      workTitle,
      movementTitle,
      movementPosition,
      movementTotal,
      movementProgressLabel,
      ...(arrangementNote ? { arrangementNote } : {}),
      ...(editorialNote ? { editorialNote } : {}),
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
  const workTitle = (normalized.workTitle || track.album || track.title || composerName).trim();
  const rawMovementTitle = (normalized.movementTitle || '').trim();
  const movementDisplay = buildMovementDisplayLabel(workTitle, rawMovementTitle, 1);
  const movementProgressLabel = movementDisplay.label;
  const movementTitle = movementDisplay.label || rawMovementTitle;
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

  const arrangementNote = normalized.arrangementNote || movementDisplay.arrangementNote;
  const editorialNote = normalized.editorialNote || movementDisplay.editorialNote;

  return {
    composerName,
    workTitle,
    movementTitle,
    movementPosition: 1,
    movementTotal: 1,
    movementProgressLabel,
    ...(arrangementNote ? { arrangementNote } : {}),
    ...(editorialNote ? { editorialNote } : {}),
    creditsList,
    primaryCredits,
    overflowCreditsCount,
    creditsLine,
    albumDir,
  };
}
