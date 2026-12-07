import { vi } from 'vitest';

export interface MockFbSdk {
  isAvailable: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  config: {
    getOutputConfig: ReturnType<typeof vi.fn>;
    getOutputDevices: ReturnType<typeof vi.fn>;
    setOutputDevice: ReturnType<typeof vi.fn>;
    setOutputBuffer: ReturnType<typeof vi.fn>;
    getComponents: ReturnType<typeof vi.fn>;
  };
  dsp: {
    getChain: ReturnType<typeof vi.fn>;
    getPresets: ReturnType<typeof vi.fn>;
    getAvailable: ReturnType<typeof vi.fn>;
    applyPreset: ReturnType<typeof vi.fn>;
    setChain: ReturnType<typeof vi.fn>;
    addDsp: ReturnType<typeof vi.fn>;
    removeDsp: ReturnType<typeof vi.fn>;
    moveDsp: ReturnType<typeof vi.fn>;
  };
  replaygain: {
    getSettings: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    setMode: ReturnType<typeof vi.fn>;
    setPreamp: ReturnType<typeof vi.fn>;
    scan: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  };
  titleformat: {
    eval: ReturnType<typeof vi.fn>;
    evalFieldsBatch: ReturnType<typeof vi.fn>;
  };
  audio: {
    decodePcm: ReturnType<typeof vi.fn>;
  };
  artwork: {
    getFb2kUrlByPathBatch: ReturnType<typeof vi.fn>;
    getFb2kUrlByPath: ReturnType<typeof vi.fn>;
    getFb2kUrl: ReturnType<typeof vi.fn>;
    getCurrent: ReturnType<typeof vi.fn>;
  };
}

export function createMockFbSdk(): MockFbSdk {
  return {
    isAvailable: vi.fn(() => false),
    on: vi.fn(() => () => {}),
    config: {
      getOutputConfig: vi.fn(async () => ({ success: false })),
      getOutputDevices: vi.fn(async () => ({ success: true, devices: [] })),
      setOutputDevice: vi.fn(async () => ({ success: true })),
      setOutputBuffer: vi.fn(async () => ({ success: true })),
      getComponents: vi.fn(async () => ({ success: true, components: [] })),
    },
    dsp: {
      getChain: vi.fn(async () => ({
        success: true,
        dsps: [],
        activePreset: '',
        activePresetIndex: -1,
      })),
      getPresets: vi.fn(async () => ({ success: true, presets: [] })),
      getAvailable: vi.fn(async () => ({ success: true, dsps: [] })),
      applyPreset: vi.fn(async () => ({ success: true })),
      setChain: vi.fn(async () => ({ success: true })),
      addDsp: vi.fn(async () => ({ success: true })),
      removeDsp: vi.fn(async () => ({ success: true })),
      moveDsp: vi.fn(async () => ({ success: true })),
    },
    replaygain: {
      getSettings: vi.fn(async () => ({
        success: true,
        sourceMode: 'none' as const,
        processingMode: 'none' as const,
        preampWithRg: 0,
        preampWithoutRg: 0,
      })),
      get: vi.fn(async () => ({ success: true, results: [] })),
      setMode: vi.fn(async () => ({ success: true })),
      setPreamp: vi.fn(async () => ({ success: true })),
      scan: vi.fn(async () => ({ success: true })),
      clear: vi.fn(async () => ({ success: true })),
    },
    titleformat: {
      eval: vi.fn(async () => ({ success: true, result: '' })),
      evalFieldsBatch: vi.fn(async () => ({ success: true, results: [] })),
    },
    audio: {
      decodePcm: vi.fn(async () => {
        throw new Error('decodePcm mock not configured');
      }),
    },
    artwork: {
      getFb2kUrlByPathBatch: vi.fn(async () => ({ success: true, artworks: [] })),
      getFb2kUrlByPath: vi.fn(async () => ({ success: false, available: false })),
      getFb2kUrl: vi.fn(async () => ({ success: false, available: false })),
      getCurrent: vi.fn(async () => ({ success: false, available: false })),
    },
  };
}

export const mockFbSdk = createMockFbSdk();

export function resetMockFbSdk(sdk: MockFbSdk = mockFbSdk): void {
  sdk.isAvailable.mockReset().mockReturnValue(false);
  sdk.on.mockReset().mockReturnValue(() => {});
  sdk.config.getOutputConfig.mockReset().mockResolvedValue({ success: false });
  sdk.config.getOutputDevices.mockReset().mockResolvedValue({ success: true, devices: [] });
  sdk.config.setOutputDevice.mockReset().mockResolvedValue({ success: true });
  sdk.config.setOutputBuffer.mockReset().mockResolvedValue({ success: true });
  sdk.config.getComponents.mockReset().mockResolvedValue({ success: true, components: [] });
  sdk.dsp.getChain.mockReset().mockResolvedValue({
    success: true,
    dsps: [],
    activePreset: '',
    activePresetIndex: -1,
  });
  sdk.dsp.getPresets.mockReset().mockResolvedValue({ success: true, presets: [] });
  sdk.dsp.getAvailable.mockReset().mockResolvedValue({ success: true, dsps: [] });
  sdk.dsp.applyPreset.mockReset().mockResolvedValue({ success: true });
  sdk.dsp.setChain.mockReset().mockResolvedValue({ success: true });
  sdk.dsp.addDsp.mockReset().mockResolvedValue({ success: true });
  sdk.dsp.removeDsp.mockReset().mockResolvedValue({ success: true });
  sdk.dsp.moveDsp.mockReset().mockResolvedValue({ success: true });
  sdk.replaygain.getSettings.mockReset().mockResolvedValue({
    success: true,
    sourceMode: 'none',
    processingMode: 'none',
    preampWithRg: 0,
    preampWithoutRg: 0,
  });
  sdk.replaygain.get.mockReset().mockResolvedValue({ success: true, results: [] });
  sdk.replaygain.setMode.mockReset().mockResolvedValue({ success: true });
  sdk.replaygain.setPreamp.mockReset().mockResolvedValue({ success: true });
  sdk.replaygain.scan.mockReset().mockResolvedValue({ success: true });
  sdk.replaygain.clear.mockReset().mockResolvedValue({ success: true });
  sdk.titleformat.eval.mockReset().mockResolvedValue({ success: true, result: '' });
  sdk.titleformat.evalFieldsBatch.mockReset().mockResolvedValue({ success: true, results: [] });
  sdk.audio.decodePcm.mockReset().mockRejectedValue(new Error('decodePcm mock not configured'));
  sdk.artwork.getFb2kUrlByPathBatch.mockReset().mockResolvedValue({ success: true, artworks: [] });
  sdk.artwork.getFb2kUrlByPath
    .mockReset()
    .mockResolvedValue({ success: false, available: false });
  sdk.artwork.getFb2kUrl.mockReset().mockResolvedValue({ success: false, available: false });
  sdk.artwork.getCurrent.mockReset().mockResolvedValue({ success: false, available: false });
}
