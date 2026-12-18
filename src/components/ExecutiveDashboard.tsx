import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ClipboardCheck,
  Minus,
} from 'lucide-react';
import {
  buildFindingsBreakdown,
  buildFrontComparison,
  buildGroupSummaries,
  buildWeeklyTrends,
  computeKpiSummary,
  SLA_TARGET_PCT,
  type AuditTicket,
} from '../utils/itsmAnalytics';

interface ExecutiveDashboardProps {
  tickets: AuditTicket[];
  prevTickets: AuditTicket[];
  onNavigateToRegistry: () => void;
}

interface KpiCardProps {
  label: string;
  value: string;
  delta?: number | null;
  deltaUnit?: string;
  inverseDelta?: boolean;
  footnote: string;
}

const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  delta,
  deltaUnit = 'pp',
  inverseDelta = false,
  footnote,
}) => {
  const hasDelta = delta !== undefined && delta !== null && !Number.isNaN(delta);
  const isPositive = hasDelta && delta > 0;
  const isNegative = hasDelta && delta < 0;

  let deltaColor = 'text-slate-500';
  if (hasDelta && delta !== 0) {
    const good = inverseDelta ? delta < 0 : delta > 0;
    deltaColor = good ? 'text-emerald-700' : 'text-red-700';
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2">
      <div className="text-xs font-medium text-slate-600">{label}</div>
      <div className="font-display text-2xl font-bold text-[#1e3a8a] tabular-nums tracking-tight">
        {value}
      </div>
      <div className="space-y-1">
        {hasDelta ? (
          <div className={`inline-flex items-center gap-1 text-xs font-medium tabular-nums whitespace-nowrap ${deltaColor}`}>
            {isPositive && <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />}
            {isNegative && <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />}
            {delta === 0 && <Minus className="w-3.5 h-3.5 shrink-0" />}
            <span>{delta > 0 ? `+${delta}` : delta} {deltaUnit} vs sem. ant.</span>
          </div>
        ) : (
          <div className="text-xs text-slate-400 whitespace-nowrap">Sin periodo previo</div>
        )}
        <div className="text-[11px] text-slate-500 whitespace-nowrap">{footnote}</div>
      </div>
    </div>
  );
};

export const ExecutiveDashboard: React.FC<ExecutiveDashboardProps> = ({
  tickets,
  prevTickets,
  onNavigateToRegistry,
}) => {
  const [hoveredWeek, setHoveredWeek] = useState<string | null>(null);

  if (tickets.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-xl mx-auto mt-6">
        <ClipboardCheck className="w-10 h-10 text-[#1d4ed8] mx-auto mb-3" />
        <h2 className="font-display text-lg font-semibold text-slate-900">
          Sin registros para los filtros seleccionados
        </h2>
        <p className="text-sm text-slate-600 mt-1 mb-5">
          Ajusta el rango de fechas o los filtros laterales, o registra una nueva auditoría de ticket.
        </p>
        <button
          type="button"
          onClick={onNavigateToRegistry}
          className="px-4 py-2 rounded-lg bg-[#1d4ed8] text-white text-sm font-medium hover:bg-[#1e3a8a] transition-colors"
        >
          Registrar Primera Auditoría
        </button>
      </div>
    );
  }

  const current = computeKpiSummary(tickets);
  const previous = computeKpiSummary(prevTickets);
  const hasPrev = prevTickets.length > 0;

  const deltaInt = (a: number, b: number) => (hasPrev ? a - b : null);
  const deltaFloat = (a: number, b: number) =>
    hasPrev ? Math.round((a - b) * 10) / 10 : null;

  const trends = buildWeeklyTrends(tickets);
  const comparison = buildFrontComparison(tickets);
  const groupSummaries = buildGroupSummaries(tickets);
  const findings = buildFindingsBreakdown(tickets);
  const maxFinding = Math.max(1, ...findings.map((f) => f.count));

  // SVG Trend Chart geometry
  const chartW = 640;
  const chartH = 240;
  const padL = 44;
  const padR = 44;
  const padT = 18;
  const padB = 34;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;

  const xPos = (index: number) => {
    if (trends.length <= 1) return padL + innerW / 2;
    return padL + (index / (trends.length - 1)) * innerW;
  };
  const yPos = (pct: number) => padT + innerH - (Math.max(0, Math.min(100, pct)) / 100) * innerH;

  const buildPath = (getter: (pt: (typeof trends)[0]) => number) =>
    trends.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xPos(i)} ${yPos(getter(pt))}`).join(' ');

  const hoveredPoint = trends.find((t) => t.week === hoveredWeek) || trends[trends.length - 1];

  return (
    <div className="space-y-6">
      {/* 6 KPI Cards */}
      <section aria-label="Indicadores clave de desempeño">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          <KpiCard
            label="Muestra Auditada"
            value={String(current.total)}
            delta={deltaInt(current.total, previous.total)}
            deltaUnit="tk"
            footnote={`Score ${current.avgQualityScore}/100`}
          />
          <KpiCard
            label="Escalamiento MDA ≤15m"
            value={`${current.mdaPct.toFixed(1)}%`}
            delta={deltaFloat(current.mdaPct, previous.mdaPct)}
            footnote="Meta 90%"
          />
          <KpiCard
            label="1.ª Resp. Sitio <1h"
            value={`${current.sitioPct.toFixed(1)}%`}
            delta={deltaFloat(current.sitioPct, previous.sitioPct)}
            footnote="Meta 90%"
          />
          <KpiCard
            label="Adherencia Plantillas"
            value={`${current.plantillaPct.toFixed(1)}%`}
            delta={deltaFloat(current.plantillaPct, previous.plantillaPct)}
            footnote="Estándar ITSM"
          />
          <KpiCard
            label="Calidad Redacción"
            value={`${current.ortografiaPct.toFixed(1)}%`}
            delta={deltaFloat(current.ortografiaPct, previous.ortografiaPct)}
            footnote="Ortografía"
          />
          <KpiCard
            label="Alertas Activas"
            value={String(current.alertas)}
            delta={deltaInt(current.alertas, previous.alertas)}
            deltaUnit="tk"
            inverseDelta
            footnote="Sin cierre / evid."
          />
        </div>
      </section>

      {/* Historical Trend + Mesa de Ayuda vs Soporte en Sitio Comparison */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Evolución Semanal de Cumplimiento ANS
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Porcentaje de cumplimiento MDA (≤ 15 min), Sitio (&lt; 60 min) y Score de Calidad
              </p>
            </div>
            {hoveredPoint && (
              <div className="text-xs text-slate-600 tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
                <span className="font-semibold text-[#1e3a8a]">{hoveredPoint.week}</span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span>MDA {hoveredPoint.mdaPct}%</span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span>Sitio {hoveredPoint.sitioPct}%</span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span>Score {hoveredPoint.avgScore}</span>
              </div>
            )}
          </div>

          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full h-auto min-w-[480px]"
              role="img"
              aria-label="Gráfico de evolución semanal de cumplimiento ANS"
            >
              {/* Horizontal gridlines */}
              {[0, 25, 50, 75, 100].map((tick) => {
                const y = yPos(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      x2={chartW - padR}
                      y1={y}
                      y2={y}
                      stroke="#e2e8f0"
                      strokeWidth={1}
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {tick}%
                    </text>
                  </g>
                );
              })}

              {/* 90% Target dashed line */}
              <line
                x1={padL}
                x2={chartW - padR}
                y1={yPos(SLA_TARGET_PCT)}
                y2={yPos(SLA_TARGET_PCT)}
                stroke="#16a34a"
                strokeWidth={1.5}
                strokeDasharray="5 4"
              />
              <text
                x={chartW - padR}
                y={yPos(SLA_TARGET_PCT) - 5}
                textAnchor="end"
                className="fill-emerald-700 text-[10px] font-medium"
              >
                Meta ANS 90%
              </text>

              {/* Lines */}
              {trends.length > 1 && (
                <>
                  <path
                    d={buildPath((p) => p.avgScore)}
                    fill="none"
                    stroke="#0284c7"
                    strokeWidth={2}
                    strokeDasharray="3 3"
                  />
                  <path
                    d={buildPath((p) => p.sitioPct)}
                    fill="none"
                    stroke="#1d4ed8"
                    strokeWidth={2.5}
                  />
                  <path
                    d={buildPath((p) => p.mdaPct)}
                    fill="none"
                    stroke="#1e3a8a"
                    strokeWidth={3}
                  />
                </>
              )}

              {/* Interactive points & X labels */}
              {trends.map((pt, i) => {
                const cx = xPos(i);
                return (
                  <g
                    key={pt.week}
                    onMouseEnter={() => setHoveredWeek(pt.week)}
                    className="cursor-pointer"
                  >
                    <circle cx={cx} cy={yPos(pt.mdaPct)} r={5} fill="#1e3a8a" />
                    <circle cx={cx} cy={yPos(pt.sitioPct)} r={4.5} fill="#1d4ed8" />
                    <circle cx={cx} cy={yPos(pt.avgScore)} r={3.5} fill="#0284c7" />
                    <text
                      x={cx}
                      y={chartH - 10}
                      textAnchor="middle"
                      className="fill-slate-600 text-[11px] font-mono"
                    >
                      {pt.week}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="flex flex-wrap items-center gap-5 mt-3 pt-3 border-t border-slate-100 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-0.5 bg-[#1e3a8a] inline-block" />
              MDA ≤ 15 min
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-0.5 bg-[#1d4ed8] inline-block" />
              Soporte Sitio &lt; 1 hora
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-0.5 bg-[#0284c7] inline-block" />
              Score Calidad Promedio
            </span>
          </div>
        </section>

        {/* Mesa de Ayuda vs Soporte en Sitio Comparison */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Mesa de Ayuda vs. Soporte en Sitio
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 mb-5">
              Desempeño por dimensión de calidad entre Mesa de Ayuda y Soporte en Sitio
            </p>

            <div className="space-y-5">
              {[
                { label: 'Cumplimiento ANS', key: 'slaPct' as const },
                { label: 'Adherencia a Plantillas', key: 'templatePct' as const },
                { label: 'Ortografía y Coherencia', key: 'spellingPct' as const },
                { label: 'Score Calidad Promedio', key: 'avgScore' as const },
              ].map((dim) => {
                const n1 = comparison.find((c) => c.front === 'Mesa de Ayuda');
                const n2 = comparison.find((c) => c.front === 'Soporte en Sitio');
                const v1 = n1 ? n1[dim.key] : 0;
                const v2 = n2 ? n2[dim.key] : 0;
                return (
                  <div key={dim.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">{dim.label}</span>
                      <span className="text-slate-500 tabular-nums">
                        Mesa de Ayuda {v1}% · Sitio {v2}%
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="h-2.5 w-full bg-slate-100 rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-[#1e3a8a] transition-all duration-300"
                          style={{ width: `${Math.min(100, v1)}%` }}
                        />
                      </div>
                      <div className="h-2.5 w-full bg-slate-100 rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-[#3b82f6] transition-all duration-300"
                          style={{ width: `${Math.min(100, v2)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-600 pt-4 mt-4 border-t border-slate-100">
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-[#1e3a8a] rounded-xs inline-block" />
              Mesa de Ayuda ({comparison[0]?.tickets ?? 0} tk)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-[#3b82f6] rounded-xs inline-block" />
              Soporte en Sitio ({comparison[1]?.tickets ?? 0} tk)
            </span>
          </div>
        </section>
      </div>

      {/* Group Performance Cards: Bogotá DG, Regionales, Componente 2, Mesa de Ayuda */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Rendimiento por Grupo Operativo
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Desempeño consolidado de Bogotá DG, Regionales, Componente 2 y Mesa de Ayuda
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {groupSummaries.map((grp) => (
            <div
              key={grp.group}
              className="border border-slate-200 rounded-lg p-4 space-y-2.5 bg-slate-50/40"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-[#1e3a8a]">
                    {grp.group}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {grp.evaluatedPeople}/{grp.rosterSize} auditados · {grp.tickets} eval.
                  </div>
                </div>
                <span className="font-mono text-base font-bold text-[#1e3a8a] tabular-nums">
                  {grp.tickets === 0 ? '--' : grp.avgScore.toFixed(1)}
                </span>
              </div>
              <div className="h-2 w-full bg-slate-200/80 rounded-sm overflow-hidden">
                <div
                  className="h-full bg-[#1d4ed8] transition-all duration-300"
                  style={{
                    width: `${grp.tickets === 0 ? 0 : Math.min(100, grp.avgScore)}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-600 tabular-nums">
                <span>ANS {grp.tickets === 0 ? '--' : `${grp.slaPct.toFixed(1)}%`}</span>
                <span>
                  Plant. {grp.tickets === 0 ? '--' : `${grp.templatePct.toFixed(0)}%`}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Findings Breakdown */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Distribución de Hallazgos por Categoría
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Principales brechas detectadas sobre la muestra filtrada
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 tabular-nums">
            <AlertTriangle className="w-4 h-4" />
            {current.alertas} alertas operativas abiertas
          </span>
        </div>

        <div className="space-y-3">
          {findings.map((item) => {
            const widthPct = (item.count / maxFinding) * 100;
            return (
              <div
                key={item.category}
                className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4"
              >
                <div className="sm:col-span-4 text-xs font-medium text-slate-700 truncate">
                  {item.category}
                </div>
                <div className="sm:col-span-7 h-5 bg-slate-100 rounded-sm overflow-hidden">
                  <div
                    className="h-full bg-[#1d4ed8] transition-all duration-300"
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
                <div className="sm:col-span-1 text-right text-xs font-mono font-semibold text-slate-900 tabular-nums">
                  {item.count}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
