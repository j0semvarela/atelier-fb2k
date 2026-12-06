import React, { useEffect, useRef, useState } from 'react';
import { Check, Radio, Settings, Speaker } from 'lucide-react';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { useDismissable } from '@/hooks/useDismissable';
import { openPreferences } from '@/services/fbActions';
import {
  classifyOutputBackend,
  formatBackendLabel,
  formatBackendShortBadge,
  isExclusiveBackend,
} from '@/services/signalPath';

interface OutputDevicePopoverProps {
  variant: 'bar' | 'now-playing';
  outputState: OutputDeviceState;
  refreshOutputDevices: () => Promise<void>;
  selectOutputDevice: (outputId: string, deviceId: string) => Promise<boolean>;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onToast?: (msg: string) => void;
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
    const popoverRef = useRef<HTMLDivElement>(null);
    const onOpenChangeRef = useRef(onOpenChange);
    onOpenChangeRef.current = onOpenChange;

    const open = isOpen !== undefined ? isOpen : internalOpen;
    const setOpen = (next: boolean) => {
      if (onOpenChangeRef.current) onOpenChangeRef.current(next);
      else setInternalOpen(next);
    };

    const activeBackend = classifyOutputBackend(
      outputState.currentOutputModule,
      outputState.currentDeviceName || outputState.currentOutputName,
    );
    const isExclusiveOut = isExclusiveBackend(activeBackend);

    // Fetch devices once when opened; close on outside click or Escape
    useEffect(() => {
      if (open) void refreshOutputDevices();
    }, [open, refreshOutputDevices]);

    useDismissable(open, popoverRef, () => setOpen(false));

    const handleDevicePick = async (outputId: string, deviceId: string, name: string) => {
      if (switchingOutput) return;
      setSwitchingOutput(true);
      setOpen(false);
      try {
        const ok = await selectOutputDevice(outputId, deviceId);
        if (ok) {
          onToast?.(`Output switched to ${name}`);
        }
      } finally {
        setSwitchingOutput(false);
      }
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
              <span>Audio Output Device</span>
              {isExclusiveOut && (
                <span className="exclusive-tag">{formatBackendLabel(activeBackend).toUpperCase()}</span>
              )}
            </div>
            <div className="output-device-list">
              {outputState.devices.length === 0 ? (
                <div className="output-empty">Open in foobar2000 to switch audio devices</div>
              ) : (
                outputState.devices.map((dev) => {
                  const devBackend = classifyOutputBackend(undefined, dev.name);
                  const isDevExclusive = isExclusiveBackend(devBackend);
                  return (
                    <button
                      key={`${dev.outputId}:${dev.deviceId}`}
                      type="button"
                      disabled={switchingOutput}
                      className={`output-device-item ${dev.isCurrent ? 'is-current' : ''}`}
                      onClick={() => void handleDevicePick(dev.outputId, dev.deviceId, dev.name)}
                    >
                      <span className="output-device-check">
                        {dev.isCurrent && <Check size={14} />}
                      </span>
                      <span className="output-device-name">{dev.name}</span>
                      {isDevExclusive && (
                        <span className="output-badge-ex">{formatBackendShortBadge(devBackend)}</span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
            <div className="output-popover-footer">
              <button
                type="button"
                className="output-prefs-link"
                onClick={() => {
                  setOpen(false);
                  void openPreferences();
                }}
              >
                <Settings size={13} />
                <span>Open Output Preferences…</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
);

OutputDevicePopover.displayName = 'OutputDevicePopover';
