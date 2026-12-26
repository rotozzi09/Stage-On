import React, { useRef } from 'react';
import {
  AudioSettingsState,
  ChannelState,
  ConnectedMidiDevice,
  PerformanceSettingsState,
} from '../types';
import {
  X,
  Cpu,
  HardDrive,
  Usb,
  RefreshCw,
  Sliders,
  Gauge,
  Download,
  Upload,
  AlertOctagon,
  RotateCcw,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { FxKnob } from './FxKnob';

const CHANNEL_LETTERS: Record<string, string> = {
  ch1: 'S',
  ch2: 'T',
  ch3: 'A',
  ch4: 'G',
  ch5: 'E',
  ch6: 'O',
  ch7: 'N',
};

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  audioSettings: AudioSettingsState;
  onUpdateAudioSettings: (updated: AudioSettingsState) => void;
  performanceSettings: PerformanceSettingsState;
  onUpdatePerformanceSettings: (updated: PerformanceSettingsState) => void;
  onPanic: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onOpenNativeImport?: () => void;
  setlistName: string;
  onChangeSetlistName: (name: string) => void;
  backupFeedback?: { kind: 'ok' | 'warn' | 'error'; message: string; missingItems?: string[] } | null;
  channels: ChannelState[];
  onUpdateChannel: (updated: ChannelState) => void;
  midiDevices: ConnectedMidiDevice[];
  selectedMidiDeviceId: string;
  onSelectMidiDevice: (deviceId: string) => void;
  midiAccessStatus: 'ready' | 'unsupported' | 'denied';
  onRefreshMidi: () => void;
  onRefreshAudio: () => void;
  onOpenNativeAudioSettings?: () => void;
  onOpenAudioControlPanel?: () => void;
  isNativeApp?: boolean;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  audioSettings,
  onUpdateAudioSettings,
  performanceSettings,
  onUpdatePerformanceSettings,
  onPanic,
  onExportBackup,
  onImportBackup,
  onOpenNativeImport,
  setlistName,
  onChangeSetlistName,
  backupFeedback,
  channels,
  onUpdateChannel,
  midiDevices,
  selectedMidiDeviceId,
  onSelectMidiDevice,
  midiAccessStatus,
  onRefreshMidi,
  onRefreshAudio,
  onOpenNativeAudioSettings,
  onOpenAudioControlPanel,
  isNativeApp = false,
}) => {
  const tapTimesRef = useRef<number[]>([]);
  const backupInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const connectedControllers = midiDevices.filter((d) => d.state === 'connected');
  const eq = performanceSettings.masterEq;

  const handleTapTempo = () => {
    const now = performance.now();
    const recent = tapTimesRef.current.filter((t) => now - t < 2500);
    recent.push(now);
    tapTimesRef.current = recent.slice(-6);
    if (tapTimesRef.current.length >= 2) {
      let sum = 0;
      for (let i = 1; i < tapTimesRef.current.length; i++) {
        sum += tapTimesRef.current[i] - tapTimesRef.current[i - 1];
      }
      const avgMs = sum / (tapTimesRef.current.length - 1);
      if (avgMs > 180) {
        const nextBpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
        onUpdatePerformanceSettings({ ...performanceSettings, bpm: nextBpm });
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 select-none">
      <input
        ref={backupInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportBackup(f);
          e.target.value = '';
        }}
      />

      <div data-theme-surface="settings" className="bg-[#070f1e] border border-white/[0.12] rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[#050b16] border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-5 h-5 text-cyan-400" />
            <span className="font-bold text-slate-100 text-sm tracking-wide">
              Configurações de Palco, MIDI, EQ Master & Áudio
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto fluid-scroll space-y-5 text-slate-300 text-xs">
          {/* 1. Performance: BPM / Tap Tempo, Sync, Panic & 3-Band Master EQ */}
          <div className="space-y-3.5 bg-[#0a1426]/90 p-4 rounded-xl border border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-cyan-300 font-bold">
                <Gauge className="w-4 h-4" />
                <span>Palco: BPM, Sincronia, EQ Master & Panic</span>
              </div>
              <button
                type="button"
                onClick={onPanic}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-400/45 text-red-200 text-[11px] font-bold transition-colors cursor-pointer"
                title="Silencia todas as notas presas e solta o pedal sustain imediatamente"
              >
                <AlertOctagon className="w-3.5 h-3.5" />
                <span>Panic (All Notes Off)</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 bg-[#050b16] p-3 rounded-lg border border-white/[0.07]">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400 font-mono">BPM</span>
                <input
                  type="number"
                  min={40}
                  max={240}
                  value={performanceSettings.bpm}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) {
                      onUpdatePerformanceSettings({
                        ...performanceSettings,
                        bpm: Math.max(40, Math.min(240, Math.round(v))),
                      });
                    }
                  }}
                  className="w-16 bg-[#0b1424] text-cyan-200 border border-white/[0.14] rounded-md px-2 py-1 text-xs font-mono font-bold text-center focus:outline-none focus:border-cyan-400/60"
                />
                <button
                  type="button"
                  onClick={handleTapTempo}
                  className="px-3 py-1 rounded-md bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/45 text-cyan-200 text-[11px] font-bold tracking-wider cursor-pointer active:scale-95 transition-all"
                >
                  TAP
                </button>
              </div>

              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={performanceSettings.syncDelayToBpm}
                  onChange={(e) =>
                    onUpdatePerformanceSettings({
                      ...performanceSettings,
                      syncDelayToBpm: e.target.checked,
                    })
                  }
                  className="accent-cyan-400 cursor-pointer"
                />
                <span>Sincronizar Delay ao BPM</span>
              </label>

              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={performanceSettings.syncMagic1ToBpm}
                  onChange={(e) =>
                    onUpdatePerformanceSettings({
                      ...performanceSettings,
                      syncMagic1ToBpm: e.target.checked,
                    })
                  }
                  className="accent-amber-400 cursor-pointer"
                />
                <span>Sincronizar Magic FX 1</span>
              </label>
            </div>

            {/* 3-Band Master EQ */}
            <div className="bg-[#050b16] p-3 rounded-lg border border-white/[0.07] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-200">
                  EQ Master (3 Bandas)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePerformanceSettings({
                      ...performanceSettings,
                      masterEq: { lowDb: 0, midDb: 0, highDb: 0 },
                    })
                  }
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[10px] text-slate-300 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
              <div className="grid grid-cols-3 gap-3 pt-1">
                {[
                  { key: 'lowDb' as const, label: 'GRAVE · 160 Hz', value: eq.lowDb },
                  { key: 'midDb' as const, label: 'MÉDIO · 1 kHz', value: eq.midDb },
                  { key: 'highDb' as const, label: 'AGUDO · 5.5 kHz', value: eq.highDb },
                ].map((band) => {
                  const norm = Math.max(0, Math.min(1, (band.value + 12) / 24));
                  const formatted = `${band.value > 0 ? '+' : ''}${band.value.toFixed(1)} dB`;
                  return (
                    <div key={band.key} className="flex justify-center py-1">
                      <FxKnob
                        label={band.label}
                        valueDisplay={formatted}
                        norm={norm}
                        defaultNorm={0.5}
                        accentColor={band.value === 0 ? '#94a3b8' : '#22d3ee'}
                        onChangeNorm={(nextNorm) => {
                          const rawDb = nextNorm * 24 - 12;
                          const snappedDb = Math.round(rawDb * 2) / 2;
                          onUpdatePerformanceSettings({
                            ...performanceSettings,
                            masterEq: { ...eq, [band.key]: Math.max(-12, Math.min(12, snappedDb)) },
                          });
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-400 pt-0.5">
              <span>
                Expressões MIDI nativas ativas: <strong className="text-slate-200">Sustain (CC64)</strong> · <strong className="text-slate-200">Modulation (CC1)</strong> · <strong className="text-slate-200">Expressão (CC11)</strong> · <strong className="text-slate-200">Pitch Bend (±2 st)</strong>
              </span>
            </div>
          </div>

          {/* 2. Connected MIDI Controllers */}
          <div className="space-y-3 bg-[#0a1426]/90 p-4 rounded-xl border border-white/[0.08]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-cyan-300 font-bold">
                <Usb className="w-4 h-4" />
                <span>Controladores MIDI Conectados</span>
              </div>
              <button
                type="button"
                onClick={onRefreshMidi}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] text-slate-200 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-cyan-300" />
                <span>Atualizar</span>
              </button>
            </div>

            {midiAccessStatus === 'unsupported' && connectedControllers.length === 0 ? (
              <div className="rounded-lg bg-[#050b16] border border-amber-400/25 px-3 py-2.5 text-[11px] text-amber-300">
                Nenhum controlador MIDI detectado automaticamente neste ambiente. Conecte via USB ou interface USB-MIDI (5 pinos DIN) e clique em Atualizar.
              </div>
            ) : midiAccessStatus === 'denied' && connectedControllers.length === 0 ? (
              <div className="rounded-lg bg-[#050b16] border border-red-400/25 px-3 py-2.5 text-[11px] text-red-300">
                Permissão de acesso MIDI negada pelo sistema. Libere o acesso MIDI e clique em Atualizar.
              </div>
            ) : connectedControllers.length === 0 ? (
              <div className="rounded-lg bg-[#050b16] border border-white/[0.07] px-3 py-3 text-[11px] text-slate-400">
                Nenhum controlador MIDI conectado no momento. Teclados USB, Bluetooth MIDI e MIDI tradicional de 5 pinos (via adaptador USB-MIDI ou interface de áudio) aparecem aqui automaticamente ao conectar.
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => onSelectMidiDevice('all')}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-left transition-all cursor-pointer ${
                    selectedMidiDeviceId === 'all'
                      ? 'bg-cyan-500/15 border-cyan-400/50 text-white'
                      : 'bg-[#050b16] border-white/[0.07] text-slate-300 hover:border-white/[0.18]'
                  }`}
                >
                  <span className="font-semibold">Todos os controladores conectados ({connectedControllers.length})</span>
                  <span className="text-[10px] font-mono text-cyan-300">
                    {selectedMidiDeviceId === 'all' ? 'ATIVO' : 'SELECIONAR'}
                  </span>
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {connectedControllers.map((dev) => {
                    const isSelected = selectedMidiDeviceId === dev.id;
                    return (
                      <button
                        key={dev.id}
                        type="button"
                        onClick={() => onSelectMidiDevice(dev.id)}
                        className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-cyan-500/15 border-cyan-400/50 text-white'
                            : 'bg-[#050b16] border-white/[0.07] text-slate-200 hover:border-white/[0.18]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold truncate">{dev.name}</div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {dev.manufacturer || 'Controlador USB MIDI'}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-[9.5px] font-mono font-bold text-emerald-300 shrink-0">
                          CONECTADO
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 3. MIDI Channel Routing per Channel Card */}
          <div className="space-y-3 bg-[#0a1426]/90 p-4 rounded-xl border border-white/[0.08]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-cyan-300 font-bold">
                <Sliders className="w-4 h-4" />
                <span>Canais MIDI (S · T · A · G · E · O · N)</span>
              </div>
              <span className="text-[10px] font-mono text-slate-400">
                Recepção Omni ou Canal 1–16 por card
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {channels.map((ch) => {
                const letter = CHANNEL_LETTERS[ch.id] || ch.id.toUpperCase();
                const label =
                  ch.presetName === 'Vazio' && ch.name === letter ? 'Vazio' : ch.name;
                const octShift =
                  typeof ch.plusOctaveShift === 'number' && ch.plusOctaveShift !== 0
                    ? ch.plusOctaveShift
                    : 1;
                const decShift = octShift === 1 ? -1 : Math.max(-3, octShift - 1);
                const incShift = octShift === -1 ? 1 : Math.min(3, octShift + 1);
                const plusOct = Boolean(ch.plusOctave);
                return (
                  <div
                    key={ch.id}
                    className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2 rounded-lg bg-[#050b16] border border-white/[0.07]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span className="w-6 h-6 rounded-md bg-white/[0.08] border border-white/[0.12] flex items-center justify-center text-[11px] font-extrabold text-white shrink-0">
                        {letter}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] font-semibold text-slate-100 truncate">
                          {label}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 truncate">
                          Split: {ch.splitLo}–{ch.splitHi}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {/* Dobrar Oitava checkbox toggle */}
                      <label
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[10.5px] font-semibold cursor-pointer transition-all whitespace-nowrap ${
                          plusOct
                            ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 shadow-[0_0_10px_rgba(52,211,153,0.22)]'
                            : 'bg-[#0b1424] border-white/[0.12] text-slate-300 hover:border-white/[0.24]'
                        }`}
                        title="Soma uma oitava acima ou abaixo mantendo a tecla original (ex.: C2 toca C2 + C3 ou C2 + C1)"
                      >
                        <input
                          type="checkbox"
                          checked={plusOct}
                          onChange={(e) =>
                            onUpdateChannel({
                              ...ch,
                              plusOctave: e.target.checked,
                              plusOctaveShift: octShift,
                            })
                          }
                          className="accent-emerald-400 rounded cursor-pointer"
                        />
                        <span>Dobrar Oitava</span>
                      </label>

                      {/* Layered Octave Offset Arrows (-3..-1, +1..+3) */}
                      <div
                        className="flex items-center rounded-md bg-[#0b1424] border border-white/[0.12] overflow-hidden"
                        title="Escolher oitava somada à nota tocada (-3 a +3, sem alterar a tecla original)"
                      >
                        <button
                          type="button"
                          disabled={octShift <= -3}
                          onClick={() =>
                            onUpdateChannel({
                              ...ch,
                              plusOctaveShift: decShift,
                            })
                          }
                          className="px-1.5 py-1 text-slate-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          title="Diminuir 1 oitava na camada somada"
                          aria-label={`Diminuir 1 oitava na camada somada do canal ${letter}`}
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateChannel({ ...ch, plusOctaveShift: 1 })}
                          className={`min-w-[30px] px-1 py-1 text-[10.5px] font-mono font-bold tabular-nums border-x border-white/[0.1] transition-colors cursor-pointer ${
                            plusOct
                              ? 'text-emerald-300 bg-emerald-500/10'
                              : 'text-cyan-300 hover:text-white'
                          }`}
                          title="Oitava somada junto com a nota (clique para voltar a +1)"
                        >
                          {octShift > 0 ? `+${octShift}` : octShift}
                        </button>
                        <button
                          type="button"
                          disabled={octShift >= 3}
                          onClick={() =>
                            onUpdateChannel({
                              ...ch,
                              plusOctaveShift: incShift,
                            })
                          }
                          className="px-1.5 py-1 text-slate-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          title="Aumentar 1 oitava na camada somada"
                          aria-label={`Aumentar 1 oitava na camada somada do canal ${letter}`}
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <select
                        value={ch.midiChannel}
                        onChange={(e) => {
                          const val = e.target.value;
                          onUpdateChannel({
                            ...ch,
                            midiChannel: val === 'omni' ? 'omni' : Number(val),
                          });
                        }}
                        className="bg-[#0b1424] text-cyan-200 border border-white/[0.12] rounded-md px-2 py-1 text-[11px] font-mono cursor-pointer shrink-0"
                      >
                        <option value="omni">Omni</option>
                        {Array.from({ length: 16 }, (_, i) => i + 1).map((num) => (
                          <option key={num} value={num}>
                            Ch {num}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4. Audio Device Settings (real automatic hardware detection + ASIO4ALL support) */}
          <div className="space-y-3 bg-[#0a1426]/90 p-4 rounded-xl border border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-cyan-300 font-bold">
                <HardDrive className="w-4 h-4" />
                <span>Configuração de Áudio</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isNativeApp &&
                  audioSettings.isStandalone &&
                  (audioSettings.hasControlPanel || audioSettings.deviceType === 'ASIO') &&
                  onOpenAudioControlPanel && (
                    <button
                      type="button"
                      onClick={onOpenAudioControlPanel}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-[11px] text-emerald-200 font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Painel ASIO
                    </button>
                  )}
                {isNativeApp && audioSettings.isStandalone && onOpenNativeAudioSettings && (
                  <button
                    type="button"
                    onClick={onOpenNativeAudioSettings}
                    className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-[11px] text-cyan-200 font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Painel Nativo
                  </button>
                )}
                <button
                  type="button"
                  onClick={onRefreshAudio}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-cyan-300" />
                  <span>Detectar</span>
                </button>
              </div>
            </div>

            {isNativeApp && !audioSettings.isStandalone && (
              <div className="rounded-lg bg-[#050b16] border border-cyan-400/25 px-3 py-2 text-[11px] text-cyan-200">
                Modo Plugin (VST3 / AU): o Sample Rate e o Buffer Size são definidos pela DAW / host atual.
              </div>
            )}

            {isNativeApp &&
              audioSettings.isStandalone &&
              audioSettings.deviceType === 'Windows Audio' &&
              audioSettings.sampleRates.length <= 1 &&
              audioSettings.bufferSizes.length <= 1 && (
                <div className="rounded-lg bg-[#050b16] border border-amber-400/30 px-3 py-2.5 text-[11px] text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    O driver <strong>Windows Audio (Shared)</strong> trava Sample Rate e Buffer Size no padrão do mixer do Windows. Para ajustar livremente com baixa latência:
                  </span>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {audioSettings.deviceTypes.includes('ASIO') && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateAudioSettings({
                            ...audioSettings,
                            deviceType: 'ASIO',
                            outputDeviceName: '',
                          })
                        }
                        className="px-2.5 py-1 rounded-md bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-100 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        Usar ASIO / ASIO4ALL
                      </button>
                    )}
                    {audioSettings.deviceTypes.includes('Windows Audio (Exclusive Mode)') && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateAudioSettings({
                            ...audioSettings,
                            deviceType: 'Windows Audio (Exclusive Mode)',
                            outputDeviceName: '',
                          })
                        }
                        className="px-2.5 py-1 rounded-md bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/45 text-cyan-100 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        Modo Exclusivo
                      </button>
                    )}
                  </div>
                </div>
              )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 font-mono">
              <div className="space-y-1">
                <span className="text-slate-400 text-[11px]">Driver de Áudio</span>
                <select
                  value={audioSettings.deviceType}
                  disabled={audioSettings.deviceTypes.length === 0 || (isNativeApp && !audioSettings.isStandalone)}
                  onChange={(e) =>
                    onUpdateAudioSettings({
                      ...audioSettings,
                      deviceType: e.target.value,
                      outputDeviceName: '',
                    })
                  }
                  className="w-full bg-[#050b16] text-slate-200 p-2 rounded-lg border border-white/[0.08] disabled:opacity-60"
                >
                  {audioSettings.deviceTypes.length === 0 ? (
                    <option value="">Padrão do sistema</option>
                  ) : (
                    audioSettings.deviceTypes.map((dt) => (
                      <option key={dt} value={dt}>
                        {dt}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400 text-[11px]">Dispositivo de Saída (ASIO4ALL · USB · Sistema)</span>
                <select
                  value={audioSettings.outputDeviceName}
                  disabled={audioSettings.outputDevices.length === 0 || (isNativeApp && !audioSettings.isStandalone)}
                  onChange={(e) => onUpdateAudioSettings({ ...audioSettings, outputDeviceName: e.target.value })}
                  className="w-full bg-[#050b16] text-slate-200 p-2 rounded-lg border border-white/[0.08] disabled:opacity-60"
                >
                  {audioSettings.outputDevices.length === 0 ? (
                    <option value="">Nenhum dispositivo listado — clique em Detectar</option>
                  ) : (
                    audioSettings.outputDevices.map((dev) => (
                      <option key={dev} value={dev}>
                        {dev}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400 text-[11px]">Sample Rate</span>
                <select
                  value={audioSettings.sampleRate}
                  disabled={
                    (isNativeApp && !audioSettings.isStandalone) ||
                    (isNativeApp && audioSettings.isStandalone && audioSettings.sampleRates.length <= 1)
                  }
                  onChange={(e) => onUpdateAudioSettings({ ...audioSettings, sampleRate: Number(e.target.value) })}
                  className="w-full bg-[#050b16] text-slate-200 p-2 rounded-lg border border-white/[0.08] disabled:opacity-60 tabular-nums"
                >
                  {(audioSettings.sampleRates.length > 0 ? audioSettings.sampleRates : [44100, 48000, 88200, 96000]).map((sr) => (
                    <option key={sr} value={sr}>
                      {(sr / 1000).toFixed(1)} kHz
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400 text-[11px]">Buffer Size (Samples)</span>
                <select
                  value={audioSettings.bufferSize}
                  disabled={
                    (isNativeApp && !audioSettings.isStandalone) ||
                    (isNativeApp && audioSettings.isStandalone && audioSettings.bufferSizes.length <= 1)
                  }
                  onChange={(e) => onUpdateAudioSettings({ ...audioSettings, bufferSize: Number(e.target.value) })}
                  className="w-full bg-[#050b16] text-slate-200 p-2 rounded-lg border border-white/[0.08] disabled:opacity-60 tabular-nums"
                >
                  {(audioSettings.bufferSizes.length > 0 ? audioSettings.bufferSizes : [64, 128, 256, 512, 1024]).map((bs) => (
                    <option key={bs} value={bs}>
                      {bs} samples{bs <= 64 ? ' (Ultra-Low Latency)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <p className="text-[10.5px] text-slate-400 leading-relaxed pt-0.5">
              Interfaces USB, driver ASIO4ALL / ASIO nativo, saídas Bluetooth e dispositivos integrados são reconhecidos automaticamente. Controladores MIDI de 5 pinos (DIN) via USB-MIDI aparecem na seção acima.
            </p>
          </div>

          {/* 5. Conjuntos de Presets (Setlists) & Backup Completo */}
          <div className="bg-[#0a1426]/90 p-4 rounded-xl border border-white/[0.08] space-y-3">
            <div>
              <div className="text-cyan-300 font-bold text-xs">
                Conjuntos de Presets & Backup (Windows ↔ macOS)
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Dê um nome ao conjunto (ex.: Casamento XYZ) para salvar os 8 presets com seus timbres, FX, splits, pads, MIDI, BPM, EQ Master e rack VST3/AU.
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={setlistName}
                onChange={(e) => onChangeSetlistName(e.target.value)}
                placeholder="Nome do conjunto (ex.: Casamento XYZ)"
                maxLength={80}
                className="flex-1 min-w-[200px] h-[34px] px-3 rounded-lg bg-[#050b16] border border-white/[0.12] focus:border-cyan-400/60 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                aria-label="Nome do conjunto de presets"
              />
              <button
                type="button"
                onClick={onExportBackup}
                className="flex items-center gap-1.5 h-[34px] px-3.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-emerald-200 text-[11px] font-bold cursor-pointer transition-colors shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isNativeApp && onOpenNativeImport) {
                    onOpenNativeImport();
                  } else {
                    backupInputRef.current?.click();
                  }
                }}
                className="flex items-center gap-1.5 h-[34px] px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.14] text-slate-100 text-[11px] font-bold cursor-pointer transition-colors shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Importar</span>
              </button>
            </div>

            {backupFeedback && (
              <div
                role="status"
                className={`rounded-lg px-3 py-2 text-[11px] border leading-relaxed ${
                  backupFeedback.kind === 'error'
                    ? 'bg-red-500/15 border-red-400/45 text-red-200'
                    : backupFeedback.kind === 'warn'
                    ? 'bg-amber-500/15 border-amber-400/45 text-amber-100'
                    : 'bg-emerald-500/15 border-emerald-400/45 text-emerald-100'
                }`}
              >
                <div className="font-semibold">{backupFeedback.message}</div>
                {backupFeedback.missingItems && backupFeedback.missingItems.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 text-[10.5px] font-mono opacity-90 max-h-24 overflow-y-auto fluid-scroll">
                    {backupFeedback.missingItems.map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-end px-6 py-3 bg-[#050b16] border-t border-white/[0.08]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-bold transition-all cursor-pointer"
          >
            Salvar e Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
