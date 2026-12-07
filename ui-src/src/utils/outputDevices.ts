import type { ConfigOutputDevice } from 'foo-webview-sdk';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  classifyOutputBackend,
  formatBackendLabel,
  isExclusiveBackend,
  type OutputBackendKind,
} from '@/services/signalPath';
import { normalizeBufferMs } from '@/utils/format';

export type OutputDeviceIconKind = 'speaker' | 'headphones' | 'tv' | 'dac' | 'null';

export interface ParsedOutputDevice {
  device: ConfigOutputDevice;
  backend: OutputBackendKind;
  isExclusive: boolean;
  isNull: boolean;
  iconKind: OutputDeviceIconKind;
  primaryLabel: string;
  secondaryLabel: string;
  modeTag: string;
}

export interface OutputDeviceGroup {
  id: 'direct' | 'shared' | 'virtual';
  label: string;
  items: ParsedOutputDevice[];
}

const NULL_DEVICE_RE = /\bnull\s+output\b/i;
const HEADPHONES_RE =
  /headphone|headset|earphone|earbud|airpod|\biem\b|wh-1000|bose|sennheiser|aud[ií]fono|auricular/i;
const TV_DISPLAY_RE =
  /\btv\b|\bsala\b|\blg\b|\bsamsung\b|\bsony\s+tv|\bhdmi\b|\bdisplay\s?port\b|\bmonitor\b|\bultragear\b|\bnvidia\b|\bamd\s+high\s+def/i;
const DAC_PRO_RE =
  /\bdac\b|\basio\b|\bks\b|kernel\s*streaming|\busb\s+audio|\btopping\b|\bsmsl\b|\bifi\b|\bfiio\b|\bchord\b|\bschiit\b|\bfocusrite\b|\bmotu\b|\brme\b|\bs\/pdif\b|\bspdif\b|\boptical\b|\bcoax\b/i;

const LEADING_BACKEND_PREFIX_RE =
  /^(?:ASIO|KS|Kernel\s*Streaming|WASAPI(?:\s*\([^)]*\))?|DS|DirectSound)\s*[:\-]\s*/i;
const TRAILING_MODE_TAG_RE =
  /\s*(?:\[\s*(?:exclusive|shared|event|push)\s*\]|\(\s*exclusive\s*\))\s*$/i;
const PAREN_SPLIT_RE = /^([^(]+?)\s*\((.+)\)$/;

function cleanDeviceDisplayName(rawName: string): { primaryLabel: string; secondaryLabel: string } {
  let cleaned = rawName.trim();
  cleaned = cleaned.replace(LEADING_BACKEND_PREFIX_RE, '').trim();
  // Strip repeated trailing backend mode tags like "[exclusive]" or "(exclusive)"
  while (TRAILING_MODE_TAG_RE.test(cleaned)) {
    cleaned = cleaned.replace(TRAILING_MODE_TAG_RE, '').trim();
  }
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
  if (NULL_DEVICE_RE.test(rawName)) return 'null';
  if (HEADPHONES_RE.test(rawName)) return 'headphones';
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

export function parseOutputDevice(device: ConfigOutputDevice): ParsedOutputDevice {
  const isNull = NULL_DEVICE_RE.test(device.name);
  const backend = isNull ? 'shared' : classifyOutputBackend(undefined, device.name);
  const isExclusive = !isNull && isExclusiveBackend(backend);
  const { primaryLabel, secondaryLabel } = cleanDeviceDisplayName(device.name);

  return {
    device,
    backend,
    isExclusive,
    isNull,
    iconKind: classifyOutputDeviceIcon(device.name, backend),
    primaryLabel,
    secondaryLabel,
    modeTag: formatCleanModeTag(backend),
  };
}

export function groupOutputDevices(devices: ConfigOutputDevice[]): OutputDeviceGroup[] {
  const direct: ParsedOutputDevice[] = [];
  const shared: ParsedOutputDevice[] = [];
  const virtual: ParsedOutputDevice[] = [];

  for (const dev of devices) {
    const parsed = parseOutputDevice(dev);
    if (parsed.isNull) virtual.push(parsed);
    else if (parsed.isExclusive) direct.push(parsed);
    else shared.push(parsed);
  }

  const groups: OutputDeviceGroup[] = [];
  if (direct.length > 0) {
    groups.push({ id: 'direct', label: 'Direct · Bit-Perfect', items: direct });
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
): string {
  const backend = classifyOutputBackend(
    outputState.currentOutputModule,
    outputState.currentDeviceName || outputState.currentOutputName,
  );
  const parts: string[] = [formatBackendLabel(backend)];
  if (outputState.bitDepth > 0) {
    parts.push(`${outputState.bitDepth}-bit`);
  }
  const ms = normalizeBufferMs(outputState.bufferLength);
  if (ms > 0) {
    parts.push(`${ms} ms`);
  }
  return parts.join(' · ');
}
