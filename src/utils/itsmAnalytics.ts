import {
  AUDIT_GROUPS,
  canonicalizePersonName,
  findTeamMemberByName,
  getAuditGroupForPersonAndSite,
  getPersonGroupingKey,
  getRosterByGroup,
  isPlaceholderPersonName,
  MESA_DE_AYUDA_STAFF,
  SOPORTE_EN_SITIO_STAFF,
  type AuditGroup,
} from '../data/teamDirectory';

export type FrontType = 'Mesa de Ayuda' | 'Soporte en Sitio';
export type TemplateCompliance = 'Cumple' | 'Parcial' | 'No Cumple';
export type SpellingQuality = 'Cumple' | 'Con Observaciones' | 'No Cumple';
export type EvidenceStatus = 'Sí' | 'No' | 'N/A';
export type TicketStatus = 'Abierto' | 'En espera' | 'Cerrado';
export type ActionStatus = 'Pendiente' | 'En Proceso' | 'Cerrada';
export type AuditSourceType =
  | 'manual'
  | 'csv_excel'
  | 'report_ai'
  | 'screenshot_ai'
  | 'demo_seed';

export interface AuditTicket {
  ID_Registro: string;
  Fecha_Auditoria: string;
  Semana_Periodo: string;
  Ticket_ID: string;
  Sitio_Regional: string;
  Frente: FrontType;
  Analista_MDA: string;
  Hora_Recepcion: string;
  Hora_Escalamiento_MDA: string;
  Minutos_Escalamiento: number | null;
  Cumple_MDA_15m: boolean | null;
  Tecnico_Sitio: string;
  Hora_Primera_Nota_Sitio: string;
  Minutos_Respuesta_Sitio: number | null;
  Cumple_Sitio_1h: boolean | null;
  Uso_Plantilla: TemplateCompliance;
  Ortografia_Coherencia: SpellingQuality;
  Evidencia_Adjunta: EvidenceStatus;
  Estado_Ticket: TicketStatus;
  Puntaje_Calidad: number;
  Hallazgo_Detalle: string;
  Accion_Recomendada: string;
  sourceType?: AuditSourceType;
  generatedTemplate?: string;
}

export interface ActionPlan {
  ID_Accion: string;
  Fecha_Creacion: string;
  Semana_Periodo: string;
  Frente: FrontType;
  Hallazgo_Asociado: string;
  Accion_Correctiva: string;
  Responsable: string;
  Fecha_Compromiso: string;
  Estado_Accion: ActionStatus;
}

export interface IngestedReport {
  ID_Informe: string;
  fileName: string;
  sourceFormat: 'csv_excel' | 'ai_report' | 'ai_screenshot';
  executiveSummary: string;
  ticketsCount: number;
  plansCount: number;
  createdAt?: string;
}

export interface RawAiTicketEvaluation {
  caseNumber?: number;
  paginaReferencia?: string;
  ticketId?: string;
  fechaAuditoria?: string;
  sitioRegional?: string;
  frente?: string;
  responsable?: string;
  horaRecepcion?: string;
  horaAtencion?: string;
  usoPlantilla?: string;
  ortografiaCoherencia?: string;
  evidenciaAdjunta?: string;
  estadoTicket?: string;
  hallazgoDetalle?: string;
  accionRecomendada?: string;
  resumenEvaluacion?: string;
  plantillaGenerada?: string;
}

export interface AuditReviewDraft {
  draftId: string;
  caseNumber: number;
  paginaReferencia: string;
  included: boolean;
  approved: boolean;
  fechaAuditoria: string;
  ticketId: string;
  sitioRegional: string;
  frente: FrontType;
  responsable: string;
  horaRecepcion: string;
  horaAtencion: string;
  usoPlantilla: TemplateCompliance;
  ortografiaCoherencia: SpellingQuality;
  evidenciaAdjunta: EvidenceStatus;
  estadoTicket: TicketStatus;
  hallazgoDetalle: string;
  accionRecomendada: string;
  resumenEvaluacion: string;
  plantillaGenerada: string;
}

export function recalculateDraftMetrics(draft: AuditReviewDraft): {
  minutes: number | null;
  cumpleMda: boolean | null;
  cumpleSitio: boolean | null;
  score: number;
  slaOk: boolean;
} {
  const minutes = calculateElapsedMinutes(draft.horaRecepcion, draft.horaAtencion);
  const isMda = draft.frente === 'Mesa de Ayuda';
  const cumpleMda =
    isMda && minutes !== null ? minutes <= SLA_MDA_MAX_MINUTES : null;
  const cumpleSitio =
    !isMda && minutes !== null ? minutes < SLA_SITIO_MAX_MINUTES : null;
  const score = calculateQualityScore({
    front: draft.frente,
    cumpleMda,
    cumpleSitio,
    usoPlantilla: draft.usoPlantilla,
    ortografia: draft.ortografiaCoherencia,
    evidencia: draft.evidenciaAdjunta,
  });
  const slaOk = isMda ? cumpleMda === true : cumpleSitio === true;
  return { minutes, cumpleMda, cumpleSitio, score, slaOk };
}

export function buildAuditTicketFromDraft(
  draft: AuditReviewDraft,
  sourceType: AuditSourceType = 'screenshot_ai',
  suffix = ''
): AuditTicket {
  const today = new Date().toISOString().slice(0, 10);
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test((draft.fechaAuditoria || '').trim())
    ? draft.fechaAuditoria.trim()
    : today;
  const matchedMember = findTeamMemberByName(draft.responsable || '');
  const front: FrontType = draft.frente;
  const isMda = front === 'Mesa de Ayuda';
  const metrics = recalculateDraftMetrics(draft);
  const ownerRaw = (draft.responsable || '').trim();
  const owner = matchedMember?.name || (ownerRaw ? canonicalizePersonName(ownerRaw) : 'Sin Asignar');
  const uniqueSuffix = suffix ? `-${suffix}` : `-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

  return {
    ID_Registro: `AUD-SCR-${Date.now().toString(36).toUpperCase()}${uniqueSuffix}`,
    Fecha_Auditoria: fecha,
    Semana_Periodo: getIsoWeekPeriod(fecha),
    Ticket_ID: (draft.ticketId || 'INC-SCR').trim().toUpperCase().slice(0, 40),
    Sitio_Regional: (
      (draft.sitioRegional || '').trim() ||
      matchedMember?.defaultSite ||
      'Bogotá - Sede Central'
    ).slice(0, 100),
    Frente: front,
    Analista_MDA: isMda ? owner.slice(0, 100) : 'N/A',
    Hora_Recepcion: draft.horaRecepcion,
    Hora_Escalamiento_MDA: isMda ? draft.horaAtencion : '',
    Minutos_Escalamiento: isMda ? metrics.minutes : null,
    Cumple_MDA_15m: isMda ? metrics.cumpleMda : null,
    Tecnico_Sitio: !isMda ? owner.slice(0, 100) : 'N/A',
    Hora_Primera_Nota_Sitio: !isMda ? draft.horaAtencion : '',
    Minutos_Respuesta_Sitio: !isMda ? metrics.minutes : null,
    Cumple_Sitio_1h: !isMda ? metrics.cumpleSitio : null,
    Uso_Plantilla: draft.usoPlantilla,
    Ortografia_Coherencia: draft.ortografiaCoherencia,
    Evidencia_Adjunta: draft.evidenciaAdjunta,
    Estado_Ticket: draft.estadoTicket,
    Puntaje_Calidad: metrics.score,
    Hallazgo_Detalle: draft.hallazgoDetalle.trim().slice(0, 1500),
    Accion_Recomendada: draft.accionRecomendada.trim().slice(0, 1500),
    sourceType,
    generatedTemplate: draft.plantillaGenerada.trim().slice(0, 4000),
  };
}

export function formatCommitteeReviewClipboard(
  fileName: string,
  sampleSummary: string,
  drafts: AuditReviewDraft[]
): string {
  const active = drafts.filter((d) => d.included);
  const lines: string[] = [
    `AUDITORÍA DE MUESTRA ITSM / ANS — ${fileName}`,
    `Casos revisados: ${active.length}`,
  ];
  if (sampleSummary.trim()) {
    lines.push(`Resumen Ejecutivo: ${sampleSummary.trim()}`);
  }
  lines.push('');

  active.forEach((d, idx) => {
    const m = recalculateDraftMetrics(d);
    const ansLabel =
      d.frente === 'Mesa de Ayuda'
        ? m.slaOk
          ? 'Cumple ANS ≤15m'
          : 'Incumple ANS >15m'
        : m.slaOk
          ? 'Cumple ANS <60m'
          : 'Incumple ANS ≥60m';
    lines.push(
      `--- CASO ${idx + 1}: ${d.ticketId} (${d.frente} · ${d.responsable || 'Sin Asignar'}) ---`
    );
    lines.push(
      `Sitio: ${d.sitioRegional} | Tiempo: ${m.minutes ?? '--'} min (${ansLabel}) | Score: ${m.score}/100`
    );
    lines.push(
      `Calidad: Plantilla [${d.usoPlantilla}] · Ortografía [${d.ortografiaCoherencia}] · Evidencia [${d.evidenciaAdjunta}] · Estado [${d.estadoTicket}]`
    );
    if (d.hallazgoDetalle.trim()) {
      lines.push(`Hallazgo: ${d.hallazgoDetalle.trim()}`);
    }
    if (d.accionRecomendada.trim()) {
      lines.push(`Acción Recomendada: ${d.accionRecomendada.trim()}`);
    }
    if (d.plantillaGenerada.trim()) {
      lines.push('Plantilla Estándar ITSM:');
      lines.push(d.plantillaGenerada.trim());
    }
    lines.push('');
  });

  return lines.join('\n').trim();
}

export function ticketToReviewDraft(
  ticket: AuditTicket,
  opts: {
    caseNumber?: number;
    paginaReferencia?: string;
    resumenEvaluacion?: string;
    plantillaGenerada?: string;
  } = {}
): AuditReviewDraft {
  const isMda = ticket.Frente === 'Mesa de Ayuda';
  const caseNumber = opts.caseNumber ?? 1;
  return {
    draftId: `${ticket.ID_Registro}-${caseNumber}`,
    caseNumber,
    paginaReferencia: (opts.paginaReferencia || `Caso ${caseNumber}`).slice(0, 60),
    included: true,
    approved: false,
    fechaAuditoria: ticket.Fecha_Auditoria || new Date().toISOString().slice(0, 10),
    ticketId: ticket.Ticket_ID || `INC-${caseNumber}`,
    sitioRegional: ticket.Sitio_Regional || 'Bogotá - Sede Central',
    frente: ticket.Frente,
    responsable: isMda ? ticket.Analista_MDA : ticket.Tecnico_Sitio,
    horaRecepcion: ticket.Hora_Recepcion || '08:00',
    horaAtencion:
      (isMda ? ticket.Hora_Escalamiento_MDA : ticket.Hora_Primera_Nota_Sitio) ||
      (isMda ? '08:12' : '08:45'),
    usoPlantilla: ticket.Uso_Plantilla,
    ortografiaCoherencia: ticket.Ortografia_Coherencia,
    evidenciaAdjunta: ticket.Evidencia_Adjunta,
    estadoTicket: ticket.Estado_Ticket,
    hallazgoDetalle: ticket.Hallazgo_Detalle,
    accionRecomendada: ticket.Accion_Recomendada,
    resumenEvaluacion: (opts.resumenEvaluacion || '').trim(),
    plantillaGenerada: opts.plantillaGenerada || ticket.generatedTemplate || '',
  };
}

export interface SynthesizedWeeklyReport {
  periodLabel: string;
  executiveNarrative: string;
  totalCases: number;
  mdaTotal: number;
  mdaHitCount: number;
  mdaPct: number;
  mdaHitsText: string;
  sitioTotal: number;
  sitioHitCount: number;
  sitioPct: number;
  sitioHitsText: string;
  plantillaCount: number;
  plantillaPct: number;
  plantillaHitsText: string;
  alertsCount: number;
  alertsText: string;
  mdaStrengths: string;
  mdaGaps: string;
  sitioStrengths: string;
  sitioGaps: string;
}

export function synthesizeWeeklyReportData(
  tickets: AuditTicket[],
  customNarrative?: string
): SynthesizedWeeklyReport {
  const kpi = computeKpiSummary(tickets);
  const dates = tickets
    .map((t) => t.Fecha_Auditoria)
    .filter(Boolean)
    .sort();
  const weeks = Array.from(
    new Set(tickets.map((t) => t.Semana_Periodo).filter(Boolean))
  ).sort();

  const periodLabel =
    dates.length === 0
      ? 'Periodo Actual'
      : dates[0] === dates[dates.length - 1]
        ? `${dates[0]} (${weeks[0] || ''})`.trim()
        : `${dates[0]} al ${dates[dates.length - 1]}${weeks.length === 1 ? ` (${weeks[0]})` : ''}`;

  const mdaRows = tickets.filter((t) => t.Frente === 'Mesa de Ayuda');
  const mdaHits = mdaRows.filter((t) => t.Cumple_MDA_15m === true);
  const mdaBreaches = mdaRows.filter((t) => t.Cumple_MDA_15m === false);

  const sitioRows = tickets.filter((t) => t.Frente === 'Soporte en Sitio');
  const sitioHits = sitioRows.filter((t) => t.Cumple_Sitio_1h === true);
  const sitioBreaches = sitioRows.filter((t) => t.Cumple_Sitio_1h === false);

  const tplHits = tickets.filter((t) => t.Uso_Plantilla === 'Cumple');
  const alertRows = tickets.filter(
    (t) => t.Estado_Ticket !== 'Cerrado' || t.Evidencia_Adjunta === 'No'
  );
  const uniqueAlertRows = Array.from(
    new Map(
      alertRows.map((t) => [canonicalTicketKey(t.Ticket_ID, t.ID_Registro), t])
    ).values()
  );

  const formatIdList = (list: AuditTicket[], fallback: string) => {
    if (list.length === 0) return fallback;
    const uniqueIds = Array.from(
      new Set(list.map((t) => `#${t.Ticket_ID.replace(/^#/, '')}`))
    );
    const shown = uniqueIds.slice(0, 4);
    return uniqueIds.length > 4
      ? `${shown.join(', ')} (+${uniqueIds.length - 4})`
      : shown.join(', ');
  };

  const mdaStrengths =
    mdaHits.length > 0
      ? `Agilidad destacada en escalamientos dentro de ventana (≤ 15 min) en ${mdaHits.length} de ${mdaRows.length} casos (${formatIdList(mdaHits, '')}) con aplicación consistente de plantilla.`
      : mdaRows.length > 0
        ? 'Se mantiene registro de casos escalados para trazabilidad operativa.'
        : 'Sin casos de Mesa de Ayuda incluidos en la muestra evaluada.';

  const mdaGaps =
    mdaBreaches.length > 0
      ? `Demoras superiores a 15 minutos en ${mdaBreaches.length} caso(s) (${formatIdList(mdaBreaches, '')}), reduciendo la ventana operativa para atención en sitio.`
      : mdaRows.length > 0
        ? 'Sin brechas de tiempo en los escalamientos auditados de Mesa de Ayuda.'
        : 'N/A en esta muestra.';

  const sitioStrengths =
    sitioHits.length > 0
      ? `Respuesta oportuna (< 1 hora) en ${sitioHits.length} de ${sitioRows.length} atenciones en sitio (${formatIdList(sitioHits, '')}) con documentación estructurada.`
      : sitioRows.length > 0
        ? 'Se registra seguimiento técnico en campo sobre las solicitudes asignadas.'
        : 'Sin casos de Soporte en Sitio incluidos en la muestra evaluada.';

  const sitioGaps =
    sitioBreaches.length > 0 || uniqueAlertRows.length > 0
      ? `Oportunidad de mejora en primera nota < 1 h (${sitioBreaches.length} brecha(s)) y cierre documental con evidencia adjunta (${uniqueAlertRows.length} alerta(s) activa(s): ${formatIdList(uniqueAlertRows, 'ninguna')}).`
      : sitioRows.length > 0
        ? 'Sin alertas de cierre ni brechas de tiempo en Soporte en Sitio.'
        : 'N/A en esta muestra.';

  const defaultNarrative =
    kpi.total === 0
      ? 'No se registran casos en el periodo filtrado para generar el resumen ejecutivo.'
      : `Durante el periodo analizado se auditó una muestra de ${kpi.total} casos correspondientes a Mesa de Ayuda y Soporte en Sitio. Se registra un cumplimiento ANS de ${kpi.mdaPct.toFixed(1)}% en escalamiento de Mesa de Ayuda (≤ 15 min) y de ${kpi.sitioPct.toFixed(1)}% en primera respuesta de Soporte en Sitio (< 1 h), con ${kpi.plantillaPct.toFixed(1)}% de adherencia a plantillas estándar y ${kpi.alertas} alerta(s) activa(s) por cierre o evidencia pendiente.`;

  return {
    periodLabel,
    executiveNarrative: (customNarrative || '').trim() || defaultNarrative,
    totalCases: kpi.total,
    mdaTotal: mdaRows.length,
    mdaHitCount: mdaHits.length,
    mdaPct: Math.round(kpi.mdaPct),
    mdaHitsText:
      mdaHits.length > 0
        ? `Cumplen ${formatIdList(mdaHits, '')}`
        : mdaRows.length === 0
          ? 'Sin muestra MDA'
          : 'Ninguno en ≤ 15m',
    sitioTotal: sitioRows.length,
    sitioHitCount: sitioHits.length,
    sitioPct: Math.round(kpi.sitioPct),
    sitioHitsText:
      sitioHits.length > 0
        ? `Cumplen ${formatIdList(sitioHits, '')}`
        : sitioRows.length === 0
          ? 'Sin muestra Sitio'
          : 'Ninguno en < 1h',
    plantillaCount: tplHits.length,
    plantillaPct: Math.round(kpi.plantillaPct),
    plantillaHitsText:
      tplHits.length > 0
        ? `Cumplen ${formatIdList(tplHits, '')}`
        : 'Sin adherencia completa',
    alertsCount: kpi.alertas,
    alertsText:
      alertRows.length > 0
        ? `Sin cierre o evidencia (${formatIdList(alertRows, '')})`
        : 'Sin alertas pendientes',
    mdaStrengths,
    mdaGaps,
    sitioStrengths,
    sitioGaps,
  };
}

export function normalizeEvaluatedTicket(
  raw: RawAiTicketEvaluation,
  sourceType: AuditSourceType,
  suffix = '1'
): AuditTicket {
  const today = new Date().toISOString().slice(0, 10);
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test((raw.fechaAuditoria || '').trim())
    ? raw.fechaAuditoria!.trim()
    : today;

  const matchedMember = findTeamMemberByName(raw.responsable || '');
  const front: FrontType = matchedMember
    ? matchedMember.front
    : (raw.frente || '').toLowerCase().includes('sitio')
      ? 'Soporte en Sitio'
      : 'Mesa de Ayuda';
  const isMda = front === 'Mesa de Ayuda';

  const hRec = parseTimeToMinutes(raw.horaRecepcion || '') !== null
    ? raw.horaRecepcion!.trim().slice(0, 5)
    : '08:00';
  const hEnd = parseTimeToMinutes(raw.horaAtencion || '') !== null
    ? raw.horaAtencion!.trim().slice(0, 5)
    : isMda
      ? '08:12'
      : '08:45';

  const mins = calculateElapsedMinutes(hRec, hEnd);
  const cumpleMda = isMda && mins !== null ? mins <= 15 : null;
  const cumpleSitio = !isMda && mins !== null ? mins < 60 : null;

  const tplRaw = (raw.usoPlantilla || '').toLowerCase();
  const usoPlantilla: TemplateCompliance = tplRaw.includes('parcial')
    ? 'Parcial'
    : tplRaw.includes('no')
      ? 'No Cumple'
      : 'Cumple';

  const ortRaw = (raw.ortografiaCoherencia || '').toLowerCase();
  const ortografia: SpellingQuality = ortRaw.includes('observ')
    ? 'Con Observaciones'
    : ortRaw.includes('no')
      ? 'No Cumple'
      : 'Cumple';

  const evRaw = (raw.evidenciaAdjunta || '').toLowerCase();
  const evidencia: EvidenceStatus =
    evRaw === 'no' ? 'No' : evRaw.includes('n/a') ? 'N/A' : 'Sí';

  const stRaw = (raw.estadoTicket || '').toLowerCase();
  const estado: TicketStatus = stRaw.includes('abierto')
    ? 'Abierto'
    : stRaw.includes('espera')
      ? 'En espera'
      : 'Cerrado';

  const rawOwner = (raw.responsable || '').trim();
  const owner = matchedMember?.name || (rawOwner ? canonicalizePersonName(rawOwner) : 'Sin Asignar');
  const score = calculateQualityScore({
    front,
    cumpleMda,
    cumpleSitio,
    usoPlantilla,
    ortografia,
    evidencia,
  });

  return {
    ID_Registro: `AUD-${Date.now().toString(36).toUpperCase()}-${suffix}`,
    Fecha_Auditoria: fecha,
    Semana_Periodo: getIsoWeekPeriod(fecha),
    Ticket_ID: ((raw.ticketId || '').trim() || `INC-${Math.floor(46000 + Math.random() * 3000)}`).slice(0, 40),
    Sitio_Regional: (
      (raw.sitioRegional || '').trim() ||
      matchedMember?.defaultSite ||
      'Bogotá - Sede Central'
    ).slice(0, 100),
    Frente: front,
    Analista_MDA: isMda ? owner.slice(0, 100) : 'N/A',
    Hora_Recepcion: hRec,
    Hora_Escalamiento_MDA: isMda ? hEnd : '',
    Minutos_Escalamiento: isMda ? mins : null,
    Cumple_MDA_15m: cumpleMda,
    Tecnico_Sitio: !isMda ? owner.slice(0, 100) : 'N/A',
    Hora_Primera_Nota_Sitio: !isMda ? hEnd : '',
    Minutos_Respuesta_Sitio: !isMda ? mins : null,
    Cumple_Sitio_1h: cumpleSitio,
    Uso_Plantilla: usoPlantilla,
    Ortografia_Coherencia: ortografia,
    Evidencia_Adjunta: evidencia,
    Estado_Ticket: estado,
    Puntaje_Calidad: score,
    Hallazgo_Detalle: (raw.hallazgoDetalle || '').trim().slice(0, 1500),
    Accion_Recomendada: (raw.accionRecomendada || '').trim().slice(0, 1500),
    sourceType,
    generatedTemplate: (raw.plantillaGenerada || '').trim().slice(0, 4000),
  };
}

export interface GlobalFilters {
  dateStart: string;
  dateEnd: string;
  week: string;
  regional: string;
  front: 'Todos' | FrontType;
  person: string;
}

export interface KpiSummary {
  total: number;
  mdaPct: number;
  sitioPct: number;
  plantillaPct: number;
  ortografiaPct: number;
  alertas: number;
  avgQualityScore: number;
}

export interface WeeklyTrendPoint {
  week: string;
  mdaPct: number;
  sitioPct: number;
  avgScore: number;
  count: number;
}

export interface FrontComparisonItem {
  front: FrontType;
  tickets: number;
  avgScore: number;
  slaPct: number;
  templatePct: number;
  spellingPct: number;
}

export interface FindingCategoryCount {
  category: string;
  count: number;
}

export interface LeaderboardEntry {
  person: string;
  group?: AuditGroup;
  tickets: number;
  avgMinutes: number;
  slaPct: number;
  templatePct: number;
  spellingPct: number;
  evidencePct: number;
  weightedScore: number;
  tier: 'Destacado' | 'Estándar' | 'Requiere Retroalimentación';
}

export interface GroupSummary {
  group: AuditGroup;
  evaluatedPeople: number;
  rosterSize: number;
  tickets: number;
  avgMinutes: number;
  slaPct: number;
  templatePct: number;
  spellingPct: number;
  evidencePct: number;
  avgScore: number;
  tier: 'Destacado' | 'Estándar' | 'Requiere Retroalimentación' | 'Sin muestra';
}

export const SLA_MDA_MAX_MINUTES = 15;
export const SLA_SITIO_MAX_MINUTES = 60;
export const SLA_TARGET_PCT = 90;

export function parseTimeToMinutes(hhmm: string): number | null {
  const clean = (hhmm || '').trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(clean);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function calculateElapsedMinutes(startHHMM: string, endHHMM: string): number | null {
  const start = parseTimeToMinutes(startHHMM);
  const end = parseTimeToMinutes(endHHMM);
  if (start === null || end === null) return null;
  let diff = end - start;
  if (diff < 0) {
    diff += 24 * 60;
  }
  return diff;
}

export function calculateQualityScore(params: {
  front: FrontType;
  cumpleMda: boolean | null;
  cumpleSitio: boolean | null;
  usoPlantilla: TemplateCompliance;
  ortografia: SpellingQuality;
  evidencia: EvidenceStatus;
}): number {
  let score = 0;
  if (params.front === 'Mesa de Ayuda') {
    score += params.cumpleMda ? 40 : 0;
  } else {
    score += params.cumpleSitio ? 40 : 0;
  }

  const templateMap: Record<TemplateCompliance, number> = {
    Cumple: 25,
    Parcial: 12,
    'No Cumple': 0,
  };
  const spellingMap: Record<SpellingQuality, number> = {
    Cumple: 20,
    'Con Observaciones': 10,
    'No Cumple': 0,
  };
  const evidenceMap: Record<EvidenceStatus, number> = {
    Sí: 15,
    'N/A': 15,
    No: 0,
  };

  score += templateMap[params.usoPlantilla] ?? 0;
  score += spellingMap[params.ortografia] ?? 0;
  score += evidenceMap[params.evidencia] ?? 0;
  return Math.max(0, Math.min(100, score));
}

export function getIsoWeekPeriod(dateStr: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (!parts) return '2026-S01';
  const d = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-S${String(weekNo).padStart(2, '0')}`;
}

export function filterTickets(tickets: AuditTicket[], filters: GlobalFilters): AuditTicket[] {
  return tickets.filter((t) => {
    if (filters.dateStart && t.Fecha_Auditoria < filters.dateStart) return false;
    if (filters.dateEnd && t.Fecha_Auditoria > filters.dateEnd) return false;
    if (filters.week !== 'Todas' && t.Semana_Periodo !== filters.week) return false;
    if (filters.regional !== 'Todos' && t.Sitio_Regional !== filters.regional) return false;
    if (filters.front !== 'Todos' && t.Frente !== filters.front) return false;
    if (filters.person !== 'Todos') {
      const targetPersonKey = getPersonGroupingKey(filters.person);
      if (
        getPersonGroupingKey(t.Analista_MDA) !== targetPersonKey &&
        getPersonGroupingKey(t.Tecnico_Sitio) !== targetPersonKey
      ) {
        return false;
      }
    }
    return true;
  });
}

export function getPreviousPeriodTickets(
  allTickets: AuditTicket[],
  selectedWeek: string
): AuditTicket[] {
  const weeks = Array.from(new Set(allTickets.map((t) => t.Semana_Periodo))).sort();
  if (weeks.length < 2) return [];
  if (selectedWeek !== 'Todas') {
    const idx = weeks.indexOf(selectedWeek);
    if (idx <= 0) return [];
    const prevWeek = weeks[idx - 1];
    return allTickets.filter((t) => t.Semana_Periodo === prevWeek);
  }
  const prevWeek = weeks[weeks.length - 2];
  return allTickets.filter((t) => t.Semana_Periodo === prevWeek);
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function canonicalTicketKey(ticketId: string, fallbackId: string): string {
  const clean = (ticketId || '').replace(/^#+/, '').trim().toUpperCase();
  return clean || fallbackId;
}

export function computeKpiSummary(tickets: AuditTicket[]): KpiSummary {
  if (tickets.length === 0) {
    return {
      total: 0,
      mdaPct: 0,
      sitioPct: 0,
      plantillaPct: 0,
      ortografiaPct: 0,
      alertas: 0,
      avgQualityScore: 0,
    };
  }

  const distinctTicketCount = new Set(
    tickets.map((t) => canonicalTicketKey(t.Ticket_ID, t.ID_Registro))
  ).size;

  const mdaTickets = tickets.filter((t) => t.Frente === 'Mesa de Ayuda');
  const sitioTickets = tickets.filter((t) => t.Frente === 'Soporte en Sitio');

  const mdaPct =
    mdaTickets.length > 0
      ? (mdaTickets.filter((t) => t.Cumple_MDA_15m === true).length / mdaTickets.length) * 100
      : 0;
  const sitioPct =
    sitioTickets.length > 0
      ? (sitioTickets.filter((t) => t.Cumple_Sitio_1h === true).length / sitioTickets.length) * 100
      : 0;

  const plantillaPct =
    (tickets.filter((t) => t.Uso_Plantilla === 'Cumple').length / tickets.length) * 100;
  const ortografiaPct =
    (tickets.filter((t) => t.Ortografia_Coherencia === 'Cumple').length / tickets.length) * 100;

  const alertas = new Set(
    tickets
      .filter((t) => t.Estado_Ticket !== 'Cerrado' || t.Evidencia_Adjunta === 'No')
      .map((t) => canonicalTicketKey(t.Ticket_ID, t.ID_Registro))
  ).size;

  const avgQualityScore =
    tickets.reduce((sum, t) => sum + t.Puntaje_Calidad, 0) / tickets.length;

  return {
    total: distinctTicketCount,
    mdaPct: round1(mdaPct),
    sitioPct: round1(sitioPct),
    plantillaPct: round1(plantillaPct),
    ortografiaPct: round1(ortografiaPct),
    alertas,
    avgQualityScore: round1(avgQualityScore),
  };
}

export function buildWeeklyTrends(tickets: AuditTicket[]): WeeklyTrendPoint[] {
  const byWeek = new Map<string, AuditTicket[]>();
  for (const t of tickets) {
    const list = byWeek.get(t.Semana_Periodo) || [];
    list.push(t);
    byWeek.set(t.Semana_Periodo, list);
  }
  return Array.from(byWeek.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, items]) => {
      const kpi = computeKpiSummary(items);
      return {
        week,
        mdaPct: kpi.mdaPct,
        sitioPct: kpi.sitioPct,
        avgScore: kpi.avgQualityScore,
        count: kpi.total,
      };
    });
}

export function buildFrontComparison(tickets: AuditTicket[]): FrontComparisonItem[] {
  const fronts: FrontType[] = ['Mesa de Ayuda', 'Soporte en Sitio'];
  return fronts.map((front) => {
    const items = tickets.filter((t) => t.Frente === front);
    if (items.length === 0) {
      return {
        front,
        tickets: 0,
        avgScore: 0,
        slaPct: 0,
        templatePct: 0,
        spellingPct: 0,
      };
    }
    const slaHits =
      front === 'Mesa de Ayuda'
        ? items.filter((t) => t.Cumple_MDA_15m === true).length
        : items.filter((t) => t.Cumple_Sitio_1h === true).length;

    return {
      front,
      tickets: items.length,
      avgScore: round1(items.reduce((acc, t) => acc + t.Puntaje_Calidad, 0) / items.length),
      slaPct: round1((slaHits / items.length) * 100),
      templatePct: round1(
        (items.filter((t) => t.Uso_Plantilla === 'Cumple').length / items.length) * 100
      ),
      spellingPct: round1(
        (items.filter((t) => t.Ortografia_Coherencia === 'Cumple').length / items.length) * 100
      ),
    };
  });
}

export function buildFindingsBreakdown(tickets: AuditTicket[]): FindingCategoryCount[] {
  const slaBreaches = tickets.filter(
    (t) =>
      (t.Frente === 'Mesa de Ayuda' && t.Cumple_MDA_15m === false) ||
      (t.Frente === 'Soporte en Sitio' && t.Cumple_Sitio_1h === false)
  ).length;
  const templateIssues = tickets.filter((t) => t.Uso_Plantilla !== 'Cumple').length;
  const spellingIssues = tickets.filter((t) => t.Ortografia_Coherencia !== 'Cumple').length;
  const missingEvidence = tickets.filter((t) => t.Evidencia_Adjunta === 'No').length;
  const openTickets = tickets.filter((t) => t.Estado_Ticket !== 'Cerrado').length;

  return [
    { category: 'Fuera de ANS (Tiempo)', count: slaBreaches },
    { category: 'Plantilla Parcial / No Cumple', count: templateIssues },
    { category: 'Ortografía / Coherencia', count: spellingIssues },
    { category: 'Sin Evidencia Adjunta', count: missingEvidence },
    { category: 'Ticket Sin Cierre', count: openTickets },
  ].sort((a, b) => b.count - a.count);
}

export function buildLeaderboard(
  tickets: AuditTicket[],
  front: FrontType
): LeaderboardEntry[] {
  const filtered = tickets.filter((t) => t.Frente === front);
  const grouped = new Map<string, { displayName: string; items: AuditTicket[] }>();

  for (const t of filtered) {
    const rawName = front === 'Mesa de Ayuda' ? t.Analista_MDA : t.Tecnico_Sitio;
    if (isPlaceholderPersonName(rawName)) continue;
    const cleanName = canonicalizePersonName(rawName);
    if (!cleanName || isPlaceholderPersonName(cleanName)) continue;
    const key = getPersonGroupingKey(cleanName) || cleanName.toLowerCase();
    const bucket = grouped.get(key) || { displayName: cleanName, items: [] };
    if (findTeamMemberByName(cleanName)) {
      bucket.displayName = cleanName;
    }
    bucket.items.push(t);
    grouped.set(key, bucket);
  }

  return Array.from(grouped.values())
    .map(({ displayName: person, items }) => {
      const minutesList = items
        .map((t) =>
          front === 'Mesa de Ayuda' ? t.Minutos_Escalamiento : t.Minutos_Respuesta_Sitio
        )
        .filter((v): v is number => typeof v === 'number');

      const avgMinutes =
        minutesList.length > 0
          ? round1(minutesList.reduce((a, b) => a + b, 0) / minutesList.length)
          : 0;

      const slaPct = round1(
        (items.filter((t) =>
          front === 'Mesa de Ayuda' ? t.Cumple_MDA_15m === true : t.Cumple_Sitio_1h === true
        ).length /
          items.length) *
          100
      );

      const templatePct = round1(
        (items.filter((t) => t.Uso_Plantilla === 'Cumple').length / items.length) * 100
      );
      const spellingPct = round1(
        (items.filter((t) => t.Ortografia_Coherencia === 'Cumple').length / items.length) * 100
      );
      const evidencePct = round1(
        (items.filter((t) => t.Evidencia_Adjunta !== 'No').length / items.length) * 100
      );
      const weightedScore = round1(
        items.reduce((sum, t) => sum + t.Puntaje_Calidad, 0) / items.length
      );

      const tier: LeaderboardEntry['tier'] =
        weightedScore >= 90
          ? 'Destacado'
          : weightedScore >= 75
            ? 'Estándar'
            : 'Requiere Retroalimentación';

      return {
        person,
        group: getAuditGroupForPersonAndSite(front, person, items[0]?.Sitio_Regional),
        tickets: items.length,
        avgMinutes,
        slaPct,
        templatePct,
        spellingPct,
        evidencePct,
        weightedScore,
        tier,
      };
    })
    .sort((a, b) => b.weightedScore - a.weightedScore || b.slaPct - a.slaPct);
}

export function getAuditGroupForTicket(ticket: AuditTicket): AuditGroup {
  const person =
    ticket.Frente === 'Mesa de Ayuda' ? ticket.Analista_MDA : ticket.Tecnico_Sitio;
  return getAuditGroupForPersonAndSite(ticket.Frente, person, ticket.Sitio_Regional);
}

export function buildLeaderboardByGroup(
  tickets: AuditTicket[],
  group: AuditGroup
): LeaderboardEntry[] {
  const front: FrontType = group === 'Mesa de Ayuda' ? 'Mesa de Ayuda' : 'Soporte en Sitio';
  const groupTickets = tickets.filter((t) => getAuditGroupForTicket(t) === group);
  return buildLeaderboard(groupTickets, front).map((row) => ({ ...row, group }));
}

export function getMissingRosterForGroup(
  tickets: AuditTicket[],
  group: AuditGroup
): string[] {
  const front: FrontType = group === 'Mesa de Ayuda' ? 'Mesa de Ayuda' : 'Soporte en Sitio';
  const roster = getRosterByGroup(group);
  const presentKeys = new Set<string>();
  for (const t of tickets) {
    if (getAuditGroupForTicket(t) !== group) continue;
    const rawName = front === 'Mesa de Ayuda' ? t.Analista_MDA : t.Tecnico_Sitio;
    if (isPlaceholderPersonName(rawName)) continue;
    const key = getPersonGroupingKey(rawName);
    if (key) presentKeys.add(key);
  }
  return roster
    .map((m) => m.name)
    .filter((name) => !presentKeys.has(getPersonGroupingKey(name)));
}

export function buildGroupSummaries(tickets: AuditTicket[]): GroupSummary[] {
  return AUDIT_GROUPS.map((group) => {
    const front: FrontType = group === 'Mesa de Ayuda' ? 'Mesa de Ayuda' : 'Soporte en Sitio';
    const items = tickets.filter((t) => getAuditGroupForTicket(t) === group);
    const rosterSize = getRosterByGroup(group).length;
    const evaluatedPeople = buildLeaderboardByGroup(tickets, group).length;

    if (items.length === 0) {
      return {
        group,
        evaluatedPeople: 0,
        rosterSize,
        tickets: 0,
        avgMinutes: 0,
        slaPct: 0,
        templatePct: 0,
        spellingPct: 0,
        evidencePct: 0,
        avgScore: 0,
        tier: 'Sin muestra',
      };
    }

    const minutesList = items
      .map((t) =>
        front === 'Mesa de Ayuda' ? t.Minutos_Escalamiento : t.Minutos_Respuesta_Sitio
      )
      .filter((v): v is number => typeof v === 'number');
    const avgMinutes =
      minutesList.length > 0
        ? round1(minutesList.reduce((a, b) => a + b, 0) / minutesList.length)
        : 0;
    const slaPct = round1(
      (items.filter((t) =>
        front === 'Mesa de Ayuda' ? t.Cumple_MDA_15m === true : t.Cumple_Sitio_1h === true
      ).length /
        items.length) *
        100
    );
    const templatePct = round1(
      (items.filter((t) => t.Uso_Plantilla === 'Cumple').length / items.length) * 100
    );
    const spellingPct = round1(
      (items.filter((t) => t.Ortografia_Coherencia === 'Cumple').length / items.length) * 100
    );
    const evidencePct = round1(
      (items.filter((t) => t.Evidencia_Adjunta !== 'No').length / items.length) * 100
    );
    const avgScore = round1(
      items.reduce((sum, t) => sum + t.Puntaje_Calidad, 0) / items.length
    );
    const tier: GroupSummary['tier'] =
      avgScore >= 90
        ? 'Destacado'
        : avgScore >= 75
          ? 'Estándar'
          : 'Requiere Retroalimentación';

    return {
      group,
      evaluatedPeople,
      rosterSize,
      tickets: items.length,
      avgMinutes,
      slaPct,
      templatePct,
      spellingPct,
      evidencePct,
      avgScore,
      tier,
    };
  });
}

export function getMissingRosterForFront(
  tickets: AuditTicket[],
  front: FrontType
): string[] {
  const roster = front === 'Mesa de Ayuda' ? MESA_DE_AYUDA_STAFF : SOPORTE_EN_SITIO_STAFF;
  const presentKeys = new Set<string>();
  for (const t of tickets) {
    if (t.Frente !== front) continue;
    const rawName = front === 'Mesa de Ayuda' ? t.Analista_MDA : t.Tecnico_Sitio;
    if (isPlaceholderPersonName(rawName)) continue;
    const key = getPersonGroupingKey(rawName);
    if (key) presentKeys.add(key);
  }
  return roster
    .map((m) => m.name)
    .filter((name) => !presentKeys.has(getPersonGroupingKey(name)));
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseCsvBatch(csvText: string): AuditTicket[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const headers = splitCsvLine(lines[0], delimiter);

  const normalizeFront = (val: string): FrontType =>
    val.toLowerCase().includes('sitio') ? 'Soporte en Sitio' : 'Mesa de Ayuda';
  const normalizeTemplate = (val: string): TemplateCompliance => {
    const v = val.toLowerCase();
    if (v.includes('parcial')) return 'Parcial';
    if (v.includes('no')) return 'No Cumple';
    return 'Cumple';
  };
  const normalizeSpelling = (val: string): SpellingQuality => {
    const v = val.toLowerCase();
    if (v.includes('observ')) return 'Con Observaciones';
    if (v.includes('no')) return 'No Cumple';
    return 'Cumple';
  };
  const normalizeEvidence = (val: string): EvidenceStatus => {
    const v = val.toLowerCase();
    if (v === 'no') return 'No';
    if (v.includes('n/a')) return 'N/A';
    return 'Sí';
  };
  const normalizeStatus = (val: string): TicketStatus => {
    const v = val.toLowerCase();
    if (v.includes('abierto')) return 'Abierto';
    if (v.includes('espera')) return 'En espera';
    return 'Cerrado';
  };

  const rows: AuditTicket[] = [];
  const baseStamp = Date.now().toString(36).toUpperCase();
  for (let idx = 1; idx < lines.length; idx += 1) {
    const cols = splitCsvLine(lines[idx], delimiter);
    const record: Record<string, string> = {};
    headers.forEach((h, i) => {
      record[h] = cols[i] ?? '';
    });

    const ticketId = record['Ticket_ID'] || `INC-IMP-${idx}`;
    const fecha = record['Fecha_Auditoria'] || new Date().toISOString().slice(0, 10);
    const rawFront = (record['Frente'] || '').trim();
    const rawAnalista = (record['Analista_MDA'] || '').trim();
    const rawTecnico = (record['Tecnico_Sitio'] || '').trim();
    const hRec = record['Hora_Recepcion'] || '08:00';
    const hEsc = (record['Hora_Escalamiento_MDA'] || '').trim();
    const hSit = (record['Hora_Primera_Nota_Sitio'] || '').trim();

    const hasNamedAnalista = Boolean(rawAnalista) && !isPlaceholderPersonName(rawAnalista);
    const hasNamedTecnico = Boolean(rawTecnico) && !isPlaceholderPersonName(rawTecnico);
    const hasDualTimes = Boolean(hEsc) && Boolean(hSit);
    const explicitMda = rawFront.toLowerCase().includes('mesa') || rawFront.toLowerCase().includes('ayuda');
    const explicitSitio = rawFront.toLowerCase().includes('sitio');

    const frontsToEmit: FrontType[] = [];
    if (hasNamedAnalista && hasNamedTecnico && (hasDualTimes || (!explicitMda && !explicitSitio))) {
      frontsToEmit.push('Mesa de Ayuda', 'Soporte en Sitio');
    } else if (explicitSitio) {
      frontsToEmit.push('Soporte en Sitio');
    } else if (explicitMda) {
      frontsToEmit.push('Mesa de Ayuda');
    } else if (hasNamedTecnico && !hasNamedAnalista) {
      frontsToEmit.push('Soporte en Sitio');
    } else {
      frontsToEmit.push(normalizeFront(rawFront || 'Mesa de Ayuda'));
    }

    const usoPlantilla = normalizeTemplate(record['Uso_Plantilla'] || 'Cumple');
    const ortografia = normalizeSpelling(record['Ortografia_Coherencia'] || 'Cumple');
    const evidencia = normalizeEvidence(record['Evidencia_Adjunta'] || 'Sí');
    const estado = normalizeStatus(record['Estado_Ticket'] || 'Cerrado');

    frontsToEmit.forEach((frente, fIdx) => {
      const isMda = frente === 'Mesa de Ayuda';
      const minEsc = isMda ? calculateElapsedMinutes(hRec, hEsc || hRec) : null;
      const cumpleMda = isMda && minEsc !== null ? minEsc <= SLA_MDA_MAX_MINUTES : null;

      const minSit = !isMda ? calculateElapsedMinutes(hRec, hSit || hRec) : null;
      const cumpleSit = !isMda && minSit !== null ? minSit < SLA_SITIO_MAX_MINUTES : null;

      const puntaje = calculateQualityScore({
        front: frente,
        cumpleMda,
        cumpleSitio: cumpleSit,
        usoPlantilla,
        ortografia,
        evidencia,
      });

      const idSuffix = frontsToEmit.length > 1 ? `-${idx}-${fIdx + 1}` : `-${idx}`;
      rows.push({
        ID_Registro: `AUD-IMP-${baseStamp}${idSuffix}`,
        Fecha_Auditoria: fecha,
        Semana_Periodo: record['Semana_Periodo'] || getIsoWeekPeriod(fecha),
        Ticket_ID: ticketId,
        Sitio_Regional: record['Sitio_Regional'] || 'Bogotá - Sede Central',
        Frente: frente,
        Analista_MDA: isMda
          ? rawAnalista
            ? canonicalizePersonName(rawAnalista)
            : 'Sin Asignar'
          : 'N/A',
        Hora_Recepcion: hRec,
        Hora_Escalamiento_MDA: isMda ? hEsc : '',
        Minutos_Escalamiento: minEsc,
        Cumple_MDA_15m: cumpleMda,
        Tecnico_Sitio: !isMda
          ? rawTecnico
            ? canonicalizePersonName(rawTecnico)
            : 'Sin Asignar'
          : 'N/A',
        Hora_Primera_Nota_Sitio: !isMda ? hSit : '',
        Minutos_Respuesta_Sitio: minSit,
        Cumple_Sitio_1h: cumpleSit,
        Uso_Plantilla: usoPlantilla,
        Ortografia_Coherencia: ortografia,
        Evidencia_Adjunta: evidencia,
        Estado_Ticket: estado,
        Puntaje_Calidad: puntaje,
        Hallazgo_Detalle: record['Hallazgo_Detalle'] || '',
        Accion_Recomendada: record['Accion_Recomendada'] || '',
      });
    });
  }

  return rows;
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildAuditoriaCsv(tickets: AuditTicket[]): string {
  const cols = [
    'ID_Registro',
    'Fecha_Auditoria',
    'Semana_Periodo',
    'Ticket_ID',
    'Sitio_Regional',
    'Frente',
    'Analista_MDA',
    'Hora_Recepcion',
    'Hora_Escalamiento_MDA',
    'Minutos_Escalamiento',
    'Cumple_MDA_15m',
    'Tecnico_Sitio',
    'Hora_Primera_Nota_Sitio',
    'Minutos_Respuesta_Sitio',
    'Cumple_Sitio_1h',
    'Uso_Plantilla',
    'Ortografia_Coherencia',
    'Evidencia_Adjunta',
    'Estado_Ticket',
    'Puntaje_Calidad',
    'Hallazgo_Detalle',
    'Accion_Recomendada',
    'Plantilla_Generada',
  ];
  const rows = tickets.map((t) =>
    [
      t.ID_Registro,
      t.Fecha_Auditoria,
      t.Semana_Periodo,
      t.Ticket_ID,
      t.Sitio_Regional,
      t.Frente,
      t.Analista_MDA,
      t.Hora_Recepcion,
      t.Hora_Escalamiento_MDA,
      t.Minutos_Escalamiento ?? '',
      t.Cumple_MDA_15m === null ? '' : t.Cumple_MDA_15m ? 'True' : 'False',
      t.Tecnico_Sitio,
      t.Hora_Primera_Nota_Sitio,
      t.Minutos_Respuesta_Sitio ?? '',
      t.Cumple_Sitio_1h === null ? '' : t.Cumple_Sitio_1h ? 'True' : 'False',
      t.Uso_Plantilla,
      t.Ortografia_Coherencia,
      t.Evidencia_Adjunta,
      t.Estado_Ticket,
      t.Puntaje_Calidad,
      t.Hallazgo_Detalle,
      t.Accion_Recomendada,
      t.generatedTemplate || '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [cols.join(','), ...rows].join('\n');
}

export function buildPlanAccionCsv(plans: ActionPlan[]): string {
  const cols = [
    'ID_Accion',
    'Fecha_Creacion',
    'Semana_Periodo',
    'Frente',
    'Hallazgo_Asociado',
    'Accion_Correctiva',
    'Responsable',
    'Fecha_Compromiso',
    'Estado_Accion',
  ];
  const rows = plans.map((p) =>
    [
      p.ID_Accion,
      p.Fecha_Creacion,
      p.Semana_Periodo,
      p.Frente,
      p.Hallazgo_Asociado,
      p.Accion_Correctiva,
      p.Responsable,
      p.Fecha_Compromiso,
      p.Estado_Accion,
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [cols.join(','), ...rows].join('\n');
}
