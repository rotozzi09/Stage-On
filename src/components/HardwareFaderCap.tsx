import React from 'react';

export interface HardwareFaderCapProps {
  /** Card primary color for the molded fader block */
  primary: string;
  /** Card darker secondary shade for lower 3D front bevel */
  secondary: string;
  /** Optional center indicator line color (defaults to crisp white) */
  indicatorColor?: string;
}

const TOP_RIDGE_YS = [5.2, 9.2, 13.2, 17.2, 21.2];
const BOTTOM_RIDGE_YS = [32.8, 36.8, 40.8, 44.8];

/**
 * Tactile 3D serrated hardware console fader cap (concave saddle + horizontal grip ribs + center hairline).
 * Sized to 28x54 inside the 32px fader lane to match elongated studio console levers.
 */
export const HardwareFaderCap: React.FC<HardwareFaderCapProps> = React.memo(({
  primary,
  secondary,
  indicatorColor = '#ffffff',
}) => {
  return (
    <svg
      viewBox="0 0 28 54"
      className="w-full h-full block overflow-visible stageon-fader-cap-svg"
      aria-hidden="true"
    >
      {/* Molded solid colored fader body */}
      <rect
        x="0.5"
        y="0.5"
        width="27"
        height="53"
        rx="3.4"
        fill={primary}
      />

      {/* Lower 3D extruded front bevel skirt */}
      <path
        d="M 1 48.0 L 27 48.0 L 27 50.1 Q 27 53.5 23.6 53.5 L 4.4 53.5 Q 1 53.5 1 50.1 Z"
        fill={secondary}
      />
      <path
        d="M 1 48.0 L 27 48.0 L 27 50.1 Q 27 53.5 23.6 53.5 L 4.4 53.5 Q 1 53.5 1 50.1 Z"
        fill="rgba(0,0,0,0.34)"
      />

      {/* Concave saddle shading: top highlight -> center dip -> lower slope */}
      <rect x="1" y="1" width="26" height="21" rx="2.6" fill="rgba(255,255,255,0.20)" />
      <rect x="1" y="21.5" width="26" height="11" fill="rgba(0,0,0,0.18)" />
      <rect x="1" y="32.5" width="26" height="15.5" fill="rgba(0,0,0,0.08)" />

      {/* Top edge specular lip */}
      <line
        x1="2.5"
        y1="1.8"
        x2="25.5"
        y2="1.8"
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
            y1={y + 1.0}
            x2="26.0"
            y2={y + 1.0}
            stroke="rgba(255,255,255,0.30)"
            strokeWidth="0.75"
          />
        </React.Fragment>
      ))}

      {/* Crisp center saddle indicator hairline (exact midpoint y=27) */}
      <line
        x1="0.8"
        y1="28.0"
        x2="27.2"
        y2="28.0"
        stroke="rgba(0,0,0,0.45)"
        strokeWidth="1.15"
      />
      <line
        x1="0.8"
        y1="27.0"
        x2="27.2"
        y2="27.0"
        stroke={indicatorColor}
        strokeWidth="1.9"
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
            y1={y + 1.0}
            x2="26.0"
            y2={y + 1.0}
            stroke="rgba(255,255,255,0.24)"
            strokeWidth="0.75"
          />
        </React.Fragment>
      ))}

      {/* Chamfer crease above lower front skirt */}
      <line
        x1="1.5"
        y1="47.9"
        x2="26.5"
        y2="47.9"
        stroke="rgba(255,255,255,0.26)"
        strokeWidth="0.8"
      />

      {/* Side vertical bevels for 3D molded block depth */}
      <line x1="1.4" y1="2.5" x2="1.4" y2="51.0" stroke="rgba(255,255,255,0.22)" strokeWidth="1.1" />
      <line x1="26.6" y1="2.5" x2="26.6" y2="51.0" stroke="rgba(0,0,0,0.28)" strokeWidth="1.1" />

      {/* Outer contact crisp border */}
      <rect
        x="0.5"
        y="0.5"
        width="27"
        height="53"
        rx="3.4"
        fill="none"
        stroke="rgba(0,0,0,0.58)"
        strokeWidth="1"
      />
    </svg>
  );
});

HardwareFaderCap.displayName = 'HardwareFaderCap';
