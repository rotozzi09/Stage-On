import React, { createContext, useContext } from 'react';
import { MidiControlKind, MidiMapping } from './types';
import { midiToNoteName } from './utils/midiNotes';

export interface ArmedMidiTarget {
  controlId: string;
  label: string;
  kind: MidiControlKind;
}

interface MidiLearnContextValue {
  midiLearnActive: boolean;
  armedTarget: ArmedMidiTarget | null;
  mappings: Record<string, MidiMapping>;
  lastMappedControlId: string | null;
  armTarget: (target: ArmedMidiTarget) => void;
  clearMapping: (controlId: string) => void;
}

const MidiLearnContext = createContext<MidiLearnContextValue>({
  midiLearnActive: false,
  armedTarget: null,
  mappings: {},
  lastMappedControlId: null,
  armTarget: () => {},
  clearMapping: () => {},
});

export const MidiLearnProvider = MidiLearnContext.Provider;

export const useMidiLearn = () => useContext(MidiLearnContext);

export function formatMidiMappingBadge(mapping: MidiMapping): string {
  switch (mapping.sourceType) {
    case 'cc':
      return `CC${mapping.number}·${mapping.midiChannel}`;
    case 'note':
      return `${midiToNoteName(mapping.number)}·${mapping.midiChannel}`;
    case 'pitchbend':
      return `PB·${mapping.midiChannel}`;
    case 'program':
      return `PG${mapping.number}·${mapping.midiChannel}`;
  }
}

interface MidiMappableProps {
  controlId: string;
  label: string;
  kind: MidiControlKind;
  className?: string;
  badgeClassName?: string;
  children: React.ReactNode;
}

export const MidiMappable: React.FC<MidiMappableProps> = ({
  controlId,
  label,
  kind,
  className = '',
  badgeClassName = '-top-1.5 -right-1',
  children,
}) => {
  const { midiLearnActive, armedTarget, mappings, lastMappedControlId, armTarget, clearMapping } =
    useMidiLearn();

  if (!midiLearnActive) {
    return <div className={`relative ${className}`}>{children}</div>;
  }

  const isArmed = armedTarget?.controlId === controlId;
  const mapping = mappings[controlId];
  const justMapped = lastMappedControlId === controlId;

  const handleInterceptPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) return;
    e.preventDefault();
    e.stopPropagation();
    armTarget({ controlId, label, kind });
  };

  const handleInterceptClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    armTarget({ controlId, label, kind });
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (mapping) {
      e.preventDefault();
      e.stopPropagation();
      clearMapping(controlId);
    }
  };

  return (
    <div
      onPointerDownCapture={handleInterceptPointerDown}
      onClickCapture={handleInterceptClick}
      onContextMenu={handleContextMenu}
      className={`relative rounded-[8px] transition-all cursor-crosshair ${className} ${
        isArmed
          ? 'ring-2 ring-amber-400 bg-amber-500/15 shadow-[0_0_16px_rgba(245,158,11,0.55)] z-30'
          : justMapped
          ? 'ring-2 ring-emerald-400 bg-emerald-500/15 shadow-[0_0_14px_rgba(16,185,129,0.55)] z-20'
          : mapping
          ? 'ring-1 ring-emerald-400/75 bg-emerald-500/[0.06] hover:ring-amber-300'
          : 'ring-1 ring-amber-400/45 hover:ring-amber-300 hover:bg-amber-500/[0.08]'
      }`}
      title={
        isArmed
          ? `Aguardando controlador MIDI para: ${label}`
          : mapping
          ? `${label} (${formatMidiMappingBadge(mapping)}) — Clique para remapear · Botão direito remove`
          : `Clique para mapear: ${label}`
      }
    >
      {children}

      {isArmed && (
        <span
          className={`pointer-events-none absolute ${badgeClassName} z-40 px-1.5 py-[1px] rounded bg-amber-400 text-slate-950 font-mono font-extrabold text-[8.5px] leading-tight tracking-tight shadow-md animate-pulse whitespace-nowrap`}
        >
          MIDI?
        </span>
      )}

      {!isArmed && mapping && (
        <span
          className={`pointer-events-none absolute ${badgeClassName} z-40 px-1 py-[1px] rounded bg-emerald-500 text-slate-950 font-mono font-bold text-[8px] leading-tight tracking-tight shadow-md whitespace-nowrap`}
        >
          {formatMidiMappingBadge(mapping)}
        </span>
      )}
    </div>
  );
};
