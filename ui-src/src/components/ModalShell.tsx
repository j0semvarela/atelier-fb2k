import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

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

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  ariaLabel: string;
  cardClassName: string;
  kickerIcon: React.ReactNode;
  kickerText: string;
  title: string;
  subtitle?: string;
  headerLeading?: React.ReactNode;
  headerRight?: React.ReactNode;
  subheader?: React.ReactNode;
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
  subheader,
  closeAriaLabel = 'Close dialog',
  children,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const backdropHandlers = useDragSafeBackdrop(onClose);

  useEffect(() => {
    if (!isOpen) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    cardRef.current?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (prevFocus && typeof prevFocus.focus === 'function') {
        prevFocus.focus({ preventScroll: true });
      }
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const portalTarget = getModalPortalTarget();
  if (!portalTarget) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      {...backdropHandlers}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className={`modal-card ${cardClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={`modal-header ${subheader ? 'has-subheader' : ''}`}>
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
              onClick={onClose}
              title="Close (Esc)"
              aria-label={closeAriaLabel}
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {subheader}

        {children}
      </div>
    </div>,
    portalTarget,
  );
};
