import React, { useRef, useState, useEffect, useCallback } from 'react';
import { ChannelState } from '../types';
import { audioEngine } from '../audioEngine';
import { isMidiInChannelSplit } from '../utils/midiNotes';

interface VirtualKeyboardProps {
  channels: ChannelState[];
  anySolo: boolean;
  masterMuted?: boolean;
  isLearningSplit?: boolean;
  onCaptureSplitNote?: (midi: number) => void;
}

interface KeyInfo {
  midi: number;
  noteName: string;
  isBlack: boolean;
  x: number; // percent
  width: number; // percent
}

interface VoiceRef {
  voiceId: string | null;
  channelId: string;
}

interface PointerState {
  midi: number;
  isBlack: boolean;
  voices: VoiceRef[];
}

const START_MIDI = 36; // C2
const TOTAL_KEYS = 61; // C2..C7
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const BLACK_SET = new Set([1, 3, 6, 8, 10]);

// Precompute pure key geometry once (O(1) hit-testing, zero DOM reads during glissando)
const KEYS: KeyInfo[] = (() => {
  let whiteCount = 0;
  for (let i = 0; i < TOTAL_KEYS; i++) {
    if (!BLACK_SET.has((START_MIDI + i) % 12)) whiteCount++;
  }
  const whiteW = 100 / whiteCount;
  const result: KeyInfo[] = [];
  let wIdx = 0;

  for (let i = 0; i < TOTAL_KEYS; i++) {
    const midi = START_MIDI + i;
    const noteInOctave = midi % 12;
    const isBlack = BLACK_SET.has(noteInOctave);
    const octave = Math.floor(midi / 12) - 1;
    const noteName = `${NOTE_NAMES[noteInOctave]}${octave}`;

    if (!isBlack) {
      result.push({ midi, noteName, isBlack: false, x: wIdx * whiteW, width: whiteW });
      wIdx++;
    } else {
      result.push({
        midi,
        noteName,
        isBlack: true,
        x: (wIdx - 0.34) * whiteW,
        width: whiteW * 0.68,
      });
    }
  }
  return result;
})();

const WHITE_KEYS = KEYS.filter((k) => !k.isBlack);
const BLACK_KEYS = KEYS.filter((k) => k.isBlack);

export const VirtualKeyboard: React.FC<VirtualKeyboardProps> = ({
  channels,
  anySolo,
  masterMuted = false,
  isLearningSplit = false,
  onCaptureSplitNote,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const containerRectRef = useRef<DOMRect | null>(null);
  const activePointersRef = useRef<Map<number, PointerState>>(new Map());
  const [activeMidis, setActiveMidis] = useState<number[]>([]);

  const syncVisualActiveNotes = useCallback(() => {
    const unique = new Set<number>();
    activePointersRef.current.forEach((p) => unique.add(p.midi));
    setActiveMidis(Array.from(unique));
  }, []);

  const isMidiHeldByOtherPointer = (midi: number, excludePointerId?: number) => {
    for (const [pid, state] of activePointersRef.current.entries()) {
      if (pid !== excludePointerId && state.midi === midi) {
        return true;
      }
    }
    return false;
  };

  const releaseNoteChannels = (midi: number, voices: VoiceRef[]) => {
    voices.forEach((v) => {
      audioEngine.noteOffVoice(v.voiceId, v.channelId, midi);
    });
  };

  const releasePointer = useCallback(
    (pointerId: number) => {
      const prev = activePointersRef.current.get(pointerId);
      if (!prev) return;

      activePointersRef.current.delete(pointerId);
      if (!isMidiHeldByOtherPointer(prev.midi)) {
        releaseNoteChannels(prev.midi, prev.voices);
      }

      try {
        if (containerRef.current?.hasPointerCapture(pointerId)) {
          containerRef.current.releasePointerCapture(pointerId);
        }
      } catch {}

      syncVisualActiveNotes();
    },
    [syncVisualActiveNotes]
  );

  const releaseAllPointers = useCallback(() => {
    const released = new Set<string>();
    activePointersRef.current.forEach((state, pid) => {
      state.voices.forEach((v) => {
        const key = v.voiceId || `${v.channelId}:${state.midi}`;
        if (!released.has(key)) {
          released.add(key);
          audioEngine.noteOffVoice(v.voiceId, v.channelId, state.midi);
        }
      });
      try {
        if (containerRef.current?.hasPointerCapture(pid)) {
          containerRef.current.releasePointerCapture(pid);
        }
      } catch {}
    });
    activePointersRef.current.clear();
    setActiveMidis([]);
  }, []);

  const invalidateRect = useCallback(() => {
    containerRectRef.current = null;
  }, []);

  const readRect = () => {
    if (!containerRectRef.current && containerRef.current) {
      containerRectRef.current = containerRef.current.getBoundingClientRect();
    }
    return containerRectRef.current;
  };

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) releaseAllPointers();
    };
    const handleWindowPointerEnd = (e: PointerEvent) => {
      if (activePointersRef.current.has(e.pointerId)) {
        releasePointer(e.pointerId);
      }
    };

    window.addEventListener('resize', invalidateRect);
    window.addEventListener('scroll', invalidateRect, true);
    window.addEventListener('blur', releaseAllPointers);
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('resize', invalidateRect);
      window.removeEventListener('scroll', invalidateRect, true);
      window.removeEventListener('blur', releaseAllPointers);
      window.removeEventListener('pointerup', handleWindowPointerEnd);
      window.removeEventListener('pointercancel', handleWindowPointerEnd);
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseAllPointers();
    };
  }, [invalidateRect, releaseAllPointers, releasePointer]);

  const hitTestKey = (clientX: number, clientY: number): KeyInfo | null => {
    const rect = readRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;

    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    if (relX < 0 || relX > rect.width || relY < 0 || relY > rect.height) return null;

    const pctX = (relX / rect.width) * 100;
    const pctY = relY / rect.height;

    if (pctY <= 0.62) {
      for (let i = 0; i < BLACK_KEYS.length; i++) {
        const k = BLACK_KEYS[i];
        if (pctX >= k.x && pctX <= k.x + k.width) return k;
      }
    }

    const whiteIdx = Math.min(
      WHITE_KEYS.length - 1,
      Math.max(0, Math.floor((pctX / 100) * WHITE_KEYS.length))
    );
    return WHITE_KEYS[whiteIdx] || null;
  };

  const triggerNoteOnMatchingChannels = (midi: number): VoiceRef[] => {
    if (masterMuted) return [];
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const triggered: VoiceRef[] = [];

    channels.forEach((ch) => {
      const audible = ch.power && !ch.mute && (!anySolo || ch.solo);
      if (!audible) return;
      if (!isMidiInChannelSplit(midi, ch.splitLo, ch.splitHi)) return;

      const voiceId = audioEngine.noteOn(
        ch.id,
        midi,
        freq,
        100,
        ch.engineType,
        ch.engineParams as Record<string, unknown>,
        {
          volume: ch.volume,
          pan: ch.pan,
          audible: true,
        }
      );
      triggered.push({ voiceId, channelId: ch.id });
    });

    return triggered;
  };

  const findHeldVoicesForMidi = (midi: number, excludePointerId?: number): VoiceRef[] => {
    for (const [pid, state] of activePointersRef.current.entries()) {
      if (pid !== excludePointerId && state.midi === midi) {
        return state.voices;
      }
    }
    return [];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    containerRectRef.current = e.currentTarget.getBoundingClientRect();

    const key = hitTestKey(e.clientX, e.clientY);
    if (!key) return;

    // If a channel split button is armed, capture this key as the split boundary
    if (isLearningSplit && onCaptureSplitNote) {
      onCaptureSplitNote(key.midi);
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const alreadyHeld = isMidiHeldByOtherPointer(key.midi, e.pointerId);
    const triggeredVoices = alreadyHeld
      ? findHeldVoicesForMidi(key.midi, e.pointerId)
      : triggerNoteOnMatchingChannels(key.midi);

    activePointersRef.current.set(e.pointerId, {
      midi: key.midi,
      isBlack: key.isBlack,
      voices: triggeredVoices,
    });

    syncVisualActiveNotes();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = activePointersRef.current.get(e.pointerId);
    if (!prev) return;

    const key = hitTestKey(e.clientX, e.clientY);
    if (!key) {
      releasePointer(e.pointerId);
      return;
    }

    if (key.midi === prev.midi) return;

    if (!isMidiHeldByOtherPointer(prev.midi, e.pointerId)) {
      releaseNoteChannels(prev.midi, prev.voices);
    }

    const alreadyHeldNew = isMidiHeldByOtherPointer(key.midi, e.pointerId);
    const triggeredVoices = alreadyHeldNew
      ? findHeldVoicesForMidi(key.midi, e.pointerId)
      : triggerNoteOnMatchingChannels(key.midi);

    activePointersRef.current.set(e.pointerId, {
      midi: key.midi,
      isBlack: key.isBlack,
      voices: triggeredVoices,
    });

    syncVisualActiveNotes();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    releasePointer(e.pointerId);
  };

  const activeMidiSet = new Set(activeMidis);

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onLostPointerCapture={handlePointerUp}
      className={`relative h-28 bg-[#040913] border-t border-white/[0.12] select-none shrink-0 overflow-hidden ${
        isLearningSplit ? 'ring-2 ring-inset ring-cyan-400/70' : ''
      }`}
      style={{ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' }}
    >
      {/* White Keys */}
      {WHITE_KEYS.map((key) => {
        const isActive = activeMidiSet.has(key.midi);
        const isC = key.midi % 12 === 0;
        return (
          <div
            key={key.midi}
            style={{ left: `${key.x}%`, width: `${key.width}%` }}
            className={`absolute top-0 bottom-0 border-r border-slate-900/50 rounded-b-[4px] pointer-events-none transition-colors duration-75 ${
              isActive
                ? 'bg-gradient-to-b from-cyan-200 to-cyan-400 shadow-[inset_0_-6px_14px_rgba(8,145,178,0.45)]'
                : 'bg-gradient-to-b from-slate-200 via-slate-50 to-white'
            }`}
          >
            {isC && (
              <span className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[9px] font-mono font-semibold text-slate-500">
                {key.noteName}
              </span>
            )}
          </div>
        );
      })}

      {/* Black Keys */}
      {BLACK_KEYS.map((key) => {
        const isActive = activeMidiSet.has(key.midi);
        return (
          <div
            key={key.midi}
            style={{ left: `${key.x}%`, width: `${key.width}%` }}
            className={`absolute top-0 h-[60%] z-10 rounded-b-[4px] border border-black/80 pointer-events-none transition-colors duration-75 ${
              isActive
                ? 'bg-gradient-to-b from-cyan-400 to-sky-600 shadow-[0_0_12px_rgba(34,211,238,0.6)]'
                : 'bg-gradient-to-b from-[#1a2234] via-[#0b111e] to-[#04070e] shadow-[0_4px_8px_rgba(0,0,0,0.65)]'
            }`}
          />
        );
      })}
    </div>
  );
};
