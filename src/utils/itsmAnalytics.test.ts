import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLeaderboard,
  calculateElapsedMinutes,
  calculateQualityScore,
  computeKpiSummary,
  getIsoWeekPeriod,
  parseCsvBatch,
  type AuditTicket,
} from './itsmAnalytics';

test('calculateElapsedMinutes handles normal and cross-midnight intervals', () => {
  assert.equal(calculateElapsedMinutes('08:00', '08:15'), 15);
  assert.equal(calculateElapsedMinutes('09:10', '10:05'), 55);
  assert.equal(calculateElapsedMinutes('23:50', '00:05'), 15);
  assert.equal(calculateElapsedMinutes('invalid', '08:15'), null);
});

test('calculateQualityScore computes exact weighted 0-100 score for Mesa de Ayuda and Soporte en Sitio', () => {
  const perfectMda = calculateQualityScore({
    front: 'Mesa de Ayuda',
    cumpleMda: true,
    cumpleSitio: null,
    usoPlantilla: 'Cumple',
    ortografia: 'Cumple',
    evidencia: 'Sí',
  });
  assert.equal(perfectMda, 100);

  const partialSitio = calculateQualityScore({
    front: 'Soporte en Sitio',
    cumpleMda: null,
    cumpleSitio: false,
    usoPlantilla: 'Parcial',
    ortografia: 'Con Observaciones',
    evidencia: 'No',
  });
  assert.equal(partialSitio, 22);
});

test('getIsoWeekPeriod computes standard ISO week format', () => {
  assert.equal(getIsoWeekPeriod('2026-12-07'), '2026-S50');
});

test('computeKpiSummary and buildLeaderboard calculate accurate metrics', () => {
  const sample: AuditTicket[] = [
    {
      ID_Registro: 'AUD-1',
      Fecha_Auditoria: '2026-12-07',
      Semana_Periodo: '2026-S50',
      Ticket_ID: 'INC-1001',
      Sitio_Regional: 'Bogotá - Sede Central',
      Frente: 'Mesa de Ayuda',
      Analista_MDA: 'Laura Gómez',
      Hora_Recepcion: '08:00',
      Hora_Escalamiento_MDA: '08:10',
      Minutos_Escalamiento: 10,
      Cumple_MDA_15m: true,
      Tecnico_Sitio: 'N/A',
      Hora_Primera_Nota_Sitio: '',
      Minutos_Respuesta_Sitio: null,
      Cumple_Sitio_1h: null,
      Uso_Plantilla: 'Cumple',
      Ortografia_Coherencia: 'Cumple',
      Evidencia_Adjunta: 'Sí',
      Estado_Ticket: 'Cerrado',
      Puntaje_Calidad: 100,
      Hallazgo_Detalle: '',
      Accion_Recomendada: '',
    },
    {
      ID_Registro: 'AUD-2',
      Fecha_Auditoria: '2026-12-07',
      Semana_Periodo: '2026-S50',
      Ticket_ID: 'INC-1002',
      Sitio_Regional: 'Medellín - Regional Norte',
      Frente: 'Soporte en Sitio',
      Analista_MDA: 'N/A',
      Hora_Recepcion: '09:00',
      Hora_Escalamiento_MDA: '',
      Minutos_Escalamiento: null,
      Cumple_MDA_15m: null,
      Tecnico_Sitio: 'Carlos Ruiz',
      Hora_Primera_Nota_Sitio: '10:05',
      Minutos_Respuesta_Sitio: 65,
      Cumple_Sitio_1h: false,
      Uso_Plantilla: 'Parcial',
      Ortografia_Coherencia: 'Cumple',
      Evidencia_Adjunta: 'No',
      Estado_Ticket: 'Abierto',
      Puntaje_Calidad: 32,
      Hallazgo_Detalle: 'Supera 1h sin evidencia adjunta',
      Accion_Recomendada: 'Adjuntar acta y cerrar ticket',
    },
  ];

  const kpi = computeKpiSummary(sample);
  assert.equal(kpi.total, 2);
  assert.equal(kpi.mdaPct, 100);
  assert.equal(kpi.sitioPct, 0);
  assert.equal(kpi.plantillaPct, 50);
  assert.equal(kpi.ortografiaPct, 100);
  assert.equal(kpi.alertas, 1);

  const n1 = buildLeaderboard(sample, 'Mesa de Ayuda');
  assert.equal(n1.length, 1);
  assert.equal(n1[0].person, 'Laura Gómez');
  assert.equal(n1[0].tier, 'Destacado');

  const n2 = buildLeaderboard(sample, 'Soporte en Sitio');
  assert.equal(n2.length, 1);
  assert.equal(n2[0].tier, 'Requiere Retroalimentación');
});

test('parseCsvBatch parses CSV rows and computes SLA thresholds', () => {
  const csv = [
    'Fecha_Auditoria,Ticket_ID,Sitio_Regional,Frente,Analista_MDA,Hora_Recepcion,Hora_Escalamiento_MDA,Tecnico_Sitio,Hora_Primera_Nota_Sitio,Uso_Plantilla,Ortografia_Coherencia,Evidencia_Adjunta,Estado_Ticket',
    '2026-12-08,INC-9001,Cali - Occidente,Mesa de Ayuda,Sofía Méndez,10:00,10:12,N/A,,Cumple,Cumple,Sí,Cerrado',
    '2026-12-08,INC-9002,Cali - Occidente,Soporte en Sitio,N/A,10:00,,Andrés Torres,11:10,Cumple,Cumple,Sí,Cerrado',
  ].join('\n');

  const parsed = parseCsvBatch(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].Minutos_Escalamiento, 12);
  assert.equal(parsed[0].Cumple_MDA_15m, true);
  assert.equal(parsed[0].Puntaje_Calidad, 100);
  assert.equal(parsed[1].Minutos_Respuesta_Sitio, 70);
  assert.equal(parsed[1].Cumple_Sitio_1h, false);
  assert.equal(parsed[1].Puntaje_Calidad, 60);
});

import {
  buildAuditTicketFromDraft,
  formatCommitteeReviewClipboard,
  normalizeEvaluatedTicket,
  recalculateDraftMetrics,
  synthesizeWeeklyReportData,
  ticketToReviewDraft,
} from './itsmAnalytics';

test('normalizeEvaluatedTicket computes deterministic SLA and score from AI extraction', () => {
  const normalized = normalizeEvaluatedTicket(
    {
      ticketId: 'INC-77889',
      fechaAuditoria: '2026-12-10',
      sitioRegional: 'Medellín - Regional Norte',
      frente: 'Mesa de Ayuda',
      responsable: 'Laura Gómez',
      horaRecepcion: '14:00',
      horaAtencion: '14:11',
      usoPlantilla: 'Cumple',
      ortografiaCoherencia: 'Cumple',
      evidenciaAdjunta: 'Sí',
      estadoTicket: 'Cerrado',
      plantillaGenerada: 'PLANTILLA ESTÁNDAR...',
    },
    'screenshot_ai',
    'TEST'
  );
  assert.equal(normalized.Minutos_Escalamiento, 11);
  assert.equal(normalized.Cumple_MDA_15m, true);
  assert.equal(normalized.Puntaje_Calidad, 100);
  assert.equal(normalized.sourceType, 'screenshot_ai');
  assert.equal(normalized.generatedTemplate, 'PLANTILLA ESTÁNDAR...');
});

test('normalizeEvaluatedTicket auto-classifies Mesa de Ayuda vs Soporte en Sitio from official roster', () => {
  const sitioTech = normalizeEvaluatedTicket(
    {
      ticketId: 'INC-88001',
      responsable: 'Yury Elizabeth Rico Hernandez',
      horaRecepcion: '08:00',
      horaAtencion: '08:40',
    },
    'report_ai',
    'R1'
  );
  assert.equal(sitioTech.Frente, 'Soporte en Sitio');
  assert.equal(sitioTech.Tecnico_Sitio, 'Yury Elizabeth Rico Hernandez');
  assert.equal(sitioTech.Sitio_Regional, 'Centro de Copiado');
  assert.equal(sitioTech.Cumple_Sitio_1h, true);

  const mdaTech = normalizeEvaluatedTicket(
    {
      ticketId: 'INC-88002',
      responsable: 'Heidy Yuliana Castro Lara',
      horaRecepcion: '09:00',
      horaAtencion: '09:10',
    },
    'report_ai',
    'R2'
  );
  assert.equal(mdaTech.Frente, 'Mesa de Ayuda');
  assert.equal(mdaTech.Analista_MDA, 'Heidy Yuliana Castro Lara');
  assert.equal(mdaTech.Cumple_MDA_15m, true);
});

test('multi-case review draft helpers recalculate SLA, build tickets, and format committee summary', () => {
  const baseTicket = normalizeEvaluatedTicket(
    {
      ticketId: 'INC-99100',
      fechaAuditoria: '2026-12-10',
      responsable: 'Carlos Andres Torres Gordillo',
      horaRecepcion: '10:00',
      horaAtencion: '10:22',
      usoPlantilla: 'Parcial',
      ortografiaCoherencia: 'Cumple',
      evidenciaAdjunta: 'No',
      estadoTicket: 'Abierto',
      hallazgoDetalle: 'Escalamiento tardío y sin evidencia',
      accionRecomendada: 'Completar plantilla y adjuntar captura',
      plantillaGenerada: 'PLANTILLA ESTÁNDAR MESA DE AYUDA\nTicket: INC-99100',
    },
    'screenshot_ai',
    'PDF1'
  );

  const draft = ticketToReviewDraft(baseTicket, {
    caseNumber: 1,
    paginaReferencia: 'Página 1',
    resumenEvaluacion: 'Escalamiento en 22 min (>15m).',
  });

  // Initial draft fails SLA (22m > 15m), partial template (12), spelling OK (20), no evidence (0) -> 32
  assert.equal(recalculateDraftMetrics(draft).score, 32);
  assert.equal(recalculateDraftMetrics(draft).slaOk, false);

  // Auditor reviews & adjusts before presenting (e.g. corrects evidence & escalation time)
  const edited = {
    ...draft,
    horaAtencion: '10:12',
    evidenciaAdjunta: 'Sí' as const,
    usoPlantilla: 'Cumple' as const,
    approved: true,
  };
  assert.equal(recalculateDraftMetrics(edited).minutes, 12);
  assert.equal(recalculateDraftMetrics(edited).score, 100);

  const built = buildAuditTicketFromDraft(edited, 'screenshot_ai', 'R1');
  assert.equal(built.Frente, 'Mesa de Ayuda');
  assert.equal(built.Analista_MDA, 'Carlos Andres Torres Gordillo');
  assert.equal(built.Puntaje_Calidad, 100);

  const excluded = { ...draft, draftId: 'EXCL', caseNumber: 2, ticketId: 'INC-EXCL', included: false };
  const clipboard = formatCommitteeReviewClipboard('muestra_s50.pdf', 'Resumen ejecutivo de muestra.', [
    edited,
    excluded,
  ]);
  assert.ok(clipboard.includes('muestra_s50.pdf'));
  assert.ok(clipboard.includes('Casos revisados: 1'));
  assert.ok(clipboard.includes('INC-99100'));
  assert.ok(!clipboard.includes('INC-EXCL'));
  assert.ok(clipboard.includes('PLANTILLA ESTÁNDAR MESA DE AYUDA'));
});

test('synthesizeWeeklyReportData aggregates official Colsof report KPIs, findings, and custom narrative', () => {
  const mdaOk = normalizeEvaluatedTicket(
    {
      ticketId: '31751',
      fechaAuditoria: '2026-12-03',
      sitioRegional: '1547 - Nuevo Colón (Oriente / Tunja)',
      responsable: 'Juan Carlos Montoya Hernandez',
      horaRecepcion: '09:44',
      horaAtencion: '09:48',
      usoPlantilla: 'Cumple',
      ortografiaCoherencia: 'Cumple',
      evidenciaAdjunta: 'Sí',
      estadoTicket: 'Cerrado',
    },
    'manual',
    '1'
  );
  const sitioFail = normalizeEvaluatedTicket(
    {
      ticketId: '31415',
      fechaAuditoria: '2026-12-03',
      sitioRegional: '9000 - Avianca (Dirección General)',
      responsable: 'Brayan Duvan Alvarez Vega',
      horaRecepcion: '09:00',
      horaAtencion: '10:30',
      usoPlantilla: 'Parcial',
      ortografiaCoherencia: 'Cumple',
      evidenciaAdjunta: 'No',
      estadoTicket: 'Abierto',
    },
    'manual',
    '2'
  );

  const report = synthesizeWeeklyReportData([mdaOk, sitioFail]);
  assert.equal(report.totalCases, 2);
  assert.equal(report.mdaPct, 100);
  assert.equal(report.sitioPct, 0);
  assert.equal(report.plantillaPct, 50);
  assert.equal(report.alertsCount, 1);
  assert.ok(report.mdaHitsText.includes('#31751'));
  assert.ok(report.alertsText.includes('#31415'));
  assert.ok(report.periodLabel.includes('2026-12-03'));
  assert.ok(report.mdaStrengths.includes('#31751'));
  assert.ok(report.sitioGaps.includes('#31415'));

  const custom = synthesizeWeeklyReportData([mdaOk, sitioFail], 'Resumen personalizado de comité.');
  assert.equal(custom.executiveNarrative, 'Resumen personalizado de comité.');
});

import { canonicalizePersonName, findTeamMemberByName } from '../data/teamDirectory';
import { filterTickets } from './itsmAnalytics';

test('findTeamMemberByName and buildLeaderboard unify David Dabinson variants into a single ranking row', () => {
  const variants = [
    'David dabinson',
    'David Dabinson Cárdenas',
    'David Dabinson Cárdenas Amaris',
    'Cárdenas Amaris, David Dabinson',
    'David  Dabinson   Amaris',
    'Dabinson',
  ];
  for (const variant of variants) {
    const match = findTeamMemberByName(variant);
    assert.equal(match?.name, 'David Dabinson Cardenas Amaris', `Failed on: ${variant}`);
    assert.equal(canonicalizePersonName(variant), 'David Dabinson Cardenas Amaris');
  }

  const baseTicket = (id: string, tecnico: string, score: number): AuditTicket => ({
    ID_Registro: id,
    Fecha_Auditoria: '2026-12-10',
    Semana_Periodo: '2026-S50',
    Ticket_ID: `INC-${id}`,
    Sitio_Regional: 'Bogotá - Sede Central',
    Frente: 'Soporte en Sitio',
    Analista_MDA: 'N/A',
    Hora_Recepcion: '08:00',
    Hora_Escalamiento_MDA: '',
    Minutos_Escalamiento: null,
    Cumple_MDA_15m: null,
    Tecnico_Sitio: tecnico,
    Hora_Primera_Nota_Sitio: '08:30',
    Minutos_Respuesta_Sitio: 30,
    Cumple_Sitio_1h: true,
    Uso_Plantilla: 'Cumple',
    Ortografia_Coherencia: 'Cumple',
    Evidencia_Adjunta: 'Sí',
    Estado_Ticket: 'Cerrado',
    Puntaje_Calidad: score,
    Hallazgo_Detalle: '',
    Accion_Recomendada: '',
  });

  const duplicateSamples: AuditTicket[] = [
    baseTicket('D1', 'David Dabinson Cardenas Amaris', 100),
    baseTicket('D2', 'David Dabinson Cárdenas Amaris', 80),
    baseTicket('D3', 'David dabinson', 90),
    baseTicket('C1', 'Pedro Pérez', 100),
    baseTicket('C2', 'pedro  perez', 80),
  ];

  const board = buildLeaderboard(duplicateSamples, 'Soporte en Sitio');
  assert.equal(board.length, 2);
  const davidRow = board.find((r) => r.person === 'David Dabinson Cardenas Amaris');
  assert.ok(davidRow);
  assert.equal(davidRow.tickets, 3);
  assert.equal(davidRow.weightedScore, 90);

  const filtered = filterTickets(duplicateSamples, {
    dateStart: '',
    dateEnd: '',
    week: 'Todas',
    regional: 'Todos',
    front: 'Todos',
    person: 'David Dabinson Cardenas Amaris',
  });
  assert.equal(filtered.length, 3);
});

import { INITIAL_ACTION_PLANS, INITIAL_AUDIT_TICKETS } from '../data/seedData';
import { buildWeeklyTrends } from './itsmAnalytics';

test('report name aliases (Jhon->Johan, Dabinson->David, Brayan Duban->Duvan) unify cleanly and exclude placeholders from ranking', () => {
  assert.equal(
    canonicalizePersonName('Jhon Sebastián Moreno'),
    'Johan Sebastian Moreno Valencia'
  );
  assert.equal(
    canonicalizePersonName('Jhon Sebastián Moreno Valencia'),
    'Johan Sebastian Moreno Valencia'
  );
  assert.equal(
    canonicalizePersonName('Dabinson David Cárdenas'),
    'David Dabinson Cardenas Amaris'
  );
  assert.equal(
    canonicalizePersonName('Brayan Duban Álvarez'),
    'Brayan Duvan Alvarez Vega'
  );

  const mdaWithPlaceholder = INITIAL_AUDIT_TICKETS.filter((t) => t.Frente === 'Mesa de Ayuda');
  const mdaBoard = buildLeaderboard(mdaWithPlaceholder, 'Mesa de Ayuda');
  assert.ok(!mdaBoard.some((r) => r.person.toLowerCase().includes('mda colsof')));
  assert.ok(mdaBoard.some((r) => r.person === 'Juan Carlos Montoya Hernandez'));
  assert.ok(mdaBoard.some((r) => r.person === 'Carlos Andres Torres Gordillo'));
  assert.ok(mdaBoard.some((r) => r.person === 'Heidy Yuliana Castro Lara'));
});

test('consolidated official PDF datasets compute exact dual-front KPIs and multi-week trends', () => {
  const dec03Subset = INITIAL_AUDIT_TICKETS.filter((t) => t.ID_Registro.startsWith('AUD-0312-'));
  assert.equal(dec03Subset.length, 12);

  const dec03Kpi = computeKpiSummary(dec03Subset);
  assert.equal(dec03Kpi.total, 6);
  assert.equal(dec03Kpi.mdaPct, 33.3);
  assert.equal(dec03Kpi.sitioPct, 50);

  const fullKpi = computeKpiSummary(INITIAL_AUDIT_TICKETS);
  assert.equal(fullKpi.total, 33);

  const trends = buildWeeklyTrends(INITIAL_AUDIT_TICKETS);
  assert.deepEqual(
    trends.map((w) => w.week),
    ['2026-S48', '2026-S49', '2026-S50']
  );

  const sitioBoard = buildLeaderboard(INITIAL_AUDIT_TICKETS, 'Soporte en Sitio');
  assert.ok(sitioBoard.length >= 10);
  assert.equal(
    sitioBoard.filter((r) => r.person === 'David Dabinson Cardenas Amaris').length,
    1
  );
  assert.equal(
    sitioBoard.filter((r) => r.person === 'Johan Sebastian Moreno Valencia').length,
    1
  );
  assert.ok(INITIAL_ACTION_PLANS.length >= 10);
});

import { getMissingRosterForFront } from './itsmAnalytics';

test('parseCsvBatch preserves both Mesa de Ayuda and Soporte en Sitio when a row carries dual-front owners and times, and getMissingRosterForFront lists un-evaluated staff', () => {
  const dualCsv = [
    'Fecha_Auditoria,Ticket_ID,Sitio_Regional,Frente,Analista_MDA,Hora_Recepcion,Hora_Escalamiento_MDA,Tecnico_Sitio,Hora_Primera_Nota_Sitio,Uso_Plantilla,Ortografia_Coherencia,Evidencia_Adjunta,Estado_Ticket',
    '2026-12-10,#39046,Regional,Mesa de Ayuda,Juan Carlos Montoya,15:24,15:36,Diego Alejandro Hernandez,16:56,Cumple,Cumple,Sí,En espera',
  ].join('\n');

  const parsedDual = parseCsvBatch(dualCsv);
  assert.equal(parsedDual.length, 2);
  assert.equal(parsedDual[0].Frente, 'Mesa de Ayuda');
  assert.equal(parsedDual[0].Analista_MDA, 'Juan Carlos Montoya Hernandez');
  assert.equal(parsedDual[0].Cumple_MDA_15m, true);
  assert.equal(parsedDual[1].Frente, 'Soporte en Sitio');
  assert.equal(parsedDual[1].Tecnico_Sitio, 'Diego Alejandro Hernandez Orozco');
  assert.equal(parsedDual[1].Cumple_Sitio_1h, false);

  const missingMda = getMissingRosterForFront(parsedDual, 'Mesa de Ayuda');
  assert.deepEqual(missingMda.sort(), [
    'Carlos Andres Torres Gordillo',
    'Heidy Yuliana Castro Lara',
  ]);
});

import {
  BOGOTA_DG_STAFF,
  COMPONENTE_2_STAFF,
  MESA_DE_AYUDA_STAFF,
  REGIONALES_STAFF,
} from '../data/teamDirectory';
import {
  buildGroupSummaries,
  buildLeaderboardByGroup,
  getMissingRosterForGroup,
} from './itsmAnalytics';

test('team directory groups Bogotá DG (8), Regionales (18), Componente 2 (3), and Mesa de Ayuda (3) and builds per-group rankings', () => {
  assert.equal(BOGOTA_DG_STAFF.length, 8);
  assert.equal(REGIONALES_STAFF.length, 18);
  assert.equal(COMPONENTE_2_STAFF.length, 3);
  assert.equal(MESA_DE_AYUDA_STAFF.length, 3);
  assert.ok(
    REGIONALES_STAFF.some((m) => m.name === 'Wilmar Lisandro García Garzón'),
    'Wilmar Lisandro García Garzón debe pertenecer a Regionales'
  );
  assert.ok(
    COMPONENTE_2_STAFF.some((m) => m.name === 'Yury Elizabeth Rico Hernandez') &&
      COMPONENTE_2_STAFF.some((m) => m.name === 'Milthon Alejandro Hernandez Murcia') &&
      COMPONENTE_2_STAFF.some((m) => m.name === 'Nicolas Guarnizo Cáceres')
  );

  const summaries = buildGroupSummaries(INITIAL_AUDIT_TICKETS);
  assert.deepEqual(
    summaries.map((s) => s.group),
    ['Mesa de Ayuda', 'Bogotá DG', 'Regionales', 'Componente 2']
  );

  const comp2Board = buildLeaderboardByGroup(INITIAL_AUDIT_TICKETS, 'Componente 2');
  assert.ok(comp2Board.every((row) => row.group === 'Componente 2'));

  const regBoard = buildLeaderboardByGroup(INITIAL_AUDIT_TICKETS, 'Regionales');
  assert.ok(regBoard.some((r) => r.person === 'Wilmar Lisandro García Garzón'));

  const missingComp2 = getMissingRosterForGroup(INITIAL_AUDIT_TICKETS, 'Componente 2');
  assert.equal(missingComp2.length + comp2Board.length, 3);
});

