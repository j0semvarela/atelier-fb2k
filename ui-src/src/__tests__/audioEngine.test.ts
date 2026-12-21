import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';
import { clearDiagLog, getDiagEntries } from '@/services/diagLog';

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
  clearDspChain,
  clearHostRuntimeCapabilitiesCache,
  clearReplayGain,
  fetchAudioEngineSnapshot,
  fetchHostRuntimeCapabilities,
  hasAudioStreamSupport,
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
    clearHostRuntimeCapabilitiesCache();
    clearDiagLog();
  });

  afterEach(() => {
    clearDiagLog();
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

  it('reports failedDomains in fetchAudioEngineSnapshot', async () => {
    fbMock.isAvailable.mockReturnValue(true);
    fbMock.dsp.getChain.mockRejectedValueOnce(new Error('DSP timeout'));
    fbMock.replaygain.getSettings.mockResolvedValueOnce({ success: false });

    const degraded = await fetchAudioEngineSnapshot(false);
    expect(degraded.failedDomains).toEqual(['replaygain', 'dsp']);
    expect(getDiagEntries()).toEqual([
      expect.objectContaining({
        scope: 'audio-console',
        level: 'warn',
        message: 'Failed to read ReplayGain settings',
        detail: 'success=false',
      }),
      expect.objectContaining({
        scope: 'audio-console',
        level: 'warn',
        message: 'Failed to read active DSP chain',
        detail: 'DSP timeout',
      }),
    ]);
  });

  it('wraps audio spectrum/stream/console event subscriptions and logs setter IPC rejections safely', async () => {
    // Offline guards
    fbMock.isAvailable.mockReturnValue(false);
    expect(subscribeAudioSpectrum(vi.fn())).toBeNull();
    expect(subscribeAudioStream()).toBeNull();
    const noopUnsub = subscribeAudioConsoleEvents(vi.fn());
    expect(noopUnsub()).toBeUndefined();
    expect(fbMock.listenerCount()).toBe(0);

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
    fbMock.emit('audio:outputDeviceChanged');
    expect(onExternal).toHaveBeenCalledTimes(3);
    unsubEvents();
    fbMock.emit('audio:dspPresetChanged');
    fbMock.emit('audio:outputDeviceChanged');
    expect(onExternal).toHaveBeenCalledTimes(3);

    // Snapshot domain failure reporting for presets & availableDsps
    fbMock.dsp.getPresets.mockRejectedValueOnce(new Error('presets down'));
    fbMock.dsp.getAvailable.mockResolvedValueOnce({ success: false });
    const partial = await fetchAudioEngineSnapshot(true);
    expect(partial.failedDomains).toEqual(expect.arrayContaining(['dsp-presets', 'dsp-available']));

    // Setter rejection fallbacks (TM-024: assert exact diagLog entries by level, scope, message, detail)
    clearDiagLog();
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

    const setterEntries = getDiagEntries();
    expect(setterEntries).toHaveLength(11);
    expect(setterEntries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to update ReplayGain source mode',
          detail: 'RG boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to update ReplayGain processing mode',
          detail: 'RG boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to update ReplayGain preamp',
          detail: 'Preamp boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to apply DSP preset',
          detail: 'Preset boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to clear DSP chain',
          detail: 'Chain boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to restore DSP chain',
          detail: 'Chain boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to remove DSP from chain',
          detail: 'Remove boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to move DSP in chain',
          detail: 'Move boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to set output buffer length',
          detail: 'Buffer boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to start ReplayGain scan',
          detail: 'Scan boom',
        }),
        expect.objectContaining({
          level: 'warn',
          scope: 'audio-console',
          message: 'Failed to clear ReplayGain tags',
          detail: 'Clear boom',
        }),
      ]),
    );
  });

  // --- Ola 4A: TM-051 ---
  it('[TM-051] detects audio stream support accurately across host availability and SDK shape', () => {
    fbMock.isAvailable.mockReturnValue(false);
    expect(hasAudioStreamSupport()).toBe(false);

    fbMock.isAvailable.mockReturnValue(true);
    expect(hasAudioStreamSupport()).toBe(true);

    const originalSubscribe = fbMock.audio.subscribeStream;
    try {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      expect(hasAudioStreamSupport()).toBe(false);
    } finally {
      Object.defineProperty(fbMock.audio, 'subscribeStream', {
        value: originalSubscribe,
        configurable: true,
        writable: true,
      });
    }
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

  // --- Ola 1B: EM-021 ---
  it('[EM-021] guards cachedHostCapabilities with generation counter and deduplicates concurrent non-forced fetches', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    const makeVersion = (ver: string) => ({
      success: true as const,
      version: ver,
      foobar2000: ver,
      versionFull: 'foobar2000',
      is64bit: true,
      isPortable: true,
      plugin: { name: 'foo_ui_webview2', version: '2.3.0' },
    });

    // 1) Slow non-forced fetch must NOT overwrite cache after clearHostRuntimeCapabilitiesCache()
    const slowVersion = createDeferred<ReturnType<typeof makeVersion>>();
    fbMock.config.getVersionInfo
      .mockReturnValueOnce(slowVersion.promise)
      .mockResolvedValueOnce(makeVersion('foobar2000 v2.25.0-fresh'));

    const pSlow1 = fetchHostRuntimeCapabilities(false);
    const pSlow2 = fetchHostRuntimeCapabilities(false);
    await Promise.resolve();
    // Concurrent non-forced fetches share the same in-flight IPC wave
    expect(fbMock.config.getVersionInfo).toHaveBeenCalledTimes(1);

    clearHostRuntimeCapabilitiesCache();

    // Resolve slow fetch AFTER cache clear -> must NOT poison cachedHostCapabilities
    slowVersion.resolve(makeVersion('foobar2000 v2.24.0-stale'));
    const [res1, res2] = await Promise.all([pSlow1, pSlow2]);
    expect(res1.versionInfo?.version).toBe('foobar2000 v2.24.0-stale');
    expect(res2.versionInfo?.version).toBe('foobar2000 v2.24.0-stale');

    const freshAfterClear = await fetchHostRuntimeCapabilities(false);
    expect(freshAfterClear.versionInfo?.version).toBe('foobar2000 v2.25.0-fresh');
    expect(fbMock.config.getVersionInfo).toHaveBeenCalledTimes(2);

    // 2) Slow non-forced fetch superseded by forceRefresh=true must NOT clobber newer cached data
    clearHostRuntimeCapabilitiesCache();
    const slowOlder = createDeferred<ReturnType<typeof makeVersion>>();
    fbMock.config.getVersionInfo
      .mockReturnValueOnce(slowOlder.promise)
      .mockResolvedValueOnce(makeVersion('foobar2000 v2.26.0-forced'));

    const olderPromise = fetchHostRuntimeCapabilities(false);
    const forcedResult = await fetchHostRuntimeCapabilities(true);
    expect(forcedResult.versionInfo?.version).toBe('foobar2000 v2.26.0-forced');

    slowOlder.resolve(makeVersion('foobar2000 v2.20.0-obsolete'));
    await olderPromise;

    const cached = await fetchHostRuntimeCapabilities(false);
    expect(cached.versionInfo?.version).toBe('foobar2000 v2.26.0-forced');
  });

  // --- Ola 1B: EM-076 ---
  it('[EM-076] handles fb.ready() late injection, pre-ready unsubscribe, rejection/false resolution, and returns non-shared snapshot copy offline', async () => {
    // 1) Offline fetchAudioEngineSnapshot returns a fresh copy (mutating arrays does NOT corrupt INITIAL_AUDIO_ENGINE)
    fbMock.isAvailable.mockReturnValue(false);
    const snapA = await fetchAudioEngineSnapshot(false);
    const snapB = await fetchAudioEngineSnapshot(false);
    expect(snapA).not.toBe(INITIAL_AUDIO_ENGINE);
    expect(snapA.dsps).not.toBe(INITIAL_AUDIO_ENGINE.dsps);
    expect(snapA.failedDomains).not.toBe(snapB.failedDomains);
    snapA.failedDomains.push('mutated');
    expect(INITIAL_AUDIO_ENGINE.failedDomains).toEqual([]);
    expect(snapB.failedDomains).toEqual([]);

    // 2a) subscribeAudioConsoleEvents late injection success: false -> ready() -> true
    const readySuccess = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(readySuccess.promise);
    const onLate = vi.fn();
    const unsubLate = subscribeAudioConsoleEvents(onLate);
    expect(fbMock.listenerCount('audio:dspPresetChanged')).toBe(0);

    fbMock.isAvailable.mockReturnValue(true);
    readySuccess.resolve(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(fbMock.listenerCount('audio:dspPresetChanged')).toBe(1);
    fbMock.emit('audio:dspPresetChanged');
    expect(onLate).toHaveBeenCalledTimes(1);
    unsubLate();
    expect(fbMock.listenerCount('audio:dspPresetChanged')).toBe(0);

    // 2b) Unsubscribe before ready() resolves -> 0 leaked listeners
    fbMock.isAvailable.mockReturnValue(false);
    const readyCancelled = createDeferred<boolean>();
    fbMock.ready.mockReturnValueOnce(readyCancelled.promise);
    const onCancelled = vi.fn();
    const unsubEarly = subscribeAudioConsoleEvents(onCancelled);
    unsubEarly();

    fbMock.isAvailable.mockReturnValue(true);
    readyCancelled.resolve(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount('audio:dspPresetChanged')).toBe(0);
    expect(onCancelled).not.toHaveBeenCalled();

    // 2c) ready() rejects or resolves false / isAvailable stays false -> 0 listeners, 0 unhandled rejections
    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockResolvedValueOnce(false);
    const unsubFalse = subscribeAudioConsoleEvents(vi.fn());
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);
    unsubFalse();

    fbMock.isAvailable.mockReturnValue(false);
    fbMock.ready.mockRejectedValueOnce(new Error('bridge timeout'));
    const unsubRejected = subscribeAudioConsoleEvents(vi.fn());
    await Promise.resolve();
    await Promise.resolve();
    expect(fbMock.listenerCount()).toBe(0);
    unsubRejected();
  });

  // --- Ola 1B: EM-077 ---
  it('[EM-077] rejects non-finite preamp/buffer inputs without IPC and propagates res.code/res.error into diagLog', async () => {
    fbMock.isAvailable.mockReturnValue(true);

    // 1) Non-finite ReplayGain preamp & output buffer must fail cleanly without calling IPC
    expect(await setReplayGainPreamp(Number.NaN, 0)).toBe(false);
    expect(await setReplayGainPreamp(0, Number.POSITIVE_INFINITY)).toBe(false);
    expect(await setReplayGainPreamp(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(fbMock.replaygain.setPreamp).not.toHaveBeenCalled();

    expect(await setOutputBufferMs(Number.NaN)).toBe(false);
    expect(await setOutputBufferMs(Number.POSITIVE_INFINITY)).toBe(false);
    expect(await setOutputBufferMs(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(fbMock.config.setOutputBuffer).not.toHaveBeenCalled();
    expect(getDiagEntries().length).toBeGreaterThanOrEqual(2);

    // 2) Propagate res.code and res.error in diagLog instead of bare 'success=false'
    clearDiagLog();
    fbMock.replaygain.getSettings.mockResolvedValueOnce({
      success: false,
      code: 'NOT_SUPPORTED',
      error: 'ReplayGain subsystem disabled',
    });
    fbMock.dsp.getChain.mockResolvedValueOnce({
      success: false,
      code: 'OPERATION_FAILED',
      error: 'DSP lock held',
    });
    await fetchAudioEngineSnapshot(false);

    const details = getDiagEntries()
      .map((e) => e.detail ?? '')
      .join(' | ');
    expect(details).toContain('NOT_SUPPORTED');
    expect(details).toContain('ReplayGain subsystem disabled');
    expect(details).toContain('OPERATION_FAILED');
    expect(details).toContain('DSP lock held');

    clearDiagLog();
    fbMock.config.getVersionInfo.mockResolvedValueOnce({
      success: false,
      code: 'NOT_FOUND',
      error: 'Version endpoint missing',
    });
    fbMock.output.getEntries.mockResolvedValueOnce({
      success: false,
      code: 'TIMEOUT',
      error: 'Output enumeration timed out',
    });
    await fetchHostRuntimeCapabilities(true);

    const capDetails = getDiagEntries()
      .map((e) => e.detail ?? '')
      .join(' | ');
    expect(capDetails).toContain('NOT_FOUND');
    expect(capDetails).toContain('Version endpoint missing');
    expect(capDetails).toContain('TIMEOUT');
    expect(capDetails).toContain('Output enumeration timed out');
  });
});
