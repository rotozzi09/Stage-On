import React, { useRef, useEffect, useState } from 'react';
import { Plus, X, Play, Square, FolderOpen, Trash2 } from 'lucide-react';
import { ContinuousPadState, DrumPadState } from '../types';
import { audioEngine } from '../audioEngine';
import { FxKnob } from './FxKnob';
import { HardwareFaderCap } from './HardwareFaderCap';
import { MidiMappable, useMidiLearn } from '../MidiLearnContext';
import {
  computeFaderRatioFromClientY,
  FADER_CAP_HALF_PX,
  FADER_CAP_HEIGHT_PX,
  formatFaderDb,
  linearPeakToMeterRatio,
} from '../utils/volumeScale';
import { subscribeMeterTick } from '../utils/meterLoop';

interface ContinuousPadStripProps {
  pads: ContinuousPadState;
  drumPads: DrumPadState;
  masterMuted?: boolean;
  lastDrumHit?: { index: number; ts: number } | null;
  onUpdate: (updated: ContinuousPadState) => void;
  onUpdateDrumPads: (updated: DrumPadState) => void;
  onClose?: () => void;
}

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const NOTE_FREQUENCIES: Record<string, number> = {
  C: 130.81,
  'C#': 138.59,
  D: 146.83,
  'D#': 155.56,
  E: 164.81,
  F: 174.61,
  'F#': 185.0,
  G: 196.0,
  'G#': 207.65,
  A: 220.0,
  'A#': 233.08,
  B: 246.94,
};

const PAD_ACCENT = {
  primary: '#06d6f0',
  secondary: '#0891b2',
  glow: 'rgba(6, 214, 240, 0.55)',
  capGradient: 'linear-gradient(180deg, #a5f3fc 0%, #06d6f0 48%, #0e7490 100%)',
  text: '#67e8f9',
};

const DRUM_ACCENT = {
  primary: '#f59e0b',
  secondary: '#b45309',
  glow: 'rgba(245, 158, 11, 0.55)',
  capGradient: 'linear-gradient(180deg, #fde68a 0%, #f59e0b 48%, #b45309 100%)',
  text: '#fcd34d',
};

const DRUM_PAD_COLORS: Array<[number, number, number]> = [
  [239, 68, 68],   // 01 Vermelho
  [249, 115, 22],  // 02 Laranja
  [245, 158, 11],  // 03 Âmbar
  [250, 204, 21],  // 04 Amarelo
  [132, 204, 22],  // 05 Lima
  [22, 163, 74],   // 06 Verde
  [45, 212, 191],  // 07 Turquesa
  [6, 182, 212],   // 08 Ciano
  [56, 189, 248],  // 09 Azul Celeste
  [37, 99, 235],   // 10 Azul Royal
  [99, 102, 241],  // 11 Índigo
  [139, 92, 246],  // 12 Violeta
  [168, 85, 247],  // 13 Roxo
  [232, 121, 249], // 14 Magenta
  [236, 72, 153],  // 15 Pink
  [244, 63, 94],   // 16 Framboesa
];

export const ContinuousPadStrip: React.FC<ContinuousPadStripProps> = ({
  pads,
  drumPads,
  masterMuted = false,
  lastDrumHit = null,
  onUpdate,
  onUpdateDrumPads,
  onClose,
}) => {
  const { midiLearnActive } = useMidiLearn();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const drumSingleInputRef = useRef<HTMLInputElement>(null);
  const drumBatchInputRef = useRef<HTMLInputElement>(null);
  const pendingDrumPadIndexRef = useRef<number>(0);

  // Continuous Pad Fader & Meter refs
  const faderTrackRef = useRef<HTMLDivElement>(null);
  const faderFillRef = useRef<HTMLDivElement>(null);
  const faderGlowRef = useRef<HTMLDivElement>(null);
  const faderCapRef = useRef<HTMLDivElement>(null);
  const dbReadoutRef = useRef<HTMLDivElement>(null);
  const meterLRef = useRef<HTMLDivElement>(null);
  const meterRRef = useRef<HTMLDivElement>(null);
  const draggingFaderRef = useRef(false);

  // Drum Pad Fader & Meter refs
  const drumFaderTrackRef = useRef<HTMLDivElement>(null);
  const drumFaderFillRef = useRef<HTMLDivElement>(null);
  const drumFaderGlowRef = useRef<HTMLDivElement>(null);
  const drumFaderCapRef = useRef<HTMLDivElement>(null);
  const drumDbReadoutRef = useRef<HTMLDivElement>(null);
  const drumMeterLRef = useRef<HTMLDivElement>(null);
  const drumMeterRRef = useRef<HTMLDivElement>(null);
  const draggingDrumFaderRef = useRef(false);

  const [flashingDrumPads, setFlashingDrumPads] = useState<Record<number, number>>({});

  const padVolume = typeof pads.volume === 'number' ? pads.volume : 0.72;
  const padOctave = typeof pads.octave === 'number' ? pads.octave : 0;
  const drumVolume = typeof drumPads.volume === 'number' ? drumPads.volume : 0.80;
  const livePadVolumeRef = useRef(padVolume);
  livePadVolumeRef.current = padVolume;
  const liveDrumVolumeRef = useRef(drumVolume);
  liveDrumVolumeRef.current = drumVolume;

  const flashDrumPad = (index: number) => {
    const token = Date.now() + Math.random();
    setFlashingDrumPads((prev) => ({ ...prev, [index]: token }));
    setTimeout(() => {
      setFlashingDrumPads((prev) => {
        if (prev[index] !== token) return prev;
        const next = { ...prev };
        delete next[index];
        return next;
      });
    }, 150);
  };

  useEffect(() => {
    if (lastDrumHit) {
      flashDrumPad(lastDrumHit.index);
    }
  }, [lastDrumHit]);

  const syncAudioPad = (next: ContinuousPadState) => {
    const freqs = next.activeNotes.map((n) => NOTE_FREQUENCIES[n] || 130.81);
    const nextVol = typeof next.volume === 'number' ? next.volume : 0.72;
    audioEngine.setContinuousPad(
      next.enabled && next.activeNotes.length > 0,
      next.activeNotes,
      freqs,
      next.level,
      next.cutoff,
      next.plusFifth,
      next.plusOctave,
      nextVol,
      next.octave ?? 0
    );
  };

  // Real-time stereo peak meters for Continuous Pad & Drum Pad outputs
  useEffect(() => {
    let displayL = 0;
    let displayR = 0;
    let drumDispL = 0;
    let drumDispR = 0;
    let lastPctL = -1;
    let lastPctR = -1;
    let lastDrumPctL = -1;
    let lastDrumPctR = -1;

    return subscribeMeterTick(() => {
      const levels = pads.enabled && !masterMuted ? audioEngine.getPadLevels() : { l: 0, r: 0 };
      displayL = levels.l > displayL ? levels.l : displayL * 0.84;
      displayR = levels.r > displayR ? levels.r : displayR * 0.84;
      if (displayL < 0.005) displayL = 0;
      if (displayR < 0.005) displayR = 0;

      const pctL = Math.round(linearPeakToMeterRatio(displayL) * 200) / 2;
      if (meterLRef.current && pctL !== lastPctL) {
        lastPctL = pctL;
        meterLRef.current.style.transform = `scaleY(${(pctL / 100).toFixed(3)})`;
      }

      const pctR = Math.round(linearPeakToMeterRatio(displayR) * 200) / 2;
      if (meterRRef.current && pctR !== lastPctR) {
        lastPctR = pctR;
        meterRRef.current.style.transform = `scaleY(${(pctR / 100).toFixed(3)})`;
      }

      const dLevels = !masterMuted ? audioEngine.getDrumLevels() : { l: 0, r: 0 };
      drumDispL = dLevels.l > drumDispL ? dLevels.l : drumDispL * 0.82;
      drumDispR = dLevels.r > drumDispR ? dLevels.r : drumDispR * 0.82;
      if (drumDispL < 0.005) drumDispL = 0;
      if (drumDispR < 0.005) drumDispR = 0;

      const dPctL = Math.round(linearPeakToMeterRatio(drumDispL) * 200) / 2;
      if (drumMeterLRef.current && dPctL !== lastDrumPctL) {
        lastDrumPctL = dPctL;
        drumMeterLRef.current.style.transform = `scaleY(${(dPctL / 100).toFixed(3)})`;
      }

      const dPctR = Math.round(linearPeakToMeterRatio(drumDispR) * 200) / 2;
      if (drumMeterRRef.current && dPctR !== lastDrumPctR) {
        lastDrumPctR = dPctR;
        drumMeterRRef.current.style.transform = `scaleY(${(dPctR / 100).toFixed(3)})`;
      }

      return displayL > 0 || displayR > 0 || drumDispL > 0 || drumDispR > 0;
    });
  }, [pads.enabled, masterMuted]);

  const handleToggleNote = (note: string) => {
    const newNotes = pads.activeNotes.includes(note) ? [] : [note];

    const next = { ...pads, activeNotes: newNotes };
    syncAudioPad(next);
    onUpdate(next);
  };

  const handleToggleEnabled = () => {
    const enabling = !pads.enabled;
    const next: ContinuousPadState = {
      ...pads,
      enabled: enabling,
      level: enabling && pads.level <= 0 ? 0.72 : pads.level,
      volume: padVolume,
    };
    syncAudioPad(next);
    onUpdate(next);
  };

  const stripFileExt = (fileName: string) => {
    const ext = fileName.split('.').pop()?.toLowerCase() || '';
    return ext ? fileName.slice(0, -(ext.length + 1)) : fileName;
  };

  const applyLoadedPadSample = (fileName: string) => {
    const cleanName = stripFileExt(fileName);
    const next: ContinuousPadState = {
      ...pads,
      sampleName: cleanName || fileName,
      sampleFileName: fileName,
      level: pads.level > 0 ? pads.level : 0.72,
      volume: padVolume,
    };
    syncAudioPad(next);
    onUpdate(next);
  };

  const handlePickPadSample = async () => {
    if (audioEngine.canUseNativePadPicker()) {
      const res = await audioEngine.pickContinuousPadFile();
      if (!res.cancelled && res.ok && res.fileName) {
        applyLoadedPadSample(res.fileName);
      }
      return;
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const ok = await audioEngine.loadPadFile(file);
    if (!ok) return;
    applyLoadedPadSample(file.name);
  };

  const handleClearSample = () => {
    audioEngine.clearPadBuffer();
    const next: ContinuousPadState = {
      ...pads,
      enabled: false,
      sampleName: undefined,
      sampleFileName: undefined,
      volume: padVolume,
    };
    syncAudioPad(next);
    onUpdate(next);
  };

  const applyPadFaderDom = (vol: number) => {
    const h = vol <= 0.005 ? '0px' : `calc(${vol} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`;
    if (faderFillRef.current) faderFillRef.current.style.height = h;
    if (faderGlowRef.current) faderGlowRef.current.style.height = h;
    if (faderCapRef.current) faderCapRef.current.style.bottom = `calc(${vol} * (100% - ${FADER_CAP_HEIGHT_PX}px))`;
    if (dbReadoutRef.current) dbReadoutRef.current.textContent = formatFaderDb(vol);
  };

  // Continuous Pad Fader handlers
  const updateVolumeFromClientY = (clientY: number) => {
    const el = faderTrackRef.current;
    if (!el) return;
    const clamped = computeFaderRatioFromClientY(el.getBoundingClientRect(), clientY);
    livePadVolumeRef.current = clamped;
    syncAudioPad({ ...pads, volume: clamped });
    applyPadFaderDom(clamped);
  };

  const handleFaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingFaderRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateVolumeFromClientY(e.clientY);
  };

  const handleFaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingFaderRef.current) return;
    updateVolumeFromClientY(e.clientY);
  };

  const handleFaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasDragging = draggingFaderRef.current;
    draggingFaderRef.current = false;
    if (wasDragging) {
      onUpdate({ ...pads, volume: livePadVolumeRef.current });
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const applyDrumFaderDom = (vol: number) => {
    const h = vol <= 0.005 ? '0px' : `calc(${vol} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`;
    if (drumFaderFillRef.current) drumFaderFillRef.current.style.height = h;
    if (drumFaderGlowRef.current) drumFaderGlowRef.current.style.height = h;
    if (drumFaderCapRef.current) drumFaderCapRef.current.style.bottom = `calc(${vol} * (100% - ${FADER_CAP_HEIGHT_PX}px))`;
    if (drumDbReadoutRef.current) drumDbReadoutRef.current.textContent = formatFaderDb(vol);
  };

  // Drum Pad Fader handlers
  const updateDrumVolumeFromClientY = (clientY: number) => {
    const el = drumFaderTrackRef.current;
    if (!el) return;
    const clamped = computeFaderRatioFromClientY(el.getBoundingClientRect(), clientY);
    liveDrumVolumeRef.current = clamped;
    audioEngine.setDrumVolume(clamped);
    applyDrumFaderDom(clamped);
  };

  const handleDrumFaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingDrumFaderRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateDrumVolumeFromClientY(e.clientY);
  };

  const handleDrumFaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingDrumFaderRef.current) return;
    updateDrumVolumeFromClientY(e.clientY);
  };

  const handleDrumFaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasDragging = draggingDrumFaderRef.current;
    draggingDrumFaderRef.current = false;
    if (wasDragging) {
      onUpdateDrumPads({ ...drumPads, volume: liveDrumVolumeRef.current });
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  // Drum Pad file loading & triggering
  const openDrumPadFilePicker = async (padIndex: number) => {
    if (audioEngine.canUseNativeDrumPicker()) {
      const res = await audioEngine.pickDrumPadFiles(padIndex, false);
      if (!res.cancelled && res.ok && res.files && res.files.length > 0) {
        const picked = res.files[0];
        onUpdateDrumPads({
          ...drumPads,
          pads: drumPads.pads.map((p) =>
            p.index === picked.index
              ? { ...p, name: picked.name || stripFileExt(picked.fileName), fileName: picked.fileName }
              : p
          ),
        });
      }
      return;
    }
    pendingDrumPadIndexRef.current = padIndex;
    if (drumSingleInputRef.current) {
      drumSingleInputRef.current.value = '';
      drumSingleInputRef.current.click();
    }
  };

  const handlePickDrumKit = async () => {
    if (audioEngine.canUseNativeDrumPicker()) {
      const res = await audioEngine.pickDrumPadFiles(0, true);
      if (!res.cancelled && res.ok && res.files && res.files.length > 0) {
        const nextPads = [...drumPads.pads];
        for (const picked of res.files) {
          if (picked.index >= 0 && picked.index < nextPads.length) {
            nextPads[picked.index] = {
              index: picked.index,
              name: picked.name || stripFileExt(picked.fileName),
              fileName: picked.fileName,
            };
          }
        }
        onUpdateDrumPads({ ...drumPads, pads: nextPads });
      }
      return;
    }
    if (drumBatchInputRef.current) {
      drumBatchInputRef.current.value = '';
      drumBatchInputRef.current.click();
    }
  };

  const handleDrumSingleSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const idx = pendingDrumPadIndexRef.current;
    const ok = await audioEngine.loadDrumPadFile(idx, file);
    if (!ok) return;

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const cleanName = ext ? file.name.slice(0, -(ext.length + 1)) : file.name;

    onUpdateDrumPads({
      ...drumPads,
      pads: drumPads.pads.map((p) =>
        p.index === idx ? { ...p, name: cleanName || file.name, fileName: file.name } : p
      ),
    });
  };

  const handleDrumBatchSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList)
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 16);
    e.target.value = '';

    const nextPads = [...drumPads.pads];
    await Promise.all(
      files.map(async (file, i) => {
        const ok = await audioEngine.loadDrumPadFile(i, file);
        if (!ok) return;
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const cleanName = ext ? file.name.slice(0, -(ext.length + 1)) : file.name;
        nextPads[i] = { index: i, name: cleanName || file.name, fileName: file.name };
      })
    );

    onUpdateDrumPads({ ...drumPads, pads: nextPads });
  };

  const handleClearSingleDrumPad = (padIndex: number) => {
    audioEngine.clearDrumPadBuffer(padIndex);
    onUpdateDrumPads({
      ...drumPads,
      pads: drumPads.pads.map((p) =>
        p.index === padIndex ? { index: padIndex, name: '', fileName: undefined } : p
      ),
    });
  };

  const handleClearAllDrumPads = () => {
    drumPads.pads.forEach((p) => audioEngine.clearDrumPadBuffer(p.index));
    onUpdateDrumPads({
      ...drumPads,
      pads: drumPads.pads.map((p) => ({ index: p.index, name: '', fileName: undefined })),
    });
  };

  const dbValue = formatFaderDb(padVolume);

  const drumDbValue = formatFaderDb(drumVolume);

  const PAD_CUT_MIN = 200;
  const PAD_CUT_MAX = 8000;
  const clampedCut = Math.max(PAD_CUT_MIN, Math.min(PAD_CUT_MAX, pads.cutoff));
  const cutoffNorm =
    Math.log(clampedCut / PAD_CUT_MIN) / Math.log(PAD_CUT_MAX / PAD_CUT_MIN);
  const normToPadCutoff = (n: number) =>
    Math.round(PAD_CUT_MIN * Math.pow(PAD_CUT_MAX / PAD_CUT_MIN, Math.max(0, Math.min(1, n))));

  const anyDrumLoaded = drumPads.pads.some((p) => Boolean(p.fileName));

  return (
    <div data-theme-surface="pads" className="flex flex-col w-[860px] max-w-[96vw] max-h-[86vh] bg-[#070f1e]/[0.97] border border-cyan-400/35 rounded-2xl overflow-hidden shadow-[0_24px_70px_rgba(0,0,0,0.85)] select-none">
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".wav,.aif,.aiff,.ogg,.flac,.mp3,.m4a,.sf2,.sf3,.sfz"
        onChange={handleFileSelected}
        className="hidden"
      />
      <input
        ref={drumSingleInputRef}
        type="file"
        accept=".wav,.aif,.aiff,.ogg,.flac,.mp3,.m4a"
        onChange={handleDrumSingleSelected}
        className="hidden"
      />
      <input
        ref={drumBatchInputRef}
        type="file"
        multiple
        accept=".wav,.aif,.aiff,.ogg,.flac,.mp3,.m4a"
        onChange={handleDrumBatchSelected}
        className="hidden"
      />

      {/* Unified Top Bar: CONTINUOS DRUM PADS (2 em 1) */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-[#050b16] border-b border-white/[0.1] shrink-0">
        <div className="flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_10px_#22d3ee]" />
          <span className="font-extrabold text-xs sm:text-[13px] tracking-[0.14em] uppercase text-white">
            CONTINUOS DRUM PADS
          </span>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            title="Fechar Continuos Drum Pads"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Main 2-in-1 Content */}
      <div className="flex-1 min-h-0 overflow-y-auto fluid-scroll flex flex-col lg:flex-row items-stretch">
        {/* SECTION 1 (LEFT): Continuous Pads + Individual Volume Fader */}
        <div className="flex flex-row items-stretch w-full lg:w-[392px] shrink-0 border-b lg:border-b-0 lg:border-r border-white/[0.09] bg-slate-900/70">
          {/* Pad Individual Volume Fader Column (left) */}
          <div className="w-[134px] shrink-0 flex flex-col border-r border-slate-800/90 bg-[#060d1c]/85">
            <div className="flex items-center justify-center px-2 h-[42px] bg-slate-950 border-b border-slate-800">
              <span className="font-bold text-[10.5px] tracking-[0.14em] uppercase text-cyan-300">
                PAD VOL
              </span>
            </div>

            <MidiMappable
              controlId="pad:volume"
              label="Pad Contínuo · Volume"
              kind="continuous"
              className="flex-1 flex flex-col justify-between px-2.5 pt-3 pb-2.5 min-h-[240px]"
              badgeClassName="top-1 right-1"
            >
              <div className="flex-1 min-h-[180px] flex items-stretch justify-between gap-1">
                <div className="flex flex-col items-center justify-center flex-1 py-1">
                  <div
                    ref={faderTrackRef}
                    onPointerDown={handleFaderPointerDown}
                    onPointerMove={handleFaderPointerMove}
                    onPointerUp={handleFaderPointerUp}
                    onPointerCancel={handleFaderPointerUp}
                    onDoubleClick={() => {
                      const next = { ...pads, volume: 0.80 };
                      syncAudioPad(next);
                      onUpdate(next);
                    }}
                    onWheel={(e) => {
                      e.preventDefault();
                      const delta = e.deltaY < 0 ? 0.03 : -0.03;
                      const nextVol = Number(Math.max(0, Math.min(1, padVolume + delta)).toFixed(3));
                      const next = { ...pads, volume: nextVol };
                      syncAudioPad(next);
                      onUpdate(next);
                    }}
                    className="relative w-8 h-full min-h-[140px] flex items-center justify-center touch-none cursor-ns-resize"
                    title="Volume do Pad Contínuo (duplo clique reseta)"
                  >
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0.5 inset-y-[27px] opacity-30"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(180deg, rgba(255,255,255,0.45) 0px, rgba(255,255,255,0.45) 1px, transparent 1px, transparent 14px)',
                        maskImage: 'linear-gradient(90deg, black 0%, black 28%, transparent 28%, transparent 72%, black 72%, black 100%)',
                        WebkitMaskImage: 'linear-gradient(90deg, black 0%, black 28%, transparent 28%, transparent 72%, black 72%, black 100%)',
                      }}
                    />

                    <div className="relative w-[6px] h-full rounded-full bg-[#03060d] border border-white/[0.12] shadow-[inset_0_2px_6px_rgba(0,0,0,0.9)] overflow-hidden">
                      <div
                        ref={faderFillRef}
                        className="absolute bottom-0 left-0 right-0 rounded-full"
                        style={{
                          height:
                            padVolume <= 0.005
                              ? '0px'
                              : `calc(${padVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`,
                          background: `linear-gradient(180deg, #e0f7ff 0%, ${PAD_ACCENT.primary} 22%, ${PAD_ACCENT.secondary} 100%)`,
                          boxShadow: `0 0 12px ${PAD_ACCENT.glow}`,
                        }}
                      />
                    </div>

                    <div
                      ref={faderGlowRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 w-[14px] rounded-full opacity-40"
                      style={{
                        height:
                          padVolume <= 0.005
                            ? '0px'
                            : `calc(${padVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`,
                        background: `linear-gradient(90deg, transparent 0%, ${PAD_ACCENT.primary} 50%, transparent 100%)`,
                      }}
                    />

                    <div
                      ref={faderCapRef}
                      data-fader-cap="true"
                      className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[28px] h-[54px] rounded-[4px]"
                      style={{
                        bottom: `calc(${padVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px))`,
                        boxShadow: `0 7px 14px rgba(0,0,0,0.82), 0 0 14px ${PAD_ACCENT.glow}`,
                      }}
                    >
                      <HardwareFaderCap
                        primary={PAD_ACCENT.primary}
                        secondary={PAD_ACCENT.secondary}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col justify-between py-2 text-[9.5px] font-mono tabular-nums text-slate-400/90 text-right w-5 select-none leading-none">
                  <span>+6</span>
                  <span>0</span>
                  <span>-6</span>
                  <span>-12</span>
                  <span>-24</span>
                  <span>-∞</span>
                </div>

                <div className="flex flex-col items-center justify-center py-1 pl-0.5">
                  <div className="relative w-[22px] h-full min-h-[140px] rounded-[6px] bg-[#03060d]/90 border border-white/[0.11] p-[3px] flex items-end justify-between gap-[2px] shadow-[inset_0_2px_8px_rgba(0,0,0,0.9)]">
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
                      className="relative flex-1 h-full rounded-[2px] origin-bottom will-change-transform"
                      style={{
                        transform: 'scaleY(0)',
                        transformOrigin: 'bottom center',
                        background: `linear-gradient(180deg, ${PAD_ACCENT.text} 0%, ${PAD_ACCENT.primary} 42%, ${PAD_ACCENT.secondary} 100%)`,
                      }}
                    />

                    <div
                      ref={meterRRef}
                      className="relative flex-1 h-full rounded-[2px] origin-bottom will-change-transform"
                      style={{
                        transform: 'scaleY(0)',
                        transformOrigin: 'bottom center',
                        background: `linear-gradient(180deg, ${PAD_ACCENT.text} 0%, ${PAD_ACCENT.primary} 42%, ${PAD_ACCENT.secondary} 100%)`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <div
                ref={dbReadoutRef}
                className="pt-2 text-center font-mono tabular-nums text-[11px] font-semibold text-cyan-200 shrink-0"
              >
                {dbValue}
              </div>
            </MidiMappable>
          </div>

          {/* Continuous Pads Controls */}
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex items-center justify-between px-3 h-[42px] bg-slate-950 border-b border-slate-800">
              <span className="font-bold text-[11.5px] text-slate-100 tracking-wide">CONTINUOUS PAD</span>
              <MidiMappable
                controlId="pad:enabled"
                label="Pad Contínuo · Play / Stop"
                kind="toggle"
                badgeClassName="-top-2 -right-1"
              >
                <button
                  type="button"
                  onClick={handleToggleEnabled}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all cursor-pointer flex items-center gap-1 ${
                    pads.enabled
                      ? 'bg-red-500/85 hover:bg-red-500 text-white shadow-lg shadow-red-500/30'
                      : 'bg-emerald-500/90 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/25'
                  }`}
                  title={pads.enabled ? 'Parar Pad Contínuo' : 'Reproduzir Pad Contínuo'}
                >
                  {pads.enabled ? (
                    <>
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span>STOP</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-2.5 h-2.5 fill-current" />
                      <span>PLAY</span>
                    </>
                  )}
                </button>
              </MidiMappable>
            </div>

            <div className="px-3 py-2.5 bg-slate-950/80 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-medium text-slate-400 leading-none mb-1">
                  Timbre do Pad
                </div>
                <div className="text-[11.5px] font-semibold text-cyan-200 truncate">
                  {pads.sampleName || 'Nenhum timbre carregado'}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handlePickPadSample}
                  className="h-7 px-2.5 rounded-md bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/45 text-cyan-200 hover:text-white text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  title="Carregar timbre"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{pads.sampleName ? 'Trocar' : 'Carregar'}</span>
                </button>

                {pads.sampleName && (
                  <button
                    type="button"
                    onClick={handleClearSample}
                    className="h-7 w-7 rounded-md bg-white/[0.05] hover:bg-red-500/20 border border-white/[0.08] hover:border-red-400/40 text-slate-400 hover:text-red-300 flex items-center justify-center transition-colors cursor-pointer"
                    title="Remover timbre carregado"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="p-3 grid grid-cols-4 gap-1.5 bg-slate-950/60 border-b border-slate-800/80">
              {NOTES.map((note) => {
                const isActive = pads.activeNotes.includes(note);
                return (
                  <MidiMappable
                    key={note}
                    controlId={`pad:note:${note}`}
                    label={`Pad Contínuo · Nota ${note}`}
                    kind="toggle"
                    badgeClassName="-top-1.5 -right-1"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleNote(note)}
                      className={`w-full py-2 rounded font-mono font-bold text-xs transition-all cursor-pointer ${
                        isActive
                          ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/30 scale-95'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border border-slate-800'
                      }`}
                    >
                      {note}
                    </button>
                  </MidiMappable>
                );
              })}
            </div>

            {/* Octave Shift Row (- Oitava / + Oitava) */}
            <div className="px-3 py-2 bg-slate-950/70 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <MidiMappable
                controlId="pad:octaveDown"
                label="Pad Contínuo · - Oitava"
                kind="trigger"
                className="flex-1"
                badgeClassName="-top-1.5 -right-1"
              >
                <button
                  type="button"
                  disabled={padOctave <= -3}
                  onClick={() => {
                    const nextOct = Math.max(-3, padOctave - 1);
                    const next = { ...pads, octave: nextOct };
                    syncAudioPad(next);
                    onUpdate(next);
                  }}
                  className="w-full py-1.5 px-2 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-700/80 text-slate-200 hover:text-white text-[11px] font-mono font-bold transition-colors cursor-pointer"
                  title="Descer 1 oitava (mais grave)"
                >
                  - Oitava
                </button>
              </MidiMappable>

              <button
                type="button"
                onClick={() => {
                  const next = { ...pads, octave: 0 };
                  syncAudioPad(next);
                  onUpdate(next);
                }}
                className={`min-w-[44px] py-1.5 px-2 rounded-md border text-[11px] font-mono font-bold tabular-nums transition-colors cursor-pointer ${
                  padOctave !== 0
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-slate-900/80 border-slate-800 text-slate-400'
                }`}
                title="Oitava atual (clique para zerar em 0)"
              >
                {padOctave > 0 ? `+${padOctave}` : padOctave}
              </button>

              <MidiMappable
                controlId="pad:octaveUp"
                label="Pad Contínuo · + Oitava"
                kind="trigger"
                className="flex-1"
                badgeClassName="-top-1.5 -right-1"
              >
                <button
                  type="button"
                  disabled={padOctave >= 3}
                  onClick={() => {
                    const nextOct = Math.min(3, padOctave + 1);
                    const next = { ...pads, octave: nextOct };
                    syncAudioPad(next);
                    onUpdate(next);
                  }}
                  className="w-full py-1.5 px-2 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-700/80 text-slate-200 hover:text-white text-[11px] font-mono font-bold transition-colors cursor-pointer"
                  title="Subir 1 oitava (mais agudo)"
                >
                  + Oitava
                </button>
              </MidiMappable>
            </div>

            <div className="p-3 space-y-2.5 bg-slate-900/50 text-[11px] font-mono flex-1 flex flex-col justify-between">
              <div className="grid grid-cols-2 gap-3 pb-1">
                <MidiMappable
                  controlId="pad:level"
                  label="Pad Contínuo · Level"
                  kind="continuous"
                  className="flex justify-center py-0.5"
                >
                  <FxKnob
                    label="LEVEL"
                    valueDisplay={`${Math.round(pads.level * 100)}%`}
                    norm={pads.level}
                    defaultNorm={0.72}
                    onChangeNorm={(val) => {
                      const next = { ...pads, level: val };
                      syncAudioPad(next);
                      onUpdate(next);
                    }}
                  />
                </MidiMappable>
                <MidiMappable
                  controlId="pad:cutoff"
                  label="Pad Contínuo · Cutoff"
                  kind="continuous"
                  className="flex justify-center py-0.5"
                >
                  <FxKnob
                    label="CUTOFF"
                    valueDisplay={
                      pads.cutoff >= 1000
                        ? `${(pads.cutoff / 1000).toFixed(1)}kHz`
                        : `${Math.round(pads.cutoff)}Hz`
                    }
                    norm={cutoffNorm}
                    defaultNorm={
                      Math.log(2500 / PAD_CUT_MIN) / Math.log(PAD_CUT_MAX / PAD_CUT_MIN)
                    }
                    onChangeNorm={(n) => {
                      const next = { ...pads, cutoff: normToPadCutoff(n) };
                      syncAudioPad(next);
                      onUpdate(next);
                    }}
                  />
                </MidiMappable>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-800/80">
                <MidiMappable
                  controlId="pad:plusFifth"
                  label="Pad Contínuo · +5th Interval"
                  kind="toggle"
                  className="px-1 py-0.5"
                >
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pads.plusFifth}
                      onChange={(e) => {
                        const next = { ...pads, plusFifth: e.target.checked };
                        syncAudioPad(next);
                        onUpdate(next);
                      }}
                      className="accent-cyan-500 rounded"
                    />
                    <span className="text-slate-300 text-[10px]">+5th Interval</span>
                  </label>
                </MidiMappable>
                <MidiMappable
                  controlId="pad:plusOctave"
                  label="Pad Contínuo · +Octave"
                  kind="toggle"
                  className="px-1 py-0.5"
                >
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pads.plusOctave}
                      onChange={(e) => {
                        const next = { ...pads, plusOctave: e.target.checked };
                        syncAudioPad(next);
                        onUpdate(next);
                      }}
                      className="accent-cyan-500 rounded"
                    />
                    <span className="text-slate-300 text-[10px]">+Octave</span>
                  </label>
                </MidiMappable>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2 (RIGHT): Drum Pad 16 Pads + Drum Volume Fader */}
        <div className="flex-1 min-w-0 flex flex-row items-stretch bg-slate-900/60">
          {/* 16 Drum Pads Grid */}
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex items-center justify-between gap-2 px-3.5 h-[42px] bg-slate-950 border-b border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-bold text-[11.5px] text-amber-300 tracking-wide whitespace-nowrap">
                  DRUM PAD · 16 PADS
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handlePickDrumKit}
                  className="h-7 px-2.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-amber-200 hover:text-white text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  title="Selecionar até 16 áudios de bateria de uma vez"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Carregar Kit</span>
                </button>

                {anyDrumLoaded && (
                  <button
                    type="button"
                    onClick={handleClearAllDrumPads}
                    className="h-7 w-7 rounded-md bg-white/[0.05] hover:bg-red-500/20 border border-white/[0.08] hover:border-red-400/40 text-slate-400 hover:text-red-300 flex items-center justify-center transition-colors cursor-pointer"
                    title="Limpar todos os 16 drum pads"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 p-3 grid grid-cols-4 gap-2 bg-slate-950/50 content-stretch">
              {drumPads.pads.map((pad) => {
                const [r, g, b] = DRUM_PAD_COLORS[pad.index % DRUM_PAD_COLORS.length];
                const isLoaded = Boolean(pad.fileName);
                const isFlashing = Boolean(flashingDrumPads[pad.index]);

                const padBg = isFlashing
                  ? `linear-gradient(180deg, rgba(${r},${g},${b},0.62) 0%, rgba(${r},${g},${b},0.34) 100%)`
                  : isLoaded
                  ? `linear-gradient(180deg, rgba(${r},${g},${b},0.3) 0%, rgba(${r},${g},${b},0.13) 100%)`
                  : `linear-gradient(180deg, rgba(${r},${g},${b},0.18) 0%, rgba(${r},${g},${b},0.07) 100%)`;

                const padBorder = isFlashing
                  ? `rgba(255,255,255,0.92)`
                  : isLoaded
                  ? `rgba(${r},${g},${b},0.78)`
                  : `rgba(${r},${g},${b},0.52)`;

                const padShadow = isFlashing
                  ? `0 0 22px rgba(${r},${g},${b},0.85), inset 0 1px 0 rgba(255,255,255,0.5)`
                  : isLoaded
                  ? `0 4px 14px rgba(0,0,0,0.45), 0 0 10px rgba(${r},${g},${b},0.22)`
                  : `0 4px 12px rgba(0,0,0,0.38)`;

                return (
                  <MidiMappable
                    key={pad.index}
                    controlId={`drum:pad:${pad.index}`}
                    label={`Drum Pad ${pad.index + 1}${pad.name ? ` (${pad.name})` : ''}`}
                    kind="trigger"
                    className="min-h-[68px] flex"
                    badgeClassName="-top-1.5 -right-1"
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onPointerDown={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        if (midiLearnActive) return;
                        if (!isLoaded) return;
                        e.preventDefault();
                        if (!masterMuted) {
                          audioEngine.triggerDrumPad(pad.index, 120);
                          flashDrumPad(pad.index);
                        }
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        if (midiLearnActive) return;
                        if (!isLoaded) {
                          openDrumPadFilePicker(pad.index);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (isLoaded && !masterMuted) {
                            audioEngine.triggerDrumPad(pad.index, 120);
                            flashDrumPad(pad.index);
                          }
                        }
                      }}
                      style={{
                        background: padBg,
                        borderColor: padBorder,
                        boxShadow: padShadow,
                      }}
                      className={`w-full h-full rounded-xl border p-2 flex flex-col justify-between transition-all duration-75 cursor-pointer relative overflow-hidden hover:brightness-110 ${
                        isFlashing ? 'scale-[0.96]' : ''
                      }`}
                      title={
                        isLoaded
                          ? `${pad.name} (clique para tocar)`
                          : `Pad ${pad.index + 1} vazio (clique para carregar áudio)`
                      }
                    >
                      {/* Top signature colored accent hairline */}
                      <span
                        aria-hidden="true"
                        className="absolute top-0 left-0 right-0 h-[2.5px] pointer-events-none"
                        style={{
                          background: `linear-gradient(90deg, rgba(${r},${g},${b},0.45), rgba(${r},${g},${b},1), rgba(${r},${g},${b},0.45))`,
                        }}
                      />

                      {/* Top row: Pad number + Load / Clear micro buttons */}
                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <div className="flex items-center gap-1">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{
                              backgroundColor: `rgb(${r},${g},${b})`,
                              boxShadow: `0 0 6px rgba(${r},${g},${b},0.9)`,
                            }}
                          />
                          <span className="text-[10px] font-mono font-bold text-white/95 leading-none">
                            {String(pad.index + 1).padStart(2, '0')}
                          </span>
                        </div>

                        {!midiLearnActive && (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openDrumPadFilePicker(pad.index);
                              }}
                              className="w-4 h-4 rounded bg-black/50 hover:bg-white/20 border border-white/15 text-slate-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                              title={isLoaded ? 'Trocar áudio do pad' : 'Carregar áudio no pad'}
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                            {isLoaded && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleClearSingleDrumPad(pad.index);
                                }}
                                className="w-4 h-4 rounded bg-black/50 hover:bg-red-500/45 border border-white/15 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                                title="Limpar pad"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Bottom sample name */}
                      <div
                        className={`text-[10.5px] font-semibold leading-tight truncate pt-1 ${
                          isLoaded ? 'text-white' : 'text-slate-300/80'
                        }`}
                      >
                        {pad.name || 'Vazio'}
                      </div>
                    </div>
                  </MidiMappable>
                );
              })}
            </div>
          </div>

          {/* Right Drum Pad Individual Volume Fader + dB Scale + Stereo Meter */}
          <div className="w-[130px] shrink-0 flex flex-col border-l border-slate-800/90 bg-[#060d1c]/85">
            <div className="flex items-center justify-center px-2 h-[42px] bg-slate-950 border-b border-slate-800">
              <span className="font-bold text-[10.5px] tracking-[0.14em] uppercase text-amber-300">
                DRUM VOL
              </span>
            </div>

            <MidiMappable
              controlId="drum:volume"
              label="Drum Pad · Volume"
              kind="continuous"
              className="flex-1 flex flex-col justify-between px-2.5 pt-3 pb-2.5 min-h-[240px]"
              badgeClassName="top-1 right-1"
            >
              <div className="flex-1 min-h-[180px] flex items-stretch justify-between gap-1">
                <div className="flex flex-col items-center justify-center flex-1 py-1">
                  <div
                    ref={drumFaderTrackRef}
                    onPointerDown={handleDrumFaderPointerDown}
                    onPointerMove={handleDrumFaderPointerMove}
                    onPointerUp={handleDrumFaderPointerUp}
                    onPointerCancel={handleDrumFaderPointerUp}
                    onDoubleClick={() => {
                      audioEngine.setDrumVolume(0.80);
                      onUpdateDrumPads({ ...drumPads, volume: 0.80 });
                    }}
                    onWheel={(e) => {
                      e.preventDefault();
                      const delta = e.deltaY < 0 ? 0.03 : -0.03;
                      const nextVol = Number(Math.max(0, Math.min(1, drumVolume + delta)).toFixed(3));
                      audioEngine.setDrumVolume(nextVol);
                      onUpdateDrumPads({ ...drumPads, volume: nextVol });
                    }}
                    className="relative w-8 h-full min-h-[140px] flex items-center justify-center touch-none cursor-ns-resize"
                    title="Volume do Drum Pad (duplo clique reseta)"
                  >
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0.5 inset-y-[27px] opacity-30"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(180deg, rgba(255,255,255,0.45) 0px, rgba(255,255,255,0.45) 1px, transparent 1px, transparent 14px)',
                        maskImage: 'linear-gradient(90deg, black 0%, black 28%, transparent 28%, transparent 72%, black 72%, black 100%)',
                        WebkitMaskImage: 'linear-gradient(90deg, black 0%, black 28%, transparent 28%, transparent 72%, black 72%, black 100%)',
                      }}
                    />

                    <div className="relative w-[6px] h-full rounded-full bg-[#03060d] border border-white/[0.12] shadow-[inset_0_2px_6px_rgba(0,0,0,0.9)] overflow-hidden">
                      <div
                        ref={drumFaderFillRef}
                        className="absolute bottom-0 left-0 right-0 rounded-full"
                        style={{
                          height:
                            drumVolume <= 0.005
                              ? '0px'
                              : `calc(${drumVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`,
                          background: `linear-gradient(180deg, #fef3c7 0%, ${DRUM_ACCENT.primary} 22%, ${DRUM_ACCENT.secondary} 100%)`,
                          boxShadow: `0 0 12px ${DRUM_ACCENT.glow}`,
                        }}
                      />
                    </div>

                    <div
                      ref={drumFaderGlowRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 w-[14px] rounded-full opacity-40"
                      style={{
                        height:
                          drumVolume <= 0.005
                            ? '0px'
                            : `calc(${drumVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`,
                        background: `linear-gradient(90deg, transparent 0%, ${DRUM_ACCENT.primary} 50%, transparent 100%)`,
                      }}
                    />

                    <div
                      ref={drumFaderCapRef}
                      data-fader-cap="true"
                      className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[28px] h-[54px] rounded-[4px]"
                      style={{
                        bottom: `calc(${drumVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px))`,
                        boxShadow: `0 7px 14px rgba(0,0,0,0.82), 0 0 14px ${DRUM_ACCENT.glow}`,
                      }}
                    >
                      <HardwareFaderCap
                        primary={DRUM_ACCENT.primary}
                        secondary={DRUM_ACCENT.secondary}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col justify-between py-2 text-[9.5px] font-mono tabular-nums text-slate-400/90 text-right w-5 select-none leading-none">
                  <span>+6</span>
                  <span>0</span>
                  <span>-6</span>
                  <span>-12</span>
                  <span>-24</span>
                  <span>-∞</span>
                </div>

                <div className="flex flex-col items-center justify-center py-1 pl-0.5">
                  <div className="relative w-[22px] h-full min-h-[140px] rounded-[6px] bg-[#03060d]/90 border border-white/[0.11] p-[3px] flex items-end justify-between gap-[2px] shadow-[inset_0_2px_8px_rgba(0,0,0,0.9)]">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 rounded-[5px] opacity-20"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(180deg, transparent, transparent 5px, rgba(0,0,0,0.9) 5px, rgba(0,0,0,0.9) 6px)',
                      }}
                    />

                    <div
                      ref={drumMeterLRef}
                      className="relative flex-1 h-full rounded-[2px] origin-bottom will-change-transform"
                      style={{
                        transform: 'scaleY(0)',
                        transformOrigin: 'bottom center',
                        background: `linear-gradient(180deg, ${DRUM_ACCENT.text} 0%, ${DRUM_ACCENT.primary} 42%, ${DRUM_ACCENT.secondary} 100%)`,
                      }}
                    />

                    <div
                      ref={drumMeterRRef}
                      className="relative flex-1 h-full rounded-[2px] origin-bottom will-change-transform"
                      style={{
                        transform: 'scaleY(0)',
                        transformOrigin: 'bottom center',
                        background: `linear-gradient(180deg, ${DRUM_ACCENT.text} 0%, ${DRUM_ACCENT.primary} 42%, ${DRUM_ACCENT.secondary} 100%)`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <div
                ref={drumDbReadoutRef}
                className="pt-2 text-center font-mono tabular-nums text-[11px] font-semibold text-amber-200 shrink-0"
              >
                {drumDbValue}
              </div>
            </MidiMappable>
          </div>
        </div>
      </div>
    </div>
  );
};
