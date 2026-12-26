import React, { useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';

const MODAL_EXIT_MS = 180;

export function getModalPortalTarget(): Element | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector('.app-shell') ?? document.body;
}

/**
 * Prevents closing a modal when the user starts selecting/dragging text inside a
 * dialog and releases the mouse button outside over the backdrop.
 */
export function useDragSafeBackdrop(onClose: () => void) {
  const downOnBackdropRef = useRef(false);
  return {
    onMouseDown: (e: React.MouseEvent<HTMLElement>) => {
      downOnBackdropRef.current = e.target === e.currentTarget;
    },
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (downOnBackdropRef.current && e.target === e.currentTarget) {
        onClose();
      }
      downOnBackdropRef.current = false;
    },
  };
}

const FOCUSABLE_SELECTOR =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el.closest('[hidden], [inert]')) return false;
    if (el.style.display === 'none' || el.style.visibility === 'hidden') return false;
    return true;
  });
}

/**
 * Traps cyclic Tab / Shift+Tab keyboard focus inside an open modal container,
 * moves initial focus into the container once on open, and restores focus to the
 * previous element on close only if it is still connected in the DOM.
 */
export function useModalFocusTrap(
  isOpen: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!isOpen) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const container = containerRef.current;
    if (container && (!prevFocus || !container.contains(prevFocus))) {
      container.focus({ preventScroll: true });
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const host = containerRef.current;
      if (!host) return;
      const focusables = getFocusableElements(host);
      if (focusables.length === 0) {
        e.preventDefault();
        host.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || !host.contains(active) || active === first || active === host) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!active || !host.contains(active) || active === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
        prevFocus.focus({ preventScroll: true });
      }
    };
  }, [isOpen, containerRef]);
}

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  ariaLabel: string;
  cardClassName: string;
  kickerIcon?: React.ReactNode;
  kickerText?: string;
  title?: string;
  subtitle?: string;
  headerLeading?: React.ReactNode;
  headerRight?: React.ReactNode;
  headerContent?: React.ReactNode;
  subheader?: React.ReactNode;
  glassSurface?: boolean;
  closeAriaLabel?: string;
  children: React.ReactNode;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  isOpen,
  onClose,
  ariaLabel,
  cardClassName,
  kickerIcon,
  kickerText,
  title,
  subtitle,
  headerLeading,
  headerRight,
  headerContent,
  subheader,
  glassSurface = false,
  closeAriaLabel = 'Close dialog',
  children,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const safeClose = useCallback(() => {
    if (!isOpenRef.current) return;
    onCloseRef.current();
  }, []);

  const backdropHandlers = useDragSafeBackdrop(safeClose);
  const presence = useAnimatedPresence(isOpen, MODAL_EXIT_MS);
  const isExiting = presence.phase === 'exiting';

  useModalFocusTrap(isOpen, cardRef);

  useEffect(() => {
    if (!isOpen) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [isOpen]);

  if (!presence.mounted) return null;

  const portalTarget = getModalPortalTarget();
  if (!portalTarget) return null;

  return createPortal(
    <div
      className={`modal-backdrop${glassSurface ? ' modal-backdrop--glass' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      data-presence={presence.phase}
      aria-hidden={isExiting ? true : undefined}
      inert={isExiting}
      {...backdropHandlers}
    >
      {glassSurface && <div className="modal-glass-scrim" aria-hidden="true" />}
      <div
        ref={cardRef}
        tabIndex={-1}
        className={`modal-card ${cardClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header
          className={`modal-header${subheader ? ' has-subheader' : ''}${headerContent ? ' modal-header--compact' : ''}`}
        >
          {headerContent ? (
            <>
              {headerContent}
              <button
                type="button"
                className="modal-close-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={safeClose}
                title="Close (Esc)"
                aria-label={closeAriaLabel}
              >
                <X size={16} strokeWidth={1.75} />
              </button>
            </>
          ) : (
            <>
              <div className="modal-header-main">
                {headerLeading}
                <div className="modal-title-wrap">
                  <div className="modal-kicker">
                    {kickerIcon}
                    <span>{kickerText}</span>
                  </div>
                  <h2 className="modal-title">{title}</h2>
                  {subtitle && <div className="modal-subtitle">{subtitle}</div>}
                </div>
              </div>

              <div className="modal-header-actions">
                {headerRight}
                <button
                  type="button"
                  className="modal-close-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={safeClose}
                  title="Close (Esc)"
                  aria-label={closeAriaLabel}
                >
                  <X size={16} strokeWidth={1.75} />
                </button>
              </div>
            </>
          )}
        </header>

        {subheader}

        {children}
      </div>
    </div>,
    portalTarget,
  );
};
