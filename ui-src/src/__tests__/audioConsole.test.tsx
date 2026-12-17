// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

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
import { OutputDevicePopover } from '@/components/OutputDevicePopover';
import { SignalPathPopover } from '@/components/SignalPathPopover';
import { clearHostRuntimeCapabilitiesCache } from '@/services/audioEngine';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { resetVolumeState, syncVolumeState } from '@/services/volumeStore';

describe('AudioConsole', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    resetVolumeState();
    clearHostRuntimeCapabilitiesCache();
    clearDiagLog();
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputId: '{wasapi-excl}',
      deviceId: '{dac-1}',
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

  it('shows Host Runtime & Capabilities (version, architecture, output capabilities, input formats, installed components) without Audiophile Components checklist', async () => {
    const user = userEvent.setup();
    fbMock.config.getVersionInfo.mockResolvedValue({
      success: true,
      version: '2.24.3',
      foobar2000: 'foobar2000 v2.24.3',
      versionFull: 'foobar2000 v2.24.3 x64',
      is64bit: true,
      isPortable: true,
      plugin: { name: 'foo_ui_webview2', version: '1.4.2' },
    });
    fbMock.output.getEntries.mockResolvedValue({
      success: true,
      count: 1,
      entries: [
        {
          guid: '{wasapi-excl}',
          name: 'WASAPI (exclusive)',
          needsBitdepthConfig: true,
          needsDitherConfig: true,
          supportsMultipleStreams: false,
          isHighLatency: false,
          isLowLatency: true,
        },
      ],
    });
    fbMock.output.getDevices.mockResolvedValue({
      success: true,
      count: 1,
      devices: [
        {
          guid: '{dac-1}',
          name: 'Topping E30 II',
          entry: 'WASAPI (exclusive)',
          entryGuid: '{wasapi-excl}',
        },
      ],
    });
    fbMock.discovery.getComponents.mockResolvedValue({
      success: true,
      count: 2,
      components: [
        {
          name: 'ASIO Output',
          filename: 'foo_out_asio.dll',
          version: '2.2.4',
          about: 'Native ASIO driver output',
        },
        {
          name: 'Super Audio CD Decoder',
          filename: 'foo_input_sacd.dll',
          version: '1.5.11',
          about: 'SACD ISO/DSF/DFF input',
        },
      ],
    });
    fbMock.discovery.getInputFormats.mockResolvedValue({
      success: true,
      count: 2,
      fileTypes: [
        { name: 'FLAC', mask: '*.FLAC', index: 0 },
        { name: 'DSF', mask: '*.DSF', index: 1 },
      ],
    });

    const { container } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onSetOutputBufferMs={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText(/Host Runtime & Capabilities/i)).toBeInTheDocument();
    expect(screen.queryByText(/Audiophile Components/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Ready/i)).not.toBeInTheDocument();

    // Pure Atelier typographic key-value ledger: zero pills/chips
    expect(container.querySelectorAll('.engine-runtime-tag')).toHaveLength(0);
    expect(container.querySelectorAll('.engine-runtime-tags')).toHaveLength(0);
    expect(screen.getByText('foobar2000 v2.24.3 · 64-bit · Portable')).toBeInTheDocument();
    expect(screen.getByText('WASAPI Exclusive')).toBeInTheDocument();
    expect(screen.getByText('Low Latency · Bit-Depth · Dither')).toBeInTheDocument();
    expect(screen.getByText('2 supported')).toBeInTheDocument();

    // All 6 Output Buffer steps present in a single horizontal scale
    for (const ms of ['50', '150', '350', '500', '1000', '2000']) {
      expect(screen.getByRole('radio', { name: ms })).toBeInTheDocument();
    }

    // Compact Installed Components: name + subtle DLL id + tabular version, comp.about NEVER in visible DOM text
    await user.click(screen.getByRole('button', { name: /Installed Components/i }));
    expect(screen.getByText('ASIO Output')).toBeInTheDocument();
    expect(screen.getByText('foo_out_asio')).toBeInTheDocument();
    expect(screen.getByText('2.2.4')).toBeInTheDocument();
    expect(screen.queryByText('Native ASIO driver output')).not.toBeInTheDocument();
    expect(screen.queryByText('SACD ISO/DSF/DFF input')).not.toBeInTheDocument();
    const asioRow = screen.getByText('ASIO Output').closest('.engine-runtime-comp-row');
    expect(asioRow).toHaveAttribute('title', 'Native ASIO driver output');
    expect(fbMock.discovery.getComponents).toHaveBeenCalledTimes(1);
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
      results: [
        {
          path: 'C:\\Music\\Test\\01 Track.flac',
          success: true,
          hasReplayGain: true,
          albumGainRaw: -5.0,
          trackPeakRaw: 0.9,
        },
      ],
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

  it('allows safe A/B toggle by preset name for saved DSP presets, and demands confirmation without fake Restore on unsaved DSP chains', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    let activeDsps = [{ index: 0, guid: '{sox-guid}', name: 'Resampler (SoX)' }];
    let activePreset = 'Studio Reference';
    let activePresetIndex = 0;

    fbMock.dsp.getChain.mockImplementation(async () => ({
      success: true,
      activePreset,
      activePresetIndex,
      dsps: activeDsps,
    }));
    fbMock.dsp.setChain.mockImplementation(async (entries) => {
      if (entries.length === 0) {
        activeDsps = [];
        activePreset = '';
        activePresetIndex = -1;
      }
      return { success: true };
    });
    fbMock.dsp.applyPreset.mockImplementation(async (nameOrIdx) => {
      if (nameOrIdx === 'Studio Reference') {
        activeDsps = [{ index: 0, guid: '{sox-guid}', name: 'Resampler (SoX)' }];
        activePreset = 'Studio Reference';
        activePresetIndex = 0;
      }
      return { success: true };
    });

    const { unmount } = render(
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

    // 1) Saved preset: Bypass clears chain, Restore calls applyPreset by name (NEVER setChain(guids))
    await user.click(await screen.findByRole('button', { name: 'Bypass' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('DSP chain bypassed');
    });
    expect(fbMock.dsp.setChain).toHaveBeenCalledWith([]);

    await user.click(await screen.findByRole('button', { name: 'Restore' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('DSP restored (Studio Reference)');
    });
    expect(fbMock.dsp.applyPreset).toHaveBeenCalledWith('Studio Reference');
    expect(fbMock.dsp.setChain).toHaveBeenCalledTimes(1);
    unmount();

    // 2) Unsaved DSP chain (activePresetIndex === -1): requires explicit confirmation & offers NO fake Restore
    fbMock.dsp.setChain.mockClear();
    onToast.mockClear();
    activeDsps = [{ index: 0, guid: '{eq-guid}', name: 'Parametric EQ' }];
    activePreset = '';
    activePresetIndex = -1;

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

    await user.click(await screen.findByRole('button', { name: 'Bypass' }));
    // Must NOT have cleared chain yet
    expect(fbMock.dsp.setChain).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/no saved preset/i);

    // Cancel aborts safely
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fbMock.dsp.setChain).not.toHaveBeenCalled();

    // Confirm clears chain and NEVER shows a fake Restore button
    await user.click(screen.getByRole('button', { name: 'Bypass' }));
    await user.click(screen.getByRole('button', { name: 'Clear DSP Chain' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('DSP chain cleared');
    });
    expect(fbMock.dsp.setChain).toHaveBeenCalledWith([]);
    expect(screen.queryByRole('button', { name: 'Restore' })).not.toBeInTheDocument();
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
    expect(fbMock.listenerCount('audio:outputDeviceChanged')).toBe(1);

    act(() => {
      fbMock.emit('audio:dspPresetChanged');
    });
    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(2);
    });

    act(() => {
      fbMock.emit('audio:outputDeviceChanged');
    });
    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(3);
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
        albumTrackPaths={['C:\\Music\\Test\\01 Track.flac', 'C:\\Music\\Test\\02 Track.flac']}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onSetOutputBufferMs={onSetOutputBufferMs}
        onSetPlaybackOrder={onSetPlaybackOrder}
        onToast={onToast}
      />,
    );

    await screen.findByText('Parametric EQ');

    // ReplayGain source + processing + preamp + scan track + scan album + clear RG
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
      expect(fbMock.replaygain.scan).toHaveBeenCalledWith(['C:\\Music\\Test\\01 Track.flac'], {
        mode: 'track',
      });
    });

    await user.click(screen.getByRole('button', { name: 'Scan Album' }));
    await waitFor(() => {
      expect(fbMock.replaygain.scan).toHaveBeenCalledWith(
        ['C:\\Music\\Test\\01 Track.flac', 'C:\\Music\\Test\\02 Track.flac'],
        { mode: 'album' },
      );
    });

    await user.click(screen.getByRole('button', { name: 'Clear RG' }));
    await waitFor(() => {
      expect(fbMock.replaygain.clear).toHaveBeenCalledWith(['C:\\Music\\Test\\01 Track.flac']);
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

    // Output buffer 2000 ms preset & Playback Order selection
    await user.click(screen.getByRole('radio', { name: '2000' }));
    await waitFor(() => {
      expect(onSetOutputBufferMs).toHaveBeenCalledWith(2000);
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
      activePreset: 'SoX 192k',
      activePresetIndex: 0,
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

  it('purges previous track DR and ReplayGain immediately on track switch while new IPC is pending', async () => {
    const trackA = makeTrack({
      handle: 't-a',
      path: 'C:\\Music\\A.flac',
      title: 'Track A',
    });
    const trackB = makeTrack({
      handle: 't-b',
      path: 'C:\\Music\\B.flac',
      title: 'Track B',
    });

    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain_and_peak',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    fbMock.replaygain.get.mockResolvedValueOnce({
      success: true,
      results: [
        {
          path: trackA.path,
          success: true,
          hasReplayGain: true,
          albumGainRaw: -5.0,
          trackPeakRaw: 0.91,
          trackPeak: '0.910000',
        },
      ],
    });
    fbMock.titleformat.eval.mockResolvedValueOnce({ success: true, result: '14' });

    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ track: trackA })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText('DR14')).toBeInTheDocument();
    expect(screen.getByText('-5.00 dB')).toBeInTheDocument();

    // Hold Track B's snapshot IPC pending while switching tracks
    const pendingDr = createDeferred<{ success: true; result: string }>();
    const pendingRg = createDeferred<{
      success: true;
      results: Array<{
        path: string;
        success: true;
        hasReplayGain: boolean;
        albumGainRaw: number;
        trackPeakRaw: number;
        trackPeak: string;
      }>;
    }>();
    fbMock.titleformat.eval.mockImplementationOnce(() => pendingDr.promise);
    fbMock.replaygain.get.mockImplementationOnce(() => pendingRg.promise);

    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ track: trackB })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    // Track A's DR14 and -5.00 dB must NOT leak onto Track B while Track B IPC is in flight
    expect(screen.queryByText('DR14')).not.toBeInTheDocument();
    expect(screen.queryByText('-5.00 dB')).not.toBeInTheDocument();

    await act(async () => {
      pendingDr.resolve({ success: true, result: '9' });
      pendingRg.resolve({
        success: true,
        results: [
          {
            path: trackB.path,
            success: true,
            hasReplayGain: true,
            albumGainRaw: -2.5,
            trackPeakRaw: 0.85,
            trackPeak: '0.850000',
          },
        ],
      });
    });

    expect(await screen.findByText('DR9')).toBeInTheDocument();
    expect(screen.getByText('-2.50 dB')).toBeInTheDocument();
  });

  it('surfaces honest errors for dsp.getChain, HostRuntimeCapabilities retry, setReplayGainPreamp, and moveDspInChain', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();

    // 1) dsp.getChain failure must NEVER declare Bit-Perfect
    fbMock.dsp.getChain.mockRejectedValueOnce(new Error('DSP host error'));
    fbMock.discovery.getComponents
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValue({
        success: true,
        count: 1,
        components: [
          { name: 'ASIO Output', filename: 'foo_out_asio.dll', version: '2.2.4', about: 'ASIO' },
        ],
      });
    fbMock.config.getVersionInfo.mockResolvedValue({
      success: true,
      version: '2.24.3',
      foobar2000: 'foobar2000 v2.24.3',
      versionFull: 'foobar2000 v2.24.3',
      is64bit: false,
      isPortable: false,
      plugin: { name: 'foo_ui_webview2', version: '1.4.2' },
    });

    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onToast={onToast}
      />,
    );

    expect(await screen.findByText('Telemetry Incomplete')).toBeInTheDocument();
    expect(screen.queryByText('Bit-Perfect')).not.toBeInTheDocument();

    // 2) Switch to Engine after initial components failure -> Refresh retries capabilities and loads Installed Components
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: '',
      activePresetIndex: -1,
      dsps: [
        { index: 0, guid: '{eq}', name: 'Parametric EQ' },
        { index: 1, guid: '{sox}', name: 'Resampler (SoX)' },
      ],
    });
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain_and_peak',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });

    rerender(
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

    await screen.findByText('Parametric EQ');
    expect(screen.getByText('foobar2000 v2.24.3 · 32-bit · Standard')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Installed Components/i })).not.toBeInTheDocument();

    // Clicking Refresh retries host capabilities because failed domain prevented caching
    await user.click(screen.getByRole('button', { name: 'Refresh live state' }));
    expect(
      await screen.findByRole('button', { name: /Installed Components/i }),
    ).toBeInTheDocument();

    // 3) Failing preamp step emits honest error toast
    fbMock.replaygain.setPreamp.mockResolvedValueOnce({ success: false });
    await user.click(screen.getByRole('button', { name: 'Increase ReplayGain preamp' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to update ReplayGain preamp');
    });

    // 4) Failing DSP reorder emits honest error toast
    onToast.mockClear();
    fbMock.dsp.moveDsp.mockResolvedValueOnce({ success: false });
    await user.click(screen.getByRole('button', { name: 'Move Parametric EQ down' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to reorder DSP chain');
    });
  });

  it('shows error toasts in OutputDevicePopover on selectOutputDevice failure/rejection and catches refresh errors', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    const refreshOutputDevices = vi.fn(async () => {});
    const selectOutputDevice = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('Exclusive mode busy'));

    const output = makeOutput({
      devices: [
        {
          id: 'wasapi:dac',
          outputId: 'wasapi',
          deviceId: 'dac',
          name: 'Speakers (Topping E30 II) [exclusive]',
          isCurrent: false,
        },
      ],
    });

    render(
      <OutputDevicePopover
        variant="bar"
        outputState={output}
        refreshOutputDevices={refreshOutputDevices}
        selectOutputDevice={selectOutputDevice}
        onToast={onToast}
      />,
    );

    // 1) selectOutputDevice returns false -> error toast
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    await user.click(screen.getByRole('option', { name: /Speakers/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to switch output to Speakers (Topping E30 II)');
    });

    // 2) selectOutputDevice rejects -> error toast & logged without unhandled rejection
    onToast.mockClear();
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    await user.click(screen.getByRole('option', { name: /Speakers/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to switch output to Speakers (Topping E30 II)');
    });

    // 3) refreshOutputDevices rejects on manual refresh -> caught & emits toast
    onToast.mockClear();
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    refreshOutputDevices.mockRejectedValueOnce(new Error('Device enumeration failed'));
    await user.click(screen.getByRole('button', { name: 'Refresh audio devices' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to refresh audio output devices');
    });
  });

  it('distinguishes initial IPC refresh failure from no-track idle state in SignalPathTab', async () => {
    fbMock.config.getOutputConfig.mockImplementationOnce(() => {
      throw new Error('Bridge disconnected');
    });

    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText('Telemetry Unavailable')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Unable to read audio pipeline telemetry from foobar2000.',
    );
    expect(
      screen.queryByText('Start playing a track to inspect Signal Path'),
    ).not.toBeInTheDocument();
  });

  it('omits LosslessWaveGlyph on lossy tracks and omits Nyquist on DSD tracks in SignalPathTab', async () => {
    const mp3Playback = makePlayback({
      track: makeTrack({ codec: 'MP3', sampleRate: 44100, bitrate: 320 }),
      tech: {
        codec: 'MP3',
        bitDepth: null,
        sampleRate: 44100,
        bitrate: 320,
        channels: 2,
        encoding: 'lossy',
        profile: 'CBR',
      },
    });

    const { container, rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={mp3Playback}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText('Lossy Source')).toBeInTheDocument();
    expect(container.querySelector('.signal-kicker-glyph')).toBeNull();

    // Switch to DSD track -> LosslessWaveGlyph renders, but Nyquist MUST NOT be calculated/shown
    const dsdPlayback = makePlayback({
      track: makeTrack({ codec: 'DSD', sampleRate: 2_822_400, bitrate: 5644 }),
      tech: {
        codec: 'DSD',
        bitDepth: 1,
        sampleRate: 2_822_400,
        bitrate: 5644,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    });

    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={dsdPlayback}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText('Bit-Perfect')).toBeInTheDocument();
    expect(container.querySelector('.signal-kicker-glyph')).not.toBeNull();
    expect(screen.queryByText('Nyquist')).not.toBeInTheDocument();
  });

  it('never renders LosslessWaveGlyph on lossy tracks and never shows is-bit-perfect without verified DSP + RG + Output snapshot in SignalPathPopover', async () => {
    // 1) Lossy WavPack track -> NO LosslessWaveGlyph and zero unnecessary host verification IPC
    const lossyWv = makePlayback({
      track: makeTrack({
        path: 'C:\\Music\\Test\\01 Lossy.wv',
        codec: 'WavPack',
        sampleRate: 44100,
        bitrate: 320,
      }),
      tech: {
        codec: 'WavPack',
        bitDepth: null,
        sampleRate: 44100,
        bitrate: 320,
        channels: 2,
        encoding: 'lossy',
        profile: '',
      },
    });
    const { container, rerender } = render(
      <SignalPathPopover
        variant="now-playing"
        playback={lossyWv}
        outputState={makeOutput()}
        pillLabel="WAVPACK"
        pillMeta="44.1 kHz"
        isOpen={false}
        onToggle={vi.fn()}
      />,
    );
    expect(container.querySelector('.np-lossless-glyph')).toBeNull();

    // 2) Lossless FLAC while DSP check is still pending -> MUST NOT show is-bit-perfect
    const pendingDsp = createDeferred<{
      success: true;
      dsps: Array<{ index: number; guid: string; name: string }>;
      activePreset: string;
      activePresetIndex: number;
    }>();
    fbMock.dsp.getChain.mockImplementationOnce(() => pendingDsp.promise);

    const flacPlayback = makePlayback();
    rerender(
      <SignalPathPopover
        variant="now-playing"
        playback={flacPlayback}
        outputState={makeOutput()}
        pillLabel="Hi-Res Lossless"
        pillMeta="24-bit/96 kHz"
        isOpen={false}
        onToggle={vi.fn()}
      />,
    );

    const glyphBefore = container.querySelector('.np-lossless-glyph');
    expect(glyphBefore).not.toBeNull();
    expect(glyphBefore?.classList.contains('is-bit-perfect')).toBe(false);
    expect(glyphBefore?.classList.contains('is-neutral')).toBe(true);

    // 3) Once verified snapshot resolves clean -> is-bit-perfect activates
    await act(async () => {
      pendingDsp.resolve({ success: true, dsps: [], activePreset: '', activePresetIndex: -1 });
    });
    await waitFor(() => {
      expect(
        container.querySelector('.np-lossless-glyph')?.classList.contains('is-bit-perfect'),
      ).toBe(true);
    });

    // 4) External audio:dspPresetChanged invalidates immediately and refreshes to enhanced when DSP becomes active
    fbMock.dsp.getChain.mockResolvedValueOnce({
      success: true,
      dsps: [{ index: 0, guid: '{eq}', name: 'Parametric EQ' }],
      activePreset: 'EQ',
      activePresetIndex: 0,
    });
    act(() => {
      fbMock.emit('audio:dspPresetChanged');
    });
    await waitFor(() => {
      expect(container.querySelector('.np-lossless-glyph')?.classList.contains('is-enhanced')).toBe(
        true,
      );
      expect(
        container.querySelector('.np-lossless-glyph')?.classList.contains('is-bit-perfect'),
      ).toBe(false);
    });

    // 5) Subscribes to audio:outputDeviceChanged and audio:replaygainModeChanged as well
    expect(fbMock.listenerCount('audio:dspPresetChanged')).toBe(1);
    expect(fbMock.listenerCount('audio:replaygainModeChanged')).toBe(1);
    expect(fbMock.listenerCount('audio:outputDeviceChanged')).toBe(1);
  });

  it('passes OutputDeviceLookupContext from fetchHostRuntimeCapabilities into OutputDevicePopover classification', async () => {
    const user = userEvent.setup();
    fbMock.output.getEntries.mockResolvedValue({
      success: true,
      count: 1,
      entries: [
        {
          guid: '{wasapi-excl-guid}',
          name: 'WASAPI (exclusive)',
          needsBitdepthConfig: true,
          needsDitherConfig: true,
          supportsMultipleStreams: false,
          isHighLatency: false,
          isLowLatency: true,
        },
      ],
    });
    fbMock.output.getDevices.mockResolvedValue({
      success: true,
      count: 1,
      devices: [
        {
          guid: '{dac-guid}',
          name: 'Chord Qutest DAC',
          entry: 'WASAPI (exclusive)',
          entryGuid: '{wasapi-excl-guid}',
        },
      ],
    });

    const output = makeOutput({
      devices: [
        {
          id: '{wasapi-excl-guid}:{dac-guid}',
          outputId: '{wasapi-excl-guid}',
          deviceId: '{dac-guid}',
          // Deliberately lacks "[exclusive]" tag in string — must classify as Direct via OutputDeviceLookupContext
          name: 'Chord Qutest DAC',
          isCurrent: true,
        },
      ],
    });

    render(
      <OutputDevicePopover
        variant="bar"
        outputState={output}
        refreshOutputDevices={vi.fn(async () => {})}
        selectOutputDevice={vi.fn(async () => true)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    expect(await screen.findByText('WASAPI Exclusive')).toBeInTheDocument();
    expect(screen.getByText('Exclusive')).toBeInTheDocument();
  });

  it('groups generic "Default" WASAPI Exclusive under WASAPI Exclusive and omits 16-bit in OutputDevicePopover subtitle for WASAPI Shared', async () => {
    const user = userEvent.setup();
    fbMock.output.getEntries.mockResolvedValue({
      success: true,
      count: 2,
      entries: [
        {
          guid: '{wasapi-shared-guid}',
          name: 'Default',
          needsBitdepthConfig: false,
          needsDitherConfig: false,
          supportsMultipleStreams: true,
          isHighLatency: false,
          isLowLatency: true,
        },
        {
          guid: '{wasapi-excl-guid}',
          name: 'Default',
          needsBitdepthConfig: true,
          needsDitherConfig: true,
          supportsMultipleStreams: false,
          isHighLatency: false,
          isLowLatency: true,
        },
      ],
    });
    fbMock.output.getDevices.mockResolvedValue({
      success: true,
      count: 2,
      devices: [
        {
          guid: '{spk-guid}',
          name: 'Speakers (Realtek(R) Audio)',
          entry: 'Default',
          entryGuid: '{wasapi-shared-guid}',
        },
        {
          guid: '{spk-guid}',
          name: 'Speakers (Realtek(R) Audio)',
          entry: 'Default',
          entryGuid: '{wasapi-excl-guid}',
        },
      ],
    });

    const output = makeOutput({
      currentOutputModule: 'Default',
      currentDeviceName: 'Speakers (Realtek(R) Audio)',
      currentOutputName: 'Speakers (Realtek(R) Audio)',
      bitDepth: 16,
      bufferLength: 1000,
      devices: [
        {
          id: '{wasapi-shared-guid}:{spk-guid}',
          outputId: '{wasapi-shared-guid}',
          deviceId: '{spk-guid}',
          name: 'Speakers (Realtek(R) Audio)',
          isCurrent: true,
        },
        {
          id: '{wasapi-excl-guid}:{spk-guid}',
          outputId: '{wasapi-excl-guid}',
          deviceId: '{spk-guid}',
          name: 'Speakers (Realtek(R) Audio)',
          isCurrent: false,
        },
      ],
    });

    const { container } = render(
      <OutputDevicePopover
        variant="bar"
        outputState={output}
        refreshOutputDevices={vi.fn(async () => {})}
        selectOutputDevice={vi.fn(async () => true)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    expect(await screen.findByText('WASAPI Exclusive')).toBeInTheDocument();
    expect(screen.getByText('System Shared')).toBeInTheDocument();
    const sub = container.querySelector('.output-popover-sub');
    expect(sub?.textContent).toBe('Windows Shared Mixer · 1000 ms');
    expect(sub?.textContent).not.toContain('16-bit');
  });

  it('resolves generic "Default" WASAPI Exclusive as Bit-Perfect in Signal Path and readable Active Output in Engine tab', async () => {
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputId: '{default-excl}',
      deviceId: '{spk-1}',
      outputName: 'Default',
      deviceName: 'Speakers (Realtek(R) Audio)',
      bitDepth: 24,
      bufferLength: 500,
      useDither: false,
      useFades: false,
    });
    fbMock.output.getEntries.mockResolvedValue({
      success: true,
      count: 2,
      entries: [
        {
          guid: '{default-shared}',
          name: 'Default',
          needsBitdepthConfig: false,
          needsDitherConfig: false,
          supportsMultipleStreams: true,
          isHighLatency: false,
          isLowLatency: true,
        },
        {
          guid: '{default-excl}',
          name: 'Default',
          needsBitdepthConfig: true,
          needsDitherConfig: true,
          supportsMultipleStreams: false,
          isHighLatency: false,
          isLowLatency: true,
        },
      ],
    });

    const sharedNamedOutput = makeOutput({
      currentOutputModule: 'Default',
      currentDeviceName: 'Speakers (Realtek(R) Audio)',
      currentOutputName: 'Speakers (Realtek(R) Audio)',
      bitDepth: 24,
      bufferLength: 500,
      devices: [
        {
          id: '{default-excl}:{spk-1}',
          outputId: '{default-excl}',
          deviceId: '{spk-1}',
          name: 'Speakers (Realtek(R) Audio)',
          isCurrent: true,
        },
      ],
    });

    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={sharedNamedOutput}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText('Bit-Perfect')).toBeInTheDocument();
    expect(screen.getByText('WASAPI Exclusive')).toBeInTheDocument();

    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={sharedNamedOutput}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText('Active Output')).toBeInTheDocument();
    expect(screen.getByText('WASAPI Exclusive')).toBeInTheDocument();
    expect(screen.getByText('Low Latency · Bit-Depth · Dither')).toBeInTheDocument();
  });

  it('shows Unavailable instead of fabricating 1000 ms when output buffer length is 0', async () => {
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputName: 'WASAPI (exclusive)',
      deviceName: 'Topping E30 II',
      bitDepth: 24,
      bufferLength: 0,
      useDither: false,
      useFades: false,
    });

    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput({ bufferLength: 0 })}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onSetOutputBufferMs={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText('Unavailable')).toBeInTheDocument();
    expect(screen.queryByText('1000 ms')).not.toBeInTheDocument();
  });
});
