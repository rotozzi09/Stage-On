import React, { useRef, useEffect, useState } from 'react';
import { Sliders } from 'lucide-react';
import { Vst3PluginSlot } from '../types';
import { audioEngine } from '../audioEngine';
import { MidiMappable } from '../MidiLearnContext';
import {
  computeFaderRatioFromClientY,
  FADER_CAP_HALF_PX,
  FADER_CAP_HEIGHT_PX,
  formatFaderDb,
  linearPeakToMeterRatio,
} from '../utils/volumeScale';
import { subscribeMeterTick } from '../utils/meterLoop';
import { HardwareFaderCap } from './HardwareFaderCap';

const MASTER_CONSOLE_IMAGE = '/src/assets/images/master_mixing_console_1797992016098.jpg';

const MASTER_ACCENT = {
  primary: '#14d493',
  secondary: '#059669',
  glow: 'rgba(20, 212, 147, 0.55)',
  bgTop: 'rgba(16, 185, 129, 0.32)',
  bgBottom: 'rgba(5, 150, 105, 0.14)',
  capGradient: 'linear-gradient(180deg, #6ef0c2 0%, #0ec084 48%, #047857 100%)',
  text: '#4be8b3',
  border: 'rgba(52, 211, 153, 0.7)',
};

interface MasterStripProps {
  masterVolume: number;
  masterMuted: boolean;
  masterBoost?: boolean;
  onChangeMasterVolume: (volume: number) => void;
  onToggleMasterMute: () => void;
  onOpenVst3: () => void;
  vstPlugins: Vst3PluginSlot[];
  activeChordName?: string;
}

export const MasterStrip: React.FC<MasterStripProps> = React.memo(({
  masterVolume,
  masterMuted,
  masterBoost = false,
  onChangeMasterVolume,
  onToggleMasterMute,
  onOpenVst3,
  vstPlugins,
  activeChordName = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const faderTrackRef = useRef<HTMLDivElement>(null);
  const faderFillRef = useRef<HTMLDivElement>(null);
  const faderGlowRef = useRef<HTMLDivElement>(null);
  const faderCapRef = useRef<HTMLDivElement>(null);
  const dbReadoutRef = useRef<HTMLDivElement>(null);
  const draggingFaderRef = useRef(false);
  const liveVolumeRef = useRef(masterVolume);
  liveVolumeRef.current = masterVolume;

  const vuBarLRef = useRef<HTMLDivElement>(null);
  const vuBarRRef = useRef<HTMLDivElement>(null);
  const vuPeakLRef = useRef<HTMLDivElement>(null);
  const vuPeakRRef = useRef<HTMLDivElement>(null);
  const vuReadoutRef = useRef<HTMLDivElement>(null);

  // Sync Master Volume & Mute to Web Audio Engine
  useEffect(() => {
    audioEngine.setMasterVolume(masterVolume);
    audioEngine.setMasterMuted(masterMuted);
  }, [masterVolume, masterMuted]);

  // Real-time stereo VU L/R meter driven exclusively by actual summed master output
  useEffect(() => {
    let displayL = 0;
    let displayR = 0;
    let peakHoldL = 0;
    let peakHoldR = 0;
    let holdFramesL = 0;
    let holdFramesR = 0;
    let lastPctL = -1;
    let lastPctR = -1;
    let lastHoldPctL = -1;
    let lastHoldPctR = -1;
    let lastHoldVisL = false;
    let lastHoldVisR = false;
    let lastReadout = '';

    const toDbText = (amp: number) => {
      if (amp <= 0.005) return '-∞';
      const db = Math.min(0, 20 * Math.log10(amp));
      return `${db.toFixed(0)}`;
    };

    return subscribeMeterTick(() => {
      const levels = masterMuted ? { l: 0, r: 0 } : audioEngine.getMasterLevels();

      displayL = levels.l > displayL ? levels.l : displayL * 0.85;
      displayR = levels.r > displayR ? levels.r : displayR * 0.85;

      if (displayL < 0.005) displayL = 0;
      if (displayR < 0.005) displayR = 0;

      if (displayL >= peakHoldL) {
        peakHoldL = displayL;
        holdFramesL = 36;
      } else if (holdFramesL > 0) {
        holdFramesL--;
      } else {
        peakHoldL *= 0.94;
        if (peakHoldL < 0.005) peakHoldL = 0;
      }

      if (displayR >= peakHoldR) {
        peakHoldR = displayR;
        holdFramesR = 36;
      } else if (holdFramesR > 0) {
        holdFramesR--;
      } else {
        peakHoldR *= 0.94;
        if (peakHoldR < 0.005) peakHoldR = 0;
      }

      const pctL = Math.round(linearPeakToMeterRatio(displayL) * 200) / 2;
      const pctR = Math.round(linearPeakToMeterRatio(displayR) * 200) / 2;
      const holdPctL = Math.min(98, Math.round(linearPeakToMeterRatio(peakHoldL) * 200) / 2);
      const holdPctR = Math.min(98, Math.round(linearPeakToMeterRatio(peakHoldR) * 200) / 2);
      const holdVisL = peakHoldL > 0.01;
      const holdVisR = peakHoldR > 0.01;

      if (vuBarLRef.current && pctL !== lastPctL) {
        lastPctL = pctL;
        vuBarLRef.current.style.transform = `scaleY(${(pctL / 100).toFixed(3)})`;
      }
      if (vuBarRRef.current && pctR !== lastPctR) {
        lastPctR = pctR;
        vuBarRRef.current.style.transform = `scaleY(${(pctR / 100).toFixed(3)})`;
      }
      if (vuPeakLRef.current) {
        if (holdPctL !== lastHoldPctL) {
          lastHoldPctL = holdPctL;
          const trackH = vuPeakLRef.current.parentElement?.clientHeight || 100;
          const px = Math.round((holdPctL / 100) * Math.max(0, trackH - 2) * 10) / 10;
          vuPeakLRef.current.style.transform = `translate3d(0, -${px}px, 0)`;
        }
        if (holdVisL !== lastHoldVisL) {
          lastHoldVisL = holdVisL;
          vuPeakLRef.current.style.opacity = holdVisL ? '1' : '0';
        }
      }
      if (vuPeakRRef.current) {
        if (holdPctR !== lastHoldPctR) {
          lastHoldPctR = holdPctR;
          const trackH = vuPeakRRef.current.parentElement?.clientHeight || 100;
          const px = Math.round((holdPctR / 100) * Math.max(0, trackH - 2) * 10) / 10;
          vuPeakRRef.current.style.transform = `translate3d(0, -${px}px, 0)`;
        }
        if (holdVisR !== lastHoldVisR) {
          lastHoldVisR = holdVisR;
          vuPeakRRef.current.style.opacity = holdVisR ? '1' : '0';
        }
      }
      if (vuReadoutRef.current) {
        const text = `L ${toDbText(displayL)} · R ${toDbText(displayR)} dB`;
        if (text !== lastReadout) {
          lastReadout = text;
          vuReadoutRef.current.textContent = text;
        }
      }

      return displayL > 0 || displayR > 0 || peakHoldL > 0 || peakHoldR > 0;
    });
  }, [masterMuted]);

  const dbValue = formatFaderDb(masterVolume, masterBoost ? 6 : 0);

  const applyFaderDom = (vol: number) => {
    const h = vol <= 0.005 ? '0px' : `calc(${vol} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`;
    if (faderFillRef.current) faderFillRef.current.style.height = h;
    if (faderGlowRef.current) faderGlowRef.current.style.height = h;
    if (faderCapRef.current) faderCapRef.current.style.bottom = `calc(${vol} * (100% - ${FADER_CAP_HEIGHT_PX}px))`;
    if (dbReadoutRef.current) {
      dbReadoutRef.current.textContent = masterMuted ? 'MUTADO' : formatFaderDb(vol, masterBoost ? 6 : 0);
    }
  };

  const updateVolumeFromClientY = (clientY: number) => {
    const el = faderTrackRef.current;
    if (!el) return;
    const next = computeFaderRatioFromClientY(el.getBoundingClientRect(), clientY);
    liveVolumeRef.current = next;
    audioEngine.setMasterVolume(next);
    applyFaderDom(next);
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
      onChangeMasterVolume(liveVolumeRef.current);
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  return (
    <div
      data-channel-card="master"
      className="relative flex flex-col flex-1 min-w-[144px] max-w-[198px] h-full rounded-[14px] overflow-hidden select-none transition-all duration-150"
      style={{
        background: `linear-gradient(180deg, ${MASTER_ACCENT.bgTop} 0%, #091120 26%, #060b15 78%, ${MASTER_ACCENT.bgBottom} 100%)`,
        border: `1px solid ${MASTER_ACCENT.border}`,
        boxShadow: `0 12px 32px rgba(0,0,0,0.52), 0 0 18px ${MASTER_ACCENT.bgBottom}`,
      }}
    >
      {/* Signature illuminated top edge bar */}
      <div
        aria-hidden="true"
        className="absolute top-0 left-0 right-0 h-[3px] z-20 pointer-events-none"
        style={{
          background: `linear-gradient(90deg, ${MASTER_ACCENT.secondary}, ${MASTER_ACCENT.primary}, #ffffff, ${MASTER_ACCENT.primary}, ${MASTER_ACCENT.secondary})`,
          boxShadow: `0 0 16px ${MASTER_ACCENT.primary}, 0 2px 10px ${MASTER_ACCENT.glow}`,
        }}
      />

      {/* Signature illuminated bottom edge bar */}
      <div
        aria-hidden="true"
        className="absolute bottom-0 left-0 right-0 h-[2px] z-20 pointer-events-none"
        style={{
          background: `linear-gradient(90deg, transparent, ${MASTER_ACCENT.primary}, transparent)`,
          boxShadow: `0 0 12px ${MASTER_ACCENT.glow}`,
        }}
      />

      {/* Fixed Upper Card Area: Mixing Console Wallpaper + Fixed MASTER Header */}
      <div className="relative h-[138px] lg:h-[152px] shrink-0 overflow-hidden bg-[#060d1b]">
        {!imgFailed ? (
          <img
            src={MASTER_CONSOLE_IMAGE}
            alt="Mesa de som Master"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center scale-[1.03]"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div
            className="absolute inset-0"
            style={{
              background: `radial-gradient(circle at 50% 58%, ${MASTER_ACCENT.bgTop} 0%, rgba(6,11,22,0.96) 75%)`,
            }}
          />
        )}

        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'linear-gradient(180deg, rgba(6,11,22,0.84) 0%, rgba(6,11,22,0.22) 52%, rgba(8,14,26,0.94) 100%)',
          }}
        />
        <div
          className="absolute inset-0 pointer-events-none opacity-[0.16]"
          style={{ backgroundColor: MASTER_ACCENT.primary }}
        />

        <div className="relative z-10 flex flex-col justify-between h-full px-2.5 pt-3.5 pb-2">
          <div className="flex flex-col items-center justify-center text-center">
            <div
              className="text-[15px] font-extrabold tracking-[0.22em] text-white leading-tight truncate pb-1 pl-[0.22em]"
              style={{
                textShadow: `0 0 14px ${MASTER_ACCENT.glow}, 0 2px 6px rgba(0,0,0,0.95)`,
              }}
            >
              MASTER
            </div>
            <div
              aria-hidden="true"
              className="w-10 h-[1.5px] rounded-full opacity-85"
              style={{
                background: `linear-gradient(90deg, transparent, ${MASTER_ACCENT.primary}, transparent)`,
                boxShadow: `0 0 8px ${MASTER_ACCENT.glow}`,
              }}
            />
          </div>

          <div className="flex-1 flex items-center justify-center min-h-0 px-1 pointer-events-none">
            {activeChordName && (
              <div
                className="text-[15px] font-extrabold tracking-[0.14em] text-white leading-tight text-center truncate max-w-full pl-[0.14em]"
                style={{
                  textShadow: `0 0 16px ${MASTER_ACCENT.glow}, 0 2px 8px rgba(0,0,0,0.98), 0 0 4px rgba(0,0,0,0.9)`,
                }}
                title={activeChordName}
              >
                {activeChordName}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-300/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
            <span>OUT 1-2</span>
            <span className={masterMuted ? 'text-red-400' : 'text-emerald-300'}>
              {masterMuted ? 'MUTE' : 'ATIVO'}
            </span>
          </div>
        </div>

        <div
          aria-hidden="true"
          className="absolute bottom-0 left-0 right-0 h-px"
          style={{ backgroundColor: MASTER_ACCENT.border, opacity: 0.45 }}
        />
      </div>

      {/* Master Mute + VST3 Button Row */}
      <div className="grid grid-cols-[36px_1fr] gap-1.5 px-2.5 pt-2.5 pb-2 shrink-0">
        <MidiMappable
          controlId="master:mute"
          label="Master · Mute"
          kind="toggle"
          badgeClassName="-top-2 -right-1"
        >
          <button
            type="button"
            onClick={onToggleMasterMute}
            className={`w-full h-[30px] rounded-[7px] text-[11px] font-semibold border transition-all cursor-pointer ${
              masterMuted
                ? 'bg-red-500/85 text-white border-red-300/80 shadow-[0_0_12px_rgba(239,68,68,0.5)]'
                : 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 border-white/[0.09]'
            }`}
            title={masterMuted ? 'Desmutar Master' : 'Mutar Saída Master'}
          >
            M
          </button>
        </MidiMappable>

        {(() => {
          const activePlugin = vstPlugins.find((p) => !p.bypassed) || vstPlugins[0];
          const hasPlugins = vstPlugins.length > 0;
          const activeCount = vstPlugins.filter((p) => !p.bypassed).length;
          return (
            <button
              type="button"
              onClick={onOpenVst3}
              className={`h-[30px] min-w-0 px-2 rounded-[7px] flex items-center justify-center gap-1.5 text-[11px] font-bold border transition-all cursor-pointer whitespace-nowrap ${
                hasPlugins
                  ? activeCount > 0
                    ? 'bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-200 border-emerald-400/60 shadow-[0_0_12px_rgba(20,212,147,0.3)]'
                    : 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-400 border-white/[0.12]'
                  : 'bg-white/[0.07] hover:bg-white/[0.13] text-slate-100 border-white/[0.12] hover:border-emerald-400/45 tracking-[0.08em]'
              }`}
              title={
                activePlugin
                  ? `VST3 Master: ${vstPlugins.map((p) => p.name).join(', ')}`
                  : 'Abrir Rack de Plugins VST3'
              }
            >
              <Sliders className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span className="truncate">
                {activePlugin ? activePlugin.name : 'VST3'}
              </span>
              {vstPlugins.length > 1 && (
                <span className="text-[10px] font-mono tabular-nums text-emerald-300 shrink-0">
                  +{vstPlugins.length - 1}
                </span>
              )}
            </button>
          );
        })()}
      </div>

      {/* Master Volume Fader (matching ChannelStrip lever) + Medidor VU L/R */}
      <div className="flex-1 min-h-[120px] flex items-stretch justify-between px-3 pt-2.5 pb-1 gap-2">
        {/* Interactive Glowing Vertical Fader (identical lever/cap to channels) */}
        <div className="flex-1 min-w-0 flex items-stretch gap-1.5">
          <MidiMappable
            controlId="master:volume"
            label="Master · Volume"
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
              onDoubleClick={() => onChangeMasterVolume(0.80)}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.03 : -0.03;
                onChangeMasterVolume(
                  Number(Math.max(0, Math.min(1, masterVolume + delta)).toFixed(3))
                );
              }}
              className="relative w-8 h-full min-h-[110px] flex items-center justify-center touch-none cursor-ns-resize"
              title="Volume Master Geral (duplo clique para 0.0 dB)"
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

              {/* Fader rail */}
              <div className="relative w-[6px] h-full rounded-full bg-[#03060d] border border-white/[0.12] shadow-[inset_0_2px_6px_rgba(0,0,0,0.9)] overflow-hidden">
                <div
                  ref={faderFillRef}
                  className="absolute bottom-0 left-0 right-0 rounded-full"
                  style={{
                    height:
                      masterVolume <= 0.005
                        ? '0px'
                        : `calc(${masterVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`,
                    background: `linear-gradient(180deg, #e0f7ff 0%, ${MASTER_ACCENT.primary} 22%, ${MASTER_ACCENT.secondary} 100%)`,
                    boxShadow: `0 0 12px ${MASTER_ACCENT.glow}`,
                  }}
                />
              </div>

              {/* Ambient glow behind filled rail (zero-blur gradient) */}
              <div
                ref={faderGlowRef}
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 w-[14px] rounded-full opacity-40"
                style={{
                  height:
                    masterVolume <= 0.005
                      ? '0px'
                      : `calc(${masterVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px) + ${FADER_CAP_HALF_PX}px)`,
                  background: `linear-gradient(90deg, transparent 0%, ${MASTER_ACCENT.primary} 50%, transparent 100%)`,
                }}
              />

              {/* Hardware serrated console fader cap */}
              <div
                ref={faderCapRef}
                data-fader-cap="true"
                className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[28px] h-[54px] rounded-[4px]"
                style={{
                  bottom: `calc(${masterVolume} * (100% - ${FADER_CAP_HEIGHT_PX}px))`,
                  boxShadow: `0 7px 14px rgba(0,0,0,0.82), 0 0 14px ${MASTER_ACCENT.glow}`,
                }}
              >
                <HardwareFaderCap
                  primary={MASTER_ACCENT.primary}
                  secondary={MASTER_ACCENT.secondary}
                />
              </div>
            </div>
          </MidiMappable>

          <div className="flex flex-col justify-between py-2 text-[9px] font-mono tabular-nums text-slate-400/90 leading-none select-none w-[22px] text-right shrink-0">
            <span>+6</span>
            <span>0</span>
            <span>-6</span>
            <span>-12</span>
            <span>-24</span>
            <span>-∞</span>
          </div>
        </div>

        {/* Medidor VU L/R */}
        <div className="w-[38px] shrink-0 flex flex-col items-center py-1.5 px-1 rounded-lg bg-black/45 border border-white/[0.08]">
          <span className="text-[8.5px] font-mono font-bold tracking-wider text-emerald-300/90 mb-1 leading-none">
            VU
          </span>

          <div className="flex-1 w-full flex items-stretch justify-center gap-1.5 px-0.5 min-h-0">
            {/* Canal L */}
            <div className="relative flex-1 h-full rounded-[3px] bg-black/80 overflow-hidden border border-white/[0.06]">
              <div
                ref={vuBarLRef}
                className="absolute inset-0 rounded-t-[2px] origin-bottom will-change-transform"
                style={{
                  transform: 'scaleY(0)',
                  transformOrigin: 'bottom center',
                  background:
                    'linear-gradient(0deg, #059669 0%, #14d493 62%, #f59e0b 84%, #ef4444 100%)',
                }}
              />
              {/* Subtle LED segment grid overlay */}
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(to top, transparent 0px, transparent 5px, rgba(5,10,20,0.72) 5px, rgba(5,10,20,0.72) 7px)',
                }}
              />
              {/* Peak Hold Line L */}
              <div
                ref={vuPeakLRef}
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/95 pointer-events-none will-change-transform"
                style={{ transform: 'translate3d(0, 0, 0)', opacity: 0 }}
              />
            </div>

            {/* Canal R */}
            <div className="relative flex-1 h-full rounded-[3px] bg-black/80 overflow-hidden border border-white/[0.06]">
              <div
                ref={vuBarRRef}
                className="absolute inset-0 rounded-t-[2px] origin-bottom will-change-transform"
                style={{
                  transform: 'scaleY(0)',
                  transformOrigin: 'bottom center',
                  background:
                    'linear-gradient(0deg, #059669 0%, #14d493 62%, #f59e0b 84%, #ef4444 100%)',
                }}
              />
              {/* Subtle LED segment grid overlay */}
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(to top, transparent 0px, transparent 5px, rgba(5,10,20,0.72) 5px, rgba(5,10,20,0.72) 7px)',
                }}
              />
              {/* Peak Hold Line R */}
              <div
                ref={vuPeakRRef}
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/95 pointer-events-none will-change-transform"
                style={{ transform: 'translate3d(0, 0, 0)', opacity: 0 }}
              />
            </div>
          </div>

          <div className="w-full flex items-center justify-around text-[8.5px] font-mono font-bold text-slate-300 mt-1 leading-none">
            <span>L</span>
            <span>R</span>
          </div>
        </div>
      </div>

      {/* Bottom Master Volume & Live L/R Readout Section */}
      <div className="shrink-0 flex flex-col items-center justify-center pt-1.5 pb-3.5 px-2.5 gap-1 border-t border-white/[0.06] bg-black/20">
        <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.14em] uppercase text-emerald-300">
          <span>MASTER VOL</span>
          {masterBoost && !masterMuted && (
            <span className="px-1 py-px leading-none rounded bg-amber-500/20 border border-amber-400/50 text-[8.5px] font-mono tracking-normal text-amber-300">
              +6dB
            </span>
          )}
        </div>
        <div
          ref={dbReadoutRef}
          className={`text-[12px] font-mono font-semibold tabular-nums leading-none ${
            masterBoost && !masterMuted ? 'text-amber-200' : 'text-white'
          }`}
        >
          {masterMuted ? 'MUTADO' : dbValue}
        </div>
        <div
          ref={vuReadoutRef}
          className="text-[9.5px] font-mono tabular-nums text-slate-400 leading-none pt-0.5"
        >
          L -∞ · R -∞ dB
        </div>
      </div>
    </div>
  );
}, (prev, next) =>
  prev.masterVolume === next.masterVolume &&
  prev.masterMuted === next.masterMuted &&
  prev.masterBoost === next.masterBoost &&
  prev.vstPlugins === next.vstPlugins &&
  prev.activeChordName === next.activeChordName
);
