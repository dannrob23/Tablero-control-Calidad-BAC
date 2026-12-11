import React, { useEffect, useMemo, useState } from 'react';
import { Download, Edit3, Eye, FileText, Printer } from 'lucide-react';
import {
  synthesizeWeeklyReportData,
  type ActionPlan,
  type AuditTicket,
} from '../utils/itsmAnalytics';
import {
  generateExecutiveDocxBlob,
  generateExecutivePdfBlob,
  sanitizeReportBaseName,
  triggerBlobDownload,
} from '../utils/reportGenerators';

interface ProfessionalReportTemplateProps {
  tickets: AuditTicket[];
  actionPlans?: ActionPlan[];
  initialNarrative?: string;
  initialPeriod?: string;
}

const COLSOF_LOGO_PATH = '/assets/aistudio/COLSOF_LOGO_OFICIAL_ac311cd2.png';
const AGRARIO_LOGO_PATH = '/assets/aistudio/agrariobac_129000d5.png';

function formatMinutesLabel(minutes: number | null): string {
  if (minutes === null || Number.isNaN(minutes)) return '-';
  if (minutes < 60) return `${minutes} min`;
  const hrs = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return `${hrs} h ${String(rem).padStart(2, '0')} min`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function fetchImageAsDataUrl(url: string): Promise<string> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return url;
    const blob = await resp.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : url);
      reader.onerror = () => resolve(url);
      reader.readAsDataURL(blob);
    });
  } catch {
    return url;
  }
}

function kpiTextColorClass(pct: number): string {
  if (pct >= 90) return 'text-emerald-700';
  if (pct >= 60) return 'text-amber-700';
  return 'text-red-700';
}

function kpiHexColor(pct: number): string {
  if (pct >= 90) return '#15803d';
  if (pct >= 60) return '#b45309';
  return '#b91c1c';
}

function formatTicketPrefix(id: string): string {
  const clean = (id || '').trim();
  return clean.startsWith('#') ? clean : `#${clean}`;
}

export const ProfessionalReportTemplate: React.FC<ProfessionalReportTemplateProps> = ({
  tickets,
  actionPlans = [],
  initialNarrative,
  initialPeriod,
}) => {
  const synthesized = useMemo(
    () => synthesizeWeeklyReportData(tickets, initialNarrative),
    [tickets, initialNarrative]
  );

  const signature = useMemo(
    () =>
      `${tickets.map((t) => `${t.ID_Registro}:${t.Puntaje_Calidad}:${t.Estado_Ticket}`).join('|')}::${initialNarrative || ''}::${initialPeriod || ''}`,
    [tickets, initialNarrative, initialPeriod]
  );

  const [editMode, setEditMode] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [clientContract, setClientContract] = useState(
    'Banco Agrario de Colombia (DaaS / Mantenimiento)'
  );
  const [frontsEvaluated, setFrontsEvaluated] = useState(
    'Mesa de Ayuda y Soporte en Sitio'
  );
  const [periodLabel, setPeriodLabel] = useState(
    initialPeriod || synthesized.periodLabel
  );
  const [narrative, setNarrative] = useState(synthesized.executiveNarrative);
  const [mdaStrengths, setMdaStrengths] = useState(synthesized.mdaStrengths);
  const [mdaGaps, setMdaGaps] = useState(synthesized.mdaGaps);
  const [sitioStrengths, setSitioStrengths] = useState(synthesized.sitioStrengths);
  const [sitioGaps, setSitioGaps] = useState(synthesized.sitioGaps);

  useEffect(() => {
    setPeriodLabel(initialPeriod || synthesized.periodLabel);
    setNarrative(synthesized.executiveNarrative);
    setMdaStrengths(synthesized.mdaStrengths);
    setMdaGaps(synthesized.mdaGaps);
    setSitioStrengths(synthesized.sitioStrengths);
    setSitioGaps(synthesized.sitioGaps);
  }, [signature, initialPeriod, synthesized]);

  const effectiveCommitments = useMemo(() => {
    if (actionPlans.length > 0) {
      return actionPlans.map((p) => ({
        id: p.ID_Accion,
        front: p.Frente,
        action: p.Accion_Correctiva,
        owner: p.Responsable,
        deadline: p.Fecha_Compromiso ? `${p.Fecha_Compromiso} (${p.Estado_Accion})` : p.Estado_Accion,
      }));
    }

    const derived: {
      id: string;
      front: string;
      action: string;
      owner: string;
      deadline: string;
    }[] = [];

    const mdaFail = tickets.some((t) => t.Frente === 'Mesa de Ayuda' && t.Cumple_MDA_15m === false);
    const sitioFail = tickets.some((t) => t.Frente === 'Soporte en Sitio' && t.Cumple_Sitio_1h === false);
    const missingEvidence = tickets.some((t) => t.Evidencia_Adjunta === 'No' || t.Estado_Ticket !== 'Cerrado');

    if (mdaFail) {
      derived.push({
        id: 'COMP-MDA',
        front: 'Mesa de Ayuda',
        action:
          'Priorizar el triaje y escalamiento de cola de entrada para garantizar asignaciones en ≤ 15 minutos desde la recepción del caso.',
        owner: 'Coordinación Mesa de Ayuda',
        deadline: 'Inmediato / Diario',
      });
    }
    if (sitioFail) {
      derived.push({
        id: 'COMP-SITIO-1H',
        front: 'Soporte en Sitio',
        action:
          'Registrar nota de contacto inicial o desplazamiento en la herramienta ITSM antes de completar 1 hora desde la asignación.',
        owner: 'Líder Regional / Técnicos en Sitio',
        deadline: 'Inmediato / Diario',
      });
    }
    if (missingEvidence) {
      derived.push({
        id: 'COMP-CIERRE',
        front: 'Soporte en Sitio',
        action:
          'Ejecutar cierre operativo y administrativo adjuntando acta o evidencia documental inmediatamente al finalizar la atención.',
        owner: 'Coordinación Soporte en Sitio',
        deadline: 'Inmediato / Diario',
      });
    }
    if (derived.length === 0) {
      derived.push({
        id: 'COMP-SEG',
        front: 'Mesa de Ayuda y Soporte en Sitio',
        action:
          'Mantener adherencia a plantillas estándar, tiempos ANS y adjunción oportuna de evidencias en los casos auditados.',
        owner: 'Coordinación Calidad TI · Colsof S.A.S.',
        deadline: 'Semanal / Continuo',
      });
    }
    return derived;
  }, [actionPlans, tickets]);

  const handlePrintPdf = () => {
    window.print();
  };

  const handleDownloadHtml = async () => {
    setExportingHtml(true);
    try {
      const [colsofDataUrl, agrarioDataUrl] = await Promise.all([
        fetchImageAsDataUrl(COLSOF_LOGO_PATH),
        fetchImageAsDataUrl(AGRARIO_LOGO_PATH),
      ]);

      const caseRowsHtml =
        tickets.length === 0
          ? `<tr><td colspan="8" style="text-align:center;color:#64748b;padding:16px;">No hay casos en el periodo filtrado.</td></tr>`
          : tickets
              .map((t) => {
                const isMda = t.Frente === 'Mesa de Ayuda';
                const assignTime = isMda ? formatMinutesLabel(t.Minutos_Escalamiento) : '-';
                const assignSpan = isMda && t.Hora_Recepcion && t.Hora_Escalamiento_MDA
                  ? `${t.Hora_Recepcion} → ${t.Hora_Escalamiento_MDA}`
                  : '';
                const sitioTime = !isMda ? formatMinutesLabel(t.Minutos_Respuesta_Sitio) : '-';
                const sitioSpan = !isMda && t.Hora_Recepcion && t.Hora_Primera_Nota_Sitio
                  ? `${t.Hora_Recepcion} → ${t.Hora_Primera_Nota_Sitio}`
                  : '';
                const assignColor =
                  isMda && t.Cumple_MDA_15m !== null
                    ? t.Cumple_MDA_15m
                      ? '#15803d'
                      : '#b91c1c'
                    : '#475569';
                const sitioColor =
                  !isMda && t.Cumple_Sitio_1h !== null
                    ? t.Cumple_Sitio_1h
                      ? '#15803d'
                      : '#b91c1c'
                    : '#475569';

                const slaOk = isMda ? t.Cumple_MDA_15m === true : t.Cumple_Sitio_1h === true;
                const badgePrefix = slaOk && t.Puntaje_Calidad >= 90
                  ? 'Cumple Estándar'
                  : slaOk
                    ? 'Cumple ANS / Obs.'
                    : isMda
                      ? 'Incumple MDA'
                      : 'Incumple Sitio';
                const badgeColor = t.Puntaje_Calidad >= 90 ? '#15803d' : t.Puntaje_Calidad >= 75 ? '#b45309' : '#b91c1c';
                const findingText = t.Hallazgo_Detalle || t.Accion_Recomendada || 'Gestión conforme a lineamientos ITSM.';

                return `<tr>
                  <td style="font-weight:700;color:#0f2942;white-space:nowrap;">${escapeHtml(formatTicketPrefix(t.Ticket_ID))}</td>
                  <td>${escapeHtml(t.Sitio_Regional)}</td>
                  <td>${escapeHtml(isMda ? t.Analista_MDA : 'MDA Colsof')}</td>
                  <td>
                    <div style="font-weight:700;color:${assignColor};">${escapeHtml(assignTime)}</div>
                    ${assignSpan ? `<div style="font-size:10px;color:#64748b;">${escapeHtml(assignSpan)}</div>` : ''}
                  </td>
                  <td>${escapeHtml(!isMda ? t.Tecnico_Sitio : 'N/A')}</td>
                  <td>
                    <div style="font-weight:700;color:${sitioColor};">${escapeHtml(sitioTime)}</div>
                    ${sitioSpan ? `<div style="font-size:10px;color:#64748b;">${escapeHtml(sitioSpan)}</div>` : ''}
                  </td>
                  <td>
                    <div>${escapeHtml(t.Estado_Ticket)}</div>
                    <div style="font-size:10px;color:#64748b;">Evidencia: ${escapeHtml(t.Evidencia_Adjunta)} · Plantilla: ${escapeHtml(t.Uso_Plantilla)}</div>
                  </td>
                  <td>
                    <span style="font-weight:700;color:${badgeColor};">${escapeHtml(badgePrefix)}:</span>
                    ${escapeHtml(findingText)}
                  </td>
                </tr>`;
              })
              .join('');

      const plansHtml = effectiveCommitments
        .map(
          (c) => `<tr>
            <td style="font-weight:700;color:#0f2942;">${escapeHtml(c.front)}</td>
            <td>${escapeHtml(c.action)}</td>
            <td>${escapeHtml(c.owner)}</td>
            <td style="white-space:nowrap;">${escapeHtml(c.deadline)}</td>
          </tr>`
        )
        .join('');

      const htmlDoc = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Informe Semanal de Monitoreo de Calidad y ANS - Colsof S.A.S.</title>
<style>
  @page { size: letter landscape; margin: 12mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1e293b; margin: 0; padding: 24px; background: #fff; font-size: 12px; line-height: 1.45; }
  .header-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
  .brand-kicker { color: #1d4ed8; font-size: 10px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
  .doc-title { color: #0f2942; font-size: 20px; font-weight: 700; margin: 4px 0 8px; }
  .logos { display: flex; align-items: center; gap: 14px; }
  .logos img { height: 34px; width: auto; object-fit: contain; }
  .meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 8px; font-size: 11px; }
  .divider { border-top: 2px solid #0f2942; margin: 12px 0 16px; }
  h2 { color: #0f2942; font-size: 13px; font-weight: 700; text-transform: uppercase; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin: 18px 0 10px; }
  h3 { color: #1d4ed8; font-size: 12px; font-weight: 700; margin: 10px 0 6px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 8px; text-align: left; vertical-align: top; }
  .kpi-th { background: #f1f5f9; color: #0f2942; font-weight: 700; }
  .navy-th { background: #0f2942; color: #fff; font-weight: 700; }
  .kpi-val { font-size: 15px; font-weight: 700; margin-bottom: 2px; }
  .kpi-sub { font-size: 10px; color: #475569; }
  ul { margin: 4px 0 10px 18px; padding: 0; }
  li { margin-bottom: 4px; }
  .footer { border-top: 1px solid #cbd5e1; margin-top: 22px; padding-top: 8px; display: flex; justify-content: space-between; font-size: 10px; color: #64748b; }
</style>
</head>
<body>
  <div class="header-row">
    <div>
      <div class="brand-kicker">COLSOF S.A.S. · GESTIÓN DOCUMENTAL Y DE CALIDAD</div>
      <div class="doc-title">Informe Semanal de Monitoreo de Calidad y ANS</div>
    </div>
    <div class="logos">
      <img src="${colsofDataUrl}" alt="Colsof S.A.S." />
      <img src="${agrarioDataUrl}" alt="Banco Agrario de Colombia" />
    </div>
  </div>
  <div class="meta-grid">
    <div><strong>Cliente / Contrato:</strong> ${escapeHtml(clientContract)}</div>
    <div><strong>Frentes Evaluados:</strong> ${escapeHtml(frontsEvaluated)}</div>
    <div><strong>Periodo Evaluado:</strong> ${escapeHtml(periodLabel)}</div>
  </div>
  <div class="divider"></div>

  <h2>1. Resumen Ejecutivo e Indicadores Clave (KPIS)</h2>
  <p>${escapeHtml(narrative)}</p>
  <table>
    <thead>
      <tr>
        <th class="kpi-th">Muestra Auditada</th>
        <th class="kpi-th">Escalamiento MDA (≤ 15 min)</th>
        <th class="kpi-th">1.ª Respuesta Sitio (&lt; 1 h)</th>
        <th class="kpi-th">Uso de Plantillas</th>
        <th class="kpi-th">Alertas Activas en Sitio</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>
          <div class="kpi-val" style="color:#0f2942;">${synthesized.totalCases} casos</div>
          <div class="kpi-sub">Solicitudes evaluadas</div>
        </td>
        <td>
          <div class="kpi-val" style="color:${kpiHexColor(synthesized.mdaPct)};">${synthesized.mdaTotal > 0 ? `${synthesized.mdaPct} % (${synthesized.mdaHitCount}/${synthesized.mdaTotal})` : 'N/A'}</div>
          <div class="kpi-sub">${escapeHtml(synthesized.mdaHitsText)}</div>
        </td>
        <td>
          <div class="kpi-val" style="color:${kpiHexColor(synthesized.sitioPct)};">${synthesized.sitioTotal > 0 ? `${synthesized.sitioPct} % (${synthesized.sitioHitCount}/${synthesized.sitioTotal})` : 'N/A'}</div>
          <div class="kpi-sub">${escapeHtml(synthesized.sitioHitsText)}</div>
        </td>
        <td>
          <div class="kpi-val" style="color:${kpiHexColor(synthesized.plantillaPct)};">${synthesized.plantillaPct} %</div>
          <div class="kpi-sub">${escapeHtml(synthesized.plantillaHitsText)}</div>
        </td>
        <td>
          <div class="kpi-val" style="color:${synthesized.alertsCount > 0 ? '#b91c1c' : '#15803d'};">${synthesized.alertsCount} casos</div>
          <div class="kpi-sub">${escapeHtml(synthesized.alertsText)}</div>
        </td>
      </tr>
    </tbody>
  </table>

  <h2>2. Matriz de Auditoría de Casos (Detalle Operativo)</h2>
  <table>
    <thead>
      <tr>
        <th class="navy-th">Ticket</th>
        <th class="navy-th">Sitio / Regional</th>
        <th class="navy-th">Analista MDA</th>
        <th class="navy-th">Tiempo Asignación</th>
        <th class="navy-th">Técnico Sitio</th>
        <th class="navy-th">Tiempo Resp. Sitio</th>
        <th class="navy-th">Estado / Evidencia</th>
        <th class="navy-th">Hallazgo de Calidad</th>
      </tr>
    </thead>
    <tbody>${caseRowsHtml}</tbody>
  </table>

  <h2>3. Hallazgos por Frente Operativo</h2>
  <h3>A. Mesa de Ayuda</h3>
  <ul>
    <li><strong>Fortalezas:</strong> ${escapeHtml(mdaStrengths)}</li>
    <li><strong>Brechas Detectadas:</strong> ${escapeHtml(mdaGaps)}</li>
  </ul>
  <h3>B. Soporte en Sitio</h3>
  <ul>
    <li><strong>Fortalezas:</strong> ${escapeHtml(sitioStrengths)}</li>
    <li><strong>Brechas Detectadas:</strong> ${escapeHtml(sitioGaps)}</li>
  </ul>

  <h2>4. Plan de Acción y Compromisos Semanales</h2>
  <table>
    <thead>
      <tr>
        <th class="navy-th">Frente</th>
        <th class="navy-th">Acción Correctiva / Preventiva</th>
        <th class="navy-th">Responsable</th>
        <th class="navy-th">Plazo / Frecuencia</th>
      </tr>
    </thead>
    <tbody>${plansHtml}</tbody>
  </table>

  <div class="footer">
    <span>COLSOF S.A.S. · Informe Semanal de Monitoreo de Calidad y ANS (Banco Agrario de Colombia)</span>
    <span>Mesa de Ayuda y Soporte en Sitio</span>
  </div>
</body>
</html>`;

      const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Informe_Calidad_ANS_Colsof_${new Date().toISOString().slice(0, 10)}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } finally {
      setExportingHtml(false);
    }
  };

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    try {
      const blob = await generateExecutivePdfBlob({
        tickets,
        actionPlans,
        clientContract,
        frontsEvaluated,
        periodLabel,
        executiveNarrative: narrative,
        mdaStrengths,
        mdaGaps,
        sitioStrengths,
        sitioGaps,
      });
      triggerBlobDownload(blob, `${sanitizeReportBaseName()}.pdf`);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadDocx = async () => {
    setExportingDocx(true);
    try {
      const blob = await generateExecutiveDocxBlob({
        tickets,
        actionPlans,
        clientContract,
        frontsEvaluated,
        periodLabel,
        executiveNarrative: narrative,
        mdaStrengths,
        mdaGaps,
        sitioStrengths,
        sitioGaps,
      });
      triggerBlobDownload(blob, `${sanitizeReportBaseName()}.docx`);
    } finally {
      setExportingDocx(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar hidden when printing */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 print:hidden">
        <div className="text-xs text-slate-600">
          <span className="font-semibold text-[#0f2942]">
            Plantilla Oficial Colsof S.A.S. · Banco Agrario de Colombia
          </span>{' '}
          — Lista para presentar a gerencia y coordinación en PDF o Word.
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setEditMode((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            {editMode ? (
              <>
                <Eye className="w-3.5 h-3.5 text-[#1d4ed8]" />
                Vista Final
              </>
            ) : (
              <>
                <Edit3 className="w-3.5 h-3.5 text-[#1d4ed8]" />
                Editar Textos
              </>
            )}
          </button>
          <button
            type="button"
            disabled={exportingDocx}
            onClick={handleDownloadDocx}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1d4ed8]/40 bg-blue-50 text-xs font-medium text-[#1e3a8a] hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-[#1d4ed8]" />
            {exportingDocx ? 'Generando Word...' : 'Descargar Word (.docx)'}
          </button>
          <button
            type="button"
            disabled={exportingPdf}
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0f2942] text-white text-xs font-medium hover:bg-[#1e3a8a] disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {exportingPdf ? 'Generando PDF...' : 'Descargar PDF (.pdf)'}
          </button>
          <button
            type="button"
            disabled={exportingHtml}
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            {exportingHtml ? 'HTML...' : 'HTML'}
          </button>
          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimir
          </button>
        </div>
      </div>

      {/* Institutional Printable Document Sheet */}
      <article
        aria-label="Informe Semanal de Monitoreo de Calidad y ANS Colsof"
        className="bg-white border border-slate-200 rounded-xl p-5 sm:p-8 shadow-sm space-y-6 text-slate-800 print:border-0 print:rounded-none print:shadow-none print:p-0"
      >
        {/* Dual-Logo Executive Header */}
        <header className="space-y-3 border-b-2 border-[#0f2942] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-bold tracking-wider text-[#1d4ed8] uppercase">
                COLSOF S.A.S. · GESTIÓN DOCUMENTAL Y DE CALIDAD
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0f2942] tracking-tight">
                Informe Semanal de Monitoreo de Calidad y ANS
              </h2>
            </div>

            <div className="flex items-center gap-4 bg-white px-2 py-1 rounded-lg border border-slate-100 shrink-0 self-start">
              <img
                src={COLSOF_LOGO_PATH}
                alt="Logo Oficial Colsof S.A.S."
                className="h-9 sm:h-10 w-auto object-contain"
              />
              <span className="h-7 w-px bg-slate-200" aria-hidden="true" />
              <img
                src={AGRARIO_LOGO_PATH}
                alt="Logo Oficial Banco Agrario de Colombia"
                className="h-9 sm:h-10 w-auto object-contain"
              />
            </div>
          </div>

          {editMode ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 print:hidden">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Cliente / Contrato
                </label>
                <input
                  type="text"
                  value={clientContract}
                  onChange={(e) => setClientContract(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Frentes Evaluados
                </label>
                <input
                  type="text"
                  value={frontsEvaluated}
                  onChange={(e) => setFrontsEvaluated(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Periodo Evaluado
                </label>
                <input
                  type="text"
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-slate-700 pt-1">
              <div>
                <span className="font-bold text-[#0f2942]">Cliente / Contrato:</span>{' '}
                {clientContract}
              </div>
              <div>
                <span className="font-bold text-[#0f2942]">Frentes Evaluados:</span>{' '}
                {frontsEvaluated}
              </div>
              <div>
                <span className="font-bold text-[#0f2942]">Periodo Evaluado:</span>{' '}
                {periodLabel}
              </div>
            </div>
          )}
        </header>

        {/* SECTION 1: EXECUTIVE SUMMARY & KPI TABLE */}
        <section className="space-y-3 print-avoid-break">
          <h3 className="font-display text-sm font-bold text-[#0f2942] uppercase tracking-wide border-b border-slate-200 pb-1.5">
            1. RESUMEN EJECUTIVO E INDICADORES CLAVE (KPIS)
          </h3>

          {editMode ? (
            <textarea
              aria-label="Resumen ejecutivo editable del informe"
              rows={3}
              value={narrative}
              onChange={(e) => setNarrative(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed"
            />
          ) : (
            <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed">
              {narrative}
            </p>
          )}

          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-slate-300 text-xs">
              <thead>
                <tr className="bg-slate-100 text-[#0f2942] font-bold">
                  <th className="border border-slate-300 px-3 py-2 text-left">
                    Muestra Auditada
                  </th>
                  <th className="border border-slate-300 px-3 py-2 text-left">
                    Escalamiento MDA (≤ 15 min)
                  </th>
                  <th className="border border-slate-300 px-3 py-2 text-left">
                    1.ª Respuesta Sitio (&lt; 1 h)
                  </th>
                  <th className="border border-slate-300 px-3 py-2 text-left">
                    Uso de Plantillas
                  </th>
                  <th className="border border-slate-300 px-3 py-2 text-left">
                    Alertas Activas en Sitio
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="bg-white align-top">
                  <td className="border border-slate-300 px-3 py-2.5">
                    <div className="text-base font-bold text-[#0f2942] tabular-nums">
                      {synthesized.totalCases} casos
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      Solicitudes de servicio
                    </div>
                  </td>
                  <td className="border border-slate-300 px-3 py-2.5">
                    <div
                      className={`text-base font-bold tabular-nums ${
                        synthesized.mdaTotal > 0
                          ? kpiTextColorClass(synthesized.mdaPct)
                          : 'text-slate-600'
                      }`}
                    >
                      {synthesized.mdaTotal > 0
                        ? `${synthesized.mdaPct} % (${synthesized.mdaHitCount}/${synthesized.mdaTotal})`
                        : 'N/A'}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {synthesized.mdaHitsText}
                    </div>
                  </td>
                  <td className="border border-slate-300 px-3 py-2.5">
                    <div
                      className={`text-base font-bold tabular-nums ${
                        synthesized.sitioTotal > 0
                          ? kpiTextColorClass(synthesized.sitioPct)
                          : 'text-slate-600'
                      }`}
                    >
                      {synthesized.sitioTotal > 0
                        ? `${synthesized.sitioPct} % (${synthesized.sitioHitCount}/${synthesized.sitioTotal})`
                        : 'N/A'}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {synthesized.sitioHitsText}
                    </div>
                  </td>
                  <td className="border border-slate-300 px-3 py-2.5">
                    <div
                      className={`text-base font-bold tabular-nums ${kpiTextColorClass(
                        synthesized.plantillaPct
                      )}`}
                    >
                      {synthesized.plantillaPct} %
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {synthesized.plantillaHitsText}
                    </div>
                  </td>
                  <td className="border border-slate-300 px-3 py-2.5">
                    <div
                      className={`text-base font-bold tabular-nums ${
                        synthesized.alertsCount > 0
                          ? 'text-red-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {synthesized.alertsCount} casos
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {synthesized.alertsText}
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* SECTION 2: CASE AUDIT MATRIX */}
        <section className="space-y-3">
          <h3 className="font-display text-sm font-bold text-[#0f2942] uppercase tracking-wide border-b border-slate-200 pb-1.5">
            2. MATRIZ DE AUDITORÍA DE CASOS (DETALLE OPERATIVO)
          </h3>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-slate-300 text-xs">
              <thead>
                <tr className="bg-[#0f2942] text-white font-semibold">
                  <th className="border border-[#0f2942] px-2.5 py-2 text-left">Ticket</th>
                  <th className="border border-[#0f2942] px-2.5 py-2 text-left">
                    Sitio / Regional
                  </th>
                  <th className="border border-[#0f2942] px-2.5 py-2 text-left">
                    Analista MDA
                  </th>
                  <th className="border border-[#0f2942] px-2.5 py-2 text-left">
                    Tiempo Asignación
                  </th>
                  <th className="border border-[#0f2942] px-2.5 py-2 text-left">
                    Técnico Sitio
                  </th>
                  <th className="border border-[#0f2942] px-2.5 py-2 text-left">
                    Tiempo Resp. Sitio
                  </th>
                  <th className="border border-[#0f2942] px-2.5 py-2 text-left">
                    Estado / Evidencia
                  </th>
                  <th className="border border-[#0f2942] px-2.5 py-2 text-left">
                    Hallazgo de Calidad
                  </th>
                </tr>
              </thead>
              <tbody>
                {tickets.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="border border-slate-300 px-3 py-6 text-center text-slate-500"
                    >
                      No hay casos auditados en la vista actual.
                    </td>
                  </tr>
                ) : (
                  tickets.map((t, index) => {
                    const isMda = t.Frente === 'Mesa de Ayuda';
                    const assignTime = isMda
                      ? formatMinutesLabel(t.Minutos_Escalamiento)
                      : '-';
                    const assignSpan =
                      isMda && t.Hora_Recepcion && t.Hora_Escalamiento_MDA
                        ? `${t.Hora_Recepcion} → ${t.Hora_Escalamiento_MDA}`
                        : '';
                    const sitioTime = !isMda
                      ? formatMinutesLabel(t.Minutos_Respuesta_Sitio)
                      : '-';
                    const sitioSpan =
                      !isMda && t.Hora_Recepcion && t.Hora_Primera_Nota_Sitio
                        ? `${t.Hora_Recepcion} → ${t.Hora_Primera_Nota_Sitio}`
                        : '';

                    const slaOk = isMda
                      ? t.Cumple_MDA_15m === true
                      : t.Cumple_Sitio_1h === true;
                    const findingPrefix =
                      slaOk && t.Puntaje_Calidad >= 90
                        ? 'Cumple Estándar'
                        : slaOk
                          ? 'Cumple ANS / Obs.'
                          : isMda
                            ? 'Incumple MDA'
                            : 'Incumple Sitio';
                    const findingColor =
                      t.Puntaje_Calidad >= 90
                        ? 'text-emerald-700'
                        : t.Puntaje_Calidad >= 75
                          ? 'text-amber-700'
                          : 'text-red-700';

                    return (
                      <tr
                        key={`${t.ID_Registro}-${index}`}
                        className={index % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'}
                      >
                        <td className="border border-slate-300 px-2.5 py-2 font-mono font-bold text-[#0f2942] whitespace-nowrap">
                          {formatTicketPrefix(t.Ticket_ID)}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-slate-800">
                          {t.Sitio_Regional}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-slate-800">
                          {isMda ? t.Analista_MDA : 'MDA Colsof'}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 whitespace-nowrap">
                          <div
                            className={`font-bold tabular-nums ${
                              isMda && t.Cumple_MDA_15m !== null
                                ? t.Cumple_MDA_15m
                                  ? 'text-emerald-700'
                                  : 'text-red-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {assignTime}
                          </div>
                          {assignSpan && (
                            <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                              {assignSpan}
                            </div>
                          )}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-slate-800">
                          {!isMda ? t.Tecnico_Sitio : 'N/A'}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 whitespace-nowrap">
                          <div
                            className={`font-bold tabular-nums ${
                              !isMda && t.Cumple_Sitio_1h !== null
                                ? t.Cumple_Sitio_1h
                                  ? 'text-emerald-700'
                                  : 'text-red-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {sitioTime}
                          </div>
                          {sitioSpan && (
                            <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                              {sitioSpan}
                            </div>
                          )}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2">
                          <div className="font-medium text-slate-800">
                            {t.Estado_Ticket}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Evid.: {t.Evidencia_Adjunta} · Plant.: {t.Uso_Plantilla}
                          </div>
                        </td>
                        <td className="border border-slate-300 px-2.5 py-2 text-slate-700 leading-snug max-w-[260px]">
                          <span className={`font-bold ${findingColor}`}>
                            {findingPrefix}:
                          </span>{' '}
                          {t.Hallazgo_Detalle ||
                            t.Accion_Recomendada ||
                            'Gestión conforme a estándar de calidad.'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* SECTION 3: FINDINGS BY OPERATIONAL FRONT */}
        <section className="space-y-3 print-avoid-break">
          <h3 className="font-display text-sm font-bold text-[#0f2942] uppercase tracking-wide border-b border-slate-200 pb-1.5">
            3. HALLAZGOS POR FRENTE OPERATIVO
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/40 space-y-2">
              <h4 className="font-bold text-[#1d4ed8]">A. Mesa de Ayuda</h4>
              {editMode ? (
                <div className="space-y-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                      Fortalezas MDA
                    </label>
                    <textarea
                      rows={2}
                      value={mdaStrengths}
                      onChange={(e) => setMdaStrengths(e.target.value)}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                      Brechas Detectadas MDA
                    </label>
                    <textarea
                      rows={2}
                      value={mdaGaps}
                      onChange={(e) => setMdaGaps(e.target.value)}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                    />
                  </div>
                </div>
              ) : (
                <ul className="list-disc pl-4 space-y-1.5 text-slate-700 leading-relaxed">
                  <li>
                    <strong className="text-slate-900">Fortalezas:</strong> {mdaStrengths}
                  </li>
                  <li>
                    <strong className="text-slate-900">Brechas Detectadas:</strong>{' '}
                    {mdaGaps}
                  </li>
                </ul>
              )}
            </div>

            <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/40 space-y-2">
              <h4 className="font-bold text-[#1d4ed8]">B. Soporte en Sitio</h4>
              {editMode ? (
                <div className="space-y-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                      Fortalezas Soporte en Sitio
                    </label>
                    <textarea
                      rows={2}
                      value={sitioStrengths}
                      onChange={(e) => setSitioStrengths(e.target.value)}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                      Brechas Detectadas Soporte en Sitio
                    </label>
                    <textarea
                      rows={2}
                      value={sitioGaps}
                      onChange={(e) => setSitioGaps(e.target.value)}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                    />
                  </div>
                </div>
              ) : (
                <ul className="list-disc pl-4 space-y-1.5 text-slate-700 leading-relaxed">
                  <li>
                    <strong className="text-slate-900">Fortalezas:</strong>{' '}
                    {sitioStrengths}
                  </li>
                  <li>
                    <strong className="text-slate-900">Brechas Detectadas:</strong>{' '}
                    {sitioGaps}
                  </li>
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* SECTION 4: ACTION PLAN & WEEKLY COMMITMENTS */}
        <section className="space-y-3 print-avoid-break">
          <h3 className="font-display text-sm font-bold text-[#0f2942] uppercase tracking-wide border-b border-slate-200 pb-1.5">
            4. PLAN DE ACCIÓN Y COMPROMISOS SEMANALES
          </h3>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-slate-300 text-xs">
              <thead>
                <tr className="bg-[#0f2942] text-white font-semibold">
                  <th className="border border-[#0f2942] px-3 py-2 text-left">Frente</th>
                  <th className="border border-[#0f2942] px-3 py-2 text-left">
                    Acción Correctiva / Preventiva
                  </th>
                  <th className="border border-[#0f2942] px-3 py-2 text-left">
                    Responsable
                  </th>
                  <th className="border border-[#0f2942] px-3 py-2 text-left">
                    Plazo / Frecuencia
                  </th>
                </tr>
              </thead>
              <tbody>
                {effectiveCommitments.map((c, idx) => (
                  <tr
                    key={`${c.id}-${idx}`}
                    className={idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'}
                  >
                    <td className="border border-slate-300 px-3 py-2 font-bold text-[#0f2942] whitespace-nowrap">
                      {c.front}
                    </td>
                    <td className="border border-slate-300 px-3 py-2 text-slate-700">
                      {c.action}
                    </td>
                    <td className="border border-slate-300 px-3 py-2 text-slate-800">
                      {c.owner}
                    </td>
                    <td className="border border-slate-300 px-3 py-2 text-slate-700 whitespace-nowrap">
                      {c.deadline}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Document Footer */}
        <footer className="border-t border-slate-200 pt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px] text-slate-500">
          <span>
            COLSOF S.A.S. · Informe Semanal de Monitoreo de Calidad y ANS (Banco Agrario de Colombia)
          </span>
          <span>Operación Mesa de Ayuda y Soporte en Sitio</span>
        </footer>
      </article>
    </div>
  );
};
