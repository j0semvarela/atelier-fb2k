import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { resetVolumeState } from '@/services/volumeStore';

afterEach(() => {
  resetVolumeState();
  if (typeof document !== 'undefined') {
    cleanup();
  }
});
