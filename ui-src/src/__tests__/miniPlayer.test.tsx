// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { MiniPlayerView } from '@/components/MiniPlayerView';
import { clearAlbumExtraMetaCache } from '@/services/fbActions';
import { playbackClock } from '@/services/playbackClock';
import { resetVolumeState, syncVolumeState } from '@/services/volumeStore';

const readStyleSheet = (name: string): string =>
  readFileSync(path.resolve(__dirname, '../styles', name), 'utf8');

function normalizeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCssRuleBody(css: string, selector: string, mediaQuery?: string): string {
  const normalized = normalizeCss(css);
  const scope = (() => {
    if (!mediaQuery) return normalized;
    const normMedia = normalizeCss(mediaQuery);
    const idx = normalized.indexOf(normMedia);
    expect(idx, `Expected ${normMedia} block`).toBeGreaterThanOrEqual(0);
    const open = normalized.indexOf('{', idx + normMedia.length);
    let depth = 1;
    let cursor = open + 1;
    while (cursor < normalized.length && depth > 0) {
      if (normalized[cursor] === '{') depth++;
      else if (normalized[cursor] === '}') depth--;
      cursor++;
    }
    return normalized.slice(open + 1, cursor - 1).trim();
  })();

  const normSel = normalizeCss(selector);
  let start = 0;
  while (start < scope.length) {
    const idx = scope.indexOf(normSel, start);
    if (idx === -1) break;
    const before = idx === 0 ? '' : scope[idx - 1];
    const afterIdx = idx + normSel.length;
    const rest = scope.slice(afterIdx).trimStart();
    if (
      (before === '' || before === '}' || before === ' ' || before === ';') &&
      rest.startsWith('{')
    ) {
      const open = scope.indexOf('{', afterIdx);
      const close = scope.indexOf('}', open + 1);
      if (open !== -1 && close !== -1) {
        return scope.slice(open + 1, close).trim();
      }
    }
    start = idx + 1;
  }
  throw new Error(
    `Expected CSS rule for "${selector}"${mediaQuery ? ` inside ${mediaQuery}` : ''}`,
  );
}

function getCssDeclaration(body: string, property: string): string | null {
  const propPrefix = `${property.toLowerCase()}:`;
  for (const part of body.split(';')) {
    const trimmed = part.trim();
    const colon = trimmed.indexOf(':');
    if (colon === -1) continue;
    const name = trimmed.slice(0, colon).trim().toLowerCase();
    if (`${name}:` === propPrefix) {
      return trimmed.slice(colon + 1).trim();
    }
  }
  return null;
}

function parsePx(value: string | null): number {
  expect(value).toMatch(/^\d+px$/);
  return Number.parseInt(value ?? '0', 10);
}

function mockTrackTechAndExplicit(opts: {
  bitDepth?: number | '';
  encoding?: string;
  sampleRate?: number;
  codec?: string;
  explicit?: string;
}) {
  fbMock.titleformat.eval.mockImplementation(async (pattern: string) => {
    if (pattern.includes('%itunesadvisory%')) {
      return { success: true, result: opts.explicit ?? '' };
    }
    return {
      success: true,
      result: [
        opts.bitDepth ?? 24,
        opts.encoding ?? 'lossless',
        '',
        1411,
        opts.sampleRate ?? 48000,
        opts.codec ?? 'FLAC',
        2,
      ].join('\u001f'),
    };
  });
}

describe('MiniPlayerView Bloque 20 metadata parity, Mute toggle & static quality telemetry', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    window.localStorage.clear();
    clearAlbumExtraMetaCache();
    resetVolumeState();
    playbackClock.sync({ playing: true, position: 54, duration: 156 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    clearAlbumExtraMetaCache();
    resetVolumeState();
  });

  it('renders Now Playing 3-line metadata stack in exact order with [E] badge in both Rectangular and Square modes', async () => {
    const user = userEvent.setup();
    const track = makeTrack({
      path: 'C:\\Music\\PASIEMPRE.flac',
      title: 'PASIEMPRE (feat. Myke Towers, Omar Courtz & Arca)',
      artist: 'TAINY',
      album: 'DATA',
      date: '2023-06-29',
      codec: 'FLAC',
      sampleRate: 48000,
      duration: 156,
    });
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track });
    fbMock.player.getPosition.mockResolvedValue({ success: true, position: 54, duration: 156 });
    mockTrackTechAndExplicit({ bitDepth: 24, sampleRate: 48000, codec: 'FLAC', explicit: '1' });

    const { container } = render(<MiniPlayerView />);

    await waitFor(() => {
      expect(container.querySelector('.mini-explicit')).not.toBeNull();
    });

    // Horizontal mode: exact 3-line order inside .mini-meta
    const horizMeta = container.querySelector('.mini-meta')!;
    const horizChildren = Array.from(horizMeta.children);
    expect(horizChildren).toHaveLength(3);
    expect(horizChildren[0]).toHaveClass('mini-kicker');
    expect(horizChildren[0]).toHaveTextContent('DATA· 2023');
    expect(horizChildren[0].getAttribute('title')).toBe('DATA · 2023');
    expect(horizChildren[1]).toHaveClass('mini-title-row');
    expect(horizChildren[1].querySelector('.mini-title')).toHaveTextContent(track.title);
    expect(horizChildren[1].querySelector('.mini-explicit')).toHaveTextContent('E');
    expect(horizChildren[1].querySelector('.mini-explicit')).toHaveAttribute('title', 'Explicit');
    expect(horizChildren[2]).toHaveClass('mini-artist');
    expect(horizChildren[2]).toHaveTextContent('TAINY');

    // Switch to Square mode: same 3-line order inside .mini-square-meta, ZERO mute or quality controls
    await user.click(screen.getByRole('button', { name: 'Toggle Mini Player layout' }));

    const squareMeta = container.querySelector('.mini-square-meta')!;
    const squareChildren = Array.from(squareMeta.children);
    expect(squareChildren).toHaveLength(3);
    expect(squareChildren[0]).toHaveClass('mini-kicker');
    expect(squareChildren[0]).toHaveTextContent('DATA· 2023');
    expect(squareChildren[1]).toHaveClass('mini-title-row');
    expect(squareChildren[1].querySelector('.mini-title')).toHaveTextContent(track.title);
    expect(squareChildren[1].querySelector('.mini-explicit')).toHaveTextContent('E');
    expect(squareChildren[2]).toHaveClass('mini-artist');
    expect(squareChildren[2]).toHaveTextContent('TAINY');

    expect(container.querySelector('.mini-mute-btn')).toBeNull();
    expect(container.querySelector('.mini-quality')).toBeNull();
    expect(screen.queryByRole('button', { name: /Mute|Unmute/i })).toBeNull();
  });

  it('omits orphan separator dots when year or album is missing, omits [E] on clean tracks, and hides kicker/quality when stopped', async () => {
    const trackNoYear = makeTrack({
      path: 'C:\\Music\\Sunglasses.flac',
      title: 'Sunglasses',
      artist: 'Black Country, New Road',
      album: 'For the first time',
      date: '',
      codec: 'FLAC',
      sampleRate: 44100,
    });
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: true,
      track: trackNoYear,
    });
    mockTrackTechAndExplicit({ bitDepth: 16, sampleRate: 44100, codec: 'FLAC', explicit: '' });

    const { container, unmount } = render(<MiniPlayerView />);
    await waitFor(() => {
      expect(container.querySelector('.mini-kicker')).not.toBeNull();
    });
    expect(container.querySelector('.mini-kicker')).toHaveTextContent('For the first time');
    expect(container.querySelector('.mini-kicker')?.textContent).not.toContain('·');
    expect(container.querySelector('.mini-explicit')).toBeNull();
    unmount();

    // Year only (no album) -> no orphan middle dot
    clearAlbumExtraMetaCache();
    const trackYearOnly = makeTrack({
      path: 'C:\\Music\\YearOnly.mp3',
      title: 'Loose Single',
      artist: 'Solo Artist',
      album: '',
      date: '2024',
      codec: 'MP3',
      sampleRate: 44100,
    });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: true,
      track: trackYearOnly,
    });
    mockTrackTechAndExplicit({ bitDepth: '', encoding: 'lossy', sampleRate: 44100, codec: 'MP3' });

    const second = render(<MiniPlayerView />);
    await waitFor(() => {
      expect(second.container.querySelector('.mini-kicker')).toHaveTextContent('2024');
    });
    expect(second.container.querySelector('.mini-kicker')?.textContent).not.toContain('·');
    // Lossy track shows codec + rate without lossless wave icon
    await waitFor(() => {
      expect(second.container.querySelector('.mini-quality')).toHaveTextContent('MP3 · 44.1 kHz');
    });
    expect(second.container.querySelector('.mini-quality-wave')).toBeNull();
    second.unmount();

    // Stopped with no active track -> no kicker, no quality, clean fallback copy
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'stopped' });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: false,
      track: undefined,
    });

    const stopped = render(<MiniPlayerView />);
    await waitFor(() => {
      expect(stopped.container.querySelector('.mini-title')).toHaveTextContent('Ready to play');
    });
    expect(stopped.container.querySelector('.mini-kicker')).toBeNull();
    expect(stopped.container.querySelector('.mini-quality')).toBeNull();
    expect(stopped.container.querySelector('.mini-explicit')).toBeNull();
    stopped.unmount();

    // Hi-Res Lossless (96 kHz) renders full Hi-Res Lossless label + wave icon
    clearAlbumExtraMetaCache();
    const hiResTrack = makeTrack({
      path: 'C:\\Music\\HiRes.flac',
      title: 'Hi-Res Track',
      artist: 'Studio Master',
      album: 'Master Sessions',
      date: '2025',
      codec: 'FLAC',
      sampleRate: 96000,
    });
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: true,
      track: hiResTrack,
    });
    mockTrackTechAndExplicit({ bitDepth: 24, sampleRate: 96000, codec: 'FLAC', explicit: '' });

    const hiRes = render(<MiniPlayerView />);
    await waitFor(() => {
      expect(hiRes.container.querySelector('.mini-quality')).toHaveTextContent(
        'Hi-Res Lossless · 24-bit/96 kHz',
      );
    });
    expect(hiRes.container.querySelector('.mini-quality-wave')).not.toBeNull();
    hiRes.unmount();

    // DSD track renders DSD label + wave icon
    clearAlbumExtraMetaCache();
    const dsdTrack = makeTrack({
      path: 'C:\\Music\\Sacd.dsf',
      title: 'SACD Cut',
      artist: 'Reference Ensemble',
      album: 'Direct Stream',
      date: '2022',
      codec: 'DSD64',
      sampleRate: 2822400,
    });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: true,
      track: dsdTrack,
    });
    mockTrackTechAndExplicit({ bitDepth: '', sampleRate: 2822400, codec: 'DSD64', explicit: '' });

    const dsd = render(<MiniPlayerView />);
    await waitFor(() => {
      expect(dsd.container.querySelector('.mini-quality')).toHaveTextContent(
        'DSD · 2.82 MHz (DSD64)',
      );
    });
    expect(dsd.container.querySelector('.mini-quality-wave')).not.toBeNull();
    dsd.unmount();
  });

  it('wires Mute/Unmute toggle with bidirectional state, standardized SVG, and blocks drag/expand on rapid double-clicks', async () => {
    const user = userEvent.setup();
    const track = makeTrack({
      path: 'C:\\Music\\Lossless.flac',
      title: 'Nitrous',
      artist: 'Joji',
      album: 'Nectar',
      date: '2020',
      codec: 'FLAC',
      sampleRate: 48000,
      duration: 156,
    });
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track });
    fbMock.player.getPosition.mockResolvedValue({ success: true, position: 54, duration: 156 });
    fbMock.player.getVolume.mockResolvedValue({
      success: true,
      volume: 100,
      volumeDb: 0,
      isMuted: false,
    });
    mockTrackTechAndExplicit({ bitDepth: 24, sampleRate: 48000, codec: 'FLAC', explicit: '' });

    const { container } = render(<MiniPlayerView />);

    await waitFor(() => {
      expect(container.querySelector('.mini-quality')).toHaveTextContent(
        'Lossless · 24-bit/48 kHz',
      );
    });

    // Quality indicator is strictly non-interactive and carries standardized wave SVG
    const qualityEl = container.querySelector('.mini-quality')!;
    expect(qualityEl.tagName).not.toBe('BUTTON');
    expect(qualityEl.getAttribute('role')).toBeNull();
    expect(qualityEl.closest('button')).toBeNull();
    expect(qualityEl).toHaveAttribute('title', 'Lossless · 24-bit/48 kHz');

    const waveSvg = container.querySelector('.mini-quality-wave')!;
    expect(waveSvg).not.toBeNull();
    expect(waveSvg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(waveSvg.getAttribute('stroke-width')).toBe('1.8');
    expect(waveSvg.getAttribute('aria-hidden')).toBe('true');
    expect(waveSvg.getAttribute('focusable')).toBe('false');

    // Time counter sits directly below quality inside .mini-telemetry
    const telemetry = container.querySelector('.mini-telemetry')!;
    expect(telemetry.children[0]).toHaveClass('mini-quality');
    expect(telemetry.children[1]).toHaveClass('mini-time');
    expect(telemetry.children[1]).toHaveTextContent('0:54 / 2:36');

    // Mute button initial state + standardized SVG
    const muteBtn = screen.getByRole('button', { name: 'Mute' });
    expect(muteBtn).toHaveAttribute('type', 'button');
    expect(muteBtn).toHaveAttribute('aria-pressed', 'false');
    expect(muteBtn).toHaveAttribute('title', 'Mute');
    expect(muteBtn).toHaveAttribute('data-no-drag', 'true');
    expect(muteBtn).not.toHaveClass('is-muted');

    const muteSvg = muteBtn.querySelector('svg')!;
    expect(muteSvg).not.toBeNull();
    expect(muteSvg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(muteSvg.getAttribute('stroke-width')).toBe('1.8');
    expect(muteSvg.getAttribute('aria-hidden')).toBe('true');
    expect(muteSvg.getAttribute('focusable')).toBe('false');

    // Single click toggles mute without dragging or focusing main window
    await user.click(muteBtn);
    expect(fbMock.player.toggleMute).toHaveBeenCalledTimes(1);
    expect(fbMock.ui.startDrag).not.toHaveBeenCalled();
    expect(fbMock.ui.focus).not.toHaveBeenCalled();

    // Host emits muted volume state -> button updates aria-pressed, aria-label, title & .is-muted
    act(() => {
      syncVolumeState({ volume: 100, volumeDb: 0, isMuted: true });
    });
    const unmuteBtn = screen.getByRole('button', { name: 'Unmute' });
    expect(unmuteBtn).toHaveAttribute('aria-pressed', 'true');
    expect(unmuteBtn).toHaveAttribute('title', 'Unmute');
    expect(unmuteBtn).toHaveClass('is-muted');

    // Rapid double-click (mouseDown x2 + dblClick) must NEVER trigger window drag or main-window expand
    fireEvent.mouseDown(unmuteBtn, { button: 0 });
    fireEvent.click(unmuteBtn);
    fireEvent.mouseDown(unmuteBtn, { button: 0 });
    fireEvent.click(unmuteBtn);
    fireEvent.doubleClick(unmuteBtn);

    expect(fbMock.player.toggleMute).toHaveBeenCalledTimes(3);
    expect(fbMock.ui.startDrag).not.toHaveBeenCalled();
    expect(fbMock.ui.focus).not.toHaveBeenCalled();

    // Dragging on shell background outside buttons/no-drag still starts native drag
    fireEvent.mouseDown(container.querySelector('.mini-title')!, { button: 0 });
    expect(fbMock.ui.startDrag).toHaveBeenCalledTimes(1);
  });

  it('enforces integer-px typography hierarchy, >=9px floors, zero hover reflow, reduced-motion, and CSS isolation', () => {
    const miniCss = readStyleSheet('mini-player.css');
    const desktopExtCss = readStyleSheet('desktop-extensions.css');

    // Zero fractional pixels anywhere in mini-player.css
    expect(miniCss).not.toMatch(/\d+\.\d+px/);

    // Horizontal mode scale: kicker (10) < artist (12) < title (14), floors >=9px, [E] >=11px box / >=8px glyph
    const hKicker = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-kicker'), 'font-size'),
    );
    const hArtist = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-artist'), 'font-size'),
    );
    const hTitle = parsePx(getCssDeclaration(getCssRuleBody(miniCss, '.mini-title'), 'font-size'));
    const hBadgeW = parsePx(getCssDeclaration(getCssRuleBody(miniCss, '.mini-explicit'), 'width'));
    const hBadgeFont = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-explicit'), 'font-size'),
    );
    const qualityFont = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-quality'), 'font-size'),
    );
    const timeFont = parsePx(getCssDeclaration(getCssRuleBody(miniCss, '.mini-time'), 'font-size'));

    expect(hKicker).toBeGreaterThanOrEqual(9);
    expect(hKicker).toBeLessThan(hArtist);
    expect(hArtist).toBeLessThan(hTitle);
    expect(hBadgeW).toBeGreaterThanOrEqual(11);
    expect(hBadgeFont).toBeGreaterThanOrEqual(8);
    expect(qualityFont).toBeGreaterThanOrEqual(9);
    expect(timeFont).toBeGreaterThanOrEqual(9);

    // Square mode scale: kicker (11) < artist (13) < title (16), strictly larger than horizontal
    const sKicker = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta .mini-kicker'), 'font-size'),
    );
    const sArtist = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta .mini-artist'), 'font-size'),
    );
    const sTitle = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta .mini-title'), 'font-size'),
    );
    const sBadgeW = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta .mini-explicit'), 'width'),
    );

    expect(sKicker).toBeGreaterThanOrEqual(9);
    expect(sKicker).toBeLessThan(sArtist);
    expect(sArtist).toBeLessThan(sTitle);
    expect(sTitle).toBeGreaterThan(hTitle);
    expect(sBadgeW).toBeGreaterThanOrEqual(11);

    // flex-shrink: 0 on [E] badge and 4-button transport block
    expect(getCssDeclaration(getCssRuleBody(miniCss, '.mini-explicit'), 'flex-shrink')).toBe('0');
    expect(getCssDeclaration(getCssRuleBody(miniCss, '.mini-transport-group'), 'flex-shrink')).toBe(
      '0',
    );

    // Zero :hover rules mutating padding-right, width, or max-width
    const hoverRuleMatches = Array.from(miniCss.matchAll(/[^{}]*:hover[^{]*\{([^}]*)\}/g));
    for (const m of hoverRuleMatches) {
      expect(m[1]).not.toMatch(/\b(?:padding-right|width|max-width)\s*:/i);
    }

    // Reduced-motion preservation in mini-player.css
    expect(miniCss).toContain('@media (prefers-reduced-motion: reduce)');

    // Square overlay scrim reinforced for WCAG AA over white covers (#ffffff)
    const squareOverlayBg = getCssDeclaration(
      getCssRuleBody(miniCss, '.mini-square-overlay'),
      'background',
    );
    expect(squareOverlayBg).toContain('84%');
    expect(squareOverlayBg).toContain('92%');

    // desktop-extensions.css retains untouched .np-vol-popover and .lyrics-tools-footer
    expect(desktopExtCss).toContain('.np-vol-popover');
    expect(desktopExtCss).toContain('.lyrics-tools-footer');
  });
});
