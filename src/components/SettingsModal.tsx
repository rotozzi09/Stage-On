import React from 'react';
import { AudioSettingsState, ChannelState, ConnectedMidiDevice } from '../types';
import { X, Cpu, HardDrive, Usb, RefreshCw, Sliders } from 'lucide-react';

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
  channels: ChannelState[];
  onUpdateChannel: (updated: ChannelState) => void;
  midiDevices: ConnectedMidiDevice[];
  selectedMidiDeviceId: string;
  onSelectMidiDevice: (deviceId: string) => void;
  midiAccessStatus: 'ready' | 'unsupported' | 'denied';
  onRefreshMidi: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  audioSettings,
  onUpdateAudioSettings,
  channels,
  onUpdateChannel,
  midiDevices,
  selectedMidiDeviceId,
  onSelectMidiDevice,
  midiAccessStatus,
  onRefreshMidi,
}) => {
  if (!isOpen) return null;

  const connectedControllers = midiDevices.filter((d) => d.state === 'connected');

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 select-none">
      <div className="bg-[#070f1e] border border-white/[0.12] rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[#050b16] border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-5 h-5 text-cyan-400" />
            <span className="font-bold text-slate-100 text-sm tracking-wide">
              Configurações de Controladores, Canais MIDI & Áudio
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
          {/* 1. Connected MIDI Controllers */}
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

            {midiAccessStatus === 'unsupported' ? (
              <div className="rounded-lg bg-[#050b16] border border-amber-400/25 px-3 py-2.5 text-[11px] text-amber-300">
                Navegador sem suporte a Web MIDI API para detecção USB automática.
              </div>
            ) : midiAccessStatus === 'denied' ? (
              <div className="rounded-lg bg-[#050b16] border border-red-400/25 px-3 py-2.5 text-[11px] text-red-300">
                Permissão de acesso MIDI negada pelo navegador. Libere o acesso MIDI e clique em Atualizar.
              </div>
            ) : connectedControllers.length === 0 ? (
              <div className="rounded-lg bg-[#050b16] border border-white/[0.07] px-3 py-3 text-[11px] text-slate-400">
                Nenhum controlador MIDI conectado no momento. Conecte um controlador USB/MIDI e clique em Atualizar.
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

          {/* 2. MIDI Channel Routing per Channel Card */}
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {channels.map((ch) => {
                const letter = CHANNEL_LETTERS[ch.id] || ch.id.toUpperCase();
                const label =
                  ch.presetName === 'Vazio' && ch.name === letter ? 'Vazio' : ch.name;
                return (
                  <div
                    key={ch.id}
                    className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg bg-[#050b16] border border-white/[0.07]"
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
                );
              })}
            </div>
          </div>

          {/* 3. Audio Device Settings */}
          <div className="space-y-3 bg-[#0a1426]/90 p-4 rounded-xl border border-white/[0.08]">
            <div className="flex items-center gap-2 text-cyan-300 font-bold">
              <HardDrive className="w-4 h-4" />
              <span>Configuração de Áudio</span>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-1 font-mono">
              <div className="space-y-1">
                <span className="text-slate-400 text-[11px]">Driver de Áudio</span>
                <select
                  value={audioSettings.deviceType}
                  onChange={(e) => onUpdateAudioSettings({ ...audioSettings, deviceType: e.target.value })}
                  className="w-full bg-[#050b16] text-slate-200 p-2 rounded-lg border border-white/[0.08]"
                >
                  <option value="CoreAudio">CoreAudio (macOS)</option>
                  <option value="ASIO">ASIO (Windows Ultra-Low Latency)</option>
                  <option value="WASAPI">WASAPI Exclusive (Windows)</option>
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400 text-[11px]">Dispositivo de Saída</span>
                <select
                  value={audioSettings.outputDeviceName}
                  onChange={(e) => onUpdateAudioSettings({ ...audioSettings, outputDeviceName: e.target.value })}
                  className="w-full bg-[#050b16] text-slate-200 p-2 rounded-lg border border-white/[0.08]"
                >
                  <option value="Default Output">Default Built-in / Audio Interface</option>
                  <option value="Universal Audio Apollo Twin USB">Universal Audio Apollo Twin USB</option>
                  <option value="Focusrite Scarlett 18i20 USB">Focusrite Scarlett 18i20 USB</option>
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400 text-[11px]">Sample Rate</span>
                <select
                  value={audioSettings.sampleRate}
                  onChange={(e) => onUpdateAudioSettings({ ...audioSettings, sampleRate: Number(e.target.value) })}
                  className="w-full bg-[#050b16] text-slate-200 p-2 rounded-lg border border-white/[0.08]"
                >
                  <option value={44100}>44.1 kHz</option>
                  <option value={48000}>48.0 kHz</option>
                  <option value={88200}>88.2 kHz</option>
                  <option value={96000}>96.0 kHz</option>
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400 text-[11px]">Buffer Size (Samples)</span>
                <select
                  value={audioSettings.bufferSize}
                  onChange={(e) => onUpdateAudioSettings({ ...audioSettings, bufferSize: Number(e.target.value) })}
                  className="w-full bg-[#050b16] text-slate-200 p-2 rounded-lg border border-white/[0.08]"
                >
                  <option value={64}>64 samples (Ultra-Low Latency)</option>
                  <option value={128}>128 samples</option>
                  <option value={256}>256 samples</option>
                  <option value={512}>512 samples</option>
                  <option value={1024}>1024 samples</option>
                </select>
              </div>
            </div>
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
