// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import type { PlaybackHookResult } from '@/hooks/usePlayback';
import type { PlaybackSnapshot } from '@/types/models';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';
import { clearAlbumBookletsCache, type ClassicalPlaybackMeta } from '@/classical';
import { NowPlayingView } from '@/components/NowPlayingView';
import { PlayerBar } from '@/components/PlayerBar';
import { playbackClock } from '@/services/playbackClock';
import { syncVolumeState } from '@/services/volumeStore';

function makePlayer(overrides: Partial<PlaybackSnapshot> = {}): PlaybackHookResult {
  const playback = makePlayback(overrides);
  return {
    playback,
    coverUrl: null,
    palette: DEFAULT_PALETTE,
    outputState: makeOutput(),
    togglePlayPause: vi.fn(async () => {}),
    nextTrack: vi.fn(async () => {}),
    prevTrack: vi.fn(async () => {}),
    stopPlayback: vi.fn(async () => {}),
    seekTo: vi.fn(async () => {}),
    setVolume: vi.fn(async () => {}),
    setBitPerfectVolume: vi.fn(async () => true),
    toggleMute: vi.fn(async () => {}),
    toggleShuffle: vi.fn(async () => {}),
    cycleRepeat: vi.fn(async () => {}),
    setPlaybackOrder: vi.fn(async () => true),
    toggleStopAfterCurrent: vi.fn(async () => ({ ok: true as const, enabled: true })),
    refreshOutputDevices: vi.fn(async () => {}),
    selectOutputDevice: vi.fn(async () => true),
    setOutputBufferMs: vi.fn(async () => true),
  };
}

describe('Ola 8b — Classical Typography Cleanup, NowPlayingView & PlayerBar', () => {
  beforeEach(() => {
    clearAlbumBookletsCache();
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    playbackClock.sync({ playing: false, position: 0, duration: 0 });
    syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });
  });

  afterEach(() => {
    clearAlbumBookletsCache();
    vi.restoreAllMocks();
  });

  it('contains zero text-transform: uppercase, zero all-small-caps, and zero backdrop-filter in classical.css, and uses Newsreader Italic for NowPlaying movements', () => {
    const classicalCss = readFileSync(
      path.resolve(__dirname, '../../styles/classical.css'),
      'utf8',
    );

    expect(classicalCss).not.toMatch(/text-transform\s*:\s*uppercase/i);
    expect(classicalCss).not.toMatch(/all-small-caps/i);
    expect(classicalCss).not.toMatch(/backdrop-filter/i);

    const movementBlock = classicalCss.match(/\.np-classical-movement\s*\{[^}]+\}/);
    expect(movementBlock).not.toBeNull();
    expect(movementBlock?.[0]).toContain('font-family: var(--font-serif)');
    expect(movementBlock?.[0]).toContain('font-style: italic');

    const singleMovModifier = classicalCss.match(
      /\.np-track-headings--classical\.is-single-movement\s+\.np-classical-credits\s*\{[^}]+\}/,
    );
    expect(singleMovModifier).not.toBeNull();
    expect(singleMovModifier?.[0]).toContain('font-size: 14px');
  });

  it('renders NowPlayingView with .is-single-movement and balanced meta for 1-movement works vs clean italic movement + tooltip for arranged multi-movement works', () => {
    const singleTrack = makeTrack({
      path: 'D:\\Classical\\Debussy\\01.flac',
      title: "Prélude à l'après-midi d'un faune, L. 86",
      artist: 'Claudio Abbado',
      album: "Debussy: Prélude à l'après-midi d'un faune",
      date: '1987',
      genre: 'Classical',
    });

    const singleMeta: ClassicalPlaybackMeta = {
      composerName: 'Claude Debussy',
      workTitle: "Prélude à l'après-midi d'un faune, L. 86",
      movementTitle: "Prélude à l'après-midi d'un faune, L. 86",
      movementPosition: 1,
      movementTotal: 1,
      movementProgressLabel: '',
      creditsList: ['Claudio Abbado', 'Berliner Philharmoniker'],
      primaryCredits: ['Claudio Abbado', 'Berliner Philharmoniker'],
      overflowCreditsCount: 0,
      creditsLine: 'Claudio Abbado · Berliner Philharmoniker',
      albumDir: 'D:\\Classical\\Debussy',
    };

    const { container, rerender } = render(
      <NowPlayingView
        player={makePlayer({ track: singleTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        classicalMeta={singleMeta}
      />,
    );

    const singleHeadings = container.querySelector('.np-track-headings--classical');
    expect(singleHeadings).toHaveClass('is-single-movement');
    expect(container.querySelector('.np-classical-composer')?.textContent).toBe('Claude Debussy');
    expect(container.querySelector('.np-classical-movement')).toBeNull();
    expect(container.querySelector('.np-classical-credits')?.textContent).toBe(
      'Claudio Abbado · Berliner Philharmoniker',
    );
    expect(container.querySelector('.np-classical-single-meta')?.textContent).toBe('1987');

    // Multi-movement arranged piece: no .is-single-movement, clean movement text, arrangement in tooltip
    const multiTrack = makeTrack({
      path: 'D:\\Classical\\Heifetz\\02.flac',
      title:
        'Debussy: Préludes, Book 1, L. 117: VIII. La fille aux cheveux de lin (Arr. Spindler for Violin & Orchestra)',
      artist: 'Itzhak Perlman',
      album: 'Homage to Heifetz',
      date: '2015',
      genre: 'Classical',
    });

    const multiMeta: ClassicalPlaybackMeta = {
      composerName: 'Claude Debussy',
      workTitle: 'Préludes, Book 1, L. 117',
      movementTitle: 'VIII. La fille aux cheveux de lin',
      movementPosition: 8,
      movementTotal: 12,
      movementProgressLabel: 'VIII. La fille aux cheveux de lin',
      arrangementNote: 'Arr. Spindler for Violin & Orchestra',
      creditsList: ['Itzhak Perlman', 'London Philharmonic Orchestra'],
      primaryCredits: ['Itzhak Perlman', 'London Philharmonic Orchestra'],
      overflowCreditsCount: 0,
      creditsLine: 'Itzhak Perlman · London Philharmonic Orchestra',
      albumDir: 'D:\\Classical\\Heifetz',
    };

    rerender(
      <NowPlayingView
        player={makePlayer({ track: multiTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        classicalMeta={multiMeta}
      />,
    );

    const multiHeadings = container.querySelector('.np-track-headings--classical');
    expect(multiHeadings).not.toHaveClass('is-single-movement');
    const movEl = container.querySelector('.np-classical-movement');
    expect(movEl?.textContent).toBe('VIII. La fille aux cheveux de lin');
    expect(movEl?.getAttribute('title')).toBe(
      'VIII. La fille aux cheveux de lin (Arr. Spindler for Violin & Orchestra)',
    );
    expect(container.querySelector('.np-classical-single-meta')).toBeNull();

    // PlayerBar keeps 3 clean lines and preserves arrangementNote in tooltip
    const pb = render(
      <PlayerBar
        player={makePlayer({ track: multiTrack })}
        cacheVersion={0}
        audioConsoleOpen={false}
        onToggleAudioConsole={vi.fn()}
        outputPopoverRequest={null}
        onConsumeOutputPopoverRequest={vi.fn()}
        onOpenNowPlaying={vi.fn()}
        onOpenSettings={vi.fn()}
        classicalMeta={multiMeta}
      />,
    );
    expect(pb.container.querySelector('.pb-classical-composer')?.textContent).toBe(
      'Claude Debussy',
    );
    expect(pb.container.querySelector('.pb-classical-sub')?.textContent).toBe(
      'VIII. La fille aux cheveux de lin',
    );
    expect(pb.container.querySelector('.pb-classical-sub')?.getAttribute('title')).toContain(
      '(Arr. Spindler for Violin & Orchestra)',
    );
  });
});
