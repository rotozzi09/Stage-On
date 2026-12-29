import React, { useState, useRef, useEffect } from 'react';
import {
  Settings,
  MoreVertical,
  Flame,
  Sliders,
  Piano,
  Waves,
  Plus,
  Check,
  Palette,
  Zap,
} from 'lucide-react';
import { FluidLogoMark, LoopSyncIcon, FxFocusIcon, MidiMapIcon } from './Icons';
import { AppTheme, PresetSlot } from '../types';
import { MidiMappable } from '../MidiLearnContext';
import { audioEngine } from '../audioEngine';

const SystemStatsMeter: React.FC = React.memo(() => {
  const cpuTextRef = useRef<HTMLSpanElement>(null);
  const cpuBarRef = useRef<HTMLDivElement>(null);
  const ramTextRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const update = () => {
      const { cpu, ramMb } = audioEngine.getSystemStats();
      const clampedCpu = Math.max(0, Math.min(100, cpu));
      const cpuLabel = clampedCpu >= 10 ? `${Math.round(clampedCpu)}%` : `${clampedCpu.toFixed(1)}%`;
      const level = clampedCpu >= 80 ? 'crit' : clampedCpu >= 55 ? 'warn' : 'ok';

      if (cpuTextRef.current) {
        cpuTextRef.current.textContent = audioEngine.isUsingNativeEngine() ? cpuLabel : '--';
        cpuTextRef.current.dataset.level = level;
      }
      if (cpuBarRef.current) {
        cpuBarRef.current.style.width = `${audioEngine.isUsingNativeEngine() ? clampedCpu.toFixed(0) : '0'}%`;
        cpuBarRef.current.dataset.level = level;
      }
      if (ramTextRef.current) {
        if (!audioEngine.isUsingNativeEngine() && ramMb <= 0) {
          ramTextRef.current.textContent = '--';
        } else if (ramMb >= 1024) {
          ramTextRef.current.textContent = `${(ramMb / 1024).toFixed(1)}G`;
        } else {
          ramTextRef.current.textContent = `${ramMb}M`;
        }
      }
    };

    update();
    const timer = setInterval(update, 350);
    return () => clearInterval(timer);
  }, []);

  return (
    <div
      data-system-meter="true"
      className="hidden md:flex flex-col justify-center gap-0.5 h-[42px] min-w-[104px] px-2.5 rounded-xl bg-[#0b1322]/90 border border-white/[0.11] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] select-none"
      title="Uso em tempo real do motor C++ (DSP CPU %) e Memória RAM do processo"
    >
      <div className="flex items-center justify-between gap-2 leading-none">
        <span className="text-[9px] font-bold tracking-[0.08em] text-slate-400">CPU</span>
        <span
          ref={cpuTextRef}
          data-cpu-value="true"
          data-level="ok"
          className="text-[10.5px] font-mono font-semibold tabular-nums text-emerald-300 data-[level=warn]:text-amber-300 data-[level=crit]:text-rose-400"
        >
          --
        </span>
      </div>
      <div className="w-full h-[3px] rounded-full bg-white/[0.08] overflow-hidden">
        <div
          ref={cpuBarRef}
          data-cpu-bar="true"
          data-level="ok"
          className="h-full rounded-full transition-[width] duration-200 bg-emerald-400 data-[level=warn]:bg-amber-400 data-[level=crit]:bg-rose-500"
          style={{ width: '0%' }}
        />
      </div>
      <div className="flex items-center justify-between gap-2 leading-none pt-0.5">
        <span className="text-[9px] font-bold tracking-[0.08em] text-slate-400">RAM</span>
        <span
          ref={ramTextRef}
          data-ram-value="true"
          className="text-[10.5px] font-mono font-semibold tabular-nums text-cyan-200"
        >
          --
        </span>
      </div>
    </div>
  );
});

SystemStatsMeter.displayName = 'SystemStatsMeter';

interface HeaderProps {
  presetName: string;
  onChangePresetName: (name: string) => void;
  activePresetSlot: number;
  presetSlots: PresetSlot[];
  onSelectPresetSlot: (slot: number) => void;
  onToggleStoreArm: () => void;
  isStoring: boolean;
  flashingPresetSlot: number | null;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  onPanic: () => void;
  midiLearnActive: boolean;
  setMidiLearnActive: (active: boolean) => void;
  showKeyboard: boolean;
  onToggleKeyboard: () => void;
  showPads: boolean;
  onTogglePads: () => void;
  showFxDrawer: boolean;
  onToggleFxDrawer: () => void;
  onAddChannel: () => void;
  canAddChannel: boolean;
  theme: AppTheme;
  onChangeTheme: (theme: AppTheme) => void;
  masterBoost: boolean;
  onToggleMasterBoost: () => void;
}

export const Header: React.FC<HeaderProps> = React.memo(({
  presetName,
  onChangePresetName,
  activePresetSlot,
  presetSlots,
  onSelectPresetSlot,
  onToggleStoreArm,
  isStoring,
  flashingPresetSlot,
  showSidebar,
  onToggleSidebar,
  onOpenSettings,
  onPanic,
  midiLearnActive,
  setMidiLearnActive,
  showKeyboard,
  onToggleKeyboard,
  showPads,
  onTogglePads,
  showFxDrawer,
  onToggleFxDrawer,
  onAddChannel,
  canAddChannel,
  theme,
  onChangeTheme,
  masterBoost,
  onToggleMasterBoost,
}) => {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <header className="relative z-30 flex items-center justify-between gap-4 h-[72px] px-5 lg:px-7 shrink-0 select-none">
      {/* Left Zone: Clickable Piano Keys Icon (toggles Sidebar) + Wordmark */}
      <div className="flex items-center gap-3.5 shrink-0">
        <button
          type="button"
          data-logo-origin="true"
          onClick={onToggleSidebar}
          className={`flex items-center justify-center p-1 -ml-1.5 rounded-xl transition-all cursor-pointer ${
            showSidebar
              ? 'bg-cyan-500/10 ring-1 ring-cyan-400/35'
              : 'hover:bg-white/[0.06] ring-1 ring-transparent'
          }`}
          title={showSidebar ? 'Ocultar menu de timbres' : 'Mostrar menu de timbres'}
        >
          <FluidLogoMark className="w-[50px] h-[50px]" />
        </button>
        <div className="flex items-center gap-2.5 text-[19px] leading-none tracking-[0.26em] font-semibold whitespace-nowrap">
          <span className="text-white">STAGE</span>
          <span className="text-[#22d3ee] font-medium">ON</span>
        </div>
      </div>

      {/* Center Zone: Preset Name Input + Square Preset Buttons 1..8 + STORE Button */}
      <div className="flex items-center gap-2.5 lg:gap-3 min-w-0">
        {/* Preset Name Input */}
        <input
          type="text"
          value={presetName}
          onChange={(e) => onChangePresetName(e.target.value)}
          placeholder={`Preset ${activePresetSlot}`}
          maxLength={80}
          className="w-[190px] lg:w-[250px] xl:w-[320px] h-[34px] px-3 rounded-[7px] bg-[#0b1322]/95 hover:bg-[#101c30] focus:bg-[#0d182b] border border-white/[0.11] focus:border-cyan-400/60 text-[12.5px] font-medium text-white placeholder:text-slate-500 focus:outline-none transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
          title="Nome do Preset"
        />

        {/* 8 Square Preset Slot Buttons (matching M & S button style) */}
        <div className="flex items-center gap-1.5 shrink-0">
          {presetSlots.map((item) => {
            const isActive = item.slot === activePresetSlot;
            const isFlashing = item.slot === flashingPresetSlot;
            return (
              <MidiMappable
                key={item.slot}
                controlId={`preset:${item.slot}`}
                label={`Preset ${item.slot}`}
                kind="trigger"
                badgeClassName="-top-2 -right-1.5"
              >
                <button
                  type="button"
                  onClick={() => onSelectPresetSlot(item.slot)}
                  className={`relative w-[30px] h-[30px] rounded-[7px] flex items-center justify-center text-[11px] font-semibold font-mono tabular-nums border transition-all shrink-0 cursor-pointer ${
                    isFlashing
                      ? 'preset-flash-3x'
                      : isStoring
                      ? 'bg-amber-500/15 hover:bg-amber-400/35 text-amber-200 border-amber-400/55 hover:border-amber-200'
                      : isActive
                      ? 'bg-[#1ea7ff] text-slate-950 border-white/60 shadow-[0_0_12px_rgba(30,167,255,0.5)]'
                      : item.stored
                      ? 'bg-white/[0.1] hover:bg-white/[0.16] text-cyan-200 border-cyan-400/35'
                      : 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 border-white/[0.09]'
                  }`}
                  title={
                    isStoring
                      ? `Clique para salvar no Preset ${item.slot}`
                      : item.stored
                      ? `${item.name} (Salvo)`
                      : `Preset ${item.slot}`
                  }
                >
                  {item.slot}
                </button>
              </MidiMappable>
            );
          })}
        </div>

        {/* STORE Button (arms and blinks awaiting preset number click) */}
        <button
          type="button"
          onClick={onToggleStoreArm}
          className={`h-[30px] px-3.5 rounded-[7px] text-[11px] font-bold tracking-[0.12em] uppercase border transition-all shrink-0 flex items-center justify-center cursor-pointer ${
            isStoring
              ? 'store-armed-blink'
              : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 hover:text-white border-cyan-400/45 shadow-[0_0_10px_rgba(34,211,238,0.18)] active:scale-95'
          }`}
          title={
            isStoring
              ? 'Aguardando clicar no número do preset desejado (clique novamente para cancelar)'
              : 'Clique em STORE e depois no número do preset (1-8) para salvar'
          }
        >
          STORE
        </button>
      </div>

      {/* Right Zone: System CPU/RAM + Settings + MIDI Mapping + Pads + Overflow */}
      <div className="flex items-center gap-2 lg:gap-2.5 shrink-0">
        <SystemStatsMeter />

        {/* Settings Button (Audio / MIDI / VST3 exclusively here) */}
        <button
          onClick={onOpenSettings}
          className="flex items-center justify-center w-[42px] h-[42px] rounded-xl bg-[#0b1322]/90 hover:bg-[#101c30] border border-white/[0.11] text-slate-200 hover:text-white transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] cursor-pointer"
          title="Configurações de Áudio / MIDI / VST3"
        >
          <Settings className="w-[18px] h-[18px] stroke-[1.6]" />
        </button>

        {/* MIDI Mapping (Learn) Toggle Button right next to Settings */}
        <button
          type="button"
          onClick={() => setMidiLearnActive(!midiLearnActive)}
          className={`flex items-center justify-center w-[42px] h-[42px] rounded-xl border transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] cursor-pointer ${
            midiLearnActive
              ? 'bg-amber-500/20 border-amber-400/70 text-amber-300 shadow-[0_0_16px_rgba(245,158,11,0.35)]'
              : 'bg-[#0b1322]/90 hover:bg-[#101c30] border-white/[0.11] text-slate-200 hover:text-white'
          }`}
          title={
            midiLearnActive
              ? 'Desativar Mapeamento MIDI'
              : 'Mapear Controles via MIDI (clique e mova no controlador MIDI)'
          }
        >
          <MidiMapIcon className="w-[19px] h-[19px]" />
        </button>

        {/* Continuous Pads toggle button */}
        <MidiMappable
          controlId="pads:toggle"
          label="Abrir / Fechar Continuos Drum Pads"
          kind="toggle"
          badgeClassName="-top-2 -right-1.5"
        >
          <button
            onClick={onTogglePads}
            className={`flex items-center justify-center w-[42px] h-[42px] rounded-xl border transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] cursor-pointer ${
              showPads
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300'
                : 'bg-[#0b1322]/90 hover:bg-[#101c30] border-white/[0.11] text-slate-200 hover:text-white'
            }`}
            title="Abrir / Fechar Continuos Drum Pads"
          >
            <LoopSyncIcon className="w-[18px] h-[18px]" />
          </button>
        </MidiMappable>

        {/* Overflow Menu (⋮) */}
        <div className="relative" ref={overflowRef}>
          <button
            onClick={() => setOverflowOpen((v) => !v)}
            className="relative flex items-center justify-center w-8 h-[42px] rounded-xl text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            title={masterBoost ? 'Mais opções (Ganho Extra +6 dB ativo)' : 'Mais opções'}
          >
            <MoreVertical className="w-5 h-5" />
            {masterBoost && (
              <span
                aria-hidden="true"
                className="absolute top-2 right-1.5 w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]"
              />
            )}
          </button>

          {overflowOpen && (
            <div className="absolute right-0 top-[48px] w-60 rounded-xl bg-[#0b1424]/[0.98] border border-white/12 shadow-2xl py-2 z-50 text-[13px]">
              <button
                onClick={() => {
                  onPanic();
                  setOverflowOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-4 py-2 text-red-400 hover:bg-red-500/10 font-semibold transition-colors"
              >
                <Flame className="w-4 h-4" />
                <span>PANIC (All Notes Off)</span>
              </button>

              <button
                onClick={() => {
                  setMidiLearnActive(!midiLearnActive);
                  setOverflowOpen(false);
                }}
                className={`w-full flex items-center justify-between px-4 py-2 transition-colors ${
                  midiLearnActive ? 'text-amber-300 bg-amber-500/10' : 'text-slate-200 hover:bg-white/[0.06]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Sliders className="w-4 h-4" />
                  <span>MIDI Learn Global</span>
                </span>
                {midiLearnActive && <Check className="w-3.5 h-3.5" />}
              </button>

              <div className="my-1.5 border-t border-white/[0.08]" />

              <button
                onClick={() => {
                  onToggleFxDrawer();
                  setOverflowOpen(false);
                }}
                className="w-full flex items-center justify-between px-4 py-2 text-slate-200 hover:bg-white/[0.06] transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <FxFocusIcon className="w-4 h-4 text-cyan-400" />
                  <span>Layer FX / Engine Editor</span>
                </span>
                {showFxDrawer && <Check className="w-3.5 h-3.5 text-cyan-400" />}
              </button>

              <button
                onClick={() => {
                  onTogglePads();
                  setOverflowOpen(false);
                }}
                className="w-full flex items-center justify-between px-4 py-2 text-slate-200 hover:bg-white/[0.06] transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <Waves className="w-4 h-4 text-cyan-400" />
                  <span>Continuos Drum Pads</span>
                </span>
                {showPads && <Check className="w-3.5 h-3.5 text-cyan-400" />}
              </button>

              <button
                onClick={() => {
                  onToggleKeyboard();
                  setOverflowOpen(false);
                }}
                className="w-full flex items-center justify-between px-4 py-2 text-slate-200 hover:bg-white/[0.06] transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <Piano className="w-4 h-4 text-cyan-400" />
                  <span>Teclado Virtual</span>
                </span>
                {showKeyboard && <Check className="w-3.5 h-3.5 text-cyan-400" />}
              </button>

              <div className="my-1.5 border-t border-white/[0.08]" />

              <button
                type="button"
                onClick={() => {
                  onToggleMasterBoost();
                  setOverflowOpen(false);
                }}
                className={`w-full flex items-center justify-between px-4 py-2 transition-colors cursor-pointer ${
                  masterBoost
                    ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/20 font-semibold'
                    : 'text-slate-200 hover:bg-white/[0.06]'
                }`}
                title="Ativa +6 dB de ganho extra na saída Master com proteção anti-clip (limiter + soft ceiling)"
              >
                <span className="flex items-center gap-2.5">
                  <Zap className={`w-4 h-4 ${masterBoost ? 'text-amber-400' : 'text-amber-400/80'}`} />
                  <span>Ganho Extra (+6 dB)</span>
                </span>
                {masterBoost && <Check className="w-3.5 h-3.5 text-amber-300" />}
              </button>

              <div className="my-1.5 border-t border-white/[0.08]" />

              <div className="px-4 py-1.5" data-theme-menu-section="true">
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400 mb-1.5">
                  <Palette className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Tema</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    data-theme-option="default"
                    onClick={() => {
                      onChangeTheme('default');
                      setOverflowOpen(false);
                    }}
                    className={`flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border transition-all cursor-pointer ${
                      theme === 'default'
                        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                        : 'bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border-white/[0.08]'
                    }`}
                  >
                    <span>Padrão</span>
                    {theme === 'default' && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                  <button
                    type="button"
                    data-theme-option="cartoon"
                    onClick={() => {
                      onChangeTheme('cartoon');
                      setOverflowOpen(false);
                    }}
                    className={`flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border transition-all cursor-pointer ${
                      theme === 'cartoon'
                        ? 'bg-amber-400/25 text-amber-200 border-amber-400/60'
                        : 'bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border-white/[0.08]'
                    }`}
                  >
                    <span>Cartoon</span>
                    {theme === 'cartoon' && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                </div>
              </div>

              {canAddChannel && (
                <>
                  <div className="my-1.5 border-t border-white/[0.08]" />
                  <button
                    onClick={() => {
                      onAddChannel();
                      setOverflowOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2 text-slate-200 hover:bg-white/[0.06] transition-colors"
                  >
                    <Plus className="w-4 h-4 text-emerald-400" />
                    <span>Adicionar Canal</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}, (prev, next) =>
  prev.presetName === next.presetName &&
  prev.activePresetSlot === next.activePresetSlot &&
  prev.presetSlots === next.presetSlots &&
  prev.isStoring === next.isStoring &&
  prev.flashingPresetSlot === next.flashingPresetSlot &&
  prev.showSidebar === next.showSidebar &&
  prev.midiLearnActive === next.midiLearnActive &&
  prev.showKeyboard === next.showKeyboard &&
  prev.showPads === next.showPads &&
  prev.showFxDrawer === next.showFxDrawer &&
  prev.canAddChannel === next.canAddChannel &&
  prev.theme === next.theme &&
  prev.masterBoost === next.masterBoost
);
