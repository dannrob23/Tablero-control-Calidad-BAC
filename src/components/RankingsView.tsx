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

export const RankingsView: React.FC<RankingsViewProps> = ({ tickets }) => {
  const [activeFront, setActiveFront] = useState<FrontType>('Mesa de Ayuda');

  const mdaLeaderboard = buildLeaderboard(tickets, 'Mesa de Ayuda');
  const sitioLeaderboard = buildLeaderboard(tickets, 'Soporte en Sitio');
  const currentList = activeFront === 'Mesa de Ayuda' ? mdaLeaderboard : sitioLeaderboard;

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
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
        >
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
            Analistas Mesa de Ayuda · {mdaLeaderboard.length}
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
            Técnicos Soporte en Sitio · {sitioLeaderboard.length}
          </button>
        </div>
      </div>

      {currentList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No hay registros suficientes para {activeFront} con los filtros actuales.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 w-14">Pos.</th>
                  <th className="py-3 px-4">
                    {activeFront === 'Mesa de Ayuda' ? 'Analista de Mesa de Ayuda' : 'Técnico de Soporte en Sitio'}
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
                {currentList.map((row, idx) => (
                  <tr key={row.person} className="hover:bg-slate-50/80 transition-colors">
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
        </div>
      )}
    </div>
  );
};
