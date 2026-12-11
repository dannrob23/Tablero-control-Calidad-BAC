import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import {
  computeKpiSummary,
  type ActionPlan,
  type AuditTicket,
  type TicketStatus,
} from '../utils/itsmAnalytics';
import { ProfessionalReportTemplate } from './ProfessionalReportTemplate';

interface OperationalMatrixViewProps {
  tickets: AuditTicket[];
  actionPlans: ActionPlan[];
  onUpdateTicketStatus: (idRegistro: string, status: TicketStatus) => void;
  isCloudUser?: boolean;
  isAdminUser?: boolean;
}

export const OperationalMatrixView: React.FC<OperationalMatrixViewProps> = ({
  tickets,
  actionPlans,
  onUpdateTicketStatus,
  isCloudUser = false,
  isAdminUser = false,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'alerts' | 'issues'>('all');
  const [showCommittee, setShowCommittee] = useState(true);
  const [selectedTemplateRow, setSelectedTemplateRow] = useState<AuditTicket | null>(null);
  const [copiedTemplate, setCopiedTemplate] = useState(false);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter === 'alerts') {
        if (t.Estado_Ticket === 'Cerrado' && t.Evidencia_Adjunta !== 'No') return false;
      } else if (statusFilter === 'issues') {
        if (t.Puntaje_Calidad >= 90) return false;
      }
      if (!q) return true;
      return (
        t.Ticket_ID.toLowerCase().includes(q) ||
        t.Sitio_Regional.toLowerCase().includes(q) ||
        t.Analista_MDA.toLowerCase().includes(q) ||
        t.Tecnico_Sitio.toLowerCase().includes(q) ||
        t.Hallazgo_Detalle.toLowerCase().includes(q)
      );
    });
  }, [tickets, search, statusFilter]);

  const kpi = useMemo(() => computeKpiSummary(filteredRows), [filteredRows]);

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const wsAudit = XLSX.utils.json_to_sheet(filteredRows);
    const wsPlans = XLSX.utils.json_to_sheet(actionPlans);
    const wsSummary = XLSX.utils.json_to_sheet([
      {
        Fecha_Reporte: new Date().toISOString().slice(0, 10),
        Muestra_Auditada: kpi.total,
        Cumplimiento_MDA_15m_Pct: kpi.mdaPct,
        Cumplimiento_Sitio_1h_Pct: kpi.sitioPct,
        Adherencia_Plantillas_Pct: kpi.plantillaPct,
        Calidad_Redaccion_Pct: kpi.ortografiaPct,
        Score_Calidad_Promedio: kpi.avgQualityScore,
        Alertas_Activas: kpi.alertas,
      },
    ]);

    XLSX.utils.book_append_sheet(wb, wsAudit, 'Auditoria_Tickets');
    XLSX.utils.book_append_sheet(wb, wsPlans, 'Plan_Accion');
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumen_Comite');

    XLSX.writeFile(
      wb,
      `Consolidado_Calidad_ANS_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  const handleCopyModalTemplate = async () => {
    if (!selectedTemplateRow?.generatedTemplate) return;
    await navigator.clipboard.writeText(selectedTemplateRow.generatedTemplate);
    setCopiedTemplate(true);
    setTimeout(() => setCopiedTemplate(false), 1800);
  };

  const renderTrafficLight = (score: number) => {
    if (score >= 90) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          {score}/100
        </span>
      );
    }
    if (score >= 75) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 tabular-nums whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          {score}/100
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 tabular-nums whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        {score}/100
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 print:hidden">
        <div className="flex flex-1 flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Buscar en matriz operativa"
              placeholder="Buscar ticket, regional o responsable..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
            />
          </div>

          <div
            role="tablist"
            aria-label="Filtro de cumplimiento en matriz"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
          >
            {[
              { id: 'all' as const, label: `Todos (${tickets.length})` },
              { id: 'issues' as const, label: 'Con Brechas (<90)' },
              { id: 'alerts' as const, label: 'Alertas Activas' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={statusFilter === item.id}
                onClick={() => setStatusFilter(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === item.id
                    ? 'bg-white text-[#1e3a8a] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowCommittee((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileText className="w-4 h-4" />
            {showCommittee ? 'Ocultar Informe Oficial' : 'Ver Informe Oficial'}
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Descargar Excel (.xlsx)
          </button>
        </div>
      </div>

      {/* Official Weekly Monitoring Report Template (Colsof + Banco Agrario) */}
      {showCommittee && (
        <ProfessionalReportTemplate tickets={filteredRows} actionPlans={actionPlans} />
      )}

      {/* Operational Matrix Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-2.5">Fecha</th>
                <th className="py-3 px-2.5">Ticket</th>
                <th className="py-3 px-2.5">Regional</th>
                <th className="py-3 px-2.5">Frente</th>
                <th className="py-3 px-2.5">Responsable</th>
                <th className="py-3 px-2.5 text-right">ANS</th>
                <th className="py-3 px-2.5">Plantilla</th>
                <th className="py-3 px-2.5">Redacción</th>
                <th className="py-3 px-2.5">Evid.</th>
                <th className="py-3 px-2.5">Estado</th>
                <th className="py-3 px-2.5">Semáforo</th>
                <th className="py-3 px-2.5">Hallazgo / Plantilla</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 px-4 text-center text-slate-500">
                    No se encontraron tickets con los criterios actuales.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const isMda = row.Frente === 'Mesa de Ayuda';
                  const mins = isMda
                    ? row.Minutos_Escalamiento
                    : row.Minutos_Respuesta_Sitio;
                  const slaOk = isMda ? row.Cumple_MDA_15m : row.Cumple_Sitio_1h;
                  const owner = isMda ? row.Analista_MDA : row.Tecnico_Sitio;
                  const statusLocked =
                    isCloudUser && !isAdminUser && row.Estado_Ticket === 'Cerrado';

                  return (
                    <tr key={row.ID_Registro} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-2.5 whitespace-nowrap font-mono text-slate-600 tabular-nums">
                        {row.Fecha_Auditoria}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap font-mono font-semibold text-[#1e3a8a]">
                        {row.Ticket_ID}
                      </td>
                      <td
                        className="py-2.5 px-2.5 max-w-[130px] truncate text-slate-700"
                        title={row.Sitio_Regional}
                      >
                        {row.Sitio_Regional}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap text-slate-700">
                        {isMda ? 'Mesa de Ayuda' : 'Soporte en Sitio'}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap font-medium text-slate-900">
                        {owner}
                      </td>
                      <td
                        className={`py-2.5 px-2.5 text-right whitespace-nowrap font-mono tabular-nums font-medium ${
                          slaOk ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {mins !== null ? `${mins}m` : '-'}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap text-slate-700">
                        {row.Uso_Plantilla}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap text-slate-700">
                        {row.Ortografia_Coherencia === 'Con Observaciones'
                          ? 'Observ.'
                          : row.Ortografia_Coherencia}
                      </td>
                      <td
                        className={`py-2.5 px-2.5 whitespace-nowrap font-medium ${
                          row.Evidencia_Adjunta === 'No' ? 'text-red-700' : 'text-slate-700'
                        }`}
                      >
                        {row.Evidencia_Adjunta}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <select
                          aria-label={`Estado ${row.Ticket_ID}`}
                          value={row.Estado_Ticket}
                          disabled={statusLocked}
                          title={
                            statusLocked
                              ? 'Ticket cerrado (solo un coordinador puede reabrirlo en la nube)'
                              : undefined
                          }
                          onChange={(e) =>
                            onUpdateTicketStatus(
                              row.ID_Registro,
                              e.target.value as TicketStatus
                            )
                          }
                          className="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-800 disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          <option value="Cerrado">Cerrado</option>
                          <option value="En espera">En espera</option>
                          <option value="Abierto">Abierto</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-2.5">{renderTrafficLight(row.Puntaje_Calidad)}</td>
                      <td className="py-2.5 px-2.5 text-slate-600 max-w-[200px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate" title={row.Hallazgo_Detalle}>
                            {row.Hallazgo_Detalle || 'Sin hallazgos'}
                          </span>
                          {row.generatedTemplate && (
                            <button
                              type="button"
                              onClick={() => setSelectedTemplateRow(row)}
                              className="inline-flex items-center gap-1 text-[#1d4ed8] hover:text-[#1e3a8a] font-medium whitespace-nowrap shrink-0"
                            >
                              <FileCode2 className="w-3.5 h-3.5" />
                              Plantilla
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Template Modal */}
      {selectedTemplateRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Plantilla generada para ${selectedTemplateRow.Ticket_ID}`}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:hidden"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#1e3a8a]">
                  Plantilla Estándar ITSM · {selectedTemplateRow.Ticket_ID}
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedTemplateRow.Frente} · Score {selectedTemplateRow.Puntaje_Calidad}/100
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTemplateRow(null)}
                aria-label="Cerrar modal de plantilla"
                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <pre className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 whitespace-pre-wrap max-h-[380px] overflow-y-auto leading-relaxed">
              {selectedTemplateRow.generatedTemplate}
            </pre>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleCopyModalTemplate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a]"
              >
                {copiedTemplate ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedTemplate ? 'Plantilla Copiada' : 'Copiar Plantilla'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
