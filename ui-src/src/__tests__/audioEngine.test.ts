import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import {
  INITIAL_AUDIO_ENGINE,
  OUTPUT_BUFFER_MAX_MS,
  OUTPUT_BUFFER_MIN_MS,
  addDsp,
  addDspToChain,
  applyDspPreset,
  clearAudiophileComponentsCache,
  clearDspChain,
  clearHostRuntimeCapabilitiesCache,
  clearReplayGain,
  fetchAudioEngineSnapshot,
  fetchAudiophileComponents,
  fetchHostRuntimeCapabilities,
  moveDspInChain,
  removeDspFromChain,
  restoreDspChain,
  scanReplayGain,
  setOutputBufferMs,
  setReplayGainPreamp,
  setReplayGainProcessing,
  setReplayGainSource,
  subscribeAudioConsoleEvents,
  subscribeAudioSpectrum,
  subscribeAudioStream,
} from '@/services/audioEngine';

describe('audioEngine service', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    clearAudiophileComponentsCache();
    clearHostRuntimeCapabilitiesCache();
  });

  it('returns safe fallbacks when host is unavailable', async () => {
    fbMock.isAvailable.mockReturnValue(false);
    expect(await fetchAudioEngineSnapshot(true)).toEqual(INITIAL_AUDIO_ENGINE);
    expect(await setReplayGainSource('album', 'none')).toBe(false);
    expect(await setReplayGainProcessing('album', 'gain')).toBe(false);
    expect(await setReplayGainPreamp(2, -1)).toBe(false);
    expect(await applyDspPreset(0)).toBe(false);
    expect(await clearDspChain()).toBe(false);
    expect(await restoreDspChain(['{a}'])).toBe(false);
    expect(await addDspToChain('{a}')).toBe(false);
    expect(await removeDspFromChain(0)).toBe(false);
    expect(await moveDspInChain(0, 1)).toBe(false);
    expect(await setOutputBufferMs(500)).toBe(false);
    expect(await scanReplayGain(['a.flac'])).toBe(false);
    expect(await clearReplayGain(['a.flac'])).toBe(false);

    const offlineComps = await fetchAudiophileComponents();
    expect(offlineComps.length).toBeGreaterThanOrEqual(5);
    expect(offlineComps.every((c) => !c.installed)).toBe(true);
  });

  it('fetches engine snapshot and optional available DSP list', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.replaygain.getSettings.mockResolvedValue({
      success: true,
      sourceMode: 'album',
      processingMode: 'gain_and_peak',
      preampWithRg: 2.5,
      preampWithoutRg: -3,
    });
    fbMock.dsp.getChain.mockResolvedValue({
      success: true,
      dsps: [{ index: 0, guid: '{sox}', name: 'Resampler (SoX)' }],
      activePreset: 'Hi-Res',
      activePresetIndex: 1,
    });
    fbMock.dsp.getPresets.mockResolvedValue({
      success: true,
      presets: [{ index: 1, name: 'Hi-Res', active: true }],
    });
    fbMock.dsp.getAvailable.mockResolvedValue({
      success: true,
      dsps: [{ guid: '{eq}', name: 'Equalizer', hasConfig: true }],
    });

    const snap = await fetchAudioEngineSnapshot(true);
    expect(snap.rgSourceMode).toBe('album');
    expect(snap.preampWithRg).toBe(2.5);
    expect(snap.preampWithoutRg).toBe(-3);
    expect(snap.activePreset).toBe('Hi-Res');
    expect(snap.activePresetIndex).toBe(1);
    expect(snap.dsps).toHaveLength(1);
    expect(snap.presets).toHaveLength(1);
    expect(snap.availableDsps).toHaveLength(1);
  });

  it('auto-enables gain_and_peak when turning ReplayGain on and snaps preamp to 0.5 dB steps', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    expect(await setReplayGainSource('album', 'none')).toBe(true);
    expect(fbMock.replaygain.setMode).toHaveBeenCalledWith('album', 'gain_and_peak');

    expect(await setReplayGainSource('none', 'gain')).toBe(true);
    expect(fbMock.replaygain.setMode).toHaveBeenCalledWith('none', 'gain');

    expect(await setReplayGainProcessing('track', 'peak')).toBe(true);
    expect(fbMock.replaygain.setMode).toHaveBeenCalledWith('track', 'peak');

    // Clamps to [-20, 20] and rounds to 0.5 dB increments
    expect(await setReplayGainPreamp(24.7, -2.3)).toBe(true);
    expect(fbMock.replaygain.setPreamp).toHaveBeenCalledWith(20, -2.5);

    expect(await scanReplayGain([], 'track')).toBe(false);
    expect(await scanReplayGain(['a.flac'], 'album')).toBe(true);
    expect(fbMock.replaygain.scan).toHaveBeenCalledWith(['a.flac'], { mode: 'album' });

    expect(await clearReplayGain([])).toBe(false);
    expect(await clearReplayGain(['a.flac'])).toBe(true);
    expect(fbMock.replaygain.clear).toHaveBeenCalledWith(['a.flac']);
  });

  it('executes DSP chain mutations, clamps output buffer, and handles IPC rejections safely', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    expect(await applyDspPreset(2)).toBe(true);
    expect(fbMock.dsp.applyPreset).toHaveBeenCalledWith(2);
    expect(await applyDspPreset('Studio Reference')).toBe(true);
    expect(fbMock.dsp.applyPreset).toHaveBeenCalledWith('Studio Reference');

    expect(await clearDspChain()).toBe(true);
    expect(fbMock.dsp.setChain).toHaveBeenCalledWith([]);

    expect(await restoreDspChain(['{a}', '{b}'])).toBe(true);
    expect(fbMock.dsp.setChain).toHaveBeenCalledWith([{ guid: '{a}' }, { guid: '{b}' }]);

    expect(await addDspToChain('{eq}')).toBe(true);
    expect(fbMock.dsp.addDsp).toHaveBeenCalledWith('{eq}');
    expect(await addDsp('{convolver}', 0)).toBe(true);
    expect(fbMock.dsp.addDsp).toHaveBeenCalledWith('{convolver}', 0);
    expect(await removeDspFromChain(1)).toBe(true);
    expect(await moveDspInChain(0, 2)).toBe(true);

    // Output buffer clamps strictly into [50, 2000] ms per SDK bridge contract
    expect(OUTPUT_BUFFER_MIN_MS).toBe(50);
    expect(OUTPUT_BUFFER_MAX_MS).toBe(2000);
    expect(await setOutputBufferMs(10)).toBe(true);
    expect(fbMock.config.setOutputBuffer).toHaveBeenCalledWith({ milliseconds: 50 });
    expect(await setOutputBufferMs(2000)).toBe(true);
    expect(fbMock.config.setOutputBuffer).toHaveBeenCalledWith({ milliseconds: 2000 });
    expect(await setOutputBufferMs(2500)).toBe(true);
    expect(fbMock.config.setOutputBuffer).toHaveBeenCalledWith({ milliseconds: 2000 });
    expect(await setOutputBufferMs(9999)).toBe(true);
    expect(fbMock.config.setOutputBuffer).toHaveBeenCalledWith({ milliseconds: 2000 });

    // Rejected IPC returns false instead of throwing
    fbMock.dsp.addDsp.mockRejectedValueOnce(new Error('host busy'));
    expect(await addDspToChain('{fail}')).toBe(false);
  });

  it('detects installed audiophile components and caches the result', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getComponents.mockResolvedValue({
      success: true,
      components: [
        { filename: 'foo_out_asio.dll', name: 'ASIO Output', version: '2.2.1' },
        { fileName: 'foo_input_sacd.dll', name: 'Super Audio CD Decoder', version: '1.5.10' },
        { filename: 'foo_dsp_resampler.dll', name: 'SoX Resampler', version: '0.8.3' },
      ],
    });

    const first = await fetchAudiophileComponents();
    const second = await fetchAudiophileComponents();
    expect(first).toBe(second);
    expect(fbMock.config.getComponents).toHaveBeenCalledTimes(1);

    const byId = new Map(first.map((c) => [c.id, c]));
    expect(byId.get('asio')?.installed).toBe(true);
    expect(byId.get('asio')?.version).toBe('2.2.1');
    expect(byId.get('sacd')?.installed).toBe(true);
    expect(byId.get('sox')?.installed).toBe(true);
    expect(byId.get('convolver')?.installed).toBe(false);
  });

  it('reports failedDomains in fetchAudioEngineSnapshot and never caches failed getComponents responses', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.dsp.getChain.mockRejectedValueOnce(new Error('DSP timeout'));
    fbMock.replaygain.getSettings.mockResolvedValueOnce({ success: false });

    const degraded = await fetchAudioEngineSnapshot(false);
    expect(degraded.failedDomains).toEqual(expect.arrayContaining(['dsp', 'replaygain']));

    // 1) Unsuccessful getComponents response must reject and NOT populate cache
    fbMock.config.getComponents.mockResolvedValueOnce({ success: false });
    await expect(fetchAudiophileComponents()).rejects.toThrow(/components/i);

    // 2) Rejected getComponents must reject and NOT populate cache
    fbMock.config.getComponents.mockRejectedValueOnce(new Error('Host busy'));
    await expect(fetchAudiophileComponents()).rejects.toThrow('Host busy');

    // 3) Subsequent healthy call succeeds and caches properly
    fbMock.config.getComponents.mockResolvedValueOnce({
      success: true,
      components: [{ filename: 'foo_out_asio.dll', name: 'ASIO Output', version: '2.3.0' }],
    });
    const loaded = await fetchAudiophileComponents();
    expect(loaded.find((c) => c.id === 'asio')?.installed).toBe(true);
    expect(fbMock.config.getComponents).toHaveBeenCalledTimes(3);

    const cached = await fetchAudiophileComponents();
    expect(cached).toBe(loaded);
    expect(fbMock.config.getComponents).toHaveBeenCalledTimes(3);
  });

  it('wraps audio spectrum/stream/console event subscriptions and logs setter IPC rejections safely', async () => {
    // Offline guards
    fbMock.isAvailable.mockReturnValue(false);
    expect(subscribeAudioSpectrum(vi.fn())).toBeNull();
    expect(subscribeAudioStream()).toBeNull();
    const noopUnsub = subscribeAudioConsoleEvents(vi.fn());
    expect(() => noopUnsub()).not.toThrow();

    // Online subscriptions (both bins & default spectrum modes, stream, and console events)
    fbMock.isAvailable.mockReturnValue(true);
    const binsSub = subscribeAudioSpectrum(vi.fn(), { output: 'bins', fftSize: 2048 });
    expect(binsSub).not.toBeNull();
    const bandsSub = subscribeAudioSpectrum(vi.fn(), { fftSize: 1024 });
    expect(bandsSub).not.toBeNull();
    const stream = subscribeAudioStream({ interval: 0.05 });
    expect(stream).not.toBeNull();
    expect(fbMock.audio.subscribeSpectrum).toHaveBeenCalledTimes(2);
    expect(fbMock.audio.subscribeStream).toHaveBeenCalledTimes(1);

    const onExternal = vi.fn();
    const unsubEvents = subscribeAudioConsoleEvents(onExternal);
    fbMock.emit('audio:dspPresetChanged');
    fbMock.emit('audio:replaygainModeChanged');
    expect(onExternal).toHaveBeenCalledTimes(2);
    unsubEvents();
    fbMock.emit('audio:dspPresetChanged');
    expect(onExternal).toHaveBeenCalledTimes(2);

    // Snapshot domain failure reporting for presets & availableDsps
    fbMock.dsp.getPresets.mockRejectedValueOnce(new Error('presets down'));
    fbMock.dsp.getAvailable.mockResolvedValueOnce({ success: false });
    const partial = await fetchAudioEngineSnapshot(true);
    expect(partial.failedDomains).toEqual(expect.arrayContaining(['dsp-presets', 'dsp-available']));

    // Setter rejection fallbacks
    fbMock.replaygain.setMode.mockRejectedValue(new Error('RG boom'));
    fbMock.replaygain.setPreamp.mockRejectedValue(new Error('Preamp boom'));
    fbMock.dsp.applyPreset.mockRejectedValue(new Error('Preset boom'));
    fbMock.dsp.setChain.mockRejectedValue(new Error('Chain boom'));
    fbMock.dsp.removeDsp.mockRejectedValue(new Error('Remove boom'));
    fbMock.dsp.moveDsp.mockRejectedValue(new Error('Move boom'));
    fbMock.config.setOutputBuffer.mockRejectedValue(new Error('Buffer boom'));
    fbMock.replaygain.scan.mockRejectedValue(new Error('Scan boom'));
    fbMock.replaygain.clear.mockRejectedValue(new Error('Clear boom'));

    expect(await setReplayGainSource('album', 'gain')).toBe(false);
    expect(await setReplayGainProcessing('album', 'gain')).toBe(false);
    expect(await setReplayGainPreamp(undefined, undefined)).toBe(false);
    expect(await applyDspPreset(0)).toBe(false);
    expect(await clearDspChain()).toBe(false);
    expect(await restoreDspChain(['{a}'])).toBe(false);
    expect(await removeDspFromChain(0)).toBe(false);
    expect(await moveDspInChain(0, 1)).toBe(false);
    expect(await setOutputBufferMs(250)).toBe(false);
    expect(await scanReplayGain(['a.flac'])).toBe(false);
    expect(await clearReplayGain(['a.flac'])).toBe(false);
  });

  it('fetches complete host runtime capabilities in parallel and caches healthy snapshots', async () => {
    fbMock.isAvailable.mockReturnValue(false);
    const offline = await fetchHostRuntimeCapabilities();
    expect(offline).toEqual({
      available: false,
      versionInfo: null,
      outputEntries: [],
      outputDevices: [],
      components: [],
      inputFormats: [],
      failedDomains: [],
    });

    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getVersionInfo.mockResolvedValue({
      success: true,
      version: 'foobar2000 v2.24.3',
      foobar2000: 'foobar2000 v2.24.3',
      versionFull: 'foobar2000',
      is64bit: true,
      isPortable: true,
      plugin: { name: 'foo_ui_webview2', version: '1.4.2' },
      profilePath: 'C:\\foobar2000\\profile',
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
          name: 'USB Audio DAC',
          entry: 'WASAPI (exclusive)',
          entryGuid: '{wasapi-excl}',
        },
      ],
    });
    fbMock.discovery.getComponents.mockResolvedValue({
      success: true,
      count: 1,
      components: [
        {
          filename: 'foo_input_sacd.dll',
          name: 'Super Audio CD Decoder',
          version: '1.5.10',
          about: 'SACD ISO/DSF/DFF decoder',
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

    const first = await fetchHostRuntimeCapabilities();
    expect(first.available).toBe(true);
    expect(first.failedDomains).toEqual([]);
    expect(first.versionInfo).toEqual({
      version: 'foobar2000 v2.24.3',
      foobar2000: 'foobar2000 v2.24.3',
      versionFull: 'foobar2000',
      is64bit: true,
      isPortable: true,
      plugin: { name: 'foo_ui_webview2', version: '1.4.2' },
      profilePath: 'C:\\foobar2000\\profile',
    });
    expect(first.outputEntries).toHaveLength(1);
    expect(first.outputDevices).toHaveLength(1);
    expect(first.components).toHaveLength(1);
    expect(first.inputFormats).toHaveLength(2);

    // Cached on second call
    const second = await fetchHostRuntimeCapabilities();
    expect(second).toBe(first);
    expect(fbMock.config.getVersionInfo).toHaveBeenCalledTimes(1);
    expect(fbMock.config.getComponents).not.toHaveBeenCalled();

    // Cache clear forces fresh IPC
    clearHostRuntimeCapabilitiesCache();
    await fetchHostRuntimeCapabilities();
    expect(fbMock.config.getVersionInfo).toHaveBeenCalledTimes(2);
  });

  it('preserves is64bit: false accurately and isolates partial IPC failures without fabricating data', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getVersionInfo.mockResolvedValueOnce({
      success: true,
      version: 'foobar2000 v2.1.5',
      foobar2000: 'foobar2000 v2.1.5',
      versionFull: 'foobar2000',
      is64bit: false,
      isPortable: false,
      plugin: { name: 'foo_ui_webview2', version: '1.3.0' },
      profilePath: 'C:\\Users\\Audio\\AppData\\Roaming\\foobar2000',
    });
    fbMock.output.getEntries.mockResolvedValueOnce({ success: false, error: 'output unavailable' });
    fbMock.output.getDevices.mockResolvedValueOnce({
      success: true,
      count: 1,
      devices: [{ guid: '{d1}', name: 'Speakers', entry: 'Default', entryGuid: '{default-out}' }],
    });
    fbMock.discovery.getComponents.mockRejectedValueOnce(new Error('discovery timeout'));
    fbMock.discovery.getInputFormats.mockResolvedValueOnce({
      success: true,
      count: 1,
      fileTypes: [{ name: 'FLAC', mask: '*.FLAC', index: 0 }],
    });

    const partial = await fetchHostRuntimeCapabilities();
    expect(partial.available).toBe(true);
    expect(partial.versionInfo?.is64bit).toBe(false);
    expect(partial.versionInfo?.isPortable).toBe(false);
    expect(partial.outputEntries).toEqual([]);
    expect(partial.outputDevices).toHaveLength(1);
    expect(partial.components).toEqual([]);
    expect(partial.inputFormats).toHaveLength(1);
    expect(partial.failedDomains).toEqual(['output-entries', 'components']);

    // Partial failures MUST NOT be cached; next call retries and reports versionInfo: null if getVersionInfo fails
    fbMock.config.getVersionInfo.mockResolvedValueOnce({ success: false, error: 'unsupported' });
    fbMock.output.getEntries.mockResolvedValueOnce({ success: true, count: 0, entries: [] });
    fbMock.discovery.getComponents.mockResolvedValueOnce({
      success: true,
      count: 0,
      components: [],
    });

    const retried = await fetchHostRuntimeCapabilities();
    expect(retried.versionInfo).toBeNull();
    expect(retried.failedDomains).toEqual(['version']);
    expect(fbMock.config.getVersionInfo).toHaveBeenCalledTimes(2);

    // Cover output-devices, input-formats, and discovery.getComponents failure branches
    fbMock.config.getVersionInfo.mockRejectedValueOnce(new Error('version boom'));
    fbMock.output.getEntries.mockRejectedValueOnce(new Error('entries boom'));
    fbMock.output.getDevices.mockResolvedValueOnce({ success: false, error: 'devices failed' });
    fbMock.discovery.getComponents.mockResolvedValueOnce({ success: false, error: 'comps failed' });
    fbMock.discovery.getInputFormats.mockRejectedValueOnce(new Error('formats boom'));

    const allFailed = await fetchHostRuntimeCapabilities(true);
    expect(allFailed.versionInfo).toBeNull();
    expect(allFailed.outputEntries).toEqual([]);
    expect(allFailed.outputDevices).toEqual([]);
    expect(allFailed.components).toEqual([]);
    expect(allFailed.inputFormats).toEqual([]);
    expect(allFailed.failedDomains).toEqual([
      'version',
      'output-entries',
      'output-devices',
      'components',
      'input-formats',
    ]);
  });

  it('falls back to fb.config.getComponents ONLY when fb.discovery.getComponents does not exist', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.config.getVersionInfo.mockResolvedValue({
      success: true,
      version: 'foobar2000 v2.24',
      foobar2000: 'foobar2000 v2.24',
      versionFull: 'foobar2000',
      is64bit: true,
      isPortable: true,
      plugin: { name: 'foo_ui_webview2', version: '1.4.0' },
      profilePath: 'C:\\fb2k',
    });
    fbMock.config.getComponents
      .mockResolvedValueOnce({
        success: true,
        components: [{ fileName: 'foo_dsp_std.dll', name: 'Standard DSP Array', version: '2.24' }],
      })
      .mockResolvedValueOnce({ success: false, error: 'legacy components failed' });

    const originalGetComponents = fbMock.discovery.getComponents;
    try {
      // Simulate older SDK build lacking discovery.getComponents
      Object.defineProperty(fbMock.discovery, 'getComponents', {
        value: undefined,
        configurable: true,
        writable: true,
      });

      const caps = await fetchHostRuntimeCapabilities();
      expect(caps.failedDomains).toEqual([]);
      expect(fbMock.config.getComponents).toHaveBeenCalledTimes(1);
      expect(caps.components).toEqual([
        {
          filename: 'foo_dsp_std.dll',
          name: 'Standard DSP Array',
          version: '2.24',
          about: '',
        },
      ]);

      const failedFallback = await fetchHostRuntimeCapabilities(true);
      expect(failedFallback.components).toEqual([]);
      expect(failedFallback.failedDomains).toEqual(['components']);
    } finally {
      Object.defineProperty(fbMock.discovery, 'getComponents', {
        value: originalGetComponents,
        configurable: true,
        writable: true,
      });
    }
  });
});
