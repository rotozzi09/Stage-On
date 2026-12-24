import React, { useState, useEffect } from 'react';
import { FilePlus, FolderPlus, Music, Trash2, X } from 'lucide-react';
import {
  TIMBRE_CATEGORIES,
  TimbreCategoryId,
  TimbreFileEntry,
  TimbreFolder,
} from '../types';

interface TimbrePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  channelName: string;
  initialCategory?: TimbreCategoryId;
  folders: TimbreFolder[];
  onSelectTimbre: (entry: TimbreFileEntry) => void;
  onAddFolder: (categoryId: TimbreCategoryId) => void;
  onAddFiles?: (categoryId: TimbreCategoryId) => void;
  onPickNativeFile?: (categoryId: TimbreCategoryId) => void;
  onClearChannel: () => void;
}

export const TimbrePickerModal: React.FC<TimbrePickerModalProps> = ({
  isOpen,
  onClose,
  channelName,
  initialCategory,
  folders,
  onSelectTimbre,
  onAddFolder,
  onAddFiles,
  onPickNativeFile,
  onClearChannel,
}) => {
  const [activeCat, setActiveCat] = useState<TimbreCategoryId>(initialCategory || 'pianos');

  useEffect(() => {
    if (isOpen && initialCategory) {
      setActiveCat(initialCategory);
    }
  }, [isOpen, initialCategory]);

  if (!isOpen) return null;

  const activeCategoryMeta =
    TIMBRE_CATEGORIES.find((c) => c.id === activeCat) || TIMBRE_CATEGORIES[0];

  const categoryFolders = folders.filter((f) => f.categoryId === activeCat);
  const categoryFiles = categoryFolders.flatMap((folder) =>
    folder.files.map((file) => ({ file, folderName: folder.name }))
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div data-theme-surface="timbre-picker" className="bg-[#070f1e]/95 border border-white/[0.12] rounded-2xl w-full max-w-3xl h-[75vh] overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[#091428]/90 border-b border-white/[0.08] shrink-0">
          <div className="min-w-0">
            <h2 className="font-semibold text-white text-sm tracking-wide truncate">
              Carregar Timbre · {channelName}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                onClearChannel();
                onClose();
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-red-500/15 border border-white/[0.08] hover:border-red-400/30 text-slate-300 hover:text-red-300 text-xs transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpar canal</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
              title="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content: Category list + Timbres */}
        <div className="flex-1 min-h-0 flex">
          {/* Categories */}
          <div className="w-52 shrink-0 border-r border-white/[0.08] bg-[#060d1a]/70 p-2.5 overflow-y-auto fluid-scroll space-y-1">
            {TIMBRE_CATEGORIES.map((cat) => {
              const count = folders
                .filter((f) => f.categoryId === cat.id)
                .reduce((sum, f) => sum + f.files.length, 0);
              const isActive = cat.id === activeCat;

              return (
                <button
                  key={cat.id}
                  onClick={() => setActiveCat(cat.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-cyan-500/20 text-white border border-cyan-400/40'
                      : 'text-slate-300 hover:text-white hover:bg-white/[0.05] border border-transparent'
                  }`}
                >
                  <span className="truncate">{cat.label}</span>
                  <span className="text-[10px] font-mono tabular-nums text-slate-400 ml-2">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Files in active category */}
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex items-center justify-between px-5 py-3 border-b border-white/[0.06]">
              <span className="text-xs font-semibold text-slate-200">
                {activeCategoryMeta.label}
              </span>
              <div className="flex items-center gap-2">
                {onPickNativeFile && (
                  <button
                    onClick={() => {
                      onPickNativeFile(activeCat);
                      onClose();
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-300 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Music className="w-3.5 h-3.5" />
                    <span>Abrir arquivo nativo</span>
                  </button>
                )}
                {onAddFiles && (
                  <button
                    onClick={() => onAddFiles(activeCat)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-300 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                    <span>Adicionar timbre</span>
                  </button>
                )}
                <button
                  onClick={() => onAddFolder(activeCat)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-300 text-xs font-medium transition-colors cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Adicionar pasta</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto fluid-scroll p-4 space-y-1.5">
              {categoryFiles.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center gap-3 px-6">
                  <Music className="w-8 h-8 text-slate-600" />
                  <div className="text-xs text-slate-400">
                    Nenhum timbre carregado em <strong className="text-slate-200">{activeCategoryMeta.label}</strong>.
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {onAddFiles && (
                      <button
                        onClick={() => onAddFiles(activeCat)}
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-xs font-medium transition-colors cursor-pointer"
                      >
                        <FilePlus className="w-4 h-4" />
                        <span>Adicionar timbre</span>
                      </button>
                    )}
                    <button
                      onClick={() => onAddFolder(activeCat)}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 text-xs font-medium transition-colors cursor-pointer"
                    >
                      <FolderPlus className="w-4 h-4" />
                      <span>Adicionar pasta</span>
                    </button>
                  </div>
                </div>
              ) : (
                categoryFiles.map(({ file, folderName }) => (
                  <button
                    key={file.id}
                    onClick={() => {
                      onSelectTimbre(file);
                      onClose();
                    }}
                    className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#0a162a]/70 hover:bg-cyan-500/15 border border-white/[0.06] hover:border-cyan-400/40 text-left transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Music className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">
                          {file.name}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 truncate">
                          {folderName} · .{file.extension}
                        </div>
                      </div>
                    </div>
                    <span className="text-[10px] font-medium text-cyan-300 shrink-0">
                      Carregar
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
