import React, { useRef, useState } from 'react';
import { clamp, clamp01 } from '@/utils/math';

interface ThinSliderProps {
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
  ariaLabel: string;
  className?: string;
  variant?: 'default' | 'accent' | 'perfect';
  step?: number;
}

export const ThinSlider: React.FC<ThinSliderProps> = React.memo(
  ({ min, max, value, onChange, ariaLabel, className = '', variant = 'default', step = 1 }) => {
    const trackRef = useRef<HTMLDivElement>(null);
    const [dragging, setDragging] = useState(false);

    const clamped = clamp(value, min, max);
    const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;

    const updateFromPointer = (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp01((clientX - rect.left) / rect.width);
      const raw = min + ratio * (max - min);
      const snapped = Math.round(raw / step) * step;
      const next = clamp(snapped, min, max);
      if (next !== clamped) {
        onChange(next);
      }
    };

    return (
      <div
        ref={trackRef}
        className={`thin-slider variant-${variant} ${dragging ? 'is-dragging' : ''} ${className}`}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(clamped)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          if (typeof e.currentTarget.setPointerCapture === 'function') {
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          setDragging(true);
          updateFromPointer(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!dragging) return;
          updateFromPointer(e.clientX);
        }}
        onPointerUp={(e) => {
          if (
            typeof e.currentTarget.hasPointerCapture === 'function' &&
            e.currentTarget.hasPointerCapture(e.pointerId)
          ) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          setDragging(false);
        }}
        onPointerCancel={(e) => {
          if (
            typeof e.currentTarget.hasPointerCapture === 'function' &&
            e.currentTarget.hasPointerCapture(e.pointerId)
          ) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          setDragging(false);
        }}
        onLostPointerCapture={() => setDragging(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = Math.min(max, clamped + step);
            if (next !== clamped) onChange(next);
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            const next = Math.max(min, clamped - step);
            if (next !== clamped) onChange(next);
          }
        }}
      >
        <div className="thin-slider-rail">
          <div className="thin-slider-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="thin-slider-thumb" style={{ left: `${pct}%` }} />
      </div>
    );
  },
);

ThinSlider.displayName = 'ThinSlider';
