import { useEffect, useRef, type RefObject } from 'react';

/**
 * Attaches outside-mousedown and capture-phase `Escape` dismissal for popovers/dropdowns.
 * Capture-phase `stopPropagation()` + `preventDefault()` ensures pressing `Escape` closes
 * ONLY the active popover without collapsing views or selections underneath in `App.tsx`.
 */
export function useDismissable(
  isOpen: boolean,
  containerRefs: RefObject<HTMLElement | null> | readonly RefObject<HTMLElement | null>[],
  onClose: () => void,
): void {
  const refsRef = useRef(containerRefs);
  refsRef.current = containerRefs;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      const list = Array.isArray(refsRef.current) ? refsRef.current : [refsRef.current];
      for (let i = 0; i < list.length; i++) {
        if (list[i].current?.contains(target)) return;
      }
      onCloseRef.current();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };

    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);
}
