import { describe, expect, it } from 'vitest';
import { makeTrack } from '@/__tests__/helpers/testFixtures';
import {
  DEFAULT_CLASSICAL_GENRES,
  DEFAULT_CLASSICAL_PARTITION_CONFIG,
  type ClassicalPartitionConfig,
  type ClassicalRawTags,
} from '@/classical/types';
import {
  classifyTrack,
  isPathInsideRoot,
  normalizeWindowsPath,
  partitionLibrary,
} from '@/classical/partition';

function makeConfig(overrides: Partial<ClassicalPartitionConfig> = {}): ClassicalPartitionConfig {
  return {
    ...DEFAULT_CLASSICAL_PARTITION_CONFIG,
    ...overrides,
  };
}

describe('classical/partition — normalizeWindowsPath & isPathInsideRoot', () => {
  it('normalizes file://, file:///, %20, accents, backslashes, repeated slashes, and trailing slashes', () => {
    expect(normalizeWindowsPath('file:///C:/M%C3%BAsica/Cl%C3%A1sica/')).toBe('c:/música/clásica');
    expect(normalizeWindowsPath('file://C:\\My%20Music\\\\Classical\\')).toBe(
      'c:/my music/classical',
    );
    expect(normalizeWindowsPath('file://localhost/C:/Music/Baroque/')).toBe('c:/music/baroque');
    expect(normalizeWindowsPath('C:\\Music\\100% Classical\\01.flac')).toBe(
      'c:/music/100% classical/01.flac',
    );
    expect(normalizeWindowsPath('C:\\')).toBe('c:/');
    expect(normalizeWindowsPath('C:///')).toBe('c:/');
    expect(normalizeWindowsPath('C:')).toBe('c:/');
    expect(normalizeWindowsPath('\\\\NAS\\Music\\\\Classical\\')).toBe('//nas/music/classical');
    expect(normalizeWindowsPath('file://NAS/Music/Classical/')).toBe('//nas/music/classical');
    expect(normalizeWindowsPath('   ')).toBe('');
  });

  it('normalizes composed and decomposed Unicode accents equivalently', () => {
    const composed = normalizeWindowsPath('C:\\Música\\Clásica\\Bach.flac');
    const decomposed = normalizeWindowsPath('C:\\Mu\u0301sica\\Cla\u0301sica\\Bach.flac');
    expect(composed).toBe(decomposed);
  });

  it('enforces strict path segment boundaries so Classical never matches ClassicalRock', () => {
    expect(
      isPathInsideRoot('C:\\Music\\Classical\\Beethoven\\01.flac', 'C:\\Music\\Classical'),
    ).toBe(true);
    expect(isPathInsideRoot('C:\\Music\\ClassicalRock\\track.flac', 'C:\\Music\\Classical')).toBe(
      false,
    );
    expect(isPathInsideRoot('C:\\Music\\Classical2\\track.flac', 'C:\\Music\\Classical\\')).toBe(
      false,
    );
    expect(
      isPathInsideRoot(
        'file:///C:/M%C3%BAsica/Cl%C3%A1sica/Mozart/K550.flac',
        'c:\\música\\clásica\\',
      ),
    ).toBe(true);
    expect(isPathInsideRoot('D:\\Symphony.flac', 'D:\\')).toBe(true);
    expect(isPathInsideRoot('E:\\Symphony.flac', 'D:\\')).toBe(false);
    expect(isPathInsideRoot('C:\\Music\\Classical', 'C:\\Music\\Classical\\')).toBe(true);
    expect(isPathInsideRoot('', 'C:\\Music\\Classical')).toBe(false);
    expect(isPathInsideRoot('C:\\Music\\Classical\\01.flac', '')).toBe(false);
  });
});

describe('classical/partition — classifyTrack & hybrid priority rules', () => {
  it('exports the canonical default classical genres and config', () => {
    expect(DEFAULT_CLASSICAL_GENRES).toEqual([
      'Classical',
      'Baroque',
      'Romantic',
      'Chamber',
      'Opera',
      'Orchestral',
      'Choral',
      'Symphonic',
      'Early Music',
      'Renaissance',
      'Medieval',
      'Contemporary Classical',
      'Solo Instrumental',
    ]);
    expect(DEFAULT_CLASSICAL_PARTITION_CONFIG.priority).toBe('folder-first');
    expect(DEFAULT_CLASSICAL_PARTITION_CONFIG.folderRoots).toEqual([]);
  });

  it('applies explicit %ATELIER_MODE% exclusions before folder roots and genres', () => {
    const config = makeConfig({
      folderRoots: ['C:\\Music\\Classical'],
    });
    const track = makeTrack({
      path: 'C:\\Music\\Classical\\Beethoven\\01.flac',
      genre: 'Classical',
    });

    expect(classifyTrack(track, config, { atelierMode: 'standard' })).toEqual({
      mode: 'standard',
      reason: 'explicit-tag-exclude',
    });
    expect(classifyTrack(track, config, { atelierMode: 'EXCLUDE' })).toEqual({
      mode: 'standard',
      reason: 'explicit-tag-exclude',
    });
    expect(classifyTrack(track, config, { atelierMode: ' none ' })).toEqual({
      mode: 'standard',
      reason: 'explicit-tag-exclude',
    });
  });

  it('applies excludedFolders before folderRoots, classical genres, and explicit classical tag', () => {
    const config = makeConfig({
      folderRoots: ['C:\\Music\\Classical'],
      excludedFolders: ['C:\\Music\\Classical\\Soundtracks'],
      priority: 'folder-first',
    });
    const ostInClassical = makeTrack({
      path: 'C:\\Music\\Classical\\Soundtracks\\Interstellar.flac',
      genre: 'Orchestral',
    });

    expect(classifyTrack(ostInClassical, config, { atelierMode: 'classical' })).toEqual({
      mode: 'standard',
      reason: 'excluded-folder',
    });
  });

  it('applies explicit %ATELIER_MODE% = classical even outside folderRoots or with excluded genres', () => {
    const config = makeConfig({
      folderRoots: ['C:\\Music\\Classical'],
      excludedGenres: ['Soundtrack'],
    });
    const crossover = makeTrack({
      path: 'C:\\Music\\Pop\\Max Richter\\Sleep.flac',
      genre: 'Soundtrack',
    });

    expect(classifyTrack(crossover, config, { atelierMode: 'Classical' })).toEqual({
      mode: 'classical',
      reason: 'explicit-tag-classical',
    });
  });

  it('distinguishes folder-first vs metadata-first priority for OST tracks inside a classical folder', () => {
    const ostTrack = makeTrack({
      path: 'C:\\Music\\Classical\\Film\\BladeRunner.flac',
      genre: 'Soundtrack',
    });

    const folderFirst = makeConfig({
      folderRoots: ['C:\\Music\\Classical'],
      excludedGenres: ['Soundtrack', 'OST'],
      priority: 'folder-first',
    });
    expect(classifyTrack(ostTrack, folderFirst)).toEqual({
      mode: 'classical',
      reason: 'folder-root',
    });

    const metadataFirst = makeConfig({
      folderRoots: ['C:\\Music\\Classical'],
      excludedGenres: ['Soundtrack', 'OST'],
      priority: 'metadata-first',
    });
    expect(classifyTrack(ostTrack, metadataFirst)).toEqual({
      mode: 'standard',
      reason: 'excluded-genre',
    });
  });

  it('supports multi-genre strings split by ; , / and | with case-insensitive matching', () => {
    const config = makeConfig({
      excludedGenres: ['OST'],
    });

    expect(
      classifyTrack(makeTrack({ path: 'C:\\Music\\A.flac', genre: 'Classical; Baroque' }), config),
    ).toEqual({ mode: 'classical', reason: 'classical-genre' });

    expect(
      classifyTrack(
        makeTrack({ path: 'C:\\Music\\B.flac', genre: 'Jazz, Solo Instrumental' }),
        config,
      ),
    ).toEqual({ mode: 'classical', reason: 'classical-genre' });

    expect(
      classifyTrack(makeTrack({ path: 'C:\\Music\\C.flac', genre: 'Folk / Early Music' }), config),
    ).toEqual({ mode: 'classical', reason: 'classical-genre' });

    expect(
      classifyTrack(makeTrack({ path: 'C:\\Music\\D.flac', genre: 'Ambient | romantic' }), config),
    ).toEqual({ mode: 'classical', reason: 'classical-genre' });

    // Excluded genre wins over classical genre when evaluated in metadata phase
    expect(
      classifyTrack(makeTrack({ path: 'C:\\Music\\E.flac', genre: 'Orchestral; OST' }), config),
    ).toEqual({ mode: 'standard', reason: 'excluded-genre' });
  });

  it('falls back to track.path when absolutePath is empty and defaults unmatched tracks to standard', () => {
    const config = makeConfig({
      folderRoots: ['C:\\Música\\Clásica'],
    });
    const fileUriTrack = makeTrack({
      path: 'file:///C:/M%C3%BAsica/Cl%C3%A1sica/Bach/01.flac',
      absolutePath: '',
      genre: '',
    });
    expect(classifyTrack(fileUriTrack, config)).toEqual({
      mode: 'classical',
      reason: 'folder-root',
    });

    const rockTrack = makeTrack({
      path: 'C:\\Music\\ClassicalRock\\01.flac',
      genre: 'Progressive Rock',
    });
    expect(classifyTrack(rockTrack, config)).toEqual({
      mode: 'standard',
      reason: 'default-standard',
    });
  });

  it('evaluates classicalGenres before folderRoots under metadata-first priority', () => {
    const config = makeConfig({
      folderRoots: ['C:\\Music\\Classical'],
      priority: 'metadata-first',
    });
    const track = makeTrack({
      path: 'C:\\Music\\Classical\\Mozart\\01.flac',
      genre: 'Classical',
    });
    expect(classifyTrack(track, config)).toEqual({
      mode: 'classical',
      reason: 'classical-genre',
    });

    const untaggedInFolder = makeTrack({
      path: 'C:\\Music\\Classical\\Mozart\\02.flac',
      genre: '',
    });
    expect(classifyTrack(untaggedInFolder, config)).toEqual({
      mode: 'classical',
      reason: 'folder-root',
    });
  });
});

describe('classical/partition — partitionLibrary', () => {
  it('partitions tracks in O(N) without mutating input, supporting subsong keys and rawTagsByKey', () => {
    const tClassicalFolder = makeTrack({
      handle: 'h1',
      path: 'C:\\Music\\Classical\\Bach\\01.flac',
      genre: '',
    });
    const tTrapFolder = makeTrack({
      handle: 'h2',
      path: 'C:\\Music\\ClassicalRock\\01.flac',
      genre: 'Rock',
    });
    const tCueClassical = makeTrack({
      handle: 'h3',
      path: 'C:\\Music\\Misc\\Recital.flac',
      subsong: 2,
      genre: 'Electronic',
    });
    const tCueExcluded = makeTrack({
      handle: 'h4',
      path: 'C:\\Music\\Classical\\BoxSet.flac',
      subsong: 3,
      genre: 'Classical',
    });
    const tGenreFallback = makeTrack({
      handle: 'h5',
      path: 'D:\\Albums\\Vivaldi.flac',
      genre: 'Baroque; Chamber',
    });

    const input = Object.freeze([
      tClassicalFolder,
      tTrapFolder,
      tCueClassical,
      tCueExcluded,
      tGenreFallback,
    ]);

    const rawTagsByKey = new Map<string, ClassicalRawTags>([
      ['C:\\Music\\Misc\\Recital.flac|subsong:2', { atelierMode: 'classical' }],
      ['C:\\Music\\Classical\\BoxSet.flac|subsong:3', { atelierMode: 'exclude' }],
    ]);

    const config = makeConfig({
      folderRoots: ['C:\\Music\\Classical'],
    });

    const result = partitionLibrary(input, config, rawTagsByKey);

    expect(result.classicalTracks).toEqual([tClassicalFolder, tCueClassical, tGenreFallback]);
    expect(result.standardTracks).toEqual([tTrapFolder, tCueExcluded]);
    expect(result.decisions.size).toBe(5);
    expect(result.decisions.get('C:\\Music\\Classical\\Bach\\01.flac')).toEqual({
      mode: 'classical',
      reason: 'folder-root',
    });
    expect(result.decisions.get('C:\\Music\\Misc\\Recital.flac|subsong:2')).toEqual({
      mode: 'classical',
      reason: 'explicit-tag-classical',
    });
    expect(result.decisions.get('C:\\Music\\Classical\\BoxSet.flac|subsong:3')).toEqual({
      mode: 'standard',
      reason: 'explicit-tag-exclude',
    });
    expect(result.decisions.get('C:\\Music\\ClassicalRock\\01.flac')).toEqual({
      mode: 'standard',
      reason: 'default-standard',
    });
  });
});
