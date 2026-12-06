import React, { createContext, useContext } from 'react';
import type { Track } from '@/types/models';

export interface AppActionsValue {
  cacheVersion: number;
  showToast: (message: string) => void;
  navigateToArtist: (artistName: string) => void;
  navigateToTrackAlbum: (track: Track) => void;
  openNowPlaying: () => void;
  openStudioAnalyzer: () => void;
  openSettings: () => void;
  openMetadata: () => void;
}

const noop = () => {};

const DEFAULT_APP_ACTIONS: AppActionsValue = {
  cacheVersion: 0,
  showToast: noop,
  navigateToArtist: noop,
  navigateToTrackAlbum: noop,
  openNowPlaying: noop,
  openStudioAnalyzer: noop,
  openSettings: noop,
  openMetadata: noop,
};

const AppActionsContext = createContext<AppActionsValue>(DEFAULT_APP_ACTIONS);

export const AppActionsProvider: React.FC<{
  value: AppActionsValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <AppActionsContext.Provider value={value}>{children}</AppActionsContext.Provider>
);

export function useAppActions(): AppActionsValue {
  return useContext(AppActionsContext);
}
