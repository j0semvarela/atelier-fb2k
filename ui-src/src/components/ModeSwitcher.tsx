import React from 'react';
import type { LibraryMode } from '@/classical/types';

export interface ModeSwitcherProps {
  mode: LibraryMode;
  onChange: (mode: LibraryMode) => void;
  className?: string;
}

export const ModeSwitcher: React.FC<ModeSwitcherProps> = React.memo(
  ({ mode, onChange, className }) => {
    const isStandard = mode === 'standard';
    const isClassical = mode === 'classical';

    return (
      <div
        className={`mode-switcher ${className ?? ''}`.trim()}
        role="group"
        aria-label="Library mode"
        data-active-mode={mode}
        data-no-drag="true"
        data-titlebar-no-drag="true"
      >
        <button
          type="button"
          className={`mode-switcher-btn mode-switcher-btn--atelier ${isStandard ? 'is-active' : ''}`}
          aria-pressed={isStandard}
          data-no-drag="true"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange('standard')}
        >
          Atelier
        </button>

        <span className="mode-switcher-sep" aria-hidden="true">
          /
        </span>

        <button
          type="button"
          className={`mode-switcher-btn mode-switcher-btn--opus ${isClassical ? 'is-active' : ''}`}
          aria-pressed={isClassical}
          data-no-drag="true"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange('classical')}
        >
          Opus
        </button>
      </div>
    );
  },
);

ModeSwitcher.displayName = 'ModeSwitcher';
