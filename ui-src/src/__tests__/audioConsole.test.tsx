// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { makeOutput, makePlayback } from '@/__tests__/helpers/testFixtures';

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

import { AudioConsole, type AudioConsoleTab } from '@/components/AudioConsole';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { resetVolumeState, syncVolumeState } from '@/services/volumeStore';

describe('AudioConsole', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    resetVolumeState();
    clearDiagLog();
    fbMock.isAvailable.mockReturnValue(true);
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
    vi.restoreAllMocks();
  });

  it('fetches host snapshot exactly once when opening Engine tab even after components load', async () => {
    fbMock.config.getComponents.mockResolvedValue({
      success: true,
      components: [
        { name: 'ASIO Output', fileName: 'foo_out_asio.dll', version: '2.2.4' },
        { name: 'Super Audio CD Decoder', fileName: 'foo_input_sacd.dll', version: '1.5.11' },
      ],
    });

    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText(/Audiophile Components/i)).toBeInTheDocument();
    expect(fbMock.config.getComponents).toHaveBeenCalledTimes(1);
    expect(fbMock.config.getOutputConfig).toHaveBeenCalledTimes(1);
    expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(1);
  });

  it('recomputes Signal Path synchronously on volume, mute, and order changes with zero extra IPC', async () => {
    const playback = makePlayback();
    const output = makeOutput();
    const onTabChange = vi.fn();
    const onClose = vi.fn();
    const onLockBitPerfectVolume = vi.fn(async () => true);

    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={onTabChange}
        playback={playback}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLockBitPerfectVolume}
      />,
    );

    expect(await screen.findByText('Bit-Perfect')).toBeInTheDocument();
    expect(fbMock.config.getOutputConfig).toHaveBeenCalledTimes(1);
    expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(1);

    act(() => {
      syncVolumeState({ volume: 72, volumeDb: -7.1, isMuted: false });
    });

    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={onTabChange}
        playback={makePlayback({ volume: 72, volumeDb: -7.1, order: 'shuffle-tracks' })}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLockBitPerfectVolume}
      />,
    );

    expect(screen.getByText('Enhanced Signal Path')).toBeInTheDocument();
    expect(fbMock.config.getOutputConfig).toHaveBeenCalledTimes(1);
    expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(1);
  });

  it('reports honest failure on partial Restore Bit-Perfect and succeeds when all steps succeed', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const onLockBitPerfectVolume = vi.fn(async () => true);

    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: 'Studio EQ',
      activePresetIndex: 0,
      dsps: [{ index: 0, guid: '{eq-guid}', name: 'Parametric EQ' }],
    });
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain_and_peak',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValue({
      success: true,
      results: [{ success: true, hasReplayGain: true, albumGainRaw: -5.0, trackPeakRaw: 0.9 }],
    });

    syncVolumeState({ volume: 80, volumeDb: -5.0, isMuted: false });
    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ volume: 80, volumeDb: -5.0 })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={onLockBitPerfectVolume}
        onToast={onToast}
      />,
    );

    const pureBtn = await screen.findByRole('button', { name: /Restore Bit-Perfect/i });

    // 1) Simulate DSP clear failing -> must report failure toast, NOT success
    fbMock.dsp.setChain.mockResolvedValueOnce({ success: false });
    await user.click(pureBtn);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to apply full Bit-Perfect mode');
    });

    // 2) Simulate volume lock returning false -> must also report failure toast
    onToast.mockClear();
    fbMock.dsp.setChain.mockResolvedValueOnce({ success: true });
    fbMock.replaygain.setMode.mockResolvedValueOnce({ success: true });
    onLockBitPerfectVolume.mockResolvedValueOnce(false);
    await user.click(screen.getByRole('button', { name: /Restore Bit-Perfect/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to apply full Bit-Perfect mode');
    });

    // 3) Now all steps succeed
    onToast.mockClear();
    fbMock.dsp.setChain.mockResolvedValueOnce({ success: true });
    fbMock.replaygain.setMode.mockResolvedValueOnce({ success: true });
    onLockBitPerfectVolume.mockResolvedValueOnce(true);
    await user.click(screen.getByRole('button', { name: /Restore Bit-Perfect/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(
        'Pure Bit-Perfect mode applied (RG Off · DSP Bypassed · 0.00 dB)',
      );
    });

    expect(fbMock.dsp.setChain).toHaveBeenCalledWith([]);
    expect(fbMock.replaygain.setMode).toHaveBeenCalledWith('none', 'gain_and_peak');
    expect(onLockBitPerfectVolume).toHaveBeenCalled();
  });

  it('bypasses and restores DSP chain while preserving bypassSnapshot across refreshes', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    let activeDsps = [{ index: 0, guid: '{sox-guid}', name: 'Resampler (SoX)' }];

    fbMock.dsp.getChain.mockImplementation(async () => ({
      success: true,
      activePreset: '',
      activePresetIndex: -1,
      dsps: activeDsps,
    }));
    fbMock.dsp.setChain.mockImplementation(async (entries: Array<{ guid: string }>) => {
      activeDsps =
        entries.length > 0 ? [{ index: 0, guid: entries[0].guid, name: 'Resampler (SoX)' }] : [];
      return { success: true };
    });

    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onToast={onToast}
      />,
    );

    const bypassBtn = await screen.findByRole('button', { name: 'Bypass' });
    await user.click(bypassBtn);

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('DSP chain bypassed');
    });
    expect(fbMock.dsp.setChain).toHaveBeenCalledWith([]);

    const restoreBtn = await screen.findByRole('button', { name: 'Restore' });
    await user.click(restoreBtn);

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('DSP restored (1 DSP)');
    });
    expect(fbMock.dsp.setChain).toHaveBeenCalledWith([{ guid: '{sox-guid}' }]);
  });

  it('refreshes on host DSP/ReplayGain events and cleans up listeners when closed or unmounted', async () => {
    const tab: AudioConsoleTab = 'signal';
    const { rerender, unmount } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab={tab}
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(1);
    });
    expect(fbMock.listenerCount('audio:dspPresetChanged')).toBe(1);
    expect(fbMock.listenerCount('audio:replaygainModeChanged')).toBe(1);

    act(() => {
      fbMock.emit('audio:dspPresetChanged');
    });
    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(2);
    });

    rerender(
      <AudioConsole
        isOpen={false}
        variant="docked"
        activeTab={tab}
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );
    expect(fbMock.listenerCount()).toBe(0);
    unmount();
  });

  it('handles real Lock 0 dB (boolean) and Stop After Current (discriminated) contracts accurately', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const lockMock = vi.fn(async () => false);
    const sacMock = vi
      .fn<() => Promise<{ ok: true; enabled: boolean } | { ok: false }>>()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, enabled: true })
      .mockResolvedValueOnce({ ok: true, enabled: false });

    syncVolumeState({ volume: 75, volumeDb: -6.2, isMuted: false });
    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ volume: 75, volumeDb: -6.2 })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={lockMock}
        onToggleStopAfterCurrent={sacMock}
        onToast={onToast}
      />,
    );

    const lockBtn = await screen.findByRole('button', { name: /Lock 0 dB/i });
    await user.click(lockBtn);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to lock volume at 0.00 dB');
    });

    onToast.mockClear();
    lockMock.mockResolvedValueOnce(true);
    await user.click(screen.getByRole('button', { name: /Lock 0 dB/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Volume locked at 0.00 dB (Unity Gain)');
    });

    onToast.mockClear();
    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback({ volume: 75, volumeDb: -6.2 })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={lockMock}
        onToggleStopAfterCurrent={sacMock}
        onToast={onToast}
      />,
    );

    const sacToggle = await screen.findByRole('switch', { name: 'Stop after current track' });

    await user.click(sacToggle);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to toggle Stop After Current');
    });

    onToast.mockClear();
    await user.click(sacToggle);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Stop After Current: On');
    });

    onToast.mockClear();
    await user.click(sacToggle);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Stop After Current: Off');
    });
  });

  it('handles Engine tab ReplayGain, DSP chain, preset, buffer, and playback order controls', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const onSetOutputBufferMs = vi.fn(async () => true);
    const onSetPlaybackOrder = vi.fn(async () => true);

    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: 'Studio',
      activePresetIndex: 0,
      dsps: [
        { index: 0, guid: '{eq}', name: 'Parametric EQ' },
        { index: 1, guid: '{sox}', name: 'Resampler (SoX)' },
      ],
    });
    fbMock.dsp.getPresets.mockResolvedValue({
      success: true,
      presets: [{ index: 0, name: 'Studio', active: true }],
    });
    fbMock.dsp.getAvailable.mockResolvedValue({
      success: true,
      dsps: [{ guid: '{conv}', name: 'Convolver', hasConfig: true }],
    });
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain_and_peak',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });

    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onSetOutputBufferMs={onSetOutputBufferMs}
        onSetPlaybackOrder={onSetPlaybackOrder}
        onToast={onToast}
      />,
    );

    await screen.findByText('Parametric EQ');

    // ReplayGain source + processing + preamp + scan
    await user.click(screen.getByRole('radio', { name: 'Track' }));
    await waitFor(() => {
      expect(fbMock.replaygain.setMode).toHaveBeenCalledWith('track', 'gain_and_peak');
    });

    await user.click(screen.getByRole('radio', { name: 'Gain Only' }));
    await waitFor(() => {
      expect(fbMock.replaygain.setMode).toHaveBeenCalledWith('album', 'gain');
    });

    await user.click(screen.getByRole('button', { name: 'Increase ReplayGain preamp' }));
    await waitFor(() => {
      expect(fbMock.replaygain.setPreamp).toHaveBeenCalledWith(0.5, undefined);
    });

    await user.click(screen.getByRole('button', { name: 'Scan' }));
    await waitFor(() => {
      expect(fbMock.replaygain.scan).toHaveBeenCalledTimes(1);
    });

    // Move DSP, remove DSP, open Add DSP & add Convolver, apply Preset
    await user.click(screen.getByRole('button', { name: 'Move Parametric EQ down' }));
    await waitFor(() => {
      expect(fbMock.dsp.moveDsp).toHaveBeenCalledWith(0, 1);
    });

    await user.click(screen.getByRole('button', { name: 'Remove Parametric EQ' }));
    await waitFor(() => {
      expect(fbMock.dsp.removeDsp).toHaveBeenCalledWith(0);
    });

    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => {
      expect(fbMock.dsp.getAvailable).toHaveBeenCalledTimes(1);
    });

    await user.click(await screen.findByRole('button', { name: /Convolver/i }));
    await waitFor(() => {
      expect(fbMock.dsp.addDsp).toHaveBeenCalledWith('{conv}');
    });

    await user.click(screen.getByRole('button', { name: 'Studio' }));
    await waitFor(() => {
      expect(fbMock.dsp.applyPreset).toHaveBeenCalledWith(0);
    });

    // Output buffer preset & Playback Order selection
    await user.click(screen.getByRole('radio', { name: '500' }));
    await waitFor(() => {
      expect(onSetOutputBufferMs).toHaveBeenCalledWith(500);
    });

    await user.click(screen.getByRole('button', { name: /Playback Order/i }));
    await user.click(await screen.findByRole('radio', { name: 'Shuffle Tracks' }));
    await waitFor(() => {
      expect(onSetPlaybackOrder).toHaveBeenCalledWith('shuffle-tracks');
    });
  });

  it('avoids redundant snapshot IPC when toggling Signal <-> Engine, but refreshes after Spectrum invalidation or reopen', async () => {
    const playback = makePlayback();
    const output = makeOutput();
    const onTabChange = vi.fn();
    const onClose = vi.fn();
    const onLock = vi.fn(async () => true);

    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={onTabChange}
        playback={playback}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLock}
      />,
    );
    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(1);
    });

    // Switch Signal -> Engine -> Signal with same track & output -> 0 extra snapshot batches
    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={onTabChange}
        playback={playback}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLock}
      />,
    );
    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={onTabChange}
        playback={playback}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLock}
      />,
    );
    expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(1);

    // External DSP event while on Spectrum defers refresh until returning to Signal
    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="spectrum"
        onTabChange={onTabChange}
        playback={playback}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLock}
      />,
    );
    act(() => {
      fbMock.emit('audio:dspPresetChanged');
    });
    expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(1);

    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={onTabChange}
        playback={playback}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLock}
      />,
    );
    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(2);
    });

    // Closing and reopening refreshes fresh host state
    rerender(
      <AudioConsole
        isOpen={false}
        variant="docked"
        activeTab="signal"
        onTabChange={onTabChange}
        playback={playback}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLock}
      />,
    );
    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={onTabChange}
        playback={playback}
        outputState={output}
        onClose={onClose}
        onLockBitPerfectVolume={onLock}
      />,
    );
    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(3);
    });
  });

  it('prevents concurrent IPC mutations on synchronous double-click and logs unexpected errors to diagLog', async () => {
    let resolveClear!: (val: { success: boolean }) => void;
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: '',
      activePresetIndex: -1,
      dsps: [{ index: 0, guid: '{sox}', name: 'Resampler (SoX)' }],
    });
    fbMock.dsp.setChain.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveClear = res;
        }),
    );

    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onToggleStopAfterCurrent={vi.fn(async () => {
          throw new Error('SAC channel closed');
        })}
      />,
    );

    const bypassBtn = await screen.findByRole('button', { name: 'Bypass' });
    fireEvent.click(bypassBtn);
    fireEvent.click(bypassBtn);
    expect(fbMock.dsp.setChain).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveClear({ success: true });
    });

    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(2);
    });

    fireEvent.click(screen.getByRole('switch', { name: 'Stop after current track' }));
    await waitFor(() => {
      expect(
        getDiagEntries().some(
          (e) => e.scope === 'audio-console' && e.detail === 'SAC channel closed',
        ),
      ).toBe(true);
    });
  });
});
