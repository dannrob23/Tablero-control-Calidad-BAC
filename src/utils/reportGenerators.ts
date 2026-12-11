import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  ImageRun,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import {
  getIsoWeekPeriod,
  synthesizeWeeklyReportData,
  type ActionPlan,
  type AuditTicket,
  type SynthesizedWeeklyReport,
} from './itsmAnalytics';

export const COLSOF_LOGO_PATH = '/assets/aistudio/COLSOF_LOGO_OFICIAL_ac311cd2.png';
export const AGRARIO_LOGO_PATH = '/assets/aistudio/agrariobac_129000d5.png';

export interface ReportExportPayload {
  tickets: AuditTicket[];
  actionPlans?: ActionPlan[];
  clientContract?: string;
  frontsEvaluated?: string;
  periodLabel?: string;
  executiveNarrative?: string;
  mdaStrengths?: string;
  mdaGaps?: string;
  sitioStrengths?: string;
  sitioGaps?: string;
}

export interface ReportCommitmentRow {
  id: string;
  front: string;
  action: string;
  owner: string;
  deadline: string;
}

export interface ReportMatrixRow {
  ticket: string;
  site: string;
  mdaAnalyst: string;
  assignTime: string;
  assignSpan: string;
  assignState: 'ok' | 'fail' | 'neutral';
  sitioTech: string;
  sitioTime: string;
  sitioSpan: string;
  sitioState: 'ok' | 'fail' | 'neutral';
  estadoTicket: string;
  evidenciaLine: string;
  findingPrefix: string;
  findingTone: 'ok' | 'warn' | 'fail';
  findingDetail: string;
}

export interface ResolvedReportExportModel {
  clientContract: string;
  frontsEvaluated: string;
  periodLabel: string;
  executiveNarrative: string;
  synthesized: SynthesizedWeeklyReport;
  mdaStrengths: string;
  mdaGaps: string;
  sitioStrengths: string;
  sitioGaps: string;
  matrixRows: ReportMatrixRow[];
  commitments: ReportCommitmentRow[];
}

export function formatMinutesLabel(minutes: number | null): string {
  if (minutes === null || Number.isNaN(minutes)) return '-';
  if (minutes < 60) return `${minutes} min`;
  const hrs = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return `${hrs} h ${String(rem).padStart(2, '0')} min`;
}

export function formatTicketPrefix(id: string): string {
  const clean = (id || '').trim();
  if (!clean) return '#SIN-ID';
  return clean.startsWith('#') ? clean : `#${clean}`;
}

export function deriveCommitmentsFromTickets(
  tickets: AuditTicket[],
  actionPlans: ActionPlan[] = []
): ReportCommitmentRow[] {
  if (actionPlans.length > 0) {
    return actionPlans.map((p) => ({
      id: p.ID_Accion,
      front: p.Frente,
      action: p.Accion_Correctiva,
      owner: p.Responsable,
      deadline: p.Fecha_Compromiso
        ? `${p.Fecha_Compromiso} (${p.Estado_Accion})`
        : p.Estado_Accion,
    }));
  }

  const derived: ReportCommitmentRow[] = [];
  const mdaFail = tickets.some(
    (t) => t.Frente === 'Mesa de Ayuda' && t.Cumple_MDA_15m === false
  );
  const sitioFail = tickets.some(
    (t) => t.Frente === 'Soporte en Sitio' && t.Cumple_Sitio_1h === false
  );
  const missingEvidence = tickets.some(
    (t) => t.Evidencia_Adjunta === 'No' || t.Estado_Ticket !== 'Cerrado'
  );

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
}

export function buildGapActionPlansFromTickets(tickets: AuditTicket[]): ActionPlan[] {
  const plans: ActionPlan[] = [];
  const todayStr = new Date().toISOString().slice(0, 10);
  tickets.forEach((t, idx) => {
    if (
      t.Puntaje_Calidad < 90 &&
      (t.Accion_Recomendada.trim() || t.Hallazgo_Detalle.trim())
    ) {
      const owner =
        t.Frente === 'Mesa de Ayuda'
          ? t.Analista_MDA !== 'N/A'
            ? t.Analista_MDA
            : 'Coordinación Mesa de Ayuda'
          : t.Tecnico_Sitio !== 'N/A'
            ? t.Tecnico_Sitio
            : 'Coordinación Soporte en Sitio';
      plans.push({
        ID_Accion: `AUTO-PA-${idx + 1}`,
        Fecha_Creacion: t.Fecha_Auditoria || todayStr,
        Semana_Periodo: t.Semana_Periodo || getIsoWeekPeriod(t.Fecha_Auditoria || todayStr),
        Frente: t.Frente,
        Hallazgo_Asociado: `${t.Ticket_ID}: ${t.Hallazgo_Detalle.trim() || 'Brecha ANS/Calidad'}`,
        Accion_Correctiva:
          t.Accion_Recomendada.trim() ||
          'Aplicar retroalimentación y plantilla estándar ITSM',
        Responsable: owner,
        Fecha_Compromiso: 'Inmediato / Semanal',
        Estado_Accion: 'Pendiente',
      });
    }
  });
  return plans;
}

export function sanitizeFrontNomenclature(text: string): string {
  return (text || '')
    .replace(/\(\s*N1\s*\)/gi, '')
    .replace(/\(\s*N2\s*\)/gi, '')
    .replace(/\bNivel\s*1\b/gi, 'Mesa de Ayuda')
    .replace(/\bNivel\s*2\b/gi, 'Soporte en Sitio')
    .replace(/\bN1\b/g, 'Mesa de Ayuda')
    .replace(/\bN2\b/g, 'Soporte en Sitio')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
}

export function resolveReportExportModel(
  payload: ReportExportPayload
): ResolvedReportExportModel {
  const synthesized = synthesizeWeeklyReportData(
    payload.tickets,
    payload.executiveNarrative
  );

  const matrixRows: ReportMatrixRow[] = payload.tickets.map((t) => {
    const isMda = t.Frente === 'Mesa de Ayuda';
    const assignTime = isMda ? formatMinutesLabel(t.Minutos_Escalamiento) : '-';
    const assignSpan =
      isMda && t.Hora_Recepcion && t.Hora_Escalamiento_MDA
        ? `${t.Hora_Recepcion} → ${t.Hora_Escalamiento_MDA}`
        : '';
    const sitioTime = !isMda ? formatMinutesLabel(t.Minutos_Respuesta_Sitio) : '-';
    const sitioSpan =
      !isMda && t.Hora_Recepcion && t.Hora_Primera_Nota_Sitio
        ? `${t.Hora_Recepcion} → ${t.Hora_Primera_Nota_Sitio}`
        : '';

    const assignState: 'ok' | 'fail' | 'neutral' =
      isMda && t.Cumple_MDA_15m !== null
        ? t.Cumple_MDA_15m
          ? 'ok'
          : 'fail'
        : 'neutral';
    const sitioState: 'ok' | 'fail' | 'neutral' =
      !isMda && t.Cumple_Sitio_1h !== null
        ? t.Cumple_Sitio_1h
          ? 'ok'
          : 'fail'
        : 'neutral';

    const slaOk = isMda ? t.Cumple_MDA_15m === true : t.Cumple_Sitio_1h === true;
    const findingPrefix =
      slaOk && t.Puntaje_Calidad >= 90
        ? 'Cumple Estándar'
        : slaOk
          ? 'Cumple ANS / Obs.'
          : isMda
            ? 'Incumple MDA'
            : 'Incumple Sitio';
    const findingTone: 'ok' | 'warn' | 'fail' =
      t.Puntaje_Calidad >= 90 ? 'ok' : t.Puntaje_Calidad >= 75 ? 'warn' : 'fail';

    return {
      ticket: formatTicketPrefix(t.Ticket_ID),
      site: t.Sitio_Regional,
      mdaAnalyst: isMda ? t.Analista_MDA : 'MDA Colsof',
      assignTime,
      assignSpan,
      assignState,
      sitioTech: !isMda ? t.Tecnico_Sitio : 'N/A',
      sitioTime,
      sitioSpan,
      sitioState,
      estadoTicket: t.Estado_Ticket,
      evidenciaLine: `Evid.: ${t.Evidencia_Adjunta} · Plant.: ${t.Uso_Plantilla}`,
      findingPrefix,
      findingTone,
      findingDetail: sanitizeFrontNomenclature(
        t.Hallazgo_Detalle ||
          t.Accion_Recomendada ||
          'Gestión conforme a estándar de calidad.'
      ),
    };
  });

  return {
    clientContract:
      payload.clientContract?.trim() ||
      'Banco Agrario de Colombia (DaaS / Mantenimiento)',
    frontsEvaluated: sanitizeFrontNomenclature(
      payload.frontsEvaluated?.trim() || 'Mesa de Ayuda y Soporte en Sitio'
    ),
    periodLabel: payload.periodLabel?.trim() || synthesized.periodLabel,
    executiveNarrative: sanitizeFrontNomenclature(
      payload.executiveNarrative?.trim() || synthesized.executiveNarrative
    ),
    synthesized,
    mdaStrengths: sanitizeFrontNomenclature(
      payload.mdaStrengths?.trim() || synthesized.mdaStrengths
    ),
    mdaGaps: sanitizeFrontNomenclature(
      payload.mdaGaps?.trim() || synthesized.mdaGaps
    ),
    sitioStrengths: sanitizeFrontNomenclature(
      payload.sitioStrengths?.trim() || synthesized.sitioStrengths
    ),
    sitioGaps: sanitizeFrontNomenclature(
      payload.sitioGaps?.trim() || synthesized.sitioGaps
    ),
    matrixRows,
    commitments: deriveCommitmentsFromTickets(
      payload.tickets,
      payload.actionPlans || []
    ),
  };
}

interface LoadedLogoAsset {
  dataUrl: string;
  bytes: Uint8Array;
}

async function loadLogoAsset(url: string): Promise<LoadedLogoAsset | null> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return null;
  }
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const buf = await resp.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const blob = new Blob([bytes], { type: 'image/png' });
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('FileReader error'));
      reader.readAsDataURL(blob);
    });
    if (!dataUrl) return null;
    return { dataUrl, bytes };
  } catch {
    return null;
  }
}

function getKpiRgb(pct: number): [number, number, number] {
  if (pct >= 90) return [21, 128, 61];
  if (pct >= 60) return [180, 83, 9];
  return [185, 28, 28];
}

function getKpiHex(pct: number): string {
  if (pct >= 90) return '15803D';
  if (pct >= 60) return 'B45309';
  return 'B91C1C';
}

export async function generateExecutivePdfBlob(
  payload: ReportExportPayload
): Promise<Blob> {
  const model = resolveReportExportModel(payload);
  const [colsofLogo, agrarioLogo] = await Promise.all([
    loadLogoAsset(COLSOF_LOGO_PATH),
    loadLogoAsset(AGRARIO_LOGO_PATH),
  ]);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'letter',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const contentW = pageW - marginX * 2;
  let y = 13;

  // Dual-Logo Executive Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(29, 78, 216);
  doc.text('COLSOF S.A.S. · GESTIÓN DOCUMENTAL Y DE CALIDAD', marginX, y);

  if (colsofLogo) {
    doc.addImage(colsofLogo.dataUrl, 'PNG', pageW - marginX - 66, y - 3, 30, 8.4);
  }
  if (agrarioLogo) {
    doc.addImage(agrarioLogo.dataUrl, 'PNG', pageW - marginX - 31, y - 3, 30, 8.4);
  }

  y += 6.5;
  doc.setFontSize(16);
  doc.setTextColor(15, 41, 66);
  doc.text('Informe Semanal de Monitoreo de Calidad y ANS', marginX, y);

  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);

  const colW = contentW / 3;
  const metaItems = [
    `Cliente / Contrato: ${model.clientContract}`,
    `Frentes Evaluados: ${model.frontsEvaluated}`,
    `Periodo Evaluado: ${model.periodLabel}`,
  ];
  let maxMetaLines = 1;
  metaItems.forEach((text, i) => {
    const lines = doc.splitTextToSize(text, colW - 4) as string[];
    maxMetaLines = Math.max(maxMetaLines, lines.length);
    doc.text(lines, marginX + i * colW, y);
  });

  y += maxMetaLines * 4 + 2;
  doc.setDrawColor(15, 41, 66);
  doc.setLineWidth(0.7);
  doc.line(marginX, y, pageW - marginX, y);

  // Section 1: Executive Summary & KPI Table
  y += 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 41, 66);
  doc.text('1. RESUMEN EJECUTIVO E INDICADORES CLAVE (KPIS)', marginX, y);

  y += 1.5;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(marginX, y, pageW - marginX, y);

  y += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  const narrativeLines = doc.splitTextToSize(
    model.executiveNarrative,
    contentW
  ) as string[];
  doc.text(narrativeLines, marginX, y);
  y += narrativeLines.length * 4.2 + 2;

  const s = model.synthesized;
  const mdaDisplay =
    s.mdaTotal > 0 ? `${s.mdaPct} % (${s.mdaHitCount}/${s.mdaTotal})` : 'N/A';
  const sitioDisplay =
    s.sitioTotal > 0 ? `${s.sitioPct} % (${s.sitioHitCount}/${s.sitioTotal})` : 'N/A';

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    head: [
      [
        'Muestra Auditada',
        'Escalamiento MDA (≤ 15 min)',
        '1.ª Respuesta Sitio (< 1 h)',
        'Uso de Plantillas',
        'Alertas Activas en Sitio',
      ],
    ],
    body: [
      [
        `${s.totalCases} casos\nSolicitudes de servicio`,
        `${mdaDisplay}\n${s.mdaHitsText}`,
        `${sitioDisplay}\n${s.sitioHitsText}`,
        `${s.plantillaPct} %\n${s.plantillaHitsText}`,
        `${s.alertsCount} casos\n${s.alertsText}`,
      ],
    ],
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 41, 66],
      fontStyle: 'bold',
      fontSize: 8.5,
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
      cellPadding: 3,
    },
    didParseCell: (data) => {
      if (data.section === 'body') {
        data.cell.styles.fontStyle = 'bold';
        if (data.column.index === 0) {
          data.cell.styles.textColor = [15, 41, 66];
        } else if (data.column.index === 1 && s.mdaTotal > 0) {
          data.cell.styles.textColor = getKpiRgb(s.mdaPct);
        } else if (data.column.index === 2 && s.sitioTotal > 0) {
          data.cell.styles.textColor = getKpiRgb(s.sitioPct);
        } else if (data.column.index === 3) {
          data.cell.styles.textColor = getKpiRgb(s.plantillaPct);
        } else if (data.column.index === 4) {
          data.cell.styles.textColor =
            s.alertsCount > 0 ? [185, 28, 28] : [21, 128, 61];
        }
      }
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? y + 25) + 7;

  if (y > pageH - 42) {
    doc.addPage();
    y = 16;
  }

  // Section 2: Case Audit Matrix
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 41, 66);
  doc.text('2. MATRIZ DE AUDITORÍA DE CASOS (DETALLE OPERATIVO)', marginX, y);
  y += 1.5;
  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, y, pageW - marginX, y);
  y += 3;

  const matrixBody =
    model.matrixRows.length === 0
      ? [['-', 'Sin casos auditados', '-', '-', '-', '-', '-', '-']]
      : model.matrixRows.map((row) => [
          row.ticket,
          row.site,
          row.mdaAnalyst,
          row.assignSpan ? `${row.assignTime}\n${row.assignSpan}` : row.assignTime,
          row.sitioTech,
          row.sitioSpan ? `${row.sitioTime}\n${row.sitioSpan}` : row.sitioTime,
          `${row.estadoTicket}\n${row.evidenciaLine}`,
          `${row.findingPrefix}: ${row.findingDetail}`,
        ]);

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 16 },
    theme: 'grid',
    showHead: 'everyPage',
    head: [
      [
        'Ticket',
        'Sitio / Regional',
        'Analista MDA',
        'Tiempo Asignación',
        'Técnico Sitio',
        'Tiempo Resp. Sitio',
        'Estado / Evidencia',
        'Hallazgo de Calidad',
      ],
    ],
    body: matrixBody,
    headStyles: {
      fillColor: [15, 41, 66],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
      lineColor: [15, 41, 66],
      lineWidth: 0.25,
    },
    bodyStyles: {
      fontSize: 7.8,
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
      cellPadding: 2.4,
      valign: 'top',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 21, fontStyle: 'bold', textColor: [15, 41, 66] },
      1: { cellWidth: 33 },
      2: { cellWidth: 31 },
      3: { cellWidth: 24 },
      4: { cellWidth: 31 },
      5: { cellWidth: 24 },
      6: { cellWidth: 28 },
      7: { cellWidth: contentW - (21 + 33 + 31 + 24 + 31 + 24 + 28) },
    },
    didParseCell: (data) => {
      if (data.section !== 'body' || model.matrixRows.length === 0) return;
      const rowMeta = model.matrixRows[data.row.index];
      if (!rowMeta) return;
      if (data.column.index === 3) {
        data.cell.styles.textColor =
          rowMeta.assignState === 'ok'
            ? [21, 128, 61]
            : rowMeta.assignState === 'fail'
              ? [185, 28, 28]
              : [100, 116, 139];
      } else if (data.column.index === 5) {
        data.cell.styles.textColor =
          rowMeta.sitioState === 'ok'
            ? [21, 128, 61]
            : rowMeta.sitioState === 'fail'
              ? [185, 28, 28]
              : [100, 116, 139];
      } else if (data.column.index === 7) {
        data.cell.styles.textColor =
          rowMeta.findingTone === 'ok'
            ? [21, 128, 61]
            : rowMeta.findingTone === 'warn'
              ? [180, 83, 9]
              : [185, 28, 28];
      }
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? y + 30) + 7;

  if (y > pageH - 52) {
    doc.addPage();
    y = 16;
  }

  // Section 3: Findings by Front
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 41, 66);
  doc.text('3. HALLAZGOS POR FRENTE OPERATIVO', marginX, y);
  y += 1.5;
  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, y, pageW - marginX, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 16 },
    theme: 'grid',
    head: [['A. Mesa de Ayuda', 'B. Soporte en Sitio']],
    body: [
      [
        `Fortalezas: ${model.mdaStrengths}\n\nBrechas Detectadas: ${model.mdaGaps}`,
        `Fortalezas: ${model.sitioStrengths}\n\nBrechas Detectadas: ${model.sitioGaps}`,
      ],
    ],
    headStyles: {
      fillColor: [239, 246, 255],
      textColor: [29, 78, 216],
      fontStyle: 'bold',
      fontSize: 9,
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
    },
    bodyStyles: {
      fontSize: 8.3,
      textColor: [51, 65, 85],
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
      cellPadding: 3.5,
      valign: 'top',
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? y + 30) + 7;

  if (y > pageH - 42) {
    doc.addPage();
    y = 16;
  }

  // Section 4: Action Plan & Commitments
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 41, 66);
  doc.text('4. PLAN DE ACCIÓN Y COMPROMISOS SEMANALES', marginX, y);
  y += 1.5;
  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, y, pageW - marginX, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 16 },
    theme: 'grid',
    head: [
      ['Frente', 'Acción Correctiva / Preventiva', 'Responsable', 'Plazo / Frecuencia'],
    ],
    body: model.commitments.map((c) => [c.front, c.action, c.owner, c.deadline]),
    headStyles: {
      fillColor: [15, 41, 66],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      lineColor: [15, 41, 66],
      lineWidth: 0.25,
    },
    bodyStyles: {
      fontSize: 8.2,
      textColor: [51, 65, 85],
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
      cellPadding: 2.8,
      valign: 'top',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 42, fontStyle: 'bold', textColor: [15, 41, 66] },
      2: { cellWidth: 52 },
      3: { cellWidth: 38 },
    },
  });

  // Institutional Footer on all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageH - 12, pageW - marginX, pageH - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'COLSOF S.A.S. · Informe Semanal de Monitoreo de Calidad y ANS (Banco Agrario de Colombia)',
      marginX,
      pageH - 7.5
    );
    doc.text(`Página ${p} de ${totalPages}`, pageW - marginX, pageH - 7.5, {
      align: 'right',
    });
  }

  return doc.output('blob');
}

const CELL_BORDER = {
  top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
} as const;

const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
} as const;

function makeDocxSectionHeading(title: string): Paragraph {
  return new Paragraph({
    spacing: { before: 220, after: 100 },
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
    },
    children: [
      new TextRun({
        text: title,
        bold: true,
        size: 20,
        color: '0F2942',
        font: 'Calibri',
      }),
    ],
  });
}

function makeDocxHeaderCell(
  text: string,
  widthDxa: number,
  bgHex = '0F2942',
  textHex = 'FFFFFF'
): TableCell {
  return new TableCell({
    width: { size: widthDxa, type: WidthType.DXA },
    shading: { type: ShadingType.CLEAR, fill: bgHex, color: 'auto' },
    borders: CELL_BORDER,
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [
      new Paragraph({
        children: [
          new TextRun({
            text,
            bold: true,
            size: 17,
            color: textHex,
            font: 'Calibri',
          }),
        ],
      }),
    ],
  });
}

export async function generateExecutiveDocxBlob(
  payload: ReportExportPayload
): Promise<Blob> {
  const model = resolveReportExportModel(payload);
  const [colsofLogo, agrarioLogo] = await Promise.all([
    loadLogoAsset(COLSOF_LOGO_PATH),
    loadLogoAsset(AGRARIO_LOGO_PATH),
  ]);

  const s = model.synthesized;
  const logoChildren: (TextRun | ImageRun)[] = [];
  if (colsofLogo) {
    logoChildren.push(
      new ImageRun({
        data: colsofLogo.bytes,
        transformation: { width: 108, height: 30 },
        type: 'png',
      })
    );
  }
  if (colsofLogo && agrarioLogo) {
    logoChildren.push(new TextRun({ text: '   ' }));
  }
  if (agrarioLogo) {
    logoChildren.push(
      new ImageRun({
        data: agrarioLogo.bytes,
        transformation: { width: 108, height: 30 },
        type: 'png',
      })
    );
  }
  if (logoChildren.length === 0) {
    logoChildren.push(
      new TextRun({
        text: 'COLSOF S.A.S. · BANCO AGRARIO DE COLOMBIA',
        bold: true,
        size: 18,
        color: '0F2942',
        font: 'Calibri',
      })
    );
  }

  const headerTable = new Table({
    width: { size: 14400, type: WidthType.DXA },
    columnWidths: [9200, 5200],
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 9200, type: WidthType.DXA },
            borders: NO_BORDERS,
            verticalAlign: VerticalAlign.CENTER,
            children: [
              new Paragraph({
                spacing: { after: 40 },
                children: [
                  new TextRun({
                    text: 'COLSOF S.A.S. · GESTIÓN DOCUMENTAL Y DE CALIDAD',
                    bold: true,
                    size: 16,
                    color: '1D4ED8',
                    font: 'Calibri',
                  }),
                ],
              }),
              new Paragraph({
                children: [
                  new TextRun({
                    text: 'Informe Semanal de Monitoreo de Calidad y ANS',
                    bold: true,
                    size: 32,
                    color: '0F2942',
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 5200, type: WidthType.DXA },
            borders: NO_BORDERS,
            verticalAlign: VerticalAlign.CENTER,
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: logoChildren,
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const metaTable = new Table({
    width: { size: 14400, type: WidthType.DXA },
    columnWidths: [4800, 4800, 4800],
    rows: [
      new TableRow({
        children: [
          { label: 'Cliente / Contrato: ', val: model.clientContract },
          { label: 'Frentes Evaluados: ', val: model.frontsEvaluated },
          { label: 'Periodo Evaluado: ', val: model.periodLabel },
        ].map(
          (item) =>
            new TableCell({
              width: { size: 4800, type: WidthType.DXA },
              borders: {
                top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                bottom: { style: BorderStyle.SINGLE, size: 14, color: '0F2942' },
              },
              margins: { top: 80, bottom: 120, left: 0, right: 80 },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: item.label,
                      bold: true,
                      size: 17,
                      color: '0F2942',
                      font: 'Calibri',
                    }),
                    new TextRun({
                      text: item.val,
                      size: 17,
                      color: '334155',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            })
        ),
      }),
    ],
  });

  const kpiCols = [2200, 3050, 3050, 2900, 3200];
  const mdaVal =
    s.mdaTotal > 0 ? `${s.mdaPct} % (${s.mdaHitCount}/${s.mdaTotal})` : 'N/A';
  const sitioVal =
    s.sitioTotal > 0 ? `${s.sitioPct} % (${s.sitioHitCount}/${s.sitioTotal})` : 'N/A';

  const kpiTable = new Table({
    width: { size: 14400, type: WidthType.DXA },
    columnWidths: kpiCols,
    rows: [
      new TableRow({
        children: [
          makeDocxHeaderCell('Muestra Auditada', kpiCols[0], 'F1F5F9', '0F2942'),
          makeDocxHeaderCell('Escalamiento MDA (≤ 15 min)', kpiCols[1], 'F1F5F9', '0F2942'),
          makeDocxHeaderCell('1.ª Respuesta Sitio (< 1 h)', kpiCols[2], 'F1F5F9', '0F2942'),
          makeDocxHeaderCell('Uso de Plantillas', kpiCols[3], 'F1F5F9', '0F2942'),
          makeDocxHeaderCell('Alertas Activas en Sitio', kpiCols[4], 'F1F5F9', '0F2942'),
        ],
      }),
      new TableRow({
        children: [
          {
            val: `${s.totalCases} casos`,
            sub: 'Solicitudes de servicio',
            color: '0F2942',
            w: kpiCols[0],
          },
          {
            val: mdaVal,
            sub: s.mdaHitsText,
            color: s.mdaTotal > 0 ? getKpiHex(s.mdaPct) : '475569',
            w: kpiCols[1],
          },
          {
            val: sitioVal,
            sub: s.sitioHitsText,
            color: s.sitioTotal > 0 ? getKpiHex(s.sitioPct) : '475569',
            w: kpiCols[2],
          },
          {
            val: `${s.plantillaPct} %`,
            sub: s.plantillaHitsText,
            color: getKpiHex(s.plantillaPct),
            w: kpiCols[3],
          },
          {
            val: `${s.alertsCount} casos`,
            sub: s.alertsText,
            color: s.alertsCount > 0 ? 'B91C1C' : '15803D',
            w: kpiCols[4],
          },
        ].map(
          (kpi) =>
            new TableCell({
              width: { size: kpi.w, type: WidthType.DXA },
              borders: CELL_BORDER,
              margins: { top: 90, bottom: 90, left: 100, right: 100 },
              children: [
                new Paragraph({
                  spacing: { after: 40 },
                  children: [
                    new TextRun({
                      text: kpi.val,
                      bold: true,
                      size: 24,
                      color: kpi.color,
                      font: 'Calibri',
                    }),
                  ],
                }),
                new Paragraph({
                  children: [
                    new TextRun({
                      text: kpi.sub,
                      size: 16,
                      color: '475569',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            })
        ),
      }),
    ],
  });

  const matrixCols = [1150, 1950, 1800, 1450, 1800, 1450, 1650, 3150];
  const matrixDataRows =
    model.matrixRows.length === 0
      ? [
          new TableRow({
            children: [
              new TableCell({
                columnSpan: 8,
                borders: CELL_BORDER,
                margins: { top: 120, bottom: 120, left: 100, right: 100 },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                      new TextRun({
                        text: 'No hay casos auditados en la muestra.',
                        size: 18,
                        color: '64748B',
                        font: 'Calibri',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ]
      : model.matrixRows.map((r, idx) => {
          const rowFill = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
          const assignColor =
            r.assignState === 'ok'
              ? '15803D'
              : r.assignState === 'fail'
                ? 'B91C1C'
                : '64748B';
          const sitioColor =
            r.sitioState === 'ok'
              ? '15803D'
              : r.sitioState === 'fail'
                ? 'B91C1C'
                : '64748B';
          const findColor =
            r.findingTone === 'ok'
              ? '15803D'
              : r.findingTone === 'warn'
                ? 'B45309'
                : 'B91C1C';

          const cellMargin = { top: 70, bottom: 70, left: 80, right: 80 };
          const makePlainCell = (text: string, w: number, bold = false, color = '1E293B') =>
            new TableCell({
              width: { size: w, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: rowFill, color: 'auto' },
              borders: CELL_BORDER,
              margins: cellMargin,
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text,
                      bold,
                      size: 16,
                      color,
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            });

          return new TableRow({
            children: [
              makePlainCell(r.ticket, matrixCols[0], true, '0F2942'),
              makePlainCell(r.site, matrixCols[1]),
              makePlainCell(r.mdaAnalyst, matrixCols[2]),
              new TableCell({
                width: { size: matrixCols[3], type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: rowFill, color: 'auto' },
                borders: CELL_BORDER,
                margins: cellMargin,
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: r.assignTime,
                        bold: true,
                        size: 16,
                        color: assignColor,
                        font: 'Calibri',
                      }),
                    ],
                  }),
                  ...(r.assignSpan
                    ? [
                        new Paragraph({
                          children: [
                            new TextRun({
                              text: r.assignSpan,
                              size: 14,
                              color: '64748B',
                              font: 'Calibri',
                            }),
                          ],
                        }),
                      ]
                    : []),
                ],
              }),
              makePlainCell(r.sitioTech, matrixCols[4]),
              new TableCell({
                width: { size: matrixCols[5], type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: rowFill, color: 'auto' },
                borders: CELL_BORDER,
                margins: cellMargin,
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: r.sitioTime,
                        bold: true,
                        size: 16,
                        color: sitioColor,
                        font: 'Calibri',
                      }),
                    ],
                  }),
                  ...(r.sitioSpan
                    ? [
                        new Paragraph({
                          children: [
                            new TextRun({
                              text: r.sitioSpan,
                              size: 14,
                              color: '64748B',
                              font: 'Calibri',
                            }),
                          ],
                        }),
                      ]
                    : []),
                ],
              }),
              new TableCell({
                width: { size: matrixCols[6], type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: rowFill, color: 'auto' },
                borders: CELL_BORDER,
                margins: cellMargin,
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: r.estadoTicket,
                        bold: true,
                        size: 16,
                        color: '1E293B',
                        font: 'Calibri',
                      }),
                    ],
                  }),
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: r.evidenciaLine,
                        size: 14,
                        color: '64748B',
                        font: 'Calibri',
                      }),
                    ],
                  }),
                ],
              }),
              new TableCell({
                width: { size: matrixCols[7], type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, fill: rowFill, color: 'auto' },
                borders: CELL_BORDER,
                margins: cellMargin,
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: `${r.findingPrefix}: `,
                        bold: true,
                        size: 16,
                        color: findColor,
                        font: 'Calibri',
                      }),
                      new TextRun({
                        text: r.findingDetail,
                        size: 16,
                        color: '334155',
                        font: 'Calibri',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          });
        });

  const matrixTable = new Table({
    width: { size: 14400, type: WidthType.DXA },
    columnWidths: matrixCols,
    rows: [
      new TableRow({
        tableHeader: true,
        children: [
          makeDocxHeaderCell('Ticket', matrixCols[0]),
          makeDocxHeaderCell('Sitio / Regional', matrixCols[1]),
          makeDocxHeaderCell('Analista MDA', matrixCols[2]),
          makeDocxHeaderCell('Tiempo Asignación', matrixCols[3]),
          makeDocxHeaderCell('Técnico Sitio', matrixCols[4]),
          makeDocxHeaderCell('Tiempo Resp. Sitio', matrixCols[5]),
          makeDocxHeaderCell('Estado / Evidencia', matrixCols[6]),
          makeDocxHeaderCell('Hallazgo de Calidad', matrixCols[7]),
        ],
      }),
      ...matrixDataRows,
    ],
  });

  const findingsTable = new Table({
    width: { size: 14400, type: WidthType.DXA },
    columnWidths: [7200, 7200],
    rows: [
      new TableRow({
        children: [
          makeDocxHeaderCell('A. Mesa de Ayuda', 7200, 'EFF6FF', '1D4ED8'),
          makeDocxHeaderCell('B. Soporte en Sitio', 7200, 'EFF6FF', '1D4ED8'),
        ],
      }),
      new TableRow({
        children: [
          { strengths: model.mdaStrengths, gaps: model.mdaGaps },
          { strengths: model.sitioStrengths, gaps: model.sitioGaps },
        ].map(
          (frontBlock) =>
            new TableCell({
              width: { size: 7200, type: WidthType.DXA },
              borders: CELL_BORDER,
              margins: { top: 90, bottom: 90, left: 110, right: 110 },
              children: [
                new Paragraph({
                  spacing: { after: 60 },
                  children: [
                    new TextRun({
                      text: '• Fortalezas: ',
                      bold: true,
                      size: 17,
                      color: '0F172A',
                      font: 'Calibri',
                    }),
                    new TextRun({
                      text: frontBlock.strengths,
                      size: 17,
                      color: '334155',
                      font: 'Calibri',
                    }),
                  ],
                }),
                new Paragraph({
                  children: [
                    new TextRun({
                      text: '• Brechas Detectadas: ',
                      bold: true,
                      size: 17,
                      color: '0F172A',
                      font: 'Calibri',
                    }),
                    new TextRun({
                      text: frontBlock.gaps,
                      size: 17,
                      color: '334155',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            })
        ),
      }),
    ],
  });

  const planCols = [2200, 6600, 3200, 2400];
  const plansTable = new Table({
    width: { size: 14400, type: WidthType.DXA },
    columnWidths: planCols,
    rows: [
      new TableRow({
        tableHeader: true,
        children: [
          makeDocxHeaderCell('Frente', planCols[0]),
          makeDocxHeaderCell('Acción Correctiva / Preventiva', planCols[1]),
          makeDocxHeaderCell('Responsable', planCols[2]),
          makeDocxHeaderCell('Plazo / Frecuencia', planCols[3]),
        ],
      }),
      ...model.commitments.map((c, idx) => {
        const fill = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
        const m = { top: 80, bottom: 80, left: 100, right: 100 };
        return new TableRow({
          children: [
            new TableCell({
              width: { size: planCols[0], type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
              borders: CELL_BORDER,
              margins: m,
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: c.front,
                      bold: true,
                      size: 17,
                      color: '0F2942',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: planCols[1], type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
              borders: CELL_BORDER,
              margins: m,
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: c.action,
                      size: 17,
                      color: '334155',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: planCols[2], type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
              borders: CELL_BORDER,
              margins: m,
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: c.owner,
                      size: 17,
                      color: '1E293B',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: planCols[3], type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
              borders: CELL_BORDER,
              margins: m,
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: c.deadline,
                      size: 17,
                      color: '334155',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            }),
          ],
        });
      }),
    ],
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: PageOrientation.LANDSCAPE,
              width: 15840,
              height: 12240,
            },
            margin: {
              top: 720,
              bottom: 720,
              left: 720,
              right: 720,
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: 'COLSOF S.A.S. · Informe Semanal de Monitoreo de Calidad y ANS (Banco Agrario de Colombia)   |   Página ',
                    size: 15,
                    color: '64748B',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 15,
                    color: '64748B',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    text: ' de ',
                    size: 15,
                    color: '64748B',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    size: 15,
                    color: '64748B',
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        children: [
          headerTable,
          metaTable,
          makeDocxSectionHeading('1. RESUMEN EJECUTIVO E INDICADORES CLAVE (KPIS)'),
          new Paragraph({
            spacing: { after: 140 },
            children: [
              new TextRun({
                text: model.executiveNarrative,
                size: 19,
                color: '334155',
                font: 'Calibri',
              }),
            ],
          }),
          kpiTable,
          makeDocxSectionHeading('2. MATRIZ DE AUDITORÍA DE CASOS (DETALLE OPERATIVO)'),
          matrixTable,
          makeDocxSectionHeading('3. HALLAZGOS POR FRENTE OPERATIVO'),
          findingsTable,
          makeDocxSectionHeading('4. PLAN DE ACCIÓN Y COMPROMISOS SEMANALES'),
          plansTable,
        ],
      },
    ],
  });

  return Packer.toBlob(doc);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function sanitizeReportBaseName(sourceName?: string): string {
  const stem = (sourceName || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const datePart = new Date().toISOString().slice(0, 10);
  return stem
    ? `Informe_Calidad_ANS_Colsof_${stem}_${datePart}`
    : `Informe_Calidad_ANS_Colsof_${datePart}`;
}

export interface GeneratedManagementPackage {
  pdfBlob: Blob;
  docxBlob: Blob;
  pdfFilename: string;
  docxFilename: string;
}

export async function generateManagementPackage(
  payload: ReportExportPayload,
  sourceFileName?: string
): Promise<GeneratedManagementPackage> {
  const base = sanitizeReportBaseName(sourceFileName);
  const [pdfBlob, docxBlob] = await Promise.all([
    generateExecutivePdfBlob(payload),
    generateExecutiveDocxBlob(payload),
  ]);
  return {
    pdfBlob,
    docxBlob,
    pdfFilename: `${base}.pdf`,
    docxFilename: `${base}.docx`,
  };
}
