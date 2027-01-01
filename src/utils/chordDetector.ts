const ROOT_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

interface ChordPattern {
  mask: number; // 12-bit pitch-class mask rooted at 0
  name: string;
}

const buildMask = (intervals: readonly number[]): number => {
  let mask = 0;
  for (let i = 0; i < intervals.length; i++) {
    mask |= 1 << (intervals[i] % 12);
  }
  return mask;
};

// Precomputed 12-bit bitmask dictionary (zero Set/Array allocations per lookup)
const CHORD_DICTIONARY: readonly ChordPattern[] = [
  // Power & suspended / triads
  { mask: buildMask([0, 7]), name: '5' },
  { mask: buildMask([0, 4, 7]), name: '' },
  { mask: buildMask([0, 3, 7]), name: 'm' },
  { mask: buildMask([0, 3, 6]), name: 'dim' },
  { mask: buildMask([0, 4, 8]), name: 'aug' },
  { mask: buildMask([0, 2, 7]), name: 'sus2' },
  { mask: buildMask([0, 5, 7]), name: 'sus4' },
  // 6ths & 7ths
  { mask: buildMask([0, 4, 7, 9]), name: '6' },
  { mask: buildMask([0, 3, 7, 9]), name: 'm6' },
  { mask: buildMask([0, 4, 7, 10]), name: '7' },
  { mask: buildMask([0, 4, 7, 11]), name: 'maj7' },
  { mask: buildMask([0, 3, 7, 10]), name: 'm7' },
  { mask: buildMask([0, 3, 7, 11]), name: 'mM7' },
  { mask: buildMask([0, 3, 6, 10]), name: 'm7b5' },
  { mask: buildMask([0, 3, 6, 9]), name: 'dim7' },
  { mask: buildMask([0, 5, 7, 10]), name: '7sus4' },
  // Added tones & extensions common in live keyboards
  { mask: buildMask([0, 2, 4, 7]), name: 'add9' },
  { mask: buildMask([0, 2, 3, 7]), name: 'madd9' },
  { mask: buildMask([0, 2, 4, 7, 9]), name: '6/9' },
  { mask: buildMask([0, 2, 4, 7, 10]), name: '9' },
  { mask: buildMask([0, 2, 4, 7, 11]), name: 'maj9' },
  { mask: buildMask([0, 2, 3, 7, 10]), name: 'm9' },
  { mask: buildMask([0, 1, 4, 7, 10]), name: '7b9' },
  { mask: buildMask([0, 3, 4, 7, 10]), name: '7#9' },
  { mask: buildMask([0, 2, 4, 5, 7, 10]), name: '11' },
  { mask: buildMask([0, 2, 4, 7, 9, 10]), name: '13' },
  // Rootless / omitted-5th common voicings
  { mask: buildMask([0, 4, 10]), name: '7' },
  { mask: buildMask([0, 4, 11]), name: 'maj7' },
  { mask: buildMask([0, 3, 10]), name: 'm7' },
  { mask: buildMask([0, 2, 4, 11]), name: 'maj9' },
  { mask: buildMask([0, 2, 3, 10]), name: 'm9' },
  { mask: buildMask([0, 2, 4, 10]), name: '9' },
];

const MASK_TO_NAME = new Map<number, string>();
for (const entry of CHORD_DICTIONARY) {
  if (!MASK_TO_NAME.has(entry.mask)) {
    MASK_TO_NAME.set(entry.mask, entry.name);
  }
}

const rotateMaskRight12 = (mask: number, shift: number): number => {
  if (shift === 0) return mask;
  return ((mask >> shift) | (mask << (12 - shift))) & 0xfff;
};

export interface DetectedChord {
  root: string;
  quality: string;
  fullName: string;
  bass?: string;
  notes: number[];
}

export function detectChordName(midiNotes: Iterable<number>): string {
  let pcMask = 0;
  let bassMidi = 128;
  let count = 0;

  for (const m of midiNotes) {
    if (m < 0 || m > 127) continue;
    pcMask |= 1 << (m % 12);
    if (m < bassMidi) bassMidi = m;
    count++;
  }

  if (count === 0 || pcMask === 0) return '';

  const bassPc = bassMidi % 12;
  const bassName = ROOT_NAMES[bassPc];

  // Single pitch class (including octaves/unisons)
  if ((pcMask & (pcMask - 1)) === 0) {
    return bassName;
  }

  // 1) Prioritize root-position match (bass note == root)
  const bassQuality = MASK_TO_NAME.get(rotateMaskRight12(pcMask, bassPc));
  if (bassQuality !== undefined) {
    return `${bassName}${bassQuality}`;
  }

  // 2) Check inversions across all active pitch classes
  for (let rootPc = 0; rootPc < 12; rootPc++) {
    if (rootPc === bassPc || (pcMask & (1 << rootPc)) === 0) continue;
    const quality = MASK_TO_NAME.get(rotateMaskRight12(pcMask, rootPc));
    if (quality !== undefined) {
      return `${ROOT_NAMES[rootPc]}${quality}/${bassName}`;
    }
  }

  // Fallback for unrecognized extended/cluster voicings
  return bassName;
}

export function detectChord(midiNotes: number[]): DetectedChord | null {
  if (!Array.isArray(midiNotes) || midiNotes.length === 0) {
    return null;
  }

  const uniqueMidis = Array.from(new Set(midiNotes)).sort((a, b) => a - b);
  if (uniqueMidis.length === 0) return null;

  const bassMidi = uniqueMidis[0];
  const bassPc = bassMidi % 12;
  const bassName = ROOT_NAMES[bassPc];

  let pcMask = 0;
  for (let i = 0; i < uniqueMidis.length; i++) {
    pcMask |= 1 << (uniqueMidis[i] % 12);
  }

  if ((pcMask & (pcMask - 1)) === 0) {
    return { root: bassName, quality: '', fullName: bassName, notes: uniqueMidis };
  }

  const bassQuality = MASK_TO_NAME.get(rotateMaskRight12(pcMask, bassPc));
  if (bassQuality !== undefined) {
    return {
      root: bassName,
      quality: bassQuality,
      fullName: `${bassName}${bassQuality}`,
      notes: uniqueMidis,
    };
  }

  for (let rootPc = 0; rootPc < 12; rootPc++) {
    if (rootPc === bassPc || (pcMask & (1 << rootPc)) === 0) continue;
    const quality = MASK_TO_NAME.get(rotateMaskRight12(pcMask, rootPc));
    if (quality !== undefined) {
      const root = ROOT_NAMES[rootPc];
      return {
        root,
        quality,
        fullName: `${root}${quality}/${bassName}`,
        bass: bassName,
        notes: uniqueMidis,
      };
    }
  }

  return {
    root: bassName,
    quality: uniqueMidis.length > 3 ? 'complex' : 'custom',
    fullName: bassName,
    notes: uniqueMidis,
  };
}
