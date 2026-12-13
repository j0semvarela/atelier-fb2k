import { describe, expect, it } from 'vitest';
import type { ConfigOutputDevice } from 'foo-webview-sdk';
import {
  formatOutputTelemetry,
  groupOutputDevices,
  parseOutputDevice,
} from '@/utils/outputDevices';

function makeDev(name: string, isCurrent = false, idx = 0): ConfigOutputDevice {
  return {
    id: `out-${idx}:dev-${idx}`,
    outputId: `out-${idx}`,
    deviceId: `dev-${idx}`,
    name,
    isCurrent,
  };
}

describe('outputDevices utils', () => {
  it('strips redundant [exclusive] suffix and separates hardware secondary label', () => {
    const parsed = parseOutputDevice(makeDev('Speakers (Realtek(R) Audio) [exclusive]', true));
    expect(parsed.isExclusive).toBe(true);
    expect(parsed.primaryLabel).toBe('Speakers');
    expect(parsed.secondaryLabel).toBe('Realtek(R) Audio');
    expect(parsed.modeTag).toBe('Exclusive');
    expect(parsed.iconKind).toBe('speaker');
  });

  it('strips leading ASIO prefix and classifies USB DAC icon', () => {
    const parsed = parseOutputDevice(makeDev('ASIO : Topping USB Audio Device'));
    expect(parsed.isExclusive).toBe(true);
    expect(parsed.backend).toBe('asio');
    expect(parsed.primaryLabel).toBe('Topping USB Audio Device');
    expect(parsed.secondaryLabel).toBe('');
    expect(parsed.modeTag).toBe('ASIO');
    expect(parsed.iconKind).toBe('dac');
  });

  it('detects TV/HDMI, Headphones and Null Output accurately', () => {
    expect(parseOutputDevice(makeDev('LG SALA')).iconKind).toBe('tv');
    expect(parseOutputDevice(makeDev('Headphones (Sony WH-1000XM5)')).iconKind).toBe('headphones');
    const nullDev = parseOutputDevice(makeDev('Null Output'));
    expect(nullDev.isNull).toBe(true);
    expect(nullDev.iconKind).toBe('null');
  });

  it('groups devices into Direct, System Shared, and Virtual in priority order', () => {
    const groups = groupOutputDevices([
      makeDev('Null Output', false, 0),
      makeDev('Primary Sound Driver', false, 1),
      makeDev('Speakers (Realtek(R) Audio)', false, 2),
      makeDev('Primary Sound Driver [exclusive]', false, 3),
      makeDev('Speakers (Realtek(R) Audio) [exclusive]', true, 4),
      makeDev('LG SALA', false, 5),
    ]);

    expect(groups.map((g) => g.id)).toEqual(['direct', 'shared', 'virtual']);
    expect(groups[0].items.map((i) => i.primaryLabel)).toEqual([
      'Primary Sound Driver',
      'Speakers',
    ]);
    expect(groups[1].items.map((i) => i.primaryLabel)).toEqual([
      'Primary Sound Driver',
      'Speakers',
      'LG SALA',
    ]);
    expect(groups[2].items.map((i) => i.primaryLabel)).toEqual(['Null Output']);
  });

  it('formats output telemetry cleanly with backend, bit depth and buffer ms', () => {
    expect(
      formatOutputTelemetry({
        currentOutputModule: 'WASAPI (exclusive)',
        currentDeviceName: 'Speakers (Realtek(R) Audio)',
        currentOutputName: 'Speakers',
        bitDepth: 24,
        bufferLength: 1000,
      }),
    ).toBe('WASAPI Exclusive · 24-bit · 1000 ms');

    expect(
      formatOutputTelemetry({
        currentOutputModule: 'Default',
        currentDeviceName: 'LG SALA',
        currentOutputName: 'LG SALA',
        bitDepth: 0,
        bufferLength: 0.25,
      }),
    ).toBe('Windows Shared Mixer · 250 ms');

    expect(parseOutputDevice(makeDev('Speakers (Exclusive Audio DAC)')).isExclusive).toBe(false);
    expect(parseOutputDevice(makeDev('KS : Chord Mojo')).backend).toBe('ks');
  });
});
