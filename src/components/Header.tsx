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
} from 'lucide-react';
import { FluidLogoMark, LoopSyncIcon, FxFocusIcon, MidiMapIcon } from './Icons';
import { AppTheme, PresetSlot } from '../types';
import { MidiMappable } from '../MidiLearnContext';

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
}

export const Header: React.FC<HeaderProps> = ({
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
          className="w-[210px] lg:w-[290px] xl:w-[340px] h-[34px] px-3 rounded-[7px] bg-[#0b1322]/85 hover:bg-[#101c30]/90 focus:bg-[#0d182b] border border-white/[0.11] focus:border-cyan-400/60 text-[12.5px] font-medium text-white placeholder:text-slate-500 focus:outline-none backdrop-blur-md transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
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

      {/* Right Zone: Settings + MIDI Mapping + Pads + Overflow */}
      <div className="flex items-center gap-2.5 shrink-0">
        {/* Settings Button (Audio / MIDI / VST3 exclusively here) */}
        <button
          onClick={onOpenSettings}
          className="flex items-center justify-center w-[42px] h-[42px] rounded-xl bg-[#0b1322]/75 hover:bg-[#101c30]/85 border border-white/[0.11] text-slate-200 hover:text-white backdrop-blur-md transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] cursor-pointer"
          title="Configurações de Áudio / MIDI / VST3"
        >
          <Settings className="w-[18px] h-[18px] stroke-[1.6]" />
        </button>

        {/* MIDI Mapping (Learn) Toggle Button right next to Settings */}
        <button
          type="button"
          onClick={() => setMidiLearnActive(!midiLearnActive)}
          className={`flex items-center justify-center w-[42px] h-[42px] rounded-xl border backdrop-blur-md transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] cursor-pointer ${
            midiLearnActive
              ? 'bg-amber-500/20 border-amber-400/70 text-amber-300 shadow-[0_0_16px_rgba(245,158,11,0.35)]'
              : 'bg-[#0b1322]/75 hover:bg-[#101c30]/85 border-white/[0.11] text-slate-200 hover:text-white'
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
            className={`flex items-center justify-center w-[42px] h-[42px] rounded-xl border backdrop-blur-md transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] cursor-pointer ${
              showPads
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300'
                : 'bg-[#0b1322]/75 hover:bg-[#101c30]/85 border-white/[0.11] text-slate-200 hover:text-white'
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
            className="flex items-center justify-center w-8 h-[42px] rounded-xl text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors"
            title="Mais opções"
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {overflowOpen && (
            <div className="absolute right-0 top-[48px] w-60 rounded-xl bg-[#0b1424]/95 border border-white/10 backdrop-blur-xl shadow-2xl py-2 z-50 text-[13px]">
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
};
