import React, { useRef, useEffect, useCallback, useState, useImperativeHandle } from 'react';
import { ChannelState } from '../types';
import { audioEngine } from '../audioEngine';
import { isMidiInChannelSplit } from '../utils/midiNotes';
import { MidiMappable } from '../MidiLearnContext';

export interface VirtualKeyboardHandle {
  setExternalNote: (midi: number, pressed: boolean) => void;
  setExternalNotes: (midis: Iterable<number>) => void;
  clearExternalNotes: () => void;
  setExternalPitchBend: (norm01: number) => void;
  setExternalModulation: (norm01: number) => void;
}

interface VirtualKeyboardProps {
  channels: ChannelState[];
  anySolo: boolean;
  masterMuted?: boolean;
  isLearningSplit?: boolean;
  onCaptureSplitNote?: (midi: number) => void;
  onActiveNotesChange?: (notes: number[]) => void;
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

// Authentic acoustic/stage piano black-key horizontal placement ratios relative to adjacent white key boundary
const BLACK_OFFSET_BY_SEMITONE: Record<number, number> = {
  1: 0.39, // C# slightly left
  3: 0.25, // D# slightly right
  6: 0.40, // F# slightly left
  8: 0.32, // G# centered
  10: 0.24, // A# slightly right
};

// Precompute pure key geometry once (O(1) hit-testing, zero DOM reads during glissando)
const KEYS: KeyInfo[] = (() => {
  let whiteCount = 0;
  for (let i = 0; i < TOTAL_KEYS; i++) {
    if (!BLACK_SET.has((START_MIDI + i) % 12)) whiteCount++;
  }
  const whiteW = 100 / whiteCount;
  const blackW = whiteW * 0.63;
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
      const offsetRatio = BLACK_OFFSET_BY_SEMITONE[noteInOctave] ?? 0.315;
      result.push({
        midi,
        noteName,
        isBlack: true,
        x: (wIdx - offsetRatio) * whiteW,
        width: blackW,
      });
    }
  }
  return result;
})();

const WHITE_KEYS = KEYS.filter((k) => !k.isBlack);
const BLACK_KEYS = KEYS.filter((k) => k.isBlack);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

const BLACK_KEY_HEIGHT_RATIO = 0.63; // matches h-[63%] on black keys
const BLACK_HIT_TEST_RATIO = 0.64; // slight touch tolerance near black tip
const FIXED_VELOCITY = 104;
const MIN_TOUCH_VELOCITY = 24;
const MAX_TOUCH_VELOCITY = 127;
const DYNAMIC_VEL_STORAGE_KEY = 'stageon_vk_dynamic_vel_v1';

const computeVelocityFromPctY = (pctY: number, isBlack: boolean): number => {
  // Normalize within the struck key's own vertical span so the tip of a black
  // key reaches full velocity (127) just like the front lip of a white key.
  const keySpan = isBlack ? BLACK_KEY_HEIGHT_RATIO : 1;
  const localY = clamp01(pctY / keySpan);
  // Small top/bottom comfort zones make pp (base) and ff (tip) effortless to hit.
  const norm = clamp01((localY - 0.06) / 0.86);
  const curved = Math.pow(norm, 0.92);
  return Math.round(MIN_TOUCH_VELOCITY + curved * (MAX_TOUCH_VELOCITY - MIN_TOUCH_VELOCITY));
};

const readInitialDynamicVelocity = (): boolean => {
  try {
    const saved = window.localStorage.getItem(DYNAMIC_VEL_STORAGE_KEY);
    if (saved === '0' || saved === 'false') return false;
  } catch {}
  return true;
};

const VirtualKeyboardInner = React.forwardRef<VirtualKeyboardHandle, VirtualKeyboardProps>(({
  channels,
  anySolo,
  masterMuted = false,
  isLearningSplit = false,
  onCaptureSplitNote,
  onActiveNotesChange,
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const containerRectRef = useRef<DOMRect | null>(null);
  const activePointersRef = useRef<Map<number, PointerState>>(new Map());
  const externalMidisRef = useRef<Set<number>>(new Set());
  const keyElemMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const pressedMidisRef = useRef<Set<number>>(new Set());

  const [dynamicVelocity, setDynamicVelocity] = useState<boolean>(readInitialDynamicVelocity);
  const dynamicVelocityRef = useRef<boolean>(dynamicVelocity);
  dynamicVelocityRef.current = dynamicVelocity;

  const handleToggleDynamicVelocity = useCallback(() => {
    setDynamicVelocity((prev) => {
      const next = !prev;
      dynamicVelocityRef.current = next;
      try {
        window.localStorage.setItem(DYNAMIC_VEL_STORAGE_KEY, next ? '1' : '0');
      } catch {}
      return next;
    });
  }, []);

  // Latest props in refs so fast glissandos and wheel drags never stall or leak stale voices
  const channelsRef = useRef(channels);
  const anySoloRef = useRef(anySolo);
  const masterMutedRef = useRef(masterMuted);
  const isLearningSplitRef = useRef(isLearningSplit);
  const onCaptureSplitNoteRef = useRef(onCaptureSplitNote);
  const onActiveNotesChangeRef = useRef(onActiveNotesChange);

  channelsRef.current = channels;
  anySoloRef.current = anySolo;
  masterMutedRef.current = masterMuted;
  isLearningSplitRef.current = isLearningSplit;
  onCaptureSplitNoteRef.current = onCaptureSplitNote;
  onActiveNotesChangeRef.current = onActiveNotesChange;

  // Pitch Bend (0..1, center = 0.5, spring-returns to 0.5 on release) & Modulation (CC1 0..1)
  // Updated directly via DOM refs so wheel drags and spring animations trigger ZERO React re-renders.
  const pitchBendRef = useRef<number>(0.5);
  const modulationRef = useRef<number>(0);
  const pbDrumRef = useRef<HTMLDivElement>(null);
  const pbNotchRef = useRef<HTMLDivElement>(null);
  const pbTextRef = useRef<HTMLSpanElement>(null);
  const pbSliderRef = useRef<HTMLDivElement>(null);
  const modDrumRef = useRef<HTMLDivElement>(null);
  const modNotchRef = useRef<HTMLDivElement>(null);
  const modTextRef = useRef<HTMLSpanElement>(null);
  const modSliderRef = useRef<HTMLDivElement>(null);
  const pbAnimRafRef = useRef<number | null>(null);
  const pbPointerRef = useRef<{ id: number; startY: number; startVal: number; trackH: number } | null>(null);
  const modPointerRef = useRef<{ id: number; startY: number; startVal: number; trackH: number } | null>(null);

  const syncPitchWheelVisual = useCallback((val: number) => {
    const semitones = (val - 0.5) * 4;
    const active = Math.abs(val - 0.5) > 0.015;
    if (pbDrumRef.current) {
      pbDrumRef.current.style.backgroundPositionY = `${Math.round((0.5 - val) * 44)}px`;
    }
    if (pbNotchRef.current) {
      pbNotchRef.current.style.top = `${10 + (1 - val) * 80}%`;
      pbNotchRef.current.style.backgroundColor = active ? '#22d3ee' : 'rgba(34, 211, 238, 0.75)';
      pbNotchRef.current.style.boxShadow = active
        ? '0 0 10px rgba(34, 211, 238, 0.85)'
        : '0 0 5px rgba(34, 211, 238, 0.4)';
    }
    if (pbTextRef.current) {
      pbTextRef.current.textContent = semitones >= 0 ? `+${semitones.toFixed(1)}` : semitones.toFixed(1);
      pbTextRef.current.className = `text-[9.5px] font-mono tabular-nums leading-none ${
        active ? 'text-cyan-300 font-bold' : 'text-slate-400'
      }`;
    }
    if (pbSliderRef.current) {
      pbSliderRef.current.setAttribute('aria-valuenow', String(Number(semitones.toFixed(1))));
    }
  }, []);

  const syncModWheelVisual = useCallback((val: number) => {
    const pct = Math.round(val * 100);
    const active = pct > 0;
    if (modDrumRef.current) {
      modDrumRef.current.style.backgroundPositionY = `${Math.round((1 - val) * 44)}px`;
    }
    if (modNotchRef.current) {
      modNotchRef.current.style.top = `${10 + (1 - val) * 80}%`;
      modNotchRef.current.style.backgroundColor = active ? '#fbbf24' : 'rgba(148, 163, 184, 0.7)';
      modNotchRef.current.style.boxShadow = active ? '0 0 10px rgba(251, 191, 36, 0.85)' : 'none';
    }
    if (modTextRef.current) {
      modTextRef.current.textContent = `${pct}%`;
      modTextRef.current.className = `text-[9.5px] font-mono tabular-nums leading-none ${
        active ? 'text-amber-300 font-bold' : 'text-slate-400'
      }`;
    }
    if (modSliderRef.current) {
      modSliderRef.current.setAttribute('aria-valuenow', String(pct));
    }
  }, []);

  const registerKeyElem = useCallback((midi: number, el: HTMLDivElement | null) => {
    if (el) {
      keyElemMapRef.current.set(midi, el);
    } else {
      keyElemMapRef.current.delete(midi);
    }
  }, []);

  // Direct DOM attribute sync (zero React re-renders during 120fps glissandos & MIDI playback!)
  const syncVisualKeyElements = useCallback(() => {
    const next = new Set<number>();
    activePointersRef.current.forEach((p) => next.add(p.midi));
    externalMidisRef.current.forEach((midi) => next.add(midi));

    pressedMidisRef.current.forEach((midi) => {
      if (!next.has(midi)) {
        const el = keyElemMapRef.current.get(midi);
        if (el) el.dataset.pressed = 'false';
      }
    });

    next.forEach((midi) => {
      if (!pressedMidisRef.current.has(midi)) {
        const el = keyElemMapRef.current.get(midi);
        if (el) el.dataset.pressed = 'true';
      }
    });

    pressedMidisRef.current = next;
  }, []);

  const syncVisualActiveNotes = useCallback(() => {
    syncVisualKeyElements();
    const pointerNotes: number[] = [];
    activePointersRef.current.forEach((p) => pointerNotes.push(p.midi));
    onActiveNotesChangeRef.current?.(pointerNotes);
  }, [syncVisualKeyElements]);

  useImperativeHandle(ref, () => ({
    setExternalNote(midi: number, pressed: boolean) {
      if (pressed) {
        if (!externalMidisRef.current.has(midi)) {
          externalMidisRef.current.add(midi);
          syncVisualKeyElements();
        }
      } else if (externalMidisRef.current.delete(midi)) {
        syncVisualKeyElements();
      }
    },
    setExternalNotes(midis: Iterable<number>) {
      externalMidisRef.current.clear();
      for (const m of midis) externalMidisRef.current.add(m);
      syncVisualKeyElements();
    },
    clearExternalNotes() {
      if (externalMidisRef.current.size > 0) {
        externalMidisRef.current.clear();
        syncVisualKeyElements();
      }
    },
    setExternalPitchBend(norm01: number) {
      const clamped = clamp01(norm01);
      if (pbAnimRafRef.current !== null) {
        cancelAnimationFrame(pbAnimRafRef.current);
        pbAnimRafRef.current = null;
      }
      pitchBendRef.current = clamped;
      syncPitchWheelVisual(clamped);
    },
    setExternalModulation(norm01: number) {
      const clamped = clamp01(norm01);
      modulationRef.current = clamped;
      syncModWheelVisual(clamped);
    },
  }), [syncVisualKeyElements, syncPitchWheelVisual, syncModWheelVisual]);

  const sendPitchBendToChannels = useCallback((norm01: number) => {
    const clamped = clamp01(norm01);
    pitchBendRef.current = clamped;
    syncPitchWheelVisual(clamped);
    channelsRef.current.forEach((ch) => {
      if (!ch.power) return;
      audioEngine.setPitchBend(ch.id, clamped);
    });
  }, [syncPitchWheelVisual]);

  const sendModulationToChannels = useCallback((norm01: number) => {
    const clamped = clamp01(norm01);
    modulationRef.current = clamped;
    syncModWheelVisual(clamped);
    channelsRef.current.forEach((ch) => {
      if (!ch.power) return;
      audioEngine.setMidiCC(ch.id, 1, clamped);
    });
  }, [syncModWheelVisual]);

  const springReturnPitchBend = useCallback(() => {
    if (pbAnimRafRef.current !== null) {
      cancelAnimationFrame(pbAnimRafRef.current);
      pbAnimRafRef.current = null;
    }
    const startVal = pitchBendRef.current;
    if (Math.abs(startVal - 0.5) < 0.002) {
      sendPitchBendToChannels(0.5);
      return;
    }
    const startTime = performance.now();
    const durationMs = 115;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const val = startVal + (0.5 - startVal) * eased;
      sendPitchBendToChannels(val);
      if (t < 1) {
        pbAnimRafRef.current = requestAnimationFrame(tick);
      } else {
        pbAnimRafRef.current = null;
        sendPitchBendToChannels(0.5);
      }
    };

    pbAnimRafRef.current = requestAnimationFrame(tick);
  }, [sendPitchBendToChannels]);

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
    const hadPressed = pressedMidisRef.current.size > 0;
    pressedMidisRef.current.forEach((midi) => {
      const el = keyElemMapRef.current.get(midi);
      if (el) el.dataset.pressed = 'false';
    });
    pressedMidisRef.current.clear();
    if (hadPressed) {
      onActiveNotesChangeRef.current?.([]);
    }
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
      if (document.hidden) {
        releaseAllPointers();
        if (pbPointerRef.current) {
          pbPointerRef.current = null;
          springReturnPitchBend();
        }
        modPointerRef.current = null;
      }
    };
    const handleWindowPointerEnd = (e: PointerEvent) => {
      if (activePointersRef.current.has(e.pointerId)) {
        releasePointer(e.pointerId);
      }
      if (pbPointerRef.current?.id === e.pointerId) {
        pbPointerRef.current = null;
        springReturnPitchBend();
      }
      if (modPointerRef.current?.id === e.pointerId) {
        modPointerRef.current = null;
      }
    };

    window.addEventListener('resize', invalidateRect);
    window.addEventListener('scroll', invalidateRect, true);
    window.addEventListener('blur', handleVisibility);
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('resize', invalidateRect);
      window.removeEventListener('scroll', invalidateRect, true);
      window.removeEventListener('blur', handleVisibility);
      window.removeEventListener('pointerup', handleWindowPointerEnd);
      window.removeEventListener('pointercancel', handleWindowPointerEnd);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (pbAnimRafRef.current !== null) cancelAnimationFrame(pbAnimRafRef.current);
      releaseAllPointers();
    };
  }, [invalidateRect, releaseAllPointers, releasePointer, springReturnPitchBend]);

  const hitTestKey = (clientX: number, clientY: number): { key: KeyInfo; velocity: number } | null => {
    const rect = readRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;

    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    if (relX < 0 || relX > rect.width || relY < 0 || relY > rect.height) return null;

    const pctX = (relX / rect.width) * 100;
    const pctY = relY / rect.height;

    if (pctY <= BLACK_HIT_TEST_RATIO) {
      for (let i = 0; i < BLACK_KEYS.length; i++) {
        const k = BLACK_KEYS[i];
        if (pctX >= k.x && pctX <= k.x + k.width) {
          const velocity = dynamicVelocityRef.current
            ? computeVelocityFromPctY(pctY, true)
            : FIXED_VELOCITY;
          return { key: k, velocity };
        }
      }
    }

    const whiteIdx = Math.min(
      WHITE_KEYS.length - 1,
      Math.max(0, Math.floor((pctX / 100) * WHITE_KEYS.length))
    );
    const whiteKey = WHITE_KEYS[whiteIdx];
    if (!whiteKey) return null;
    const velocity = dynamicVelocityRef.current
      ? computeVelocityFromPctY(pctY, false)
      : FIXED_VELOCITY;
    return { key: whiteKey, velocity };
  };

  const triggerNoteOnMatchingChannels = (midi: number, velocity = FIXED_VELOCITY): VoiceRef[] => {
    if (masterMutedRef.current) return [];
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const triggered: VoiceRef[] = [];

    channelsRef.current.forEach((ch) => {
      const audible = ch.power && !ch.mute && (!anySoloRef.current || ch.solo);
      if (!audible) return;
      if (!isMidiInChannelSplit(midi, ch.splitLo, ch.splitHi)) return;

      const voiceId = audioEngine.noteOn(
        ch.id,
        midi,
        freq,
        velocity,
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

  const handleKeyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    containerRectRef.current = e.currentTarget.getBoundingClientRect();

    if (e.pointerType === 'mouse' && activePointersRef.current.has(e.pointerId)) {
      releasePointer(e.pointerId);
    }

    const hit = hitTestKey(e.clientX, e.clientY);
    if (!hit) return;
    const { key, velocity } = hit;

    if (isLearningSplitRef.current && onCaptureSplitNoteRef.current) {
      onCaptureSplitNoteRef.current(key.midi);
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const alreadyHeld = isMidiHeldByOtherPointer(key.midi, e.pointerId);
    const triggeredVoices = alreadyHeld
      ? findHeldVoicesForMidi(key.midi, e.pointerId)
      : triggerNoteOnMatchingChannels(key.midi, velocity);

    activePointersRef.current.set(e.pointerId, {
      midi: key.midi,
      isBlack: key.isBlack,
      voices: triggeredVoices,
    });

    syncVisualActiveNotes();
  };

  const handleKeyPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = activePointersRef.current.get(e.pointerId);
    if (!prev) return;

    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      releasePointer(e.pointerId);
      return;
    }

    const hit = hitTestKey(e.clientX, e.clientY);
    if (!hit) {
      releasePointer(e.pointerId);
      return;
    }
    const { key, velocity } = hit;

    if (key.midi === prev.midi) return;

    if (!isMidiHeldByOtherPointer(prev.midi, e.pointerId)) {
      releaseNoteChannels(prev.midi, prev.voices);
    }

    const alreadyHeldNew = isMidiHeldByOtherPointer(key.midi, e.pointerId);
    const triggeredVoices = alreadyHeldNew
      ? findHeldVoicesForMidi(key.midi, e.pointerId)
      : triggerNoteOnMatchingChannels(key.midi, velocity);

    activePointersRef.current.set(e.pointerId, {
      midi: key.midi,
      isBlack: key.isBlack,
      voices: triggeredVoices,
    });

    syncVisualActiveNotes();
  };

  const handleKeyPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    releasePointer(e.pointerId);
  };

  const handleKeyPointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      releasePointer(e.pointerId);
    }
  };

  // Pitch Bend wheel pointer handlers (spring return to 0.5)
  const handlePbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    if (pbAnimRafRef.current !== null) {
      cancelAnimationFrame(pbAnimRafRef.current);
      pbAnimRafRef.current = null;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const trackH = Math.max(48, rect.height - 14);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    pbPointerRef.current = {
      id: e.pointerId,
      startY: e.clientY,
      startVal: pitchBendRef.current,
      trackH,
    };
  };

  const handlePbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = pbPointerRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      pbPointerRef.current = null;
      springReturnPitchBend();
      return;
    }
    const dy = drag.startY - e.clientY;
    sendPitchBendToChannels(drag.startVal + dy / drag.trackH);
  };

  const handlePbPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pbPointerRef.current?.id !== e.pointerId) return;
    pbPointerRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    springReturnPitchBend();
  };

  // Modulation wheel pointer handlers (continuous 0..1, holds position)
  const handleModPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const trackH = Math.max(48, rect.height - 14);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    modPointerRef.current = {
      id: e.pointerId,
      startY: e.clientY,
      startVal: modulationRef.current,
      trackH,
    };
  };

  const handleModPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = modPointerRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      modPointerRef.current = null;
      return;
    }
    const dy = drag.startY - e.clientY;
    sendModulationToChannels(drag.startVal + dy / drag.trackH);
  };

  const handleModPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (modPointerRef.current?.id !== e.pointerId) return;
    modPointerRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
  };

  return (
    <div
      data-vk-deck="true"
      className="flex h-36 bg-[#070b14] border-t border-white/[0.14] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] select-none shrink-0 overflow-hidden"
      style={{ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' }}
    >
      {/* Left Hardware Cheek Block: Pitch Bend & Modulation Wheels */}
      <div
        data-vk-wheels="true"
        className="w-[116px] sm:w-[132px] shrink-0 bg-gradient-to-b from-[#171d2c] via-[#0e131e] to-[#080b12] border-r-2 border-black/90 shadow-[inset_-1px_0_0_rgba(255,255,255,0.06)] px-2.5 py-1.5 flex flex-col justify-between gap-1.5"
      >
        <div className="flex-1 min-h-0 flex items-stretch gap-2.5">
        {/* Pitch Bend Wheel */}
        <MidiMappable
          controlId="vk:pitchBend"
          label="Pitch Bend"
          kind="continuous"
          className="flex-1 flex flex-col items-center justify-between gap-1 min-w-0 min-h-0"
          badgeClassName="-top-1 -right-1"
        >
          <span className="text-[9px] font-mono font-bold tracking-wider text-slate-400 leading-none">
            PITCH
          </span>

          <div
            ref={pbSliderRef}
            role="slider"
            aria-label="Pitch Bend"
            aria-valuemin={-2}
            aria-valuemax={2}
            aria-valuenow={0}
            onPointerDown={handlePbPointerDown}
            onPointerMove={handlePbPointerMove}
            onPointerUp={handlePbPointerEnd}
            onPointerCancel={handlePbPointerEnd}
            onLostPointerCapture={handlePbPointerEnd}
            onDoubleClick={() => sendPitchBendToChannels(0.5)}
            onWheel={(e) => {
              e.preventDefault();
              sendPitchBendToChannels(pitchBendRef.current + (e.deltaY < 0 ? 0.08 : -0.08));
            }}
            title="Arraste para cima/baixo (retorno automático ao centro)"
            className="relative flex-1 w-full max-w-[38px] rounded-md bg-[#03050a] border border-white/[0.1] shadow-[inset_0_3px_10px_rgba(0,0,0,0.95)] p-[3px] cursor-ns-resize flex items-stretch justify-center overflow-hidden"
          >
            {/* Center detent tick marks */}
            <div className="pointer-events-none absolute inset-y-2 left-0.5 flex flex-col justify-between z-0">
              <span className="w-1 h-px bg-white/20" />
              <span className="w-1.5 h-px bg-cyan-400/60" />
              <span className="w-1 h-px bg-white/20" />
            </div>

            {/* Cylindrical ribbed drum wheel */}
            <div
              ref={pbDrumRef}
              className="relative w-[22px] h-full rounded-[4px] border border-white/[0.12] overflow-hidden shadow-[inset_0_8px_12px_rgba(0,0,0,0.85),inset_0_-8px_12px_rgba(0,0,0,0.85)]"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(180deg, #272f41 0px, #272f41 3px, #121722 3px, #121722 6px)',
                backgroundPositionY: '0px',
              }}
            >
              {/* Luminous notch groove */}
              <div
                ref={pbNotchRef}
                style={{
                  top: '50%',
                  backgroundColor: 'rgba(34, 211, 238, 0.75)',
                  boxShadow: '0 0 5px rgba(34, 211, 238, 0.4)',
                }}
                className="absolute left-0 right-0 -translate-y-1/2 h-[6px] border-y border-black/80"
              />
            </div>
          </div>

          <span
            ref={pbTextRef}
            className="text-[9.5px] font-mono tabular-nums leading-none text-slate-400"
          >
            +0.0
          </span>
        </MidiMappable>

        {/* Modulation Wheel */}
        <MidiMappable
          controlId="vk:modulation"
          label="Modulation"
          kind="continuous"
          className="flex-1 flex flex-col items-center justify-between gap-1 min-w-0 min-h-0"
          badgeClassName="-top-1 -right-1"
        >
          <span className="text-[9px] font-mono font-bold tracking-wider text-slate-400 leading-none">
            MOD
          </span>

          <div
            ref={modSliderRef}
            role="slider"
            aria-label="Modulation"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={0}
            onPointerDown={handleModPointerDown}
            onPointerMove={handleModPointerMove}
            onPointerUp={handleModPointerEnd}
            onPointerCancel={handleModPointerEnd}
            onLostPointerCapture={handleModPointerEnd}
            onDoubleClick={() => sendModulationToChannels(0)}
            onWheel={(e) => {
              e.preventDefault();
              sendModulationToChannels(modulationRef.current + (e.deltaY < 0 ? 0.06 : -0.06));
            }}
            title="Arraste para cima/baixo (duplo clique para zerar)"
            className="relative flex-1 w-full max-w-[38px] rounded-md bg-[#03050a] border border-white/[0.1] shadow-[inset_0_3px_10px_rgba(0,0,0,0.95)] p-[3px] cursor-ns-resize flex items-stretch justify-center overflow-hidden"
          >
            {/* Side scale ticks */}
            <div className="pointer-events-none absolute inset-y-2 left-0.5 flex flex-col justify-between z-0">
              <span className="w-1.5 h-px bg-amber-300/45" />
              <span className="w-1 h-px bg-white/20" />
              <span className="w-1.5 h-px bg-white/25" />
            </div>

            {/* Cylindrical ribbed drum wheel */}
            <div
              ref={modDrumRef}
              className="relative w-[22px] h-full rounded-[4px] border border-white/[0.12] overflow-hidden shadow-[inset_0_8px_12px_rgba(0,0,0,0.85),inset_0_-8px_12px_rgba(0,0,0,0.85)]"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(180deg, #272f41 0px, #272f41 3px, #121722 3px, #121722 6px)',
                backgroundPositionY: '44px',
              }}
            >
              {/* Luminous notch groove */}
              <div
                ref={modNotchRef}
                style={{
                  top: '90%',
                  backgroundColor: 'rgba(148, 163, 184, 0.7)',
                }}
                className="absolute left-0 right-0 -translate-y-1/2 h-[6px] border-y border-black/80"
              />
            </div>
          </div>

          <span
            ref={modTextRef}
            className="text-[9.5px] font-mono tabular-nums leading-none text-slate-400"
          >
            0%
          </span>
        </MidiMappable>
        </div>

        {/* Dynamic Position Velocity Toggle */}
        <button
          type="button"
          data-vk-vel-btn="true"
          data-active={dynamicVelocity ? 'true' : 'false'}
          aria-pressed={dynamicVelocity}
          onClick={handleToggleDynamicVelocity}
          title={
            dynamicVelocity
              ? 'Velocity por posição ATIVO: topo da tecla mais suave, ponta mais forte. Clique para fixar.'
              : 'Velocity FIXO (104). Clique para ativar dinâmica por posição vertical na tecla.'
          }
          className={`h-[18px] w-full shrink-0 rounded-[4px] border text-[8.5px] font-mono font-bold tracking-wider leading-none transition-colors cursor-pointer flex items-center justify-center ${
            dynamicVelocity
              ? 'bg-cyan-500/18 border-cyan-400/55 text-cyan-200 hover:bg-cyan-500/26'
              : 'bg-black/35 border-white/[0.12] text-slate-400 hover:border-white/25 hover:text-slate-200'
          }`}
        >
          {dynamicVelocity ? 'VEL: POS' : 'VEL: FIX'}
        </button>
      </div>

      {/* Right 61-Key Realistic Keybed (C2..C7) */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#05080f]">
        {/* Authentic crimson velvet damper felt strip along top edge of keys */}
        <div
          data-vk-felt="true"
          className="h-[6px] shrink-0 bg-gradient-to-b from-[#450a12] via-[#881326] to-[#3b060d] border-b border-black/80 shadow-[0_2px_4px_rgba(0,0,0,0.65)]"
        />

        <div
          ref={containerRef}
          onPointerDown={handleKeyPointerDown}
          onPointerMove={handleKeyPointerMove}
          onPointerUp={handleKeyPointerUp}
          onPointerCancel={handleKeyPointerUp}
          onPointerLeave={handleKeyPointerLeave}
          onLostPointerCapture={handleKeyPointerUp}
          className={`relative flex-1 min-h-0 bg-[#05080f] overflow-hidden cursor-pointer ${
            isLearningSplit ? 'ring-2 ring-inset ring-cyan-400/80' : ''
          }`}
        >
          {/* White Ivory Keys */}
          {WHITE_KEYS.map((key) => {
            const isC = key.midi % 12 === 0;
            return (
              <div
                key={key.midi}
                ref={(el) => registerKeyElem(key.midi, el)}
                data-vk-white="true"
                data-pressed="false"
                style={{ left: `${key.x}%`, width: `${key.width}%` }}
                className="vk-white-key absolute top-0 bottom-[2px] border-r border-[#8d96a6] rounded-b-[4px] pointer-events-none"
              >
                {/* Realistic 3D front key-lip */}
                <div className="vk-white-lip absolute bottom-0 inset-x-0 h-[7px] rounded-b-[3px] border-t border-black/10" />
                {isC && (
                  <span className="absolute bottom-[10px] left-1/2 -translate-x-1/2 text-[9px] font-mono font-bold text-slate-500/90 tracking-tighter">
                    {key.noteName}
                  </span>
                )}
              </div>
            );
          })}

          {/* Black Ebony Keys */}
          {BLACK_KEYS.map((key) => (
            <div
              key={key.midi}
              ref={(el) => registerKeyElem(key.midi, el)}
              data-vk-black="true"
              data-pressed="false"
              style={{ left: `${key.x}%`, width: `${key.width}%` }}
              className="vk-black-key absolute top-0 h-[63%] z-10 rounded-b-[4px] border-x border-b border-black pointer-events-none"
            >
              {/* Angled glossy front slope of black key */}
              <div className="vk-black-lip absolute bottom-[1px] left-[2px] right-[2px] h-[11px] rounded-b-[2px]" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

VirtualKeyboardInner.displayName = 'VirtualKeyboard';

export const VirtualKeyboard = React.memo(VirtualKeyboardInner, (prev, next) => {
  if (
    prev.anySolo !== next.anySolo ||
    prev.masterMuted !== next.masterMuted ||
    prev.isLearningSplit !== next.isLearningSplit ||
    prev.channels.length !== next.channels.length
  ) {
    return false;
  }
  for (let i = 0; i < prev.channels.length; i++) {
    const a = prev.channels[i];
    const b = next.channels[i];
    if (
      a.id !== b.id ||
      a.power !== b.power ||
      a.mute !== b.mute ||
      a.solo !== b.solo ||
      a.splitLo !== b.splitLo ||
      a.splitHi !== b.splitHi ||
      a.engineType !== b.engineType
    ) {
      return false;
    }
  }
  return true;
});
