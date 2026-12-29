import React, { useEffect, useRef, useState } from 'react';

export interface RotaryKnob3DProps {
  /** Normalized value in [0, 1] */
  norm: number;
  /** Unclamped continuous rotation angle in degrees (0 = 12 o'clock) for infinite rotary encoders */
  angleDeg?: number;
  /** Card / module accent color applied to the center cap */
  accentColor?: string;
  /** Optional unique ID prefix */
  idPrefix?: string;
}

const CX = 32;
const CY = 32;
const TICK_COUNT = 20;

const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;

// Precompute full 360-degree radial encoder tick marks (no MIN/MAX limits)
const { ENCODER_MAJOR_TICKS, ENCODER_MINOR_TICKS } = (() => {
  const major: string[] = [];
  const minor: string[] = [];
  const step = 360 / TICK_COUNT;
  for (let i = 0; i < TICK_COUNT; i++) {
    const rad = toRad(i * step);
    const isMajor = i % 5 === 0;
    const rInner = isMajor ? 24.4 : 25.1;
    const rOuter = isMajor ? 28.9 : 28.3;
    const seg = `M${(CX + rInner * Math.cos(rad)).toFixed(2)} ${(CY + rInner * Math.sin(rad)).toFixed(2)}L${(CX + rOuter * Math.cos(rad)).toFixed(2)} ${(CY + rOuter * Math.sin(rad)).toFixed(2)}`;
    if (isMajor) major.push(seg);
    else minor.push(seg);
  }
  return {
    ENCODER_MAJOR_TICKS: major.join(''),
    ENCODER_MINOR_TICKS: minor.join(''),
  };
})();

const KNOB_GRADIENT_IDS = {
  cast: 'stageon-knob-cast',
  skirtRim: 'stageon-knob-skirtRim',
  skirtFace: 'stageon-knob-skirtFace',
  capBezel: 'stageon-knob-capBezel',
  capSheen: 'stageon-knob-capSheen',
} as const;

/**
 * Shared SVG gradient definitions mounted once at app root so all knobs reuse GPU-cached paints.
 */
export const SharedKnobSvgDefs: React.FC = () => (
  <svg width="0" height="0" className="absolute pointer-events-none" aria-hidden="true">
    <defs>
      <radialGradient id={KNOB_GRADIENT_IDS.cast} cx="50%" cy="50%" r="50%">
        <stop offset="56%" stopColor="rgba(0,0,0,0.82)" />
        <stop offset="84%" stopColor="rgba(0,0,0,0.32)" />
        <stop offset="100%" stopColor="rgba(0,0,0,0)" />
      </radialGradient>

      <linearGradient id={KNOB_GRADIENT_IDS.skirtRim} x1="16%" y1="10%" x2="84%" y2="90%">
        <stop offset="0%" stopColor="#64748b" />
        <stop offset="22%" stopColor="#29303b" />
        <stop offset="55%" stopColor="#12151b" />
        <stop offset="85%" stopColor="#080a0e" />
        <stop offset="100%" stopColor="#2c3340" />
      </linearGradient>

      <radialGradient id={KNOB_GRADIENT_IDS.skirtFace} cx="35%" cy="28%" r="74%">
        <stop offset="0%" stopColor="#353b47" />
        <stop offset="42%" stopColor="#1e222a" />
        <stop offset="80%" stopColor="#111419" />
        <stop offset="100%" stopColor="#090b0f" />
      </radialGradient>

      <linearGradient id={KNOB_GRADIENT_IDS.capBezel} x1="18%" y1="12%" x2="82%" y2="88%">
        <stop offset="0%" stopColor="#475569" />
        <stop offset="45%" stopColor="#171b22" />
        <stop offset="100%" stopColor="#07090d" />
      </linearGradient>

      <linearGradient id={KNOB_GRADIENT_IDS.capSheen} x1="16%" y1="12%" x2="84%" y2="88%">
        <stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
        <stop offset="38%" stopColor="rgba(255,255,255,0.04)" />
        <stop offset="72%" stopColor="rgba(0,0,0,0.16)" />
        <stop offset="100%" stopColor="rgba(0,0,0,0.38)" />
      </linearGradient>
    </defs>
  </svg>
);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const normToDefaultAngle = (norm: number) => -135 + clamp01(norm) * 270;

export interface UseInfiniteKnobOptions {
  norm: number;
  defaultNorm?: number;
  disabled?: boolean;
  pixelsPerTurn?: number;
  wheelStep?: number;
  resetKey?: string | number;
  onChangeNorm: (norm: number) => void;
}

/**
 * Shared endless-encoder interaction hook:
 * - Unbounded 360+ degree visual rotation (no mechanical stops / limits)
 * - Relative delta pointer drag (zero edge deadzone when reversing direction)
 * - Throttled (~32ms) parent commits for buttery 60fps UI dragging
 */
export function useInfiniteKnob({
  norm,
  defaultNorm = 0,
  disabled = false,
  pixelsPerTurn = 115,
  wheelStep = 0.035,
  resetKey,
  onChangeNorm,
}: UseInfiniteKnobOptions) {
  const clampedPropNorm = clamp01(norm);
  const [angleDeg, setAngleDeg] = useState<number>(() => normToDefaultAngle(clampedPropNorm));
  const [dragNorm, setDragNorm] = useState<number | null>(null);

  const rawNormRef = useRef<number>(clampedPropNorm);
  const angleRef = useRef<number>(normToDefaultAngle(clampedPropNorm));
  const prevResetKeyRef = useRef<string | number | undefined>(resetKey);
  const onChangeNormRef = useRef(onChangeNorm);
  onChangeNormRef.current = onChangeNorm;
  const dragRef = useRef<{
    lastY: number;
    rawNorm: number;
    latestNorm: number;
    angleDeg: number;
    lastCommitMs: number;
  } | null>(null);

  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      const nextAngle = normToDefaultAngle(clampedPropNorm);
      rawNormRef.current = clampedPropNorm;
      angleRef.current = nextAngle;
      setAngleDeg(nextAngle);
      return;
    }

    if (dragRef.current) return;

    const delta = clampedPropNorm - rawNormRef.current;
    if (Math.abs(delta) > 0.002) {
      rawNormRef.current = clampedPropNorm;
      const nextAngle = angleRef.current + delta * 270;
      angleRef.current = nextAngle;
      setAngleDeg(nextAngle);
    }
  }, [clampedPropNorm, resetKey]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const startNorm = rawNormRef.current;
    dragRef.current = {
      lastY: e.clientY,
      rawNorm: startNorm,
      latestNorm: Number(startNorm.toFixed(3)),
      angleDeg: angleRef.current,
      lastCommitMs: performance.now(),
    };
    setDragNorm(Number(startNorm.toFixed(3)));
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (disabled || !active) return;

    const dy = active.lastY - e.clientY;
    if (dy === 0) return;
    active.lastY = e.clientY;

    const deltaNorm = dy / pixelsPerTurn;
    const nextAngle = active.angleDeg + deltaNorm * 300;
    const nextRaw = clamp01(active.rawNorm + deltaNorm);
    const nextRounded = Number(nextRaw.toFixed(3));

    active.angleDeg = nextAngle;
    active.rawNorm = nextRaw;
    angleRef.current = nextAngle;
    rawNormRef.current = nextRaw;
    setAngleDeg(nextAngle);

    if (nextRounded !== active.latestNorm) {
      active.latestNorm = nextRounded;
      setDragNorm(nextRounded);
      const now = performance.now();
      if (now - active.lastCommitMs >= 32) {
        active.lastCommitMs = now;
        onChangeNormRef.current(nextRounded);
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    dragRef.current = null;
    setDragNorm(null);
    if (active) {
      rawNormRef.current = active.rawNorm;
      angleRef.current = active.angleDeg;
      onChangeNormRef.current(active.latestNorm);
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const onDoubleClick = () => {
    if (disabled) return;
    const resetVal = clamp01(defaultNorm);
    const resetAngle = normToDefaultAngle(resetVal);
    rawNormRef.current = resetVal;
    angleRef.current = resetAngle;
    setAngleDeg(resetAngle);
    onChangeNormRef.current(resetVal);
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? wheelStep : -wheelStep;
    const nextRaw = clamp01(rawNormRef.current + delta);
    const nextAngle = angleRef.current + delta * 300;
    rawNormRef.current = nextRaw;
    angleRef.current = nextAngle;
    setAngleDeg(nextAngle);
    onChangeNormRef.current(Number(nextRaw.toFixed(3)));
  };

  return {
    visualNorm: dragNorm !== null ? dragNorm : clampedPropNorm,
    angleDeg,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onDoubleClick,
      onWheel,
    },
  };
}

/**
 * Hardware-style endless rotary encoder SVG inspired by studio synth/mixer encoders:
 * - Full 360-degree radial tick ring (no MIN/MAX limits)
 * - Smooth matte charcoal outer skirt with rotating white notch
 * - Card-colored recessed center cap with 3D studio shading & white indicator dot
 */
export const RotaryKnob3D: React.FC<RotaryKnob3DProps> = React.memo(({
  norm,
  angleDeg,
  accentColor = '#22d3ee',
  idPrefix: _idPrefix,
}) => {
  const rotDeg = typeof angleDeg === 'number' ? angleDeg : normToDefaultAngle(norm);

  return (
    <svg viewBox="0 0 64 64" className="w-full h-full overflow-hidden stageon-knob-svg">
      {/* Full 360-degree endless encoder tick ring (no MIN/MAX stop) */}
      <g className="stageon-knob-ticks">
        <path
          d={ENCODER_MINOR_TICKS}
          fill="none"
          stroke="rgba(226,232,240,0.42)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d={ENCODER_MAJOR_TICKS}
          fill="none"
          stroke="rgba(248,250,252,0.72)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </g>

      {/* Soft cast drop shadow beneath the knob */}
      <ellipse
        cx={CX + 1.1}
        cy={CY + 2.6}
        rx="21.5"
        ry="20.9"
        fill={`url(#${KNOB_GRADIENT_IDS.cast})`}
      />

      {/* Outer matte-dark beveled skirt edge */}
      <circle
        className="stageon-knob-skirt-rim"
        cx={CX}
        cy={CY}
        r="20.9"
        fill={`url(#${KNOB_GRADIENT_IDS.skirtRim})`}
      />

      {/* Smooth dark satin main collar face */}
      <circle
        cx={CX - 0.1}
        cy={CY - 0.15}
        r="19.8"
        fill={`url(#${KNOB_GRADIENT_IDS.skirtFace})`}
      />

      {/* Top-left studio edge highlight on dark collar */}
      <path
        d="M 15.6 22.8 A 19.0 19.0 0 0 1 39.4 13.8"
        fill="none"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="0.8"
        strokeLinecap="round"
      />

      {/* Outer rotating bezel indicator notch (aligned with inner cap dot) */}
      <g transform={`rotate(${rotDeg.toFixed(1)} ${CX} ${CY})`}>
        <line
          x1={CX + 0.3}
          y1={CY - 14.3}
          x2={CX + 0.3}
          y2={CY - 19.5}
          stroke="rgba(0,0,0,0.65)"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <line
          x1={CX}
          y1={CY - 14.5}
          x2={CX}
          y2={CY - 19.7}
          stroke="#e2e8f0"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      </g>

      {/* Recessed bezel collar around the colored center cap */}
      <circle
        cx={CX}
        cy={CY}
        r="12.6"
        fill={`url(#${KNOB_GRADIENT_IDS.capBezel})`}
      />
      <circle cx={CX} cy={CY} r="11.35" fill="#06080b" />

      {/* Colored matte center cap (inherits card / module accentColor) */}
      <circle cx={CX} cy={CY} r="10.45" fill={accentColor} />
      <circle
        cx={CX}
        cy={CY}
        r="10.45"
        fill={`url(#${KNOB_GRADIENT_IDS.capSheen})`}
      />

      {/* Subtle specular rim arc on the colored cap */}
      <path
        d="M 22.6 28.0 A 10.0 10.0 0 0 1 36.2 22.8"
        fill="none"
        stroke="rgba(255,255,255,0.34)"
        strokeWidth="0.7"
        strokeLinecap="round"
      />

      {/* Rotating crisp white dot indicator on the colored cap */}
      <g transform={`rotate(${rotDeg.toFixed(1)} ${CX} ${CY})`}>
        <circle
          cx={CX + 0.25}
          cy={CY - 7.05}
          r="1.45"
          fill="rgba(0,0,0,0.38)"
        />
        <circle
          cx={CX}
          cy={CY - 7.2}
          r="1.4"
          fill="#f8fafc"
        />
      </g>
    </svg>
  );
});

RotaryKnob3D.displayName = 'RotaryKnob3D';

interface FxKnobProps {
  label: string;
  valueDisplay: string;
  norm: number;
  defaultNorm?: number;
  onChangeNorm: (norm: number) => void;
  disabled?: boolean;
  accentColor?: string;
  inline?: boolean;
  title?: string;
  labelColorClass?: string;
  valueColorClass?: string;
}

export const FxKnob: React.FC<FxKnobProps> = React.memo(({
  label,
  valueDisplay,
  norm,
  defaultNorm = 0,
  onChangeNorm,
  disabled = false,
  accentColor = '#22d3ee',
  inline = false,
  title,
  labelColorClass,
  valueColorClass,
}) => {
  const { visualNorm, angleDeg, handlers } = useInfiniteKnob({
    norm,
    defaultNorm,
    disabled,
    onChangeNorm,
  });

  const knobDial = (
    <div
      {...handlers}
      className={`relative touch-none flex items-center justify-center shrink-0 ${
        inline ? 'w-[38px] h-[38px]' : 'w-[50px] h-[50px]'
      } ${disabled ? 'cursor-not-allowed' : 'cursor-ns-resize'}`}
      title={title || `${label}: ${valueDisplay} (giro infinito — arraste ou role; duplo clique reseta)`}
    >
      <RotaryKnob3D norm={visualNorm} angleDeg={angleDeg} accentColor={accentColor} />
    </div>
  );

  if (inline) {
    return (
      <div
        className={`flex items-center gap-1.5 select-none transition-opacity ${
          disabled ? 'opacity-40 pointer-events-none' : ''
        }`}
      >
        {knobDial}
        <div className="flex flex-col leading-tight min-w-[32px]">
          <span
            className={`text-[9px] font-mono font-semibold tracking-wider ${
              labelColorClass || 'text-slate-400'
            }`}
          >
            {label}
          </span>
          <span
            className={`text-[10.5px] font-mono tabular-nums ${
              valueColorClass || 'text-cyan-200'
            }`}
          >
            {valueDisplay}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-center select-none ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      <span
        className={`text-[9.5px] font-medium tracking-wide truncate max-w-full mb-1 ${
          labelColorClass || 'text-slate-400'
        }`}
      >
        {label}
      </span>

      {knobDial}

      <span
        className={`text-[10px] font-mono tabular-nums mt-0.5 leading-none ${
          valueColorClass || 'text-cyan-200'
        }`}
      >
        {valueDisplay}
      </span>
    </div>
  );
});

FxKnob.displayName = 'FxKnob';
