import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEvaluatedTicket } from './itsmAnalytics';
import {
  buildGapActionPlansFromTickets,
  generateExecutiveDocxBlob,
  generateExecutivePdfBlob,
  generateManagementPackage,
  resolveReportExportModel,
  sanitizeReportBaseName,
} from './reportGenerators';

const sampleTickets = [
  normalizeEvaluatedTicket(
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
      hallazgoDetalle: 'Escalamiento oportuno en 4 minutos',
    },
    'screenshot_ai',
    '1'
  ),
  normalizeEvaluatedTicket(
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
      hallazgoDetalle: 'Sin soporte de cierre tras 1 h 30 min',
      accionRecomendada: 'Adjuntar evidencia y cerrar caso en ITSM',
    },
    'screenshot_ai',
    '2'
  ),
];

test('resolveReportExportModel formats rows, derives commitments, and keeps Mesa de Ayuda / Soporte en Sitio wording', () => {
  const plans = buildGapActionPlansFromTickets(sampleTickets);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].Frente, 'Soporte en Sitio');

  const model = resolveReportExportModel({
    tickets: sampleTickets,
    actionPlans: plans,
    executiveNarrative: 'Resumen ejecutivo de muestra PDF.',
  });
  assert.equal(model.matrixRows.length, 2);
  assert.equal(model.matrixRows[0].ticket, '#31751');
  assert.equal(model.matrixRows[0].assignState, 'ok');
  assert.equal(model.matrixRows[1].sitioState, 'fail');
  assert.ok(!model.frontsEvaluated.includes('N1'));
  assert.ok(!model.frontsEvaluated.includes('N2'));
});

test('generateExecutivePdfBlob, generateExecutiveDocxBlob, and generateManagementPackage produce valid PDF and Word binaries', async () => {
  const pkg = await generateManagementPackage(
    {
      tickets: sampleTickets,
      actionPlans: buildGapActionPlansFromTickets(sampleTickets),
      executiveNarrative: 'Informe generado automáticamente tras carga de PDF.',
    },
    'Muestra_Aleatoria_S50.pdf'
  );

  assert.ok(pkg.pdfFilename.endsWith('.pdf'));
  assert.ok(pkg.docxFilename.endsWith('.docx'));
  assert.ok(pkg.pdfFilename.includes('Muestra_Aleatoria_S50'));

  const pdfBytes = new Uint8Array(await pkg.pdfBlob.arrayBuffer());
  assert.ok(pdfBytes.byteLength > 1000);
  const pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 5));
  assert.equal(pdfHeader, '%PDF-');

  const docxBytes = new Uint8Array(await pkg.docxBlob.arrayBuffer());
  assert.ok(docxBytes.byteLength > 1000);
  // .docx is a ZIP archive starting with PK\x03\x04
  assert.equal(docxBytes[0], 0x50);
  assert.equal(docxBytes[1], 0x4b);

  // Direct standalone generators also succeed with empty ticket sets
  const emptyPdf = await generateExecutivePdfBlob({ tickets: [] });
  const emptyDocx = await generateExecutiveDocxBlob({ tickets: [] });
  assert.ok(emptyPdf.size > 500);
  assert.ok(emptyDocx.size > 500);

  assert.ok(sanitizeReportBaseName('Informe Final!.pdf').includes('Informe_Final'));
});
