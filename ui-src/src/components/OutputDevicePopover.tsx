import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Cpu,
  Headphones,
  Radio,
  RefreshCw,
  Settings,
  Speaker,
  Tv,
  VolumeOff,
} from 'lucide-react';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { useDismissable } from '@/hooks/useDismissable';
import { logDiag } from '@/services/diagLog';
import { fetchHostRuntimeCapabilities } from '@/services/audioEngine';
import { openPreferences } from '@/services/fbActions';
import {
  classifyOutputBackend,
  findMatchingOutputEntry,
  isExclusiveBackend,
} from '@/services/signalPath';
import {
  formatOutputTelemetry,
  groupOutputDevices,
  type OutputDeviceIconKind,
  type OutputDeviceLookupContext,
} from '@/utils/outputDevices';

interface OutputDevicePopoverProps {
  variant: 'bar' | 'now-playing';
  outputState: OutputDeviceState;
  refreshOutputDevices: () => Promise<void>;
  selectOutputDevice: (outputId: string, deviceId: string) => Promise<boolean>;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onToast?: (msg: string) => void;
}

function renderDeviceIcon(kind: OutputDeviceIconKind) {
  switch (kind) {
    case 'headphones':
      return <Headphones size={14} strokeWidth={1.75} />;
    case 'tv':
      return <Tv size={14} strokeWidth={1.75} />;
    case 'dac':
      return <Cpu size={14} strokeWidth={1.75} />;
    case 'null':
      return <VolumeOff size={14} strokeWidth={1.75} />;
    default:
      return <Speaker size={14} strokeWidth={1.75} />;
  }
}

export const OutputDevicePopover: React.FC<OutputDevicePopoverProps> = React.memo(
  ({
    variant,
    outputState,
    refreshOutputDevices,
    selectOutputDevice,
    isOpen,
    onOpenChange,
    onToast,
  }) => {
    const [internalOpen, setInternalOpen] = useState(false);
    const [switchingOutput, setSwitchingOutput] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [outputLookup, setOutputLookup] = useState<OutputDeviceLookupContext | undefined>(
      undefined,
    );
    const popoverRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const mountedRef = useRef(true);
    const onOpenChangeRef = useRef(onOpenChange);
    onOpenChangeRef.current = onOpenChange;

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    const open = isOpen !== undefined ? isOpen : internalOpen;
    const setOpen = (next: boolean) => {
      if (onOpenChangeRef.current) onOpenChangeRef.current(next);
      else setInternalOpen(next);
    };

    const activeOutputId = outputState.devices.find((d) => d.isCurrent)?.outputId ?? '';
    const activeOutputEntry = useMemo(
      () =>
        findMatchingOutputEntry(
          activeOutputId,
          outputState.currentOutputModule,
          outputLookup?.outputEntries,
        ),
      [activeOutputId, outputState.currentOutputModule, outputLookup?.outputEntries],
    );

    const activeBackend = classifyOutputBackend(
      outputState.currentOutputModule,
      outputState.currentDeviceName || outputState.currentOutputName,
      activeOutputEntry,
    );
    const isExclusiveOut = isExclusiveBackend(activeBackend);

    const groups = useMemo(
      () => groupOutputDevices(outputState.devices, outputLookup),
      [outputState.devices, outputLookup],
    );

    const telemetry = useMemo(
      () => formatOutputTelemetry(outputState, activeOutputEntry),
      [outputState, activeOutputEntry],
    );

    const loadOutputLookup = useCallback(async (forceRefresh = false) => {
      try {
        const caps = await fetchHostRuntimeCapabilities(forceRefresh);
        if (!mountedRef.current || !caps.available) return;
        setOutputLookup({
          outputEntries: caps.outputEntries,
          outputDevices: caps.outputDevices,
        });
      } catch (err) {
        logDiag('audio-console', 'Failed to read output module lookup capabilities', err);
      }
    }, []);

    const triggerRefresh = useCallback(async () => {
      if (refreshing) return;
      setRefreshing(true);
      try {
        await Promise.all([refreshOutputDevices(), loadOutputLookup(true)]);
      } catch (err) {
        logDiag('audio-console', 'Failed to refresh audio output devices', err);
        onToast?.('Failed to refresh audio output devices');
      } finally {
        if (mountedRef.current) setRefreshing(false);
      }
    }, [loadOutputLookup, onToast, refreshing, refreshOutputDevices]);

    // Fetch devices and host output module entries once when opened; close on outside click or Escape
    useEffect(() => {
      if (open) {
        void loadOutputLookup(false);
        void refreshOutputDevices().catch((err) => {
          logDiag('audio-console', 'Failed to refresh audio output devices', err);
        });
      }
    }, [loadOutputLookup, open, refreshOutputDevices]);

    useDismissable(open, popoverRef, () => setOpen(false));

    const handleDevicePick = async (outputId: string, deviceId: string, displayName: string) => {
      if (switchingOutput) return;
      setSwitchingOutput(true);
      setOpen(false);
      try {
        const ok = await selectOutputDevice(outputId, deviceId);
        if (ok) {
          onToast?.(`Output switched to ${displayName}`);
        } else {
          logDiag('audio-console', `Host rejected output switch to ${displayName}`);
          onToast?.(`Failed to switch output to ${displayName}`);
        }
      } catch (err) {
        logDiag('audio-console', `Failed to switch output to ${displayName}`, err);
        onToast?.(`Failed to switch output to ${displayName}`);
      } finally {
        if (mountedRef.current) setSwitchingOutput(false);
      }
    };

    const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
        return;
      }
      const container = listRef.current;
      if (!container) return;
      const buttons = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button.output-device-row:not(:disabled)'),
      );
      if (buttons.length === 0) return;
      e.preventDefault();
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      let nextIdx: number;
      if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = buttons.length - 1;
      } else if (e.key === 'ArrowDown') {
        nextIdx = idx < 0 ? 0 : (idx + 1) % buttons.length;
      } else {
        nextIdx = idx <= 0 ? buttons.length - 1 : idx - 1;
      }
      buttons[nextIdx]?.focus();
    };

    const title = `Audio Output: ${outputState.currentDeviceName || outputState.currentOutputName}`;

    return (
      <div className="pb-popover-wrap" ref={popoverRef}>
        {variant === 'now-playing' ? (
          <button
            type="button"
            className={`np-util-btn ${open ? 'is-active' : ''} ${isExclusiveOut ? 'is-exclusive' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen(!open)}
            title={title}
            aria-label="Audio Output Device"
          >
            <Radio size={18} strokeWidth={1.65} />
          </button>
        ) : (
          <button
            type="button"
            className={`pb-output-btn ${isExclusiveOut ? 'is-exclusive' : ''} ${open ? 'is-open' : ''}`}
            onClick={() => setOpen(!open)}
            title={title}
            aria-label="Audio Output Device"
          >
            <Speaker size={15} />
            {isExclusiveOut && <span className="exclusive-dot" />}
          </button>
        )}

        {open && (
          <div
            className={`output-popover ${variant === 'now-playing' ? 'np-output-popover' : ''}`}
            role="dialog"
            aria-label="Audio output devices"
          >
            <div className="output-popover-header">
              <div className="output-popover-heading">
                <div className="output-popover-title">Audio Output</div>
                <div className={`output-popover-sub ${isExclusiveOut ? 'is-exclusive' : ''}`}>
                  {isExclusiveOut && <span className="output-mode-dot" aria-hidden="true" />}
                  <span>{telemetry}</span>
                </div>
              </div>
              <button
                type="button"
                className="output-refresh-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void triggerRefresh()}
                title="Refresh audio devices"
                aria-label="Refresh audio devices"
              >
                <RefreshCw size={13} className={refreshing ? 'spin-icon' : ''} />
              </button>
            </div>

            <div
              ref={listRef}
              className="output-device-list"
              role="listbox"
              aria-label="Available output devices"
              onKeyDown={handleListKeyDown}
            >
              {groups.length === 0 ? (
                <div className="output-empty">Open in foobar2000 to switch audio devices</div>
              ) : (
                groups.map((group) => (
                  <div
                    key={group.id}
                    className={`output-group ${group.id === 'virtual' ? 'is-virtual' : ''}`}
                  >
                    <div className="output-group-label">{group.label}</div>
                    {group.items.map((item) => {
                      const { device } = item;
                      const toastLabel = item.secondaryLabel
                        ? `${item.primaryLabel} (${item.secondaryLabel})`
                        : item.primaryLabel;
                      return (
                        <button
                          key={`${device.outputId}:${device.deviceId}`}
                          type="button"
                          role="option"
                          aria-selected={device.isCurrent}
                          disabled={switchingOutput}
                          className={`output-device-row ${device.isCurrent ? 'is-current' : ''} ${item.isExclusive ? 'is-exclusive' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            void handleDevicePick(device.outputId, device.deviceId, toastLabel)
                          }
                        >
                          <span className="output-device-icon" aria-hidden="true">
                            {renderDeviceIcon(item.iconKind)}
                          </span>
                          <span className="output-device-copy">
                            <span className="output-device-primary">{item.primaryLabel}</span>
                            {item.secondaryLabel && (
                              <span className="output-device-secondary">{item.secondaryLabel}</span>
                            )}
                          </span>
                          <span className="output-device-tail">
                            {item.modeTag && (
                              <span className="output-mode-tag">{item.modeTag}</span>
                            )}
                            {device.isCurrent && (
                              <Check
                                size={14}
                                strokeWidth={2.2}
                                className="output-active-check"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>

            <div className="output-popover-footer">
              <button
                type="button"
                className="output-prefs-link"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setOpen(false);
                  void openPreferences();
                }}
              >
                <span className="output-prefs-link-left">
                  <Settings size={13} />
                  <span>Output Preferences</span>
                </span>
                <ChevronRight size={13} className="output-prefs-chevron" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
);

OutputDevicePopover.displayName = 'OutputDevicePopover';
