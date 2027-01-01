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
  writeWorkTagBatch,
} from './bridge';
export type {
  HydrateClassicalTagsOptions,
  PickClassicalFolderOptions,
  WriteWorkTagBatchOptions,
  WriteWorkTagBatchResult,
} from './bridge';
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
  KNOWN_SOLOIST_INSTRUMENTS,
  getKnownConductorCount,
  isKnownConductor,
  parseConductorHint,
  resolvePerformerInstrument,
} from './performerRoles';
export type { ConductorHintResult } from './performerRoles';
export {
  buildCanonicalWorkKey,
  extractArrangementNote,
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
export {
  COMPOSER_PORTRAIT_STORAGE_KEY,
  MAX_PUBLIC_DOMAIN_DEATH_YEAR,
  PORTRAIT_CACHE_TTL_MS,
  __resetComposerPortraitCacheForTest,
  clearComposerPortraitCache,
  fetchComposerPortrait,
  getCachedComposerPortrait,
  getComposerMonogram,
  isHistoricalPublicDomainComposer,
  isPortraitEligible,
} from './composerPortraits';
export { useComposerPortrait } from './useComposerPortrait';
export type { UseComposerPortraitResult } from './useComposerPortrait';
export {
  INSTRUMENT_PHOTO_PAGES,
  PERIOD_ART_PAGES,
  WIKIMEDIA_CACHE_TTL_MS,
  WIKIMEDIA_MEDIA_STORAGE_KEY,
  __resetWikimediaMediaCacheForTest,
  clearWikimediaMediaCache,
  fetchVerifiedWikimediaThumbnail,
  getCachedWikimediaThumbnail,
  getInstrumentPhotoPage,
  getPeriodArtPage,
  isVerifiedFreeLicense,
} from './wikimediaMedia';
export type { FetchVerifiedWikimediaOptions } from './wikimediaMedia';
export { useWikimediaThumbnail } from './useWikimediaThumbnail';
export type {
  UseWikimediaThumbnailOptions,
  UseWikimediaThumbnailResult,
} from './useWikimediaThumbnail';
export {
  SHUFFLE_PAUSED_TOAST,
  isShuffleOrder,
  playClassicalWork,
  playClassicalWorkNext,
  queueClassicalWork,
} from './playbackActions';
export type { PlayClassicalWorkResult } from './playbackActions';
export {
  CLASSICAL_FORM_LABELS,
  CLASSICAL_FORM_ORDER,
  CLASSICAL_PERFORMER_ROLE_LABELS,
  CLASSICAL_PERIOD_LABELS,
  CLASSICAL_PERIOD_ORDER,
  formatClassicalResolution,
  formatClassicalTechSpec,
  formatFormLabel,
  formatPeriodLabel,
  formatRecordingCredits,
  pluralizeClassical,
} from './labels';
