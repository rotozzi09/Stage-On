import React from 'react';

export interface HardwareFaderCapProps {
  /** Card primary color for the molded fader block */
  primary: string;
  /** Card darker secondary shade for lower 3D front bevel */
  secondary: string;
  /** Optional center indicator line color (defaults to crisp white) */
  indicatorColor?: string;
}

const TOP_RIDGE_YS = [4.2, 7.6, 11.0, 14.4];
const BOTTOM_RIDGE_YS = [23.6, 27.0, 30.4];

/**
 * Tactile 3D serrated hardware console fader cap (concave saddle + horizontal grip ribs + center hairline).
 * Sized to 28x38 inside the 32px fader lane so existing 38px fader travel math stays exact.
 */
export const HardwareFaderCap: React.FC<HardwareFaderCapProps> = React.memo(({
  primary,
  secondary,
  indicatorColor = '#ffffff',
}) => {
  return (
    <svg
      viewBox="0 0 28 38"
      className="w-full h-full block overflow-visible stageon-fader-cap-svg"
      aria-hidden="true"
    >
      {/* Molded solid colored fader body */}
      <rect
        x="0.5"
        y="0.5"
        width="27"
        height="37"
        rx="3.2"
        fill={primary}
      />

      {/* Lower 3D extruded front bevel skirt */}
      <path
        d="M 1 32.5 L 27 32.5 L 27 34.3 Q 27 37.5 23.8 37.5 L 4.2 37.5 Q 1 37.5 1 34.3 Z"
        fill={secondary}
      />
      <path
        d="M 1 32.5 L 27 32.5 L 27 34.3 Q 27 37.5 23.8 37.5 L 4.2 37.5 Q 1 37.5 1 34.3 Z"
        fill="rgba(0,0,0,0.34)"
      />

      {/* Concave saddle shading: top highlight -> center dip -> lower slope */}
      <rect x="1" y="1" width="26" height="14" rx="2.6" fill="rgba(255,255,255,0.20)" />
      <rect x="1" y="13.5" width="26" height="9.5" fill="rgba(0,0,0,0.18)" />
      <rect x="1" y="22.5" width="26" height="10" fill="rgba(0,0,0,0.08)" />

      {/* Top edge specular lip */}
      <line
        x1="2.5"
        y1="1.6"
        x2="25.5"
        y2="1.6"
        stroke="rgba(255,255,255,0.48)"
        strokeWidth="1"
        strokeLinecap="round"
      />

      {/* Top slope horizontal grip ribs */}
      {TOP_RIDGE_YS.map((y) => (
        <React.Fragment key={`t-${y}`}>
          <line
            x1="2.0"
            y1={y}
            x2="26.0"
            y2={y}
            stroke="rgba(0,0,0,0.38)"
            strokeWidth="1.05"
          />
          <line
            x1="2.0"
            y1={y + 0.95}
            x2="26.0"
            y2={y + 0.95}
            stroke="rgba(255,255,255,0.30)"
            strokeWidth="0.75"
          />
        </React.Fragment>
      ))}

      {/* Crisp center saddle indicator hairline */}
      <line
        x1="0.8"
        y1="19.8"
        x2="27.2"
        y2="19.8"
        stroke="rgba(0,0,0,0.45)"
        strokeWidth="1.1"
      />
      <line
        x1="0.8"
        y1="18.8"
        x2="27.2"
        y2="18.8"
        stroke={indicatorColor}
        strokeWidth="1.8"
        strokeLinecap="butt"
      />

      {/* Bottom slope horizontal grip ribs */}
      {BOTTOM_RIDGE_YS.map((y) => (
        <React.Fragment key={`b-${y}`}>
          <line
            x1="2.0"
            y1={y}
            x2="26.0"
            y2={y}
            stroke="rgba(0,0,0,0.40)"
            strokeWidth="1.05"
          />
          <line
            x1="2.0"
            y1={y + 0.95}
            x2="26.0"
            y2={y + 0.95}
            stroke="rgba(255,255,255,0.24)"
            strokeWidth="0.75"
          />
        </React.Fragment>
      ))}

      {/* Chamfer crease above lower front skirt */}
      <line
        x1="1.5"
        y1="32.4"
        x2="26.5"
        y2="32.4"
        stroke="rgba(255,255,255,0.26)"
        strokeWidth="0.8"
      />

      {/* Side vertical bevels for 3D molded block depth */}
      <line x1="1.4" y1="2.5" x2="1.4" y2="35" stroke="rgba(255,255,255,0.22)" strokeWidth="1.1" />
      <line x1="26.6" y1="2.5" x2="26.6" y2="35" stroke="rgba(0,0,0,0.28)" strokeWidth="1.1" />

      {/* Outer contact crisp border */}
      <rect
        x="0.5"
        y="0.5"
        width="27"
        height="37"
        rx="3.2"
        fill="none"
        stroke="rgba(0,0,0,0.58)"
        strokeWidth="1"
      />
    </svg>
  );
});

HardwareFaderCap.displayName = 'HardwareFaderCap';
