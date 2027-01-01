import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { ClassicalSection, LibraryMode } from '@/classical';
import { ModeSwitcher } from '@/components/ModeSwitcher';

export interface OpusTopBarProps {
  libraryMode: LibraryMode;
  onLibraryModeChange: (mode: LibraryMode) => void;
  activeSection: ClassicalSection;
  onSectionChange: (section: ClassicalSection) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  searchOpenRequest?: boolean;
  onConsumeSearchOpenRequest?: () => void;
  matchBadge?: string;
  onLayoutChange?: () => void;
  windowControls?: React.ReactNode;
}

const OPUS_NAV_ITEMS: ReadonlyArray<{ id: ClassicalSection; label: string }> = [
  { id: 'explore', label: 'Explore' },
  { id: 'composers', label: 'Composers' },
  { id: 'works', label: 'Works' },
  { id: 'albums', label: 'Albums' },
];

export const OpusTopBar: React.FC<OpusTopBarProps> = React.memo(
  ({
    libraryMode,
    onLibraryModeChange,
    activeSection,
    onSectionChange,
    searchQuery,
    onSearchChange,
    searchInputRef,
    searchOpenRequest = false,
    onConsumeSearchOpenRequest,
    matchBadge,
    onLayoutChange,
    windowControls,
  }) => {
    const internalInputRef = useRef<HTMLInputElement>(null);
    const inputRef = searchInputRef ?? internalInputRef;
    const searchWrapRef = useRef<HTMLDivElement>(null);
    const focusRafRef = useRef<number | null>(null);
    const [searchExpanded, setSearchExpanded] = useState(() => searchQuery.length > 0);

    const isSearchOpen = searchExpanded || searchQuery.length > 0;

    const focusSearchInput = useCallback(
      (selectAll = false) => {
        if (focusRafRef.current !== null) {
          window.cancelAnimationFrame(focusRafRef.current);
        }
        focusRafRef.current = window.requestAnimationFrame(() => {
          focusRafRef.current = null;
          inputRef.current?.focus();
          if (selectAll) {
            inputRef.current?.select();
          }
        });
      },
      [inputRef],
    );

    useEffect(() => {
      return () => {
        if (focusRafRef.current !== null) {
          window.cancelAnimationFrame(focusRafRef.current);
          focusRafRef.current = null;
        }
      };
    }, []);

    useEffect(() => {
      if (searchQuery.length > 0 && !searchExpanded) {
        setSearchExpanded(true);
      }
    }, [searchQuery, searchExpanded]);

    useEffect(() => {
      if (!searchOpenRequest) return;
      onConsumeSearchOpenRequest?.();
      setSearchExpanded(true);
      focusSearchInput(true);
    }, [searchOpenRequest, onConsumeSearchOpenRequest, focusSearchInput]);

    useEffect(() => {
      onLayoutChange?.();
    }, [isSearchOpen, onLayoutChange]);

    const handleOpenSearch = () => {
      setSearchExpanded(true);
      focusSearchInput(false);
    };

    const handleClearSearch = () => {
      onSearchChange('');
      inputRef.current?.focus();
    };

    const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (searchQuery.length > 0) {
        onSearchChange('');
      } else {
        setSearchExpanded(false);
        inputRef.current?.blur();
      }
    };

    const handleSearchBlur = (e: React.FocusEvent<HTMLDivElement>) => {
      if (searchQuery.length > 0) return;
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && searchWrapRef.current?.contains(nextTarget)) return;
      setSearchExpanded(false);
    };

    return (
      <div className="opus-topbar" data-opus-topbar="true">
        <div className="opus-topbar-left">
          <ModeSwitcher mode={libraryMode} onChange={onLibraryModeChange} />
        </div>

        <nav className="opus-topbar-nav" aria-label="Opus sections" data-no-drag="true">
          {OPUS_NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`opus-topbar-nav-item ${isActive ? 'is-active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                data-no-drag="true"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSectionChange(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="opus-topbar-right">
          <div
            ref={searchWrapRef}
            className={`opus-topbar-search ${isSearchOpen ? 'is-open' : ''}`}
            data-no-drag="true"
            onBlur={handleSearchBlur}
          >
            {isSearchOpen ? (
              <div className="opus-topbar-search-field" data-no-drag="true">
                <Search
                  size={13}
                  strokeWidth={1.75}
                  className="opus-topbar-search-icon"
                  aria-hidden="true"
                />
                <input
                  ref={inputRef}
                  type="text"
                  className="opus-topbar-search-input"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder="Search Opus…"
                  aria-label="Search Opus"
                  spellCheck={false}
                  data-no-drag="true"
                />
                {matchBadge && searchQuery.trim() && (
                  <span className="opus-topbar-search-badge">{matchBadge}</span>
                )}
                {searchQuery.length > 0 && (
                  <button
                    type="button"
                    className="opus-topbar-search-clear"
                    data-no-drag="true"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleClearSearch}
                    aria-label="Clear search"
                  >
                    <X size={12} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="icon-btn opus-topbar-search-toggle"
                data-no-drag="true"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleOpenSearch}
                title="Search Opus (Ctrl+F)"
                aria-label="Search Opus"
                aria-expanded={false}
              >
                <Search size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>

          {windowControls}
        </div>
      </div>
    );
  },
);

OpusTopBar.displayName = 'OpusTopBar';
