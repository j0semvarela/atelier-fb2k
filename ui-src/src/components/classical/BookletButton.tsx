import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, FileText } from 'lucide-react';
import { useAlbumBooklets } from '@/classical/useAlbumBooklets';
import { useDismissable } from '@/hooks/useDismissable';

const PDF_EXT_RE = /\.pdf$/i;

export type BookletButtonVariant = 'compact' | 'header';

export interface BookletButtonProps {
  albumDir: string | null | undefined;
  cacheVersion?: number;
  variant?: BookletButtonVariant;
  onToast?: (msg: string) => void;
}

export function extractBookletFilename(filePath: string): string {
  const trimmed = filePath.trim();
  const lastSep = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  return lastSep >= 0 ? trimmed.slice(lastSep + 1) : trimmed;
}

export const BookletButton: React.FC<BookletButtonProps> = React.memo(
  ({ albumDir, cacheVersion = 0, variant = 'header', onToast }) => {
    const { booklets, openBooklet } = useAlbumBooklets(albumDir, cacheVersion);
    const [menuOpen, setMenuOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    const pdfBooklets = useMemo(
      () => booklets.filter((p) => typeof p === 'string' && PDF_EXT_RE.test(p.trim())),
      [booklets],
    );

    const closeMenu = useCallback(() => setMenuOpen(false), []);
    useDismissable(menuOpen, containerRef, closeMenu);

    useEffect(() => {
      setMenuOpen(false);
    }, [albumDir, cacheVersion]);

    const handleOpenPdf = useCallback(
      async (filePath: string) => {
        setMenuOpen(false);
        if (!PDF_EXT_RE.test(filePath.trim())) {
          onToast?.('Could not open PDF booklet');
          return;
        }
        const ok = await openBooklet(filePath);
        if (!ok) {
          onToast?.('Could not open PDF booklet');
        }
      },
      [openBooklet, onToast],
    );

    if (pdfBooklets.length === 0) return null;

    const iconSize = variant === 'compact' ? 13 : 14;
    const buttonLabel = variant === 'compact' ? 'Booklet' : 'Booklet / Notes';

    if (pdfBooklets.length === 1) {
      const singlePath = pdfBooklets[0];
      const fileName = extractBookletFilename(singlePath);
      return (
        <button
          type="button"
          className={`booklet-btn booklet-btn--${variant}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void handleOpenPdf(singlePath)}
          title={`Open ${fileName}`}
          aria-label={buttonLabel}
        >
          <BookOpen size={iconSize} strokeWidth={1.75} aria-hidden="true" />
          <span>{buttonLabel}</span>
        </button>
      );
    }

    return (
      <div className={`booklet-control booklet-control--${variant}`} ref={containerRef}>
        <button
          type="button"
          className={`booklet-btn booklet-btn--${variant} ${menuOpen ? 'is-open' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMenuOpen((prev) => !prev)}
          title={buttonLabel}
          aria-label={buttonLabel}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
        >
          <BookOpen size={iconSize} strokeWidth={1.75} aria-hidden="true" />
          <span>{buttonLabel}</span>
          <ChevronDown size={12} strokeWidth={1.8} className="booklet-chevron" aria-hidden="true" />
        </button>

        {menuOpen && (
          <div
            className={`output-popover booklet-popover booklet-popover--${variant}`}
            role="menu"
            aria-label="Booklet / Notes"
          >
            <div className="output-popover-header booklet-popover-header">
              <div className="output-popover-heading">
                <div className="output-popover-title">Booklet / Notes</div>
                <div className="output-popover-sub">{pdfBooklets.length} PDF</div>
              </div>
            </div>
            <div className="booklet-popover-list">
              {pdfBooklets.map((pdfPath) => {
                const fileName = extractBookletFilename(pdfPath);
                return (
                  <button
                    key={pdfPath}
                    type="button"
                    role="menuitem"
                    className="booklet-popover-row"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleOpenPdf(pdfPath)}
                    title={fileName}
                  >
                    <FileText
                      size={13}
                      strokeWidth={1.75}
                      className="booklet-popover-icon"
                      aria-hidden="true"
                    />
                    <span className="booklet-popover-name">{fileName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  },
);

BookletButton.displayName = 'BookletButton';
