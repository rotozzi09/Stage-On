import React from 'react';
import { DetectedChord } from '../utils/chordDetector';

interface ChordDisplayProps {
  chord: DetectedChord | null;
  className?: string;
  compact?: boolean;
}

export const ChordDisplay: React.FC<ChordDisplayProps> = ({
  chord,
  className = '',
  compact = false,
}) => {
  if (!chord) {
    return (
      <div
        className={`flex items-center justify-center bg-[#05080f] border border-white/[0.1] rounded-xl px-4 py-2 select-none ${className}`}
      >
        <span className="font-mono text-xs text-slate-500 tracking-wider">
          ACORDE: —
        </span>
      </div>
    );
  }

  if (compact) {
    return (
      <div
        className={`inline-flex items-center gap-1.5 bg-[#070f1e] border border-cyan-400/40 rounded-lg px-3 py-1 shadow-[0_0_12px_rgba(34,211,238,0.18)] select-none ${className}`}
      >
        <span className="text-[10px] font-mono text-slate-400">ACORDE:</span>
        <span className="font-mono font-extrabold text-sm text-cyan-300 tracking-wider">
          {chord.fullName}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col items-center justify-center bg-gradient-to-b from-[#0e1626] to-[#060a14] border border-cyan-400/45 rounded-xl px-5 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.65),0_0_16px_rgba(34,211,238,0.2)] select-none ${className}`}
    >
      <div className="flex items-center gap-1.5 mb-1">
        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
        <span className="text-[9.5px] font-mono font-bold tracking-[0.18em] uppercase text-slate-400">
          CHORD DETECTOR
        </span>
      </div>

      <div className="text-2xl sm:text-3xl font-mono font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-cyan-200 via-cyan-300 to-teal-200 drop-shadow-[0_0_12px_rgba(34,211,238,0.5)] tracking-wide">
        {chord.fullName}
      </div>

      {chord.bass && (
        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
          Baixo: <span className="text-cyan-300 font-bold">{chord.bass}</span>
        </div>
      )}
    </div>
  );
};
