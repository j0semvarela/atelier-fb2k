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
  buildCanonicalWorkKey,
  extractCatalogNumber,
  extractPerformers,
  inferClassicalForm,
  inferClassicalPeriod,
  normalizeClassicalTrack,
  normalizeClassicalTracks,
  parseMovementInfo,
} from './normalizer';
export type { CatalogExtraction, ExtractedPerformers, ParsedMovementInfo } from './normalizer';
export { buildClassicalIndex } from './classicalIndex';
export { searchClassicalIndex } from './search';
