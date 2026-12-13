import fb from 'foo-webview-sdk';
import type {
  AudioSpectrumPayload,
  AudioSubscribeSpectrumParams,
  PcmStream,
  PcmStreamOptions,
  SpectrumBinsFrame,
  SpectrumSubscription,
} from 'foo-webview-sdk';
import { logDiag } from '@/services/diagLog';
import { clamp } from '@/utils/math';

export type RgSourceMode = 'none' | 'track' | 'album' | 'auto';
export type RgProcessingMode = 'none' | 'gain' | 'gain_and_peak' | 'peak';

export interface ActiveDspNode {
  index: number;
  guid: string;
  name: string;
}

export interface DspPresetItem {
  index: number;
  name: string;
  active: boolean;
}

export interface AvailableDspItem {
  guid: string;
  name: string;
  hasConfig: boolean;
}

export interface AudiophileComponentStatus {
  id: string;
  label: string;
  role: string;
  installed: boolean;
  version?: string;
}

export interface AudioEngineSnapshot {
  rgSourceMode: RgSourceMode;
  rgProcessingMode: RgProcessingMode;
  preampWithRg: number;
  preampWithoutRg: number;
  dsps: ActiveDspNode[];
  activePreset: string | null;
  activePresetIndex: number;
  presets: DspPresetItem[];
  availableDsps: AvailableDspItem[];
  failedDomains: string[];
}

export const INITIAL_AUDIO_ENGINE: AudioEngineSnapshot = {
  rgSourceMode: 'none',
  rgProcessingMode: 'none',
  preampWithRg: 0,
  preampWithoutRg: 0,
  dsps: [],
  activePreset: null,
  activePresetIndex: -1,
  presets: [],
  availableDsps: [],
  failedDomains: [],
};

export function subscribeAudioSpectrum(
  callback: (frame: SpectrumBinsFrame) => void,
  options: AudioSubscribeSpectrumParams & { output: 'bins' },
): SpectrumSubscription | null;
export function subscribeAudioSpectrum(
  callback: (frame: AudioSpectrumPayload) => void,
  options?: AudioSubscribeSpectrumParams,
): SpectrumSubscription | null;
export function subscribeAudioSpectrum(
  callback: ((frame: SpectrumBinsFrame) => void) | ((frame: AudioSpectrumPayload) => void),
  options?: AudioSubscribeSpectrumParams,
): SpectrumSubscription | null {
  if (!fb.isAvailable()) return null;
  if (options?.output === 'bins') {
    return fb.audio.subscribeSpectrum(
      callback as (frame: SpectrumBinsFrame) => void,
      options as AudioSubscribeSpectrumParams & { output: 'bins' },
    );
  }
  return fb.audio.subscribeSpectrum(callback as (frame: AudioSpectrumPayload) => void, options);
}

export function subscribeAudioStream(options?: PcmStreamOptions): PcmStream | null {
  if (!fb.isAvailable()) return null;
  return fb.audio.subscribeStream(options);
}

export function subscribeAudioConsoleEvents(onExternalChange: () => void): () => void {
  if (!fb.isAvailable()) return () => {};
  const unsubs = [
    fb.on('audio:dspPresetChanged', onExternalChange),
    fb.on('audio:replaygainModeChanged', onExternalChange),
  ];
  return () => {
    for (const u of unsubs) u();
  };
}

export async function fetchAudioEngineSnapshot(
  includeAvailable = false,
): Promise<AudioEngineSnapshot> {
  if (!fb.isAvailable()) return INITIAL_AUDIO_ENGINE;

  const [rgRes, chainRes, presetsRes, availRes] = await Promise.allSettled([
    fb.replaygain.getSettings(),
    fb.dsp.getChain(),
    fb.dsp.getPresets(),
    includeAvailable ? fb.dsp.getAvailable() : Promise.resolve(null),
  ]);

  const failedDomains: string[] = [];
  const snap: AudioEngineSnapshot = {
    ...INITIAL_AUDIO_ENGINE,
    dsps: [],
    presets: [],
    availableDsps: [],
    failedDomains,
  };

  if (rgRes.status === 'fulfilled' && rgRes.value.success) {
    snap.rgSourceMode = rgRes.value.sourceMode;
    snap.rgProcessingMode = rgRes.value.processingMode;
    snap.preampWithRg = Number.isFinite(rgRes.value.preampWithRg) ? rgRes.value.preampWithRg : 0;
    snap.preampWithoutRg = Number.isFinite(rgRes.value.preampWithoutRg)
      ? rgRes.value.preampWithoutRg
      : 0;
  } else {
    failedDomains.push('replaygain');
    logDiag(
      'audio-console',
      'Failed to read ReplayGain settings',
      rgRes.status === 'rejected' ? rgRes.reason : 'success=false',
    );
  }

  if (chainRes.status === 'fulfilled' && chainRes.value.success) {
    snap.dsps = Array.isArray(chainRes.value.dsps) ? chainRes.value.dsps : [];
    snap.activePreset = chainRes.value.activePreset || null;
    snap.activePresetIndex =
      typeof chainRes.value.activePresetIndex === 'number' ? chainRes.value.activePresetIndex : -1;
  } else {
    failedDomains.push('dsp');
    logDiag(
      'audio-console',
      'Failed to read active DSP chain',
      chainRes.status === 'rejected' ? chainRes.reason : 'success=false',
    );
  }

  if (presetsRes.status === 'fulfilled' && presetsRes.value.success) {
    snap.presets = Array.isArray(presetsRes.value.presets) ? presetsRes.value.presets : [];
  } else {
    failedDomains.push('dsp-presets');
    logDiag(
      'audio-console',
      'Failed to read DSP presets',
      presetsRes.status === 'rejected' ? presetsRes.reason : 'success=false',
    );
  }

  if (includeAvailable) {
    if (availRes.status === 'fulfilled' && availRes.value && availRes.value.success) {
      snap.availableDsps = Array.isArray(availRes.value.dsps) ? availRes.value.dsps : [];
    } else {
      failedDomains.push('dsp-available');
      logDiag(
        'audio-console',
        'Failed to read available DSP processors',
        availRes.status === 'rejected' ? availRes.reason : 'success=false',
      );
    }
  }

  return snap;
}

export async function setReplayGainSource(
  sourceMode: RgSourceMode,
  currentProcessing: RgProcessingMode,
): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    // When turning ReplayGain ON from a 'none' processing mode, enable gain + clip prevention
    const nextProc: RgProcessingMode =
      sourceMode === 'none'
        ? currentProcessing
        : currentProcessing === 'none'
          ? 'gain_and_peak'
          : currentProcessing;
    const res = await fb.replaygain.setMode(sourceMode, nextProc);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to update ReplayGain source mode', err);
    return false;
  }
}

export async function setReplayGainProcessing(
  sourceMode: RgSourceMode,
  processingMode: RgProcessingMode,
): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.replaygain.setMode(sourceMode, processingMode);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to update ReplayGain processing mode', err);
    return false;
  }
}

export async function setReplayGainPreamp(withRg?: number, withoutRg?: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const snapVal = (v: number) => clamp(Math.round(v * 2) / 2, -20, 20);
    const res = await fb.replaygain.setPreamp(
      withRg !== undefined ? snapVal(withRg) : undefined,
      withoutRg !== undefined ? snapVal(withoutRg) : undefined,
    );
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to update ReplayGain preamp', err);
    return false;
  }
}

export async function applyDspPreset(index: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.dsp.applyPreset(index);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to apply DSP preset', err);
    return false;
  }
}

export async function clearDspChain(): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.dsp.setChain([]);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to clear DSP chain', err);
    return false;
  }
}

export async function restoreDspChain(guids: string[]): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.dsp.setChain(guids.map((guid) => ({ guid })));
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to restore DSP chain', err);
    return false;
  }
}

export async function addDspToChain(guid: string): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.dsp.addDsp(guid);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to add DSP to chain', err);
    return false;
  }
}

export async function removeDspFromChain(index: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.dsp.removeDsp(index);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to remove DSP from chain', err);
    return false;
  }
}

export async function moveDspInChain(from: number, to: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.dsp.moveDsp(from, to);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to move DSP in chain', err);
    return false;
  }
}

export async function setOutputBufferMs(ms: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  const clamped = clamp(Math.round(ms), 50, 4000);
  try {
    const res = await fb.config.setOutputBuffer({ milliseconds: clamped });
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to set output buffer length', err);
    return false;
  }
}

export async function scanReplayGain(
  paths: string[],
  mode: 'track' | 'album' = 'track',
): Promise<boolean> {
  if (!fb.isAvailable() || paths.length === 0) return false;
  try {
    const res = await fb.replaygain.scan(paths, { mode });
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to start ReplayGain scan', err);
    return false;
  }
}

export async function clearReplayGain(paths: string[]): Promise<boolean> {
  if (!fb.isAvailable() || paths.length === 0) return false;
  try {
    const res = await fb.replaygain.clear(paths);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to clear ReplayGain tags', err);
    return false;
  }
}

const AUDIOPHILE_COMPONENT_SPECS: Array<{
  id: string;
  label: string;
  role: string;
  pattern: RegExp;
}> = [
  { id: 'asio', label: 'ASIO Output', role: 'Native DAC / DoP', pattern: /foo_out_asio|\basio\b/i },
  {
    id: 'sacd',
    label: 'SACD / DSD',
    role: 'DSF · DFF · ISO',
    pattern: /foo_input_sacd|foo_dsd|super audio cd/i,
  },
  {
    id: 'sox',
    label: 'SoX Resampler',
    role: 'High-precision SRC',
    pattern: /foo_dsp_resampler|sox resampler/i,
  },
  {
    id: 'convolver',
    label: 'FIR Convolver',
    role: 'AutoEQ / Room EQ',
    pattern: /foo_convolve|convolver/i,
  },
  {
    id: 'eq',
    label: 'Parametric / Graphic EQ',
    role: 'Headphone tuning',
    pattern: /foo_dsp_xgeq|mathaudio|foo_dsp_eq|equalizer/i,
  },
  {
    id: 'playcount',
    label: 'Playback Stats',
    role: 'Ratings & playcount',
    pattern: /foo_playcount|foo_enhanced_playcount|playback statistics/i,
  },
];

let cachedComponents: AudiophileComponentStatus[] | null = null;

export function clearAudiophileComponentsCache(): void {
  cachedComponents = null;
}

export async function fetchAudiophileComponents(): Promise<AudiophileComponentStatus[]> {
  if (cachedComponents) return cachedComponents;
  if (!fb.isAvailable()) {
    return AUDIOPHILE_COMPONENT_SPECS.map((s) => ({
      id: s.id,
      label: s.label,
      role: s.role,
      installed: false,
    }));
  }

  let res: Awaited<ReturnType<typeof fb.config.getComponents>>;
  try {
    res = await fb.config.getComponents();
  } catch (err) {
    logDiag('audio-console', 'Failed to query installed foobar2000 components', err);
    throw err;
  }

  if (!res.success || !Array.isArray(res.components)) {
    const err = new Error('Failed to load installed foobar2000 components');
    logDiag('audio-console', 'Host returned unsuccessful components response', err);
    throw err;
  }

  const list = res.components;
  const results = AUDIOPHILE_COMPONENT_SPECS.map((spec) => {
    const hit = list.find((c) => {
      const hay = `${c.filename || c.fileName || ''} ${c.name || ''}`;
      return spec.pattern.test(hay);
    });
    return {
      id: spec.id,
      label: spec.label,
      role: spec.role,
      installed: Boolean(hit),
      version: hit?.version,
    };
  });
  cachedComponents = results;
  return results;
}
