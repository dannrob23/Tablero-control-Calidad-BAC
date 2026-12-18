import React, { useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  FilterX,
  MinusCircle,
  RefreshCw,
} from 'lucide-react';
import { AUDIT_GROUPS, type AuditGroup } from '../data/teamDirectory';
import {
  buildGroupSummaries,
  buildLeaderboardByGroup,
  getMissingRosterForGroup,
  type AuditTicket,
  type GroupSummary,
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

type RankingFilter = 'Todos' | AuditGroup;

type DisplayLeaderboardRow = LeaderboardEntry & {
  noSample?: boolean;
};

const GROUP_META: Record<AuditGroup, { subtitle: string; personCol: string }> = {
  'Mesa de Ayuda': {
    subtitle: 'Analistas de triaje y escalamiento (ANS ≤ 15 min)',
    personCol: 'Analista de Mesa de Ayuda',
  },
  'Bogotá DG': {
    subtitle: 'Técnico de soporte Bogotá (ANS < 60 min)',
    personCol: 'Técnico de soporte Bogotá',
  },
  Regionales: {
    subtitle: 'Técnico de soporte Regional (ANS < 60 min)',
    personCol: 'Técnico de soporte Regional',
  },
  'Componente 2': {
    subtitle: 'Técnico Operador de Centro de Copiado (ANS < 60 min)',
    personCol: 'Técnico Operador Centro de Copiado',
  },
};

export const RankingsView: React.FC<RankingsViewProps> = ({
  tickets,
  hasActiveFilters = false,
  missingOfficialCount = 0,
  seedingCloud = false,
  onSeedCloudDemo,
  onResetFilters,
}) => {
  const [activeGroup, setActiveGroup] = useState<RankingFilter>('Todos');
  const [includeZeroSampleRoster, setIncludeZeroSampleRoster] = useState(false);

  const groupSummaries = buildGroupSummaries(tickets);
  const rankedGroupSummaries = [...groupSummaries].sort((a, b) => {
    if (a.tickets === 0 && b.tickets === 0) return 0;
    if (a.tickets === 0) return 1;
    if (b.tickets === 0) return -1;
    return b.avgScore - a.avgScore || b.slaPct - a.slaPct;
  });

  const leaderboardsByGroup = Object.fromEntries(
    AUDIT_GROUPS.map((group) => [group, buildLeaderboardByGroup(tickets, group)])
  ) as Record<AuditGroup, LeaderboardEntry[]>;

  const missingByGroup = Object.fromEntries(
    AUDIT_GROUPS.map((group) => [group, getMissingRosterForGroup(tickets, group)])
  ) as Record<AuditGroup, string[]>;

  const totalEvaluatedPeople = AUDIT_GROUPS.reduce(
    (sum, group) => sum + leaderboardsByGroup[group].length,
    0
  );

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

  const renderTierBadge = (
    tier: GroupSummary['tier'] | LeaderboardEntry['tier'],
    noSample = false
  ) => {
    if (noSample || tier === 'Sin muestra') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
          <MinusCircle className="w-3.5 h-3.5 shrink-0 text-slate-400" />
          Sin muestra
        </span>
      );
    }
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

  const renderLeaderboardTable = (group: AuditGroup) => {
    const meta = GROUP_META[group];
    const evaluated = leaderboardsByGroup[group];
    const missingRoster = missingByGroup[group];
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
        group === 'Mesa de Ayuda' &&
        tickets.some((t) => t.Frente === 'Mesa de Ayuda');
      return (
        <section
          key={group}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#1e3a8a]">
                {group} (0)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">{meta.subtitle}</p>
            </div>
            <span className="text-xs text-slate-500">
              Sin evaluaciones nominales en esta vista
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {group === 'Mesa de Ayuda' && missingOfficialCount > 0
              ? `No aparecen analistas de Mesa de Ayuda porque tu base en la nube aún no tiene cargados los ${missingOfficialCount} casos consolidados de los informes oficiales.`
              : hasActiveFilters
                ? `Los filtros laterales activos excluyen actualmente los casos del grupo ${group}.`
                : hasGenericMdaOnly
                  ? 'Los registros actuales de Mesa de Ayuda tienen responsable genérico ("MDA Colsof") sin nombre individual de analista.'
                  : `Aún no hay tickets auditados para el grupo ${group} en este periodo.`}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {group === 'Mesa de Ayuda' && missingOfficialCount > 0 && onSeedCloudDemo && (
              <button
                type="button"
                disabled={seedingCloud}
                onClick={onSeedCloudDemo}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${seedingCloud ? 'animate-spin' : ''}`}
                />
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
      <section
        key={group}
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#1e3a8a]">
              {group} ({evaluated.length})
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">{meta.subtitle}</p>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {totalSamples} evaluaciones · Score promedio ponderado: {avgScore}/100
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4 w-14">Pos.</th>
                <th className="py-3 px-4">{meta.personCol}</th>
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
                  key={`${group}-${row.person}`}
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
                  <td className="py-3 px-4">
                    {renderTierBadge(row.tier, row.noSample)}
                  </td>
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

  const groupsToRender =
    activeGroup === 'Todos' ? AUDIT_GROUPS : [activeGroup];

  return (
    <div className="space-y-6">
      {/* Comparative Ranking by Group */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Ranking y Desempeño por Grupo
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Comparativo entre Bogotá DG, Regionales, Componente 2 y Mesa de Ayuda (haz clic en un grupo para filtrar su tabla)
            </p>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            Ponderación: ANS 40 · Plantilla 25 · Redacción 20 · Evidencia 15
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4 w-14">Pos.</th>
                <th className="py-2.5 px-4">Grupo</th>
                <th className="py-2.5 px-4 text-right">Cobertura Nómina</th>
                <th className="py-2.5 px-4 text-right">Evaluaciones</th>
                <th className="py-2.5 px-4 text-right">Tiempo Prom.</th>
                <th className="py-2.5 px-4 text-right">ANS %</th>
                <th className="py-2.5 px-4 text-right">Plantilla %</th>
                <th className="py-2.5 px-4 text-right">Redacción %</th>
                <th className="py-2.5 px-4 text-right">Evidencia %</th>
                <th className="py-2.5 px-4 text-right">Score Grupo</th>
                <th className="py-2.5 px-4">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {rankedGroupSummaries.map((item, idx) => {
                const isSelected = activeGroup === item.group;
                return (
                  <tr
                    key={item.group}
                    onClick={() =>
                      setActiveGroup(isSelected ? 'Todos' : item.group)
                    }
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                      {item.tickets === 0 ? (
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
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#1e3a8a]">
                        {item.group}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {GROUP_META[item.group].subtitle}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {item.evaluatedPeople} / {item.rosterSize}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {item.tickets}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {item.tickets === 0 ? '--' : `${item.avgMinutes} min`}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-800 tabular-nums">
                      {item.tickets === 0 ? '--' : `${item.slaPct.toFixed(1)}%`}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {item.tickets === 0 ? '--' : `${item.templatePct.toFixed(1)}%`}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {item.tickets === 0 ? '--' : `${item.spellingPct.toFixed(1)}%`}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {item.tickets === 0 ? '--' : `${item.evidencePct.toFixed(1)}%`}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-sm font-bold text-[#1e3a8a] tabular-nums">
                      {item.tickets === 0 ? '--' : item.avgScore.toFixed(1)}
                    </td>
                    <td className="py-3 px-4">{renderTierBadge(item.tier)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Filter Bar for Individual Group Leaderboards */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div
          role="tablist"
          aria-label="Grupo operativo para ranking"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeGroup === 'Todos'}
            onClick={() => setActiveGroup('Todos')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeGroup === 'Todos'
                ? 'bg-white text-[#1e3a8a] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Todos · {totalEvaluatedPeople}
          </button>
          {AUDIT_GROUPS.map((group) => (
            <button
              key={group}
              type="button"
              role="tab"
              aria-selected={activeGroup === group}
              onClick={() => setActiveGroup(group)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeGroup === group
                  ? 'bg-white text-[#1e3a8a] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {group} · {leaderboardsByGroup[group].length}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeZeroSampleRoster}
            onChange={(e) => setIncludeZeroSampleRoster(e.target.checked)}
            className="rounded border-slate-300 text-[#1d4ed8] focus:ring-[#1d4ed8]"
          />
          <span>Incluir nómina sin muestra (0 eval.)</span>
        </label>
      </div>

      {groupsToRender.map((group) => renderLeaderboardTable(group))}
    </div>
  );
};
