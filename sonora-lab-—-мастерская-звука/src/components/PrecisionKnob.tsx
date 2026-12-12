import React, {useCallback, useRef, useState} from 'react';
import {clamp} from '../audio/dspMath';

interface PrecisionKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  size?: number;
  bipolar?: boolean;
  logScale?: boolean;
  decimals?: number;
  onChange: (val: number) => void;
  formatValue?: (val: number) => string;
}

export const PrecisionKnob: React.FC<PrecisionKnobProps> = ({
  label,
  value,
  min,
  max,
  step = 0.1,
  defaultValue,
  unit = '',
  size = 46,
  bipolar = false,
  logScale = false,
  decimals = 1,
  onChange,
  formatValue,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const dragStartRef = useRef<{y: number; norm: number} | null>(null);

  const toNorm = useCallback(
    (v: number) => {
      const c = clamp(v, min, max);
      if (logScale && min > 0) {
        return Math.log(c / min) / Math.log(max / min);
      }
      return (c - min) / (max - min || 1);
    },
    [min, max, logScale]
  );

  const fromNorm = useCallback(
    (n: number) => {
      const cn = clamp(n, 0, 1);
      let raw: number;
      if (logScale && min > 0) {
        raw = min * Math.pow(max / min, cn);
      } else {
        raw = min + cn * (max - min);
      }
      const snapped = Math.round(raw / step) * step;
      return clamp(Number(snapped.toFixed(4)), min, max);
    },
    [min, max, step, logScale]
  );

  const norm = toNorm(value);
  const startAngle = -135;
  const endAngle = 135;
  const currentAngle = startAngle + norm * (endAngle - startAngle);

  const polarToCartesian = (cx: number, cy: number, r: number, deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  };

  const describeArc = (cx: number, cy: number, r: number, a1: number, a2: number) => {
    const p1 = polarToCartesian(cx, cy, r, a1);
    const p2 = polarToCartesian(cx, cy, r, a2);
    const largeArc = Math.abs(a2 - a1) <= 180 ? '0' : '1';
    const sweep = a2 >= a1 ? '1' : '0';
    return `M ${p1.x} ${p1.y} A ${r} ${r} 0 ${largeArc} ${sweep} ${p2.x} ${p2.y}`;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) return;
    if (e.altKey && defaultValue !== undefined) {
      e.preventDefault();
      onChange(defaultValue);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {y: e.clientY, norm};
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const sensitivity = e.shiftKey ? 520 : 150;
    const delta = (dragStartRef.current.y - e.clientY) / sensitivity;
    const nextNorm = clamp(dragStartRef.current.norm + delta, 0, 1);
    onChange(fromNorm(nextNorm));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartRef.current) {
      dragStartRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.shiftKey ? 0.004 : 0.025;
    const nextNorm = clamp(norm + (e.deltaY < 0 ? factor : -factor), 0, 1);
    onChange(fromNorm(nextNorm));
  };

  const commitDraft = () => {
    const parsed = parseFloat(draft.replace(',', '.'));
    if (Number.isFinite(parsed)) {
      onChange(clamp(parsed, min, max));
    }
    setEditing(false);
  };

  const center = size / 2;
  const r = size / 2 - 5;
  const bgArc = describeArc(center, center, r, startAngle, endAngle);
  const zeroAngle = bipolar ? startAngle + toNorm(0) * 270 : startAngle;
  const valArc =
    Math.abs(currentAngle - zeroAngle) > 0.5
      ? describeArc(
          center,
          center,
          r,
          Math.min(zeroAngle, currentAngle),
          Math.max(zeroAngle, currentAngle)
        )
      : '';
  const indicatorEnd = polarToCartesian(center, center, r - 4, currentAngle);
  const indicatorStart = polarToCartesian(center, center, 4, currentAngle);

  const displayText = formatValue
    ? formatValue(value)
    : `${value.toFixed(decimals)}${unit ? ` ${unit}` : ''}`;

  return (
    <div className="flex flex-col items-center gap-1 select-none min-w-[60px]">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        title={`${label}: ${displayText} (Тяните вверх/вниз, Shift — точно, Двойной клик — ввод числа, Alt+клик — сброс)`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        onDoubleClick={() => {
          setDraft(String(Number(value.toFixed(decimals))));
          setEditing(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(fromNorm(clamp(norm + (e.shiftKey ? 0.005 : 0.03), 0, 1)));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange(fromNorm(clamp(norm - (e.shiftKey ? 0.005 : 0.03), 0, 1)));
          }
        }}
        className="relative cursor-ns-resize touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-full"
        style={{width: size, height: size}}
      >
        <svg width={size} height={size} className="overflow-visible">
          <path
            d={bgArc}
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth={3}
            strokeLinecap="round"
          />
          {valArc && (
            <path
              d={valArc}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={3}
              strokeLinecap="round"
            />
          )}
          <circle
            cx={center}
            cy={center}
            r={r - 6}
            fill="var(--bg-elevated)"
            stroke="var(--border-hairline)"
            strokeWidth={1}
          />
          <line
            x1={indicatorStart.x}
            y1={indicatorStart.y}
            x2={indicatorEnd.x}
            y2={indicatorEnd.y}
            stroke="var(--text-primary)"
            strokeWidth={2}
            strokeLinecap="round"
          />
        </svg>
      </div>

      <span className="text-[11px] text-[var(--text-secondary)] text-center leading-tight whitespace-nowrap truncate max-w-[82px]">
        {label}
      </span>

      {editing ? (
        <input
          type="text"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDraft();
            if (e.key === 'Escape') setEditing(false);
          }}
          className="w-16 px-1 py-0.5 text-[11px] font-mono text-center bg-[var(--bg-canvas)] border border-[var(--accent)] rounded text-[var(--text-primary)] outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setDraft(String(Number(value.toFixed(decimals))));
            setEditing(true);
          }}
          className="text-[11px] font-mono tabular-nums text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors px-1 rounded cursor-text whitespace-nowrap"
        >
          {displayText}
        </button>
      )}
    </div>
  );
};
