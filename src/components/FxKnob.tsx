import React, { useRef, useId } from 'react';

export interface RotaryKnob3DProps {
  /** Normalized value in [0, 1] */
  norm: number;
  /** Accent color for the active progress arc & subtle marker glow */
  accentColor?: string;
  /** Optional unique ID prefix to avoid SVG gradient/filter collisions */
  idPrefix?: string;
  /** Sweep angle boundaries in degrees (0 = 12 o'clock) */
  startDeg?: number;
  endMaxDeg?: number;
}

const FLUTE_COUNT = 28;
const SKIRT_TICK_COUNT = 24;
const LIGHT_ANGLE_DEG = -42; // Fixed top-left studio light source

const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;

const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

const shadeHex = (r: number, g: number, b: number) =>
  `rgb(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)})`;

/**
 * Computes realistic metallic-plastic grayscale shading for a flute facet
 * rotated to `angleDeg` under a fixed top-left light source + faint rim bounce.
 */
const computeFluteShade = (angleDeg: number) => {
  const diffRad = ((angleDeg - LIGHT_ANGLE_DEG) * Math.PI) / 180;
  const primary = Math.max(0, Math.cos(diffRad));
  const specTight = Math.pow(primary, 6);
  const specSoft = Math.pow(primary, 2);

  // Faint cool bounce reflection on the opposite lower-right side
  const bounceRad = ((angleDeg - 132) * Math.PI) / 180;
  const bounce = Math.pow(Math.max(0, Math.cos(bounceRad)), 3) * 0.32;

  const ridgeLum = 18 + specSoft * 88 + specTight * 138 + bounce * 64;
  const sideLum = 6 + specSoft * 28 + specTight * 52 + bounce * 24;

  return {
    ridge: shadeHex(ridgeLum * 0.96, ridgeLum * 0.99, ridgeLum * 1.04),
    valley: shadeHex(sideLum * 0.92, sideLum * 0.96, sideLum * 1.05),
    edge: shadeHex(
      ridgeLum * 0.65 + 14,
      ridgeLum * 0.68 + 15,
      ridgeLum * 0.74 + 18
    ),
  };
};

/**
 * Photorealistic 3D fluted top-hat / witch-hat rotary knob SVG.
 * Features:
 * - Zero numbers on the skirt
 * - Rotating radial tick marks ("risquinhos") around the glossy beveled skirt
 * - Fixed top-center marker on the panel layout
 * - Fixed studio lighting & cast drop shadow while fluted ribs & ticks rotate
 */
export const RotaryKnob3D: React.FC<RotaryKnob3DProps> = ({
  norm,
  accentColor = '#22d3ee',
  idPrefix,
  startDeg = -135,
  endMaxDeg = 135,
}) => {
  const reactId = useId();
  const safeId = (idPrefix || reactId).replace(/[^a-zA-Z0-9_-]/g, '');

  const clampedNorm = Math.max(0, Math.min(1, norm));
  const endDeg = startDeg + clampedNorm * (endMaxDeg - startDeg);

  const cx = 32;
  const cy = 32;
  const arcR = 27.0;

  const describeArc = (fromDeg: number, toDeg: number) => {
    const s = toRad(fromDeg);
    const e = toRad(toDeg);
    const sx = cx + arcR * Math.cos(s);
    const sy = cy + arcR * Math.sin(s);
    const ex = cx + arcR * Math.cos(e);
    const ey = cy + arcR * Math.sin(e);
    const largeArc = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
    return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${arcR} ${arcR} 0 ${largeArc} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
  };

  // Precompute 3D tapered fluted grip facets in fixed-light world coordinates
  const fluteBaseR = 14.1;
  const fluteTopR = 10.6;
  const stepDeg = 360 / FLUTE_COUNT;

  const flutes = Array.from({ length: FLUTE_COUNT }, (_, i) => {
    const centerDeg = endDeg + i * stepDeg;
    const halfW = stepDeg * 0.44;
    const aL = toRad(centerDeg - halfW);
    const aR = toRad(centerDeg + halfW);
    const aMid = toRad(centerDeg);

    const bx1 = cx + fluteBaseR * Math.cos(aL);
    const by1 = cy + fluteBaseR * Math.sin(aL);
    const bx2 = cx + fluteBaseR * Math.cos(aR);
    const by2 = cy + fluteBaseR * Math.sin(aR);
    const tx2 = cx + fluteTopR * Math.cos(aR);
    const ty2 = cy + fluteTopR * Math.sin(aR);
    const tx1 = cx + fluteTopR * Math.cos(aL);
    const ty1 = cy + fluteTopR * Math.sin(aL);

    const shade = computeFluteShade(centerDeg);

    return {
      key: i,
      poly: `${bx1.toFixed(2)},${by1.toFixed(2)} ${bx2.toFixed(2)},${by2.toFixed(2)} ${tx2.toFixed(2)},${ty2.toFixed(2)} ${tx1.toFixed(2)},${ty1.toFixed(2)}`,
      ridgeLine: {
        x1: (cx + (fluteBaseR - 0.35) * Math.cos(aMid)).toFixed(2),
        y1: (cy + (fluteBaseR - 0.35) * Math.sin(aMid)).toFixed(2),
        x2: (cx + (fluteTopR + 0.15) * Math.cos(aMid)).toFixed(2),
        y2: (cy + (fluteTopR + 0.15) * Math.sin(aMid)).toFixed(2),
      },
      shade,
    };
  });

  // Rotating radial tick marks ("risquinhos") around the wide black glossy skirt — NO numbers
  const skirtTicks = Array.from({ length: SKIRT_TICK_COUNT }, (_, i) => {
    const relDeg = i * (360 / SKIRT_TICK_COUNT);
    const angleDeg = endDeg + relDeg;
    const rad = toRad(angleDeg);
    const isPrimary = i === 0;
    const isMajor = i % 2 === 0;

    // Subtle specular lighting modulation so ticks feel printed on curved 3D plastic
    const lightDot = 0.5 + 0.5 * Math.cos(((angleDeg - LIGHT_ANGLE_DEG) * Math.PI) / 180);
    const rOuter = isPrimary ? 20.4 : isMajor ? 19.6 : 18.8;
    const rInner = isPrimary ? 15.1 : isMajor ? 16.0 : 16.6;

    return {
      key: i,
      isPrimary,
      isMajor,
      x1: (cx + rInner * Math.cos(rad)).toFixed(2),
      y1: (cy + rInner * Math.sin(rad)).toFixed(2),
      x2: (cx + rOuter * Math.cos(rad)).toFixed(2),
      y2: (cy + rOuter * Math.sin(rad)).toFixed(2),
      opacity: isPrimary ? 1 : isMajor ? 0.52 + lightDot * 0.36 : 0.25 + lightDot * 0.26,
    };
  });

  // Active top-cap engraved pointer line
  const capRad = toRad(endDeg);
  const capPointer = {
    x1: (cx + 2.4 * Math.cos(capRad)).toFixed(2),
    y1: (cy + 2.4 * Math.sin(capRad)).toFixed(2),
    x2: (cx + 7.7 * Math.cos(capRad)).toFixed(2),
    y2: (cy + 7.7 * Math.sin(capRad)).toFixed(2),
  };

  return (
    <svg viewBox="0 0 64 64" className="w-full h-full overflow-visible stageon-knob-svg">
      <defs>
        {/* Soft cast shadow grounding the 3D knob on the chassis */}
        <radialGradient id={`${safeId}-cast`} cx="50%" cy="50%" r="50%">
          <stop offset="55%" stopColor="rgba(0,0,0,0.82)" />
          <stop offset="82%" stopColor="rgba(0,0,0,0.34)" />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>

        {/* Outer glossy beveled skirt wall */}
        <linearGradient id={`${safeId}-skirtRim`} x1="12%" y1="8%" x2="88%" y2="92%">
          <stop offset="0%" stopColor="#94a3b8" />
          <stop offset="18%" stopColor="#334155" />
          <stop offset="46%" stopColor="#090b10" />
          <stop offset="76%" stopColor="#040507" />
          <stop offset="92%" stopColor="#3f4756" />
          <stop offset="100%" stopColor="#0b0d12" />
        </linearGradient>

        {/* Glossy wide black skirt face */}
        <radialGradient id={`${safeId}-skirtFace`} cx="36%" cy="30%" r="72%">
          <stop offset="0%" stopColor="#2c323e" />
          <stop offset="32%" stopColor="#14181f" />
          <stop offset="72%" stopColor="#07090d" />
          <stop offset="100%" stopColor="#020304" />
        </radialGradient>

        {/* Ambient occlusion groove beneath the tapered fluted cone */}
        <radialGradient id={`${safeId}-ao`} cx="50%" cy="50%" r="50%">
          <stop offset="68%" stopColor="rgba(0,0,0,0.95)" />
          <stop offset="86%" stopColor="rgba(0,0,0,0.58)" />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>

        {/* Beveled silver-black metallic rim around top cap */}
        <linearGradient id={`${safeId}-capRim`} x1="15%" y1="10%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="#d1d5db" />
          <stop offset="22%" stopColor="#525b6b" />
          <stop offset="50%" stopColor="#0d1015" />
          <stop offset="78%" stopColor="#07090c" />
          <stop offset="94%" stopColor="#7b8799" />
          <stop offset="100%" stopColor="#141820" />
        </linearGradient>

        {/* Recessed matte dark charcoal top cap */}
        <linearGradient id={`${safeId}-capTop`} x1="18%" y1="12%" x2="82%" y2="90%">
          <stop offset="0%" stopColor="#535c6b" />
          <stop offset="42%" stopColor="#2b313c" />
          <stop offset="85%" stopColor="#171b22" />
          <stop offset="100%" stopColor="#101319" />
        </linearGradient>

        {/* Active arc glow */}
        <filter id={`${safeId}-glow`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="1.8" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Outer subtle progress track */}
      <path
        className="stageon-knob-track"
        d={describeArc(startDeg, endMaxDeg)}
        fill="none"
        stroke="rgba(255,255,255,0.12)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />

      {/* Active glowing progress arc */}
      {clampedNorm > 0.01 && (
        <path
          className="stageon-knob-progress"
          d={describeArc(startDeg, endDeg)}
          fill="none"
          stroke={accentColor}
          strokeWidth="2.7"
          strokeLinecap="round"
          filter={`url(#${safeId}-glow)`}
        />
      )}

      {/* Fixed layout marker at 12 o'clock (cleanly between the arc track and rotating skirt) */}
      <g className="stageon-knob-layout-marker">
        <polygon
          points={`${cx - 2.6},6.5 ${cx + 2.6},6.5 ${cx},10.1`}
          fill="#f8fafc"
          stroke="rgba(2,6,23,0.9)"
          strokeWidth="0.65"
        />
        <line
          x1={cx}
          y1={0.8}
          x2={cx}
          y2={3.2}
          stroke={accentColor}
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      </g>

      {/* 3D cast drop shadow beneath the knob */}
      <ellipse cx={cx + 1.5} cy={cy + 3.1} rx="22.8" ry="22.2" fill={`url(#${safeId}-cast)`} />

      {/* Outer beveled glossy skirt cylinder / flange */}
      <circle
        className="stageon-knob-skirt-rim"
        cx={cx}
        cy={cy}
        r="21.4"
        fill={`url(#${safeId}-skirtRim)`}
      />

      {/* Slight offset inner skirt edge for physical 3D thickness */}
      <circle cx={cx - 0.15} cy={cy - 0.25} r="20.45" fill={`url(#${safeId}-skirtFace)`} />

      {/* Subtle specular crescent rim light on top-left of glossy skirt */}
      <path
        d="M 15.6 22.8 A 19.6 19.6 0 0 1 39.2 13.8"
        fill="none"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="0.9"
        strokeLinecap="round"
      />

      {/* Rotating radial tick marks ("risquinhos") around the skirt — NO numbers */}
      <g>
        {skirtTicks.map((t) => (
          <g key={t.key}>
            {/* Subtle engraved shadow offset */}
            <line
              x1={Number(t.x1) + 0.35}
              y1={Number(t.y1) + 0.45}
              x2={Number(t.x2) + 0.35}
              y2={Number(t.y2) + 0.45}
              stroke="rgba(0,0,0,0.85)"
              strokeWidth={t.isPrimary ? '2.1' : t.isMajor ? '1.35' : '0.9'}
              strokeLinecap="round"
            />
            <line
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={t.isPrimary ? '#ffffff' : '#d6deea'}
              strokeOpacity={t.opacity}
              strokeWidth={t.isPrimary ? '1.95' : t.isMajor ? '1.2' : '0.8'}
              strokeLinecap="round"
            />
          </g>
        ))}
      </g>

      {/* Ambient occlusion collar shadow where the fluted cone meets the skirt */}
      <circle cx={cx + 0.6} cy={cy + 1.1} r="15.8" fill={`url(#${safeId}-ao)`} />

      {/* Deep fluted cone base disc */}
      <circle cx={cx} cy={cy} r="14.15" fill="#050608" />

      {/* 3D fluted tapered ridges (rotate with value, shaded by fixed studio light) */}
      <g>
        {flutes.map((f) => (
          <g key={f.key}>
            <polygon points={f.poly} fill={f.shade.valley} stroke={f.shade.edge} strokeWidth="0.16" />
            <line
              x1={f.ridgeLine.x1}
              y1={f.ridgeLine.y1}
              x2={f.ridgeLine.x2}
              y2={f.ridgeLine.y2}
              stroke={f.shade.ridge}
              strokeWidth="1.05"
              strokeLinecap="round"
            />
          </g>
        ))}
      </g>

      {/* Inner beveled glossy collar surrounding the top cap */}
      <circle cx={cx} cy={cy} r="10.7" fill={`url(#${safeId}-capRim)`} />

      {/* Crisp thin specular top rim arc */}
      <path
        d="M 22.8 27.6 A 10.1 10.1 0 0 1 36.2 22.7"
        fill="none"
        stroke="rgba(255,255,255,0.48)"
        strokeWidth="0.65"
        strokeLinecap="round"
      />

      {/* Recessed dark groove between rim and matte cap */}
      <circle cx={cx} cy={cy} r="9.05" fill="#07090d" />

      {/* Recessed matte charcoal top cap */}
      <circle cx={cx} cy={cy} r="8.35" fill={`url(#${safeId}-capTop)`} />

      {/* Soft top-left highlight inside the cap rim */}
      <path
        d="M 25.0 29.4 A 7.7 7.7 0 0 1 35.1 24.8"
        fill="none"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="0.6"
        strokeLinecap="round"
      />

      {/* Rotating pointer tick on the matte top cap (engraved shadow + crisp white core) */}
      <line
        x1={Number(capPointer.x1) + 0.35}
        y1={Number(capPointer.y1) + 0.45}
        x2={Number(capPointer.x2) + 0.35}
        y2={Number(capPointer.y2) + 0.45}
        stroke="rgba(0,0,0,0.8)"
        strokeWidth="2.0"
        strokeLinecap="round"
      />
      <line
        x1={capPointer.x1}
        y1={capPointer.y1}
        x2={capPointer.x2}
        y2={capPointer.y2}
        stroke="#f8fafc"
        strokeWidth="1.65"
        strokeLinecap="round"
      />

      {/* Center micro-cap dot to reinforce concentric 3D axis */}
      <circle cx={cx} cy={cy} r="1.15" fill="rgba(255,255,255,0.08)" />
    </svg>
  );
};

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

export const FxKnob: React.FC<FxKnobProps> = ({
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
  const dragRef = useRef<{ startY: number; startNorm: number } | null>(null);
  const clampedNorm = Math.max(0, Math.min(1, norm));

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

  const knobDial = (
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
      className={`relative touch-none flex items-center justify-center shrink-0 ${
        inline ? 'w-[38px] h-[38px]' : 'w-[50px] h-[50px]'
      } ${disabled ? 'cursor-not-allowed' : 'cursor-ns-resize'}`}
      title={title || `${label}: ${valueDisplay} (arraste ou role; duplo clique reseta)`}
    >
      <RotaryKnob3D norm={clampedNorm} accentColor={accentColor} />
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
};
