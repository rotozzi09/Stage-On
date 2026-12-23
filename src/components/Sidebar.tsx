import React from 'react';
import { Plus, SquarePen } from 'lucide-react';
import { TIMBRE_CATEGORIES, TimbreCategoryId, TimbreFolder } from '../types';

interface SidebarProps {
  folders: TimbreFolder[];
  onAddFolder: (categoryId: TimbreCategoryId) => void;
  onManageTimbres: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  folders,
  onAddFolder,
  onManageTimbres,
}) => {
  return (
    <aside className="w-[172px] shrink-0 h-full flex flex-col rounded-2xl bg-[#070f1d]/85 border border-white/[0.08] backdrop-blur-xl shadow-[0_12px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.05)] overflow-hidden select-none">
      {/* Category List — compact width, no category icons, uppercase names */}
      <nav className="flex-1 overflow-y-auto fluid-scroll py-2.5 px-2 space-y-1">
        {TIMBRE_CATEGORIES.map((cat) => {
          const count = folders
            .filter((f) => f.categoryId === cat.id)
            .reduce((sum, f) => sum + f.files.length, 0);

          return (
            <div
              key={cat.id}
              className="flex items-center gap-2 px-1.5 h-[40px] rounded-xl text-[12px] font-semibold tracking-[0.04em] text-slate-200 hover:bg-white/[0.045] border border-transparent hover:border-white/[0.06] transition-all"
            >
              {/* '+' button in front of each category name to load folder */}
              <button
                type="button"
                onClick={() => onAddFolder(cat.id)}
                className="flex items-center justify-center w-6 h-6 rounded-md bg-cyan-500/15 hover:bg-cyan-500/30 border border-cyan-400/35 text-cyan-300 hover:text-white transition-colors shrink-0 cursor-pointer"
                title={`Adicionar pasta em ${cat.label.toUpperCase()}`}
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.2]" />
              </button>

              <span className="truncate flex-1 uppercase">{cat.label}</span>

              {count > 0 && (
                <span className="text-[10.5px] font-mono tabular-nums text-cyan-300/85 shrink-0 pr-0.5">
                  {count}
                </span>
              )}
            </div>
          );
        })}
      </nav>

      {/* Bottom Manage Timbres Button (opens dedicated TimbreManagerModal, NO audio settings) */}
      <div className="p-2.5 pt-2 shrink-0">
        <button
          onClick={onManageTimbres}
          className="w-full flex items-center justify-center gap-1.5 h-[40px] px-2 rounded-xl bg-[#0a1426]/80 hover:bg-[#10203a]/90 border border-white/[0.11] text-[12px] font-medium text-slate-200 hover:text-white transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] cursor-pointer whitespace-nowrap"
        >
          <SquarePen className="w-3.5 h-3.5 text-slate-300 stroke-[1.6] shrink-0" />
          <span className="truncate">Gerenciar Timbres</span>
        </button>
      </div>
    </aside>
  );
};
