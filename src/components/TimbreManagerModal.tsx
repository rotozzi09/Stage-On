import React from 'react';
import { FilePlus, Folder, FolderPlus, Trash2, X, Music } from 'lucide-react';
import {
  TIMBRE_CATEGORIES,
  TimbreCategoryId,
  TimbreFolder,
} from '../types';

interface TimbreManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  folders: TimbreFolder[];
  onAddFolder: (categoryId: TimbreCategoryId) => void;
  onAddFiles: (categoryId: TimbreCategoryId) => void;
  onRemoveFolder: (folderId: string) => void;
}

export const TimbreManagerModal: React.FC<TimbreManagerModalProps> = ({
  isOpen,
  onClose,
  folders,
  onAddFolder,
  onAddFiles,
  onRemoveFolder,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div data-theme-surface="timbre-manager" className="bg-[#070f1e]/95 border border-white/[0.12] rounded-2xl w-full max-w-3xl max-h-[85vh] overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[#091428]/90 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Folder className="w-5 h-5 text-cyan-400" />
            <h2 className="font-semibold text-white text-sm tracking-wide">
              Gerenciar Timbres
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
            title="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body — strictly folders per category, NO audio settings */}
        <div className="flex-1 overflow-y-auto fluid-scroll p-5 space-y-4">
          {TIMBRE_CATEGORIES.map((category) => {
            const catFolders = folders.filter((f) => f.categoryId === category.id);
            const totalFiles = catFolders.reduce((acc, f) => acc + f.files.length, 0);

            return (
              <div
                key={category.id}
                className="rounded-xl bg-[#0a162a]/80 border border-white/[0.08] overflow-hidden"
              >
                {/* Category header row */}
                <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06] bg-white/[0.02]">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-[13px] font-semibold text-white truncate">
                      {category.label}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {catFolders.length} {catFolders.length === 1 ? 'pasta' : 'pastas'} · {totalFiles} {totalFiles === 1 ? 'timbre' : 'timbres'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => onAddFiles(category.id)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-300 text-xs font-medium transition-colors shrink-0 cursor-pointer"
                    >
                      <FilePlus className="w-3.5 h-3.5" />
                      <span>Adicionar timbre</span>
                    </button>
                    <button
                      onClick={() => onAddFolder(category.id)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-300 text-xs font-medium transition-colors shrink-0 cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>Adicionar pasta</span>
                    </button>
                  </div>
                </div>

                {/* Folder list */}
                <div className="p-3 space-y-2">
                  {catFolders.length === 0 ? (
                    <div className="py-3 px-2 text-xs text-slate-500">
                      Nenhuma pasta carregada nesta categoria.
                    </div>
                  ) : (
                    catFolders.map((folder) => (
                      <div
                        key={folder.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#050c18]/80 border border-white/[0.07]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Folder className="w-4 h-4 text-cyan-400/85 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-100 truncate">
                              {folder.name}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-400">
                              <Music className="w-3 h-3" />
                              <span>
                                {folder.files.length} {folder.files.length === 1 ? 'timbre' : 'timbres'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          onClick={() => onRemoveFolder(folder.id)}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-400/30 text-red-300 text-[11px] font-medium transition-colors shrink-0"
                          title={`Remover apenas a pasta "${folder.name}"`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remover</span>
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-6 py-3.5 bg-[#091428]/90 border-t border-white/[0.08]">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
