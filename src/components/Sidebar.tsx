import React from 'react';
import {
  BarChart3,
  ClipboardPlus,
  Cloud,
  Database,
  FileSpreadsheet,
  FilterX,
  Layers,
  LogIn,
  LogOut,
  Trophy,
  X,
} from 'lucide-react';
import type { FrontType, GlobalFilters } from '../utils/itsmAnalytics';

export type ActiveTab =
  | 'dashboard'
  | 'rankings'
  | 'registry'
  | 'matrix'
  | 'streamlit';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  filters: GlobalFilters;
  onUpdateFilters: (next: GlobalFilters) => void;
  onResetFilters: () => void;
  weeks: string[];
  regionals: string[];
  people: string[];
  minDate: string;
  maxDate: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  user: { email: string | null; displayName: string | null } | null;
  authReady: boolean;
  missingOfficialCount: number;
  seedingCloud?: boolean;
  linkedSheet: { spreadsheetId: string; spreadsheetUrl: string; title: string } | null;
  sheetBusy: boolean;
  onSignInGoogle: () => void;
  onSignOutGoogle: () => void;
  onSeedCloudDemo: () => void;
  onConnectGoogleSheet: () => void;
  onRequestSyncSheets: () => void;
}

const NAV_ITEMS: { id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Tablero Ejecutivo', icon: BarChart3 },
  { id: 'rankings', label: 'Rankings y Desempeño', icon: Trophy },
  { id: 'registry', label: 'Registro de Auditoría', icon: ClipboardPlus },
  { id: 'matrix', label: 'Matriz y Exportación', icon: FileSpreadsheet },
  { id: 'streamlit', label: 'Kit Streamlit & Sheets', icon: Layers },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  filters,
  onUpdateFilters,
  onResetFilters,
  weeks,
  regionals,
  people,
  minDate,
  maxDate,
  mobileOpen,
  onCloseMobile,
  user,
  authReady,
  missingOfficialCount,
  seedingCloud = false,
  linkedSheet,
  sheetBusy,
  onSignInGoogle,
  onSignOutGoogle,
  onSeedCloudDemo,
  onConnectGoogleSheet,
  onRequestSyncSheets,
}) => {
  const hasActiveFilters =
    filters.week !== 'Todas' ||
    filters.regional !== 'Todos' ||
    filters.front !== 'Todos' ||
    filters.person !== 'Todos' ||
    filters.dateStart !== minDate ||
    filters.dateEnd !== maxDate;

  const content = (
    <div className="flex flex-col h-full w-[264px] bg-[#1e3a8a] text-white select-none">
      <div className="px-4 pt-4 pb-3 border-b border-blue-800/70 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1 bg-white rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 shadow-sm">
            <img
              src="/assets/aistudio/COLSOF_LOGO_OFICIAL_ac311cd2.png"
              alt="Colsof S.A.S."
              className="h-6 w-auto object-contain"
            />
            <span className="h-5 w-px bg-slate-200 shrink-0" aria-hidden="true" />
            <img
              src="/assets/aistudio/agrariobac_129000d5.png"
              alt="Banco Agrario de Colombia"
              className="h-6 w-auto object-contain"
            />
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Cerrar menú lateral"
            className="lg:hidden p-1.5 rounded-md text-blue-200 hover:text-white hover:bg-blue-800/60 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-1">
          <div className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            Calidad &amp; ANS TI
          </div>
          <div className="text-[11px] text-blue-200/90 truncate">
            Colsof S.A.S. · Banco Agrario
          </div>
        </div>
      </div>

      <nav aria-label="Módulos principales" className="px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left whitespace-nowrap ${
                isActive
                  ? 'bg-[#1d4ed8] text-white shadow-sm'
                  : 'text-blue-100/90 hover:bg-blue-800/50 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mx-4 border-t border-blue-800/70" />

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold tracking-wide text-blue-200">
            Filtros Globales
          </h2>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex items-center gap-1 text-xs text-blue-200 hover:text-white transition-colors"
            >
              <FilterX className="w-3.5 h-3.5" />
              <span>Limpiar</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="filter-date-start" className="block text-xs text-blue-200 mb-1">
              Desde
            </label>
            <input
              id="filter-date-start"
              type="date"
              value={filters.dateStart}
              min={minDate}
              max={filters.dateEnd || maxDate}
              onChange={(e) =>
                onUpdateFilters({ ...filters, dateStart: e.target.value })
              }
              className="w-full rounded-md bg-blue-950/60 border border-blue-700/80 px-2 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-400 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="filter-date-end" className="block text-xs text-blue-200 mb-1">
              Hasta
            </label>
            <input
              id="filter-date-end"
              type="date"
              value={filters.dateEnd}
              min={filters.dateStart || minDate}
              max={maxDate}
              onChange={(e) =>
                onUpdateFilters({ ...filters, dateEnd: e.target.value })
              }
              className="w-full rounded-md bg-blue-950/60 border border-blue-700/80 px-2 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-400 tabular-nums"
            />
          </div>
        </div>

        <div>
          <label htmlFor="filter-week" className="block text-xs text-blue-200 mb-1">
            Semana / Periodo
          </label>
          <select
            id="filter-week"
            value={filters.week}
            onChange={(e) => onUpdateFilters({ ...filters, week: e.target.value })}
            className="w-full rounded-md bg-blue-950/60 border border-blue-700/80 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-400"
          >
            <option value="Todas">Todas las semanas</option>
            {weeks.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-regional" className="block text-xs text-blue-200 mb-1">
            Regional / Sitio
          </label>
          <select
            id="filter-regional"
            value={filters.regional}
            onChange={(e) => onUpdateFilters({ ...filters, regional: e.target.value })}
            className="w-full rounded-md bg-blue-950/60 border border-blue-700/80 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-400"
          >
            <option value="Todos">Todas las regionales</option>
            {regionals.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-front" className="block text-xs text-blue-200 mb-1">
            Frente Operativo
          </label>
          <select
            id="filter-front"
            value={filters.front}
            onChange={(e) =>
              onUpdateFilters({
                ...filters,
                front: e.target.value as 'Todos' | FrontType,
              })
            }
            className="w-full rounded-md bg-blue-950/60 border border-blue-700/80 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-400"
          >
            <option value="Todos">Todos los frentes</option>
            <option value="Mesa de Ayuda">Mesa de Ayuda</option>
            <option value="Soporte en Sitio">Soporte en Sitio</option>
          </select>
        </div>

        <div>
          <label htmlFor="filter-person" className="block text-xs text-blue-200 mb-1">
            Analista / Técnico
          </label>
          <select
            id="filter-person"
            value={filters.person}
            onChange={(e) => onUpdateFilters({ ...filters, person: e.target.value })}
            className="w-full rounded-md bg-blue-950/60 border border-blue-700/80 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-400"
          >
            <option value="Todos">Todo el equipo</option>
            {people.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Persistence & Auth Section */}
      <div className="px-4 py-3.5 border-t border-blue-800/70 space-y-2.5 text-xs">
        {!authReady ? (
          <div className="text-blue-200">Verificando conexión...</div>
        ) : user ? (
          <>
            <div className="flex items-center gap-2 text-emerald-200 font-medium">
              <Cloud className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Firestore en la nube activo</span>
            </div>
            <div className="text-blue-200/90 truncate" title={user.email || undefined}>
              {user.email || user.displayName}
            </div>
            {missingOfficialCount > 0 && (
              <button
                type="button"
                disabled={seedingCloud}
                onClick={onSeedCloudDemo}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-blue-700/80 hover:bg-blue-600 text-white font-medium transition-colors disabled:opacity-60"
              >
                <Database className="w-3.5 h-3.5" />
                <span>
                  {seedingCloud
                    ? 'Sincronizando informes...'
                    : `Cargar ${missingOfficialCount} Casos de Informes`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onSignOutGoogle}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-blue-700 text-blue-100 hover:bg-blue-800/60 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Cerrar sesión
            </button>
          </>
        ) : (
          <>
            <div className="text-blue-100 font-medium">
              Persistencia local (navegador)
            </div>
            <p className="text-blue-200/80 leading-snug">
              Inicia sesión con Google para respaldar en Firestore y Google Sheets.
            </p>
            <button
              type="button"
              onClick={onSignInGoogle}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-md bg-white hover:bg-slate-100 text-slate-800 font-medium transition-colors shadow-xs"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              <span>Sign in with Google</span>
            </button>
          </>
        )}

        <div className="pt-1.5 border-t border-blue-800/50 space-y-1.5">
          {linkedSheet ? (
            <div className="flex items-center justify-between gap-2">
              <a
                href={linkedSheet.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-200 hover:text-white underline truncate font-medium"
                title={`Abrir ${linkedSheet.title} en Google Sheets`}
              >
                Sheets: {linkedSheet.title}
              </a>
              <button
                type="button"
                disabled={sheetBusy}
                onClick={onRequestSyncSheets}
                className="px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-medium shrink-0 disabled:opacity-50"
              >
                Sincronizar
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={sheetBusy}
              onClick={onConnectGoogleSheet}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-blue-600/80 bg-blue-900/50 hover:bg-blue-800 text-blue-100 font-medium transition-colors disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Conectar Google Sheets</span>
            </button>
          )}
        </div>

        <div className="text-blue-300/80 pt-1">Mesa de Ayuda ≤ 15m · Sitio &lt; 60m</div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:block shrink-0 border-r border-slate-200 print:hidden">
        {content}
      </aside>

      {/* Mobile overlay drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
};
