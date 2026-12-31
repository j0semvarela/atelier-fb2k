export * from './types';
export {
  classifyTrack,
  isPathInsideRoot,
  normalizeWindowsPath,
  partitionLibrary,
} from './partition';
export {
  CLASSICAL_TITLEFORMAT_FIELDS,
  DEFAULT_HYDRATE_CHUNK_SIZE,
  EXPLICIT_MODE_QUERY,
  clearClassicalTagCache,
  getLibraryRoots,
  hydrateClassicalTags,
  invalidateClassicalTagCache,
  listAlbumPdfBooklets,
  openBookletPdf,
  pickClassicalFolder,
  queryExplicitModePaths,
} from './bridge';
export type { HydrateClassicalTagsOptions, PickClassicalFolderOptions } from './bridge';
export {
  COMPOSER_DICTIONARY,
  formatComposerLifespan,
  getComposerById,
  getComposerCount,
  getComposerMatchKeys,
  matchesComposerName,
  normalizeLookupText,
  resolveComposer,
} from './composerDictionary';
export {
  KNOWN_CONDUCTORS,
  getKnownConductorCount,
  isKnownConductor,
  parseConductorHint,
} from './performerRoles';
export type { ConductorHintResult } from './performerRoles';
export {
  buildCanonicalWorkKey,
  extractCatalogNumber,
  extractPerformers,
  inferClassicalForm,
  inferClassicalPeriod,
  normalizeClassicalTrack,
  normalizeClassicalTracks,
  parseMovementInfo,
  stripStructuralDivisionSuffix,
} from './normalizer';
export type { CatalogExtraction, ExtractedPerformers, ParsedMovementInfo } from './normalizer';
export { buildClassicalIndex } from './classicalIndex';
export { searchClassicalIndex } from './search';
export {
  __resetClassicalPrefsForTest,
  getClassicalPrefs,
  resetPartitionConfig,
  setClassicalSection,
  setLibraryMode,
  updatePartitionConfig,
  useClassicalPrefs,
  useLibraryMode,
} from './classicalPrefs';
export type { ClassicalPreferences, ClassicalSection } from './classicalPrefs';
export { useClassicalLibrary } from './useClassicalLibrary';
export type { UseClassicalLibraryParams, UseClassicalLibraryResult } from './useClassicalLibrary';
export { resolveClassicalPlaybackMeta } from './playbackDisplay';
export type { ClassicalPlaybackMeta } from './playbackDisplay';
export { clearAlbumBookletsCache, useAlbumBooklets } from './useAlbumBooklets';
export type { UseAlbumBookletsResult } from './useAlbumBooklets';
