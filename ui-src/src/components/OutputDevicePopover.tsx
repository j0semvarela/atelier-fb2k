import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Cpu,
  Headphones,
  RefreshCw,
  Settings,
  Speaker,
  Tv,
  VolumeOff,
} from 'lucide-react';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { AudioOutputIcon } from '@/components/PlaybackIcons';
import { useDismissable } from '@/hooks/useDismissable';
import { logDiag } from '@/services/diagLog';
import { fetchHostRuntimeCapabilities } from '@/services/audioEngine';
import { isHostAvailable, openPreferences } from '@/services/fbActions';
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
    const triggerRef = useRef<HTMLButtonElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const mountedRef = useRef(true);
    const lookupSeqRef = useRef(0);
    const switchingRef = useRef(false);
    const refreshingRef = useRef(false);
    const wasOpenRef = useRef(false);
    const restoreFocusOnCloseRef = useRef(false);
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
      const seq = ++lookupSeqRef.current;
      try {
        const caps = await fetchHostRuntimeCapabilities(forceRefresh);
        if (!mountedRef.current || seq !== lookupSeqRef.current || !caps.available) return;
        const entriesFailed = caps.failedDomains.includes('output-entries');
        const devicesFailed = caps.failedDomains.includes('output-devices');
        setOutputLookup((prev) => ({
          outputEntries: entriesFailed ? (prev?.outputEntries ?? []) : caps.outputEntries,
          outputDevices: devicesFailed ? (prev?.outputDevices ?? []) : caps.outputDevices,
        }));
      } catch (err) {
        logDiag('audio-console', 'Failed to read output module lookup capabilities', err);
      }
    }, []);

    const triggerRefresh = useCallback(async () => {
      if (refreshingRef.current) return;
      refreshingRef.current = true;
      setRefreshing(true);
      try {
        await Promise.all([refreshOutputDevices(), loadOutputLookup(true)]);
      } catch (err) {
        logDiag('audio-console', 'Failed to refresh audio output devices', err);
        onToast?.('Failed to refresh audio output devices');
      } finally {
        refreshingRef.current = false;
        if (mountedRef.current) setRefreshing(false);
      }
    }, [loadOutputLookup, onToast, refreshOutputDevices]);

    // Load host output module entries proactively on mount; refresh devices whenever opened
    useEffect(() => {
      void loadOutputLookup(false);
      if (open) {
        void refreshOutputDevices().catch((err) => {
          logDiag('audio-console', 'Failed to refresh audio output devices', err);
        });
      }
    }, [loadOutputLookup, open, refreshOutputDevices]);

    // Track Escape dismissal so focus returns to the trigger button cleanly
    useEffect(() => {
      if (!open) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          restoreFocusOnCloseRef.current = true;
        }
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => {
        window.removeEventListener('keydown', onKeyDown, true);
      };
    }, [open]);

    // Focus active option on open; restore focus to trigger on Escape close
    useEffect(() => {
      if (open && !wasOpenRef.current) {
        const container = listRef.current;
        if (container) {
          const activeOpt =
            container.querySelector<HTMLButtonElement>(
              'button.output-device-row[aria-selected="true"]:not(:disabled)',
            ) ??
            container.querySelector<HTMLButtonElement>('button.output-device-row:not(:disabled)');
          if (activeOpt) {
            activeOpt.focus();
          } else {
            container.focus();
          }
        }
      } else if (!open && wasOpenRef.current && restoreFocusOnCloseRef.current) {
        restoreFocusOnCloseRef.current = false;
        triggerRef.current?.focus();
      } else if (!open) {
        restoreFocusOnCloseRef.current = false;
      }
      wasOpenRef.current = open;
    }, [open]);

    useDismissable(open, popoverRef, () => setOpen(false));

    const handleDevicePick = async (
      outputId: string,
      deviceId: string,
      displayName: string,
      isCurrent: boolean,
    ) => {
      if (isCurrent) {
        setOpen(false);
        return;
      }
      if (switchingRef.current) return;
      switchingRef.current = true;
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
        switchingRef.current = false;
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
            ref={triggerRef}
            type="button"
            className={`np-util-btn pb-ctl pb-ctl--aux ${open ? 'is-active' : ''} ${isExclusiveOut ? 'is-exclusive' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen(!open)}
            title={title}
            aria-label="Audio Output Device"
          >
            <AudioOutputIcon size={18} />
          </button>
        ) : (
          <button
            ref={triggerRef}
            type="button"
            className={`pb-output-btn pb-ctl pb-ctl--aux ${isExclusiveOut ? 'is-exclusive' : ''} ${open ? 'is-open' : ''}`}
            onClick={() => setOpen(!open)}
            title={title}
            aria-label="Audio Output Device"
          >
            <AudioOutputIcon size={15} />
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
                disabled={refreshing}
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
              tabIndex={-1}
              aria-label="Available output devices"
              onKeyDown={handleListKeyDown}
            >
              {groups.length === 0 ? (
                <div className="output-empty">
                  {!isHostAvailable()
                    ? 'Open in foobar2000 to switch audio devices'
                    : 'No audio output devices reported by foobar2000'}
                </div>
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
                            void handleDevicePick(
                              device.outputId,
                              device.deviceId,
                              toastLabel,
                              device.isCurrent,
                            )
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
