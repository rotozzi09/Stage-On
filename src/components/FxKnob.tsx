import React, { useRef, useId } from 'react';

interface FxKnobProps {
  label: string;
  valueDisplay: string;
  norm: number;
  defaultNorm?: number;
  onChangeNorm: (norm: number) => void;
  disabled?: boolean;
  accentColor?: string;
}

export const FxKnob: React.FC<FxKnobProps> = ({
  label,
  valueDisplay,
  norm,
  defaultNorm = 0,
  onChangeNorm,
  disabled = false,
  accentColor = '#22d3ee',
}) => {
  const gradId = useId();
  const dragRef = useRef<{ startY: number; startNorm: number } | null>(null);
  const clampedNorm = Math.max(0, Math.min(1, norm));

  const startDeg = -135;
  const endDeg = startDeg + clampedNorm * 270;
  const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const cx = 28;
  const cy = 28;
  const r = 22.5;

  const describeArc = (fromDeg: number, toDeg: number) => {
    const s = toRad(fromDeg);
    const e = toRad(toDeg);
    const sx = cx + r * Math.cos(s);
    const sy = cy + r * Math.sin(s);
    const ex = cx + r * Math.cos(e);
    const ey = cy + r * Math.sin(e);
    const largeArc = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
    return `M ${sx} ${sy} A ${r} ${r} 0 ${largeArc} 1 ${ex} ${ey}`;
  };

  const pointerEnd = {
    x: cx + 16.5 * Math.cos(toRad(endDeg)),
    y: cy + 16.5 * Math.sin(toRad(endDeg)),
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    dragRef.current = { startY: e.clientY, startNorm: clampedNorm };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !dragRef.current) return;
    const dy = dragRef.current.startY - e.clientY;
    const next = Math.max(0, Math.min(1, dragRef.current.startNorm + dy / 105));
    onChangeNorm(Number(next.toFixed(3)));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  return (
    <div className={`flex flex-col items-center select-none ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      <span className="text-[9.5px] font-medium text-slate-400 tracking-wide truncate max-w-full mb-1">
        {label}
      </span>

      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={() => {
          if (!disabled) onChangeNorm(defaultNorm);
        }}
        onWheel={(e) => {
          if (disabled) return;
          e.preventDefault();
          const delta = e.deltaY < 0 ? 0.035 : -0.035;
          onChangeNorm(Number(Math.max(0, Math.min(1, clampedNorm + delta)).toFixed(3)));
        }}
        className={`relative w-[46px] h-[46px] touch-none flex items-center justify-center ${
          disabled ? 'cursor-not-allowed' : 'cursor-ns-resize'
        }`}
        title={`${label}: ${valueDisplay} (arraste ou role; duplo clique reseta)`}
      >
        <svg viewBox="0 0 56 56" className="w-full h-full overflow-visible">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1e293b" />
              <stop offset="100%" stopColor="#050911" />
            </linearGradient>
          </defs>

          <path
            d={describeArc(-135, 135)}
            fill="none"
            stroke="rgba(255,255,255,0.1)"
            strokeWidth="2.8"
            strokeLinecap="round"
          />

          {clampedNorm > 0.01 && (
            <path
              d={describeArc(startDeg, endDeg)}
              fill="none"
              stroke={accentColor}
              strokeWidth="3"
              strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 4px ${accentColor})` }}
            />
          )}

          <circle
            cx={cx}
            cy={cy}
            r="17.5"
            fill={`url(#${gradId})`}
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="1"
          />

          <circle
            cx={cx}
            cy={cy}
            r="15"
            fill="none"
            stroke="rgba(255,255,255,0.05)"
            strokeWidth="1"
          />

          <line
            x1={cx + 4.5 * Math.cos(toRad(endDeg))}
            y1={cy + 4.5 * Math.sin(toRad(endDeg))}
            x2={pointerEnd.x}
            y2={pointerEnd.y}
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      </div>

      <span className="text-[10px] font-mono tabular-nums text-cyan-200 mt-0.5 leading-none">
        {valueDisplay}
      </span>
    </div>
  );
};
