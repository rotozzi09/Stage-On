import React, { useRef } from 'react';
import { X, Plus, Trash2, Power, Sliders } from 'lucide-react';
import { Vst3PluginSlot } from '../types';

interface Vst3ModalProps {
  isOpen: boolean;
  onClose: () => void;
  vstPlugins: Vst3PluginSlot[];
  onAddVstPlugin: (plugin: Vst3PluginSlot) => void;
  onToggleBypass: (id: string) => void;
  onChangeMix: (id: string, mix: number) => void;
  onRemoveVstPlugin: (id: string) => void;
}

export const Vst3Modal: React.FC<Vst3ModalProps> = ({
  isOpen,
  onClose,
  vstPlugins,
  onAddVstPlugin,
  onToggleBypass,
  onChangeMix,
  onRemoveVstPlugin,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    Array.from(files).forEach((file, idx) => {
      const cleanName = file.name.replace(/\.(vst3|component|dll|so)$/i, '');
      onAddVstPlugin({
        id: `vst3-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName || file.name,
        fileName: file.name,
        target: 'master',
        bypassed: false,
        mix: 1.0,
      });
    });

    e.target.value = '';
  };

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

      <div className="bg-[#081224] border border-emerald-400/35 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[#050b16] border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="font-bold text-slate-100 text-sm tracking-wide">
                VST3 Plugin Host Rack — MASTER
              </h2>
              <p className="text-[11px] text-slate-400">
                Carregue plugins VST3 diretamente no barramento principal MASTER
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Fechar VST3"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Master Insert Action Bar (no channel selection) */}
        <div className="px-6 py-3.5 bg-[#071020] border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-300">
            Insert exclusivo do <span className="font-bold text-emerald-300 tracking-wider">MASTER</span>
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 h-9 px-4 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 text-xs font-bold tracking-wide transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Carregar Plugin VST3</span>
          </button>
        </div>

        {/* Loaded Master Plugins List */}
        <div className="p-6 overflow-y-auto space-y-3 flex-1 min-h-[240px]">
          {vstPlugins.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-xl border border-dashed border-white/[0.1] bg-black/20">
              <Sliders className="w-8 h-8 text-emerald-400/60 mb-2.5" />
              <div className="text-sm font-semibold text-slate-200">
                Nenhum plugin VST3 carregado
              </div>
              <p className="text-xs text-slate-400 max-w-md mt-1 leading-relaxed">
                Clique em <span className="text-emerald-300 font-semibold">Carregar Plugin VST3</span> para selecionar arquivos <span className="font-mono text-slate-300">.vst3</span> e inserir no Master.
              </p>
            </div>
          ) : (
            vstPlugins.map((plugin) => (
              <div
                key={plugin.id}
                className={`flex items-center justify-between gap-4 p-3.5 rounded-xl border transition-all ${
                  plugin.bypassed
                    ? 'bg-black/25 border-white/[0.06] opacity-65'
                    : 'bg-[#0c192e]/85 border-emerald-400/30'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white truncate">
                    <span className="truncate">{plugin.name}</span>
                    <span className="text-[11px] font-normal text-slate-400">·</span>
                    <span className="text-[11px] font-medium text-emerald-300 whitespace-nowrap">
                      MASTER
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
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

                {/* Bypass & Remove */}
                <div className="flex items-center gap-1.5 shrink-0">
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
                    title="Remover Plugin VST3"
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
