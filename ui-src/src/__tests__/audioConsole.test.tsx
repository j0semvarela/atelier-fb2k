// @vitest-environment happy-dom
import { Profiler, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { makeOutput, makePlayback, makeTrack } from '@/__tests__/helpers/testFixtures';

const childPropsSpy = vi.hoisted(() => ({
  outputMeter: null as Record<string, unknown> | null,
  spectrumAnalyzer: null as Record<string, unknown> | null,
}));

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

vi.mock('@/components/signal-path/SignalOutputMeter', () => ({
  SignalOutputMeter: (props: Record<string, unknown>) => {
    childPropsSpy.outputMeter = props;
    return <div data-testid="mock-output-meter" />;
  },
}));

vi.mock('@/components/SpectrumAnalyzer', () => ({
  SpectrumAnalyzer: (props: Record<string, unknown>) => {
    childPropsSpy.spectrumAnalyzer = props;
    return <div data-testid="mock-spectrum-analyzer" />;
  },
}));

import { AudioConsole, type AudioConsoleTab } from '@/components/AudioConsole';
import {
  deriveDacTechSpecs,
  deriveSignalSchematic,
  SignalPathTab,
} from '@/components/signal-path/SignalPathTab';
import {
  classifyAudioDeviceKind,
  groupOutputDevicesByMode,
  NP_OUTPUT_COMPACT_MAX_HEIGHT_PX,
  NP_OUTPUT_COMPACT_MAX_WIDTH_PX,
  NP_OUTPUT_MEDIUM_MAX_HEIGHT_PX,
  NP_OUTPUT_MEDIUM_MAX_WIDTH_PX,
  OutputDevicePopover,
  resolveNowPlayingPopoverMetrics,
} from '@/components/OutputDevicePopover';
import type { OutputDeviceGroup } from '@/utils/outputDevices';
import { SignalPathPopover } from '@/components/SignalPathPopover';
import { VolumePopoverContent } from '@/components/VolumeControls';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import { clearHostRuntimeCapabilitiesCache } from '@/services/audioEngine';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';
import { buildSignalPathReport } from '@/services/signalPath';
import { resetVolumeState, syncVolumeState, volumeStore } from '@/services/volumeStore';
import { DEFAULT_PALETTE } from '@/utils/colorExtract';

describe('AudioConsole', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    resetVolumeState();
    clearHostRuntimeCapabilitiesCache();
    clearDiagLog();
    childPropsSpy.outputMeter = null;
    childPropsSpy.spectrumAnalyzer = null;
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
    clearDiagLog();
    clearHostRuntimeCapabilitiesCache();
    resetMockFbSdk(fbMock);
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

    // All 6 Output Buffer steps present in a single horizontal scale with exact aria-checked
    const bufferGroup = screen.getByRole('radiogroup', { name: 'Output buffer length' });
    const bufferRadios = within(bufferGroup).getAllByRole('radio');
    expect(bufferRadios.map((el) => el.textContent)).toEqual([
      '50',
      '150',
      '350',
      '500',
      '1000',
      '2000',
    ]);
    for (const radio of bufferRadios) {
      expect(radio).toHaveAttribute('aria-checked', 'false');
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

    // 1) Simulate DSP clear failing -> honest failure toast + detailed per-step breakdown in diagLog
    clearDiagLog();
    fbMock.dsp.setChain.mockResolvedValueOnce({ success: false });
    await user.click(pureBtn);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to apply full Bit-Perfect mode');
    });
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Partial Bit-Perfect failure (applied: RG Off, 0 dB; failed: DSP)',
        }),
      ]),
    );

    // 2) Simulate volume lock returning false -> honest failure toast + detailed per-step breakdown in diagLog
    onToast.mockClear();
    clearDiagLog();
    fbMock.dsp.setChain.mockResolvedValueOnce({ success: true });
    fbMock.replaygain.setMode.mockResolvedValueOnce({ success: true });
    onLockBitPerfectVolume.mockResolvedValueOnce(false);
    await user.click(screen.getByRole('button', { name: /Restore Bit-Perfect/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to apply full Bit-Perfect mode');
    });
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Partial Bit-Perfect failure (applied: DSP, RG Off; failed: 0 dB)',
        }),
      ]),
    );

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

  it('omits redundant kicker and omits Nyquist on DSD tracks in SignalPathTab DAC Display', async () => {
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
    expect(container.querySelector('.signal-kicker')).toBeNull();
    expect(container.querySelector('.signal-kicker-glyph')).toBeNull();
    expect(container.querySelector('.signal-rate-value')?.textContent).toBe('44.1');
    expect(container.querySelector('.signal-format-spec')?.textContent).toBe('MP3');

    // Switch to DSD track -> shows 1-bit · DSD, omits Nyquist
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
    expect(container.querySelector('.signal-verdict-dot')).toHaveClass(
      'is-solid',
      'is-bit-perfect',
    );
    expect(container.querySelector('.signal-format-spec')?.textContent).toBe('1-bit · DSD');
    expect(container.querySelector('.signal-dac-display')?.textContent).not.toMatch(/Nyquist/i);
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
    const tablist = await screen.findByRole('tablist', { name: 'Output mode' });
    expect(within(tablist).getByRole('tab', { name: 'Exclusive' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText('Direct hardware path · Bit-Perfect')).toBeInTheDocument();
    const listbox = await screen.findByRole('listbox', { name: 'Available output devices' });
    const option = within(listbox).getByRole('option', { name: /Chord Qutest DAC/i });
    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(option.classList.contains('is-exclusive')).toBe(true);
    expect(within(option).queryByText('Exclusive')).toBeNull();
  });

  it('groups generic "Default" WASAPI Exclusive under WASAPI Exclusive and omits technical subtitle in OutputDevicePopover header', async () => {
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
    const tablist = await screen.findByRole('tablist', { name: 'Output mode' });
    expect(within(tablist).getByRole('tab', { name: 'Shared' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(tablist).getByRole('tab', { name: 'Exclusive' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(container.querySelector('.output-popover-sub')).toBeNull();
    expect(screen.queryByText(/Windows Shared Mixer/i)).toBeNull();
    // Switching to Exclusive reveals the generic "Default" WASAPI Exclusive entry
    await user.click(within(tablist).getByRole('tab', { name: 'Exclusive' }));
    expect(screen.getByText('Direct hardware path · Bit-Perfect')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Speakers/i })).toHaveAttribute(
      'aria-selected',
      'false',
    );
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
    const runtimeDl = document.querySelector<HTMLElement>('.engine-runtime-ledger');
    expect(runtimeDl).not.toBeNull();
    const rows = Array.from(runtimeDl!.querySelectorAll('.engine-runtime-ledger-row'));
    const pairs = rows.map((r) => [
      r.querySelector('dt')?.textContent?.trim(),
      r.querySelector('dd')?.textContent?.trim(),
    ]);
    expect(pairs).toEqual(
      expect.arrayContaining([
        ['Active Output', 'WASAPI Exclusive'],
        ['Capabilities', 'Low Latency · Bit-Depth · Dither'],
      ]),
    );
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

  // --- Ola 4B: EM-048..EM-055, EM-097..EM-103, EM-070, TM-033, TM-036, TM-038, TM-040, TM-056, TM-059 ---

  it('[EM-048][TM-056] includes all 7 PlaybackOrder options including shuffle-folders and never masks unknown order as Sequential', async () => {
    const user = userEvent.setup();
    const onSetPlaybackOrder = vi.fn(async () => true);
    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback({ order: 'shuffle-folders' })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onSetPlaybackOrder={onSetPlaybackOrder}
      />,
    );

    const orderToggle = await screen.findByRole('button', { name: /Playback Order/i });
    expect(within(orderToggle).getByText('Shuffle Folders')).toBeInTheDocument();

    await user.click(orderToggle);
    const orderGroup = screen.getByRole('radiogroup', { name: 'Playback order' });
    const radios = within(orderGroup).getAllByRole('radio');
    expect(radios.map((el) => el.textContent?.trim())).toEqual([
      'Sequential',
      'Repeat All',
      'Repeat One',
      'Shuffle Tracks',
      'Shuffle Albums',
      'Shuffle Folders',
      'Random',
    ]);
    radios.forEach((radio, idx) => {
      expect(radio).toHaveAttribute('aria-checked', idx === 5 ? 'true' : 'false');
    });

    // Unknown runtime value must NOT masquerade as Sequential
    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback({ order: 'future-order' as never })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onSetPlaybackOrder={onSetPlaybackOrder}
      />,
    );
    expect(within(orderToggle).queryByText('Sequential')).not.toBeInTheDocument();
  });

  it('[EM-049][TM-040] exposes processingMode none in RG_PROC_OPTIONS and shows Bypassed/Off header status when processingMode is none', async () => {
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'track',
      processingMode: 'none',
      preampWithRg: 0,
      preampWithoutRg: 0,
      active: false,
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

    const procGroup = await screen.findByRole('radiogroup', { name: 'ReplayGain processing' });
    const procRadios = within(procGroup).getAllByRole('radio');
    expect(procRadios.map((r) => r.textContent?.trim())).toContain('Off');
    expect(within(procGroup).getByRole('radio', { name: 'Off' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const rgSection = procGroup.closest('section')!;
    const statusText = rgSection.querySelector('.engine-section-status')?.textContent?.trim();
    expect(statusText).not.toBe('Active');
    expect(statusText).toMatch(/Off|Bypassed/);
  });

  it('[EM-050][TM-038] closes AudioConsole overlay when clicking SignalPathPopover trigger while open without reopening', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <div>
          <SignalPathPopover
            variant="now-playing"
            playback={makePlayback()}
            outputState={makeOutput()}
            pillLabel="Hi-Res Lossless"
            pillMeta="24-bit/96 kHz"
            isOpen={open}
            onToggle={() => setOpen((v) => !v)}
          />
          <AudioConsole
            isOpen={open}
            variant="now-playing"
            activeTab="signal"
            onTabChange={vi.fn()}
            playback={makePlayback()}
            outputState={makeOutput()}
            onClose={() => setOpen(false)}
            onLockBitPerfectVolume={vi.fn(async () => true)}
          />
        </div>
      );
    }

    render(<Harness />);
    expect(screen.getByRole('complementary', { name: 'Audio Console' })).toBeInTheDocument();

    const trigger = screen.getByRole('button', {
      name: 'Inspect Signal Path and Audio Engine',
    });
    await user.click(trigger);

    expect(screen.queryByRole('complementary', { name: 'Audio Console' })).not.toBeInTheDocument();
  });

  it('[EM-051] discards out-of-order loadOutputLookup responses and preserves previous lookup on partial output-entries failure', async () => {
    const user = userEvent.setup();
    const d1Entries = createDeferred<{
      success: true;
      count: number;
      entries: Array<{
        guid: string;
        name: string;
        needsBitdepthConfig: boolean;
        needsDitherConfig: boolean;
        supportsMultipleStreams: boolean;
        isHighLatency: boolean;
        isLowLatency: boolean;
      }>;
    }>();
    const d2Entries = createDeferred<{
      success: true;
      count: number;
      entries: Array<{
        guid: string;
        name: string;
        needsBitdepthConfig: boolean;
        needsDitherConfig: boolean;
        supportsMultipleStreams: boolean;
        isHighLatency: boolean;
        isLowLatency: boolean;
      }>;
    }>();

    const output = makeOutput({
      currentOutputModule: 'Default',
      currentDeviceName: 'DAC',
      currentOutputName: 'DAC',
      devices: [
        {
          id: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}:{dac}',
          outputId: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
          deviceId: '{dac}',
          name: 'DAC',
          isCurrent: true,
        },
      ],
    });

    // First mount call (d1) stays pending while user opens & clicks Refresh (d2)
    fbMock.output.getEntries
      .mockImplementationOnce(() => d1Entries.promise)
      .mockImplementationOnce(() => d2Entries.promise)
      .mockResolvedValueOnce({ success: false, error: 'entries temporarily unavailable' });

    const { container } = render(
      <OutputDevicePopover
        variant="bar"
        outputState={output}
        refreshOutputDevices={vi.fn(async () => {})}
        selectOutputDevice={vi.fn(async () => true)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    await user.click(screen.getByRole('button', { name: 'Refresh audio devices' }));

    // Resolve newer d2 as EXCLUSIVE first
    await act(async () => {
      d2Entries.resolve({
        success: true,
        count: 1,
        entries: [
          {
            guid: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
            name: 'Default',
            needsBitdepthConfig: true,
            needsDitherConfig: true,
            supportsMultipleStreams: false,
            isHighLatency: false,
            isLowLatency: true,
          },
        ],
      });
    });

    await waitFor(() => {
      expect(container.querySelector('.pb-output-btn')?.classList.contains('is-exclusive')).toBe(
        true,
      );
    });

    // Resolve stale d1 as SHARED later -> MUST be ignored!
    await act(async () => {
      d1Entries.resolve({
        success: true,
        count: 1,
        entries: [
          {
            guid: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
            name: 'Default',
            needsBitdepthConfig: false,
            needsDitherConfig: false,
            supportsMultipleStreams: true,
            isHighLatency: false,
            isLowLatency: true,
          },
        ],
      });
    });

    expect(container.querySelector('.pb-output-btn')?.classList.contains('is-exclusive')).toBe(
      true,
    );

    // Next refresh fails output-entries domain -> previous exclusive lookup MUST be preserved
    await user.click(screen.getByRole('button', { name: 'Refresh audio devices' }));
    await waitFor(() => {
      expect(fbMock.output.getEntries).toHaveBeenCalledTimes(3);
    });
    expect(container.querySelector('.pb-output-btn')?.classList.contains('is-exclusive')).toBe(
      true,
    );
  });

  it('[EM-052][TM-040] refreshes AudioConsole and SignalPathPopover when only outputId changes between Default modules', async () => {
    const baseOut = makeOutput({
      currentOutputModule: 'Default',
      currentDeviceName: 'Speakers',
      currentOutputName: 'Speakers',
      devices: [
        {
          id: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}:{spk}',
          outputId: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
          deviceId: '{spk}',
          name: 'Speakers',
          isCurrent: true,
        },
      ],
    });
    const switchedOut = makeOutput({
      ...baseOut,
      devices: [
        {
          id: '{D41D2423-B1F0-4E31-A7A0-2A1E2F3A4B5C}:{spk}',
          outputId: '{D41D2423-B1F0-4E31-A7A0-2A1E2F3A4B5C}',
          deviceId: '{spk}',
          name: 'Speakers',
          isCurrent: true,
        },
      ],
    });

    const { rerender } = render(
      <>
        <SignalPathPopover
          variant="now-playing"
          playback={makePlayback()}
          outputState={baseOut}
          pillLabel="Lossless"
          isOpen={false}
          onToggle={vi.fn()}
        />
        <AudioConsole
          isOpen
          variant="docked"
          activeTab="signal"
          onTabChange={vi.fn()}
          playback={makePlayback()}
          outputState={baseOut}
          onClose={vi.fn()}
          onLockBitPerfectVolume={vi.fn(async () => true)}
        />
      </>,
    );

    await waitFor(() => {
      expect(fbMock.config.getOutputConfig).toHaveBeenCalledTimes(2);
    });

    rerender(
      <>
        <SignalPathPopover
          variant="now-playing"
          playback={makePlayback()}
          outputState={switchedOut}
          pillLabel="Lossless"
          isOpen={false}
          onToggle={vi.fn()}
        />
        <AudioConsole
          isOpen
          variant="docked"
          activeTab="signal"
          onTabChange={vi.fn()}
          playback={makePlayback()}
          outputState={switchedOut}
          onClose={vi.fn()}
          onLockBitPerfectVolume={vi.fn(async () => true)}
        />
      </>,
    );

    await waitFor(() => {
      expect(fbMock.config.getOutputConfig).toHaveBeenCalledTimes(4);
    });
  });

  it('[EM-053][TM-036] classifies LHP-12 generic Default Exclusive on mount before opening OutputDevicePopover', async () => {
    const user = userEvent.setup();
    fbMock.output.getEntries.mockResolvedValue({
      success: true,
      count: 2,
      entries: [
        {
          guid: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
          name: 'Default',
          needsBitdepthConfig: true,
          needsDitherConfig: true,
          supportsMultipleStreams: false,
          isHighLatency: false,
          isLowLatency: true,
        },
        {
          guid: '{D41D2423-7777-4444-8888-111111111111}',
          name: 'Default',
          needsBitdepthConfig: false,
          needsDitherConfig: false,
          supportsMultipleStreams: true,
          isHighLatency: false,
          isLowLatency: true,
        },
      ],
    });
    const output = makeOutput({
      currentOutputModule: 'Default',
      currentDeviceName: 'DAC',
      currentOutputName: 'DAC',
      devices: [
        {
          id: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}:{dac}',
          outputId: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
          deviceId: '{dac}',
          name: 'DAC',
          isCurrent: true,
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

    // BEFORE opening popover: trigger MUST reflect exclusive mode via proactive mount lookup
    await waitFor(() => {
      const trigger = container.querySelector('.pb-output-btn');
      expect(trigger?.classList.contains('is-exclusive')).toBe(true);
      expect(trigger?.querySelector('.exclusive-dot')).not.toBeNull();
    });

    // After opening: clean header without technical subtitle, and active row is marked exclusive & selected
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    expect(container.querySelector('.output-popover-sub')).toBeNull();
    const activeRow = container.querySelector('.output-device-row.is-current.is-exclusive');
    expect(activeRow).not.toBeNull();
    expect(activeRow).toHaveAttribute('aria-selected', 'true');
  });

  it('[EM-054][TM-040] does not degrade SignalPathPopover glyph to os-mixer on output-entries failure for Default Exclusive', async () => {
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputId: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
      deviceId: '{dac}',
      outputName: 'Default',
      deviceName: 'Speakers',
      bitDepth: 24,
      bufferLength: 250,
      useDither: false,
      useFades: false,
    });
    fbMock.output.getEntries.mockResolvedValue({
      success: false,
      error: 'output entries unavailable',
    });

    const output = makeOutput({
      currentOutputModule: 'Default',
      currentDeviceName: 'Speakers',
      currentOutputName: 'Speakers',
      devices: [
        {
          id: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}:{dac}',
          outputId: '{0DD9B977-765B-4804-BF2D-B28EBF0C510D}',
          deviceId: '{dac}',
          name: 'Speakers',
          isCurrent: true,
        },
      ],
    });

    const { container } = render(
      <SignalPathPopover
        variant="now-playing"
        playback={makePlayback()}
        outputState={output}
        pillLabel="Hi-Res Lossless"
        isOpen={false}
        onToggle={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(fbMock.output.getEntries).toHaveBeenCalled();
    });
    const glyph = container.querySelector('.np-lossless-glyph');
    expect(glyph?.classList.contains('is-os-mixer')).toBe(false);
  });

  it('[EM-054] forwards optional postDspFormat prop to buildSignalPathReport in SignalPathPopover', async () => {
    const { container } = render(
      <SignalPathPopover
        variant="now-playing"
        playback={makePlayback()}
        outputState={makeOutput()}
        postDspFormat={{ sampleRate: 192000, channels: 2 }}
        pillLabel="Hi-Res Lossless"
        isOpen={false}
        onToggle={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.np-lossless-glyph')?.classList.contains('is-enhanced')).toBe(
        true,
      );
    });
    expect(
      container.querySelector('.np-lossless-glyph')?.classList.contains('is-bit-perfect'),
    ).toBe(false);
  });

  it('[EM-055][TM-040] aligns executePureBitPerfect with pendingPureSteps on untagged tracks and reports partial step results', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'auto',
      processingMode: 'gain',
      preampWithRg: 0,
      preampWithoutRg: 0,
      active: false,
    });
    fbMock.replaygain.get.mockResolvedValue({
      success: true,
      results: [{ path: 'C:\\Music\\Test\\01 Track.flac', hasReplayGain: false, success: true }],
    });
    syncVolumeState({ volume: 80, volumeDb: -5, isMuted: false });

    const onLock = vi.fn(async () => true);
    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ volume: 80, volumeDb: -5 })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={onLock}
        onToast={onToast}
      />,
    );

    const pureBtn = await screen.findByRole('button', { name: /Restore Bit-Perfect/i });
    expect(pureBtn.textContent).not.toContain('RG Off');
    await user.click(pureBtn);

    await waitFor(() => {
      expect(onToast).toHaveBeenCalled();
    });
    expect(fbMock.replaygain.setMode).not.toHaveBeenCalled();

    // Partial failure across DSP + 0 dB must name which succeeded and which failed
    onToast.mockClear();
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: 'Studio EQ',
      activePresetIndex: 0,
      dsps: [{ index: 0, guid: '{eq}', name: 'EQ' }],
    });
    fbMock.dsp.setChain.mockResolvedValueOnce({ success: false });
    onLock.mockResolvedValueOnce(true);
    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ volume: 80, volumeDb: -5 })}
        outputState={makeOutput({ bufferLength: 500 })}
        onClose={vi.fn()}
        onLockBitPerfectVolume={onLock}
        onToast={onToast}
      />,
    );
    await waitFor(() => {
      expect(fbMock.dsp.getChain).toHaveBeenCalledTimes(3);
    });
    await user.click(await screen.findByRole('button', { name: /Restore Bit-Perfect/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('Failed to apply full Bit-Perfect mode');
    });
    expect(getDiagEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Partial Bit-Perfect failure (applied: 0 dB; failed: DSP)',
        }),
      ]),
    );
  });

  it('[EM-097][TM-040] clears bypassSnapshot on restore/remove and preserves preset whitespace verbatim', async () => {
    const user = userEvent.setup();
    const spacedPreset = '  Studio Master  ';
    let chain = [{ index: 0, guid: '{eq}', name: 'EQ' }];
    let preset = spacedPreset;
    let presetIdx = 0;

    fbMock.dsp.getChain.mockImplementation(async () => ({
      success: true,
      activePreset: preset,
      activePresetIndex: presetIdx,
      dsps: chain,
    }));
    fbMock.dsp.setChain.mockImplementation(async (nextDsps) => {
      chain = nextDsps as typeof chain;
      if (chain.length === 0) {
        preset = '';
        presetIdx = -1;
      }
      return { success: true };
    });
    fbMock.dsp.applyPreset.mockImplementation(async () => {
      chain = [{ index: 0, guid: '{eq}', name: 'EQ' }];
      preset = spacedPreset;
      presetIdx = 0;
      return { success: true };
    });
    fbMock.dsp.removeDsp.mockImplementation(async () => {
      chain = [];
      preset = '';
      presetIdx = -1;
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
      />,
    );

    // 1) Bypass saves preset name verbatim (with spaces), then Restore sends it verbatim and clears snapshot
    await user.click(await screen.findByRole('button', { name: 'Bypass' }));
    const restoreBtn = await screen.findByRole('button', { name: 'Restore' });
    await user.click(restoreBtn);
    await waitFor(() => {
      expect(fbMock.dsp.applyPreset).toHaveBeenCalledWith(spacedPreset);
    });
    await screen.findByRole('button', { name: 'Bypass' });

    // 2) Bypass again, verify Restore appears, then remove a DSP after restoring -> no stale Restore
    await user.click(screen.getByRole('button', { name: 'Bypass' }));
    await user.click(await screen.findByRole('button', { name: 'Restore' }));
    await screen.findByRole('button', { name: 'Bypass' });
    await user.click(screen.getByRole('button', { name: 'Remove EQ' }));
    await waitFor(() => {
      expect(fbMock.dsp.removeDsp).toHaveBeenCalledWith(0);
    });
    expect(screen.queryByRole('button', { name: 'Restore' })).not.toBeInTheDocument();
  });

  it('[EM-098] logs errors via diagLog in executePureBitPerfect volume lock catch and SignalPathPopover catch', async () => {
    const user = userEvent.setup();
    syncVolumeState({ volume: 80, volumeDb: -5, isMuted: false });
    const onLock = vi.fn(async () => {
      throw new Error('Volume lock boom');
    });

    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ volume: 80, volumeDb: -5 })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={onLock}
      />,
    );

    await user.click(await screen.findByRole('button', { name: /Restore Bit-Perfect/i }));
    await waitFor(() => {
      expect(getDiagEntries()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            level: 'warn',
            scope: 'audio-console',
            message: 'Failed to lock volume at 0.00 dB',
            detail: expect.stringContaining('Volume lock boom'),
          }),
        ]),
      );
    });

    clearDiagLog();
    fbMock.config.getOutputConfig.mockImplementationOnce(() => {
      throw new Error('Popover verify boom');
    });
    render(
      <SignalPathPopover
        variant="now-playing"
        playback={makePlayback()}
        outputState={makeOutput()}
        pillLabel="Lossless"
        isOpen={false}
        onToggle={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(getDiagEntries()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            level: 'warn',
            scope: 'audio-console',
            message: 'Failed to verify signal path',
            detail: expect.stringContaining('Popover verify boom'),
          }),
        ]),
      );
    });
  });

  it('[EM-099] preserves prior rgTrackInfo/dynamicRange on partial domain failure and keeps refreshError visible with prior report', async () => {
    const user = userEvent.setup();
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
          path: 'C:\\Music\\Test\\01 Track.flac',
          success: true,
          hasReplayGain: true,
          albumGainRaw: -4.2,
          trackPeakRaw: 0.9,
        },
      ],
    });
    fbMock.titleformat.eval.mockResolvedValueOnce({ success: true, result: '12' });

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
      />,
    );

    expect(await screen.findByText('DR12')).toBeInTheDocument();
    expect(screen.getByText('-4.20 dB')).toBeInTheDocument();

    // Refresh with partial failures on dynamic-range and replaygain-track -> previous values MUST persist
    fbMock.titleformat.eval.mockResolvedValueOnce({ success: false });
    fbMock.replaygain.get.mockResolvedValueOnce({ success: false, error: 'rg denied' });
    await user.click(screen.getByRole('button', { name: 'Refresh live state' }));
    await waitFor(() => {
      expect(fbMock.titleformat.eval).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText('DR12')).toBeInTheDocument();
    // Preserved rgTrackInfo keeps 'Album mode active · Peak 0.900' instead of wiping to 'Track untagged',
    // while badge honestly reports 'Unavailable' because the latest refresh failed.
    expect(
      screen.getByText('Album mode active · Peak 0.900 · Telemetry unverified'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Track untagged/i)).not.toBeInTheDocument();
    expect(screen.getByText('Unavailable')).toBeInTheDocument();

    // Full throw on refresh -> refreshError MUST be visible even though report exists (Signal & Engine)
    fbMock.config.getOutputConfig.mockImplementationOnce(() => {
      throw new Error('Lost host');
    });
    await user.click(screen.getByRole('button', { name: 'Refresh live state' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to read audio pipeline telemetry from foobar2000.',
    );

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
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Unable to read audio pipeline telemetry from foobar2000.',
    );
  });

  it('[EM-100] disables Refresh/Lock/Add/StopAfter controls during loading/mutating and queues forceRefresh capabilities', async () => {
    const user = userEvent.setup();
    const pendingRefresh = createDeferred<{
      success: true;
      outputName: string;
      deviceName: string;
      bitDepth: number;
      bufferLength: number;
      useDither: boolean;
      useFades: boolean;
    }>();
    fbMock.config.getOutputConfig.mockImplementationOnce(() => pendingRefresh.promise);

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
        onToggleStopAfterCurrent={vi.fn(async () => ({ ok: true, enabled: true }))}
      />,
    );

    expect(screen.getByRole('button', { name: 'Refresh live state' })).toBeDisabled();

    await act(async () => {
      pendingRefresh.resolve({
        success: true,
        outputName: 'WASAPI (exclusive)',
        deviceName: 'Topping E30 II',
        bitDepth: 24,
        bufferLength: 250,
        useDither: false,
        useFades: false,
      });
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Refresh live state' })).not.toBeDisabled();
    });

    // OutputDevicePopover Refresh disabled while refreshing
    const pendingDevRefresh = createDeferred<void>();
    const refreshDevices = vi.fn(() => pendingDevRefresh.promise);
    render(
      <OutputDevicePopover
        variant="bar"
        outputState={makeOutput()}
        refreshOutputDevices={refreshDevices}
        selectOutputDevice={vi.fn(async () => true)}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    const devRefreshBtn = screen.getByRole('button', { name: 'Refresh audio devices' });
    fireEvent.click(devRefreshBtn);
    expect(devRefreshBtn).toBeDisabled();
    await act(async () => {
      pendingDevRefresh.resolve();
    });
  });

  it('[EM-101] disables preamp steppers at -20/+20 dB and skips no-op buffer/device IPC calls', async () => {
    const user = userEvent.setup();
    const onSetBuffer = vi.fn(async () => true);
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputId: '{wasapi-excl}',
      deviceId: '{dac-1}',
      outputName: 'WASAPI (exclusive)',
      deviceName: 'Topping E30 II',
      bitDepth: 24,
      bufferLength: 500,
      useDither: false,
      useFades: false,
    });
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'track',
      processingMode: 'gain',
      preampWithRg: -20,
      preampWithoutRg: 20,
    });

    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="engine"
        onTabChange={vi.fn()}
        playback={makePlayback()}
        outputState={makeOutput({ bufferLength: 500 })}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onSetOutputBufferMs={onSetBuffer}
      />,
    );

    expect(
      await screen.findByRole('button', { name: 'Decrease ReplayGain preamp' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Increase non-RG preamp' })).toBeDisabled();

    // Selecting current buffer ms (500) must be a no-op
    await user.click(screen.getByRole('radio', { name: '500' }));
    expect(onSetBuffer).not.toHaveBeenCalled();

    const selectOutputDevice = vi.fn(async () => true);
    const onToast = vi.fn();
    render(
      <OutputDevicePopover
        variant="bar"
        outputState={makeOutput({
          devices: [
            {
              id: 'wasapi:dac',
              outputId: 'wasapi',
              deviceId: 'dac',
              name: 'Speakers [exclusive]',
              isCurrent: true,
            },
          ],
        })}
        refreshOutputDevices={vi.fn(async () => {})}
        selectOutputDevice={selectOutputDevice}
        onToast={onToast}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    await user.click(screen.getByRole('option', { name: /Speakers/i }));
    expect(selectOutputDevice).not.toHaveBeenCalled();
    expect(onToast).not.toHaveBeenCalled();
  });

  it('[EM-102] distinguishes empty loaded DSP list from loading and connected empty devices from disconnected host', async () => {
    const user = userEvent.setup();
    fbMock.dsp.getAvailable.mockResolvedValue({ success: true, dsps: [] });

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

    await user.click(await screen.findByRole('button', { name: /Add/i }));
    expect(await screen.findByText('No DSP processors installed')).toBeInTheDocument();

    render(
      <OutputDevicePopover
        variant="bar"
        outputState={makeOutput({ devices: [] })}
        refreshOutputDevices={vi.fn(async () => {})}
        selectOutputDevice={vi.fn(async () => true)}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    expect(
      screen.queryByText('Open in foobar2000 to switch audio devices'),
    ).not.toBeInTheDocument();
  });

  it('[EM-103][TM-059] supports keyboard activation on SignalPathTab rows and focus/Escape restoration in OutputDevicePopover', async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();
    render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={onTabChange}
        playback={makePlayback()}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    const rgRowLabel = await screen.findByText('ReplayGain');
    const rgRow = rgRowLabel.closest('.signal-grid-cell')!;
    expect(rgRow).toHaveAttribute('role', 'button');
    expect(rgRow).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(rgRow, { key: 'Enter' });
    expect(onTabChange).toHaveBeenCalledWith('engine');

    const output = makeOutput({
      devices: [
        {
          id: 'wasapi:dac',
          outputId: 'wasapi',
          deviceId: 'dac',
          name: 'Speakers [exclusive]',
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
    const trigger = screen.getByRole('button', { name: 'Audio Output Device' });
    await user.click(trigger);
    const option = screen.getByRole('option', { name: /Speakers/i });
    await waitFor(() => {
      expect(document.activeElement).toBe(option);
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });

  it('[EM-070][TM-040] forwards trackSubsong to SignalOutputMeter and SpectrumAnalyzer', async () => {
    const cueTrack = makeTrack({
      path: 'C:\\Music\\CueAlbum.flac',
      subsong: 3,
      title: 'Subsong 3',
    });
    const { rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ track: cueTrack })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    await screen.findByText('Bit-Perfect');
    expect(childPropsSpy.outputMeter?.trackSubsong).toBe(3);

    rerender(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="spectrum"
        onTabChange={vi.fn()}
        playback={makePlayback({ track: cueTrack })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );
    await waitFor(() => {
      expect(childPropsSpy.spectrumAnalyzer?.trackSubsong).toBe(3);
    });
  });

  it('[TM-033] discards stale out-of-order refresh snapshot so DR14 never reverts to DR8', async () => {
    const d1Dr = createDeferred<{ success: true; result: string }>();
    const d2Dr = createDeferred<{ success: true; result: string }>();

    fbMock.titleformat.eval
      .mockImplementationOnce(() => d1Dr.promise)
      .mockImplementationOnce(() => d2Dr.promise);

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

    // Wait for initial call to register d1, then trigger overlapping refresh via external event for d2
    await waitFor(() => {
      expect(fbMock.titleformat.eval).toHaveBeenCalledTimes(1);
    });
    act(() => {
      fbMock.emit('audio:dspPresetChanged');
    });
    await waitFor(() => {
      expect(fbMock.titleformat.eval).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      d2Dr.resolve({ success: true, result: '14' });
    });
    expect(await screen.findByText('DR14')).toBeInTheDocument();

    await act(async () => {
      d1Dr.resolve({ success: true, result: '8' });
    });
    expect(screen.getByText('DR14')).toBeInTheDocument();
    expect(screen.queryByText('DR8')).not.toBeInTheDocument();
  });
});

describe('Bloque 3: classifyAudioDeviceKind, editorial OutputDevicePopover & VolumePopoverContent', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    resetVolumeState();
    clearHostRuntimeCapabilitiesCache();
    clearDiagLog();
    fbMock.isAvailable.mockReturnValue(true);
  });

  afterEach(() => {
    resetVolumeState();
    vi.restoreAllMocks();
  });

  it('classifies all 5 audio device categories with strict precedence and word boundaries', () => {
    // 1. Virtual (highest precedence: group Virtual or virtual/cable/voicemeeter/null)
    expect(classifyAudioDeviceKind('VB-Cable Input', 'System Shared')).toBe('virtual');
    expect(classifyAudioDeviceKind('VBCable Output')).toBe('virtual');
    expect(classifyAudioDeviceKind('VoiceMeeter Aux Input')).toBe('virtual');
    expect(classifyAudioDeviceKind('Null Output', 'Virtual')).toBe('virtual');
    expect(classifyAudioDeviceKind('Silent Sink', 'Virtual')).toBe('virtual');

    // 2. Headphones / Bluetooth (must precede DAC brands like Moondrop and TV brands like Sony/Samsung)
    expect(classifyAudioDeviceKind('Sony WH-1000XM5', 'System Shared')).toBe('headphones');
    expect(classifyAudioDeviceKind('Sony WF-1000XM4', 'System Shared')).toBe('headphones');
    expect(classifyAudioDeviceKind('Samsung Galaxy Buds', 'System Shared')).toBe('headphones');
    expect(classifyAudioDeviceKind('Bluetooth A2DP', 'System Shared')).toBe('headphones');
    expect(classifyAudioDeviceKind('Bose QuietComfort Hands-Free')).toBe('headphones');
    expect(classifyAudioDeviceKind('AirPods Pro')).toBe('headphones');
    expect(classifyAudioDeviceKind('Moondrop Blessing IEM')).toBe('headphones');

    // 3. DAC / USB / ASIO / S/PDIF (must NEVER match WASAPI)
    expect(classifyAudioDeviceKind('FiiO K7 USB Audio', 'WASAPI Exclusive')).toBe('dac');
    expect(classifyAudioDeviceKind('HiBy FC4', 'WASAPI Exclusive')).toBe('dac');
    expect(classifyAudioDeviceKind('iFi ZEN DAC')).toBe('dac');
    expect(classifyAudioDeviceKind('Topping E30 II', 'Direct · Bit-Perfect')).toBe('dac');
    expect(classifyAudioDeviceKind('Schiit Modi Optical')).toBe('dac');
    expect(classifyAudioDeviceKind('Realtek Digital Output (S/PDIF)')).toBe('dac');
    expect(classifyAudioDeviceKind('Focusrite USB Audio', 'ASIO')).toBe('dac');

    // 4. TV / Monitor / HDMI / DisplayPort
    expect(classifyAudioDeviceKind('LG OLED HDMI', 'System Shared')).toBe('tv');
    expect(classifyAudioDeviceKind('Samsung Monitor (DisplayPort)')).toBe('tv');
    expect(classifyAudioDeviceKind('NVIDIA High Definition Audio (DP)')).toBe('tv');
    expect(classifyAudioDeviceKind('AMD High Definition Audio')).toBe('tv');

    // 5. Speakers / Fallback (including WASAPI Exclusive speakers & word-boundary guards)
    expect(classifyAudioDeviceKind('Speakers (WASAPI Exclusive)', 'WASAPI Exclusive')).toBe(
      'speaker',
    );
    expect(classifyAudioDeviceKind('Primary Sound Driver', 'System Shared')).toBe('speaker');
    expect(classifyAudioDeviceKind('Speakers', 'Realtek(R) Audio')).toBe('speaker');
    expect(classifyAudioDeviceKind('Capable Studio Monitors', 'System Shared')).toBe('speaker');
    expect(classifyAudioDeviceKind('A2DP Generic', '')).toBe('headphones');
  });

  it('renders editorial OutputDevicePopover without subtitle, without repeated Exclusive row tags, and with coherent geometric device icons', async () => {
    const user = userEvent.setup();
    const output = makeOutput({
      currentOutputModule: 'WASAPI (exclusive)',
      currentDeviceName: 'FiiO K7 USB Audio',
      currentOutputName: 'FiiO K7 USB Audio',
      devices: [
        {
          id: 'asio:1',
          outputId: 'asio',
          deviceId: '1',
          name: 'ASIO : Topping E30 II',
          isCurrent: false,
        },
        {
          id: 'excl:1',
          outputId: 'excl',
          deviceId: '1',
          name: 'FiiO K7 USB Audio [exclusive]',
          isCurrent: true,
        },
        {
          id: 'excl:2',
          outputId: 'excl',
          deviceId: '2',
          name: 'Speakers (Realtek(R) Audio) [exclusive]',
          isCurrent: false,
        },
        {
          id: 'shared:1',
          outputId: 'shared',
          deviceId: '1',
          name: 'Sony WH-1000XM5 (Bluetooth A2DP)',
          isCurrent: false,
        },
        {
          id: 'shared:2',
          outputId: 'shared',
          deviceId: '2',
          name: 'LG OLED HDMI (NVIDIA High Definition Audio)',
          isCurrent: false,
        },
        {
          id: 'shared:3',
          outputId: 'shared',
          deviceId: '3',
          name: 'VB-Cable Input',
          isCurrent: false,
        },
      ],
    });

    const refreshOutputDevices = vi.fn(async () => {});
    const { container } = render(
      <OutputDevicePopover
        variant="now-playing"
        outputState={output}
        refreshOutputDevices={refreshOutputDevices}
        selectOutputDevice={vi.fn(async () => true)}
      />,
    );

    // Now Playing trigger reflects exclusive mode with crisp monochrome dot
    const trigger = screen.getByRole('button', { name: 'Audio Output Device' });
    expect(trigger.classList.contains('is-exclusive')).toBe(true);
    expect(trigger.querySelector('.exclusive-dot')).toHaveAttribute('aria-hidden', 'true');

    await user.click(trigger);

    // Compact Bloque 15 header: no visible "Audio Output" title row; accessible aria-label on dialog;
    // inline Refresh sits as right sibling of role="tablist" with 0 nested <button> elements
    const dialog = screen.getByRole('dialog', { name: 'Audio Output' });
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByText('Audio Output')).toBeNull();
    expect(container.querySelector('.output-popover-title')).toBeNull();
    expect(container.querySelector('.output-popover-sub')).toBeNull();
    expect(container.querySelectorAll('button button')).toHaveLength(0);

    const headerRow = container.querySelector('.audio-output-header')!;
    expect(headerRow).not.toBeNull();
    const tablist = screen.getByRole('tablist', { name: 'Output mode' });
    const refreshBtn = screen.getByRole('button', { name: 'Refresh audio devices' });
    expect(refreshBtn).toBeInTheDocument();
    expect(headerRow.contains(tablist)).toBe(true);
    expect(headerRow.contains(refreshBtn)).toBe(true);
    expect(tablist.contains(refreshBtn)).toBe(false);
    expect(tablist.nextElementSibling).toBe(refreshBtn);
    const refreshSvg = refreshBtn.querySelector('svg')!;
    expect(refreshSvg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(refreshSvg).toHaveAttribute('stroke-width', '1.8');
    expect(refreshSvg).toHaveAttribute('aria-hidden', 'true');

    const initialRefreshCalls = refreshOutputDevices.mock.calls.length;
    await user.click(refreshBtn);
    await waitFor(() => {
      expect(refreshOutputDevices.mock.calls.length).toBeGreaterThan(initialRefreshCalls);
    });
    expect(screen.getByRole('button', { name: /Output Preferences/i })).toBeInTheDocument();

    // Mode tabs replace redundant stacked list; Virtual tab omitted when no virtual/null group exists
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Exclusive', 'Shared']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');

    // Exclusive mode note consolidated once; rows under Exclusive do NOT repeat "Exclusive"
    expect(screen.getByText('Direct hardware path · Bit-Perfect')).toBeInTheDocument();
    const listbox = screen.getByRole('listbox', { name: 'Available output devices' });
    expect(within(listbox).queryAllByText('Exclusive')).toHaveLength(0);

    // Direct · Bit-Perfect still shows ASIO tag
    const asioRow = within(listbox).getByRole('option', { name: /Topping E30 II/i });
    expect(within(asioRow).getByText('ASIO')).toBeInTheDocument();

    // Exclusive tab device icons & unified SVG geometry (viewBox 0 0 24 24, strokeWidth 1.8, aria-hidden)
    const exclIconKinds = Array.from(container.querySelectorAll('.output-device-icon')).map((el) =>
      el.getAttribute('data-device-kind'),
    );
    expect(exclIconKinds).toEqual(['dac', 'dac', 'speaker']);
    const exclSvgs = Array.from(container.querySelectorAll('.output-device-icon svg'));
    expect(exclSvgs.length).toBe(3);

    // Switch to Shared tab: verifies non-duplicated Shared devices & icons
    await user.click(tabs[1]);
    expect(screen.queryByText('Direct hardware path · Bit-Perfect')).toBeNull();
    const sharedIconKinds = Array.from(container.querySelectorAll('.output-device-icon')).map(
      (el) => el.getAttribute('data-device-kind'),
    );
    expect(sharedIconKinds).toEqual(['headphones', 'tv', 'virtual']);
    const sharedSvgs = Array.from(container.querySelectorAll('.output-device-icon svg'));
    expect(sharedSvgs.length).toBe(3);

    [...exclSvgs, ...sharedSvgs].forEach((svg) => {
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('stroke-width')).toBe('1.8');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
    });
  });

  it('partitions output devices exhaustively with fallback of unknown groups to Shared and conditional Virtual tab', () => {
    const baseDevice = (id: string, name: string, isCurrent: boolean) => ({
      device: { id, outputId: id, deviceId: '1', name, isCurrent },
      backend: 'shared' as const,
      isExclusive: false,
      isNull: false,
      iconKind: 'speaker' as const,
      primaryLabel: name,
      secondaryLabel: '',
      modeTag: '',
      moduleName: null,
      deviceName: name,
      entryCapabilities: null,
    });

    // Without virtual group: Virtual tab omitted; active unexpected group falls back to Shared
    const unexpectedGroup = {
      id: 'experimental-output' as unknown as OutputDeviceGroup['id'],
      label: 'Experimental',
      items: [baseDevice('exp:1', 'Mystery Endpoint', true)],
    };
    const withoutVirtual = groupOutputDevicesByMode([
      {
        id: 'wasapi-exclusive',
        label: 'WASAPI Exclusive',
        items: [{ ...baseDevice('excl:1', 'DAC', false), isExclusive: true }],
      },
      {
        id: 'shared',
        label: 'System Shared',
        items: [baseDevice('shared:1', 'Speakers', false)],
      },
      unexpectedGroup,
    ]);
    expect(withoutVirtual.tabs.map((t) => t.id)).toEqual(['exclusive', 'shared']);
    expect(withoutVirtual.shared.map((e) => e.item.primaryLabel)).toEqual([
      'Speakers',
      'Mystery Endpoint',
    ]);
    expect(withoutVirtual.initialTab).toBe('shared');
    expect(withoutVirtual.activeTab).toBe('shared');

    // With virtual group: Virtual tab exposed
    const withVirtual = groupOutputDevicesByMode([
      {
        id: 'virtual',
        label: 'Virtual',
        items: [{ ...baseDevice('null:1', 'Null Output', true), isNull: true, backend: 'null' }],
      },
    ]);
    expect(withVirtual.tabs.map((t) => t.id)).toEqual(['exclusive', 'shared', 'virtual']);
    expect(withVirtual.initialTab).toBe('virtual');
  });

  it('re-syncs active mode tab on reopen after external output changes while honoring manual tab selection', async () => {
    const user = userEvent.setup();
    const selectOutputDevice = vi.fn(async () => true);

    const makeDevices = (active: 'excl' | 'shared') => [
      {
        id: 'excl:1',
        outputId: 'excl',
        deviceId: '1',
        name: 'FiiO K7 USB Audio [exclusive]',
        isCurrent: active === 'excl',
      },
      {
        id: 'shared:1',
        outputId: 'shared',
        deviceId: '1',
        name: 'Sony WH-1000XM5 (Bluetooth A2DP)',
        isCurrent: active === 'shared',
      },
    ];

    let externalSwitch: ((mode: 'excl' | 'shared') => void) | null = null;
    const Harness = () => {
      const [active, setActive] = useState<'excl' | 'shared'>('excl');
      const [open, setOpen] = useState(false);
      externalSwitch = setActive;
      return (
        <OutputDevicePopover
          variant="bar"
          isOpen={open}
          onOpenChange={setOpen}
          outputState={makeOutput({
            currentOutputModule: active === 'excl' ? 'WASAPI (exclusive)' : 'WASAPI (shared)',
            currentDeviceName: active === 'excl' ? 'FiiO K7 USB Audio' : 'Sony WH-1000XM5',
            devices: makeDevices(active),
          })}
          refreshOutputDevices={vi.fn(async () => {})}
          selectOutputDevice={selectOutputDevice}
        />
      );
    };

    render(<Harness />);

    // 1) Open -> auto-selects Exclusive
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    expect(screen.getByRole('tab', { name: 'Exclusive' })).toHaveAttribute('aria-selected', 'true');

    // 2) Keyboard navigation ArrowRight -> Shared; ArrowLeft -> Exclusive -> ArrowRight -> Shared
    const exclTab = screen.getByRole('tab', { name: 'Exclusive' });
    exclTab.focus();
    fireEvent.keyDown(exclTab, { key: 'ArrowRight' });
    const sharedTab = screen.getByRole('tab', { name: 'Shared' });
    expect(sharedTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(sharedTab);
    fireEvent.keyDown(sharedTab, { key: 'ArrowLeft' });
    expect(exclTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(exclTab);
    fireEvent.keyDown(exclTab, { key: 'ArrowRight' });
    expect(sharedTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(sharedTab);

    // 3) While open, external update must NOT clobber user's manual tab selection
    act(() => {
      externalSwitch?.('shared');
    });
    act(() => {
      externalSwitch?.('excl');
    });
    expect(screen.getByRole('tab', { name: 'Shared' })).toHaveAttribute('aria-selected', 'true');

    // 4) Clicking an option in the manually chosen Shared tab picks that device
    await user.click(screen.getByRole('option', { name: /Sony WH-1000XM5/i }));
    expect(selectOutputDevice).toHaveBeenCalledWith('shared', '1');

    // 5) Popover closed -> external switch to Shared while mounted -> reopen syncs to Shared!
    act(() => {
      externalSwitch?.('shared');
    });
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    expect(screen.getByRole('tab', { name: 'Shared' })).toHaveAttribute('aria-selected', 'true');

    // 6) Close -> external switch back to Exclusive -> reopen syncs back to Exclusive!
    fireEvent.keyDown(window, { key: 'Escape' });
    act(() => {
      externalSwitch?.('excl');
    });
    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    expect(screen.getByRole('tab', { name: 'Exclusive' })).toHaveAttribute('aria-selected', 'true');
  });

  it('handles lists without exclusive devices and exposes Virtual tab when Null Output exists', async () => {
    const user = userEvent.setup();
    render(
      <OutputDevicePopover
        variant="bar"
        outputState={makeOutput({
          currentOutputModule: 'WASAPI (shared)',
          currentDeviceName: 'Desk Speakers',
          devices: [
            {
              id: 'shared:1',
              outputId: 'shared',
              deviceId: '1',
              name: 'Desk Speakers',
              isCurrent: true,
            },
            {
              id: 'null:1',
              outputId: 'null',
              deviceId: '1',
              name: 'Null Output',
              isCurrent: false,
            },
          ],
        })}
        refreshOutputDevices={vi.fn(async () => {})}
        selectOutputDevice={vi.fn(async () => true)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Audio Output Device' }));
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Exclusive', 'Shared', 'Virtual']);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');

    // Empty Exclusive tab shows sober empty state
    await user.click(tabs[0]);
    expect(screen.getByText('No exclusive output devices reported')).toBeInTheDocument();

    // Virtual tab displays Null Output
    await user.click(tabs[2]);
    expect(screen.getByRole('option', { name: /Null Output/i })).toBeInTheDocument();
  });

  it('preserves mute button, ARIA slider, and clean unity gain 0.00 dB readout without bitperfect-dot in VolumePopoverContent', async () => {
    const user = userEvent.setup();
    const toggleMute = vi.fn(async () => {});
    const setVolume = vi.fn(async () => {});
    const setBitPerfectVolume = vi.fn(async () => true);

    const player: PlaybackHookResult = {
      playback: makePlayback(),
      coverUrl: null,
      palette: DEFAULT_PALETTE,
      outputState: makeOutput(),
      togglePlayPause: vi.fn(async () => {}),
      nextTrack: vi.fn(async () => {}),
      prevTrack: vi.fn(async () => {}),
      stopPlayback: vi.fn(async () => {}),
      seekTo: vi.fn(async () => {}),
      setVolume,
      setBitPerfectVolume,
      toggleMute,
      toggleShuffle: vi.fn(async () => {}),
      cycleRepeat: vi.fn(async () => {}),
      setPlaybackOrder: vi.fn(async () => true),
      toggleStopAfterCurrent: vi.fn(async () => ({ ok: true as const, enabled: false })),
      refreshOutputDevices: vi.fn(async () => {}),
      selectOutputDevice: vi.fn(async () => true),
      setOutputBufferMs: vi.fn(async () => true),
    };

    syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });

    const { container, rerender } = render(
      <VolumePopoverContent
        player={player}
        popoverClassName="np-vol-popover"
        muteBtnClassName="np-vol-icon"
        sliderClassName="np-vol-slider"
        pillAttenuatedClass="is-attenuated"
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Volume control' })).toBeInTheDocument();
    expect(container.querySelector('.bitperfect-dot')).toBeNull();
    expect(screen.getByText('0.00 dB')).toBeInTheDocument();

    // Interactive mute button preserved
    const muteBtn = screen.getByRole('button', { name: 'Mute' });
    await user.click(muteBtn);
    expect(toggleMute).toHaveBeenCalledTimes(1);

    // ARIA slider preserved & keyboard accessible
    const slider = screen.getByRole('slider', { name: 'Volume' });
    expect(slider).toHaveAttribute('aria-valuenow', '100');
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(setVolume).toHaveBeenCalledWith(99);

    // Attenuated state shows dB value and clicking restores 0.00 dB
    act(() => {
      syncVolumeState({ volume: 74, volumeDb: -6.5, isMuted: false });
    });
    rerender(
      <VolumePopoverContent
        player={player}
        popoverClassName="np-vol-popover"
        muteBtnClassName="np-vol-icon"
        sliderClassName="np-vol-slider"
        pillAttenuatedClass="is-attenuated"
      />,
    );
    const dbBtn = screen.getByRole('button', { name: '-6.5 dB' });
    await user.click(dbBtn);
    expect(setBitPerfectVolume).toHaveBeenCalledTimes(1);
  });

  it('derives Swiss DAC schematic with 5-node horizontal bus (SRC -> OUT), 3-column tech strip fallbacks, 01–06 grid without duplication, and extra-stage fallback across idle, Bit-Perfect, enhanced, OS mixer, bit-truncated, lossy, and DSD states', () => {
    // 1) Idle / stopped -> 5 idle bus nodes, 4 idle links, zero dashed links, empty grid, no hardware
    const idleLayout = deriveSignalSchematic(null);
    expect(idleLayout.state).toBe('idle');
    expect(idleLayout.isBitPerfect).toBe(false);
    expect(idleLayout.grid).toHaveLength(0);
    expect(idleLayout.hardware).toBeNull();
    expect(idleLayout.busNodes).toHaveLength(5);
    expect(idleLayout.busNodes.every((n) => n.state === 'idle' && n.glyph === '·')).toBe(true);
    expect(idleLayout.busLinks).toHaveLength(4);
    expect(idleLayout.busLinks.every((l) => l.state === 'idle' && !l.dashed)).toBe(true);
    expect(idleLayout.busSummary).toBe('Signal chain: Idle');

    const idleSpecs = deriveDacTechSpecs(
      makePlayback({ state: 'stopped', track: null, tech: null }),
    );
    expect(idleSpecs).toEqual([
      { key: 'bitrate', label: 'Bitrate', value: '—', isFallback: true },
      { key: 'nyquist', label: 'Nyquist', value: '—', isFallback: true },
      { key: 'channels', label: 'Channels', value: '—', isFallback: true },
    ]);

    const stoppedReport = buildSignalPathReport(
      makePlayback({ state: 'stopped', track: null, tech: null }),
      makeOutput(),
    );
    const stoppedSchematic = deriveSignalSchematic(stoppedReport);
    expect(stoppedSchematic.state).toBe('idle');
    expect(stoppedSchematic.hardware).toBeNull();
    expect(stoppedSchematic.grid).toHaveLength(0);

    // 2) Bit-Perfect: 6 grid modules 01–06, SRC/VOL intact (●), RG/DSP bypassed (·), terminal OUT intact (◉), zero duplication with 01 SOURCE
    const bpPlayback = makePlayback({
      track: makeTrack({ sampleRate: 48000, bitrate: 1783, channels: 2, codec: 'FLAC' }),
      tech: {
        codec: 'FLAC',
        bitDepth: 24,
        sampleRate: 48000,
        bitrate: 1783,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    });
    const bpSpecs = deriveDacTechSpecs(bpPlayback);
    expect(bpSpecs).toEqual([
      { key: 'bitrate', label: 'Bitrate', value: '1783 kbps', isFallback: false },
      { key: 'nyquist', label: 'Nyquist', value: '24.0 kHz', isFallback: false },
      { key: 'channels', label: 'Channels', value: 'Stereo', isFallback: false },
    ]);

    const bpReport = buildSignalPathReport(bpPlayback, makeOutput());
    expect(bpReport.verdict).toBe('bit-perfect');
    const bp = deriveSignalSchematic(bpReport);
    expect(bp.state).toBe('active');
    expect(bp.isBitPerfect).toBe(true);
    expect(bp.decoder?.id).toBe('decoder');
    expect(bp.grid.map((m) => `${m.index}:${m.key}`)).toEqual([
      '01:source',
      '02:engine',
      '03:replayGain',
      '04:dsp',
      '05:volume',
      '06:bitDepth',
    ]);
    expect(bp.extraStages).toHaveLength(0);
    // 01 SOURCE never repeats Stereo, 1783 kbps, or 24.0 kHz from the DAC tech strip
    const srcMod = bp.grid.find((m) => m.key === 'source')!;
    expect(srcMod.detail).toBe('Native PCM');
    expect(srcMod.detail).not.toContain('Stereo');
    expect(srcMod.detail).not.toContain('1783');
    expect(bp.grid.find((m) => m.key === 'replayGain')?.isBypassed).toBe(true);
    expect(bp.grid.find((m) => m.key === 'replayGain')?.detail).toBe('');
    expect(bp.grid.find((m) => m.key === 'dsp')?.isBypassed).toBe(true);
    expect(bp.grid.find((m) => m.key === 'dsp')?.detail).toBe('');
    expect(bp.outputIsBreakPoint).toBe(false);
    expect(bp.busNodes.map((n) => `${n.label}:${n.state}:${n.glyph}`)).toEqual([
      'SRC:intact:●',
      'RG:bypass:·',
      'DSP:bypass:·',
      'VOL:intact:●',
      'OUT:intact:◉',
    ]);
    expect(bp.busLinks.every((l) => !l.dashed)).toBe(true);
    expect(bp.busSummary).toBe(
      'Signal chain: Source intact, ReplayGain bypassed, DSP bypassed, Volume intact, Output intact',
    );

    // 3) Active RG + DSP + attenuated Volume lights up RG, DSP, and VOL nodes with ◈
    const enhReport = buildSignalPathReport(
      makePlayback({ volume: 75, volumeDb: -6 }),
      makeOutput(),
      {
        dsps: [{ index: 0, guid: '{eq}', name: 'Parametric EQ' }],
        dspPreset: 'Studio',
        rgSourceMode: 'album',
        rgProcMode: 'gain_and_peak',
        rgPreampWith: 0,
        rgPreampWithout: 0,
        rgTrackInfo: {
          path: 'C:\\Music\\Test\\01 Track.flac',
          success: true,
          hasReplayGain: true,
          albumGainRaw: -4.2,
          trackPeakRaw: 0.9,
        },
        dynamicRange: 'DR12',
      },
      { volume: 75, volumeDb: -6, isMuted: false },
    );
    const enh = deriveSignalSchematic(enhReport);
    expect(enh.grid.find((m) => m.key === 'source')?.detail).toBe('Native PCM');
    expect(deriveDacTechSpecs(makePlayback({ volume: 75, volumeDb: -6 }), enhReport)[2]).toEqual({
      key: 'dynamic',
      label: 'Dynamic',
      value: 'DR12',
      isFallback: false,
    });
    expect(enh.busNodes.find((n) => n.key === 'rg')).toMatchObject({ state: 'active', glyph: '◈' });
    expect(enh.busNodes.find((n) => n.key === 'dsp')).toMatchObject({
      state: 'active',
      glyph: '◈',
    });
    expect(enh.busNodes.find((n) => n.key === 'vol')).toMatchObject({
      state: 'active',
      glyph: '◈',
    });
    expect(enh.grid.find((m) => m.key === 'volume')?.action).toBe('lock-volume');
    expect(enh.processingTone).toBe('enhanced');

    // 4) Windows Shared Mixer breaks Bit-Perfect at VOL -> OUT with warn ○ and static dashed link
    const sharedReport = buildSignalPathReport(
      makePlayback(),
      makeOutput({
        currentOutputModule: 'Default',
        currentOutputName: 'Default',
        currentDeviceName: 'Speakers (Realtek Audio)',
      }),
    );
    const shared = deriveSignalSchematic(sharedReport);
    expect(shared.outputIsBreakPoint).toBe(true);
    expect(shared.hardwareTone).toBe('warn');
    expect(shared.busNodes.find((n) => n.key === 'out')).toMatchObject({
      state: 'warn',
      glyph: '○',
    });
    const volToOut = shared.busLinks.find((l) => l.from === 'vol' && l.to === 'out');
    expect(volToOut).toEqual({ from: 'vol', to: 'out', state: 'warn', dashed: true });

    // 5) Bit-depth truncation also triggers warn ○ on OUT and static dashed VOL -> OUT link
    const truncReport = buildSignalPathReport(
      makePlayback({
        tech: {
          codec: 'FLAC',
          bitDepth: 24,
          sampleRate: 96000,
          bitrate: 2900,
          channels: 2,
          encoding: 'lossless',
          profile: '',
        },
      }),
      makeOutput({ bitDepth: 16 }),
    );
    const trunc = deriveSignalSchematic(truncReport);
    expect(trunc.busNodes.find((n) => n.key === 'out')).toMatchObject({
      state: 'warn',
      glyph: '○',
    });
    expect(trunc.busLinks.find((l) => l.from === 'vol' && l.to === 'out')?.dashed).toBe(true);

    // 6) Lossy source starts bypassed/muted and falls back explicitly to '—' for missing tech fields
    const lossyPlayback = makePlayback({
      track: makeTrack({ codec: 'MP3', bitrate: 0, sampleRate: 44100, channels: 0 }),
      tech: {
        codec: 'MP3',
        bitDepth: 0,
        sampleRate: 44100,
        bitrate: 0,
        channels: 0,
        encoding: 'lossy',
        profile: '',
      },
    });
    expect(deriveDacTechSpecs(lossyPlayback)).toEqual([
      { key: 'bitrate', label: 'Bitrate', value: '—', isFallback: true },
      { key: 'nyquist', label: 'Nyquist', value: '22.05 kHz', isFallback: false },
      { key: 'channels', label: 'Channels', value: '—', isFallback: true },
    ]);
    const lossyReport = buildSignalPathReport(lossyPlayback, makeOutput());
    const lossy = deriveSignalSchematic(lossyReport);
    expect(lossy.sourceTone).toBe('muted');
    expect(lossy.grid.find((m) => m.key === 'source')?.detail).toBe('Compressed');
    expect(lossy.busNodes.find((n) => n.key === 'src')).toMatchObject({
      state: 'bypass',
      glyph: '·',
    });

    // 7) DSD track replaces PCM Nyquist with valid DSD Tier (never fake Nyquist) and falls back to '—' if missing
    const dsdPlayback = makePlayback({
      track: makeTrack({ codec: 'DSF', sampleRate: 2822400, bitrate: 5644, channels: 2 }),
      tech: {
        codec: 'DSF',
        bitDepth: 1,
        sampleRate: 2822400,
        bitrate: 5644,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    });
    expect(deriveDacTechSpecs(dsdPlayback)).toEqual([
      { key: 'bitrate', label: 'Bitrate', value: '5644 kbps', isFallback: false },
      { key: 'nyquist', label: 'DSD Tier', value: 'DSD64', isFallback: false },
      { key: 'channels', label: 'Channels', value: 'Stereo', isFallback: false },
    ]);
    const dsdMissingPlayback = makePlayback({
      track: makeTrack({ codec: 'DSF', sampleRate: 0, bitrate: 0, channels: 0 }),
      tech: {
        codec: 'DSF',
        bitDepth: 1,
        sampleRate: 0,
        bitrate: 0,
        channels: 0,
        encoding: 'lossless',
        profile: '',
      },
    });
    expect(deriveDacTechSpecs(dsdMissingPlayback)).toEqual([
      { key: 'bitrate', label: 'Bitrate', value: '—', isFallback: true },
      { key: 'nyquist', label: 'DSD Tier', value: '—', isFallback: true },
      { key: 'channels', label: 'Channels', value: '—', isFallback: true },
    ]);
    const dsdReport = buildSignalPathReport(dsdPlayback, makeOutput());
    const dsdSchematic = deriveSignalSchematic(dsdReport);
    expect(dsdSchematic.grid.find((m) => m.key === 'source')?.detail).toBe('Direct Stream');

    // 8) Fallback preserves unexpected extra stages outside 01–07
    const customReport = {
      ...bpReport,
      stages: [
        ...bpReport.stages,
        {
          id: 'room-correction',
          icon: 'dsp' as const,
          label: 'Room Correction',
          subtitle: 'Dirac Live 2.0',
          badge: 'Active',
          tone: 'enhanced' as const,
          target: 'engine' as const,
        },
      ],
    };
    const withExtra = deriveSignalSchematic(customReport);
    expect(withExtra.extraStages).toHaveLength(1);
    expect(withExtra.extraStages[0].id).toBe('room-correction');
    expect(withExtra.processingTone).toBe('enhanced');
  });

  it('renders expanded DAC Display with 3-column tech strip (Idle/lossy/DSD/384 kHz), 5-node horizontal bus, unified 07 OUTPUT <button> without 08 HARDWARE, zero nested buttons, and 08+ extra stage fallback', async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(
      <AudioConsole
        isOpen
        variant="docked"
        activeTab="signal"
        onTabChange={vi.fn()}
        playback={makePlayback({ state: 'stopped', track: null, tech: null })}
        outputState={makeOutput()}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
      />,
    );

    expect(await screen.findByText('No Active Stream')).toBeInTheDocument();
    const idlePane = container.querySelector('.signal-pane')!;
    expect(idlePane).toHaveAttribute('data-bus-state', 'idle');
    expect(container.querySelector('.signal-rate-value')?.textContent).toBe('—');
    expect(container.querySelectorAll('.signal-spine')).toHaveLength(0);
    expect(container.querySelectorAll('.signal-grid-cell')).toHaveLength(0);
    expect(container.querySelector('.signal-row-hardware')).toBeNull();
    // 3-column DAC tech strip renders aligned '—' fallbacks in Idle (zero undefined)
    const idleMetrics = container.querySelectorAll('.signal-dac-metric');
    expect(idleMetrics).toHaveLength(3);
    expect(
      Array.from(idleMetrics).map(
        (m) =>
          `${m.querySelector('.signal-dac-metric-label')?.textContent}:${m.querySelector('.signal-dac-metric-value')?.textContent}`,
      ),
    ).toEqual(['Bitrate:—', 'Nyquist:—', 'Channels:—']);
    expect(container.textContent).not.toContain('undefined');

    const idleBus = container.querySelector('.signal-bus')!;
    expect(idleBus).toHaveAttribute('role', 'group');
    expect(idleBus).toHaveAttribute('aria-label', 'Signal chain: Idle');
    expect(idleBus.querySelectorAll('.signal-bus-node')).toHaveLength(5);
    expect(idleBus.querySelectorAll('.signal-bus-link')).toHaveLength(4);
    expect(idleBus.querySelectorAll('.signal-bus-link.is-dashed')).toHaveLength(0);

    // Switch to active Windows Shared Mixer + Hi-Res 176.4 kHz / 9216 kbps + 64-bit host
    fbMock.config.getVersionInfo.mockResolvedValue({
      success: true,
      version: '2.24.3',
      foobar2000: 'foobar2000 v2.24.3',
      versionFull: 'foobar2000 v2.24.3 x64',
      is64bit: true,
      isPortable: true,
    });
    fbMock.config.getOutputConfig.mockResolvedValue({
      success: true,
      outputId: '{wasapi-shared}',
      deviceId: '{spk-1}',
      outputName: 'Default',
      deviceName: 'Topping E30 II',
      bitDepth: 24,
      bufferLength: 1000,
      useDither: false,
      useFades: false,
    });

    const onOpenOutputDevice = vi.fn();
    const hiResPlayback = makePlayback({
      track: makeTrack({ sampleRate: 176400, bitrate: 9216, codec: 'FLAC', channels: 2 }),
      tech: {
        codec: 'FLAC',
        bitDepth: 24,
        sampleRate: 176400,
        bitrate: 9216,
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
        playback={hiResPlayback}
        outputState={makeOutput({
          currentOutputModule: 'Default',
          currentOutputName: 'Default',
          currentDeviceName: 'Topping E30 II',
        })}
        onClose={vi.fn()}
        onLockBitPerfectVolume={vi.fn(async () => true)}
        onOpenOutputDevice={onOpenOutputDevice}
      />,
    );

    expect(await screen.findByText('OS Mixer Active')).toBeInTheDocument();
    expect(container.querySelector('.signal-pane')).toHaveAttribute('data-bus-state', 'active');
    expect(container.querySelector('.signal-verdict-dot')).toHaveClass('is-hollow', 'is-warn');
    expect(container.querySelector('.signal-rate-value')?.textContent).toBe('176.4');
    expect(container.querySelector('.signal-rate-unit')?.textContent).toBe('kHz');
    expect(container.querySelector('.signal-format-spec')?.textContent).toBe('24-bit · FLAC');
    expect(
      container.querySelector('[data-dac-metric="bitrate"] .signal-dac-metric-value')?.textContent,
    ).toBe('9216 kbps');
    expect(
      container.querySelector('[data-dac-metric="nyquist"] .signal-dac-metric-value')?.textContent,
    ).toBe('88.2 kHz');
    expect(
      container.querySelector('[data-dac-metric="channels"] .signal-dac-metric-value')?.textContent,
    ).toBe('Stereo');

    // 5-node Horizontal bus: all glyphs & connectors aria-hidden="true", single accessible summary, VOL->OUT dashed warn
    const activeBus = container.querySelector('.signal-bus')!;
    expect(activeBus).toHaveAttribute('role', 'group');
    expect(activeBus.getAttribute('aria-label')).toMatch(/Signal chain:.*Output warning$/);
    const busGlyphs = activeBus.querySelectorAll('.signal-bus-glyph');
    expect(busGlyphs).toHaveLength(5);
    busGlyphs.forEach((g) => expect(g).toHaveAttribute('aria-hidden', 'true'));
    const busLinks = activeBus.querySelectorAll('.signal-bus-link');
    expect(busLinks).toHaveLength(4);
    busLinks.forEach((l) => expect(l).toHaveAttribute('aria-hidden', 'true'));
    expect(activeBus.querySelector('[data-bus-link="vol-out"]')).toHaveClass(
      'is-warn',
      'is-dashed',
    );
    expect(activeBus.querySelector('[data-bus-node="dac"]')).toBeNull();

    // Zero vertical sticks; Swiss 2x3 grid 01–06 + unified full-width 07 OUTPUT (08 HARDWARE eliminated)
    expect(container.querySelectorAll('.signal-spine')).toHaveLength(0);
    const gridCells = container.querySelectorAll('.signal-grid-cell');
    expect(gridCells).toHaveLength(6);
    expect(container.querySelector('.signal-row-hardware')).toBeNull();
    expect(container.textContent).not.toContain('Hardware');

    // Redundant subtitles eliminated
    expect(container.textContent).not.toContain('Source · FLAC');
    expect(container.textContent).not.toContain('Disabled · No gain scaling');
    expect(container.textContent).not.toContain('No active processors');
    expect(container.textContent).not.toContain('Direct hardware endpoint');

    const rgCell = container.querySelector('[data-grid-key="replayGain"]')!;
    expect(rgCell).toHaveAttribute('data-bypassed', 'true');

    // Unified 07 OUTPUT renders as a single accessible <button> with bare hardware SVG + device name + transport detail + mode badge
    const outputRow = container.querySelector('[data-stage-id="output"]') as HTMLButtonElement;
    expect(outputRow).not.toBeNull();
    expect(outputRow.tagName).toBe('BUTTON');
    expect(outputRow).toHaveAttribute('data-breakpoint', 'true');
    expect(outputRow).toHaveAttribute('data-bus-tone', 'warn');
    expect(outputRow.textContent).toContain('07');
    expect(outputRow.textContent).toContain('Topping E30 II');
    expect(outputRow.textContent).toContain('Windows Shared Mixer');
    expect(outputRow.textContent).toContain('Shared');
    expect(container.querySelectorAll('button button')).toHaveLength(0);

    // Click and keyboard activation (Enter & Space) on unified 07 OUTPUT <button>
    await user.click(outputRow);
    expect(onOpenOutputDevice).toHaveBeenCalledTimes(1);
    outputRow.focus();
    await user.keyboard('{Enter}');
    expect(onOpenOutputDevice).toHaveBeenCalledTimes(2);
    await user.keyboard(' ');
    expect(onOpenOutputDevice).toHaveBeenCalledTimes(3);

    // Hardware SVG obeys 24x24, strokeWidth=1.8, aria-hidden="true"
    const hwSvg = container.querySelector('.signal-hardware-icon svg')!;
    expect(hwSvg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(hwSvg).toHaveAttribute('stroke-width', '1.8');
    expect(hwSvg).toHaveAttribute('aria-hidden', 'true');

    // Direct render of SignalPathTab with 384 kHz, WASAPI Exclusive, Lock 0 dB in 05 VOLUME (zero nested buttons), and extra stage 08
    const onOpenEngine = vi.fn();
    const onLockVol = vi.fn(async () => {});
    const playback384 = makePlayback({
      volume: 74,
      volumeDb: -6.5,
      track: makeTrack({ sampleRate: 384000, bitrate: 9216, codec: 'FLAC', channels: 2 }),
      tech: {
        codec: 'FLAC',
        bitDepth: 24,
        sampleRate: 384000,
        bitrate: 9216,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    });
    const baseReport = buildSignalPathReport(
      playback384,
      makeOutput({ bufferLength: 1000 }),
      {
        dsps: [],
        dspPreset: null,
        rgSourceMode: 'none',
        rgProcMode: 'none',
        rgPreampWith: 0,
        rgPreampWithout: 0,
        rgTrackInfo: null,
        dynamicRange: '',
        bufferLength: 1000,
        versionInfo: {
          version: '2.24.3',
          foobar2000: 'foobar2000 v2.24.3',
          versionFull: 'foobar2000 v2.24.3 x64',
          is64bit: true,
          isPortable: true,
          plugin: { name: 'foo_ui_webview2', version: '1.4.2' },
        },
      },
      { volume: 74, volumeDb: -6.5, isMuted: false },
    );
    const reportWithExtra = {
      ...baseReport,
      stages: [
        ...baseReport.stages,
        {
          id: 'crossfeed-custom',
          icon: 'dsp' as const,
          label: 'Custom Crossfeed',
          subtitle: 'Bauer stereophonic',
          badge: 'Active',
          tone: 'enhanced' as const,
          target: 'engine' as const,
        },
      ],
    };
    const { container: extraContainer } = render(
      <SignalPathTab
        report={reportWithExtra}
        playback={playback384}
        outputState={makeOutput({ bufferLength: 1000 })}
        quickTone="enhanced"
        loading={false}
        mutating={false}
        pendingPureSteps={[]}
        onPureBitPerfect={vi.fn()}
        onOpenEngineTab={onOpenEngine}
        onOpenOutputDevice={onOpenOutputDevice}
        onLockVolume={onLockVol}
      />,
    );

    expect(extraContainer.querySelector('.signal-rate-value')?.textContent).toBe('384');
    expect(extraContainer.querySelector('.signal-arch-tag')?.textContent).toBe('64-BIT');
    expect(
      extraContainer.querySelector('[data-dac-metric="nyquist"] .signal-dac-metric-value')
        ?.textContent,
    ).toBe('192.0 kHz');
    expect(extraContainer.querySelector('[data-stage-id="output"]')?.textContent).toContain(
      'WASAPI Exclusive · 1000 ms · OS mixer bypassed',
    );
    expect(extraContainer.querySelector('[data-stage-id="output"]')?.textContent).toContain(
      'Exclusive',
    );

    // 05 VOLUME is strictly a non-button container with Lock 0 dB inside (zero nested buttons)
    const volCell = extraContainer.querySelector('[data-grid-key="volume"]')!;
    expect(volCell.tagName).toBe('DIV');
    expect(volCell.getAttribute('role')).toBeNull();
    expect(extraContainer.querySelectorAll('button button')).toHaveLength(0);
    expect(extraContainer.querySelectorAll('[role="button"] button')).toHaveLength(0);
    fireEvent.click(within(volCell as HTMLElement).getByRole('button', { name: 'Lock 0 dB' }));
    expect(onLockVol).toHaveBeenCalledTimes(1);

    // Extra stage rendered as row 08 (shifted up after absorbing 08 HARDWARE) with click & keyboard support
    const extraRow = extraContainer.querySelector('[data-stage-id="crossfeed-custom"]')!;
    expect(extraRow).not.toBeNull();
    expect(within(extraRow as HTMLElement).getByText('08')).toBeInTheDocument();
    expect(within(extraRow as HTMLElement).getByText('Custom Crossfeed')).toBeInTheDocument();
    fireEvent.click(extraRow);
    expect(onOpenEngine).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(extraRow, { key: 'Enter' });
    expect(onOpenEngine).toHaveBeenCalledTimes(2);

    // DSD and lossy direct renders show explicit '—' fallbacks with zero undefined text
    const dsdPlayback = makePlayback({
      track: makeTrack({ codec: 'DSF', sampleRate: 2822400, bitrate: 5644, channels: 2 }),
      tech: {
        codec: 'DSF',
        bitDepth: 1,
        sampleRate: 2822400,
        bitrate: 5644,
        channels: 2,
        encoding: 'lossless',
        profile: '',
      },
    });
    const dsdReport = buildSignalPathReport(dsdPlayback, makeOutput());
    const { container: dsdContainer } = render(
      <SignalPathTab
        report={dsdReport}
        playback={dsdPlayback}
        outputState={makeOutput()}
        quickTone="bit-perfect"
        loading={false}
        mutating={false}
        pendingPureSteps={[]}
        onPureBitPerfect={vi.fn()}
        onOpenEngineTab={onOpenEngine}
        onLockVolume={onLockVol}
      />,
    );
    expect(dsdContainer.querySelector('.signal-format-spec')?.textContent).toBe('1-bit · DSF');
    expect(dsdContainer.querySelector('.signal-rate-value')?.textContent).toBe('2.82');
    expect(dsdContainer.querySelector('.signal-rate-unit')?.textContent).toBe('MHz');
    expect(dsdContainer.querySelector('.signal-dac-display')?.textContent).not.toMatch(/Nyquist/i);
    expect(
      dsdContainer.querySelector('[data-dac-metric="nyquist"] .signal-dac-metric-value')
        ?.textContent,
    ).toBe('DSD64');
    expect(
      dsdContainer.querySelector('[data-dac-metric="bitrate"] .signal-dac-metric-value')
        ?.textContent,
    ).toBe('5644 kbps');
    // Without onOpenOutputDevice, 07 OUTPUT renders cleanly as a non-button <div>
    expect(dsdContainer.querySelector('[data-stage-id="output"]')?.tagName).toBe('DIV');
    expect(dsdContainer.textContent).not.toContain('undefined');

    // Lossy track with missing bitrate/channels renders explicit '—' fallbacks cleanly
    const lossyPlayback = makePlayback({
      track: makeTrack({ codec: 'MP3', sampleRate: 44100, bitrate: 0, channels: 0 }),
      tech: {
        codec: 'MP3',
        bitDepth: 0,
        sampleRate: 44100,
        bitrate: 0,
        channels: 0,
        encoding: 'lossy',
        profile: '',
      },
    });
    const lossyReport = buildSignalPathReport(lossyPlayback, makeOutput());
    const { container: lossyContainer } = render(
      <SignalPathTab
        report={lossyReport}
        playback={lossyPlayback}
        outputState={makeOutput()}
        quickTone="lossy"
        loading={false}
        mutating={false}
        pendingPureSteps={[]}
        onPureBitPerfect={vi.fn()}
        onOpenEngineTab={onOpenEngine}
        onLockVolume={onLockVol}
      />,
    );
    expect(lossyContainer.querySelector('.signal-format-spec')?.textContent).toBe('MP3');
    expect(
      lossyContainer.querySelector('[data-dac-metric="bitrate"] .signal-dac-metric-value')
        ?.textContent,
    ).toBe('—');
    expect(
      lossyContainer.querySelector('[data-dac-metric="nyquist"] .signal-dac-metric-value')
        ?.textContent,
    ).toBe('22.05 kHz');
    expect(
      lossyContainer.querySelector('[data-dac-metric="channels"] .signal-dac-metric-value')
        ?.textContent,
    ).toBe('—');
    expect(lossyContainer.textContent).not.toContain('undefined');

    // Consolidates multiple active DSP stages into 04 DSP CHAIN + lock-volume extra stage
    const onConfirmClear = vi.fn();
    const onCancelClear = vi.fn();
    const multiDspReport = buildSignalPathReport(makePlayback(), makeOutput(), {
      dsps: [
        { index: 0, guid: '{eq}', name: 'Parametric EQ' },
        { index: 1, guid: '{sox}', name: 'Resampler (SoX)' },
      ],
      dspPreset: 'Reference',
      rgSourceMode: 'none',
      rgProcMode: 'none',
      rgPreampWith: 0,
      rgPreampWithout: 0,
      rgTrackInfo: null,
      dynamicRange: 'DR13',
    });
    const multiWithLockExtra = {
      ...multiDspReport,
      stages: [
        ...multiDspReport.stages,
        {
          id: 'custom-attenuator',
          icon: 'volume' as const,
          label: 'Preamp Trim',
          subtitle: 'Software trim',
          badge: '-2.0 dB',
          tone: 'enhanced' as const,
          action: 'lock-volume' as const,
        },
      ],
    };
    const { container: multiContainer, rerender: rerenderMulti } = render(
      <SignalPathTab
        report={multiWithLockExtra}
        playback={makePlayback()}
        outputState={makeOutput({ currentDeviceName: 'Sony WH-1000XM5 Bluetooth' })}
        quickTone="enhanced"
        loading={false}
        refreshError="Temporary warning"
        mutating={false}
        pendingPureSteps={['Bypass DSP']}
        pendingUnsavedDspConfirm={true}
        onPureBitPerfect={vi.fn()}
        onConfirmDspClear={onConfirmClear}
        onCancelDspClear={onCancelClear}
        onOpenEngineTab={onOpenEngine}
        onOpenOutputDevice={onOpenOutputDevice}
        onLockVolume={onLockVol}
      />,
    );
    expect(within(multiContainer).getByText('2 Active')).toBeInTheDocument();
    expect(
      multiContainer.querySelector('.signal-hardware-icon')?.getAttribute('data-device-kind'),
    ).toBe('headphones');
    expect(multiContainer.querySelectorAll('button button')).toHaveLength(0);
    fireEvent.click(within(multiContainer).getByRole('button', { name: 'Clear DSP & Continue' }));
    expect(onConfirmClear).toHaveBeenCalledTimes(1);
    fireEvent.click(within(multiContainer).getByRole('button', { name: 'Cancel' }));
    expect(onCancelClear).toHaveBeenCalledTimes(1);
    fireEvent.click(within(multiContainer).getByRole('button', { name: 'Lock 0 dB' }));
    expect(onLockVol).toHaveBeenCalledTimes(2);

    // Cycle remaining hardware icon kinds (tv, virtual, speaker)
    for (const [devName, expectedKind] of [
      ['LG OLED HDMI', 'tv'],
      ['Null Output', 'virtual'],
      ['Studio Monitors', 'speaker'],
    ] as const) {
      rerenderMulti(
        <SignalPathTab
          report={multiDspReport}
          playback={makePlayback()}
          outputState={makeOutput({
            currentOutputModule: expectedKind === 'virtual' ? 'Null Output' : 'WASAPI (exclusive)',
            currentDeviceName: devName,
          })}
          quickTone="enhanced"
          loading={false}
          mutating={false}
          pendingPureSteps={[]}
          onPureBitPerfect={vi.fn()}
          onOpenEngineTab={onOpenEngine}
          onOpenOutputDevice={onOpenOutputDevice}
          onLockVolume={onLockVol}
        />,
      );
      expect(
        multiContainer.querySelector('.signal-hardware-icon')?.getAttribute('data-device-kind'),
      ).toBe(expectedKind);
    }
  });

  it('verifies SignalOutputMeter perceptual dynamics curve, stereo L/R rings, honest PEAK threshold (-0.4 dB white vs >= -0.1 dB clip), collision-free scale, decoupled host RO, and reduced-motion live telemetry', async () => {
    const actual = await vi.importActual<
      typeof import('@/components/signal-path/SignalOutputMeter')
    >('@/components/signal-path/SignalOutputMeter');
    const {
      SignalOutputMeter: RealSignalOutputMeter,
      dbToMeterNorm,
      dbToDynamicsHeight,
      clampMeterDtSec,
      createDynamicsRing,
      pushDynamicsSample,
      resetDynamicsRing,
      getDynamicsChronological,
      parseCssColorToRgb,
      colorWithAlpha,
      traceSmoothedMidpointCurve,
      METER_SCALE_LABELS,
      CLIP_PEAK_DB,
      DYNAMICS_SAMPLE_INTERVAL_MS,
      DYNAMICS_CAPACITY,
    } = actual;

    // 1) Pure linear meter norm & perceptual dynamics height curve (-36..0 dB expanded)
    expect(dbToMeterNorm(-60)).toBe(0);
    expect(dbToMeterNorm(-100)).toBe(0);
    expect(dbToMeterNorm(Number.NaN)).toBe(0);
    expect(dbToMeterNorm(0)).toBe(1);
    expect(dbToMeterNorm(6)).toBe(1);
    expect(dbToMeterNorm(-30)).toBeCloseTo(0.5, 5);
    expect(dbToMeterNorm(-6)).toBeCloseTo(0.9, 5);

    expect(dbToDynamicsHeight(-60)).toBe(0);
    expect(dbToDynamicsHeight(-90)).toBe(0);
    expect(dbToDynamicsHeight(Number.NaN)).toBe(0);
    expect(dbToDynamicsHeight(0)).toBe(1);
    expect(dbToDynamicsHeight(3)).toBe(1);
    // Upper range -36..0 dB occupies 86% of vertical travel, giving strong transient relief in -12..0 dB
    expect(dbToDynamicsHeight(-36)).toBeCloseTo(0.14, 3);
    expect(dbToDynamicsHeight(-24)).toBeGreaterThan(dbToDynamicsHeight(-36));
    expect(dbToDynamicsHeight(-12)).toBeGreaterThan(0.55);
    expect(dbToDynamicsHeight(-6)).toBeGreaterThan(0.75);
    expect(1 - dbToDynamicsHeight(-12)).toBeGreaterThan(1 - dbToMeterNorm(-12));

    // Collision-free scale labels: no overlapping '-3' label
    expect(METER_SCALE_LABELS.map((x) => x.label)).toEqual(['-48', '-24', '-12', '-6', '0']);
    expect(CLIP_PEAK_DB).toBe(-0.1);

    expect(clampMeterDtSec(16)).toBeCloseTo(0.016, 5);
    expect(clampMeterDtSec(5000)).toBe(0.1);
    expect(clampMeterDtSec(0)).toBeGreaterThan(0);

    // Independent stereo L/R ring buffers
    const ring = createDynamicsRing(4);
    expect(pushDynamicsSample(ring, 1000, -30, -18)).toBe(true);
    expect(pushDynamicsSample(ring, 1000 + DYNAMICS_SAMPLE_INTERVAL_MS - 10, -12, -6)).toBe(false);
    expect(pushDynamicsSample(ring, 1000 + DYNAMICS_SAMPLE_INTERVAL_MS, -12, -24)).toBe(true);
    expect(pushDynamicsSample(ring, 1000 + DYNAMICS_SAMPLE_INTERVAL_MS * 2, -6, -3)).toBe(true);
    expect(pushDynamicsSample(ring, 1000 + DYNAMICS_SAMPLE_INTERVAL_MS * 3, 0, -12)).toBe(true);
    expect(pushDynamicsSample(ring, 1000 + DYNAMICS_SAMPLE_INTERVAL_MS * 4, -24, -6)).toBe(true);

    const outL = new Float32Array(4);
    const outR = new Float32Array(4);
    const count = getDynamicsChronological(ring, outL, outR);
    expect(count).toBe(4);
    expect(outL[0]).toBeCloseTo(dbToDynamicsHeight(-12), 5);
    expect(outR[0]).toBeCloseTo(dbToDynamicsHeight(-24), 5);
    expect(outL[3]).toBeCloseTo(dbToDynamicsHeight(-24), 5);
    expect(outR[3]).toBeCloseTo(dbToDynamicsHeight(-6), 5);

    resetDynamicsRing(ring);
    expect(ring.count).toBe(0);
    expect(ring.lastSampleAt).toBeNull();
    expect(DYNAMICS_CAPACITY).toBe(160);

    // Safe color conversion (never concatenates opacity suffix onto #hex)
    expect(parseCssColorToRgb('#fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseCssColorToRgb('#f5f5f7')).toEqual({ r: 245, g: 245, b: 247 });
    expect(parseCssColorToRgb('#10203080')).toEqual({ r: 16, g: 32, b: 48 });
    expect(parseCssColorToRgb('rgb(224, 159, 151)')).toEqual({ r: 224, g: 159, b: 151 });
    expect(parseCssColorToRgb('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30 });
    expect(parseCssColorToRgb('black')).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseCssColorToRgb('invalid-color')).toBeNull();
    expect(colorWithAlpha('#ffffff', 0.16)).toBe('rgba(255, 255, 255, 0.16)');
    expect(colorWithAlpha('rgb(245, 245, 247)', 0)).toBe('rgba(245, 245, 247, 0)');
    expect(colorWithAlpha('not-a-color', 0.16)).toBe('rgba(255, 255, 255, 0.16)');

    // Smoothed quadratic midpoint curve tolerates NaN / empty baseline slots cleanly
    const curveCtx = {
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    traceSmoothedMidpointCurve(
      curveCtx,
      [0, 10, 20, Number.NaN],
      [100, Number.NaN, 60, 40],
      4,
      100,
      true,
    );
    expect(curveCtx.quadraticCurveTo).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(curveCtx.quadraticCurveTo).mock.calls) {
      expect(call.every((n) => Number.isFinite(n))).toBe(true);
    }
    expect(curveCtx.lineTo).toHaveBeenCalledWith(0, 40);

    // 2) Canvas aria-hidden="true", null getContext('2d') guard, host ResizeObserver,
    // honest PEAK (-0.4 dB monochrome vs >= -0.1 dB clip), visibilitychange pairing, pause freeze, reduced motion
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origGetComputedStyle = window.getComputedStyle;
    const origMatchMedia = window.matchMedia;
    const origRO = globalThis.ResizeObserver;
    const addListenerSpy = vi.spyOn(document, 'addEventListener');
    const removeListenerSpy = vi.spyOn(document, 'removeEventListener');

    const observedTargets: Element[] = [];
    const roCallbacks: ResizeObserverCallback[] = [];
    class SpyResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallbacks.push(cb);
      }
      observe(target: Element) {
        observedTargets.push(target);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', SpyResizeObserver);

    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue.delete(id);
    });
    const flushFrame = (nowMs: number) => {
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of pending) cb(nowMs);
    };

    // 2a) Safe jsdom guard when getContext('2d') returns null
    HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof origGetContext;
    try {
      const { container, unmount } = render(
        <RealSignalOutputMeter
          isPlaying={false}
          sampleRate={48000}
          trackPath="C:\\Music\\NullCtx.flac"
        />,
      );
      expect(container.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true');
      // ResizeObserver observes the .signal-meter host container, never the canvas itself
      expect(observedTargets).toContain(container.querySelector('.signal-meter'));
      expect(observedTargets).not.toContain(container.querySelector('canvas'));
      unmount();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }

    // 2b) Normal motion: honest PEAK threshold (-0.4 dB stays monochrome; 0.0 dB triggers .is-clip) + symmetrical L/R trace
    let peakAmpL = Math.pow(10, -0.4 / 20); // -0.4 dB (healthy peak)
    let peakAmpR = Math.pow(10, -3.0 / 20); // -3.0 dB (asymmetric stereo)
    const normalStream = {
      subscriptionId: 'stream-normal-meter',
      ready: Promise.resolve({ ok: true as const, subscriptionId: 'stream-normal-meter' }),
      format: { sampleRate: 48000, channels: 2, capacityFrames: 16384, epoch: 1 },
      ended: false,
      onFormat: vi.fn(() => () => {}),
      onEnded: vi.fn(() => () => {}),
      read: vi.fn(() => ({
        frames: 64,
        planes: [new Float32Array(64).fill(peakAmpL), new Float32Array(64).fill(peakAmpR)],
        dropped: 0,
        hostTimeMs: 50,
        segments: [],
      })),
      unsubscribe: vi.fn(),
    };

    const fakeGradient = { addColorStop: vi.fn() };
    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      arc: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      roundRect: vi.fn(),
      createLinearGradient: vi.fn(
        (_x0: number, _y0: number, _x1: number, _y1: number) => fakeGradient,
      ),
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => fakeCtx,
    ) as unknown as typeof origGetContext;
    window.getComputedStyle = vi.fn(
      () => ({ getPropertyValue: () => '' }) as unknown as CSSStyleDeclaration,
    );
    window.matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      // Idle render draws continuous smoothed baseline with zero NaN and hides right-edge active dot
      const { container: idleContainer, unmount: idleUnmount } = render(
        <RealSignalOutputMeter isPlaying={false} sampleRate={48000} trackPath="" />,
      );
      expect(idleContainer.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true');
      expect(fakeCtx.quadraticCurveTo).toHaveBeenCalled();
      for (const call of fakeCtx.quadraticCurveTo.mock.calls) {
        expect(call.every((n) => Number.isFinite(n))).toBe(true);
      }
      expect(fakeCtx.arc).not.toHaveBeenCalled();
      // Gradient created once using validated rgba(...) stops (never #hex+alpha)
      expect(fakeCtx.createLinearGradient).toHaveBeenCalledTimes(1);
      for (const [, stopColor] of fakeGradient.addColorStop.mock.calls) {
        expect(String(stopColor)).toMatch(/^rgba\(\d+, \d+, \d+, [\d.]+\)$/);
      }
      idleUnmount();

      fakeCtx.quadraticCurveTo.mockClear();
      fakeCtx.arc.mockClear();
      fakeCtx.createLinearGradient.mockClear();
      fakeGradient.addColorStop.mockClear();
      fbMock.audio.subscribeStream.mockReturnValueOnce(normalStream);

      const { container, rerender, unmount } = render(
        <RealSignalOutputMeter
          isPlaying={true}
          sampleRate={48000}
          trackPath="C:\\Music\\PeakCheck.flac"
        />,
      );
      await act(async () => {
        await normalStream.ready;
      });
      act(() => {
        flushFrame(100);
        flushFrame(155);
        flushFrame(210);
      });
      const peakEl = container.querySelector('.signal-meter-peak')!;
      const readoutEl = container.querySelector('.signal-meter-readout')!;
      expect(peakEl.textContent).toBe('-0.4 dB');
      expect(peakEl).not.toHaveClass('is-clip');
      expect(peakEl).not.toHaveClass('is-warn');
      expect(readoutEl).not.toHaveClass('is-clip');
      expect(fakeCtx.fillText).toHaveBeenCalledWith('DYNAMICS · 8S', 0, expect.any(Number));
      // Active signal shows the discreet ~2px right-edge head dot strictly at <= dynamicsRight before '-12'/'-24' lane
      // and caches CanvasGradient over the safe plotTop..plotBottom range across rAF ticks
      const label12Call = fakeCtx.fillText.mock.calls.find(
        ([text, , y]) => text === '-12' && Number(y) > 58,
      );
      const label24Call = fakeCtx.fillText.mock.calls.find(
        ([text, , y]) => text === '-24' && Number(y) > 58,
      );
      expect(label12Call).toBeDefined();
      expect(label24Call).toBeDefined();
      const labelLaneRightX = Number(label12Call![1]);
      const expectedDynamicsRight = labelLaneRightX - actual.DYNAMICS_LABEL_LANE_PX;

      expect(fakeCtx.arc).toHaveBeenCalledWith(
        expectedDynamicsRight,
        expect.any(Number),
        2,
        0,
        Math.PI * 2,
      );
      for (const call of fakeCtx.arc.mock.calls) {
        expect(Number(call[0])).toBeLessThanOrEqual(expectedDynamicsRight);
        expect(Number(call[0])).toBeLessThan(labelLaneRightX);
      }
      for (const call of fakeCtx.quadraticCurveTo.mock.calls) {
        expect(call.every((n) => Number.isFinite(n))).toBe(true);
        expect(Number(call[0])).toBeLessThanOrEqual(expectedDynamicsRight);
        expect(Number(call[2])).toBeLessThanOrEqual(expectedDynamicsRight);
      }
      expect(fakeCtx.createLinearGradient).toHaveBeenCalledTimes(1);
      const [gx0, gradPlotTop, gx1, gradPlotBottom] = fakeCtx.createLinearGradient.mock.calls[0];
      expect(gx0).toBe(0);
      expect(gx1).toBe(0);
      // Safe upper margin keeps plotTop strictly below scopeTop (58) and above plotBottom
      expect(gradPlotTop).toBeGreaterThan(58);
      expect(gradPlotBottom).toBeGreaterThan(gradPlotTop);
      // Zero overlapping '-3' text label drawn
      expect(fakeCtx.fillText).not.toHaveBeenCalledWith(
        '-3',
        expect.any(Number),
        expect.any(Number),
      );

      // Now inject real clipping (>= -0.1 dB) -> .is-clip activates honestly
      peakAmpL = 1.0;
      peakAmpR = 1.0;
      act(() => {
        flushFrame(320);
        flushFrame(375);
        flushFrame(430);
      });
      expect(peakEl.textContent).toBe('0.0 dB');
      expect(peakEl).toHaveClass('is-clip');

      // Pause in normal motion & resize -> single repaint WITHOUT resuming rAF
      rerender(
        <RealSignalOutputMeter
          isPlaying={false}
          sampleRate={48000}
          trackPath="C:\\Music\\PeakCheck.flac"
        />,
      );
      expect(rafQueue.size).toBe(0);
      fakeCtx.clearRect.mockClear();
      rafSpy.mockClear();
      const pausedRoCb = roCallbacks[roCallbacks.length - 1];
      act(() => {
        pausedRoCb?.([], {} as ResizeObserver);
      });
      expect(fakeCtx.clearRect).toHaveBeenCalledTimes(1);
      expect(rafSpy).not.toHaveBeenCalled();
      expect(rafQueue.size).toBe(0);
      unmount();

      // 2c) prefers-reduced-motion: reduce + pause freeze + resume dt clamp + idle reset + visibilitychange cleanup
      let sendHot = true;
      const hot = new Float32Array(128).fill(0.5);
      const mockStream = {
        subscriptionId: 'stream-real-meter',
        ready: Promise.resolve({ ok: true as const, subscriptionId: 'stream-real-meter' }),
        format: { sampleRate: 48000, channels: 2, capacityFrames: 16384, epoch: 1 },
        ended: false,
        onFormat: vi.fn(() => () => {}),
        onEnded: vi.fn(() => () => {}),
        read: vi.fn(() =>
          sendHot
            ? { frames: 128, planes: [hot, hot], dropped: 0, hostTimeMs: 50, segments: [] }
            : null,
        ),
        unsubscribe: vi.fn(),
      };
      fbMock.audio.subscribeStream.mockReturnValueOnce(mockStream);
      fakeCtx.fillText.mockClear();
      addListenerSpy.mockClear();
      removeListenerSpy.mockClear();
      window.matchMedia = vi.fn((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));

      const {
        container: rmContainer,
        rerender: rmRerender,
        unmount: rmUnmount,
      } = render(
        <RealSignalOutputMeter
          isPlaying={true}
          sampleRate={48000}
          trackPath="C:\\Music\\Live.flac"
        />,
      );
      await act(async () => {
        await mockStream.ready;
      });

      expect(fakeCtx.fillStyle).toBe('white');
      const visAddCall = addListenerSpy.mock.calls.find(([evt]) => evt === 'visibilitychange');
      expect(visAddCall).toBeDefined();

      act(() => {
        flushFrame(100);
        flushFrame(150);
        flushFrame(210);
        flushFrame(270);
      });
      const rmReadout = rmContainer.querySelector('.signal-meter-readout')!;
      const rmPeak = rmContainer.querySelector('.signal-meter-peak')!;
      expect(rmReadout.textContent).toMatch(/^-?\d+\.\d+\s*dB$/);
      expect(rmPeak.textContent).toMatch(/^-?\d+\.\d+\s*dB$/);
      expect(fakeCtx.fillText).toHaveBeenCalledWith('DYNAMICS · STATIC', 0, expect.any(Number));

      // Pause cancels rAF and freezes readouts/trace (does NOT wipe PEAK)
      const peakBeforePause = rmPeak.textContent;
      rmRerender(
        <RealSignalOutputMeter
          isPlaying={false}
          sampleRate={48000}
          trackPath="C:\\Music\\Live.flac"
        />,
      );
      expect(cancelRafSpy).toHaveBeenCalled();
      expect(rafQueue.size).toBe(0);
      expect(rmPeak.textContent).toBe(peakBeforePause);

      // ResizeObserver while paused & reduced-motion triggers a single repaint WITHOUT resuming rAF
      fakeCtx.clearRect.mockClear();
      rafSpy.mockClear();
      const latestRoCb = roCallbacks[roCallbacks.length - 1];
      act(() => {
        latestRoCb?.([], {} as ResizeObserver);
      });
      expect(fakeCtx.clearRect).toHaveBeenCalledTimes(1);
      expect(rafSpy).not.toHaveBeenCalled();
      expect(rafQueue.size).toBe(0);

      // Resume after long gap (+10,000 ms) clamps dt without collapsing readout to -∞ dB
      sendHot = false;
      rmRerender(
        <RealSignalOutputMeter
          isPlaying={true}
          sampleRate={48000}
          trackPath="C:\\Music\\Live.flac"
        />,
      );
      act(() => {
        flushFrame(10270);
      });
      expect(rmReadout.textContent).toMatch(/^-?\d+\.\d+\s*dB$/);

      // Switching to idle resets PEAK & readout cleanly and stops rAF
      rmRerender(<RealSignalOutputMeter isPlaying={false} sampleRate={48000} trackPath="" />);
      expect(rmPeak.textContent).toBe('−∞ dB');
      expect(rmReadout.textContent).toBe('−∞ dB');
      expect(rafQueue.size).toBe(0);

      // Unmount removes exact same visibilitychange handler
      const registeredHandler = visAddCall![1];
      rmUnmount();
      expect(removeListenerSpy).toHaveBeenCalledWith('visibilitychange', registeredHandler);
      expect(mockStream.unsubscribe).toHaveBeenCalledTimes(1);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      window.getComputedStyle = origGetComputedStyle;
      window.matchMedia = origMatchMedia;
      vi.stubGlobal('ResizeObserver', origRO);
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    }
  });

  it('scales Now Playing OutputDevicePopover thresholds proportionally across (window.innerHeight, window.innerWidth) breakpoints, keeps downward placement when compact rows fit, flips upward only when space below is insufficient, skips getBoundingClientRect on Refresh, and leaves PlayerBar intact', async () => {
    // 0) Pure JS↔CSS tier & breakpoint parity checks across both viewport axes
    expect({
      mediumMaxH: NP_OUTPUT_MEDIUM_MAX_HEIGHT_PX,
      mediumMaxW: NP_OUTPUT_MEDIUM_MAX_WIDTH_PX,
      compactMaxH: NP_OUTPUT_COMPACT_MAX_HEIGHT_PX,
      compactMaxW: NP_OUTPUT_COMPACT_MAX_WIDTH_PX,
    }).toEqual({
      mediumMaxH: 900,
      mediumMaxW: 1180,
      compactMaxH: 720,
      compactMaxW: 820,
    });
    expect(resolveNowPlayingPopoverMetrics(1440, 960)).toEqual({
      tier: 'base',
      gapPx: 10,
      viewportMarginPx: 12,
      minDownwardHeightPx: 208,
      defaultMaxHeightPx: 460,
      popoverWidthPx: 336,
    });
    // Medium tier triggered independently by height (<= 900) and by width (<= 1180)
    expect(resolveNowPlayingPopoverMetrics(1440, 820)).toMatchObject({
      tier: 'medium',
      minDownwardHeightPx: 182,
    });
    expect(resolveNowPlayingPopoverMetrics(1100, 960).tier).toBe('medium');
    // Compact tier triggered independently by height (<= 720) and by width (<= 820)
    expect(resolveNowPlayingPopoverMetrics(1440, 720)).toMatchObject({
      tier: 'compact',
      minDownwardHeightPx: 160,
    });
    expect(resolveNowPlayingPopoverMetrics(800, 960).tier).toBe('compact');
    expect(resolveNowPlayingPopoverMetrics(420, 760).popoverWidthPx).toBe(248);

    const user = userEvent.setup();
    const origInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    const origInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');

    const setViewport = (width: number, height: number) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    };

    const makeRect = (top: number, left: number, width = 38, height = 36): DOMRect =>
      ({
        top,
        left,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;

    const initialOutput = makeOutput({
      devices: [
        {
          id: 'wasapi-exc:dac',
          outputId: 'wasapi-exc',
          deviceId: 'dac',
          name: 'WASAPI (exclusive) : Topping E30 II',
          isCurrent: true,
        },
        {
          id: 'wasapi-shared:spk',
          outputId: 'wasapi-shared',
          deviceId: 'spk',
          name: 'Speakers (Realtek Audio)',
          isCurrent: false,
        },
      ],
    });

    const addResizeSpy = vi.spyOn(window, 'addEventListener');
    const removeResizeSpy = vi.spyOn(window, 'removeEventListener');

    try {
      // 1) Default zero-rect in jsdom/happy-dom -> stays downward with no .is-flipped-up
      const { container, rerender, unmount } = render(
        <OutputDevicePopover
          variant="now-playing"
          layoutKey="none"
          outputState={initialOutput}
          refreshOutputDevices={vi.fn(async () => {})}
          selectOutputDevice={vi.fn(async () => true)}
        />,
      );

      const trigger = screen.getByRole('button', { name: 'Audio Output Device' });
      await user.click(trigger);

      let popover = container.querySelector<HTMLDivElement>('.np-output-popover');
      expect(popover).not.toBeNull();
      expect(popover).toHaveAttribute('data-placement', 'down');
      expect(popover).not.toHaveClass('is-flipped-up');
      expect(popover?.style.getPropertyValue('--np-output-max-h')).toBe('');
      await user.click(trigger);

      // 2a) Fullscreen (> 1180w and > 900h) -> opens downward with base metrics (gap 10, margin 12)
      setViewport(1440, 960);
      const rectSpy = vi
        .spyOn(trigger, 'getBoundingClientRect')
        .mockReturnValue(makeRect(520, 700));

      await user.click(trigger);
      popover = container.querySelector<HTMLDivElement>('.np-output-popover');
      expect(popover).toHaveAttribute('data-placement', 'down');
      expect(popover).not.toHaveClass('is-flipped-up');
      // 960 - (520 + 36) - 10 - 12 = 382
      expect(popover?.style.getPropertyValue('--np-output-max-h')).toBe('382px');
      expect(rectSpy).toHaveBeenCalledTimes(1);

      // Updating devices (Refresh) or re-rendering with new outputState MUST NOT re-read getBoundingClientRect
      const refreshedOutput = makeOutput({
        devices: [
          ...initialOutput.devices,
          {
            id: 'wasapi-shared:hdmi',
            outputId: 'wasapi-shared',
            deviceId: 'hdmi',
            name: 'LG OLED HDMI',
            isCurrent: false,
          },
        ],
      });
      await user.click(screen.getByRole('button', { name: 'Refresh audio devices' }));
      rerender(
        <OutputDevicePopover
          variant="now-playing"
          layoutKey="none"
          outputState={refreshedOutput}
          refreshOutputDevices={vi.fn(async () => {})}
          selectOutputDevice={vi.fn(async () => true)}
        />,
      );
      expect(rectSpy).toHaveBeenCalledTimes(1);

      // 2b) Windowed medium triggered by height (1440x800): spaceBelow = 800 - 556 - 8 - 10 = 226px (>= 214px medium threshold, stays downward)
      setViewport(1440, 800);
      rectSpy.mockReturnValue(makeRect(520, 700));
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      popover = container.querySelector<HTMLDivElement>('.np-output-popover');
      expect(popover).toHaveAttribute('data-placement', 'down');
      expect(popover).not.toHaveClass('is-flipped-up');
      expect(popover?.style.getPropertyValue('--np-output-max-h')).toBe('226px');

      // 2c) Windowed medium triggered by width (1100x960): spaceBelow = 960 - 716 - 8 - 10 = 226px (>= 214px medium threshold, stays downward)
      setViewport(1100, 960);
      rectSpy.mockReturnValue(makeRect(680, 530));
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      popover = container.querySelector<HTMLDivElement>('.np-output-popover');
      expect(popover).toHaveAttribute('data-placement', 'down');
      expect(popover).not.toHaveClass('is-flipped-up');
      expect(popover?.style.getPropertyValue('--np-output-max-h')).toBe('226px');

      // 2d) Windowed compact triggered by height (1280x720): spaceBelow = 720 - 506 - 6 - 10 = 198px (>= 192px compact threshold, stays downward)
      setViewport(1280, 720);
      rectSpy.mockReturnValue(makeRect(470, 620));
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      popover = container.querySelector<HTMLDivElement>('.np-output-popover');
      expect(popover).toHaveAttribute('data-placement', 'down');
      expect(popover).not.toHaveClass('is-flipped-up');
      expect(popover?.style.getPropertyValue('--np-output-max-h')).toBe('198px');

      // 3) Very short window / split mode Lyrics/Queue -> flips upward with compact gap/margin & safe max-height
      setViewport(1024, 420);
      rectSpy.mockReturnValue(makeRect(350, 240));
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      popover = container.querySelector<HTMLDivElement>('.np-output-popover');
      expect(popover).toHaveAttribute('data-placement', 'up');
      expect(popover).toHaveClass('is-flipped-up');
      // spaceAbove = 350 - 6 - 10 = 334
      expect(popover?.style.getPropertyValue('--np-output-max-h')).toBe('334px');

      // Keyboard navigation (tablist ArrowRight), Output Preferences button, and Escape focus restore still work in flipped-up state
      const exclusiveTab = screen.getByRole('tab', { name: 'Exclusive' });
      const sharedTab = screen.getByRole('tab', { name: 'Shared' });
      exclusiveTab.focus();
      fireEvent.keyDown(exclusiveTab.parentElement!, { key: 'ArrowRight' });
      expect(sharedTab).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(sharedTab);
      expect(screen.getByRole('button', { name: /Output Preferences/i })).toBeInTheDocument();

      // 4) Narrow viewport (<= 520px, compact width tier) with trigger near right edge -> horizontal clamping shift without clipping
      setViewport(420, 760);
      rectSpy.mockReturnValue(makeRect(300, 350));
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      popover = container.querySelector<HTMLDivElement>('.np-output-popover');
      expect(popover).toHaveAttribute('data-placement', 'down');
      // popoverW = 248, triggerCenterX = 369, idealLeft = 245, maxLeft = 420 - 10 - 248 = 162 -> shiftX = -83
      expect(popover?.style.getPropertyValue('--np-output-shift-x')).toBe('-83px');

      // Escape closes popover, restores focus to trigger, and cleans up resize listener
      const resizeAddCall = addResizeSpy.mock.calls.find(([evt]) => evt === 'resize');
      expect(resizeAddCall).toBeDefined();
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(container.querySelector('.np-output-popover')).toBeNull();
        expect(document.activeElement).toBe(trigger);
      });
      expect(removeResizeSpy).toHaveBeenCalledWith('resize', resizeAddCall![1]);

      const callsAfterClose = rectSpy.mock.calls.length;
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(rectSpy).toHaveBeenCalledTimes(callsAfterClose);
      unmount();

      // 5) PlayerBar variant="bar" remains untouched: upward default, no np-output-popover, no data-placement, 0 rect reads
      setViewport(800, 640);
      const outputWithVirtual = makeOutput({
        devices: [
          ...initialOutput.devices,
          {
            id: 'null:0',
            outputId: 'null',
            deviceId: '0',
            name: 'Null Output',
            isCurrent: false,
          },
        ],
      });
      const { container: barContainer } = render(
        <OutputDevicePopover
          variant="bar"
          outputState={outputWithVirtual}
          refreshOutputDevices={vi.fn(async () => {})}
          selectOutputDevice={vi.fn(async () => true)}
        />,
      );
      const barTrigger = screen.getByRole('button', { name: 'Audio Output Device' });
      const barRectSpy = vi.spyOn(barTrigger, 'getBoundingClientRect');
      await user.click(barTrigger);
      const barPopover = barContainer.querySelector<HTMLDivElement>('.audio-output-popover');
      expect(barPopover).not.toBeNull();
      expect(barPopover).toHaveAttribute('aria-label', 'Audio Output');
      expect(barPopover).not.toHaveClass('np-output-popover');
      expect(barPopover).not.toHaveClass('is-flipped-up');
      expect(barPopover).not.toHaveAttribute('data-placement');
      expect(barPopover?.getAttribute('style')).toBeNull();
      expect(barRectSpy).not.toHaveBeenCalled();

      // All 3 tabs (Exclusive | Shared | Virtual) + sibling Refresh live cleanly in one .audio-output-header row
      const barHeader = barPopover!.querySelector('.audio-output-header')!;
      const barTablist = within(barPopover!).getByRole('tablist', { name: 'Output mode' });
      const barRefresh = within(barPopover!).getByRole('button', { name: 'Refresh audio devices' });
      expect(
        within(barTablist)
          .getAllByRole('tab')
          .map((t) => t.textContent),
      ).toEqual(['Exclusive', 'Shared', 'Virtual']);
      expect(barHeader.contains(barTablist)).toBe(true);
      expect(barHeader.contains(barRefresh)).toBe(true);
      expect(barTablist.contains(barRefresh)).toBe(false);
      expect(barPopover!.querySelector('.output-popover-title')).toBeNull();
      expect(barPopover!.querySelectorAll('button button')).toHaveLength(0);
    } finally {
      if (origInnerHeight) {
        Object.defineProperty(window, 'innerHeight', origInnerHeight);
      }
      if (origInnerWidth) {
        Object.defineProperty(window, 'innerWidth', origInnerWidth);
      }
    }
  });

  it('[AUD-026] isolates SignalPathPopover variant="bar" from volumeStore updates (0 re-renders) and wires onPreload', () => {
    syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });
    const subscribeSpy = vi.spyOn(volumeStore, 'subscribe');
    let renderCount = 0;
    const onRender = () => {
      renderCount += 1;
    };
    const onToggle = vi.fn();
    const onPreload = vi.fn();
    const playback = makePlayback();
    const outputState = makeOutput();

    const { rerender } = render(
      <Profiler id="signal-path-bar" onRender={onRender}>
        <SignalPathPopover
          variant="bar"
          playback={playback}
          outputState={outputState}
          isOpen={false}
          onToggle={onToggle}
          onPreload={onPreload}
        />
      </Profiler>,
    );

    expect(renderCount).toBe(1);
    expect(subscribeSpy).not.toHaveBeenCalled();

    act(() => {
      syncVolumeState({ volume: 65, volumeDb: -12, isMuted: false });
      syncVolumeState({ volume: 100, volumeDb: 0, isMuted: true });
      syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });
    });

    expect(renderCount).toBe(1);

    const btn = screen.getByRole('button', { name: 'Audio Console' });
    fireEvent.mouseEnter(btn);
    fireEvent.focus(btn);
    expect(onPreload).toHaveBeenCalledTimes(2);

    fireEvent.mouseDown(btn);
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);

    const parentMouseDown = vi.fn();
    rerender(
      <div onMouseDown={parentMouseDown}>
        <Profiler id="signal-path-bar" onRender={onRender}>
          <SignalPathPopover
            variant="bar"
            playback={playback}
            outputState={outputState}
            isOpen
            onToggle={onToggle}
            onPreload={onPreload}
          />
        </Profiler>
      </div>,
    );
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Audio Console' }));
    expect(parentMouseDown).not.toHaveBeenCalled();

    rerender(
      <Profiler id="signal-path-bar" onRender={onRender}>
        <SignalPathPopover
          variant="bar"
          playback={makePlayback({ track: null, state: 'stopped' })}
          outputState={outputState}
          isOpen={false}
          onToggle={onToggle}
          onPreload={onPreload}
        />
      </Profiler>,
    );
    expect(screen.getByRole('button', { name: 'Audio Console' })).toBeDisabled();
  });

  it('[AUD-026] preserves SignalPathPopover variant="now-playing" pillTone reactivity on volumeStore updates', async () => {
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
    syncVolumeState({ volume: 100, volumeDb: 0, isMuted: false });
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      activePreset: '',
      activePresetIndex: -1,
      dsps: [],
    });
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'none',
      processingMode: 'none',
      preampWithRg: 0,
      preampWithoutRg: 0,
    });
    const onPreload = vi.fn();

    const { container, rerender } = render(
      <SignalPathPopover
        variant="now-playing"
        playback={makePlayback()}
        outputState={makeOutput()}
        pillLabel="Lossless"
        pillMeta="24-bit / 96 kHz"
        isOpen={false}
        onToggle={vi.fn()}
        onPreload={onPreload}
      />,
    );

    await waitFor(() => {
      const glyph = container.querySelector('.np-lossless-glyph');
      expect(glyph).toHaveClass('is-bit-perfect');
    });

    act(() => {
      syncVolumeState({ volume: 72, volumeDb: -8, isMuted: false });
    });

    await waitFor(() => {
      const glyph = container.querySelector('.np-lossless-glyph');
      expect(glyph).toHaveClass('is-enhanced');
      expect(glyph).not.toHaveClass('is-bit-perfect');
    });

    const trigger = screen.getByRole('button', { name: 'Inspect Signal Path and Audio Engine' });
    fireEvent.mouseEnter(trigger);
    fireEvent.focus(trigger);
    fireEvent.mouseDown(trigger);
    expect(onPreload).toHaveBeenCalledTimes(2);

    rerender(
      <SignalPathPopover
        variant="now-playing"
        playback={makePlayback({ track: null, state: 'stopped', tech: null })}
        outputState={makeOutput()}
        pillLabel="Idle"
        isOpen={false}
        onToggle={vi.fn()}
        onPreload={onPreload}
      />,
    );
    expect(container.querySelector('.np-lossless-glyph')).toBeNull();
  });
});
