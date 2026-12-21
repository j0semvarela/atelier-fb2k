import fb from 'foo-webview-sdk';
import type {
  AudioSpectrumPayload,
  AudioSubscribeSpectrumParams,
  DiscoveryComponentInfo,
  DiscoveryInputFormatType,
  PcmStream,
  PcmStreamOptions,
  SpectrumBinsFrame,
  SpectrumSubscription,
} from 'foo-webview-sdk';
import type { HostOutputDevice, HostOutputEntry } from '@/types/models';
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

export const OUTPUT_BUFFER_MIN_MS = 50;
export const OUTPUT_BUFFER_MAX_MS = 2000;
export const REPLAYGAIN_PREAMP_MIN_DB = -20;
export const REPLAYGAIN_PREAMP_MAX_DB = 20;

export interface HostPluginInfo {
  name: string;
  version: string;
}

export interface HostVersionInfo {
  version: string;
  foobar2000: string;
  versionFull: string;
  is64bit: boolean;
  isPortable: boolean;
  plugin: HostPluginInfo;
  profilePath?: string;
}

export type HostRuntimeDomain =
  'version' | 'output-entries' | 'output-devices' | 'components' | 'input-formats';

export interface HostRuntimeCapabilities {
  available: boolean;
  versionInfo: HostVersionInfo | null;
  outputEntries: HostOutputEntry[];
  outputDevices: HostOutputDevice[];
  components: DiscoveryComponentInfo[];
  inputFormats: DiscoveryInputFormatType[];
  failedDomains: HostRuntimeDomain[];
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

function createInitialAudioEngineSnapshot(): AudioEngineSnapshot {
  return {
    ...INITIAL_AUDIO_ENGINE,
    dsps: [],
    presets: [],
    availableDsps: [],
    failedDomains: [],
  };
}

function formatAudioApiFailure(
  res: { success?: boolean; code?: string; error?: string } | null | undefined,
): string {
  if (!res) return 'Empty host response';
  const code = typeof res.code === 'string' && res.code.trim() ? res.code.trim() : '';
  const error = typeof res.error === 'string' && res.error.trim() ? res.error.trim() : '';
  if (code && error) return `${code}: ${error}`;
  return error || code || 'success=false';
}

export function hasAudioStreamSupport(): boolean {
  return fb.isAvailable() && typeof fb.audio?.subscribeStream === 'function';
}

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
  if (!fb.isAvailable() || typeof fb.audio?.subscribeSpectrum !== 'function') return null;
  if (options?.output === 'bins') {
    return fb.audio.subscribeSpectrum(
      callback as (frame: SpectrumBinsFrame) => void,
      options as AudioSubscribeSpectrumParams & { output: 'bins' },
    );
  }
  return fb.audio.subscribeSpectrum(callback as (frame: AudioSpectrumPayload) => void, options);
}

export function subscribeAudioStream(options?: PcmStreamOptions): PcmStream | null {
  if (!hasAudioStreamSupport()) return null;
  return fb.audio.subscribeStream(options);
}

export function subscribeAudioConsoleEvents(onExternalChange: () => void): () => void {
  const attach = (): Array<() => void> => [
    fb.on('audio:dspPresetChanged', onExternalChange),
    fb.on('audio:replaygainModeChanged', onExternalChange),
    fb.on('audio:outputDeviceChanged', onExternalChange),
  ];

  if (fb.isAvailable()) {
    const unsubs = attach();
    return () => {
      for (const u of unsubs) u();
    };
  }

  if (typeof fb.ready !== 'function') return () => {};
  let disposed = false;
  let unsubs: Array<() => void> = [];
  const readyPromise: Promise<unknown> = fb.ready();
  void readyPromise
    .then((readyResult) => {
      if (disposed || readyResult === false || !fb.isAvailable()) return;
      unsubs = attach();
    })
    .catch((err) => {
      if (!disposed) {
        logDiag('audio-console', 'Deferred audio console subscription failed', err);
      }
    });

  return () => {
    disposed = true;
    for (const u of unsubs) u();
    unsubs = [];
  };
}

export async function fetchAudioEngineSnapshot(
  includeAvailable = false,
): Promise<AudioEngineSnapshot> {
  if (!fb.isAvailable()) return createInitialAudioEngineSnapshot();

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
      rgRes.status === 'rejected' ? rgRes.reason : formatAudioApiFailure(rgRes.value),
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
      chainRes.status === 'rejected' ? chainRes.reason : formatAudioApiFailure(chainRes.value),
    );
  }

  if (presetsRes.status === 'fulfilled' && presetsRes.value.success) {
    snap.presets = Array.isArray(presetsRes.value.presets) ? presetsRes.value.presets : [];
  } else {
    failedDomains.push('dsp-presets');
    logDiag(
      'audio-console',
      'Failed to read DSP presets',
      presetsRes.status === 'rejected'
        ? presetsRes.reason
        : formatAudioApiFailure(presetsRes.value),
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
        availRes.status === 'rejected' ? availRes.reason : formatAudioApiFailure(availRes.value),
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
  if (withRg !== undefined && !Number.isFinite(withRg)) {
    logDiag('audio-console', 'Rejected non-finite ReplayGain preamp (withRg)', String(withRg));
    return false;
  }
  if (withoutRg !== undefined && !Number.isFinite(withoutRg)) {
    logDiag(
      'audio-console',
      'Rejected non-finite ReplayGain preamp (withoutRg)',
      String(withoutRg),
    );
    return false;
  }
  try {
    const snapVal = (v: number) =>
      clamp(Math.round(v * 2) / 2, REPLAYGAIN_PREAMP_MIN_DB, REPLAYGAIN_PREAMP_MAX_DB);
    const res = await fb.replaygain.setPreamp(
      withRg !== undefined ? snapVal(withRg) : undefined,
      withoutRg !== undefined ? snapVal(withoutRg) : undefined,
    );
    if (!res.success) {
      logDiag('audio-console', 'Failed to update ReplayGain preamp', formatAudioApiFailure(res));
    }
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to update ReplayGain preamp', err);
    return false;
  }
}

export async function applyDspPreset(indexOrName: number | string): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res = await fb.dsp.applyPreset(indexOrName);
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

export async function addDspToChain(guid: string, position?: number): Promise<boolean> {
  if (!fb.isAvailable()) return false;
  try {
    const res =
      position !== undefined ? await fb.dsp.addDsp(guid, position) : await fb.dsp.addDsp(guid);
    return res.success;
  } catch (err) {
    logDiag('audio-console', 'Failed to add DSP to chain', err);
    return false;
  }
}

export const addDsp = addDspToChain;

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
  if (!Number.isFinite(ms)) {
    logDiag('audio-console', 'Rejected non-finite output buffer length', String(ms));
    return false;
  }
  const clamped = clamp(Math.round(ms), OUTPUT_BUFFER_MIN_MS, OUTPUT_BUFFER_MAX_MS);
  try {
    const res = await fb.config.setOutputBuffer({ milliseconds: clamped });
    if (!res.success) {
      logDiag('audio-console', 'Failed to set output buffer length', formatAudioApiFailure(res));
    }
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

let cachedHostCapabilities: HostRuntimeCapabilities | null = null;
let capabilitiesGen = 0;
let capabilitiesInFlight: { gen: number; promise: Promise<HostRuntimeCapabilities> } | null = null;

export function clearHostRuntimeCapabilitiesCache(): void {
  capabilitiesGen += 1;
  cachedHostCapabilities = null;
  capabilitiesInFlight = null;
}

type InstalledComponentsQueryResult =
  { ok: true; components: DiscoveryComponentInfo[] } | { ok: false; reason: unknown };

async function queryInstalledHostComponents(): Promise<InstalledComponentsQueryResult> {
  const discoveryGetComponents = fb.discovery?.getComponents;
  if (typeof discoveryGetComponents === 'function') {
    const res = await discoveryGetComponents();
    if (res.success && Array.isArray(res.components)) {
      return {
        ok: true,
        components: res.components.map((c) => ({
          filename: c.filename || '',
          name: c.name || '',
          version: c.version || '',
          about: c.about || '',
        })),
      };
    }
    return { ok: false, reason: formatAudioApiFailure(res) };
  }

  // Explicit fallback ONLY when fb.discovery.getComponents is absent
  const res = await fb.config.getComponents();
  if (res.success && Array.isArray(res.components)) {
    return {
      ok: true,
      components: res.components.map((c) => ({
        filename: c.filename || c.fileName || '',
        name: c.name || '',
        version: c.version || '',
        about: '',
      })),
    };
  }
  return { ok: false, reason: formatAudioApiFailure(res) };
}

export async function fetchHostRuntimeCapabilities(
  forceRefresh = false,
): Promise<HostRuntimeCapabilities> {
  if (!fb.isAvailable()) {
    return {
      available: false,
      versionInfo: null,
      outputEntries: [],
      outputDevices: [],
      components: [],
      inputFormats: [],
      failedDomains: [],
    };
  }

  if (!forceRefresh) {
    if (cachedHostCapabilities) {
      return cachedHostCapabilities;
    }
    if (capabilitiesInFlight && capabilitiesInFlight.gen === capabilitiesGen) {
      return capabilitiesInFlight.promise;
    }
  } else {
    capabilitiesGen += 1;
    capabilitiesInFlight = null;
  }

  const reqGen = capabilitiesGen;

  const promise = (async (): Promise<HostRuntimeCapabilities> => {
    try {
      const [versionRes, entriesRes, devicesRes, componentsRes, formatsRes] =
        await Promise.allSettled([
          Promise.resolve().then(() => fb.config.getVersionInfo()),
          Promise.resolve().then(() => fb.output.getEntries()),
          Promise.resolve().then(() => fb.output.getDevices()),
          queryInstalledHostComponents(),
          Promise.resolve().then(() => fb.discovery.getInputFormats()),
        ]);

      const failedDomains: HostRuntimeDomain[] = [];
      let versionInfo: HostVersionInfo | null = null;
      let outputEntries: HostOutputEntry[] = [];
      let outputDevices: HostOutputDevice[] = [];
      let components: DiscoveryComponentInfo[] = [];
      let inputFormats: DiscoveryInputFormatType[] = [];

      if (versionRes.status === 'fulfilled' && versionRes.value.success) {
        const v = versionRes.value;
        versionInfo = {
          version: v.version,
          foobar2000: v.foobar2000,
          versionFull: v.versionFull,
          is64bit: Boolean(v.is64bit),
          isPortable: Boolean(v.isPortable),
          plugin: {
            name: v.plugin?.name ?? '',
            version: v.plugin?.version ?? '',
          },
          ...(typeof v.profilePath === 'string' ? { profilePath: v.profilePath } : {}),
        };
      } else {
        failedDomains.push('version');
        logDiag(
          'audio-console',
          'Failed to read host version info',
          versionRes.status === 'rejected'
            ? versionRes.reason
            : formatAudioApiFailure(versionRes.value),
        );
      }

      if (
        entriesRes.status === 'fulfilled' &&
        entriesRes.value.success &&
        Array.isArray(entriesRes.value.entries)
      ) {
        outputEntries = entriesRes.value.entries.map((e) => ({
          guid: e.guid,
          name: e.name,
          needsBitdepthConfig: Boolean(e.needsBitdepthConfig),
          needsDitherConfig: Boolean(e.needsDitherConfig),
          supportsMultipleStreams: Boolean(e.supportsMultipleStreams),
          isHighLatency: Boolean(e.isHighLatency),
          isLowLatency: Boolean(e.isLowLatency),
        }));
      } else {
        failedDomains.push('output-entries');
        logDiag(
          'audio-console',
          'Failed to read output module entries',
          entriesRes.status === 'rejected'
            ? entriesRes.reason
            : formatAudioApiFailure(entriesRes.value),
        );
      }

      if (
        devicesRes.status === 'fulfilled' &&
        devicesRes.value.success &&
        Array.isArray(devicesRes.value.devices)
      ) {
        outputDevices = devicesRes.value.devices.map((d) => ({
          guid: d.guid,
          name: d.name,
          entry: d.entry,
          entryGuid: d.entryGuid,
        }));
      } else {
        failedDomains.push('output-devices');
        logDiag(
          'audio-console',
          'Failed to read output devices',
          devicesRes.status === 'rejected'
            ? devicesRes.reason
            : formatAudioApiFailure(devicesRes.value),
        );
      }

      if (componentsRes.status === 'rejected') {
        failedDomains.push('components');
        logDiag('audio-console', 'Failed to read installed host components', componentsRes.reason);
      } else if (!componentsRes.value.ok) {
        failedDomains.push('components');
        logDiag(
          'audio-console',
          'Failed to read installed host components',
          componentsRes.value.reason,
        );
      } else {
        components = componentsRes.value.components;
      }

      if (
        formatsRes.status === 'fulfilled' &&
        formatsRes.value.success &&
        Array.isArray(formatsRes.value.fileTypes)
      ) {
        inputFormats = formatsRes.value.fileTypes.map((f) => ({
          name: f.name,
          mask: f.mask,
          index: f.index,
        }));
      } else {
        failedDomains.push('input-formats');
        logDiag(
          'audio-console',
          'Failed to read supported input formats',
          formatsRes.status === 'rejected'
            ? formatsRes.reason
            : formatAudioApiFailure(formatsRes.value),
        );
      }

      const capabilities: HostRuntimeCapabilities = {
        available: true,
        versionInfo,
        outputEntries,
        outputDevices,
        components,
        inputFormats,
        failedDomains,
      };

      if (failedDomains.length === 0 && reqGen === capabilitiesGen) {
        cachedHostCapabilities = capabilities;
      }

      return capabilities;
    } finally {
      if (capabilitiesInFlight?.gen === reqGen) {
        capabilitiesInFlight = null;
      }
    }
  })();

  capabilitiesInFlight = { gen: reqGen, promise };
  return promise;
}
