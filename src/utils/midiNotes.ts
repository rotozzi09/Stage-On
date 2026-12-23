const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const NOTE_OFFSETS: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

export function midiToNoteName(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const note = NOTE_NAMES[clamped % 12];
  const octave = Math.floor(clamped / 12) - 1;
  return `${note}${octave}`;
}

export function noteNameToMidi(noteName: string): number {
  const match = /^([A-Ga-g][#b]?)(-?\d+)$/.exec(noteName.trim());
  if (!match) return 60;
  const pitchPart = match[1].charAt(0).toUpperCase() + match[1].slice(1);
  const octave = parseInt(match[2], 10);
  const offset = NOTE_OFFSETS[pitchPart];
  if (offset === undefined || Number.isNaN(octave)) return 60;
  return Math.max(0, Math.min(127, (octave + 1) * 12 + offset));
}

export function isMidiInChannelSplit(midi: number, splitLo: string, splitHi: string): boolean {
  const lo = noteNameToMidi(splitLo);
  const hi = noteNameToMidi(splitHi);
  const min = Math.min(lo, hi);
  const max = Math.max(lo, hi);
  return midi >= min && midi <= max;
}
