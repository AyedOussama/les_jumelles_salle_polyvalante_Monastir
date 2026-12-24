"use client";

import { Calendar, LayoutDashboard, LogOut, MoonStar, Settings } from "lucide-react";
import Image from "next/image";

export type AdminView = "dashboard" | "ramadan" | "settings";

interface AdminNavProps {
  activeView: AdminView;
  ramadanPendingCount: number;
  onViewChange: (view: AdminView) => void;
  onGoPublic: () => void;
}

interface AdminSidebarProps extends AdminNavProps {
  onLogout: () => void;
}

const NAV_ITEMS = [
  { view: "dashboard", label: "Tableau de bord", shortLabel: "Réservations", icon: LayoutDashboard },
  { view: "ramadan", label: "Ramadan 2027", shortLabel: "Ramadan", icon: MoonStar },
  { view: "settings", label: "Paramètres", shortLabel: "Paramètres", icon: Settings },
] as const;

export function AdminSidebar({
  activeView,
  ramadanPendingCount,
  onViewChange,
  onGoPublic,
  onLogout,
}: AdminSidebarProps) {
  return (
    <aside className="w-64 bg-white border-r border-slate-200/60 flex-col hidden lg:flex shadow-[4px_0_24px_rgba(0,0,0,0.02)] z-20">
      <div className="h-20 flex items-center gap-3 px-6 border-b border-slate-100">
        <div className="shrink-0">
          <Image src="/logo.png" alt="Logo Les Jumelles" width={48} height={40} className="w-12 h-10 object-contain drop-shadow-sm" />
        </div>
        <div>
          <h1 className="font-serif font-bold text-base leading-tight text-slate-900 tracking-wide uppercase">
            Les Jumelles
          </h1>
          <p className="text-[9px] text-[#C5A880] uppercase tracking-[0.2em] font-bold">
            Espace Gérant
          </p>
        </div>
      </div>

      <nav className="flex-1 px-4 py-6 space-y-1 overflow-y-auto">
        <p className="px-3 text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">Menu Principal</p>

        {NAV_ITEMS.map(({ view, label, icon: Icon }) => (
          <button
            key={view}
            onClick={() => onViewChange(view)}
            aria-current={activeView === view ? "page" : undefined}
            className={`w-full flex items-center gap-3 px-3 py-3 rounded-xl transition-all ${
              activeView === view
                ? "bg-slate-50 text-[#C5A880] font-semibold border border-slate-200/50 shadow-sm"
                : "text-slate-500 hover:bg-slate-50 hover:text-slate-800 font-medium"
            }`}
          >
            <Icon size={18} />
            <span className="text-sm">{label}</span>
            {view === "ramadan" && ramadanPendingCount > 0 && (
              <span className="ml-auto rounded-full bg-[#C5A880] px-2 py-0.5 text-[10px] font-bold text-white">
                {ramadanPendingCount}
              </span>
            )}
          </button>
        ))}

        <button onClick={onGoPublic} className="w-full flex items-center gap-3 px-3 py-3 rounded-xl text-slate-500 hover:bg-slate-50 hover:text-slate-800 font-medium transition-colors">
          <Calendar size={18} />
          <span className="text-sm">Site Public</span>
        </button>
      </nav>

      <div className="p-4 border-t border-slate-100">
        <button
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-rose-500 hover:bg-rose-50 hover:text-rose-600 font-bold text-sm transition-all border border-transparent hover:border-rose-100"
        >
          <LogOut size={16} />
          <span>Déconnexion</span>
        </button>
      </div>
    </aside>
  );
}

/** Same menu on phones and tablets, where the sidebar is hidden. */
export function AdminMobileNav({ activeView, ramadanPendingCount, onViewChange, onGoPublic }: AdminNavProps) {
  return (
    <nav aria-label="Menu principal" className="grid shrink-0 grid-cols-4 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
      {NAV_ITEMS.map(({ view, shortLabel, icon: Icon }) => (
        <button
          key={view}
          onClick={() => onViewChange(view)}
          aria-current={activeView === view ? "page" : undefined}
          className={`relative flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
            activeView === view ? "text-[#9A815E]" : "text-slate-500"
          }`}
        >
          <Icon size={19} />
          <span>{shortLabel}</span>
          {view === "ramadan" && ramadanPendingCount > 0 && (
            <span className="absolute left-1/2 top-1 ml-2 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold leading-4 text-white">
              {ramadanPendingCount}
            </span>
          )}
        </button>
      ))}
      <button onClick={onGoPublic} className="flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] font-semibold text-slate-500">
        <Calendar size={19} />
        <span>Site public</span>
      </button>
    </nav>
  );
}
