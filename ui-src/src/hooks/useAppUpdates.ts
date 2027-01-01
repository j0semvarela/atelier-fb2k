import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkForUpdates as checkLatestRelease,
  getAutoCheckUpdates,
  getCurrentAppVersion,
  getDismissedUpdateTag,
  setAutoCheckUpdates as persistAutoCheckUpdates,
  setDismissedUpdateTag,
  type AppReleaseInfo,
} from '@/services/updateChecker';

export type AppUpdateStatus = 'idle' | 'checking' | 'up-to-date' | 'available' | 'error';

export interface AppUpdatesState {
  currentVersion: string;
  status: AppUpdateStatus;
  release: AppReleaseInfo | null;
  expectedSha256: string | null;
  errorMessage: string | null;
  lastCheckedAt: number | null;
  autoCheckEnabled: boolean;
  setAutoCheckEnabled: (enabled: boolean) => void;
  hasUnseenUpdate: boolean;
  checkForUpdates: (force?: boolean) => Promise<void>;
  markUpdateSeen: () => void;
}

export const STARTUP_UPDATE_CHECK_DELAY_MS = 3_000;

export function useAppUpdates(): AppUpdatesState {
  const currentVersion = getCurrentAppVersion();
  const [status, setStatus] = useState<AppUpdateStatus>('idle');
  const [release, setRelease] = useState<AppReleaseInfo | null>(null);
  const [expectedSha256, setExpectedSha256] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [autoCheckEnabled, setAutoCheckEnabledState] = useState<boolean>(() =>
    getAutoCheckUpdates(),
  );
  const [dismissedTag, setDismissedTag] = useState<string | null>(() => getDismissedUpdateTag());

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const initialAutoCheckRef = useRef(autoCheckEnabled);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const checkForUpdates = useCallback(async (force = false): Promise<void> => {
    const seq = ++requestSeqRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (mountedRef.current) {
      setStatus('checking');
      setErrorMessage(null);
    }

    const result = await checkLatestRelease({
      force,
      signal: controller.signal,
    });

    if (!mountedRef.current || seq !== requestSeqRef.current) {
      return;
    }

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }

    if (result.status === 'error') {
      setStatus('error');
      setErrorMessage(result.errorMessage ?? 'Unable to check for updates.');
      return;
    }

    setStatus(result.status);
    setRelease(result.release);
    setExpectedSha256(result.expectedSha256);
    setLastCheckedAt(result.checkedAt);
    setErrorMessage(null);
  }, []);

  useEffect(() => {
    if (!initialAutoCheckRef.current) return;
    const timerId = window.setTimeout(() => {
      void checkForUpdates(false);
    }, STARTUP_UPDATE_CHECK_DELAY_MS);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [checkForUpdates]);

  const setAutoCheckEnabled = useCallback((enabled: boolean) => {
    setAutoCheckEnabledState(enabled);
    persistAutoCheckUpdates(enabled);
  }, []);

  const releaseTag = release?.tagName ?? null;
  const markUpdateSeen = useCallback(() => {
    if (!releaseTag) return;
    setDismissedUpdateTag(releaseTag);
    setDismissedTag(releaseTag);
  }, [releaseTag]);

  const hasUnseenUpdate =
    status === 'available' && release !== null && dismissedTag !== release.tagName;

  return {
    currentVersion,
    status,
    release,
    expectedSha256,
    errorMessage,
    lastCheckedAt,
    autoCheckEnabled,
    setAutoCheckEnabled,
    hasUnseenUpdate,
    checkForUpdates,
    markUpdateSeen,
  };
}
