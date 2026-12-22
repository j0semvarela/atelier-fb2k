import { describe, expect, it } from 'vitest';
import type { ConfigOutputDevice } from 'foo-webview-sdk';
import type { HostOutputDevice, HostOutputEntry } from '@/types/models';
import {
  classifyOutputDeviceIcon,
  formatCleanModeTag,
  formatOutputTelemetry,
  groupOutputDevices,
  parseOutputDevice,
} from '@/utils/outputDevices';

function makeDev(
  name: string,
  isCurrent = false,
  idx = 0,
  overrides: Partial<ConfigOutputDevice> = {},
): ConfigOutputDevice {
  return {
    id: `out-${idx}:dev-${idx}`,
    outputId: `out-${idx}`,
    deviceId: `dev-${idx}`,
    name,
    isCurrent,
    ...overrides,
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
    expect(parsed.moduleName).toBeNull();
    expect(parsed.deviceName).toBeNull();
    expect(parsed.entryCapabilities).toBeNull();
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

  it('classifies generic audio device categories without personal hardcoded strings', () => {
    expect(classifyOutputDeviceIcon('HDMI Output (NVIDIA High Definition Audio)', 'shared')).toBe(
      'tv',
    );
    expect(classifyOutputDeviceIcon('DisplayPort Monitor Audio', 'shared')).toBe('tv');
    expect(classifyOutputDeviceIcon('Living Room TV', 'shared')).toBe('tv');
    expect(classifyOutputDeviceIcon('Headphones (Studio Reference)', 'shared')).toBe('headphones');
    expect(classifyOutputDeviceIcon('Bluetooth Stereo (A2DP)', 'shared')).toBe('bluetooth');
    expect(classifyOutputDeviceIcon('USB Audio DAC', 'shared')).toBe('dac');
    expect(classifyOutputDeviceIcon('S/PDIF Optical Output', 'shared')).toBe('dac');

    // Personal/arbitrary strings like "sala" or bare vendor names MUST NOT map to TV
    expect(classifyOutputDeviceIcon('Sala', 'shared')).toBe('speaker');
    expect(parseOutputDevice(makeDev('LG SALA')).iconKind).toBe('speaker');

    const nullDev = parseOutputDevice(makeDev('Null Output'));
    expect(nullDev.isNull).toBe(true);
    expect(nullDev.iconKind).toBe('null');
  });

  it('cross-references OutputDevice[] and OutputEntry[] to expose clean module/device names and real entry capability flags', () => {
    const outputEntries: HostOutputEntry[] = [
      {
        guid: '{WASAPI-EXCL-GUID}',
        name: 'WASAPI (exclusive)',
        needsBitdepthConfig: true,
        needsDitherConfig: true,
        supportsMultipleStreams: false,
        isHighLatency: false,
        isLowLatency: true,
      },
      {
        guid: '{DEFAULT-SHARED-GUID}',
        name: 'Default',
        needsBitdepthConfig: false,
        needsDitherConfig: false,
        supportsMultipleStreams: true,
        isHighLatency: true,
        isLowLatency: false,
      },
    ];
    const outputDevices: HostOutputDevice[] = [
      {
        guid: '{DAC-DEV-GUID}',
        name: 'USB Audio DAC',
        entry: 'WASAPI (exclusive)',
        entryGuid: '{WASAPI-EXCL-GUID}',
      },
      {
        guid: '{SPK-DEV-GUID}',
        name: 'Speakers (High Definition Audio)',
        entry: 'Default',
        entryGuid: '{DEFAULT-SHARED-GUID}',
      },
    ];

    const configDevices: ConfigOutputDevice[] = [
      makeDev('WASAPI (exclusive) : USB Audio DAC [exclusive]', true, 0, {
        outputId: '{wasapi-excl-guid}',
        deviceId: '{dac-dev-guid}',
      }),
      makeDev('Default : Speakers (High Definition Audio)', false, 1, {
        outputId: '{default-shared-guid}',
        deviceId: '{spk-dev-guid}',
      }),
      makeDev('Unknown Device', false, 2, {
        outputId: '{unmatched-out}',
        deviceId: '{unmatched-dev}',
      }),
    ];

    const groups = groupOutputDevices(configDevices, { outputDevices, outputEntries });
    expect(groups.map((g) => g.id)).toEqual(['wasapi-exclusive', 'shared']);
    expect(groups[0].label).toBe('WASAPI Exclusive');

    const dac = groups[0].items[0];
    expect(dac.moduleName).toBe('WASAPI (exclusive)');
    expect(dac.deviceName).toBe('USB Audio DAC');
    expect(dac.primaryLabel).toBe('USB Audio DAC');
    expect(dac.isExclusive).toBe(true);
    expect(dac.entryCapabilities).toEqual({
      needsBitdepthConfig: true,
      needsDitherConfig: true,
      supportsMultipleStreams: false,
      isLowLatency: true,
      isHighLatency: false,
    });

    const speakers = groups[1].items[0];
    expect(speakers.moduleName).toBe('Default');
    expect(speakers.deviceName).toBe('Speakers (High Definition Audio)');
    expect(speakers.primaryLabel).toBe('Speakers');
    expect(speakers.secondaryLabel).toBe('High Definition Audio');
    expect(speakers.entryCapabilities).toEqual({
      needsBitdepthConfig: false,
      needsDitherConfig: false,
      supportsMultipleStreams: true,
      isLowLatency: false,
      isHighLatency: true,
    });

    // Unmatched device never fabricates entryCapabilities
    const unmatched = groups[1].items[1];
    expect(unmatched.moduleName).toBeNull();
    expect(unmatched.deviceName).toBeNull();
    expect(unmatched.entryCapabilities).toBeNull();
  });

  it('distinguishes identical generic "Default" WASAPI Exclusive and WASAPI Shared entries via OutputEntry capability flags', () => {
    const outputEntries: HostOutputEntry[] = [
      {
        guid: '{native-wasapi-shared}',
        name: 'Default',
        needsBitdepthConfig: false,
        needsDitherConfig: false,
        supportsMultipleStreams: true,
        isHighLatency: false,
        isLowLatency: true,
      },
      {
        guid: '{native-wasapi-excl}',
        name: 'Default',
        needsBitdepthConfig: true,
        needsDitherConfig: true,
        supportsMultipleStreams: false,
        isHighLatency: false,
        isLowLatency: true,
      },
      {
        guid: '{ds-guid}',
        name: 'DS',
        needsBitdepthConfig: true,
        needsDitherConfig: true,
        supportsMultipleStreams: false,
        isHighLatency: true,
        isLowLatency: false,
      },
    ];
    const outputDevices: HostOutputDevice[] = [
      {
        guid: '{spk-guid}',
        name: 'Speakers (Realtek(R) Audio)',
        entry: 'Default',
        entryGuid: '{native-wasapi-shared}',
      },
      {
        guid: '{spk-guid}',
        name: 'Speakers (Realtek(R) Audio)',
        entry: 'Default',
        entryGuid: '{native-wasapi-excl}',
      },
      {
        guid: '{spk-guid}',
        name: 'Speakers (Realtek(R) Audio)',
        entry: 'DS',
        entryGuid: '{ds-guid}',
      },
    ];
    const configDevices: ConfigOutputDevice[] = [
      makeDev('Speakers (Realtek(R) Audio)', false, 0, {
        outputId: '{native-wasapi-shared}',
        deviceId: '{spk-guid}',
      }),
      makeDev('Speakers (Realtek(R) Audio)', true, 1, {
        outputId: '{native-wasapi-excl}',
        deviceId: '{spk-guid}',
      }),
      makeDev('Speakers (Realtek(R) Audio)', false, 2, {
        outputId: '{ds-guid}',
        deviceId: '{spk-guid}',
      }),
    ];

    const groups = groupOutputDevices(configDevices, { outputDevices, outputEntries });
    expect(groups.map((g) => ({ id: g.id, label: g.label }))).toEqual([
      { id: 'wasapi-exclusive', label: 'WASAPI Exclusive' },
      { id: 'shared', label: 'System Shared' },
    ]);

    expect(groups[0].items).toHaveLength(1);
    expect(groups[0].items[0].backend).toBe('wasapi-exclusive');
    expect(groups[0].items[0].isExclusive).toBe(true);
    expect(groups[0].items[0].modeTag).toBe('Exclusive');

    // Both WASAPI Shared and DS stay in System Shared (DS never misclassified as WASAPI Exclusive)
    expect(groups[1].items).toHaveLength(2);
    expect(groups[1].items.every((i) => !i.isExclusive && i.backend === 'shared')).toBe(true);
  });

  it('groups devices into Direct (ASIO/KS), WASAPI Exclusive, System Shared, and Virtual in priority order', () => {
    const groups = groupOutputDevices([
      makeDev('Null Output', false, 0),
      makeDev('Primary Sound Driver', false, 1),
      makeDev('Speakers (Realtek(R) Audio)', false, 2),
      makeDev('Primary Sound Driver [exclusive]', false, 3),
      makeDev('Speakers (Realtek(R) Audio) [exclusive]', true, 4),
      makeDev('HDMI Display Audio', false, 5),
      makeDev('ASIO : Topping USB Audio Device', false, 6),
    ]);

    expect(groups.map((g) => g.id)).toEqual(['direct', 'wasapi-exclusive', 'shared', 'virtual']);
    expect(groups[0].label).toBe('Direct · Bit-Perfect');
    expect(groups[0].items.map((i) => i.primaryLabel)).toEqual(['Topping USB Audio Device']);
    expect(groups[1].label).toBe('WASAPI Exclusive');
    expect(groups[1].items.map((i) => i.primaryLabel)).toEqual([
      'Primary Sound Driver',
      'Speakers',
    ]);
    expect(groups[2].label).toBe('System Shared');
    expect(groups[2].items.map((i) => i.primaryLabel)).toEqual([
      'Primary Sound Driver',
      'Speakers',
      'HDMI Display Audio',
    ]);
    expect(groups[3].items.map((i) => i.primaryLabel)).toEqual(['Null Output']);
  });

  it('formats output telemetry cleanly and omits bit depth when active OutputEntry has needsBitdepthConfig === false', () => {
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
      formatOutputTelemetry(
        {
          currentOutputModule: 'Default',
          currentDeviceName: 'Speakers (Realtek(R) Audio)',
          currentOutputName: 'Speakers (Realtek(R) Audio)',
          bitDepth: 16,
          bufferLength: 1000,
        },
        {
          needsBitdepthConfig: false,
          needsDitherConfig: false,
          supportsMultipleStreams: true,
        },
      ),
    ).toBe('Windows Shared Mixer · 1000 ms');

    expect(
      formatOutputTelemetry(
        {
          currentOutputModule: 'Default',
          currentDeviceName: 'Speakers (Realtek(R) Audio)',
          currentOutputName: 'Speakers (Realtek(R) Audio)',
          bitDepth: 24,
          bufferLength: 500,
        },
        {
          needsBitdepthConfig: true,
          needsDitherConfig: true,
          supportsMultipleStreams: false,
        },
      ),
    ).toBe('WASAPI Exclusive · 24-bit · 500 ms');

    expect(
      formatOutputTelemetry({
        currentOutputModule: 'Default',
        currentDeviceName: 'HDMI Output',
        currentOutputName: 'HDMI Output',
        bitDepth: 0,
        bufferLength: 0.25,
      }),
    ).toBe('Windows Shared Mixer · 250 ms');

    expect(parseOutputDevice(makeDev('Speakers (Exclusive Audio DAC)')).isExclusive).toBe(false);
    expect(parseOutputDevice(makeDev('KS : USB Audio Interface')).backend).toBe('ks');
  });

  // --- Ola 4A: EM-008, EM-041, TM-051 ---
  it('[EM-008] enforces isNull precedence before KS/ASIO and rejects negated Exclusive labels', () => {
    const nullKs = parseOutputDevice(
      makeDev('Null Output', false, 0, { id: 'ks-null', outputId: 'ks-null' }),
      {
        outputEntries: [
          {
            guid: 'ks-null',
            name: 'KS',
            needsBitdepthConfig: false,
            needsDitherConfig: false,
            supportsMultipleStreams: false,
            isHighLatency: false,
            isLowLatency: true,
          },
        ],
      },
    );
    expect(nullKs.isNull).toBe(true);
    expect(nullKs.isExclusive).toBe(false);
    expect(nullKs.backend).toBe('null');
    expect(nullKs.iconKind).toBe('null');

    const nonExcl = parseOutputDevice(makeDev('Non-Exclusive Output'));
    expect(nonExcl.isExclusive).toBe(false);
    expect(nonExcl.backend).toBe('shared');
  });

  it('[EM-041] handles LHP-12 Default dual entries, Null Output empty name, UPnP, WASAPI event/push, and shared prefix stripping', () => {
    const lhp12Entries: HostOutputEntry[] = [
      {
        guid: '{EEEB07DE-C2C8-44C2-985C-C85856D96DA1}',
        name: '',
        needsBitdepthConfig: false,
        needsDitherConfig: false,
        supportsMultipleStreams: true,
        isHighLatency: false,
        isLowLatency: true,
      },
      {
        guid: '{9900B4F6-8431-4B0A-9556-A7FCB95B7403}',
        name: 'UPnP',
        needsBitdepthConfig: true,
        needsDitherConfig: true,
        supportsMultipleStreams: false,
        isHighLatency: true,
        isLowLatency: false,
      },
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
        guid: '{D41D2423-FBB0-4635-B233-7054F79814AB}',
        name: 'Default',
        needsBitdepthConfig: false,
        needsDitherConfig: false,
        supportsMultipleStreams: true,
        isHighLatency: false,
        isLowLatency: true,
      },
    ];

    const nullEmptyName = parseOutputDevice(
      makeDev('Silent Sink', false, 0, {
        outputId: '{eeeb07de-c2c8-44c2-985c-c85856d96da1}',
        deviceId: '{null-dev}',
      }),
      { outputEntries: lhp12Entries },
    );
    expect(nullEmptyName.isNull).toBe(true);
    expect(nullEmptyName.isExclusive).toBe(false);
    expect(nullEmptyName.backend).toBe('null');
    expect(nullEmptyName.iconKind).toBe('null');

    const realtekExcl = parseOutputDevice(
      makeDev('Speakers (Realtek(R) Audio) [exclusive]', true, 1, {
        outputId: '{0dd9b977-765b-4804-bf2d-b28ebf0c510d}',
        deviceId: '{6cd21323-34e1-4343-8941-a3d6c4fb37f5}',
      }),
      { outputEntries: lhp12Entries },
    );
    expect(realtekExcl.isExclusive).toBe(true);
    expect(realtekExcl.backend).toBe('wasapi-exclusive');

    const realtekShared = parseOutputDevice(
      makeDev('Speakers (Realtek(R) Audio)', false, 2, {
        outputId: '{d41d2423-fbb0-4635-b233-7054f79814ab}',
        deviceId: '{6cd21323-34e1-4343-8941-a3d6c4fb37f5}',
      }),
      { outputEntries: lhp12Entries },
    );
    expect(realtekShared.isExclusive).toBe(false);
    expect(realtekShared.backend).toBe('shared');

    const upnp = parseOutputDevice(
      makeDev('UPnP : Living Room Renderer', false, 3, {
        outputId: '{9900b4f6-8431-4b0a-9556-a7fcb95b7403}',
      }),
      { outputEntries: lhp12Entries },
    );
    expect(upnp.isExclusive).toBe(false);
    expect(upnp.backend).toBe('shared');
    expect(upnp.primaryLabel).toBe('Living Room Renderer');

    expect(parseOutputDevice(makeDev('Default : Speakers (USB)')).primaryLabel).toBe('Speakers');
    expect(parseOutputDevice(makeDev('WASAPI (event) : DAC')).backend).toBe('wasapi-exclusive');
    expect(parseOutputDevice(makeDev('WASAPI (push) : DAC')).backend).toBe('wasapi-exclusive');
  });

  it('[TM-051] formats clean mode tags for all OutputBackendKind variants', () => {
    expect(formatCleanModeTag('asio')).toBe('ASIO');
    expect(formatCleanModeTag('ks')).toBe('KS');
    expect(formatCleanModeTag('wasapi-exclusive')).toBe('Exclusive');
    expect(formatCleanModeTag('shared')).toBe('');
  });
});
