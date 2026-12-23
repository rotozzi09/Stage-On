import React from 'react';

interface IconProps {
  className?: string;
}

export const FluidLogoMark: React.FC<IconProps> = ({ className = 'w-10 h-10' }) => (
  <svg viewBox="0 0 100 100" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="stageOnWhiteKey" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#fafbfc" />
        <stop offset="100%" stopColor="#e8ebf1" />
      </linearGradient>
      <linearGradient id="stageOnBlackKey" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#1c2028" />
        <stop offset="55%" stopColor="#0a0c10" />
        <stop offset="100%" stopColor="#050608" />
      </linearGradient>
    </defs>

    {/* 7 staggered white piano keys spelling S T A G E O N */}
    <polygon points="9,15 20,16 18,84 1,86" fill="url(#stageOnWhiteKey)" stroke="#aeb4be" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="20,19 32,19 34,89 14,89" fill="url(#stageOnWhiteKey)" stroke="#aeb4be" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="31,12 43,12 45,78 30,79" fill="url(#stageOnWhiteKey)" stroke="#aeb4be" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="44,23 56,23 61,90 42,92" fill="url(#stageOnWhiteKey)" stroke="#aeb4be" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="55,14 65,14 68,79 56,77" fill="url(#stageOnWhiteKey)" stroke="#aeb4be" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="66,22 78,22 83,88 67,88" fill="url(#stageOnWhiteKey)" stroke="#aeb4be" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="75,16 88,15 98,84 81,83" fill="url(#stageOnWhiteKey)" stroke="#aeb4be" strokeWidth="1.5" strokeLinejoin="round" />

    {/* Staggered bold key letters */}
    <text x="9.5" y="78" textAnchor="middle" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="800" fontSize="11" fill="#090b0f">S</text>
    <text x="24.5" y="83.5" textAnchor="middle" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="800" fontSize="11" fill="#090b0f">T</text>
    <text x="37.8" y="72.5" textAnchor="middle" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="800" fontSize="11" fill="#090b0f">A</text>
    <text x="50.5" y="85" textAnchor="middle" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="800" fontSize="11" fill="#090b0f">G</text>
    <text x="61.5" y="72" textAnchor="middle" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="800" fontSize="11" fill="#090b0f">E</text>
    <text x="74.5" y="82.5" textAnchor="middle" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="800" fontSize="11" fill="#090b0f">O</text>
    <text x="89" y="77.5" textAnchor="middle" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="800" fontSize="11" fill="#090b0f">N</text>

    {/* 5 black keys (2 on left, 3 on right) */}
    <polygon points="15.5,15 21.5,15 22.8,60 14.2,60" fill="url(#stageOnBlackKey)" stroke="#2c313b" strokeWidth="0.9" strokeLinejoin="round" />
    <polygon points="29.2,16.5 35.4,16.5 37,60.5 28.4,60.5" fill="url(#stageOnBlackKey)" stroke="#2c313b" strokeWidth="0.9" strokeLinejoin="round" />
    <polygon points="53,16.5 58.6,16.8 59.5,57.5 51.4,57.5" fill="url(#stageOnBlackKey)" stroke="#2c313b" strokeWidth="0.9" strokeLinejoin="round" />
    <polygon points="64,17.5 69,17.5 72.2,56.5 65.2,56.5" fill="url(#stageOnBlackKey)" stroke="#2c313b" strokeWidth="0.9" strokeLinejoin="round" />
    <polygon points="74.5,17.5 79.5,17.5 84,54.5 76.5,54.5" fill="url(#stageOnBlackKey)" stroke="#2c313b" strokeWidth="0.9" strokeLinejoin="round" />
  </svg>
);

export const PianoIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d="M8 6v7M12 6v7M16 6v7M8 13v5M12 13v5M16 13v5" />
    <rect x="6.5" y="6" width="3" height="6" rx="0.5" fill="currentColor" stroke="none" />
    <rect x="10.5" y="6" width="3" height="6" rx="0.5" fill="currentColor" stroke="none" />
    <rect x="14.5" y="6" width="3" height="6" rx="0.5" fill="currentColor" stroke="none" />
  </svg>
);

export const OrganIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7.5 19v-5M12 19v-5M16.5 19v-5" />
    <path d="M7.5 9v3M12 8v4M16.5 10v2" />
    <path d="M3 14h18" />
  </svg>
);

export const SynthIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M2 12h3.5l2.2-6 3.6 12 2.8-8 2.1 4H22" />
  </svg>
);

export const StringsIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M18.5 3.5l2 2-4.2 4.2a4.5 4.5 0 0 1-1.3 5.2l-1.5 1.5a4.5 4.5 0 0 1-6.4-6.4l1.5-1.5a4.5 4.5 0 0 1 5.2-1.3L18.5 3.5z" />
    <path d="M8.5 15.5l-4 4" />
    <path d="M10.5 11.5l2 2" />
  </svg>
);

export const BrassIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M3 14h9l5.5-3.5V19L12 15.5H3V14z" />
    <path d="M7.5 14v-3.5M10 14v-3.5M12.5 14v-3.5" />
    <path d="M6.5 10.5h7" />
    <path d="M3 13v3.5" />
  </svg>
);

export const WoodwindIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M4 18.5L18.5 4a1.4 1.4 0 0 1 2 2L6 20.5l-2-2z" />
    <circle cx="9.5" cy="14.5" r="0.8" fill="currentColor" />
    <circle cx="12.5" cy="11.5" r="0.8" fill="currentColor" />
    <circle cx="15.5" cy="8.5" r="0.8" fill="currentColor" />
  </svg>
);

export const GuitarIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M18.5 3.5l2 2-5.5 5.5a3.5 3.5 0 0 1-.8 4.4l-2 2a4 4 0 1 1-5.6-5.6l2-2a3.5 3.5 0 0 1 4.4-.8l5.5-5.5z" />
    <circle cx="9.5" cy="14.5" r="1.2" />
  </svg>
);

export const BassIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M19.5 3l1.5 1.5-6.5 6.5a3 3 0 0 1-.6 3.9l-2.3 2.3a4.2 4.2 0 1 1-5.9-5.9l2.3-2.3a3 3 0 0 1 3.9-.6L19.5 3z" />
    <path d="M7.5 14.5l2 2" />
  </svg>
);

export const DrumIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <ellipse cx="12" cy="9" rx="7.5" ry="3.2" />
    <path d="M4.5 9v7c0 1.8 3.4 3.2 7.5 3.2s7.5-1.4 7.5-3.2V9" />
    <path d="M8.5 12v7M15.5 12v7" />
    <path d="M6 4l4.5 3M18 4l-4.5 3" />
  </svg>
);

export const EffectsIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" />
  </svg>
);

export const MetronomeIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M7.5 20L10.5 4h3L16.5 20H7.5z" />
    <path d="M12 16l4.5-8.5" />
    <circle cx="15.2" cy="10" r="1.2" fill="currentColor" />
    <path d="M8.5 16h7" />
  </svg>
);

export const FxFocusIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    {/* Distinct 6-tooth precision industrial cog silhouette */}
    <path d="M10.2 2.5h3.6l.6 2.3a7.2 7.2 0 0 1 2.2 1.25l2.25-.75 1.8 3.1-1.75 1.65c.14.63.21 1.28.21 1.95s-.07 1.32-.21 1.95l1.75 1.65-1.8 3.1-2.25-.75a7.2 7.2 0 0 1-2.2 1.25l-.6 2.3h-3.6l-.6-2.3a7.2 7.2 0 0 1-2.2-1.25l-2.25.75-1.8-3.1 1.75-1.65A8 8 0 0 1 4.9 12c0-.67.07-1.32.21-1.95L3.36 8.4l1.8-3.1 2.25.75A7.2 7.2 0 0 1 9.6 4.8l.6-2.3z" />
    {/* Inner hub + 3 rotor spokes (distinct from Settings gear) */}
    <circle cx="12" cy="12" r="2.6" />
    <path d="M12 6.8v2.6M7.5 14.6l2.25-1.3M16.5 14.6l-2.25-1.3" />
  </svg>
);

export const LoopSyncIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M10.5 7.5H8a4.5 4.5 0 0 0 0 9h2.5" />
    <path d="M13.5 16.5H16a4.5 4.5 0 0 0 0-9h-2.5" />
    <path d="M9 12h6" />
    <path d="M11 6l-1.5 1.5L11 9M13 15l1.5 1.5L13 18" />
  </svg>
);

export const MidiMapIcon: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="8" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="9.2" cy="8.9" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none" />
    <circle cx="14.8" cy="8.9" r="1" fill="currentColor" stroke="none" />
    <circle cx="16" cy="12" r="1" fill="currentColor" stroke="none" />
    <path d="M9.5 17h5" strokeWidth="2" />
  </svg>
);
