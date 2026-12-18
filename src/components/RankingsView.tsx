import React, { useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  FilterX,
  MinusCircle,
  RefreshCw,
} from 'lucide-react';
import {
  buildLeaderboard,
  getMissingRosterForFront,
  type AuditTicket,
  type FrontType,
  type LeaderboardEntry,
} from '../utils/itsmAnalytics';

interface RankingsViewProps {
  tickets: AuditTicket[];
  hasActiveFilters?: boolean;
  missingOfficialCount?: number;
  seedingCloud?: boolean;
  onSeedCloudDemo?: () => void;
  onResetFilters?: () => void;
}

type RankingFilter = 'Todos' | FrontType;

type DisplayLeaderboardRow = LeaderboardEntry & {
  noSample?: boolean;
};

export const RankingsView: React.FC<RankingsViewProps> = ({
  tickets,
  hasActiveFilters = false,
  missingOfficialCount = 0,
  seedingCloud = false,
  onSeedCloudDemo,
  onResetFilters,
}) => {
  const [activeFront, setActiveFront] = useState<RankingFilter>('Todos');
  const [includeZeroSampleRoster, setIncludeZeroSampleRoster] = useState(false);

  const mdaLeaderboard = buildLeaderboard(tickets, 'Mesa de Ayuda');
  const sitioLeaderboard = buildLeaderboard(tickets, 'Soporte en Sitio');

  const missingMdaRoster = getMissingRosterForFront(tickets, 'Mesa de Ayuda');
  const missingSitioRoster = getMissingRosterForFront(tickets, 'Soporte en Sitio');

  const buildDisplayRows = (
    evaluated: LeaderboardEntry[],
    missingRoster: string[]
  ): DisplayLeaderboardRow[] => {
    if (!includeZeroSampleRoster || missingRoster.length === 0) {
      return evaluated;
    }
    const zeroRows: DisplayLeaderboardRow[] = missingRoster.map((person) => ({
      person,
      tickets: 0,
      avgMinutes: 0,
      slaPct: 0,
      templatePct: 0,
      spellingPct: 0,
      evidencePct: 0,
      weightedScore: 0,
      tier: 'Estándar',
      noSample: true,
    }));
    return [...evaluated, ...zeroRows];
  };

  const renderTierStatus = (row: DisplayLeaderboardRow) => {
    if (row.noSample) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
          <MinusCircle className="w-3.5 h-3.5 shrink-0 text-slate-400" />
          Sin muestra en periodo
        </span>
      );
    }
    if (row.tier === 'Destacado') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Destacado
        </span>
      );
    }
    if (row.tier === 'Estándar') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap">
          <MinusCircle className="w-3.5 h-3.5 shrink-0 text-[#1d4ed8]" />
          Estándar
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        Retroalimentación
      </span>
    );
  };

  const renderLeaderboardTable = (
    front: FrontType,
    evaluated: LeaderboardEntry[],
    missingRoster: string[]
  ) => {
    const title =
      front === 'Mesa de Ayuda'
        ? 'Analistas Mesa de Ayuda'
        : 'Técnicos Soporte en Sitio';
    const list = buildDisplayRows(evaluated, missingRoster);
    const totalSamples = evaluated.reduce((acc, row) => acc + row.tickets, 0);
    const avgScore =
      evaluated.length > 0
        ? (
            evaluated.reduce((acc, row) => acc + row.weightedScore * row.tickets, 0) /
            Math.max(1, totalSamples)
          ).toFixed(1)
        : '0.0';

    if (list.length === 0) {
      const hasGenericMdaOnly =
        front === 'Mesa de Ayuda' &&
        tickets.some((t) => t.Frente === 'Mesa de Ayuda');
      return (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-[#1e3a8a]">
              {title} (0)
            </h3>
            <span className="text-xs text-slate-500">Sin evaluaciones nominales en esta vista</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {front === 'Mesa de Ayuda' && missingOfficialCount > 0
              ? `No aparecen analistas de Mesa de Ayuda porque tu base en la nube aún no tiene cargados los ${missingOfficialCount} casos consolidados de los informes oficiales.`
              : hasActiveFilters
                ? `Los filtros laterales activos (Regional, Frente, Analista/Técnico o Fechas) excluyen actualmente los casos de ${front}.`
                : hasGenericMdaOnly
                  ? 'Los registros actuales de Mesa de Ayuda tienen responsable genérico ("MDA Colsof") sin nombre individual de analista.'
                  : `Los casos guardados en esta vista corresponden únicamente a ${front === 'Mesa de Ayuda' ? 'Soporte en Sitio' : 'Mesa de Ayuda'}.`}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {front === 'Mesa de Ayuda' && missingOfficialCount > 0 && onSeedCloudDemo && (
              <button
                type="button"
                disabled={seedingCloud}
                onClick={onSeedCloudDemo}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${seedingCloud ? 'animate-spin' : ''}`} />
                {seedingCloud
                  ? 'Sincronizando...'
                  : `Cargar ${missingOfficialCount} Casos Oficiales`}
              </button>
            )}
            {hasActiveFilters && onResetFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FilterX className="w-3.5 h-3.5 text-[#1d4ed8]" />
                Limpiar filtros globales
              </button>
            )}
            {missingRoster.length > 0 && (
              <button
                type="button"
                onClick={() => setIncludeZeroSampleRoster(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Mostrar nómina oficial ({missingRoster.length})
              </button>
            )}
          </div>
        </section>
      );
    }

    return (
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-[#1e3a8a]">
            {title} ({evaluated.length})
          </h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {totalSamples} evaluaciones · Score promedio ponderado: {avgScore}/100
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4 w-14">Pos.</th>
                <th className="py-3 px-4">
                  {front === 'Mesa de Ayuda'
                    ? 'Analista de Mesa de Ayuda'
                    : 'Técnico de Soporte en Sitio'}
                </th>
                <th className="py-3 px-4 text-right">Muestra</th>
                <th className="py-3 px-4 text-right">Tiempo Prom.</th>
                <th className="py-3 px-4 text-right">ANS %</th>
                <th className="py-3 px-4 text-right">Plantilla %</th>
                <th className="py-3 px-4 text-right">Redacción %</th>
                <th className="py-3 px-4 text-right">Evidencia %</th>
                <th className="py-3 px-4 text-right">Score Ponderado</th>
                <th className="py-3 px-4">Clasificación</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {list.map((row, idx) => (
                <tr
                  key={`${front}-${row.person}`}
                  className={
                    row.noSample
                      ? 'bg-slate-50/50 text-slate-500'
                      : 'hover:bg-slate-50/80 transition-colors'
                  }
                >
                  <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                    {row.noSample ? (
                      '--'
                    ) : idx === 0 ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-[#1e3a8a]">
                        <Award className="w-4 h-4 text-[#1d4ed8]" />
                        01
                      </span>
                    ) : (
                      String(idx + 1).padStart(2, '0')
                    )}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                    {row.person}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {row.tickets}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {row.noSample ? '--' : `${row.avgMinutes} min`}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-800 tabular-nums">
                    {row.noSample ? '--' : `${row.slaPct.toFixed(1)}%`}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {row.noSample ? '--' : `${row.templatePct.toFixed(1)}%`}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {row.noSample ? '--' : `${row.spellingPct.toFixed(1)}%`}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {row.noSample ? '--' : `${row.evidencePct.toFixed(1)}%`}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-sm font-bold text-[#1e3a8a] tabular-nums">
                    {row.noSample ? '--' : row.weightedScore.toFixed(1)}
                  </td>
                  <td className="py-3 px-4">{renderTierStatus(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!includeZeroSampleRoster && missingRoster.length > 0 && (
          <div className="px-5 py-2.5 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Nómina oficial sin casos en esta vista ({missingRoster.length}):{' '}
              <span className="text-slate-700 font-medium">
                {missingRoster.join(', ')}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setIncludeZeroSampleRoster(true)}
              className="text-[#1d4ed8] hover:text-[#1e3a8a] font-medium whitespace-nowrap"
            >
              Incluir en tabla
            </button>
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Tablas de Clasificación y Score Ponderado de Calidad
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Ponderación: Cumplimiento ANS (40 pts) · Plantilla (25 pts) · Redacción (20 pts) · Evidencia (15 pts)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeZeroSampleRoster}
              onChange={(e) => setIncludeZeroSampleRoster(e.target.checked)}
              className="rounded border-slate-300 text-[#1d4ed8] focus:ring-[#1d4ed8]"
            />
            <span>Incluir nómina sin muestra (0 eval.)</span>
          </label>

          <div
            role="tablist"
            aria-label="Frente operativo para ranking"
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeFront === 'Todos'}
              onClick={() => setActiveFront('Todos')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeFront === 'Todos'
                  ? 'bg-white text-[#1e3a8a] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Todos · {mdaLeaderboard.length + sitioLeaderboard.length}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeFront === 'Mesa de Ayuda'}
              onClick={() => setActiveFront('Mesa de Ayuda')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeFront === 'Mesa de Ayuda'
                  ? 'bg-white text-[#1e3a8a] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Mesa de Ayuda · {mdaLeaderboard.length}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeFront === 'Soporte en Sitio'}
              onClick={() => setActiveFront('Soporte en Sitio')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeFront === 'Soporte en Sitio'
                  ? 'bg-white text-[#1e3a8a] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Soporte en Sitio · {sitioLeaderboard.length}
            </button>
          </div>
        </div>
      </div>

      {(activeFront === 'Todos' || activeFront === 'Mesa de Ayuda') &&
        renderLeaderboardTable('Mesa de Ayuda', mdaLeaderboard, missingMdaRoster)}
      {(activeFront === 'Todos' || activeFront === 'Soporte en Sitio') &&
        renderLeaderboardTable('Soporte en Sitio', sitioLeaderboard, missingSitioRoster)}
    </div>
  );
};
