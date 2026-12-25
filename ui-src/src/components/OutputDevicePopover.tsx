import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Check, ChevronRight, Settings } from 'lucide-react';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { AudioOutputIcon, DEFAULT_ICON_STROKE } from '@/components/PlaybackIcons';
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
  groupOutputDevices,
  type OutputDeviceGroup,
  type OutputDeviceLookupContext,
  type ParsedOutputDevice,
} from '@/utils/outputDevices';

export type AudioDeviceKind = 'virtual' | 'headphones' | 'dac' | 'tv' | 'speaker';
export type OutputModeTabId = 'exclusive' | 'shared' | 'virtual';

export interface OutputModeEntry {
  item: ParsedOutputDevice;
  groupId: OutputDeviceGroup['id'] | string;
  groupLabel: string;
}

export interface OutputModeTab {
  id: OutputModeTabId;
  label: string;
  entries: OutputModeEntry[];
}

export interface OutputModePartition {
  tabs: OutputModeTab[];
  exclusive: OutputModeEntry[];
  shared: OutputModeEntry[];
  virtual: OutputModeEntry[];
  initialTab: OutputModeTabId;
  activeTab: OutputModeTabId | null;
}

/**
 * Pure deterministic partitioner that maps outputDevices.ts groups into mode tabs
 * without duplicating or hiding any device.
 * - `direct` & `wasapi-exclusive` -> `exclusive`
 * - `virtual` -> `virtual` (tab exposed only when non-empty)
 * - `shared` and any unexpected/unknown group -> `shared` (exhaustive fallback)
 */
export function groupOutputDevicesByMode(
  groups: readonly OutputDeviceGroup[],
): OutputModePartition {
  const exclusive: OutputModeEntry[] = [];
  const shared: OutputModeEntry[] = [];
  const virtual: OutputModeEntry[] = [];
  let activeTab: OutputModeTabId | null = null;

  for (const group of groups) {
    let target: OutputModeTabId;
    switch (group.id) {
      case 'direct':
      case 'wasapi-exclusive':
        target = 'exclusive';
        break;
      case 'virtual':
        target = 'virtual';
        break;
      case 'shared':
      default:
        target = 'shared';
        break;
    }

    const bucket = target === 'exclusive' ? exclusive : target === 'virtual' ? virtual : shared;
    for (const item of group.items) {
      bucket.push({ item, groupId: group.id, groupLabel: group.label });
      if (activeTab === null && item.device.isCurrent) {
        activeTab = target;
      }
    }
  }

  const tabs: OutputModeTab[] = [
    { id: 'exclusive', label: 'Exclusive', entries: exclusive },
    { id: 'shared', label: 'Shared', entries: shared },
  ];
  if (virtual.length > 0) {
    tabs.push({ id: 'virtual', label: 'Virtual', entries: virtual });
  }

  let initialTab: OutputModeTabId;
  if (activeTab && tabs.some((tab) => tab.id === activeTab)) {
    initialTab = activeTab;
  } else {
    initialTab = tabs.find((tab) => tab.entries.length > 0)?.id ?? 'exclusive';
  }

  return {
    tabs,
    exclusive,
    shared,
    virtual,
    initialTab,
    activeTab,
  };
}

const VIRTUAL_DEVICE_RE = /\b(?:virtual|vb-?cable|voicemeeter|cable|null)\b/i;
const HEADPHONES_BT_RE =
  /\b(?:headphone|headphones|headset|earphone|earphones|iem|bose|airpods|buds|bluetooth|hands-?free|a2dp)\b|\b(?:wh|wf)-/i;
const DAC_PRO_DEVICE_RE =
  /\b(?:dac|hiby|fiio|ifi|topping|schiit|smsl|moondrop|focusrite|usb\s+audio|asio|s\/pdif|spdif|optical|coax|coaxial)\b/i;
const TV_MONITOR_DEVICE_RE =
  /\b(?:lg|samsung|sony|hdmi|tv|displayport|dp|nvidia|amd|monitor|oled)\b/i;

/**
 * Pure deterministic frontend classifier for Audio Output device icons.
 * Precedence is strict to prevent vendor/protocol false positives:
 * 1. Virtual  2. Headphones / Bluetooth  3. DAC / USB / ASIO / S/PDIF (never WASAPI)
 * 4. TV / Monitor / HDMI / DisplayPort  5. Speakers (fallback)
 */
export function classifyAudioDeviceKind(name: string, subtitleOrGroup = ''): AudioDeviceKind {
  const normalizedGroup = subtitleOrGroup.trim().toLowerCase();
  const combined = `${name} ${subtitleOrGroup}`.trim();

  if (normalizedGroup === 'virtual' || VIRTUAL_DEVICE_RE.test(combined)) {
    return 'virtual';
  }
  if (HEADPHONES_BT_RE.test(combined)) {
    return 'headphones';
  }
  if (DAC_PRO_DEVICE_RE.test(combined)) {
    return 'dac';
  }
  if (TV_MONITOR_DEVICE_RE.test(combined)) {
    return 'tv';
  }
  return 'speaker';
}

interface OutputDevicePopoverProps {
  variant: 'bar' | 'now-playing';
  layoutKey?: string;
  outputState: OutputDeviceState;
  refreshOutputDevices: () => Promise<void>;
  selectOutputDevice: (outputId: string, deviceId: string) => Promise<boolean>;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onToast?: (msg: string) => void;
}

export const NP_OUTPUT_MEDIUM_MAX_HEIGHT_PX = 900;
export const NP_OUTPUT_MEDIUM_MAX_WIDTH_PX = 1180;
export const NP_OUTPUT_COMPACT_MAX_HEIGHT_PX = 720;
export const NP_OUTPUT_COMPACT_MAX_WIDTH_PX = 820;

export type NowPlayingPopoverScaleTier = 'base' | 'medium' | 'compact';

export interface NowPlayingPopoverMetrics {
  tier: NowPlayingPopoverScaleTier;
  gapPx: number;
  viewportMarginPx: number;
  minDownwardHeightPx: number;
  defaultMaxHeightPx: number;
  popoverWidthPx: number;
}

/**
 * Resolves Now Playing Audio Output popover geometry for the current viewport tuple
 * (window.innerWidth, window.innerHeight), mirroring the exact @media (max-height), (max-width)
 * breakpoints in now-playing.css. Used exclusively by variant="now-playing" (PlayerBar is untouched).
 */
export function resolveNowPlayingPopoverMetrics(
  viewportWidth: number,
  viewportHeight: number,
): NowPlayingPopoverMetrics {
  const safeW = Math.max(0, viewportWidth);
  const safeH = Math.max(0, viewportHeight);
  const hasW = safeW > 0;
  const hasH = safeH > 0;

  if (
    (hasH && safeH <= NP_OUTPUT_COMPACT_MAX_HEIGHT_PX) ||
    (hasW && safeW <= NP_OUTPUT_COMPACT_MAX_WIDTH_PX)
  ) {
    const viewportMarginPx = 10;
    const clampedW = Math.min(274, Math.max(248, safeW * 0.34));
    const popoverWidthPx = hasW
      ? Math.min(clampedW, Math.max(0, safeW - viewportMarginPx * 2))
      : 274;
    return {
      tier: 'compact',
      gapPx: 6,
      viewportMarginPx,
      minDownwardHeightPx: 192,
      defaultMaxHeightPx: 360,
      popoverWidthPx,
    };
  }

  if (
    (hasH && safeH <= NP_OUTPUT_MEDIUM_MAX_HEIGHT_PX) ||
    (hasW && safeW <= NP_OUTPUT_MEDIUM_MAX_WIDTH_PX)
  ) {
    const viewportMarginPx = 10;
    const clampedW = Math.min(298, Math.max(276, safeW * 0.27));
    const popoverWidthPx = hasW
      ? Math.min(clampedW, Math.max(0, safeW - viewportMarginPx * 2))
      : 298;
    return {
      tier: 'medium',
      gapPx: 8,
      viewportMarginPx,
      minDownwardHeightPx: 214,
      defaultMaxHeightPx: 400,
      popoverWidthPx,
    };
  }

  const viewportMarginPx = 12;
  const popoverWidthPx = hasW ? Math.min(336, Math.max(0, safeW - viewportMarginPx * 2)) : 336;
  return {
    tier: 'base',
    gapPx: 10,
    viewportMarginPx,
    minDownwardHeightPx: 240,
    defaultMaxHeightPx: 460,
    popoverWidthPx,
  };
}

interface NowPlayingPopoverPlacement {
  placement: 'down' | 'up';
  maxHeight: number | null;
  shiftX: number;
}

const DEFAULT_NP_PLACEMENT: NowPlayingPopoverPlacement = {
  placement: 'down',
  maxHeight: null,
  shiftX: 0,
};

const OutputRefreshIcon: React.FC<{ className?: string }> = React.memo(({ className }) => (
  <svg
    width={15}
    height={15}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={DEFAULT_ICON_STROKE}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <path d="M20 11A8 8 0 0 0 6.3 5.7L4 8" />
    <path d="M4 4V8H8" />
    <path d="M4 13A8 8 0 0 0 17.7 18.3L20 16" />
    <path d="M20 20V16H16" />
  </svg>
));
OutputRefreshIcon.displayName = 'OutputRefreshIcon';

function renderDeviceIcon(kind: AudioDeviceKind) {
  const common = {
    width: 19,
    height: 19,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: DEFAULT_ICON_STROKE,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    focusable: false as const,
  };

  switch (kind) {
    case 'virtual':
      return (
        <svg {...common}>
          <circle cx="6.5" cy="17.5" r="2.5" />
          <circle cx="17.5" cy="6.5" r="2.5" />
          <path d="M9 17.5H12.2A2.5 2.5 0 0 0 14.7 15V9A2.5 2.5 0 0 1 17.2 6.5" />
        </svg>
      );
    case 'headphones':
      return (
        <svg {...common}>
          <path d="M4.5 14V12A7.5 7.5 0 0 1 19.5 12V14" />
          <rect x="3.5" y="13.5" width="3.6" height="6" rx="1.6" />
          <rect x="16.9" y="13.5" width="3.6" height="6" rx="1.6" />
        </svg>
      );
    case 'dac':
      return (
        <svg {...common}>
          <rect x="3" y="7.5" width="18" height="9" rx="2.2" />
          <circle cx="15.8" cy="12" r="2" />
          <path d="M6.8 10.6H10.6" />
          <path d="M6.8 13.4H9.4" />
        </svg>
      );
    case 'tv':
      return (
        <svg {...common}>
          <rect x="3" y="4.5" width="18" height="12" rx="2" />
          <path d="M8.5 20H15.5" />
          <path d="M12 16.5V20" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="5.5" y="3.2" width="13" height="17.6" rx="2.2" />
          <circle cx="12" cy="8.2" r="1.15" />
          <circle cx="12" cy="14.6" r="2.8" />
        </svg>
      );
  }
}

export const OutputDevicePopover: React.FC<OutputDevicePopoverProps> = React.memo(
  ({
    variant,
    layoutKey,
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
    const [npPlacement, setNpPlacement] =
      useState<NowPlayingPopoverPlacement>(DEFAULT_NP_PLACEMENT);
    const tabIdPrefix = useId();
    const popoverRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const tabRefs = useRef<Partial<Record<OutputModeTabId, HTMLButtonElement | null>>>({});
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

    const modePartition = useMemo(() => groupOutputDevicesByMode(groups), [groups]);

    const [selectedTab, setSelectedTab] = useState<OutputModeTabId>(() => modePartition.initialTab);
    const [prevOpen, setPrevOpen] = useState(open);

    // Sync selected mode tab immediately on every closed -> open transition (even after external
    // device changes while mounted), while respecting manual tab switches while open.
    if (open !== prevOpen) {
      setPrevOpen(open);
      if (open) {
        setSelectedTab(modePartition.initialTab);
      }
    }

    const activeTabObj = useMemo(() => {
      const exact = modePartition.tabs.find((tab) => tab.id === selectedTab);
      if (exact) return exact;
      return (
        modePartition.tabs.find((tab) => tab.entries.length > 0) ??
        modePartition.tabs[0] ?? { id: 'exclusive' as const, label: 'Exclusive', entries: [] }
      );
    }, [modePartition.tabs, selectedTab]);

    const resolvedTab = activeTabObj.id;
    const visibleEntries = activeTabObj.entries;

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

    // Measure trigger position only when Now Playing popover opens, layout changes, or window resizes
    useLayoutEffect(() => {
      if (!open || variant !== 'now-playing') {
        setNpPlacement((prev) =>
          prev.placement === 'down' && prev.maxHeight === null && prev.shiftX === 0
            ? prev
            : DEFAULT_NP_PLACEMENT,
        );
        return;
      }

      const measure = () => {
        const triggerEl = triggerRef.current;
        if (!triggerEl) return;
        const rect = triggerEl.getBoundingClientRect();
        const isZeroRect =
          rect.top === 0 &&
          rect.bottom === 0 &&
          rect.left === 0 &&
          rect.right === 0 &&
          rect.width === 0 &&
          rect.height === 0;
        if (isZeroRect) {
          setNpPlacement((prev) =>
            prev.placement === 'down' && prev.maxHeight === null && prev.shiftX === 0
              ? prev
              : DEFAULT_NP_PLACEMENT,
          );
          return;
        }

        const viewportH = window.innerHeight || document.documentElement.clientHeight || 0;
        const viewportW = window.innerWidth || document.documentElement.clientWidth || 0;
        const metrics = resolveNowPlayingPopoverMetrics(viewportW, viewportH);
        const spaceBelow = viewportH - rect.bottom - metrics.gapPx - metrics.viewportMarginPx;
        const spaceAbove = rect.top - metrics.gapPx - metrics.viewportMarginPx;

        const placement: 'down' | 'up' =
          spaceBelow < metrics.minDownwardHeightPx && spaceAbove > spaceBelow ? 'up' : 'down';
        const availableV = Math.max(0, Math.floor(placement === 'up' ? spaceAbove : spaceBelow));
        const maxHeight = availableV > 0 ? Math.min(metrics.defaultMaxHeightPx, availableV) : null;

        let shiftX = 0;
        if (viewportW > 0) {
          const popoverW = metrics.popoverWidthPx;
          const triggerCenterX = rect.left + rect.width / 2;
          const idealLeft = triggerCenterX - popoverW / 2;
          const minLeft = metrics.viewportMarginPx;
          const maxLeft = Math.max(minLeft, viewportW - metrics.viewportMarginPx - popoverW);
          const clampedLeft = Math.min(Math.max(idealLeft, minLeft), maxLeft);
          shiftX = Math.round(clampedLeft - idealLeft);
        }

        setNpPlacement((prev) =>
          prev.placement === placement && prev.maxHeight === maxHeight && prev.shiftX === shiftX
            ? prev
            : { placement, maxHeight, shiftX },
        );
      };

      measure();
      window.addEventListener('resize', measure, { passive: true });
      return () => {
        window.removeEventListener('resize', measure);
      };
    }, [open, variant, layoutKey]);

    const npPopoverStyle = useMemo<React.CSSProperties | undefined>(() => {
      if (variant !== 'now-playing') return undefined;
      const style: Record<string, string> = {};
      if (npPlacement.maxHeight !== null) {
        style['--np-output-max-h'] = `${npPlacement.maxHeight}px`;
      }
      if (npPlacement.shiftX !== 0) {
        style['--np-output-shift-x'] = `${npPlacement.shiftX}px`;
      }
      return Object.keys(style).length > 0 ? (style as React.CSSProperties) : undefined;
    }, [variant, npPlacement.maxHeight, npPlacement.shiftX]);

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

    const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      const tabs = modePartition.tabs;
      if (tabs.length === 0) return;
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') {
        return;
      }
      e.preventDefault();
      const idx = tabs.findIndex((tab) => tab.id === resolvedTab);
      let nextIdx: number;
      if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = tabs.length - 1;
      } else if (e.key === 'ArrowRight') {
        nextIdx = idx < 0 ? 0 : (idx + 1) % tabs.length;
      } else {
        nextIdx = idx <= 0 ? tabs.length - 1 : idx - 1;
      }
      const nextTab = tabs[nextIdx];
      if (!nextTab) return;
      setSelectedTab(nextTab.id);
      tabRefs.current[nextTab.id]?.focus();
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
    const emptyModeLabel =
      resolvedTab === 'exclusive'
        ? 'No exclusive output devices reported'
        : resolvedTab === 'virtual'
          ? 'No virtual output devices reported'
          : 'No shared output devices reported';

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
            {isExclusiveOut && <span className="exclusive-dot" aria-hidden="true" />}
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
            {isExclusiveOut && <span className="exclusive-dot" aria-hidden="true" />}
          </button>
        )}

        {open && (
          <div
            className={
              variant === 'now-playing'
                ? `output-popover audio-output-popover np-output-popover${npPlacement.placement === 'up' ? ' is-flipped-up' : ''}`
                : 'output-popover audio-output-popover'
            }
            data-placement={variant === 'now-playing' ? npPlacement.placement : undefined}
            style={npPopoverStyle}
            role="dialog"
            aria-label="Audio output devices"
          >
            <div className="output-popover-header audio-output-header">
              <div className="output-popover-title">Audio Output</div>
              <button
                type="button"
                className="output-refresh-btn pb-ctl pb-ctl--aux"
                disabled={refreshing}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void triggerRefresh()}
                title="Refresh audio devices"
                aria-label="Refresh audio devices"
              >
                <OutputRefreshIcon className={refreshing ? 'spin-icon' : undefined} />
              </button>
            </div>

            {modePartition.tabs.length > 0 && (
              <div
                className="output-mode-tabs"
                role="tablist"
                aria-label="Output mode"
                onKeyDown={handleTabKeyDown}
              >
                {modePartition.tabs.map((tab) => {
                  const isSelected = tab.id === resolvedTab;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabRefs.current[tab.id] = el;
                      }}
                      id={`${tabIdPrefix}-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      aria-controls={`${tabIdPrefix}-panel`}
                      tabIndex={isSelected ? 0 : -1}
                      className={`output-mode-tab ${isSelected ? 'is-selected' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setSelectedTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div
              role="tabpanel"
              id={`${tabIdPrefix}-panel`}
              aria-labelledby={`${tabIdPrefix}-tab-${resolvedTab}`}
              className="audio-output-tabpanel"
            >
              {resolvedTab === 'exclusive' && visibleEntries.length > 0 && (
                <div className="output-mode-note">Direct hardware path · Bit-Perfect</div>
              )}

              <div
                ref={listRef}
                className="output-device-list audio-output-device-list"
                role="listbox"
                tabIndex={-1}
                aria-label="Available output devices"
                onKeyDown={handleListKeyDown}
              >
                {outputState.devices.length === 0 ? (
                  <div className="output-empty">
                    {!isHostAvailable()
                      ? 'Open in foobar2000 to switch audio devices'
                      : 'No audio output devices reported by foobar2000'}
                  </div>
                ) : visibleEntries.length === 0 ? (
                  <div className="output-empty">{emptyModeLabel}</div>
                ) : (
                  visibleEntries.map(({ item, groupId, groupLabel }) => {
                    const { device } = item;
                    const toastLabel = item.secondaryLabel
                      ? `${item.primaryLabel} (${item.secondaryLabel})`
                      : item.primaryLabel;
                    const deviceKind = classifyAudioDeviceKind(
                      item.primaryLabel,
                      [item.secondaryLabel, item.backend === 'asio' ? 'ASIO' : '', groupLabel]
                        .filter(Boolean)
                        .join(' '),
                    );
                    const showRowModeTag =
                      groupId === 'direct' &&
                      (item.backend === 'asio' || item.backend === 'ks') &&
                      Boolean(item.modeTag);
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
                        <span
                          className="output-device-icon"
                          data-device-kind={deviceKind}
                          aria-hidden="true"
                        >
                          {renderDeviceIcon(deviceKind)}
                        </span>
                        <span className="output-device-copy">
                          <span className="output-device-primary">{item.primaryLabel}</span>
                          {item.secondaryLabel && (
                            <span className="output-device-secondary">{item.secondaryLabel}</span>
                          )}
                        </span>
                        <span className="output-device-tail">
                          {showRowModeTag && (
                            <span className="output-mode-tag">{item.modeTag}</span>
                          )}
                          {device.isCurrent && (
                            <Check
                              size={15}
                              strokeWidth={DEFAULT_ICON_STROKE}
                              className="output-active-check"
                              aria-hidden="true"
                            />
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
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
                  <Settings size={13} strokeWidth={DEFAULT_ICON_STROKE} aria-hidden="true" />
                  <span>Output Preferences</span>
                </span>
                <ChevronRight
                  size={13}
                  strokeWidth={DEFAULT_ICON_STROKE}
                  className="output-prefs-chevron"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
);

OutputDevicePopover.displayName = 'OutputDevicePopover';
