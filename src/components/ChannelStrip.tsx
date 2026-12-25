import React, { useRef, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, ChevronUp, ChevronDown, Check } from 'lucide-react';
import { ChannelState, KnobTarget, TimbreFileEntry, TIMBRE_CATEGORIES } from '../types';
import { audioEngine } from '../audioEngine';
import { MidiMappable, useMidiLearn } from '../MidiLearnContext';
import { noteNameToMidi } from '../utils/midiNotes';
import { computeFaderRatioFromClientY, formatFaderDb } from '../utils/volumeScale';

interface ChannelAccent {
  primary: string;
  secondary: string;
  glow: string;
  bgTop: string;
  bgBottom: string;
  capGradient: string;
  text: string;
  border: string;
}

const ACCENT_PALETTES: Record<string, ChannelAccent> = {
  blue: {
    primary: '#3b82f6',
    secondary: '#1d4ed8',
    glow: 'rgba(59, 130, 246, 0.55)',
    bgTop: 'rgba(37, 99, 235, 0.36)',
    bgBottom: 'rgba(29, 78, 216, 0.16)',
    capGradient: 'linear-gradient(180deg, #93c5fd 0%, #3b82f6 48%, #1d4ed8 100%)',
    text: '#60a5fa',
    border: 'rgba(96, 165, 250, 0.68)',
  },
  orange: {
    primary: '#f97316',
    secondary: '#c2410c',
    glow: 'rgba(249, 115, 22, 0.55)',
    bgTop: 'rgba(234, 88, 12, 0.34)',
    bgBottom: 'rgba(194, 65, 12, 0.15)',
    capGradient: 'linear-gradient(180deg, #fdba74 0%, #f97316 48%, #c2410c 100%)',
    text: '#fb923c',
    border: 'rgba(251, 146, 60, 0.68)',
  },
  purple: {
    primary: '#a855f7',
    secondary: '#7e22ce',
    glow: 'rgba(168, 85, 247, 0.55)',
    bgTop: 'rgba(147, 51, 234, 0.34)',
    bgBottom: 'rgba(126, 34, 206, 0.16)',
    capGradient: 'linear-gradient(180deg, #d8b4fe 0%, #a855f7 48%, #6b21a8 100%)',
    text: '#c084fc',
    border: 'rgba(192, 132, 252, 0.68)',
  },
  yellow: {
    primary: '#eab308',
    secondary: '#a16207',
    glow: 'rgba(234, 179, 8, 0.55)',
    bgTop: 'rgba(202, 138, 4, 0.34)',
    bgBottom: 'rgba(161, 98, 7, 0.15)',
    capGradient: 'linear-gradient(180deg, #fef08a 0%, #eab308 48%, #a16207 100%)',
    text: '#fde047',
    border: 'rgba(250, 204, 21, 0.68)',
  },
  cyan: {
    primary: '#06d6f0',
    secondary: '#0891b2',
    glow: 'rgba(6, 214, 240, 0.55)',
    bgTop: 'rgba(6, 182, 212, 0.32)',
    bgBottom: 'rgba(8, 145, 178, 0.14)',
    capGradient: 'linear-gradient(180deg, #a5f3fc 0%, #06d6f0 48%, #0e7490 100%)',
    text: '#67e8f9',
    border: 'rgba(34, 211, 238, 0.68)',
  },
  pink: {
    primary: '#ec4899',
    secondary: '#be185d',
    glow: 'rgba(236, 72, 153, 0.55)',
    bgTop: 'rgba(219, 39, 119, 0.34)',
    bgBottom: 'rgba(190, 24, 93, 0.16)',
    capGradient: 'linear-gradient(180deg, #f9a8d4 0%, #ec4899 48%, #9d174d 100%)',
    text: '#f472b6',
    border: 'rgba(244, 114, 182, 0.68)',
  },
  red: {
    primary: '#ef4444',
    secondary: '#b91c1c',
    glow: 'rgba(239, 68, 68, 0.55)',
    bgTop: 'rgba(220, 38, 38, 0.32)',
    bgBottom: 'rgba(153, 27, 27, 0.15)',
    capGradient: 'linear-gradient(180deg, #fca5a5 0%, #ef4444 48%, #991b1b 100%)',
    text: '#f87171',
    border: 'rgba(248, 113, 113, 0.66)',
  },
  emerald: {
    primary: '#14d493',
    secondary: '#059669',
    glow: 'rgba(20, 212, 147, 0.55)',
    bgTop: 'rgba(16, 185, 129, 0.32)',
    bgBottom: 'rgba(5, 150, 105, 0.14)',
    capGradient: 'linear-gradient(180deg, #6ef0c2 0%, #0ec084 48%, #047857 100%)',
    text: '#4be8b3',
    border: 'rgba(52, 211, 153, 0.65)',
  },
};

const CHANNEL_COLOR_KEY: Record<string, keyof typeof ACCENT_PALETTES> = {
  ch1: 'blue',
  ch2: 'orange',
  ch3: 'purple',
  ch4: 'yellow',
  ch5: 'cyan',
  ch6: 'pink',
  ch7: 'red',
  ch8: 'emerald',
};

const CHANNEL_LETTERS: Record<string, string> = {
  ch1: 'S',
  ch2: 'T',
  ch3: 'A',
  ch4: 'G',
  ch5: 'E',
  ch6: 'O',
  ch7: 'N',
};

const KNOB_TARGETS: KnobTarget[] = ['reverb', 'delay', 'comp', 'cutoff', 'magic1', 'magic2'];

const KNOB_LABELS: Record<KnobTarget, string> = {
  reverb: 'REVERB',
  delay: 'DELAY',
  comp: 'COMP',
  cutoff: 'CUT/OFF',
  magic1: 'MAGIC 1',
  magic2: 'MAGIC 2',
};

const CUTOFF_MIN = 200;
const CUTOFF_MAX = 12000;

const cutoffToNorm = (hz: number) =>
  Math.max(0, Math.min(1, Math.log(Math.max(CUTOFF_MIN, hz) / CUTOFF_MIN) / Math.log(CUTOFF_MAX / CUTOFF_MIN)));

const normToCutoff = (norm: number) =>
  Math.round(CUTOFF_MIN * Math.pow(CUTOFF_MAX / CUTOFF_MIN, Math.max(0, Math.min(1, norm))));

interface ChannelStripProps {
  channel: ChannelState;
  isAudible?: boolean;
  masterMuted?: boolean;
  availableTimbres?: TimbreFileEntry[];
  onSelectTimbre?: (channelId: string, entry: TimbreFileEntry) => void;
  onStepTimbre?: (channelId: string, direction: -1 | 1) => void;
  onUpdate: (updated: ChannelState) => void;
  onSelectFx: (channelId: string) => void;
  onOpenTimbrePicker: (channelId: string) => void;
  isFxSelected: boolean;
  listeningSplitBound?: 'lo' | 'hi' | null;
  onToggleSplitListen?: (channelId: string, bound: 'lo' | 'hi') => void;
}

export const ChannelStrip: React.FC<ChannelStripProps> = ({
  channel,
  isAudible = channel.power && !channel.mute,
  masterMuted = false,
  availableTimbres = [],
  onSelectTimbre,
  onStepTimbre,
  onUpdate,
  onSelectFx,
  onOpenTimbrePicker,
  isFxSelected,
  listeningSplitBound = null,
  onToggleSplitListen,
}) => {
  const { midiLearnActive } = useMidiLearn();
  const effectivePower = channel.power && !masterMuted;
  const paletteKey = CHANNEL_COLOR_KEY[channel.id] || 'blue';
  const accent = ACCENT_PALETTES[paletteKey];

  const faderTrackRef = useRef<HTMLDivElement>(null);
  const meterLRef = useRef<HTMLDivElement>(null);
  const meterRRef = useRef<HTMLDivElement>(null);
  const draggingFaderRef = useRef(false);
  const draggingKnobRef = useRef<{ startY: number; startNorm: number } | null>(null);

  const nameBtnRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [isTimbreMenuOpen, setIsTimbreMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 210,
  });

  useEffect(() => {
    if (!effectivePower || availableTimbres.length === 0) {
      setIsTimbreMenuOpen(false);
    }
  }, [effectivePower, availableTimbres.length]);

  useEffect(() => {
    if (!isTimbreMenuOpen) return;

    const updatePos = () => {
      const btn = nameBtnRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      const width = Math.min(260, Math.max(196, r.width + 34));
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      const estimatedMaxH = Math.min(availableTimbres.length, 10) * 28 + 30;
      const top =
        r.bottom + 4 + estimatedMaxH > window.innerHeight - 8
          ? Math.max(8, r.top - estimatedMaxH - 4)
          : r.bottom + 4;
      setMenuPos({ top, left, width });
    };

    updatePos();

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (nameBtnRef.current?.contains(target) || dropdownRef.current?.contains(target)) {
        return;
      }
      setIsTimbreMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTimbreMenuOpen(false);
    };

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [isTimbreMenuOpen, availableTimbres.length]);

  const knobTarget: KnobTarget = channel.knobTarget || 'reverb';

  // Read normalized 0..1 value for the currently selected knob parameter
  const getKnobNormValue = (target: KnobTarget): number => {
    switch (target) {
      case 'reverb':
        return channel.fxChain.reverb.enabled ? channel.fxChain.reverb.dryWet : 0;
      case 'delay':
        return channel.fxChain.delay.enabled ? channel.fxChain.delay.dryWet : 0;
      case 'comp':
        return channel.fxChain.comp.enabled ? channel.fxChain.comp.amount : 0;
      case 'cutoff':
        return cutoffToNorm(channel.engineParams.cutoff ?? CUTOFF_MAX);
      case 'magic1':
        return (channel.fxChain.magic1?.enabled ?? true) ? (channel.fxChain.magic1?.amount ?? 0) : 0;
      case 'magic2':
        return (channel.fxChain.magic2?.enabled ?? true) ? (channel.fxChain.magic2?.amount ?? 0) : 0;
    }
  };

  const applyKnobNormValue = (target: KnobTarget, rawNorm: number) => {
    if (!effectivePower) return;
    const norm = Number(Math.max(0, Math.min(1, rawNorm)).toFixed(3));
    if (target === 'reverb') {
      onUpdate({
        ...channel,
        fxChain: {
          ...channel.fxChain,
          reverb: { ...channel.fxChain.reverb, enabled: norm > 0, dryWet: norm },
        },
      });
    } else if (target === 'delay') {
      onUpdate({
        ...channel,
        fxChain: {
          ...channel.fxChain,
          delay: { ...channel.fxChain.delay, enabled: norm > 0, dryWet: norm },
        },
      });
    } else if (target === 'comp') {
      onUpdate({
        ...channel,
        fxChain: {
          ...channel.fxChain,
          comp: { ...channel.fxChain.comp, enabled: norm > 0, amount: norm },
        },
      });
    } else if (target === 'magic1') {
      onUpdate({
        ...channel,
        fxChain: {
          ...channel.fxChain,
          magic1: { enabled: true, amount: norm },
        },
      });
    } else if (target === 'magic2') {
      onUpdate({
        ...channel,
        fxChain: {
          ...channel.fxChain,
          magic2: { enabled: true, amount: norm },
        },
      });
    } else if (target === 'cutoff') {
      onUpdate({
        ...channel,
        engineParams: {
          ...channel.engineParams,
          cutoff: normToCutoff(norm),
        },
      });
    }
  };

  const handleCycleKnobTarget = () => {
    if (!effectivePower) return;
    const idx = KNOB_TARGETS.indexOf(knobTarget);
    const next = KNOB_TARGETS[(idx + 1) % KNOB_TARGETS.length];
    onUpdate({ ...channel, knobTarget: next });
  };

  const knobNorm = getKnobNormValue(knobTarget);
  const knobDisplayValue = (() => {
    if (knobTarget === 'cutoff') {
      const hz = channel.engineParams.cutoff ?? CUTOFF_MAX;
      return hz >= 1000 ? `${(hz / 1000).toFixed(1)}kHz` : `${Math.round(hz)}Hz`;
    }
    return `${Math.round(knobNorm * 100)}%`;
  })();

  // Sync live channel volume, pan, complete FX chain, and mute/solo/power to real audio bus
  useEffect(() => {
    audioEngine.setChannelParams(channel.id, {
      volume: channel.volume,
      pan: channel.pan,
      audible: isAudible && !masterMuted,
      fxEnabled: channel.fxChain.enabled,
      cutoffHz: channel.engineParams.cutoff ?? CUTOFF_MAX,
      resonance: channel.engineParams.resonance ?? 1,
      mod1: {
        enabled: channel.fxChain.mod1.enabled,
        type: channel.fxChain.mod1.type,
        rate: channel.fxChain.mod1.rate,
        amount: channel.fxChain.mod1.amount,
      },
      ampEq: {
        enabled: channel.fxChain.ampEq.enabled,
        model: channel.fxChain.ampEq.model,
        drive: channel.fxChain.ampEq.drive,
        bass: channel.fxChain.ampEq.bass,
        mid: channel.fxChain.ampEq.mid,
        treble: channel.fxChain.ampEq.treble,
        midFreq: channel.fxChain.ampEq.midFreq,
      },
      delay: {
        enabled: channel.fxChain.delay.enabled,
        delayMs: channel.fxChain.delay.delayMs,
        feedback: channel.fxChain.delay.feedback,
        dryWet: channel.fxChain.delay.dryWet,
        pingPong: channel.fxChain.delay.pingPong,
        filter: channel.fxChain.delay.filter,
        analog: channel.fxChain.delay.analog,
      },
      mod2: {
        enabled: channel.fxChain.mod2.enabled,
        type: channel.fxChain.mod2.type,
        rate: channel.fxChain.mod2.rate,
        amount: channel.fxChain.mod2.amount,
      },
      comp: {
        enabled: channel.fxChain.comp.enabled,
        amount: channel.fxChain.comp.amount,
        fast: channel.fxChain.comp.fast,
      },
      reverb: {
        enabled: channel.fxChain.reverb.enabled,
        type: channel.fxChain.reverb.type,
        dryWet: channel.fxChain.reverb.dryWet,
        bright: channel.fxChain.reverb.bright,
      },
      magic1: {
        enabled: channel.fxChain.magic1?.enabled ?? true,
        amount: channel.fxChain.magic1?.amount ?? 0,
        sync: channel.fxChain.magic1?.sync ?? false,
      },
      magic2: {
        enabled: channel.fxChain.magic2?.enabled ?? true,
        amount: channel.fxChain.magic2?.amount ?? 0,
      },
      nativeMeta: {
        power: channel.power,
        mute: channel.mute,
        solo: channel.solo,
        midiChannel: channel.midiChannel === 'omni' ? 0 : channel.midiChannel,
        splitLo: noteNameToMidi(channel.splitLo),
        splitHi: noteNameToMidi(channel.splitHi),
        octave: channel.octave ?? 0,
        plusOctave: channel.plusOctave ?? false,
        plusOctaveShift: channel.plusOctaveShift ?? 1,
        transpose: channel.transpose ?? 0,
        vst3Enabled: channel.vst3Enabled ?? false,
        vst3Send: channel.vst3Send ?? 1,
      },
    });
  }, [
    channel.id,
    channel.power,
    channel.mute,
    channel.solo,
    channel.midiChannel,
    channel.vst3Enabled,
    channel.vst3Send,
    channel.splitLo,
    channel.splitHi,
    channel.octave,
    channel.plusOctave,
    channel.plusOctaveShift,
    channel.transpose,
    channel.volume,
    channel.pan,
    channel.engineParams.cutoff,
    channel.engineParams.resonance,
    channel.fxChain,
    isAudible,
    masterMuted,
  ]);

  // Real-time stereo peak meters driven exclusively by actual audio sounding on this channel
  useEffect(() => {
    let rafId = 0;
    let displayL = 0;
    let displayR = 0;

    const tick = () => {
      const levels = isAudible && !masterMuted ? audioEngine.getChannelLevels(channel.id) : { l: 0, r: 0 };

      displayL = levels.l > displayL ? levels.l : displayL * 0.84;
      displayR = levels.r > displayR ? levels.r : displayR * 0.84;

      if (displayL < 0.005) displayL = 0;
      if (displayR < 0.005) displayR = 0;

      if (meterLRef.current) {
        meterLRef.current.style.height = `${displayL * 100}%`;
        meterLRef.current.style.boxShadow =
          displayL > 0 ? `0 0 8px ${accent.glow}` : 'none';
      }
      if (meterRRef.current) {
        meterRRef.current.style.height = `${displayR * 100}%`;
        meterRRef.current.style.boxShadow =
          displayR > 0 ? `0 0 8px ${accent.glow}` : 'none';
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [channel.id, isAudible, masterMuted, accent.glow]);

  const dbValue = formatFaderDb(channel.volume);

  const updateVolumeFromClientY = (clientY: number) => {
    if (!effectivePower) return;
    const el = faderTrackRef.current;
    if (!el) return;
    const clamped = computeFaderRatioFromClientY(el.getBoundingClientRect(), clientY);
    onUpdate({ ...channel, volume: clamped });
  };

  const handleFaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!effectivePower) return;
    e.preventDefault();
    draggingFaderRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateVolumeFromClientY(e.clientY);
  };

  const handleFaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!effectivePower || !draggingFaderRef.current) return;
    updateVolumeFromClientY(e.clientY);
  };

  const handleFaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingFaderRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const handleKnobPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!effectivePower) return;
    e.preventDefault();
    draggingKnobRef.current = { startY: e.clientY, startNorm: knobNorm };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleKnobPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!effectivePower || !draggingKnobRef.current) return;
    const dy = draggingKnobRef.current.startY - e.clientY;
    applyKnobNormValue(knobTarget, draggingKnobRef.current.startNorm + dy / 110);
  };

  const handleKnobPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingKnobRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  // SVG rotary arc geometry: sweeps from -135 deg (min) to +135 deg (max)
  const startDeg = -135;
  const endDeg = startDeg + knobNorm * 270;
  const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const cx = 28;
  const cy = 28;
  const r = 22.5;

  const describeArc = (fromDeg: number, toDeg: number) => {
    const s = toRad(fromDeg);
    const e = toRad(toDeg);
    const sx = cx + r * Math.cos(s);
    const sy = cy + r * Math.sin(s);
    const ex = cx + r * Math.cos(e);
    const ey = cy + r * Math.sin(e);
    const largeArc = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
    return `M ${sx} ${sy} A ${r} ${r} 0 ${largeArc} 1 ${ex} ${ey}`;
  };

  const pointerEnd = {
    x: cx + 17 * Math.cos(toRad(endDeg)),
    y: cy + 17 * Math.sin(toRad(endDeg)),
  };

  const resolvedWallpaper = (() => {
    const raw = channel.engineParams.imagePath;
    if (!raw) return undefined;
    const isOrganChannel = channel.categoryId === 'organs' || channel.presetName === 'Orgão';
    if (isOrganChannel && raw.includes('stage_ep_preview_')) {
      return TIMBRE_CATEGORIES.find((c) => c.id === 'organs')?.wallpaper || raw;
    }
    return raw;
  })();
  const hasWallpaper = Boolean(resolvedWallpaper);

  return (
    <div
      data-channel-card={channel.id}
      className={`relative flex flex-col flex-1 min-w-[144px] max-w-[198px] h-full rounded-[14px] overflow-hidden select-none transition-all duration-150 ${
        !effectivePower ? 'opacity-55 grayscale-[0.35]' : ''
      }`}
      style={{
        background: `linear-gradient(180deg, ${accent.bgTop} 0%, #091120 26%, #060b15 78%, ${accent.bgBottom} 100%)`,
        border: `1px solid ${accent.border}`,
        boxShadow: isFxSelected && effectivePower
          ? `0 0 26px ${accent.glow}, inset 0 1px 0 rgba(255,255,255,0.28)`
          : `0 12px 32px rgba(0,0,0,0.48), 0 0 14px ${accent.bgBottom}`,
      }}
    >
      {/* Signature illuminated top edge bar */}
      <div
        aria-hidden="true"
        className="absolute top-0 left-0 right-0 h-[3px] z-20 pointer-events-none"
        style={{
          background: `linear-gradient(90deg, ${accent.secondary}, ${accent.primary}, #ffffff, ${accent.primary}, ${accent.secondary})`,
          boxShadow: `0 0 16px ${accent.primary}, 0 2px 10px ${accent.glow}`,
        }}
      />

      {/* Signature illuminated bottom edge bar */}
      <div
        aria-hidden="true"
        className="absolute bottom-0 left-0 right-0 h-[2px] z-20 pointer-events-none"
        style={{
          background: `linear-gradient(90deg, transparent, ${accent.primary}, transparent)`,
          boxShadow: `0 0 12px ${accent.glow}`,
        }}
      />

      {/* Upper Card Area: Wallpaper + Title + ON/OFF & + Load Timbre */}
      <div className="relative h-[138px] lg:h-[152px] shrink-0 overflow-hidden bg-[#060d1b]">
        {hasWallpaper ? (
          <>
            <img
              src={resolvedWallpaper}
              alt={channel.name}
              className="absolute inset-0 w-full h-full object-cover object-center scale-[1.03]"
              referrerPolicy="no-referrer"
            />
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background:
                  'linear-gradient(180deg, rgba(6,11,22,0.82) 0%, rgba(6,11,22,0.18) 50%, rgba(8,14,26,0.92) 100%)',
              }}
            />
            <div
              className="absolute inset-0 pointer-events-none mix-blend-color opacity-35"
              style={{ backgroundColor: accent.primary }}
            />
          </>
        ) : (
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `radial-gradient(circle at 50% 62%, ${accent.bgTop} 0%, rgba(6,11,22,0.95) 75%)`,
            }}
          />
        )}

        {/* Top header inside card */}
        <div className="relative z-10 flex flex-col justify-between h-full px-2.5 pt-3 pb-2">
          <div className="flex items-start gap-1.5">
            {(() => {
              const channelLetter = CHANNEL_LETTERS[channel.id] || '';
              const isDefaultEmpty =
                channel.presetName === 'Vazio' && (!channel.name.trim() || channel.name.trim() === channelLetter);
              const topDisplayName = isDefaultEmpty ? 'Vazio' : channel.name;
              const canOpenList = effectivePower && availableTimbres.length > 0;
              const showStepArrows = availableTimbres.length > 0 || midiLearnActive;

              return (
                <div className={`min-w-0 flex-1 select-none ${!effectivePower ? 'opacity-60' : ''}`}>
                  {canOpenList ? (
                    <button
                      ref={nameBtnRef}
                      type="button"
                      onClick={() => setIsTimbreMenuOpen((v) => !v)}
                      className="group w-full flex items-center gap-1 text-left leading-tight pb-0.5 cursor-pointer rounded focus:outline-none"
                      title={`${topDisplayName} — clique para escolher entre ${availableTimbres.length} ${
                        availableTimbres.length === 1 ? 'timbre carregado' : 'timbres carregados'
                      }`}
                    >
                      <span
                        className={`truncate text-[13.5px] font-semibold tracking-wide group-hover:underline decoration-white/50 ${
                          isDefaultEmpty ? 'text-slate-300' : 'text-white'
                        }`}
                        style={{
                          textShadow: '0 1px 4px rgba(0,0,0,0.9)',
                        }}
                      >
                        {topDisplayName}
                      </span>
                      <ChevronDown
                        className={`w-3 h-3 shrink-0 text-white/70 transition-transform ${
                          isTimbreMenuOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  ) : (
                    <div
                      className={`w-full leading-tight truncate text-[13.5px] font-semibold tracking-wide pb-0.5 ${
                        isDefaultEmpty ? 'text-slate-400' : 'text-white'
                      }`}
                      style={{
                        textShadow: '0 1px 4px rgba(0,0,0,0.9)',
                      }}
                      title={topDisplayName}
                    >
                      {topDisplayName}
                    </div>
                  )}

                  {channel.presetName !== 'Vazio' && (
                    <div className="text-[11px] font-medium text-slate-300/90 leading-snug truncate drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
                      {channel.presetName}
                    </div>
                  )}

                  {showStepArrows && (
                    <div className="flex flex-col items-start gap-[2px] mt-1 -ml-1.5">
                      <MidiMappable
                        controlId={`ch:${channel.id}:timbrePrev`}
                        label={`${channelLetter || channel.id} · Timbre Anterior`}
                        kind="trigger"
                        badgeClassName="-top-1 -right-4"
                      >
                        <button
                          type="button"
                          disabled={(!effectivePower || availableTimbres.length === 0) && !midiLearnActive}
                          onClick={() => {
                            if (!effectivePower || availableTimbres.length === 0) return;
                            onStepTimbre?.(channel.id, -1);
                          }}
                          className="timbre-step-btn h-[14px] w-[18px] rounded-[4px] flex items-center justify-center bg-black/45 hover:bg-black/75 border border-white/20 text-white/85 hover:text-white transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                          title="Timbre anterior da pasta"
                        >
                          <ChevronUp className="w-2.5 h-2.5 stroke-[1.9]" />
                        </button>
                      </MidiMappable>

                      <MidiMappable
                        controlId={`ch:${channel.id}:timbreNext`}
                        label={`${channelLetter || channel.id} · Próximo Timbre`}
                        kind="trigger"
                        badgeClassName="-bottom-1 -right-4"
                      >
                        <button
                          type="button"
                          disabled={(!effectivePower || availableTimbres.length === 0) && !midiLearnActive}
                          onClick={() => {
                            if (!effectivePower || availableTimbres.length === 0) return;
                            onStepTimbre?.(channel.id, 1);
                          }}
                          className="timbre-step-btn h-[14px] w-[18px] rounded-[4px] flex items-center justify-center bg-black/45 hover:bg-black/75 border border-white/20 text-white/85 hover:text-white transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                          title="Próximo timbre da pasta"
                        >
                          <ChevronDown className="w-2.5 h-2.5 stroke-[1.9]" />
                        </button>
                      </MidiMappable>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Bottom row: Channel Letter (left) + '+' & ON/OFF buttons (right) */}
          <div className="flex items-end justify-between gap-1.5">
            {CHANNEL_LETTERS[channel.id] ? (
              <div className="flex flex-col items-start leading-none pointer-events-none select-none pl-0.5">
                <span
                  className="text-[22px] font-extrabold tracking-[0.06em] uppercase leading-none text-white"
                  style={{
                    textShadow: `0 0 14px ${accent.glow}, 0 2px 6px rgba(0,0,0,0.95)`,
                  }}
                >
                  {CHANNEL_LETTERS[channel.id]}
                </span>
                <span
                  aria-hidden="true"
                  className="w-5 h-[1.5px] rounded-full mt-1 opacity-85"
                  style={{
                    background: `linear-gradient(90deg, ${accent.primary}, transparent)`,
                    boxShadow: `0 0 8px ${accent.glow}`,
                  }}
                />
              </div>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!effectivePower}
                onClick={() => {
                  if (!effectivePower) return;
                  onOpenTimbrePicker(channel.id);
                }}
                className={`flex items-center justify-center w-[24px] h-[24px] rounded-md border backdrop-blur-sm transition-all shrink-0 ${
                  effectivePower
                    ? 'bg-black/60 hover:bg-black/80 border-white/20 hover:border-white/40 text-white cursor-pointer'
                    : 'bg-black/40 border-white/10 text-slate-500 opacity-50 cursor-not-allowed pointer-events-none'
                }`}
                title={effectivePower ? 'Carregar timbre por categoria' : 'Canal desabilitado'}
              >
                <Plus className="w-3.5 h-3.5" style={{ color: effectivePower ? accent.text : '#64748b' }} />
              </button>

              {/* ON/OFF toggle — locked when Master is muted */}
              <MidiMappable
                controlId={`ch:${channel.id}:power`}
                label={`${CHANNEL_LETTERS[channel.id] || channel.id} · ON/OFF`}
                kind="toggle"
                className="flex items-center"
                badgeClassName="-top-2.5 -left-1"
              >
                <button
                  type="button"
                  disabled={masterMuted && !midiLearnActive}
                  onClick={() => {
                    if (masterMuted) return;
                    onUpdate({ ...channel, power: !channel.power });
                  }}
                  className={`relative z-30 w-[34px] h-[24px] flex items-center justify-center rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 ${
                    masterMuted
                      ? 'bg-black/60 text-slate-500 border-white/15 cursor-not-allowed opacity-60 pointer-events-none'
                      : channel.power
                      ? 'text-slate-950 border-white/55 shadow-[0_0_10px_rgba(255,255,255,0.2)] cursor-pointer'
                      : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45 cursor-pointer'
                  }`}
                  style={effectivePower ? { backgroundColor: accent.primary } : undefined}
                  title={
                    masterMuted
                      ? 'Desmutar Master para habilitar canais'
                      : channel.power
                      ? 'Canal ligado (clique para desligar)'
                      : 'Canal desligado (clique para ligar)'
                  }
                >
                  {effectivePower ? 'ON' : 'OFF'}
                </button>
              </MidiMappable>
            </div>
          </div>
        </div>

        <div
          aria-hidden="true"
          className="absolute bottom-0 left-0 right-0 h-px"
          style={{ backgroundColor: accent.border, opacity: 0.45 }}
        />
      </div>

      {/* M | S | FX Button Row + D (Dobrar Oitava) directly below S */}
      <div
        className={`grid grid-cols-3 gap-x-1.5 gap-y-1.5 px-2.5 pt-2.5 pb-1.5 shrink-0 ${
          !effectivePower ? `${!midiLearnActive ? 'pointer-events-none ' : ''}opacity-45` : ''
        }`}
      >
        <MidiMappable
          controlId={`ch:${channel.id}:mute`}
          label={`${CHANNEL_LETTERS[channel.id] || channel.id} · Mute`}
          kind="toggle"
          badgeClassName="-top-2 -right-1"
        >
          <button
            type="button"
            disabled={!effectivePower && !midiLearnActive}
            onClick={() => {
              if (!effectivePower) return;
              onUpdate({ ...channel, mute: !channel.mute });
            }}
            className={`w-full h-[28px] rounded-[7px] text-[11px] font-semibold border transition-all ${
              channel.mute
                ? 'bg-red-500/85 text-white border-red-300/80 shadow-[0_0_12px_rgba(239,68,68,0.5)]'
                : 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 border-white/[0.09]'
            }`}
            title="Mute"
          >
            M
          </button>
        </MidiMappable>

        <MidiMappable
          controlId={`ch:${channel.id}:solo`}
          label={`${CHANNEL_LETTERS[channel.id] || channel.id} · Solo`}
          kind="toggle"
          badgeClassName="-top-2 -right-1"
        >
          <button
            type="button"
            disabled={!effectivePower && !midiLearnActive}
            onClick={() => {
              if (!effectivePower) return;
              onUpdate({ ...channel, solo: !channel.solo });
            }}
            className={`relative w-full h-[28px] rounded-[7px] text-[11px] font-semibold border transition-all ${
              channel.solo
                ? 'text-slate-950 border-white/60 shadow-[0_0_12px_rgba(255,255,255,0.35)]'
                : 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 border-white/[0.09]'
            }`}
            style={channel.solo && effectivePower ? { backgroundColor: accent.primary } : undefined}
            title="Solo"
          >
            S
          </button>
        </MidiMappable>

        <button
          type="button"
          disabled={!effectivePower}
          onClick={() => {
            if (!effectivePower) return;
            onSelectFx(channel.id);
          }}
          className={`relative h-[28px] rounded-[7px] text-[10.5px] font-semibold tracking-wider flex items-center justify-center border transition-all ${
            isFxSelected && effectivePower
              ? 'text-white border-white/40'
              : channel.vst3Enabled && effectivePower
              ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border-emerald-400/55'
              : 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 border-white/[0.09]'
          }`}
          style={
            isFxSelected && effectivePower
              ? {
                  backgroundColor: `${accent.secondary}cc`,
                  boxShadow: `0 0 12px ${accent.glow}`,
                }
              : undefined
          }
          title={
            channel.vst3Enabled
              ? 'Abrir Layer FX & Editor (Effect VST3 ativo neste canal)'
              : 'Abrir Layer FX & Editor'
          }
        >
          FX
          {channel.vst3Enabled && effectivePower && (
            <span
              aria-hidden="true"
              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.95)]"
            />
          )}
        </button>

        {/* Row 2: D (Dobrar Oitava) below S + stacked arrows & octave readout next to D */}
        {(() => {
          const octShift =
            typeof channel.plusOctaveShift === 'number' && channel.plusOctaveShift !== 0
              ? channel.plusOctaveShift
              : 1;
          const decShift = octShift === 1 ? -1 : Math.max(-3, octShift - 1);
          const incShift = octShift === -1 ? 1 : Math.min(3, octShift + 1);
          const octLabel = octShift > 0 ? `+${octShift}` : `${octShift}`;
          const isDobrarActive = Boolean(channel.plusOctave) && effectivePower;

          return (
            <>
              <div aria-hidden="true" />
              <MidiMappable
                controlId={`ch:${channel.id}:plusOctave`}
                label={`${CHANNEL_LETTERS[channel.id] || channel.id} · Dobrar Oitava`}
                kind="toggle"
                badgeClassName="-top-2 -right-1"
              >
                <button
                  type="button"
                  disabled={!effectivePower && !midiLearnActive}
                  onClick={() => {
                    if (!effectivePower) return;
                    onUpdate({
                      ...channel,
                      plusOctave: !channel.plusOctave,
                      plusOctaveShift: octShift,
                    });
                  }}
                  className={`relative w-full h-[26px] rounded-[7px] text-[10.5px] font-semibold border transition-all ${
                    isDobrarActive
                      ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border-emerald-400/55'
                      : 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 border-white/[0.09]'
                  }`}
                  title={
                    isDobrarActive
                      ? `Dobrar Oitava ativo (${octLabel} oitava somada à nota original)`
                      : 'Dobrar Oitava (clique para somar uma oitava acima ou abaixo)'
                  }
                >
                  D
                  {isDobrarActive && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.95)] ring-1 ring-black/30"
                    />
                  )}
                </button>
              </MidiMappable>

              {/* Stacked arrows matching timbre switcher + single active octave legend */}
              <div className="flex items-center justify-start gap-1 h-[26px]">
                <div className="flex flex-col items-center justify-center gap-[2px]">
                  <button
                    type="button"
                    disabled={!effectivePower || octShift >= 3}
                    onClick={() => {
                      if (!effectivePower) return;
                      onUpdate({ ...channel, plusOctaveShift: incShift });
                    }}
                    className="timbre-step-btn h-[12px] w-[16px] rounded-[4px] flex items-center justify-center bg-black/45 hover:bg-black/75 border border-white/20 text-white/85 hover:text-white transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    title="Aumentar 1 oitava somada"
                    aria-label="Aumentar 1 oitava somada"
                  >
                    <ChevronUp className="w-2.5 h-2.5 stroke-[1.9]" />
                  </button>
                  <button
                    type="button"
                    disabled={!effectivePower || octShift <= -3}
                    onClick={() => {
                      if (!effectivePower) return;
                      onUpdate({ ...channel, plusOctaveShift: decShift });
                    }}
                    className="timbre-step-btn h-[12px] w-[16px] rounded-[4px] flex items-center justify-center bg-black/45 hover:bg-black/75 border border-white/20 text-white/85 hover:text-white transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    title="Diminuir 1 oitava somada"
                    aria-label="Diminuir 1 oitava somada"
                  >
                    <ChevronDown className="w-2.5 h-2.5 stroke-[1.9]" />
                  </button>
                </div>

                <span
                  onClick={() => {
                    if (!effectivePower) return;
                    onUpdate({ ...channel, plusOctaveShift: 1 });
                  }}
                  className={`octave-layer-readout text-[10.5px] font-mono font-bold tabular-nums leading-none select-none cursor-pointer ${
                    isDobrarActive ? 'text-emerald-300' : 'text-slate-300'
                  }`}
                  title={`Oitava selecionada: ${octLabel} (clique para voltar a +1)`}
                >
                  {octLabel}
                </span>
              </div>
            </>
          );
        })()}
      </div>

      {/* Main Vertical Fader + dB Scale + Real Dual Stereo Meter */}
      <div
        className={`flex-1 min-h-[120px] flex items-stretch justify-between px-3 pt-2.5 pb-0.5 gap-1 ${
          !effectivePower ? `${!midiLearnActive ? 'pointer-events-none ' : ''}opacity-55` : ''
        }`}
      >
        {/* Interactive Glowing Vertical Fader */}
        <MidiMappable
          controlId={`ch:${channel.id}:volume`}
          label={`${CHANNEL_LETTERS[channel.id] || channel.id} · Volume`}
          kind="continuous"
          className="flex flex-col items-center justify-center flex-1 py-1"
          badgeClassName="top-0 left-1/2 -translate-x-1/2"
        >
          <div
            ref={faderTrackRef}
            onPointerDown={handleFaderPointerDown}
            onPointerMove={handleFaderPointerMove}
            onPointerUp={handleFaderPointerUp}
            onPointerCancel={handleFaderPointerUp}
            onDoubleClick={() => {
              if (!effectivePower) return;
              onUpdate({ ...channel, volume: 0.75 });
            }}
            onWheel={(e) => {
              if (!effectivePower) return;
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.03 : -0.03;
              onUpdate({
                ...channel,
                volume: Number(Math.max(0, Math.min(1, channel.volume + delta)).toFixed(3)),
              });
            }}
            className={`relative w-8 h-full min-h-[110px] flex items-center justify-center touch-none ${
              effectivePower ? 'cursor-ns-resize' : 'cursor-not-allowed'
            }`}
            title={effectivePower ? 'Arraste para ajustar volume (duplo clique para resetar)' : 'Canal desabilitado'}
          >
            <div className="relative w-[6px] h-full rounded-full bg-[#03060d] border border-white/[0.12] shadow-[inset_0_2px_6px_rgba(0,0,0,0.9)] overflow-hidden">
              <div
                className="absolute bottom-0 left-0 right-0 rounded-full"
                style={{
                  height:
                    channel.volume <= 0.005
                      ? '0px'
                      : `calc(${channel.volume} * (100% - 38px) + 19px)`,
                  background: `linear-gradient(180deg, #e0f7ff 0%, ${accent.primary} 22%, ${accent.secondary} 100%)`,
                  boxShadow: `0 0 12px ${accent.glow}`,
                }}
              />
            </div>

            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 w-[8px] rounded-full opacity-55 blur-[5px]"
              style={{
                height:
                  channel.volume <= 0.005
                    ? '0px'
                    : `calc(${channel.volume} * (100% - 38px) + 19px)`,
                backgroundColor: accent.primary,
              }}
            />

            <div
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[26px] h-[38px] rounded-[6px] flex items-center justify-center"
              style={{
                bottom: `calc(${channel.volume} * (100% - 38px))`,
                background: accent.capGradient,
                boxShadow: `0 6px 14px rgba(0,0,0,0.72), 0 0 16px ${accent.glow}, inset 0 1px 0 rgba(255,255,255,0.55), inset 0 -2px 3px rgba(0,0,0,0.35)`,
                border: '1px solid rgba(255,255,255,0.35)',
              }}
            >
              <span
                aria-hidden="true"
                className="absolute top-0.5 left-1 right-1 h-[12px] rounded-sm bg-gradient-to-b from-white/40 to-transparent"
              />
              <span className="relative z-10 w-[20px] h-[2px] rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]" />
            </div>
          </div>
        </MidiMappable>

        {/* Vertical dB Scale Column */}
        <div className="flex flex-col justify-between py-2 text-[9.5px] font-mono tabular-nums text-slate-400/90 text-right w-6 select-none leading-none">
          <span>0</span>
          <span>-6</span>
          <span>-12</span>
          <span>-24</span>
          <span>-48</span>
          <span>-∞</span>
        </div>

        {/* Recessed Glass Dual Stereo Peak Meter */}
        <div className="flex flex-col items-center justify-center py-1 pl-1">
          <div className="relative w-[22px] h-full min-h-[110px] rounded-[6px] bg-[#03060d]/90 border border-white/[0.11] p-[3px] flex items-end justify-between gap-[2px] shadow-[inset_0_2px_8px_rgba(0,0,0,0.9)]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[5px] opacity-20"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(180deg, transparent, transparent 5px, rgba(0,0,0,0.9) 5px, rgba(0,0,0,0.9) 6px)',
              }}
            />

            <div
              ref={meterLRef}
              className="relative flex-1 rounded-[2px]"
              style={{
                height: '0%',
                background: `linear-gradient(180deg, ${accent.text} 0%, ${accent.primary} 42%, ${accent.secondary} 100%)`,
                boxShadow: 'none',
              }}
            />

            <div
              ref={meterRRef}
              className="relative flex-1 rounded-[2px]"
              style={{
                height: '0%',
                background: `linear-gradient(180deg, ${accent.text} 0%, ${accent.primary} 42%, ${accent.secondary} 100%)`,
                boxShadow: 'none',
              }}
            />
          </div>
        </div>
      </div>

      {/* Right-aligned dB numeric readout */}
      <div className="px-3.5 pt-0.5 pb-1 text-right font-mono tabular-nums text-[10.5px] font-medium text-slate-300/90 shrink-0">
        {dbValue}
      </div>

      {/* Rotary Knob (fixed left) + FX Type & Percentage (fixed-width right column for CUT/OFF) */}
      <div
        className={`grid grid-cols-[44px_66px] items-center justify-center gap-2 px-2 pt-0.5 pb-2 shrink-0 ${
          !effectivePower ? `${!midiLearnActive ? 'pointer-events-none ' : ''}opacity-45` : ''
        }`}
      >
        <MidiMappable
          controlId={`ch:${channel.id}:knob`}
          label={`${CHANNEL_LETTERS[channel.id] || channel.id} · Knob (${KNOB_LABELS[knobTarget]})`}
          kind="continuous"
          className="w-[44px] h-[44px] shrink-0"
          badgeClassName="-top-2 -left-1"
        >
          <div
            onPointerDown={handleKnobPointerDown}
            onPointerMove={handleKnobPointerMove}
            onPointerUp={handleKnobPointerUp}
            onPointerCancel={handleKnobPointerUp}
            onDoubleClick={() => {
              if (!effectivePower) return;
              applyKnobNormValue(knobTarget, knobTarget === 'cutoff' ? 1 : 0);
            }}
            onWheel={(e) => {
              if (!effectivePower) return;
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.04 : -0.04;
              applyKnobNormValue(knobTarget, knobNorm + delta);
            }}
            className={`relative w-[44px] h-[44px] shrink-0 touch-none flex items-center justify-center ${
              effectivePower ? 'cursor-ns-resize' : 'cursor-not-allowed'
            }`}
            title={
              effectivePower
                ? `Arraste para ajustar ${KNOB_LABELS[knobTarget]} (duplo clique para resetar)`
                : 'Canal desabilitado'
            }
          >
            <svg viewBox="0 0 56 56" className="w-full h-full overflow-visible">
              <defs>
                <linearGradient id={`knobBody-${channel.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1e293b" />
                  <stop offset="100%" stopColor="#050911" />
                </linearGradient>
                <filter id={`arcGlow-${channel.id}`} x="-35%" y="-35%" width="170%" height="170%">
                  <feGaussianBlur stdDeviation="2.1" result="b" />
                  <feMerge>
                    <feMergeNode in="b" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* Full base outer ring track */}
              <path
                d={describeArc(-135, 135)}
                fill="none"
                stroke="rgba(255,255,255,0.1)"
                strokeWidth="2.8"
                strokeLinecap="round"
              />

              {/* Active progress arc */}
              {knobNorm > 0.01 && (
                <path
                  d={describeArc(startDeg, endDeg)}
                  fill="none"
                  stroke={accent.primary}
                  strokeWidth="3"
                  strokeLinecap="round"
                  filter={`url(#arcGlow-${channel.id})`}
                />
              )}

              {/* Inner dark metallic dial core */}
              <circle
                cx={cx}
                cy={cy}
                r="18"
                fill={`url(#knobBody-${channel.id})`}
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="1"
              />

              <circle
                cx={cx}
                cy={cy}
                r="15.5"
                fill="none"
                stroke="rgba(255,255,255,0.05)"
                strokeWidth="1"
              />

              {/* Pointer indicator line */}
              <line
                x1={cx + 5 * Math.cos(toRad(endDeg))}
                y1={cy + 5 * Math.sin(toRad(endDeg))}
                x2={pointerEnd.x}
                y2={pointerEnd.y}
                stroke="#ffffff"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </MidiMappable>

        {/* Fixed-width FX label + percentage/Hz column (sized for CUT/OFF, MAGIC 1/2 & 12.0kHz with zero shift) */}
        <div className="w-[68px] flex flex-col items-center justify-center leading-tight">
          <MidiMappable
            controlId={`ch:${channel.id}:knobTarget`}
            label={`${CHANNEL_LETTERS[channel.id] || channel.id} · Trocar Knob`}
            kind="trigger"
            className="w-full"
            badgeClassName="-top-2 -right-1"
          >
            <button
              type="button"
              disabled={!effectivePower && !midiLearnActive}
              onClick={handleCycleKnobTarget}
              className="w-full text-center px-1.5 py-[3px] rounded-md text-[9.5px] font-semibold tracking-[0.05em] text-slate-100 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.18] hover:border-white/[0.34] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
              title={
                effectivePower
                  ? 'Clique para alternar entre Reverb, Delay, Compressor, Cut/Off, Magic 1 (Pulse) e Magic 2 (Speed/Arp)'
                  : 'Canal desabilitado'
              }
            >
              {KNOB_LABELS[knobTarget]}
            </button>
          </MidiMappable>
          <span
            className="w-full text-center text-[11px] font-semibold font-mono tabular-nums mt-1 whitespace-nowrap"
            style={{ color: knobNorm > 0 ? accent.text : '#94a3b8' }}
          >
            {knobDisplayValue}
          </span>
        </div>
      </div>

      {/* Key Split Map Buttons (De / Inicial & Até / Final) below the knob */}
      <div
        className={`grid grid-cols-2 gap-1.5 px-2.5 pb-3 shrink-0 ${
          !effectivePower ? 'pointer-events-none opacity-45' : ''
        }`}
      >
        <button
          type="button"
          disabled={!effectivePower}
          onClick={() => {
            if (!effectivePower) return;
            onToggleSplitListen?.(channel.id, 'lo');
          }}
          className={`h-[28px] px-1.5 rounded-[7px] border flex items-center justify-center gap-1 text-[10px] font-mono tabular-nums transition-all whitespace-nowrap ${
            listeningSplitBound === 'lo'
              ? 'text-slate-950 font-bold border-white/80 animate-pulse'
              : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border-white/[0.1]'
          } ${effectivePower ? 'cursor-pointer' : 'cursor-not-allowed'}`}
          style={
            listeningSplitBound === 'lo'
              ? { backgroundColor: accent.primary, boxShadow: `0 0 12px ${accent.glow}` }
              : undefined
          }
          title={
            effectivePower
              ? 'Clique e pressione a tecla inicial do controlador para definir o início do split'
              : 'Canal desabilitado'
          }
        >
          {listeningSplitBound === 'lo' ? (
            <span>TECLA...</span>
          ) : (
            <>
              <span className="text-[8.5px] opacity-65 font-sans font-semibold">DE</span>
              <span className="font-bold">{channel.splitLo}</span>
            </>
          )}
        </button>

        <button
          type="button"
          disabled={!effectivePower}
          onClick={() => {
            if (!effectivePower) return;
            onToggleSplitListen?.(channel.id, 'hi');
          }}
          className={`h-[28px] px-1.5 rounded-[7px] border flex items-center justify-center gap-1 text-[10px] font-mono tabular-nums transition-all whitespace-nowrap ${
            listeningSplitBound === 'hi'
              ? 'text-slate-950 font-bold border-white/80 animate-pulse'
              : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border-white/[0.1]'
          } ${effectivePower ? 'cursor-pointer' : 'cursor-not-allowed'}`}
          style={
            listeningSplitBound === 'hi'
              ? { backgroundColor: accent.primary, boxShadow: `0 0 12px ${accent.glow}` }
              : undefined
          }
          title={
            effectivePower
              ? 'Clique e pressione a tecla final do controlador para definir o fim do split'
              : 'Canal desabilitado'
          }
        >
          {listeningSplitBound === 'hi' ? (
            <span>TECLA...</span>
          ) : (
            <>
              <span className="text-[8.5px] opacity-65 font-sans font-semibold">ATÉ</span>
              <span className="font-bold">{channel.splitHi}</span>
            </>
          )}
        </button>
      </div>

      {/* Quick Timbre List Portal (shows up to 10 items, scrollbar if > 10) */}
      {isTimbreMenuOpen &&
        availableTimbres.length > 0 &&
        createPortal(
          <div
            ref={dropdownRef}
            data-theme-surface="timbre-dropdown"
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
              zIndex: 80,
            }}
            className="rounded-xl bg-[#071122]/95 border border-white/[0.16] shadow-[0_16px_42px_rgba(0,0,0,0.8)] backdrop-blur-xl overflow-hidden select-none"
          >
            <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-white/[0.08] bg-[#040914]/90 text-[10px] font-mono text-slate-400">
              <span>TIMBRES DA PASTA</span>
              <span className="text-cyan-300 font-bold">{availableTimbres.length}</span>
            </div>
            <div className="max-h-[280px] overflow-y-auto fluid-scroll py-1">
              {availableTimbres.map((entry) => {
                const isSelected =
                  (channel.engineParams.timbreId && entry.id === channel.engineParams.timbreId) ||
                  (channel.engineParams.sampleFile && entry.fileName === channel.engineParams.sampleFile);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      onSelectTimbre?.(channel.id, entry);
                      setIsTimbreMenuOpen(false);
                    }}
                    className={`w-full h-[28px] px-2.5 flex items-center justify-between gap-2 text-left text-[11.5px] transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-cyan-500/20 text-white font-semibold'
                        : 'text-slate-200 hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    <span className="truncate">{entry.name}</span>
                    {isSelected && (
                      <Check
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: accent.primary }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
