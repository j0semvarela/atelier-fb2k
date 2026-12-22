import type { ConfigOutputDevice } from 'foo-webview-sdk';
import type { HostOutputDevice, HostOutputEntry } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  classifyOutputBackend,
  formatBackendLabel,
  isExclusiveBackend,
  isNullOutputDevice,
  stripOutputDeviceAffixes,
  type OutputBackendKind,
  type OutputEntryCapabilityFlags,
} from '@/services/signalPath';
import { normalizeBufferMs } from '@/utils/format';

export type OutputDeviceIconKind = 'speaker' | 'headphones' | 'tv' | 'dac' | 'bluetooth' | 'null';

export interface OutputEntryCapabilities {
  needsBitdepthConfig: boolean;
  needsDitherConfig: boolean;
  supportsMultipleStreams: boolean;
  isLowLatency: boolean;
  isHighLatency: boolean;
}

export interface OutputDeviceLookupContext {
  outputDevices?: readonly HostOutputDevice[];
  outputEntries?: readonly HostOutputEntry[];
}

export interface ParsedOutputDevice {
  device: ConfigOutputDevice;
  backend: OutputBackendKind;
  isExclusive: boolean;
  isNull: boolean;
  iconKind: OutputDeviceIconKind;
  primaryLabel: string;
  secondaryLabel: string;
  modeTag: string;
  /** Clean output module display name when matched against `output.getDevices()` / `output.getEntries()`. */
  moduleName: string | null;
  /** Clean device name from `output.getDevices()` separated from the output module name. */
  deviceName: string | null;
  /** Real capability flags from the matching `OutputEntry`, or `null` when unavailable. */
  entryCapabilities: OutputEntryCapabilities | null;
}

export interface OutputDeviceGroup {
  id: 'direct' | 'wasapi-exclusive' | 'shared' | 'virtual';
  label: string;
  items: ParsedOutputDevice[];
}

const NULL_DEVICE_RE = /\bnull\s+output\b/i;
const HEADPHONES_RE =
  /\b(?:headphone|headphones|headset|earphone|earphones|earbud|earbuds|in-ear|iem|aud[ií]fonos?|auriculares?)\b/i;
const BLUETOOTH_RE = /\b(?:bluetooth|hands-free|a2dp|bt\s+audio)\b/i;
const TV_DISPLAY_RE =
  /\b(?:tv|television|hdmi|display\s?port|monitor|display\s+audio|nvidia\s+high\s+def|amd\s+high\s+def|intel\s+display\s+audio)\b/i;
const DAC_PRO_RE =
  /\b(?:dac|asio|ks|kernel\s*streaming|usb\s+audio|usb\s+dac|s\/pdif|spdif|optical|toslink|coax(?:ial)?|line\s+out|digital\s+output|audio\s+interface)\b/i;

const PAREN_SPLIT_RE = /^([^(]+?)\s*\((.+)\)$/;

function cleanDeviceDisplayName(rawName: string): { primaryLabel: string; secondaryLabel: string } {
  let cleaned = stripOutputDeviceAffixes(rawName);
  if (!cleaned) cleaned = rawName.trim() || 'Audio Device';

  const split = PAREN_SPLIT_RE.exec(cleaned);
  if (split) {
    const primary = split[1].trim();
    const secondary = split[2].trim();
    if (primary.length >= 2 && secondary.length >= 2) {
      return { primaryLabel: primary, secondaryLabel: secondary };
    }
  }
  return { primaryLabel: cleaned, secondaryLabel: '' };
}

export function classifyOutputDeviceIcon(
  rawName: string,
  backend: OutputBackendKind,
): OutputDeviceIconKind {
  if (backend === 'null' || NULL_DEVICE_RE.test(rawName)) return 'null';
  if (HEADPHONES_RE.test(rawName)) return 'headphones';
  if (BLUETOOTH_RE.test(rawName)) return 'bluetooth';
  if (TV_DISPLAY_RE.test(rawName)) return 'tv';
  if (backend === 'asio' || backend === 'ks' || DAC_PRO_RE.test(rawName)) return 'dac';
  return 'speaker';
}

export function formatCleanModeTag(backend: OutputBackendKind): string {
  switch (backend) {
    case 'asio':
      return 'ASIO';
    case 'ks':
      return 'KS';
    case 'wasapi-exclusive':
      return 'Exclusive';
    default:
      return '';
  }
}

interface IndexedOutputLookup {
  deviceByCompositeKey: Map<string, HostOutputDevice>;
  entryByGuid: Map<string, HostOutputEntry>;
}

function normalizeGuid(guid: string | undefined | null): string {
  return (guid || '').trim().toLowerCase();
}

function outputDeviceCompositeKey(entryGuid: string, deviceGuid: string): string {
  return `${normalizeGuid(entryGuid)}|${normalizeGuid(deviceGuid)}`;
}

function buildOutputLookupIndex(context?: OutputDeviceLookupContext): IndexedOutputLookup | null {
  if (!context) return null;
  const hasDevices = Boolean(context.outputDevices && context.outputDevices.length > 0);
  const hasEntries = Boolean(context.outputEntries && context.outputEntries.length > 0);
  if (!hasDevices && !hasEntries) return null;

  const deviceByCompositeKey = new Map<string, HostOutputDevice>();
  if (context.outputDevices) {
    for (const dev of context.outputDevices) {
      deviceByCompositeKey.set(outputDeviceCompositeKey(dev.entryGuid, dev.guid), dev);
    }
  }

  const entryByGuid = new Map<string, HostOutputEntry>();
  if (context.outputEntries) {
    for (const entry of context.outputEntries) {
      entryByGuid.set(normalizeGuid(entry.guid), entry);
    }
  }

  return { deviceByCompositeKey, entryByGuid };
}

function parseOutputDeviceWithIndex(
  device: ConfigOutputDevice,
  index: IndexedOutputLookup | null,
): ParsedOutputDevice {
  const matchedDevice = index?.deviceByCompositeKey.get(
    outputDeviceCompositeKey(device.outputId, device.deviceId),
  );
  const matchedEntry =
    index?.entryByGuid.get(normalizeGuid(device.outputId)) ??
    (matchedDevice ? index?.entryByGuid.get(normalizeGuid(matchedDevice.entryGuid)) : undefined);

  const moduleName = matchedDevice?.entry?.trim() || matchedEntry?.name?.trim() || null;
  const deviceName = matchedDevice?.name?.trim() || null;
  const entryCapabilities: OutputEntryCapabilities | null = matchedEntry
    ? {
        needsBitdepthConfig: Boolean(matchedEntry.needsBitdepthConfig),
        needsDitherConfig: Boolean(matchedEntry.needsDitherConfig),
        supportsMultipleStreams: Boolean(matchedEntry.supportsMultipleStreams),
        isLowLatency: Boolean(matchedEntry.isLowLatency),
        isHighLatency: Boolean(matchedEntry.isHighLatency),
      }
    : null;

  const displaySource = deviceName || device.name;
  const backendFlags: OutputEntryCapabilityFlags | null = matchedEntry
    ? {
        guid: matchedEntry.guid,
        needsBitdepthConfig: Boolean(matchedEntry.needsBitdepthConfig),
        needsDitherConfig: Boolean(matchedEntry.needsDitherConfig),
        supportsMultipleStreams: Boolean(matchedEntry.supportsMultipleStreams),
        isHighLatency: Boolean(matchedEntry.isHighLatency),
        isLowLatency: Boolean(matchedEntry.isLowLatency),
      }
    : null;
  const isNull =
    isNullOutputDevice(moduleName, displaySource, backendFlags) ||
    isNullOutputDevice(undefined, device.name, backendFlags);
  const backend = isNull
    ? 'null'
    : classifyOutputBackend(moduleName ?? undefined, device.name, backendFlags);
  const isExclusive = !isNull && isExclusiveBackend(backend);
  const { primaryLabel, secondaryLabel } = cleanDeviceDisplayName(displaySource);

  return {
    device,
    backend,
    isExclusive,
    isNull,
    iconKind: classifyOutputDeviceIcon(displaySource, backend),
    primaryLabel,
    secondaryLabel,
    modeTag: formatCleanModeTag(backend),
    moduleName,
    deviceName,
    entryCapabilities,
  };
}

export function parseOutputDevice(
  device: ConfigOutputDevice,
  context?: OutputDeviceLookupContext,
): ParsedOutputDevice {
  return parseOutputDeviceWithIndex(device, buildOutputLookupIndex(context));
}

export function groupOutputDevices(
  devices: ConfigOutputDevice[],
  context?: OutputDeviceLookupContext,
): OutputDeviceGroup[] {
  const index = buildOutputLookupIndex(context);
  const direct: ParsedOutputDevice[] = [];
  const wasapiExclusive: ParsedOutputDevice[] = [];
  const shared: ParsedOutputDevice[] = [];
  const virtual: ParsedOutputDevice[] = [];

  for (const dev of devices) {
    const parsed = parseOutputDeviceWithIndex(dev, index);
    if (parsed.isNull) virtual.push(parsed);
    else if (parsed.backend === 'wasapi-exclusive') wasapiExclusive.push(parsed);
    else if (parsed.isExclusive) direct.push(parsed);
    else shared.push(parsed);
  }

  const groups: OutputDeviceGroup[] = [];
  if (direct.length > 0) {
    groups.push({ id: 'direct', label: 'Direct · Bit-Perfect', items: direct });
  }
  if (wasapiExclusive.length > 0) {
    groups.push({ id: 'wasapi-exclusive', label: 'WASAPI Exclusive', items: wasapiExclusive });
  }
  if (shared.length > 0) {
    groups.push({ id: 'shared', label: 'System Shared', items: shared });
  }
  if (virtual.length > 0) {
    groups.push({ id: 'virtual', label: 'Virtual', items: virtual });
  }
  return groups;
}

export function formatOutputTelemetry(
  outputState: Pick<
    OutputDeviceState,
    'currentOutputModule' | 'currentDeviceName' | 'currentOutputName' | 'bitDepth' | 'bufferLength'
  >,
  activeEntry?: OutputEntryCapabilityFlags | null,
): string {
  const backend = classifyOutputBackend(
    outputState.currentOutputModule,
    outputState.currentDeviceName || outputState.currentOutputName,
    activeEntry,
  );
  const parts: string[] = [formatBackendLabel(backend)];
  const supportsBitDepth = activeEntry ? activeEntry.needsBitdepthConfig : true;
  if (supportsBitDepth && outputState.bitDepth > 0) {
    parts.push(`${outputState.bitDepth}-bit`);
  }
  const ms = normalizeBufferMs(outputState.bufferLength);
  if (ms > 0) {
    parts.push(`${ms} ms`);
  }
  return parts.join(' · ');
}
