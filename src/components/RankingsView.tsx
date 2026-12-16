import React, { useState } from 'react';
import { Award, CheckCircle2, AlertCircle, MinusCircle } from 'lucide-react';
import {
  buildLeaderboard,
  type AuditTicket,
  type FrontType,
  type LeaderboardEntry,
} from '../utils/itsmAnalytics';

interface RankingsViewProps {
  tickets: AuditTicket[];
}

type RankingFilter = 'Todos' | FrontType;

export const RankingsView: React.FC<RankingsViewProps> = ({ tickets }) => {
  const [activeFront, setActiveFront] = useState<RankingFilter>('Todos');

  const mdaLeaderboard = buildLeaderboard(tickets, 'Mesa de Ayuda');
  const sitioLeaderboard = buildLeaderboard(tickets, 'Soporte en Sitio');

  const renderTierStatus = (tier: LeaderboardEntry['tier']) => {
    if (tier === 'Destacado') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Destacado
        </span>
      );
    }
    if (tier === 'Estándar') {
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

  const renderLeaderboardTable = (front: FrontType, list: LeaderboardEntry[]) => {
    const title =
      front === 'Mesa de Ayuda'
        ? 'Analistas Mesa de Ayuda'
        : 'Técnicos Soporte en Sitio';
    const totalSamples = list.reduce((acc, row) => acc + row.tickets, 0);
    const avgScore =
      list.length > 0
        ? (
            list.reduce((acc, row) => acc + row.weightedScore * row.tickets, 0) /
            Math.max(1, totalSamples)
          ).toFixed(1)
        : '0.0';

    if (list.length === 0) {
      return (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          No hay registros suficientes para {front} con los filtros actuales.
        </div>
      );
    }

    return (
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-[#1e3a8a]">
            {title} ({list.length})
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
                <tr key={`${front}-${row.person}`} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                    {idx === 0 ? (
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
                    {row.avgMinutes} min
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-800 tabular-nums">
                    {row.slaPct.toFixed(1)}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {row.templatePct.toFixed(1)}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {row.spellingPct.toFixed(1)}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {row.evidencePct.toFixed(1)}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-sm font-bold text-[#1e3a8a] tabular-nums">
                    {row.weightedScore.toFixed(1)}
                  </td>
                  <td className="py-3 px-4">{renderTierStatus(row.tier)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Tablas de Clasificación y Score Ponderado de Calidad
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Ponderación: Cumplimiento ANS (40 pts) · Plantilla (25 pts) · Redacción (20 pts) · Evidencia (15 pts)
          </p>
        </div>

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

      {(activeFront === 'Todos' || activeFront === 'Mesa de Ayuda') &&
        renderLeaderboardTable('Mesa de Ayuda', mdaLeaderboard)}
      {(activeFront === 'Todos' || activeFront === 'Soporte en Sitio') &&
        renderLeaderboardTable('Soporte en Sitio', sitioLeaderboard)}
    </div>
  );
};
