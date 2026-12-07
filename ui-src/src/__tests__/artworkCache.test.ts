import { describe, expect, it } from 'vitest';
import {
  artworkCache,
  CANONICAL_COVER_SIZE,
  NOW_PLAYING_COVER_SIZE,
  normalizeArtworkKey,
} from '@/services/artworkCache';

describe('artworkCache album aliasing & quality tiers', () => {
  it('uses crisp Retina canonical (720px) and Now Playing (1400px) resolution tiers', () => {
    expect(CANONICAL_COVER_SIZE).toBe(720);
    expect(NOW_PLAYING_COVER_SIZE).toBe(1400);
  });

  it('aliases all tracks of a multi-track album to the canonical cover key', () => {
    const t1 = 'C:\\Music\\Watch The Throne\\01 No Church In The Wild.flac';
    const t2 = 'C:\\Music\\Watch The Throne\\02 Lift Off.flac';
    const t3 = 'C:\\Music\\Watch The Throne\\03 Otis.flac';

    artworkCache.registerAlbumAliases([
      {
        title: 'Watch The Throne',
        coverTrackPath: t1,
        tracks: [{ path: t1 }, { path: t2 }, { path: t3 }],
      },
    ]);

    const expected = normalizeArtworkKey(t1);
    expect(artworkCache.resolveCanonicalKey(t1)).toBe(expected);
    expect(artworkCache.resolveCanonicalKey(t2)).toBe(expected);
    expect(artworkCache.resolveCanonicalKey(t3)).toBe(expected);
  });

  it('does not collapse Unknown Album tracks onto a single shared cover key', () => {
    const s1 = 'C:\\Music\\Singles\\Track A.flac';
    const s2 = 'C:\\Music\\Singles\\Track B.flac';

    artworkCache.registerAlbumAliases([
      {
        title: 'Unknown Album',
        coverTrackPath: s1,
        tracks: [{ path: s1 }, { path: s2 }],
      },
    ]);

    expect(artworkCache.resolveCanonicalKey(s1)).toBe(normalizeArtworkKey(s1));
    expect(artworkCache.resolveCanonicalKey(s2)).toBe(normalizeArtworkKey(s2));
  });
});
