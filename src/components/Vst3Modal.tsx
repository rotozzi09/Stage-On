import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, Trash2, Power, Sliders, Search, ExternalLink, RefreshCw } from 'lucide-react';
import { ChannelState, Vst3PluginSlot } from '../types';
import {
  isNativeJuce,
  nativeListInstalledPlugins,
  nativeLoadPluginByPath,
  nativeOpenPluginEditor,
  nativePickPluginFile,
  NativeInstalledPlugin,
} from '../utils/nativeBridge';

const CHANNEL_LETTERS: Record<string, string> = {
  ch1: 'S',
  ch2: 'T',
  ch3: 'A',
  ch4: 'G',
  ch5: 'E',
  ch6: 'O',
  ch7: 'N',
};

interface Vst3ModalProps {
  isOpen: boolean;
  onClose: () => void;
  vstPlugins: Vst3PluginSlot[];
  channels: ChannelState[];
  onUpdateChannel: (updated: ChannelState) => void;
  onAddVstPlugin: (plugin: Vst3PluginSlot) => void;
  onToggleBypass: (id: string) => void;
  onChangeMix: (id: string, mix: number) => void;
  onRemoveVstPlugin: (id: string) => void;
}

export const Vst3Modal: React.FC<Vst3ModalProps> = ({
  isOpen,
  onClose,
  vstPlugins,
  channels,
  onUpdateChannel,
  onAddVstPlugin,
  onToggleBypass,
  onChangeMix,
  onRemoveVstPlugin,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [installed, setInstalled] = useState<NativeInstalledPlugin[]>([]);
  const [showInstalled, setShowInstalled] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const native = isNativeJuce();

  const refreshInstalled = async () => {
    if (!native) return;
    setLoadingList(true);
    setErrorMsg(null);
    const list = await nativeListInstalledPlugins();
    setInstalled(list);
    setLoadingList(false);
  };

  useEffect(() => {
    if (isOpen && native && installed.length === 0) {
      void refreshInstalled();
    }
    if (!isOpen) {
      setErrorMsg(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, native]);

  if (!isOpen) return null;

  const handleLoadNativePick = async () => {
    setErrorMsg(null);
    setBusyPath('__pick__');
    const res = await nativePickPluginFile();
    setBusyPath(null);
    if (res.cancelled) return;
    if (!res.ok || !res.plugin) {
      setErrorMsg(res.error || 'Falha ao carregar o plugin VST3 / AU.');
      return;
    }
    onAddVstPlugin({
      id: res.plugin.id,
      name: res.plugin.name,
      fileName: res.plugin.path.split(/[\\/]/).pop() || res.plugin.name,
      manufacturer: res.plugin.manufacturer,
      format: res.plugin.format,
      path: res.plugin.path,
      hasEditor: res.plugin.hasEditor,
      target: 'fxbus',
      bypassed: res.plugin.bypassed,
      mix: res.plugin.mix,
    });
  };

  const handleLoadInstalled = async (entry: NativeInstalledPlugin) => {
    setErrorMsg(null);
    setBusyPath(entry.path);
    const res = await nativeLoadPluginByPath(entry.path);
    setBusyPath(null);
    if (!res.ok || !res.plugin) {
      setErrorMsg(res.error || `Falha ao carregar ${entry.name}.`);
      return;
    }
    onAddVstPlugin({
      id: res.plugin.id,
      name: res.plugin.name,
      fileName: res.plugin.path.split(/[\\/]/).pop() || res.plugin.name,
      manufacturer: res.plugin.manufacturer,
      format: res.plugin.format,
      path: res.plugin.path,
      hasEditor: res.plugin.hasEditor,
      target: 'fxbus',
      bypassed: res.plugin.bypassed,
      mix: res.plugin.mix,
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    Array.from(files).forEach((file, idx) => {
      const cleanName = file.name.replace(/\.(vst3|component|dll|so)$/i, '');
      const isAu = /\.component$/i.test(file.name);
      onAddVstPlugin({
        id: `vst3-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName || file.name,
        fileName: file.name,
        format: isAu ? 'AU' : 'VST3',
        target: 'fxbus',
        bypassed: false,
        mix: 1.0,
      });
    });

    e.target.value = '';
  };

  const handleOpenEditor = async (id: string) => {
    setErrorMsg(null);
    const res = await nativeOpenPluginEditor(id);
    if (!res.ok) {
      setErrorMsg(res.error || 'Nao foi possivel abrir a interface do plugin.');
    }
  };

  const filteredInstalled = installed.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.format.toLowerCase().includes(q);
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".vst3,.component,.dll,.so"
        onChange={handleFileChange}
        className="hidden"
      />

      <div data-theme-surface="vst3" className="bg-[#081224] border border-emerald-400/35 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[#050b16] border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="font-bold text-slate-100 text-sm tracking-wide">
                VST3 / AU Plugin Host Rack
              </h2>
              <p className="text-[11px] text-slate-400">
                Carregue plugins VST3 (Win/Mac) ou AUv2 .component (Mac) — ex.: Strymon BigSky
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Fechar VST3 / AU"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Bar + Quick STAGEON Routing Matrix */}
        <div className="px-6 py-3 bg-[#071020] border-b border-white/[0.06] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] text-slate-400 mr-1">Canais ativos:</span>
              {channels.map((ch) => {
                const letter = CHANNEL_LETTERS[ch.id] || ch.id.toUpperCase();
                const isOn = Boolean(ch.vst3Enabled);
                return (
                  <button
                    key={ch.id}
                    type="button"
                    disabled={!ch.power}
                    onClick={() => onUpdateChannel({ ...ch, vst3Enabled: !isOn })}
                    className={`h-7 min-w-[30px] px-2 rounded-md text-[11px] font-bold border transition-all ${
                      !ch.power
                        ? 'bg-white/[0.02] border-white/[0.05] text-slate-600 cursor-not-allowed opacity-50'
                        : isOn
                        ? 'bg-emerald-500/25 border-emerald-400/70 text-emerald-200 shadow-[0_0_8px_rgba(52,211,153,0.28)] cursor-pointer'
                        : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.1] text-slate-300 cursor-pointer'
                    }`}
                    title={`${ch.name}${ch.presetName && ch.presetName !== 'Vazio' ? ` (${ch.presetName})` : ''} · Clique para ativar/desativar Effect VST3`}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {native && (
                <button
                  type="button"
                  onClick={() => setShowInstalled((v) => !v)}
                  className={`flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
                    showInstalled
                      ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                      : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.12] text-slate-200'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Instalados ({installed.length})</span>
                </button>
              )}

              <button
                type="button"
                disabled={busyPath === '__pick__'}
                onClick={() => {
                  if (native) void handleLoadNativePick();
                  else fileInputRef.current?.click();
                }}
                className="flex items-center gap-2 h-8 px-3.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 text-xs font-bold tracking-wide transition-all cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>{busyPath === '__pick__' ? 'Abrindo...' : 'Carregar VST3 / AU'}</span>
              </button>
            </div>
          </div>

          {channels.some((c) => c.power && c.vst3Enabled) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
              {channels
                .filter((c) => c.power && c.vst3Enabled)
                .map((ch) => (
                  <div
                    key={ch.id}
                    className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#050b16] border border-emerald-400/25"
                  >
                    <span className="text-[10.5px] font-bold text-emerald-300 w-4">
                      {CHANNEL_LETTERS[ch.id] || ch.id}
                    </span>
                    <span className="text-[10.5px] text-slate-200 truncate flex-1">{ch.name}</span>
                    <span className="text-[9.5px] font-mono text-slate-400">SEND</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={ch.vst3Send ?? 1}
                      onChange={(e) =>
                        onUpdateChannel({ ...ch, vst3Send: Number(e.target.value) })
                      }
                      className="w-20 accent-emerald-400 cursor-pointer"
                    />
                    <span className="text-[10px] font-mono tabular-nums text-emerald-200 w-8 text-right">
                      {Math.round((ch.vst3Send ?? 1) * 100)}%
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="mx-6 mt-3 px-3.5 py-2.5 rounded-lg bg-red-500/15 border border-red-400/40 text-red-200 text-[11px] flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-red-300 hover:text-white font-bold cursor-pointer"
            >
              OK
            </button>
          </div>
        )}

        {/* Installed Plugins Browser (Native only) */}
        {native && showInstalled && (
          <div className="mx-6 mt-3 p-3 rounded-xl bg-[#050b16] border border-cyan-400/25 space-y-2 max-h-52 flex flex-col">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar plugin instalado (ex.: BigSky, Valhalla...)"
                className="flex-1 bg-[#0a162a] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
              />
              <button
                type="button"
                onClick={() => void refreshInstalled()}
                className="h-8 w-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] flex items-center justify-center text-slate-300 cursor-pointer"
                title="Atualizar lista"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="overflow-y-auto space-y-1 pr-1 flex-1">
              {loadingList ? (
                <div className="text-[11px] text-slate-400 py-3 text-center">Listando plugins...</div>
              ) : filteredInstalled.length === 0 ? (
                <div className="text-[11px] text-slate-400 py-3 text-center">
                  Nenhum plugin VST3/AU encontrado nas pastas padrão.
                </div>
              ) : (
                filteredInstalled.map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    disabled={busyPath === item.path}
                    onClick={() => void handleLoadInstalled(item)}
                    className="w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-emerald-500/15 border border-white/[0.05] hover:border-emerald-400/40 text-left transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <span className="text-xs text-slate-100 truncate">{item.name}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 shrink-0">
                      {busyPath === item.path ? '...' : item.format}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Loaded Plugins List */}
        <div className="p-6 overflow-y-auto space-y-3 flex-1 min-h-[220px]">
          {vstPlugins.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-xl border border-dashed border-white/[0.1] bg-black/20">
              <Sliders className="w-8 h-8 text-emerald-400/60 mb-2.5" />
              <div className="text-sm font-semibold text-slate-200">
                Nenhum plugin VST3 / AU carregado
              </div>
              <p className="text-xs text-slate-400 max-w-md mt-1 leading-relaxed">
                Carregue um arquivo <span className="font-mono text-slate-300">.vst3</span> ou <span className="font-mono text-slate-300">.component</span> (AUv2 no Mac). Depois habilite <span className="text-emerald-300 font-semibold">EFFECT VST3</span> dentro do <span className="text-cyan-300 font-semibold">Layer FX</span> dos canais onde ele deve atuar.
              </p>
            </div>
          ) : (
            vstPlugins.map((plugin) => (
              <div
                key={plugin.id}
                className={`flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border transition-all ${
                  plugin.bypassed
                    ? 'bg-black/25 border-white/[0.06] opacity-65'
                    : 'bg-[#0c192e]/85 border-emerald-400/30'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white truncate">
                    <span className="truncate">{plugin.name}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 shrink-0">
                      {plugin.format || 'VST3'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                    {plugin.manufacturer ? `${plugin.manufacturer} · ` : ''}
                    {plugin.fileName}
                  </div>
                </div>

                {/* Mix Control */}
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] font-mono text-slate-400 w-7">MIX</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={plugin.mix}
                    onChange={(e) => onChangeMix(plugin.id, Number(e.target.value))}
                    className="w-20 accent-emerald-400 cursor-pointer"
                  />
                  <span className="text-[11px] font-mono tabular-nums text-slate-200 w-9 text-right">
                    {Math.round(plugin.mix * 100)}%
                  </span>
                </div>

                {/* Open UI, Bypass & Remove */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {native && (plugin.hasEditor ?? true) && (
                    <button
                      type="button"
                      onClick={() => void handleOpenEditor(plugin.id)}
                      className="h-8 px-2.5 rounded-lg text-[11px] font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/40 flex items-center gap-1 transition-all cursor-pointer"
                      title="Abrir janela gráfica do plugin"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>UI</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onToggleBypass(plugin.id)}
                    className={`h-8 px-2.5 rounded-lg text-[11px] font-bold border flex items-center gap-1 transition-all cursor-pointer ${
                      plugin.bypassed
                        ? 'bg-white/[0.05] text-slate-400 border-white/[0.1]'
                        : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                    }`}
                    title={plugin.bypassed ? 'Ativar Plugin' : 'Bypass Plugin'}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{plugin.bypassed ? 'BYPASS' : 'ATIVO'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveVstPlugin(plugin.id)}
                    className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-red-400 hover:bg-red-500/10 border border-transparent hover:border-red-400/30 transition-colors cursor-pointer"
                    title="Remover Plugin"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3.5 bg-[#050b16] border-t border-white/[0.08]">
          <span className="text-[11px] font-mono tabular-nums text-slate-400">
            {vstPlugins.filter((p) => !p.bypassed).length} ativo(s) · {vstPlugins.length} carregado(s)
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-emerald-500/85 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
};
