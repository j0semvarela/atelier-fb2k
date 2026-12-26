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
import {
  getStoredMiniSquareRestText,
  MINI_MODE_KEY,
  MINI_SQUARE_REST_TEXT_KEY,
} from '@/services/miniPlayerLayout';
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

    // Switch to Square mode: same 3-line order inside .mini-square-meta, ZERO mute or quality controls,
    // no legacy single-line .mini-square-rest-caption
    await user.click(screen.getByRole('button', { name: 'Toggle Mini Player layout' }));

    expect(container.querySelector('.mini-square-rest-caption')).toBeNull();
    expect(container.querySelector('.mini-square-rest-title')).toBeNull();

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

    // Horizontal mode scale: kicker (10) < artist (11) < title (14), title - artist >= 3px,
    // floors >=9px, [E] 11px box / 8px glyph / 2px radius (< title)
    const hKicker = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-kicker'), 'font-size'),
    );
    const hArtist = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-artist'), 'font-size'),
    );
    const hTitle = parsePx(getCssDeclaration(getCssRuleBody(miniCss, '.mini-title'), 'font-size'));
    const hBadgeW = parsePx(getCssDeclaration(getCssRuleBody(miniCss, '.mini-explicit'), 'width'));
    const hBadgeH = parsePx(getCssDeclaration(getCssRuleBody(miniCss, '.mini-explicit'), 'height'));
    const hBadgeRadius = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-explicit'), 'border-radius'),
    );
    const hBadgeFont = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-explicit'), 'font-size'),
    );
    const hTitleGap = parsePx(getCssDeclaration(getCssRuleBody(miniCss, '.mini-title-row'), 'gap'));
    const qualityFont = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-quality'), 'font-size'),
    );
    const timeFont = parsePx(getCssDeclaration(getCssRuleBody(miniCss, '.mini-time'), 'font-size'));

    expect(hKicker).toBeGreaterThanOrEqual(9);
    expect(hKicker).toBeLessThan(hArtist);
    expect(hArtist).toBeLessThan(hTitle);
    expect(hTitle - hArtist).toBeGreaterThanOrEqual(hTitle >= 13 ? 3 : 2);
    expect(hBadgeW).toBeGreaterThanOrEqual(11);
    expect(hBadgeW).toBe(hBadgeH);
    expect(hBadgeW).toBeLessThan(hTitle);
    expect(hBadgeRadius).toBe(2);
    expect(hBadgeFont).toBeGreaterThanOrEqual(8);
    expect(hTitleGap).toBe(4);
    expect(getCssDeclaration(getCssRuleBody(miniCss, '.mini-artist'), 'font-weight')).toBe('400');
    expect(getCssDeclaration(getCssRuleBody(miniCss, '.mini-artist'), 'color')).toBe(
      'color-mix(in srgb, var(--text-primary) 70%, transparent)',
    );
    expect(qualityFont).toBeGreaterThanOrEqual(9);
    expect(timeFont).toBeGreaterThanOrEqual(9);

    // Square mode scale: kicker (11) < artist (12) < title (16), title - artist >= 3px,
    // [E] 12px box / 8px glyph / 2px radius (< title), strictly larger than horizontal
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
    const sBadgeH = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta .mini-explicit'), 'height'),
    );
    const sBadgeRadius = parsePx(
      getCssDeclaration(
        getCssRuleBody(miniCss, '.mini-square-meta .mini-explicit'),
        'border-radius',
      ),
    );
    const sBadgeFont = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta .mini-explicit'), 'font-size'),
    );
    const sTitleGap = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta .mini-title-row'), 'gap'),
    );

    expect(sKicker).toBeGreaterThanOrEqual(9);
    expect(sKicker).toBeLessThan(sArtist);
    expect(sArtist).toBeLessThan(sTitle);
    expect(sTitle - sArtist).toBeGreaterThanOrEqual(sTitle >= 13 ? 3 : 2);
    expect(sTitle).toBeGreaterThan(hTitle);
    expect(sBadgeW).toBeGreaterThanOrEqual(11);
    expect(sBadgeW).toBe(sBadgeH);
    expect(sBadgeW).toBeLessThan(sTitle);
    expect(sBadgeRadius).toBe(2);
    expect(sBadgeFont).toBeGreaterThanOrEqual(8);
    expect(sTitleGap).toBe(5);
    expect(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta .mini-artist'), 'color'),
    ).toBe('color-mix(in srgb, var(--text-primary) 70%, transparent)');

    // Compact breakpoints maintain conditional step (>=3px when title>=13px, >=2px when title<=12px) and >=11px [E] floor
    for (const [media, prefix] of [
      ['@media (max-width: 340px)', '.mini-player-shell.is-horizontal'],
      ['@media (max-width: 280px)', '.mini-player-shell.is-horizontal'],
      ['@media (max-height: 180px)', '.mini-square-meta'],
    ] as const) {
      const bpKicker = parsePx(
        getCssDeclaration(getCssRuleBody(miniCss, `${prefix} .mini-kicker`, media), 'font-size'),
      );
      const bpArtist = parsePx(
        getCssDeclaration(getCssRuleBody(miniCss, `${prefix} .mini-artist`, media), 'font-size'),
      );
      const bpTitle = parsePx(
        getCssDeclaration(getCssRuleBody(miniCss, `${prefix} .mini-title`, media), 'font-size'),
      );
      const bpBadgeW = parsePx(
        getCssDeclaration(getCssRuleBody(miniCss, `${prefix} .mini-explicit`, media), 'width'),
      );
      const bpBadgeFont = parsePx(
        getCssDeclaration(getCssRuleBody(miniCss, `${prefix} .mini-explicit`, media), 'font-size'),
      );
      expect(bpKicker).toBeGreaterThanOrEqual(9);
      expect(bpKicker).toBeLessThan(bpArtist);
      expect(bpArtist).toBeLessThan(bpTitle);
      expect(bpTitle - bpArtist).toBeGreaterThanOrEqual(bpTitle >= 13 ? 3 : 2);
      expect(bpBadgeW).toBeGreaterThanOrEqual(11);
      expect(bpBadgeW).toBeLessThan(bpTitle);
      expect(bpBadgeFont).toBeGreaterThanOrEqual(8);
    }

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

    // Reduced-transparency fallbacks disable backdrop-filter on .mini-vol-toast and .mini-square-overlay
    const volToastReduced = getCssRuleBody(
      miniCss,
      '.mini-vol-toast',
      '@media (prefers-reduced-transparency: reduce)',
    );
    expect(getCssDeclaration(volToastReduced, 'backdrop-filter')).toBe('none');
    expect(getCssDeclaration(volToastReduced, '-webkit-backdrop-filter')).toBe('none');
    expect(getCssDeclaration(volToastReduced, 'background')).toBe('rgb(12, 12, 16)');

    const squareOverlayReduced = getCssRuleBody(
      miniCss,
      '.mini-square-overlay',
      '@media (prefers-reduced-transparency: reduce)',
    );
    expect(getCssDeclaration(squareOverlayReduced, 'backdrop-filter')).toBe('none');
    expect(getCssDeclaration(squareOverlayReduced, '-webkit-backdrop-filter')).toBe('none');
    expect(getCssDeclaration(squareOverlayReduced, 'background')).toBe('var(--bg-base)');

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

  it('exposes resting cover-text toggle exclusively in Square mode, persists across remounts, guards drag/double-click, and omits orphan scrim on idle', async () => {
    const user = userEvent.setup();
    const track = makeTrack({
      path: 'C:\\Music\\SentadoAqui.flac',
      title: 'sentado aquí,',
      artist: 'LATIN MAFIA',
      album: 'TODOS LOS DÍAS TODO EL DÍA',
      date: '2024',
      codec: 'FLAC',
      sampleRate: 48000,
      duration: 185,
    });
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track });
    fbMock.player.getPosition.mockResolvedValue({ success: true, position: 32, duration: 185 });
    mockTrackTechAndExplicit({ bitDepth: 24, sampleRate: 48000, codec: 'FLAC', explicit: '1' });

    // Corrupt localStorage value falls back safely to true (Toggle ON)
    window.localStorage.setItem(MINI_SQUARE_REST_TEXT_KEY, 'not-a-boolean');
    expect(getStoredMiniSquareRestText()).toBe(true);

    // Horizontal mode must NOT render the square resting text toggle (stays 3 buttons)
    const first = render(<MiniPlayerView />);
    await waitFor(() => {
      expect(first.container.querySelector('.mini-explicit')).not.toBeNull();
    });
    expect(first.container.querySelector('.mini-text-toggle-btn')).toBeNull();
    expect(screen.queryByRole('button', { name: /cover text/i })).toBeNull();
    expect(first.container.querySelectorAll('.mini-win-actions button')).toHaveLength(3);

    // Switch to Square mode -> 4th toggle button appears with ON state, full 3-line stack, and rest scrim
    await user.click(screen.getByRole('button', { name: 'Toggle Mini Player layout' }));

    const shell = first.container.querySelector('.mini-player-shell.is-square')!;
    expect(shell).toHaveClass('has-rest-text');
    expect(shell).not.toHaveClass('is-clean-rest');
    expect(first.container.querySelectorAll('.mini-win-actions button')).toHaveLength(4);
    expect(first.container.querySelector('.mini-square-rest-scrim')).not.toBeNull();

    // Unified .mini-square-bottom is a direct sibling of .mini-square-overlay (not nested inside blur)
    const overlay = first.container.querySelector('.mini-square-overlay')!;
    const bottom = first.container.querySelector('.mini-square-bottom')!;
    expect(overlay.contains(bottom)).toBe(false);
    expect(bottom.parentElement).toBe(shell);

    const toggleBtn = screen.getByRole('button', { name: 'Hide cover text' });
    expect(toggleBtn).toHaveAttribute('type', 'button');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');
    expect(toggleBtn).toHaveAttribute('title', 'Hide cover text');
    expect(toggleBtn).toHaveAttribute('data-no-drag', 'true');
    expect(toggleBtn).toHaveClass('is-active');

    const toggleSvg = toggleBtn.querySelector('svg')!;
    expect(toggleSvg).not.toBeNull();
    expect(toggleSvg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(toggleSvg.getAttribute('stroke-width')).toBe('1.8');
    expect(toggleSvg.getAttribute('aria-hidden')).toBe('true');
    expect(toggleSvg.getAttribute('focusable')).toBe('false');

    // Click toggle -> switches to Toggle OFF (clean cover at rest, scrim removed, persisted in localStorage)
    await user.click(toggleBtn);
    expect(window.localStorage.getItem(MINI_SQUARE_REST_TEXT_KEY)).toBe('false');
    expect(shell).toHaveClass('is-clean-rest');
    expect(shell).not.toHaveClass('has-rest-text');
    expect(first.container.querySelector('.mini-square-rest-scrim')).toBeNull();

    const showBtn = screen.getByRole('button', { name: 'Show cover text' });
    expect(showBtn).toHaveAttribute('aria-pressed', 'false');
    expect(showBtn).toHaveAttribute('title', 'Show cover text');
    expect(showBtn).not.toHaveClass('is-active');

    // Rapid double-click (mouseDown x2 + dblClick) on toggle must NEVER drag or expand main window
    fireEvent.mouseDown(showBtn, { button: 0 });
    fireEvent.click(showBtn);
    fireEvent.mouseDown(showBtn, { button: 0 });
    fireEvent.click(showBtn);
    fireEvent.doubleClick(showBtn);
    expect(fbMock.ui.startDrag).not.toHaveBeenCalled();
    expect(fbMock.ui.focus).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(MINI_SQUARE_REST_TEXT_KEY)).toBe('false');
    first.unmount();

    // Remounting restores persisted Toggle OFF state in Square mode
    window.localStorage.setItem(MINI_MODE_KEY, 'square');
    const remounted = render(<MiniPlayerView />);
    await waitFor(() => {
      expect(remounted.container.querySelector('.mini-player-shell.is-square')).toHaveClass(
        'is-clean-rest',
      );
    });
    expect(screen.getByRole('button', { name: 'Show cover text' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(remounted.container.querySelector('.mini-square-rest-scrim')).toBeNull();
    remounted.unmount();

    // Idle state (stopped / no active track) with Toggle ON must NOT render an orphan dark bottom scrim
    window.localStorage.setItem(MINI_MODE_KEY, 'square');
    window.localStorage.setItem(MINI_SQUARE_REST_TEXT_KEY, 'true');
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'stopped' });
    fbMock.player.getCurrentTrack.mockResolvedValue({
      success: true,
      found: false,
      track: undefined,
    });

    const idle = render(<MiniPlayerView />);
    await waitFor(() => {
      expect(idle.container.querySelector('.mini-title')).toHaveTextContent('Ready to play');
    });
    expect(idle.container.querySelector('.mini-player-shell.is-square')).toHaveClass(
      'has-rest-text',
    );
    expect(idle.container.querySelector('.mini-square-rest-scrim')).toBeNull();
    idle.unmount();

    // Storage read failure degrades safely to default true
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    expect(getStoredMiniSquareRestText()).toBe(true);
    getItemSpy.mockRestore();
  });

  it('enforces PlayerBar vertical rhythm parity, rectangular top clearance, square z-index stacking, and :has(:focus-visible) without :focus-within', () => {
    const miniCss = readStyleSheet('mini-player.css');
    const playerbarCss = readStyleSheet('playerbar.css');

    // 1. PlayerBar vs Mini Player vertical rhythm parity (gap & unitless line-height ratios)
    const pbGap = parsePx(getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-track-meta'), 'gap'));
    const pbKickerLh = Number(
      getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-album-kicker'), 'line-height'),
    );
    const pbTitleLh = Number(
      getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-track-title'), 'line-height'),
    );
    const pbArtistLh = Number(
      getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-track-artist'), 'line-height'),
    );

    const miniBaseGap = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-meta, .mini-square-meta'), 'gap'),
    );
    const miniSquareGap = parsePx(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-meta'), 'gap'),
    );
    const miniKickerLh = Number(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-kicker'), 'line-height'),
    );
    const miniTitleLh = Number(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-title'), 'line-height'),
    );
    const miniArtistLh = Number(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-artist'), 'line-height'),
    );

    expect(miniBaseGap).toBe(pbGap);
    expect(miniSquareGap).toBe(pbGap);
    expect(miniKickerLh).toBe(pbKickerLh);
    expect(miniTitleLh).toBe(pbTitleLh);
    expect(miniArtistLh).toBe(pbArtistLh);
    expect(miniKickerLh).toBeGreaterThanOrEqual(1.2);
    expect(miniTitleLh).toBeGreaterThanOrEqual(1.2);
    expect(miniArtistLh).toBeGreaterThanOrEqual(1.2);

    // Reference playerbar.css scale (9/10/12, [E] 11px/8px/2px, artist 70%) stays untouched
    expect(
      parsePx(getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-album-kicker'), 'font-size')),
    ).toBe(9);
    expect(
      parsePx(getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-track-artist'), 'font-size')),
    ).toBe(10);
    expect(
      parsePx(getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-track-title'), 'font-size')),
    ).toBe(12);
    expect(parsePx(getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-explicit'), 'width'))).toBe(
      11,
    );
    expect(
      parsePx(getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-explicit'), 'font-size')),
    ).toBe(8);
    expect(
      parsePx(getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-explicit'), 'border-radius')),
    ).toBe(2);
    expect(getCssDeclaration(getCssRuleBody(playerbarCss, '.pb-track-artist'), 'color')).toBe(
      'color-mix(in srgb, var(--text-primary) 70%, transparent)',
    );

    // 2. Rectangular vertical drop: positive integer top offset on .mini-body (both base & max-height: 180px)
    const bodyBasePad = getCssDeclaration(getCssRuleBody(miniCss, '.mini-body'), 'padding');
    expect(bodyBasePad).toBe('10px 0 2px');
    const bodyCompactPad = getCssDeclaration(
      getCssRuleBody(miniCss, '.mini-body', '@media (max-height: 180px)'),
      'padding',
    );
    expect(bodyCompactPad).toBe('10px 0 0');

    // 3. Square z-index stacking: cover (0) < rest-scrim (2) < hover-overlay (4) < unified bottom text (5) < progress (6)
    const zCover = Number(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-cover'), 'z-index'),
    );
    const zRestScrim = Number(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-rest-scrim'), 'z-index'),
    );
    const zOverlay = Number(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-overlay'), 'z-index'),
    );
    const zBottom = Number(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-square-bottom'), 'z-index'),
    );
    const zProgress = Number(
      getCssDeclaration(getCssRuleBody(miniCss, '.mini-edge-progress'), 'z-index'),
    );

    expect(zCover).toBeLessThan(zRestScrim);
    expect(zRestScrim).toBeLessThan(zOverlay);
    expect(zOverlay).toBeLessThan(zBottom);
    expect(zBottom).toBeLessThan(zProgress);

    // Rest scrim fades to opacity 0 on hover / :has(:focus-visible) to prevent double darkening
    const restScrimFade = getCssRuleBody(
      miniCss,
      '.mini-player-shell.is-square:hover .mini-square-rest-scrim, .mini-player-shell.is-square:has(:focus-visible) .mini-square-rest-scrim',
    );
    expect(getCssDeclaration(restScrimFade, 'opacity')).toBe('0');

    // 4. Square hover/focus reveal uses :has(:focus-visible) and ZERO :focus-within
    expect(miniCss).not.toContain(':focus-within');
    expect(miniCss).toContain(
      '.mini-player-shell.is-square:has(:focus-visible) .mini-square-overlay',
    );
    expect(miniCss).toContain(
      '.mini-player-shell.is-square.is-clean-rest:has(:focus-visible) .mini-square-bottom',
    );
  });
});
