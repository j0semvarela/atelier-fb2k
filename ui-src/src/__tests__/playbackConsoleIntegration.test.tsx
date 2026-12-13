// @vitest-environment happy-dom
import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeTrack } from '@/__tests__/helpers/testFixtures';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

vi.mock('@/components/signal-path/SignalOutputMeter', () => ({
  SignalOutputMeter: () => <div data-testid="mock-output-meter" />,
}));

vi.mock('@/components/SpectrumAnalyzer', () => ({
  SpectrumAnalyzer: () => <div data-testid="mock-spectrum-analyzer" />,
}));

vi.mock('@/utils/colorExtract', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/colorExtract')>();
  return {
    ...actual,
    extractPaletteFromUrl: vi.fn(async () => actual.DEFAULT_PALETTE),
    getCachedPaletteForPath: vi.fn(() => undefined),
  };
});

import { AudioConsole, type AudioConsoleTab } from '@/components/AudioConsole';
import { usePlayback } from '@/hooks/usePlayback';
import { artworkCache } from '@/services/artworkCache';
import { clearDiagLog } from '@/services/diagLog';

function PlaybackConsoleHarness({
  initialTab = 'signal',
  onToast,
}: {
  initialTab?: AudioConsoleTab;
  onToast: (msg: string) => void;
}) {
  const player = usePlayback(0);
  const [tab, setTab] = useState<AudioConsoleTab>(initialTab);

  return (
    <div>
      <span data-testid="live-volume">{player.playback.volume}</span>
      <span data-testid="live-volume-db">{player.playback.volumeDb}</span>
      <AudioConsole
        isOpen
        variant="docked"
        activeTab={tab}
        onTabChange={setTab}
        playback={player.playback}
        outputState={player.outputState}
        onClose={vi.fn()}
        onLockBitPerfectVolume={player.setBitPerfectVolume}
        onSetPlaybackOrder={player.setPlaybackOrder}
        onToggleStopAfterCurrent={player.toggleStopAfterCurrent}
        onSetOutputBufferMs={player.setOutputBufferMs}
        onToast={onToast}
      />
    </div>
  );
}

describe('usePlayback <-> AudioConsole real integration', () => {
  const originalImage = globalThis.Image;

  beforeEach(() => {
    resetMockFbSdk(fbMock);
    artworkCache.clear(false, false);
    clearDiagLog();

    class FakeImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
      decode(): Promise<void> {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Image', FakeImage);

    const track = makeTrack();
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.player.getState.mockResolvedValue({ success: true, state: 'playing' });
    fbMock.player.getCurrentTrack.mockResolvedValue({ success: true, found: true, track });
    fbMock.player.getPosition.mockResolvedValue({ success: true, position: 15, duration: 240 });
    fbMock.player.getVolume.mockResolvedValue({
      success: true,
      volume: 75,
      volumeDb: -6.2,
      isMuted: false,
    });
    fbMock.player.getOrder.mockResolvedValue({ success: true, orderName: 'default' });
    fbMock.player.getStopAfterCurrent.mockResolvedValue({ success: true, enabled: false });
    fbMock.titleformat.eval.mockResolvedValue({
      success: true,
      result: '24|lossless||2800|96000|FLAC',
    });
    fbMock.config.getOutputDevices.mockResolvedValue({
      success: true,
      devices: [
        {
          id: 'wasapi:dac',
          outputId: 'wasapi',
          deviceId: 'dac',
          name: 'Topping E30 II',
          isCurrent: true,
        },
      ],
    });
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputName: 'WASAPI (exclusive)',
      deviceName: 'Topping E30 II',
      bitDepth: 24,
      bufferLength: 250,
      useDither: false,
      useFades: false,
    });
  });

  afterEach(() => {
    vi.stubGlobal('Image', originalImage);
    vi.restoreAllMocks();
  });

  it('reports honest error toasts on Stop After Current { success: false } and IPC rejection, and Off only on real { success: true, enabled: false }', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();

    render(<PlaybackConsoleHarness initialTab="engine" onToast={onToast} />);

    const sacSwitch = await screen.findByRole('switch', { name: 'Stop after current track' });

    // 1) Host returns { success: false } -> MUST show error toast, NEVER "Off"
    fbMock.player.toggleStopAfterCurrent.mockResolvedValueOnce({ success: false, enabled: false });
    await user.click(sacSwitch);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to toggle Stop After Current');
    });
    expect(onToast).not.toHaveBeenCalledWith('Stop After Current: Off');

    // 2) Host rejects IPC -> MUST show error toast
    onToast.mockClear();
    fbMock.player.toggleStopAfterCurrent.mockRejectedValueOnce(new Error('IPC channel closed'));
    await user.click(sacSwitch);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to toggle Stop After Current');
    });

    // 3) Host returns real { success: true, enabled: false } -> shows "Stop After Current: Off"
    onToast.mockClear();
    fbMock.player.toggleStopAfterCurrent.mockResolvedValueOnce({ success: true, enabled: false });
    await user.click(sacSwitch);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Stop After Current: Off');
    });
  });

  it('locks volume at 0.00 dB into Bit-Perfect with zero extra snapshot IPC on success', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();

    render(<PlaybackConsoleHarness initialTab="signal" onToast={onToast} />);

    const lockBtn = await screen.findByRole('button', { name: /Lock 0 dB/i });
    expect(screen.getByText('Enhanced Signal Path')).toBeInTheDocument();
    const dspCallsBefore = fbMock.dsp.getChain.mock.calls.length;

    await user.click(lockBtn);

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Volume locked at 0.00 dB (Unity Gain)');
    });
    expect(screen.getByTestId('live-volume')).toHaveTextContent('100');
    expect(screen.getByTestId('live-volume-db')).toHaveTextContent('0');
    expect(screen.getByText('Bit-Perfect')).toBeInTheDocument();
    expect(fbMock.dsp.getChain.mock.calls.length).toBe(dspCallsBefore);
  });

  it('reconciles volume and shows error toast when Lock 0 dB or Restore Bit-Perfect volume IPC fails', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();

    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: '',
      activePresetIndex: -1,
      dsps: [{ index: 0, guid: '{eq}', name: 'Parametric EQ' }],
    });

    render(<PlaybackConsoleHarness initialTab="signal" onToast={onToast} />);

    // 1) Lock 0 dB fails on fb.player.setVolume -> rolls back to host volume (75) and shows failure toast
    const lockBtn = await screen.findByRole('button', { name: /Lock 0 dB/i });
    fbMock.player.mute.mockResolvedValueOnce({ success: true });
    fbMock.player.setVolume.mockRejectedValueOnce(new Error('Audio endpoint busy'));
    fbMock.player.getVolume.mockResolvedValueOnce({
      success: true,
      volume: 75,
      volumeDb: -6.2,
      isMuted: false,
    });

    await user.click(lockBtn);

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to lock volume at 0.00 dB');
    });
    expect(screen.getByTestId('live-volume')).toHaveTextContent('75');
    expect(screen.getByTestId('live-volume-db')).toHaveTextContent('-6.2');

    // 2) Restore Bit-Perfect: DSP clear succeeds, but setVolume returns { success: false } -> honest failure toast
    onToast.mockClear();
    fbMock.dsp.setChain.mockResolvedValueOnce({ success: true });
    fbMock.player.mute.mockResolvedValueOnce({ success: true });
    fbMock.player.setVolume.mockResolvedValueOnce({ success: false });
    fbMock.player.getVolume.mockResolvedValueOnce({
      success: true,
      volume: 75,
      volumeDb: -6.2,
      isMuted: false,
    });

    await user.click(screen.getByRole('button', { name: /Restore Bit-Perfect/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to apply full Bit-Perfect mode');
    });
    expect(screen.getByTestId('live-volume')).toHaveTextContent('75');
  });
});
